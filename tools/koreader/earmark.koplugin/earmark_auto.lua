-- Syncs the open book without being asked: looks for newer listening when the reader wakes up, and tells Earmark the page while somebody
-- reads. It asks GitHub beside KOReader, as following does, so that a page never waits for it. To spare the battery it only uses Wi-Fi that
-- is on already, never keeps the reader awake, and asks nothing while no page is turned.
local NetworkMgr = require("ui/network/manager")
local UIManager = require("ui/uimanager")
local socket = require("socket")
local Follow = require("earmark_follow")
local gist = require("earmark_gist")
local request = require("earmark_request")

local SETTLE_S = 15 -- after a page is turned
local EVERY_S = 120 -- between two times while reading goes on
local WAKE_S = { 3, 5, 10, 20, 40 } -- Wi-Fi takes a while to come back, and KOReader only tells when it restored it itself

local Auto = setmetatable({}, { __index = Follow }) -- for its way of asking
Auto.__index = Auto

--- plugin: the Earmark plugin of the open book. token(): the token, or nil.
function Auto:new(plugin, token)
    local o = setmetatable({ plugin = plugin, token = token, active = false }, self)
    o.ask_task = function() o:ask() end
    return o
end

function Auto:start() self.active = true end

function Auto:stop()
    self:drop()
    self.active = false
end

--- Forgets what was planned or under way: another sync does it now.
function Auto:drop()
    UIManager:unschedule(self.ask_task)
    self:giveUp()
    self.due, self.try, self.sending = nil, nil, nil
end

--- The reader woke up: somebody may have listened meanwhile.
function Auto:wake()
    if not self.active then return end
    self:drop()
    self.unknown = nil
    self:tryAgain()
end

function Auto:tryAgain()
    self.try = (self.try or 0) + 1
    if WAKE_S[self.try] then return self:askIn(WAKE_S[self.try]) end
    self.try = nil
    self:turned() -- a page turned meanwhile still has to go
end

--- A page was turned. The place is looked up when it is sent, so more of them until then change nothing.
function Auto:turned()
    if not self.active or self.due or self.try or self.pid or self.unknown or not self.plugin.state.key then return end
    self.due = true
    self:askIn(math.max(SETTLE_S, (self.asked or -EVERY_S) + EVERY_S - socket.gettime()))
end

function Auto:ask()
    self.due = nil
    local plugin = self.plugin
    if not self.active or plugin.asking then self.try = nil; return end
    if plugin.follow and plugin.follow:playing() then self.try = nil; return end -- it knows better
    if not self.try and not plugin:hasRead() then return end
    local token = self.token()
    if not token then self.try = nil; return end
    if not NetworkMgr:isConnected() then return self:unanswered() end
    self.asked = socket.gettime()
    local id = G_reader_settings:readSetting("earmark_gist")
    self:beside(function()
        local files, err
        id, err = id or gist.find(request, token)
        if id then files, err = gist.read(request, token, id) end
        return { status = files and 200 or 0, files = files, id = id, gone = err == "gone" }
    end)
end

function Auto:answered(answer)
    if not self.active then return end
    if self.sending then
        local sending = self.sending
        self.sending = nil
        if answer.status ~= 200 then return self:unanswered() end
        self.plugin:wasSent(sending)
        if self.plugin:hasRead() then self:turned() end -- read on meanwhile
        return
    end
    if answer.gone then G_reader_settings:delSetting("earmark_gist") end -- made anew by Earmark, perhaps
    if answer.status ~= 200 or type(answer.files) ~= "table" then return self:unanswered() end
    G_reader_settings:saveSetting("earmark_gist", answer.id)
    local why = self.try and "wake" or "read"
    self.try = nil
    answer.files.id = answer.id
    self.plugin:heard(answer.files, why)
end

function Auto:unanswered()
    self.sending = nil
    if self.try then return self:tryAgain() end
    self.asked = socket.gettime()
    if self.plugin:hasRead() then self:turned() end
end

--- Writes the plugin's file; what: given to plugin:wasSent once it is there.
function Auto:write(token, id, from, what)
    self.sending = what
    self:beside(function() return { status = gist.write(request, token, id, from) and 200 or 0 } end)
end

return Auto

-- Notices a book that is sent from Earmark while KOReader is already open. It asks GitHub beside KOReader, as following does, and
-- seldom, to spare the battery: only while awake with Wi-Fi on already, which it never turns on or keeps on. While nothing changed
-- the answer is empty (304).
local NetworkMgr = require("ui/network/manager")
local socket = require("socket")
local Follow = require("earmark_follow")
local gist = require("earmark_gist")
local request = require("earmark_request")
local UIManager = require("ui/uimanager")

local FILES_S = 60 -- between two questions among the files
local BOOK_S = 300 -- and with a book open

local Watch = setmetatable({}, { __index = Follow }) -- for its way of asking
Watch.__index = Watch

--- plugin: gets offerWaiting(waiting, date), and busy() when it is no moment for a question. token(): the token, or nil.
function Watch:new(plugin, token)
    local o = setmetatable({ plugin = plugin, token = token, active = false }, self)
    o.every = plugin.ui.document and BOOK_S or FILES_S
    o.ask_task = function() o:ask() end
    return o
end

function Watch:start()
    if self.active then return end
    self.active = true
    self:askIn(self.every)
end

function Watch:stop()
    if not self.active then return end
    self.active = false
    UIManager:unschedule(self.ask_task)
    self:giveUp()
end

function Watch:ask()
    if not self.active then return end
    local token = self.token()
    -- Only a gist that is known: looking for it would hold KOReader up, and every other look does that already.
    local id = G_reader_settings:readSetting("earmark_gist")
    if not token or not id or self.plugin:busy() or not NetworkMgr:isConnected() then return self:askIn(self.every) end
    local etag = self.etag
    self:beside(function()
        local status, waiting, tag, date = gist.waiting(request, token, id, etag)
        return { status = status, waiting = waiting, etag = tag, date = date, sent = socket.gettime() }
    end)
end

function Watch:answered(answer)
    if not self.active then return end
    self:askIn(self.every)
    if answer.status ~= 200 or self.plugin:busy() then return end -- busy by now: the tag isn't kept, so it is heard again
    self.etag = answer.etag
    if type(answer.waiting) == "table" then self.plugin:offerWaiting(answer.waiting, answer.date) end
end

return Watch

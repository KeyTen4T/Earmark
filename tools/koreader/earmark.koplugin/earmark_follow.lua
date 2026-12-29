-- Follows the audiobook while it plays on another device: underlines the paragraph being read out and turns the pages.
-- What to show comes from Earmark (src/kindle/live.ts): when each of the next paragraphs starts, and where the player was at
-- one moment. The time in between is kept here; GitHub is only asked whether something else happened.
local Device = require("device")
local Event = require("ui/event")
local Geom = require("ui/geometry")
local NetworkMgr = require("ui/network/manager")
local PluginShare = require("pluginshare")
local Size = require("ui/size")
local UIManager = require("ui/uimanager")
local ffiutil = require("ffi/util")
local json = require("json")
local logger = require("logger")
local socket = require("socket")
local core = require("earmark_core")
local gist = require("earmark_gist")
local request = require("earmark_request")

local ASK_S = 2         -- between two questions while there is something to follow
local ASK_IDLE_S = 30   -- once nothing has played for IDLE_S
local IDLE_S = 600
local LEAD_S = 0.3      -- an e-ink screen takes about this long to show a change
local SHORTEST_S = 0.6  -- twice that: shorter paragraphs in a row are underlined together
local TROUBLE_S = 20
local ANSWER_S = 40     -- a question that takes longer is given up

local Follow = {}
Follow.__index = Follow

--- plugin: the Earmark plugin of the open book. token(): the token, or nil.
function Follow:new(plugin, token)
    local o = setmetatable({ plugin = plugin, ui = plugin.ui, token = token, active = false }, self)
    o.ask_task = function() o:ask() end
    o.show_task = function() o:show() end
    return o
end

function Follow:start()
    if self.active then return end
    self.active = true
    self.played_at = socket.gettime()
    self.ui.view:registerViewModule("earmark_follow", self)
    UIManager:scheduleIn(1, self.ask_task)
    if self.live then self:show() end
end

function Follow:stop()
    if not self.active then return end
    self.active = false
    UIManager:unschedule(self.ask_task)
    UIManager:unschedule(self.show_task)
    self:giveUp()
    self:awake(false)
    self:mark(nil)
    self.ui.view.view_modules["earmark_follow"] = nil
    self.live, self.etag, self.line, self.wandered = nil, nil, nil, nil
end

--- Whether the audiobook is being followed right now: then a page turned is not a page read.
function Follow:playing()
    return self.active and self.live ~= nil and self.live.playing and not self.over
end

-- ---- Asking GitHub, beside KOReader so that it never stands still for it ----

function Follow:ask()
    if not self.active then return end
    local token = self.token()
    if not token or not NetworkMgr:isConnected() then return self:askIn(TROUBLE_S) end
    local id = self.plugin:gistId(token)
    if not id then return self:askIn(TROUBLE_S * 3) end
    local etag = self.etag
    self:beside(function()
        local sent = socket.gettime()
        local status, live, tag, date = gist.live(request, token, id, etag)
        return { status = status, live = live, etag = tag, date = date, sent = sent, got = socket.gettime() }
    end)
end

--- Runs question() in a process of its own; what it returns goes to answered(). earmark_watch.lua and earmark_books.lua do it this way too.
function Follow:beside(question)
    local pid, fd = ffiutil.runInSubProcess(function(_, out)
        local ok, answer = pcall(question)
        if not ok then answer = {} end
        answer.status = answer.status or 0
        ffiutil.writeToFD(out, json.encode(answer), true)
    end, true)
    if not pid then return self:unanswered() end
    self.pid, self.fd, self.asked_at = pid, fd, socket.gettime()
    self.wait_task = function() self:wait() end
    UIManager:scheduleIn(0.3, self.wait_task)
end

function Follow:wait()
    if not self.pid then return end
    if ffiutil.getNonBlockingReadSize(self.fd) ~= 0 then
        local text = ffiutil.readAllFromFD(self.fd) -- to its end, and closes it
        self:reap(self.pid)
        self.pid, self.fd = nil, nil
        local ok, answer = pcall(json.decode, text or "")
        self:answered(ok and type(answer) == "table" and answer or { status = 0 })
    elseif ffiutil.isSubProcessDone(self.pid) or socket.gettime() - self.asked_at > (self.patience or ANSWER_S) then
        self:giveUp()
        self:unanswered()
    else
        UIManager:scheduleIn(0.3, self.wait_task)
    end
end

function Follow:unanswered() self:askIn(TROUBLE_S) end

--- A finished process stays in the list until it is asked about.
function Follow:reap(pid)
    if not ffiutil.isSubProcessDone(pid) then UIManager:scheduleIn(2, function() self:reap(pid) end) end
end

function Follow:giveUp()
    if not self.pid then return end
    UIManager:unschedule(self.wait_task)
    ffiutil.terminateSubProcess(self.pid)
    ffiutil.readAllFromFD(self.fd)
    self:reap(self.pid)
    self.pid, self.fd = nil, nil
end

function Follow:askIn(s)
    UIManager:unschedule(self.ask_task)
    if self.active then UIManager:scheduleIn(s, self.ask_task) end
end

function Follow:answered(answer)
    if not self.active then return end
    local before = self:now() - socket.gettime() * 1000
    if answer.date and answer.sent then self.clock = core.clock(self.clock, core.http_time(answer.date), answer.sent, answer.got) end
    if answer.status == 200 then
        self.etag = answer.etag
        self:hear(answer.live)
    elseif answer.status == 404 then
        G_reader_settings:delSetting("earmark_gist") -- made anew by Earmark, perhaps
    elseif answer.status ~= 304 then
        return self:askIn(TROUBLE_S)
    elseif self:playing() and math.abs(self:now() - socket.gettime() * 1000 - before) > 50 then
        self:show() -- the clock is known better now: what is due next is due at another moment
    end
    if self:playing() then self.played_at = socket.gettime() end
    self:askIn(socket.gettime() - self.played_at > IDLE_S and ASK_IDLE_S or ASK_S)
end

function Follow:hear(live)
    if type(live) ~= "table" or live.v ~= 1 or type(live.lines) ~= "table" or type(live.at) ~= "number" then return end
    local state = self.plugin.state
    if state.key ~= live.book or state.epub ~= live.epub then
        if not self.plugin:link({ [live.book] = live }) then return self:leave() end -- another book is playing
    end
    local was = self.live
    if was and was.at == live.at and was.playing == live.playing then return end
    -- Playing again, or somewhere else: the page goes along again, even when somebody had turned away from it.
    if not was or not was.playing or math.abs(core.heard(was, live.at) - live.time) > 10 then self.wandered = nil end
    -- Paused with the page along: Earmark's own word of that pause, some seconds later, is nothing new, so reading on from here is plain.
    if was and was.playing and not live.playing and not self.wandered then state.seen = math.max(state.seen or 0, live.at + 10000) end
    live.lines = core.joined(live.lines, SHORTEST_S * live.rate)
    self.live, self.line, self.over = live, nil, nil
    self:show()
end

--- Nothing to follow in this book.
function Follow:leave()
    self.live, self.line = nil, nil
    UIManager:unschedule(self.show_task)
    self:awake(false)
    self:mark(nil)
end

-- ---- Showing ----

function Follow:now()
    return (socket.gettime() + (self.clock and (self.clock[1] + self.clock[2]) / 2 or 0) + LEAD_S) * 1000
end

function Follow:show()
    UIManager:unschedule(self.show_task)
    local live = self.live
    if not self.active or not live then return end
    local time = core.heard(live, self:now())
    -- Earmark sends more long before the lines run out. If it hasn't, it is no longer there, whatever it said last.
    self.over = live.playing and time > live["until"] + 20 or nil
    if self.over then self:awake(false); return self:mark(nil) end
    self:awake(live.playing)
    local n = core.line_at(live.lines, time)
    if n ~= self.line then
        self.line = n
        self:find(n)
    end
    local turn = self:follow(time)
    if live.playing then
        local next_at = live.lines[n + 1] and live.lines[n + 1][1] or live["until"] + 21
        if turn and turn < next_at then next_at = turn end
        UIManager:scheduleIn(math.max(0.1, (next_at - time) / live.rate + 0.01), self.show_task)
    end
end

function Follow:find(n)
    local live = self.live
    local line, after = live.lines[n], live.lines[n + 1]
    local from = self.plugin:locate(line[2], line[3])
    local to
    if from and after then to = self.plugin:locate(after[2], after[3]) elseif from and live.to then to = self.plugin:locate(live.to) end
    self:mark(from and { from = from, to = to } or nil)
end

--- Turns to the page being read out. Answers the second at which the next one is due, when that is within this paragraph.
function Follow:follow(time)
    local live, mark, doc = self.live, self.marked, self.ui.document
    if not mark or not live.playing then return nil end
    local first = doc:getPageFromXPointer(mark.from)
    local last = mark.to and doc:getPageFromXPointer(mark.to) or first
    local wanted, turn = first, nil
    if last > first and last - first < 5 then
        local starts = live.lines[self.line][1]
        local ends = live.lines[self.line + 1] and live.lines[self.line + 1][1] or live["until"]
        local all = self:length(mark.from, mark.to)
        for page = first + 1, last do
            local before = self:length(mark.from, doc:getPageXPointer(page))
            if all > 0 and before < all then
                local at = starts + (ends - starts) * before / all
                if at <= time then wanted = page else turn = at; break end
            end
        end
    end
    local here = doc:getCurrentPage()
    local seen = wanted >= here and wanted < here + math.max(1, doc:getVisiblePageCount())
    if seen then
        self.wandered = nil
    elseif not self.wandered then
        self:go(wanted == first and mark.from or doc:getPageXPointer(wanted))
    end
    return turn
end

function Follow:length(from, to)
    local text = to and self.ui.document:getTextFromXPointers(from, to)
    if type(text) == "table" then text = text.text end
    return text and #text or 0
end

function Follow:go(xp)
    self.plugin.jumping = true
    self.ui:handleEvent(Event:new("GotoXPointer", xp))
    self.plugin.jumping = nil
    self.plugin:followed()
end

--- A page was turned by hand: it stays there until what is read out is on the page shown.
function Follow:turned()
    if self:playing() then self.wandered = true end
end

--- Kept from going to sleep while it plays, and only then.
function Follow:awake(on)
    on = on and true or false
    if on == (self.kept_awake or false) then return end
    self.kept_awake = on
    if on then self.paused_suspend = PluginShare.pause_auto_suspend end
    PluginShare.pause_auto_suspend = on or self.paused_suspend
    if Device:isKindle() and not PluginShare.keepalive then
        os.execute("lipc-set-prop com.lab126.powerd preventScreenSaver " .. (on and 1 or 0))
    end
end

function Follow:boxes(mark)
    if not mark then return {} end
    local ok, boxes = pcall(function()
        local to = mark.to or self.ui.document:getPageXPointer(self.ui.document:getCurrentPage() + 1)
        return to and self.ui.document:getScreenBoxesFromPositions(mark.from, to, true)
    end)
    if not ok then logger.warn("Earmark: no highlight:", boxes) end
    return ok and boxes or {}
end

function Follow:mark(mark)
    local was = self.marked
    if not was and not mark then return end
    if was and mark and was.from == mark.from and was.to == mark.to then return end
    self.marked = mark
    -- Only the part of the screen that changes, and without the flash of a page turn.
    local boxes = self:boxes(was)
    for _, b in ipairs(self:boxes(mark)) do boxes[#boxes + 1] = b end
    if #boxes == 0 then return end
    local area = Geom.boundingBox(boxes)
    area.h = area.h + 2 * Size.line.thick -- the line is just below the text
    UIManager:setDirty(self.ui.dialog, "ui", area)
end

--- Called by KOReader for every page it draws.
function Follow:paintTo(bb, x, y)
    for _, b in ipairs(self:boxes(self.marked)) do
        self.ui.view:drawHighlightRect(bb, x, y, b, "underscore") -- as KOReader draws an underlined passage
    end
end

return Follow

-- Earmark for KOReader: one place for reading and listening. Install steps: KINDLE.md in Earmark's repository.
local ConfirmBox = require("ui/widget/confirmbox")
local DataStorage = require("datastorage")
local Event = require("ui/event")
local InfoMessage = require("ui/widget/infomessage")
local InputDialog = require("ui/widget/inputdialog")
local NetworkMgr = require("ui/network/manager")
local Notification = require("ui/widget/notification")
local UIManager = require("ui/uimanager")
local WidgetContainer = require("ui/widget/container/widgetcontainer")
local logger = require("logger")
local _ = require("gettext")
local core = require("earmark_core")
local Auto = require("earmark_auto")
local Follow = require("earmark_follow")
local Watch = require("earmark_watch")
local gist = require("earmark_gist")
local books = require("earmark_books")
local request = require("earmark_request")
local unsent = require("earmark_unsent")

local TOKEN_FILE = DataStorage:getSettingsDir() .. "/earmark-token.txt"

local Earmark = WidgetContainer:extend{ name = "earmark", is_doc_only = false }

local function readToken()
    local f = io.open(TOKEN_FILE, "r")
    if not f then return nil end
    local token = (f:read("*a") or ""):gsub("%s+", "")
    f:close()
    return token ~= "" and token or nil
end

local function writeToken(token)
    local f = io.open(TOKEN_FILE, "w")
    if not f then return false end
    -- On a computer with several users only this one may read it. A Kindle's storage has no such rights and ignores it.
    os.execute("chmod 600 '" .. TOKEN_FILE:gsub("'", "'\\''") .. "' 2>/dev/null")
    f:write((token:gsub("%s+", "")))
    f:close()
    return true
end

local function say(text) UIManager:show(InfoMessage:new{ text = text }) end

function Earmark:init()
    self.ui.menu:registerToMainMenu(self)
    -- Among the files; with a book open its sync looks too.
    if not self.ui.document then UIManager:scheduleIn(2, function() self:lookForBooks() end) end
    self.watch = Watch:new(self, readToken) -- and for what is sent from now on
    self.watch:start()
end

-- ---- Books sent from Earmark ----

function Earmark:onCloseWidget()
    self.gone = true
    self.watch:stop()
end

local looked = 0
--- by_hand: says what it found. Otherwise at most once a minute, as KOReader starts its file list anew after every book.
function Earmark:lookForBooks(by_hand)
    if self.gone then return end -- a book was opened meanwhile
    local token = readToken()
    if not token then
        if by_hand then say(_("Add your GitHub token first.")) end
        return
    end
    if not NetworkMgr:isOnline() then
        if by_hand then NetworkMgr:runWhenOnline(function() self:lookForBooks(true) end) end
        return
    end
    local late = not self.ui.document and unsent.waiting() -- an open book sends them with its own page
    if not by_hand and not late and math.abs(os.time() - looked) < 60 then return end
    looked = os.time()
    local ok, files, err = pcall(self.fetch, self, token)
    if not ok then
        logger.warn("Earmark: looking for books failed:", files)
        files, err = nil, _("That failed. Try again.")
    end
    if not files then
        if by_hand then say(err) end
    else
        if late then
            local sent, why = pcall(function() unsent.done(unsent.send(request, token, files.id, files)) end)
            if not sent then logger.warn("Earmark: sending pages failed:", why) end
        end
        local some = books.take(files.waiting, os.time() + files.offset, by_hand)
        if by_hand then
            say(some and _("Downloading. The book will be with the others in a moment.") or _("No books are waiting. In Earmark, hold a book and choose “Send to Kindle”."))
        end
    end
end

function Earmark:takeWaiting(waiting, date)
    return books.take(waiting, core.http_time(date) or os.time())
end

-- ---- The open book ----

--- Only books whose text flows (EPUB): the others have no places Earmark knows.
function Earmark:usable()
    return self.ui.document ~= nil and self.ui.rolling ~= nil
end

function Earmark:here()
    return self.ui.rolling:getLastProgress()
end

function Earmark:text(xp)
    local ok, text = pcall(function()
        return self.ui.document:isXPointerInDocument(xp) and self.ui.document:getTextFromXPointer(xp) or nil
    end)
    return ok and text or nil
end

function Earmark:save()
    if self.state then self.ui.doc_settings:saveSetting("earmark", self.state) end
end

function Earmark:onReaderReady()
    if not self:usable() then return end
    self.state = self.ui.doc_settings:readSetting("earmark") or {}
    unsent.opened(self.state)
    self.state.place = self.state.place or self:here()
    -- After the first page is drawn, so opening a book never waits for the network.
    UIManager:scheduleIn(1, function() self:sync("open") end)
    self.follow = Follow:new(self, readToken)
    if G_reader_settings:isTrue("earmark_follow") then self.follow:start() end
    self.auto = Auto:new(self, readToken)
    self.auto:start()
end

--- When a page was last turned (this device's clock). KOReader tells before it knows the new place, so where to is asked later.
function Earmark:onPageUpdate()
    if not self.state or self.jumping then return end
    if self.follow and self.follow:playing() then return self.follow:turned() end -- looking around, while the book is listened to
    self.state.read_at = os.time()
    if self.auto then self.auto:turned() end
end
Earmark.onPosUpdate = Earmark.onPageUpdate

--- The page went along with the audiobook: that is no reading of its own to tell Earmark about.
function Earmark:followed()
    self.state.place, self.state.read_at = self:here(), nil
end

--- Whether the book is at another place than at the last sync because pages were turned.
function Earmark:hasRead()
    return self.state.read_at ~= nil and self:here() ~= self.state.place
end

function Earmark:onNetworkConnected()
    if self.state then self:sync("open") elseif not self.ui.document then self:lookForBooks() end
end
function Earmark:onSuspend()
    self.watch:stop()
    if self.follow then self.follow:stop() end
    if self.auto then self.auto:stop() end
    self:sync("leave")
end
function Earmark:onResume()
    if not self.gone then self.watch:start() end
    if self.state and self.follow and G_reader_settings:isTrue("earmark_follow") then self.follow:start() end
    if self.state and self.auto then self.auto:start(); self.auto:wake() end
    if not self.ui.document then self:lookForBooks() end
end
function Earmark:onCloseDocument()
    self.watch:stop()
    if self.follow then self.follow:stop() end
    if self.auto then self.auto:stop() end
    self:sync("leave")
    self:keepUnsent()
    self:save() -- KOReader saves after this, when the state is gone
    self.state, self.follow, self.auto = nil, nil, nil
end
function Earmark:onSaveSettings() self:save() end

--- The page of a book being closed couldn't be sent: it goes as soon as there is a connection, without the book.
function Earmark:keepUnsent()
    if not self.state or not self.state.key or not self:hasRead() then return end
    local ok, err = pcall(function()
        local here = self:here()
        local xp, check = self:spot(here)
        if xp then unsent.keep(self.state, here, xp, check) end
    end)
    if not ok then logger.warn("Earmark: the page wasn't kept:", err) end
end

-- ---- Sync ----

function Earmark:gistId(token)
    local id = G_reader_settings:readSetting("earmark_gist")
    if id then return id end
    local err
    id, err = gist.find(request, token)
    if id then G_reader_settings:saveSetting("earmark_gist", id) end
    return id, err
end

--- Earmark's file and its clock, or nil and why not.
function Earmark:fetch(token)
    local id, err = self:gistId(token)
    if not id then return nil, err end
    local files
    files, err = gist.read(request, token, id)
    if not files and err == "gone" then -- made anew by Earmark, perhaps
        G_reader_settings:delSetting("earmark_gist")
        id, err = self:gistId(token)
        if not id then return nil, err end
        files, err = gist.read(request, token, id)
    end
    if not files then return nil, err end
    files.id = id
    return self:timed(files)
end

--- With how far GitHub's clock is ahead of this one.
function Earmark:timed(files)
    files.offset = (core.http_time(files.date) or os.time()) - os.time()
    return files
end

--- Finds which of Earmark's books this file is, by its text. Another copy of the same edition will do, but takes longer to compare, so one
-- that isn't it is remembered; again: compare those too.
function Earmark:link(books, again)
    local state = self.state
    local function text(xp) return self:text(xp) end
    for key, book in pairs(books) do
        local by = core.match(book.probes, text)
        if by then
            state.key, state.epub, state.shift, state.off = key, book.epub, by, nil
            return true
        end
    end
    state.not_these = state.not_these or {}
    for key, book in pairs(books) do
        if type(book.epub) == "string" and (again or not state.not_these[book.epub]) then
            local by, off = core.match_near(book.probes, text)
            if by then
                state.key, state.epub, state.shift, state.off = key, book.epub, by, off
                return true
            end
            state.not_these[book.epub] = true
            self:save()
        end
    end
    return false
end

--- Where one of Earmark's paragraphs is in this file, or nil when its text isn't there.
function Earmark:locate(xp, check)
    local state = self.state
    xp = core.shifted(xp, state.shift or 0)
    if not xp then return nil end
    if state.off then -- a copy with other numbers
        local there, off = core.near(xp, check or 0, function(p) return self:text(p) end, state.off)
        if there then state.off = off; return there end
        if check and check ~= 0 then return nil end
        xp = core.moved(xp, state.off) -- too short to tell: as far on as the one before it
    end
    local text = xp and self:text(xp)
    if not text or (check and check ~= 0 and core.check(text) ~= check) then return nil end
    return xp
end

--- This page as Earmark numbers it. In a copy with other numbers the paragraph's check goes along, for Earmark to find it by.
function Earmark:spot(here)
    local state = self.state
    if not state.off then return core.shifted(here, -(state.shift or 0)) end
    local para = core.paragraph(here)
    local check, back = 0, para
    for by = 0, -10, -1 do -- one too short to tell goes by the one before it
        back = core.moved(para, by)
        check = back and core.check(self:text(back)) or 0
        if check ~= 0 or not back then break end
    end
    if check ~= 0 then para = back end
    local xp = core.shifted(core.moved(para, -state.off) or para, -(state.shift or 0))
    return xp, check ~= 0 and check or nil
end

--- Syncs while KOReader waits for it. why: "open", "leave" (nothing may be asked, and it must be quick) or "menu" (says what happened).
function Earmark:sync(why)
    if not self.state or self.asking then return end
    local by_hand = why == "menu"
    local token = readToken()
    if not token then
        if by_hand then say(_("Add your GitHub token first.")) end
        return
    end
    if why == "leave" and not self:hasRead() then return end
    if why == "open" and self.follow and self.follow:playing() then return end -- it knows better than the place of a while ago
    if not NetworkMgr:isOnline() then
        if by_hand then NetworkMgr:runWhenOnline(function() self:sync("menu") end) end
        return -- a page turned offline is kept, and sent when there is a connection
    end
    if self.auto then self.auto:drop() end -- never two at a time: the older one could be written last
    local ok, err = pcall(self.exchange, self, token, why)
    if not ok then
        logger.warn("Earmark: sync failed:", err)
        if by_hand then say(_("The sync failed. Try again.")) end
    end
    local files = self.files
    self.files = nil
    if files and why == "open" then books.take(files.waiting, os.time() + files.offset) end
end

function Earmark:exchange(token, why)
    local by_hand = why == "menu"
    local files, err = self:fetch(token)
    if not files then
        if by_hand then say(err) end
        return
    end
    self.files = files
    self:settle(token, files, why)
end

--- What was asked for beside KOReader (earmark_auto.lua). why: "wake" (the reader woke up) or "read" (pages are being turned).
function Earmark:heard(files, why)
    local token = readToken()
    if not self.state or self.asking or not token then return end
    self:timed(files)
    local ok, err = pcall(self.settle, self, token, files, why)
    if not ok then logger.warn("Earmark: sync failed:", err) end
    if why == "wake" then books.take(files.waiting, os.time() + files.offset) end
end

--- Compares the two places and does what follows from it. Pages of books closed offline go along with this one's, or else by themselves.
function Earmark:settle(token, files, why)
    local gone
    files.late, gone = unsent.merge(files)
    unsent.done({}, gone)
    local what = self:compare(token, files, why)
    if what == "send" or what == "ask" or why == "leave" or not next(files.late) then return end
    if why == "wake" or why == "read" then return self.auto:write(token, files.id, files.from, { late = files.late }) end
    if gist.write(request, token, files.id, files.from) then unsent.done(files.late, {}) end
end

--- Answers what core.decide said, or nil for a book that isn't Earmark's.
function Earmark:compare(token, files, why)
    local by_hand, beside = why == "menu", why == "wake" or why == "read"
    local state = self.state
    local book = state.key and files.to[state.key]
    -- Not linked yet, or its read-along was made again from another EPUB.
    if not book or book.epub ~= state.epub then
        if not self:link(files.to, by_hand) then
            if by_hand then say(_("This isn’t a book you are listening to in Earmark, or not the same EPUB. Listen to it for a moment, pause, and try again.")) end
            if self.auto then self.auto.unknown = true end -- not asked about again for every page
            return
        end
        if self.auto then self.auto.unknown = nil end
        book = files.to[state.key]
        if why ~= "leave" then UIManager:show(Notification:new{ text = _("Earmark: found this book") }) end
    end
    local what = core.decide(state, book, self:hasRead())
    if what == "jump" and why ~= "leave" and why ~= "read" then -- never away from a page somebody is reading
        self:jump(book)
    elseif what == "send" then
        self:send(token, files, state.read_at, by_hand, beside)
    elseif what == "ask" and why ~= "leave" then
        self.asking = true
        UIManager:show(ConfirmBox:new{
            text = _("You listened to this book in Earmark, and read on here, since the last sync. Where do you want to go on?"),
            ok_text = _("Where I listened"),
            cancel_text = _("This page"),
            ok_callback = function() self.asking = nil; if self.state then self:jump(book) end end,
            cancel_callback = function()
                self.asking = nil
                if not self.state then return end
                self.state.seen = book.at
                self:send(token, files, os.time(), true) -- chosen now, so it counts from now
            end,
        })
    elseif by_hand then
        say(_("Reading and listening are at the same place."))
    end
    self:save()
    return what
end

function Earmark:jump(book)
    local state = self.state
    local xp = self:locate(book.xp, book.check)
    if not xp then
        say(_("Earmark’s place wasn’t found in this file."))
        return
    end
    if self.ui.link then self.ui.link:addCurrentLocationToStack() end -- so KOReader's "Go back" undoes it
    self.jumping = true
    self.ui:handleEvent(Event:new("GotoXPointer", xp, xp))
    self.jumping = nil
    state.seen, state.place, state.read_at = book.at, self:here(), nil
    self:save()
    UIManager:show(Notification:new{ text = _("Moved to where you stopped listening") })
end

--- beside: without KOReader waiting for it.
function Earmark:send(token, files, read_at, tell, beside)
    local state = self.state
    local here = self:here()
    local at = ((read_at or os.time()) + files.offset) * 1000
    local xp, check = self:spot(here)
    if not xp then return end
    files.from[state.key] = { xp = xp, epub = state.epub, at = at, check = check }
    local what = { at = at, here = here, late = files.late }
    if beside then return self.auto:write(token, files.id, files.from, what) end
    local ok, err = gist.write(request, token, files.id, files.from)
    if ok then self:wasSent(what) end
    if tell then say(ok and _("Earmark will go on from this page.") or err) end
end

--- Earmark has this place now, and those of closed books that went along. Pages turned since then are still to be sent.
function Earmark:wasSent(what)
    unsent.done(what.late or {}, {})
    if not what.at then return end -- only those
    local state = self.state
    state.sent, state.place = what.at, what.here
    if self:here() == what.here then state.read_at = nil end
    self:save()
end

-- ---- Menu ----

function Earmark:askToken()
    local dialog
    dialog = InputDialog:new{
        title = _("GitHub token"),
        description = _("With only the “gist” scope. You can also put it in koreader/settings/earmark-token.txt over USB."),
        input = "",
        text_type = "password",
        buttons = { {
            { text = _("Cancel"), id = "close", callback = function() UIManager:close(dialog) end },
            { text = _("Save"), is_enter_default = true, callback = function()
                local ok = writeToken(dialog:getInputText())
                G_reader_settings:delSetting("earmark_gist") -- it may belong to another account
                UIManager:close(dialog)
                say(ok and _("Saved.") or _("The token couldn’t be saved."))
            end },
        } },
    }
    UIManager:show(dialog)
    dialog:onShowKeyboard()
end

function Earmark:toggleFollow()
    local on = not G_reader_settings:isTrue("earmark_follow")
    G_reader_settings:saveSetting("earmark_follow", on)
    if not self.follow then return end
    if on then self.follow:start() else self.follow:stop() end
end

function Earmark:addToMainMenu(menu_items)
    menu_items.earmark = {
        text = _("Earmark"),
        sorting_hint = "tools",
        sub_item_table = {
            { text = _("Sync this book now"), enabled_func = function() return self.state ~= nil end, callback = function() self:sync("menu") end },
            { text = _("Get books from Earmark"), callback = function() self:lookForBooks(true) end },
            {
                text = _("Follow the audiobook"),
                help_text = _("While a book plays in Earmark on another device, the paragraph being read out is underlined here and the pages turn by themselves. Wi-Fi and the screen stay on meanwhile."),
                checked_func = function() return G_reader_settings:isTrue("earmark_follow") end,
                callback = function() self:toggleFollow() end,
            },
            { text_func = function() return readToken() and _("Replace the GitHub token") or _("Add a GitHub token") end, keep_menu_open = true, callback = function() self:askToken() end },
        },
    }
end

return Earmark

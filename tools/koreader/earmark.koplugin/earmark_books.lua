-- Books sent from Earmark: downloads them from the user's own read-along server, which deletes its copy once told that all of
-- it is here (tools/readalong/server/pickup.py). Nothing here knows of the debrid service.
-- It asks nothing and opens nothing: the book is put with the others, beside KOReader, and a line on the screen says so.
local Device = require("device")
local InfoMessage = require("ui/widget/infomessage")
local Notification = require("ui/widget/notification")
local UIManager = require("ui/uimanager")
local util = require("util")
local _ = require("gettext")
local Follow = require("earmark_follow")
local core = require("earmark_core")
local fetch = require("earmark_fetch")
local request = require("earmark_request")

local TRIES = 3 -- by itself; then not again until KOReader is started anew or someone asks

local books = {}
local tries = {} -- by id
-- The one download there is at a time. It belongs to no open book, so it goes on when one is opened or closed.
local loader = setmetatable({ active = true, patience = 330 }, { __index = Follow }) -- longer than earmark_fetch.lua may take

local function size_of(path)
    local f = io.open(path, "rb")
    if not f then return nil end
    local size = f:seek("end")
    f:close()
    return size
end

--- Where the other books are: the folder KOReader's file list starts in.
local function folder()
    return G_reader_settings:readSetting("home_dir") or (Device:isKindle() and "/mnt/us/documents") or Device.home_dir
end

--- A free name for it, or the one it already has here.
local function path_for(dir, book)
    local name = core.file_name(book.title, book.author)
    for n = 1, 99 do
        local path = ("%s/%s%s.epub"):format(dir, name, n > 1 and (" (%d)"):format(n) or "")
        local size = size_of(path)
        if not size or size == book.size then return path, size ~= nil end
    end
end

--- In a process of its own. status: 200 when the book is here, 404 when the server no longer has it.
local function download(book)
    local dir = folder()
    if not dir or not util.makePath(dir) then return {} end
    local path, here = path_for(dir, book)
    if not path then return {} end
    local headers = { ["Authorization"] = "Bearer " .. book.code, ["User-Agent"] = "Earmark-KOReader" }
    if not here then
        local part = path .. ".part"
        local status = fetch(book.url, headers, part)
        if status ~= 200 or size_of(part) ~= book.size or not os.rename(part, path) then
            os.remove(part)
            return { status = status == 404 and 404 or 0 }
        end
    end
    -- Only now may the server delete it. Not heard, it does so by itself after a week.
    pcall(request, "DELETE", book.url, headers)
    return { status = 200 }
end

local function done(id)
    local got = G_reader_settings:readSetting("earmark_got") or {}
    got[id] = true
    G_reader_settings:saveSetting("earmark_got", got)
end

local function show_in_list()
    local ok, FileManager = pcall(require, "apps/filemanager/filemanager")
    if ok and FileManager.instance then FileManager.instance:onRefresh() end
end

function loader:answered(answer)
    local book = self.book
    self.book = nil
    if answer.status == 200 then
        done(book.id)
        show_in_list()
        UIManager:show(Notification:new{ text = _("New from Earmark: ") .. book.title })
    elseif answer.status == 404 then
        done(book.id)
        UIManager:show(InfoMessage:new{ text = book.title .. "\n\n" .. _("The book is no longer on your server. Send it again from Earmark.") })
    elseif tries[book.id] >= TRIES then
        UIManager:show(InfoMessage:new{ text = book.title .. "\n\n" .. _("The book didn’t arrive. To try again: Tools → Earmark → Get books from Earmark.") })
    else
        return -- the next look at what is waiting tries again
    end
    if self.waiting then books.take(self.waiting, self.now) end -- there may be another
end

function loader:unanswered() self:answered({ status = 0 }) end

local function usable(book)
    return type(book) == "table" and type(book.id) == "string" and type(book.title) == "string" and type(book.code) == "string"
        and type(book.size) == "number" and type(book.expires) == "number" and type(book.url) == "string" and book.url:find("^https://") ~= nil
end

--- Whether one broke off that should be tried again, though nothing new was sent.
function books.unfinished()
    if loader.book then return false end
    for _id, n in pairs(tries) do if n < TRIES then return true end end
    return false
end

--- Starts downloading what is waiting, one after the other. now: seconds since 1970. by_hand: also what failed too often.
-- True when there was something.
function books.take(waiting, now, by_hand)
    loader.waiting, loader.now = waiting, now
    if by_hand then tries = {} end
    if loader.book then
        if by_hand then tries[loader.book.id] = 1 end
        return true
    end
    local got, known, left = G_reader_settings:readSetting("earmark_got") or {}, {}, {}
    local next_one
    for _key, book in pairs(waiting) do
        if usable(book) then
            if got[book.id] then known[book.id] = true
            elseif book.expires / 1000 > now then
                left[book.id] = tries[book.id]
                if (tries[book.id] or 0) < TRIES and (not next_one or book.expires < next_one.expires) then next_one = book end
            end
        end
    end
    G_reader_settings:saveSetting("earmark_got", known) -- those Earmark no longer lists need no remembering
    tries = left
    if not next_one then return false end
    tries[next_one.id] = (tries[next_one.id] or 0) + 1
    loader.book = next_one
    loader:beside(function() return download(next_one) end)
    return true
end

return books

-- Books sent from Earmark: downloads them from the user's own read-along server, which deletes its copy once told that all of
-- it is here (tools/readalong/server/pickup.py). Nothing here knows of the debrid service.
local ConfirmBox = require("ui/widget/confirmbox")
local Device = require("device")
local InfoMessage = require("ui/widget/infomessage")
local UIManager = require("ui/uimanager")
local util = require("util")
local logger = require("logger")
local _ = require("gettext")
local core = require("earmark_core")
local fetch = require("earmark_fetch")
local request = require("earmark_request")

local books = {}
local put_off = {} -- by id: "Not now", until KOReader is started again

local function say(text) UIManager:show(InfoMessage:new{ text = text }) end

local function size_of(path)
    local f = io.open(path, "rb")
    if not f then return nil end
    local size = f:seek("end")
    f:close()
    return size
end

local function folder()
    local home = G_reader_settings:readSetting("home_dir") or (Device:isKindle() and "/mnt/us/documents") or Device.home_dir
    return home and home .. "/Earmark"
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

local function done(id)
    local got = G_reader_settings:readSetting("earmark_got") or {}
    got[id] = true
    G_reader_settings:saveSetting("earmark_got", got)
end

--- Gives the path, or nil and what went wrong.
function books.download(book)
    local dir = folder()
    if not dir or not util.makePath(dir) then return nil, _("The folder for the book couldn’t be made.") end
    local path, here = path_for(dir, book)
    if not path then return nil, _("The book couldn’t be saved.") end
    local headers = { ["Authorization"] = "Bearer " .. book.code, ["User-Agent"] = "Earmark-KOReader" }
    if not here then
        local part = path .. ".part"
        local status = fetch(book.url, headers, part)
        if status ~= 200 or size_of(part) ~= book.size then
            os.remove(part)
            if status == 404 then
                done(book.id)
                return nil, _("The book is no longer on your server. Send it again from Earmark.")
            end
            return nil, _("The book didn’t arrive completely. Try again from Tools → Earmark → Get books from Earmark.")
        end
        if not os.rename(part, path) then
            os.remove(part)
            return nil, _("The book couldn’t be saved.")
        end
    end
    done(book.id)
    -- Only now may the server delete it. Not heard, it does so by itself after a week.
    pcall(request, "DELETE", book.url, headers)
    return path
end

local function usable(book)
    return type(book) == "table" and type(book.id) == "string" and type(book.title) == "string" and type(book.code) == "string"
        and type(book.size) == "number" and type(book.expires) == "number" and type(book.url) == "string" and book.url:find("^https://") ~= nil
end

--- Offers the first book that is waiting; open(path) opens it. now: seconds since 1970. again: also those put off. True when there was one.
function books.offer(waiting, now, open, again)
    local got, known = G_reader_settings:readSetting("earmark_got") or {}, {}
    local next_one
    for _key, book in pairs(waiting) do
        if usable(book) then
            if got[book.id] then known[book.id] = true
            elseif book.expires / 1000 > now and (again or not put_off[book.id]) and (not next_one or book.expires < next_one.expires) then next_one = book end
        end
    end
    G_reader_settings:saveSetting("earmark_got", known) -- those Earmark no longer lists need no remembering
    if not next_one then return false end
    put_off[next_one.id] = true -- asked once
    UIManager:show(ConfirmBox:new{
        text = _("Sent from Earmark:") .. "\n\n" .. next_one.title .. (type(next_one.author) == "string" and "\n" .. next_one.author or ""),
        ok_text = _("Download and open"),
        cancel_text = _("Not now"),
        ok_callback = function()
            local busy = InfoMessage:new{ text = _("Downloading…") }
            UIManager:show(busy)
            UIManager:forceRePaint()
            local ok, path, why = pcall(books.download, next_one)
            UIManager:close(busy)
            if not ok then
                logger.warn("Earmark: download failed:", path)
                path, why = nil, _("The book couldn’t be downloaded.")
            end
            if path then open(path) else say(why) end
        end,
    })
    return true
end

return books

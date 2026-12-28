-- The gist the plugin shares with Earmark. It reads Earmark's file and writes only its own.
local json = require("json")
local gist = { TO_READER = "earmark-to-reader.json", FROM_READER = "earmark-from-reader.json", LIVE = "earmark-live.json", BOOKS = "earmark-books.json" }
local API = "https://api.github.com"

--- request(method, url, headers, body) gives status, body and response headers; status nil when there is no connection.
local function call(request, token, method, path, body)
    local status, text, headers = request(method, API .. path, {
        ["Authorization"] = "Bearer " .. token,
        ["Accept"] = "application/vnd.github+json",
        ["User-Agent"] = "Earmark-KOReader",
        ["Content-Type"] = "application/json",
    }, body and json.encode(body))
    if not status then return nil, "No connection to GitHub." end
    if status == 401 or status == 403 then return nil, "GitHub didn’t accept the token. It needs the “gist” scope." end
    if status == 404 then return nil, "gone" end
    if status < 200 or status > 299 then return nil, ("GitHub answered %d."):format(status) end
    local ok, value = pcall(json.decode, text)
    if not ok or type(value) ~= "table" then return nil, "GitHub’s answer couldn’t be read." end
    return value, nil, headers or {}
end

function gist.find(request, token)
    for page = 1, 10 do
        local list, err = call(request, token, "GET", "/gists?per_page=100&page=" .. page)
        if not list then return nil, err end
        for _, g in ipairs(list) do
            if type(g.files) == "table" and g.files[gist.TO_READER] then return g.id end
        end
        if #list < 100 then break end
    end
    return nil, "Turn on “Kindle with KOReader” in Earmark’s settings first."
end

local function books(files, name)
    local file = type(files) == "table" and files[name]
    local ok, value = pcall(json.decode, type(file) == "table" and file.content or "")
    return ok and type(value) == "table" and type(value.books) == "table" and value.books or {}
end

--- Earmark's books, the plugin's own, those waiting to be downloaded, and the Date header.
function gist.read(request, token, id)
    local g, err, headers = call(request, token, "GET", "/gists/" .. id)
    if not g then return nil, err end
    return { to = books(g.files, gist.TO_READER), from = books(g.files, gist.FROM_READER), waiting = books(g.files, gist.BOOKS), date = headers.date }
end

--- One file: the status, and for 200 the file and the tag to ask with next time, so that nothing is sent (304) while the gist is the
-- same. The Date header comes with every answer.
local function changed(request, token, id, etag, name)
    local status, text, headers = request("GET", API .. "/gists/" .. id, {
        ["Authorization"] = "Bearer " .. token,
        ["Accept"] = "application/vnd.github+json",
        ["User-Agent"] = "Earmark-KOReader",
        ["If-None-Match"] = etag,
    })
    headers = headers or {}
    if status ~= 200 then return status, nil, nil, headers.date end
    local g = json.decode(text)
    local file = g.files and g.files[name]
    local ok, value = pcall(json.decode, type(file) == "table" and file.content or "")
    return status, ok and type(value) == "table" and value or nil, headers.etag, headers.date
end

--- What is being played.
function gist.live(request, token, id, etag) return changed(request, token, id, etag, gist.LIVE) end

--- The books waiting to be downloaded.
function gist.waiting(request, token, id, etag)
    local status, value, tag, date = changed(request, token, id, etag, gist.BOOKS)
    return status, value and value.books, tag, date
end

function gist.write(request, token, id, from)
    local ok, err = call(request, token, "PATCH", "/gists/" .. id,
        { files = { [gist.FROM_READER] = { content = json.encode({ v = 1, books = from }) } } })
    return ok ~= nil, err
end

return gist

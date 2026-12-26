-- What the plugin decides, without anything of KOReader in it (tested by ../test.lua).
-- The files it exchanges with Earmark are described in src/kindle/format.ts.
local core = {}

--- A number for a paragraph's text; the same as checkOf in src/kindle/format.ts.
function core.check(text)
    local hash, n = 5381, 0
    for i = 1, #(text or "") do
        local c = text:byte(i)
        if c >= 65 and c <= 90 then c = c + 32 end
        if (c >= 97 and c <= 122) or (c >= 48 and c <= 57) then
            hash = (hash * 33 + c) % 4294967296
            n = n + 1
            if n == 60 then break end
        end
    end
    return n < 12 and 0 or hash
end

--- The path with the number of its file moved: KOReader may count the files of a book differently.
function core.shifted(xp, by)
    local head, n, rest = xp:match("^(/body/DocFragment)%[(%d+)%](.*)$")
    if not head then
        head, rest = xp:match("^(/body/DocFragment)([/.].*)$")
        n = 1
    end
    if not head then return nil end
    n = tonumber(n) + by
    return n >= 1 and ("%s[%d]%s"):format(head, n, rest) or nil
end

--- How far this file's numbering is from Earmark's when it is the same book, else nil. text(xp) gives a paragraph's text.
function core.match(probes, text)
    if type(probes) ~= "table" or #probes < 2 then return nil end
    local need = #probes >= 4 and #probes - 1 or #probes
    for _, by in ipairs({ 0, 1, -1, 2, -2, 3, -3 }) do
        local hits = 0
        for _, probe in ipairs(probes) do
            local xp = core.shifted(probe[1], by)
            if xp and core.check(text(xp)) == probe[2] then hits = hits + 1 end
        end
        if hits >= need then return by end
    end
    return nil
end

--- Seconds since 1970 from an HTTP Date header: a Kindle's own clock is often wrong.
function core.http_time(date)
    local d, mon, y, h, m, s = (date or ""):match("(%d+) (%a+) (%d%d%d%d) (%d+):(%d+):(%d+)")
    local months = { Jan = 1, Feb = 2, Mar = 3, Apr = 4, May = 5, Jun = 6, Jul = 7, Aug = 8, Sep = 9, Oct = 10, Nov = 11, Dec = 12 }
    local mo = months[mon]
    if not mo then return nil end
    y = tonumber(y)
    if mo <= 2 then y, mo = y - 1, mo + 12 end
    local days = 365 * y + math.floor(y / 4) - math.floor(y / 100) + math.floor(y / 400) + math.floor((153 * (mo - 3) + 2) / 5) + tonumber(d) - 719469
    return days * 86400 + tonumber(h) * 3600 + tonumber(m) * 60 + tonumber(s)
end

--- What to do now. state: seen and sent (ms, on GitHub's clock); read: whether pages were turned since the last sync.
-- "jump" to where the listening is, "send" the page, "ask" which of the two, or nil when there is nothing new.
function core.decide(state, spot, read)
    local listened = spot and spot.at > math.max(state.seen or 0, state.sent or 0)
    if listened then return read and "ask" or "jump" end
    return read and "send" or nil
end

return core

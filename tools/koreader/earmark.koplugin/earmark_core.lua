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

--- A name for a book's file, without what a Kindle's disk (FAT) refuses, and never cut inside a letter.
function core.file_name(title, author)
    local name = type(author) == "string" and author ~= "" and title .. " - " .. author or title
    name = name:gsub('[%c/\\:*?"<>|]', " "):gsub("%s+", " ")
    if #name > 120 then
        local to = 120
        while to > 0 and name:byte(to + 1) >= 128 and name:byte(to + 1) < 192 do to = to - 1 end
        name = name:sub(1, to)
    end
    name = name:gsub("^[%s.]+", ""):gsub("[%s.]+$", "")
    return name ~= "" and name or "Book"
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

--- The path with the number of its last element moved: another copy of the same book may have some empty paragraphs more.
function core.moved(xp, by)
    if by == 0 then return xp end
    local head, n = xp:match("^(.*)%[(%d+)%]$")
    if not head or head:match("DocFragment$") then
        if xp:match("DocFragment[^/]*$") or xp:match("/body$") then return nil end
        head, n = xp:gsub("%[%d+%]$", ""), 1 -- a lone one has no number
    end
    n = tonumber(n) + by
    return n >= 1 and ("%s[%d]"):format(head, n) or nil
end

local REACH = 30
--- The nearest paragraph with this check around a path, and how many further on it is; looked for first where the last one was
-- (off). Nil when there is none, or when the text is too short to tell.
function core.near(xp, check, text, off)
    if check == 0 then return nil end
    off = off or 0
    for d = 0, REACH do
        for _, by in ipairs(d == 0 and { off } or { off + d, off - d }) do
            local there = core.moved(xp, by)
            if there and core.check(text(there)) == check then return there, by end
        end
    end
    return nil
end

--- As core.match, for another copy of the same edition, with its paragraphs numbered differently: how far the files are, and the paragraphs.
function core.match_near(probes, text)
    if type(probes) ~= "table" or #probes < 4 then return nil end
    for _, by in ipairs({ 0, 1, -1, 2, -2, 3, -3 }) do
        local missed, off = 0, nil
        for _, probe in ipairs(probes) do
            local xp = core.shifted(probe[1], by)
            local there, o
            if xp then there, o = core.near(xp, probe[2], text, off) end
            if there then off = o else missed = missed + 1 end
            if missed > 1 then break end -- another edition has some of the same paragraphs, never nearly all
        end
        if missed <= 1 then return by, off end
    end
    return nil
end

local INLINE = { a = true, abbr = true, b = true, big = true, cite = true, code = true, em = true, font = true, i = true, q = true, s = true, small = true, span = true, strong = true, sub = true, sup = true, u = true }
--- The paragraph a place is in.
function core.paragraph(xp)
    xp = xp:gsub("/text%(%).*$", ""):gsub("%.%d+$", "")
    while INLINE[xp:match("/([%a]+)[%[%]%d]*$") or ""] do xp = xp:gsub("/[^/]*$", "") end
    return xp
end

--- How far GitHub's clock is ahead of this one, as a range: { least, most } in seconds. A Date header has whole seconds only, so
-- each answer narrows it. One that doesn't fit means that this clock was set, and starts it again. sent, got: this clock's, around the question.
function core.clock(range, date, sent, got)
    if not date then return range end
    local least, most = date - got, date + 1 - sent
    if range and math.max(range[1], least) <= math.min(range[2], most) then
        return { math.max(range[1], least), math.min(range[2], most) }
    end
    return { least, most }
end

--- The second of the audio being played now (ms, on GitHub's clock).
function core.heard(live, now)
    if not live.playing then return live.time end
    return live.time + math.max(0, now - live.at) / 1000 * live.rate
end

--- Which of the lines, { second, place, check }, is being read out at a second: the first one, too, a little before it starts.
function core.line_at(lines, time)
    local n = 1
    while lines[n + 1] and lines[n + 1][1] <= time do n = n + 1 end
    return n
end

--- The lines with each run of very short ones, such as "Yes." and "No.", made into one: an e-ink screen can't keep up with them. A line
-- ends where the next one begins, so leaving out the later ones of a run underlines them with its first. shortest: seconds of the audio.
function core.joined(lines, shortest)
    local out = {}
    for n, line in ipairs(lines) do
        local first, after = out[#out], lines[n + 1]
        local short = after and after[1] - line[1] < shortest
        if not (first and short and line[1] - first[1] < shortest) then out[#out + 1] = line end
    end
    return out
end

--- What to do now. state: seen and sent (ms, on GitHub's clock); read: whether pages were turned since the last sync.
-- "jump" to where the listening is, "send" the page, "ask" which of the two, or nil when there is nothing new.
function core.decide(state, spot, read)
    local listened = spot and spot.at > math.max(state.seen or 0, state.sent or 0)
    if listened then return read and "ask" or "jump" end
    return read and "send" or nil
end

return core

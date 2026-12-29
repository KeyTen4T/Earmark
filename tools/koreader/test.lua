-- Runs the plugin itself against a made-up KOReader and a made-up GitHub: python3 tools/koreader/run_lua.py tools/koreader/test.lua
package.path = "earmark.koplugin/?.lua;" .. package.path

-- ---- A small JSON, standing in for KOReader's ----
local json = {}
function json.encode(v)
    local t = type(v)
    if t == "string" then return '"' .. v:gsub('[%c"\\]', function(c) return ("\\u%04x"):format(c:byte()) end) .. '"' end
    if t == "number" then return ("%.14g"):format(v) end
    if t ~= "table" then return tostring(v) end
    local out = {}
    if #v > 0 then
        for _, x in ipairs(v) do out[#out + 1] = json.encode(x) end
        return "[" .. table.concat(out, ",") .. "]"
    end
    for k, x in pairs(v) do out[#out + 1] = json.encode(tostring(k)) .. ":" .. json.encode(x) end
    return "{" .. table.concat(out, ",") .. "}"
end
function json.decode(s)
    local i, value = 1, nil
    local function space() i = s:find("[^%s]", i) or #s + 1 end
    local function str()
        local out = {}
        i = i + 1
        while true do
            local c = s:sub(i, i)
            assert(c ~= "", "unfinished string")
            if c == '"' then i = i + 1; return table.concat(out) end
            if c == "\\" then
                local e = s:sub(i + 1, i + 1)
                if e == "u" then
                    local n = tonumber(s:sub(i + 2, i + 5), 16)
                    out[#out + 1] = n < 128 and string.char(n) or "?"
                    i = i + 6
                else out[#out + 1] = ({ n = "\n", t = "\t" })[e] or e; i = i + 2 end
            else out[#out + 1] = c; i = i + 1 end
        end
    end
    function value()
        space()
        local c = s:sub(i, i)
        if c == '"' then return str() end
        if c == "{" or c == "[" then
            local out, close = {}, c == "{" and "}" or "]"
            i = i + 1; space()
            while s:sub(i, i) ~= close do
                if c == "{" then space(); local k = str(); space(); assert(s:sub(i, i) == ":"); i = i + 1; out[k] = value()
                else out[#out + 1] = value() end
                space()
                if s:sub(i, i) == "," then i = i + 1 else assert(s:sub(i, i) == close, "bad list") end
            end
            i = i + 1
            return out
        end
        local word = s:match("^[%w%.%+%-]+", i)
        assert(word, "bad JSON"); i = i + #word
        if word == "true" then return true elseif word == "false" then return false elseif word == "null" then return nil end
        return assert(tonumber(word), "bad number")
    end
    return value()
end

-- ---- KOReader ----
local shown, scheduled, online = {}, {}, true
local settings = {}
local function widget(kind) return { new = function(_, o) o.kind = kind; return o end } end
local fakes = {
    ["json"] = json, ["gettext"] = function(s) return s end,
    ["logger"] = { warn = function(...) print("warn", ...) end },
    ["datastorage"] = { getSettingsDir = function() return os.getenv("TMPDIR") or "/tmp" end },
    ["ui/event"] = { new = function(_, name, ...) return { name = name, args = { ... } } end },
    ["ui/widget/confirmbox"] = widget("ask"), ["ui/widget/infomessage"] = widget("say"),
    ["ui/widget/inputdialog"] = widget("input"), ["ui/widget/notification"] = widget("note"),
    ["ui/network/manager"] = { isOnline = function() return online end, runWhenOnline = function(_, f) online = true; f() end },
    ["ui/uimanager"] = { show = function(_, w) shown[#shown + 1] = w end, scheduleIn = function(_, s, f) if s < 20 then scheduled[#scheduled + 1] = f end end, close = function() end },
}
-- Following: a clock that is moved by hand, questions answered at once, and pages of ten paragraphs.
local clock, later, slept = 0, {}, nil
fakes["socket"] = { gettime = function() return clock end }
fakes["device"] = { isKindle = function() return true end }
fakes["pluginshare"] = {}
fakes["ui/size"] = { line = { thick = 2 } }
fakes["ui/geometry"] = { boundingBox = function(b) return b[1] end }
fakes["ui/network/manager"].isConnected = function() return online end
fakes["ui/uimanager"].setDirty = function() end
fakes["ui/uimanager"].forceRePaint = function() end
local TMP = os.getenv("TMPDIR") or "/tmp"
fakes["util"] = { makePath = function(dir) local r = os.execute_real("mkdir -p '" .. dir .. "'"); return r == 0 or r == true end }
os.execute_real = os.execute
fakes["ui/uimanager"].unschedule = function(_, f) for i = #later, 1, -1 do if later[i].f == f then table.remove(later, i) end end end
os.execute = function(c) slept = c:match("preventScreenSaver (%d)") == "1" end
do
    local pipes, n = {}, 0
    fakes["ffi/util"] = {
        runInSubProcess = function(f) n = n + 1; f(n, n); return n, n end,
        writeToFD = function(fd, s) pipes[fd] = s end, readAllFromFD = function(fd) return pipes[fd] end,
        getNonBlockingReadSize = function(fd) return pipes[fd] and #pipes[fd] or 0 end, isSubProcessDone = function() return true end, terminateSubProcess = function() end,
    }
end
fakes["ui/widget/container/widgetcontainer"] = { extend = function(_, class)
    class.new = function(self, o) setmetatable(o, { __index = self }); o:init(); return o end
    return class
end }
for name, m in pairs(fakes) do package.preload[name] = function() return m end end
G_reader_settings = { isTrue = function(_, k) return settings[k] == true end, readSetting = function(_, k) return settings[k] end, saveSetting = function(_, k, v) settings[k] = v end, delSetting = function(_, k) settings[k] = nil end }

-- ---- GitHub ----
local core = dofile("earmark.koplugin/earmark_core.lua")
local files, calls, answer = {}, {}, nil
local server = {}
local NOW = os.time() + 7200 -- this Kindle's clock is two hours slow
package.preload["earmark_request"] = function()
    return function(method, url, headers, body)
        calls[#calls + 1] = method
        if url:find("^https://home.example/") then
            assert(method == "DELETE" and headers.Authorization == "Bearer c0de", "the server gets the book's code, never the GitHub token")
            server.told = (server.told or 0) + 1
            return 200, "{}"
        end
        assert(headers.Authorization == "Bearer tok" and not url:find("tok"), "the token goes in the header only")
        if answer then return answer, "" end
        local date = os.date("!%a, %d %b %Y %H:%M:%S GMT", NOW)
        if url:find("/gists%?") then return 200, json.encode({ { id = "other", files = { x = { a = 1 } } }, { id = "g1", files = { ["earmark-to-reader.json"] = { a = 1 } } } }) end
        if not url:find("/gists/g1$") then return 404, "" end
        if method == "PATCH" then
            for name, f in pairs(json.decode(body).files) do
                assert(name == "earmark-from-reader.json", "writes only its own file")
                files[name] = f
            end
        end
        local tag = "t" .. ((files["earmark-live.json"] or {}).content or "") .. ((files["earmark-books.json"] or {}).content or "")
        if headers["If-None-Match"] == tag then return 304, "", { date = os.date("!%a, %d %b %Y %H:%M:%S GMT", 5000 + math.floor(clock)) } end
        if clock > 0 then date = os.date("!%a, %d %b %Y %H:%M:%S GMT", 5000 + math.floor(clock)) end
        return 200, json.encode({ files = files }), { date = date, etag = tag }
    end
end

-- ---- The read-along server, holding a book ----
package.preload["earmark_fetch"] = function()
    return function(url, headers, path)
        assert(url == "https://home.example/readalong/v1/pickups/p1" and headers.Authorization == "Bearer c0de")
        server.asked = (server.asked or 0) + 1
        if server.status then return server.status end
        local out = io.open(path, "wb"); out:write(server.sends); out:close()
        return 200
    end
end

-- ---- A book, whose files this reader counts one further than Earmark ----
local text = {}
for f = 1, 5 do for p = 1, 20 do text[("/body/DocFragment[%d]/body/p[%d]"):format(f + 1, p)] = ("File %d has a paragraph %d about the harbour"):format(f, p) end end
local P = function(f, p) return ("/body/DocFragment[%d]/body/p[%d]"):format(f, p) end
local function told(f, p, at)
    local probes = {}
    for n = 1, 5 do probes[n] = { P(n, 7), core.check(text[P(n + 1, 7)]) } end
    files["earmark-to-reader.json"] = { content = json.encode({ v = 1, books = { hash = { title = "T", epub = "e1", probes = probes, xp = P(f, p), check = core.check(text[P(f + 1, p)]), at = at } } }) }
end
local function sent() return json.decode((files["earmark-from-reader.json"] or { content = '{"books":{}}' }).content).books.hash end

local Earmark = dofile("earmark.koplugin/main.lua")
local kept = {}
local function open(at)
    local place, stack = at, 0
    local ui
    ui = {
        menu = { registerToMainMenu = function() end }, rolling = { getLastProgress = function() return place end },
        document = { isXPointerInDocument = function(_, xp) return text[xp] ~= nil end, getTextFromXPointer = function(_, xp) return text[xp] end },
        doc_settings = { readSetting = function(_, k) return kept[k] end, saveSetting = function(_, k, v) kept[k] = v end },
        link = { addCurrentLocationToStack = function() stack = stack + 1 end },
    }
    local plugin = Earmark:new{ ui = ui }
    ui.handleEvent = function(_, e) assert(e.name == "GotoXPointer"); plugin:onPageUpdate(); place = e.args[1] end -- told before the place is known, as KOReader does
    shown = {}
    plugin:onReaderReady()
    while #scheduled > 0 do table.remove(scheduled, 1)() end
    return { plugin = plugin, turn = function(xp) plugin:onPageUpdate(); place = xp .. "/text().12" end, place = function() return place end, stack = function() return stack end }
end
local function last() return shown[#shown] or {} end

-- ---- Tests ----
local count = 0
local function test(name, f)
    local ok, err = pcall(f)
    count = count + 1
    if not ok then error("not ok: " .. name .. "\n" .. tostring(err), 0) end
end

local f = io.open("checks.json"); local checks = json.decode(f:read("*a"):gsub("\\", "\\")); f:close()
test("counts a paragraph as Earmark does", function() for _, c in ipairs(checks) do assert(core.check(c[1]) == c[2], c[1]) end; assert(#checks >= 7) end)
test("reads GitHub's date", function()
    assert(core.http_time("Sat, 26 Dec 2026 22:30:09 GMT") == 1798324209)
    assert(core.http_time("Thu, 29 Feb 2024 00:00:00 GMT") == 1709164800)
    assert(core.http_time(nil) == nil)
end)
test("moves a path between two ways of counting", function()
    assert(core.shifted("/body/DocFragment[3]/body/p[2]/text().5", 1) == "/body/DocFragment[4]/body/p[2]/text().5")
    assert(core.shifted("/body/DocFragment/body/p", 0) == "/body/DocFragment[1]/body/p")
    assert(core.shifted("/body/DocFragment[1]/body", -1) == nil and core.shifted("/html/p", 0) == nil)
end)

local token_file = fakes.datastorage.getSettingsDir() .. "/earmark-token.txt"
os.remove(token_file)
test("does nothing without a token", function() told(2, 5, 1000); local b = open(P(1, 1)); assert(#calls == 0 and b.place() == P(1, 1)) end)
do local t = io.open(token_file, "w"); t:write(" tok\n"); t:close() end

test("opens where the listening stopped, once, and can go back", function()
    kept = {}
    local b = open(P(1, 1))
    assert(b.place() == P(3, 5) and b.stack() == 1, b.place())
    b.plugin:onCloseDocument()
    assert(sent() == nil, "a jump is not reading")
    b = open(P(3, 5))
    assert(b.stack() == 0)
end)
test("sends the page that was reached, in Earmark's counting and GitHub's time", function()
    local b = open(P(3, 5))
    b.turn(P(4, 9))
    b.plugin:onSuspend()
    assert(sent().xp == P(3, 9) .. "/text().12" and sent().epub == "e1", sent().xp)
    assert(math.abs(sent().at / 1000 - NOW) < 5, "not the Kindle's own clock")
    local n = #calls
    b.plugin:onCloseDocument()
    assert(#calls == n, "nothing new, nothing sent")
end)
test("asks when there was both reading and listening, and never while leaving", function()
    local b = open(P(4, 9))
    online = false; b.turn(P(4, 12)); told(4, 4, (NOW + 60) * 1000)
    online = true
    local before = sent().at
    b.plugin:onSuspend()
    assert(sent().at == before and b.place():find("p%[12%]"), "left for later")
    b.plugin:onNetworkConnected()
    assert(last().kind == "ask")
    local ask = last()
    b.plugin:onNetworkConnected()
    assert(last() == ask, "asks once")
    ask.cancel_callback()
    assert(sent().xp:find("p%[12%]") and last().kind == "say")
    b.turn(P(5, 1)); told(2, 2, (NOW + 9999) * 1000)
    b.plugin:sync("menu"); last().ok_callback()
    assert(b.place() == P(3, 2))
end)
test("a choice for this page counts as later than the listening", function()
    kept = {}
    told(2, 2, (NOW - 5) * 1000)
    local b = open(P(1, 1)); b.turn(P(2, 2)); told(3, 3, (NOW - 2) * 1000)
    b.plugin:sync("menu"); last().cancel_callback()
    assert(sent().at > (NOW - 2) * 1000)
end)
test("a page turned offline is sent later with the time it was turned", function()
    kept = {}; files["earmark-from-reader.json"] = nil; told(1, 1, 1000)
    local b = open(P(2, 1))
    online = false; b.turn(P(3, 3)); b.plugin:onCloseDocument(); assert(sent() == nil)
    kept.earmark.read_at = kept.earmark.read_at - 600
    online = true; open(P(3, 3) .. "/text().12")
    assert(math.abs(sent().at / 1000 - (NOW - 600)) < 5)
end)
test("leaves another book and another edition alone", function()
    kept = {}; files["earmark-from-reader.json"] = nil; told(2, 5, 1000)
    local real = text
    text = {}; for k in pairs(real) do text[k] = "Something else entirely in this one" end
    local b = open(P(1, 1)); b.turn(P(1, 9)); b.plugin:onCloseDocument()
    assert(b.stack() == 0 and sent() == nil)
    text = real
end)
test("stays put when the text at the place is not the same", function()
    kept = {}; told(2, 5, 1000)
    local was = text[P(3, 5)]; text[P(3, 5)] = "This paragraph was changed by somebody"
    local b = open(P(1, 1)); assert(b.stack() == 0 and last().kind == "say")
    text[P(3, 5)] = was
end)
test("trouble at GitHub is told only to someone who asked", function()
    kept = {}
    for _, status in ipairs({ 401, 500 }) do
        answer = status
        local b = open(P(1, 1)); assert(#shown == 0 and b.stack() == 0)
        b.plugin:sync("menu"); assert(last().kind == "say")
    end
    answer = nil
end)
test("finds a gist that was made again", function() settings.earmark_gist = "old"; kept = {}; local b = open(P(1, 1)); assert(b.stack() == 1 and settings.earmark_gist == "g1") end)
test("a PDF is left alone", function()
    local p = Earmark:new{ ui = { menu = { registerToMainMenu = function() end }, document = {} } }
    p:onReaderReady(); p:onPageUpdate(); p:onSuspend(); p:onCloseDocument(); p:onSaveSettings()
end)

-- ---- Following ----
test("GitHub's clock is known better with every answer, and again after this one was set", function()
    local r = core.clock(nil, 100, 50.2, 50.6) -- really 50.0 ahead
    assert(math.abs(r[1] - 49.4) < 1e-6 and math.abs(r[2] - 50.8) < 1e-6)
    r = core.clock(r, 103, 53.9, 53.95); assert(r[2] - r[1] < 1.1 and r[1] <= 50 and r[2] >= 50)
    r = core.clock(r, 110, 60.0, 60.1); assert(r[1] <= 50 and r[2] >= 50)
    r = core.clock(r, 500, 60, 60.1); assert(r[1] > 400)
    assert(core.clock(r, nil, 1, 2) == r)
end)
test("the line being read out", function()
    local lines = { { 10 }, { 20 }, { 20 }, { 30 } }
    assert(core.line_at(lines, 0) == 1 and core.line_at(lines, 19.9) == 1 and core.line_at(lines, 20) == 3 and core.line_at(lines, 99) == 4)
    assert(core.heard({ time = 5, at = 1000, rate = 2, playing = true }, 4000) == 11 and core.heard({ time = 5, at = 1000, rate = 2, playing = false }, 4000) == 5)
end)

local UI = fakes["ui/uimanager"]
--- Lets seconds go by, with everything that was due in them.
local function pass(s)
    local till = clock + s
    while true do
        local n
        for i, t in ipairs(later) do if t.at <= till and (not n or t.at < later[n].at) then n = i end end
        if not n then break end
        local t = table.remove(later, n)
        clock = math.max(clock, t.at); t.f()
    end
    clock = till
end
local function page_of(xp) local f, p = xp:match("DocFragment%[(%d+)%]/body/p%[(%d+)%]"); return (f - 2) * 2 + (tonumber(p) > 10 and 2 or 1) end
--- Five lines from paragraph p of a file on, each of ten seconds; time is where the player is at this moment.
local function playing(f, p, time, more)
    local lines = {}
    for n = 0, 4 do lines[n + 1] = { n * 10, P(f, p + n), core.check(text[P(f + 1, p + n)]) } end
    local probes = {}
    for n = 1, 5 do probes[n] = { P(n, 7), core.check(text[P(n + 1, 7)]) } end
    local live = { v = 1, book = "hash", epub = "e1", probes = probes, file = 1, time = time, at = (5000 + clock) * 1000, rate = 1, playing = true, lines = lines, to = P(f, p + 5), whole = true }
    live["until"] = 50
    for k, v in pairs(more or {}) do live[k] = v end
    files["earmark-live.json"] = { content = json.encode(live) }
end
local function follow(at)
    clock, later, kept, settings.earmark_follow, slept = 1, {}, {}, true, nil
    settings.earmark_unsent = nil; settings.earmark_gist = "g1"; files["earmark-to-reader.json"], files["earmark-from-reader.json"] = nil, nil
    UI.scheduleIn = function(_, s, f) later[#later + 1] = { at = clock + s, f = f } end
    local place, dialog, drawn = at, {}, {}
    local plugin
    local doc = {
        isXPointerInDocument = function(_, xp) return text[xp] ~= nil end, getTextFromXPointer = function(_, xp) return text[xp] end,
        getPageFromXPointer = function(_, xp) return page_of(xp) end, getCurrentPage = function() return page_of(place) end, getVisiblePageCount = function() return 1 end,
        getPageXPointer = function(_, n) return P(math.floor((n - 1) / 2) + 2, n % 2 == 1 and 1 or 11) end,
        getTextFromXPointers = function(_, a, b) return ("x"):rep(100 * (b:match("p%[(%d+)") - a:match("p%[(%d+)"))) end,
        getScreenBoxesFromPositions = function(_, a) return page_of(a) == page_of(place) and { { x = 0, y = 5, w = 100, h = 20, from = a } } or {} end,
    }
    local ui = {
        menu = { registerToMainMenu = function() end }, rolling = { getLastProgress = function() return place end }, document = doc, dialog = dialog,
        doc_settings = { readSetting = function(_, k) return kept[k] end, saveSetting = function(_, k, v) kept[k] = v end }, link = { addCurrentLocationToStack = function() end },
        view = { view_modules = {}, registerViewModule = function(v, k, m) v.view_modules[k] = m end,
            drawHighlightRect = function(_, _, _, _, rect, how) drawn[#drawn + 1] = how .. " " .. rect.from end },
    }
    plugin = Earmark:new{ ui = ui }
    ui.handleEvent = function(_, e) plugin:onPageUpdate(); place = e.args[1] end
    shown = {}
    plugin:onReaderReady()
    return {
        plugin = plugin, page = function() return page_of(place) end,
        drawn = function() drawn = {}; ui.view.view_modules.earmark_follow:paintTo({}, 0, 0); return table.concat(drawn, ",") end, turn = function(xp) plugin:onPageUpdate(); place = xp end,
        lit = function() local m = ui.view.view_modules.earmark_follow; return m and m.marked and m.marked.from end,
    }
end
test("highlights what is read out, and turns the page with it", function()
    clock = 1; playing(2, 8, 5); local b = follow(P(2, 1)); pass(4)
    assert(b.lit() == P(3, 8) and b.page() == 3 and slept == true and b.drawn() == "underscore " .. P(3, 8))
    pass(10); assert(b.lit() == P(3, 9) and b.page() == 3)
    pass(20); assert(b.lit() == P(3, 11) and b.page() == 4)
    assert(not b.plugin:hasRead(), "going along is not reading")
    b.plugin:onCloseDocument(); assert(sent() == nil and slept == false)
end)
test("asks for nothing twice, and hears of a pause and a skip", function()
    clock = 1; playing(2, 8, 5); local b = follow(P(2, 1)); pass(4)
    playing(2, 8, 12, { playing = false }); pass(6)
    assert(b.lit() == P(3, 9) and slept == false); pass(60); assert(b.lit() == P(3, 9))
    playing(2, 8, 41); pass(6); assert(b.lit() == P(3, 12) and b.page() == 4 and slept == true)
end)
test("a page turned by hand stays, until the reading is there", function()
    clock = 1; playing(2, 8, 5); local b = follow(P(2, 1)); pass(4)
    b.turn(P(5, 1)); pass(10); assert(b.page() == 7 and b.lit() == P(3, 9)); assert(not b.plugin:hasRead())
    b.turn(P(3, 1)); pass(20); assert(b.page() == 4, "goes along again")
end)
test("reading on after a pause is sent, without asking", function()
    clock = 1; playing(2, 8, 5); local b = follow(P(2, 1)); pass(4)
    playing(2, 8, 12, { playing = false }); pass(6)
    told(2, 9, (5000 + clock) * 1000); b.turn(P(4, 3)); b.plugin:onCloseDocument()
    assert(sent() and sent().xp:find(P(3, 3), 1, true), "sent")
end)
test("lets go when Earmark is no longer heard of", function()
    clock = 1; playing(2, 8, 45); local b = follow(P(2, 1)); pass(4); assert(b.lit() and slept)
    pass(60); assert(not b.lit() and slept == false and not b.plugin.follow:playing())
end)
test("a pause in another book, another edition and a changed text are left alone", function()
    clock = 1; playing(2, 8, 5, { book = "other", epub = "e2", probes = { { P(1, 1), 1 }, { P(2, 1), 2 } } })
    local b = follow(P(2, 1)); pass(30); assert(not b.lit() and b.page() == 1 and not slept)
    clock = 1; playing(2, 8, 5)
    local was = text[P(3, 8)]; text[P(3, 8)] = "This paragraph was changed by somebody"
    b = follow(P(2, 1)); pass(4); assert(not b.lit() and b.page() == 1)
    text[P(3, 8)] = was
end)
test("trouble and no connection are waited out", function()
    clock = 1; playing(2, 8, 5); online = false; local b = follow(P(2, 1)); pass(10); assert(not b.lit())
    online = true; answer = 500; pass(30); assert(not b.lit()); answer = nil
    playing(2, 8, 5); pass(45); assert(b.lit())
end)
test("switched off, nothing is asked", function()
    clock = 1; playing(2, 8, 5); local b = follow(P(2, 1)); b.plugin.watch:stop(); b.plugin:toggleFollow(); pass(5); local n = #calls
    pass(100); assert(#calls == n and not b.lit()); b.plugin:toggleFollow(); pass(5); assert(#calls > n)
end)
-- ---- Syncing by itself ----
--- A book open at a page and already known, nothing playing, Earmark's place told, the first sync done.
local function reading(at)
    clock = 1; files["earmark-live.json"], files["earmark-books.json"] = nil, nil
    local b = follow(at); b.plugin:toggleFollow() -- off
    told(1, 1, 1000); pass(4)
    b.turn(at); b.plugin:followed(); calls = {}
    return b
end
local function writes() local n = 0; for _, m in ipairs(calls) do if m == "PATCH" then n = n + 1 end end; return n end
test("a page read is sent by itself, without a word", function()
    local b = reading(P(2, 1)); shown = {}
    b.turn(P(3, 3)); pass(14); assert(#calls == 0); pass(3)
    assert(sent() and sent().xp == P(2, 3) and writes() == 1 and #shown == 0 and not b.plugin:hasRead())
    pass(3000); assert(#calls <= 12, "and then only the look for books every five minutes")
    local n = #calls; b.plugin:onCloseDocument(); assert(#calls == n, "nothing left to send")
end)
test("reading on is sent every two minutes at most, with the last page", function()
    local b = reading(P(2, 1))
    for n = 1, 12 do b.turn(P(3 + math.floor(n / 11), n)); pass(30) end
    assert(writes() >= 3 and writes() <= 4, writes()); pass(130)
    assert(sent().xp == P(3, 12) and not b.plugin:hasRead()); b.plugin:onCloseDocument()
end)
test("a page looked at and left again is not sent", function()
    local b = reading(P(2, 1)); b.turn(P(5, 1)); b.turn(P(2, 1)); pass(60); assert(#calls == 0); b.plugin:onCloseDocument()
end)
test("waking up goes to where the listening is, once Wi-Fi is back", function()
    local b = reading(P(2, 1)); b.plugin:onSuspend(); assert(#calls == 0)
    online = false; b.plugin:onResume(); told(3, 15, (5000 + clock) * 1000); pass(10); assert(#calls == 0 and b.page() == 1)
    online = true; pass(12); assert(b.page() == page_of(P(4, 15)) and last().kind == "note" and writes() == 0)
    b.plugin:onCloseDocument(); assert(sent() == nil, "a jump is not reading")
end)
test("without Wi-Fi it gives up waking, and a page goes out later", function()
    local b = reading(P(2, 1)); b.plugin:onSuspend(); online = false; b.plugin:onResume(); b.turn(P(3, 3)); pass(200)
    assert(#calls == 0 and sent() == nil); online = true; pass(130); assert(sent().xp == P(2, 3)); b.plugin:onCloseDocument()
end)
test("nothing is asked while asleep or once closed", function()
    local b = reading(P(2, 1)); b.turn(P(3, 3)); b.plugin:onSuspend(); assert(sent()); local n = #calls; pass(1000); assert(#calls == n)
    b.plugin:onResume(); b.plugin:onCloseDocument(); b.plugin:onCloseWidget(); n = #calls; pass(1000); assert(#calls == n)
end)
test("listened and read meanwhile: asks once, and never moves a page that is being read", function()
    local b = reading(P(2, 1)); told(4, 4, (5000 + clock) * 1000); b.turn(P(3, 3)); pass(20)
    assert(last().kind == "ask" and writes() == 0 and b.page() == page_of(P(3, 3))); local n = #calls
    b.turn(P(3, 5)); pass(250); assert(#calls == n)
    last().cancel_callback(); assert(sent().xp == P(2, 5)); b.plugin:onCloseDocument()
end)
test("trouble is waited out quietly, and a page turned while sending is kept", function()
    local b = reading(P(2, 1)); shown = {}; answer = 500; b.turn(P(3, 3)); pass(100); assert(#shown == 0 and #calls == 1)
    answer = nil; pass(60); assert(sent().xp == P(2, 3))
    b.turn(P(3, 5)); b.plugin:wasSent({ at = sent().at, here = P(3, 4) }); assert(b.plugin:hasRead() and b.plugin.state.read_at)
    b.plugin:onCloseDocument(); assert(sent().xp == P(2, 5))
end)
test("a book Earmark doesn't know is not asked about for every page", function()
    local b = reading(P(2, 1)); files["earmark-to-reader.json"] = nil; b.turn(P(3, 3)); pass(20); local n = #calls
    for p = 4, 9 do b.turn(P(3, p)); pass(45) end; assert(n == 1 and #calls <= n + 1, #calls); b.plugin:onCloseDocument()
end)
-- ---- Pages of books closed without a connection ----
--- The other book waiting, read a while ago; more changes what was kept of it.
local function other_waits(more)
    local e = { xp = P(4, 4), here = P(5, 4), epub = "e2", seen = 1000, read_at = os.time() - 600 }
    for k, v in pairs(more or {}) do e[k] = v end
    settings.earmark_unsent = { other = e }
end
--- Earmark's file with the other book in it too, listened to at a moment.
local function told_both(f, p, at, other_at)
    told(f, p, at); local all = json.decode(files["earmark-to-reader.json"].content)
    all.books.other = { title = "O", epub = "e2", probes = { { P(1, 1), 1 }, { P(2, 1), 2 } }, xp = P(1, 1), check = 0, at = other_at }
    files["earmark-to-reader.json"].content = json.encode(all)
end
local function sent_other() return json.decode((files["earmark-from-reader.json"] or { content = '{"books":{}}' }).content).books.other end
local function list() return Earmark:new{ ui = { menu = { registerToMainMenu = function() end } } } end
test("a book closed offline is sent from the file list, and doesn't ask or send again", function()
    local b = reading(P(2, 1)); online = false; b.turn(P(3, 3)); local read_at = b.plugin.state.read_at
    b.plugin:onCloseDocument(); b.plugin:onCloseWidget(); assert(sent() == nil and settings.earmark_unsent.hash)
    local p = list(); pass(30); assert(sent() == nil); online = true; pass(35)
    assert(sent() and sent().xp == P(2, 3) and writes() == 1, writes())
    assert(math.abs(sent().at / 1000 - (read_at + 5000 + clock - os.time())) < 40, "the time it was read")
    pass(300); assert(writes() == 1); p:onCloseWidget()
    local at = sent().at; told(4, 4, at + 60000) -- listened on from there
    later = {}; local c = open(P(3, 3))
    assert(c.plugin.state.sent == at and not c.plugin:hasRead() and not settings.earmark_unsent.hash)
    shown = {}; pass(3)
    assert(last().kind == "note" and c.place() == P(5, 4), "goes there without a question"); c.plugin:onCloseDocument(); c.plugin:onCloseWidget()
end)
test("a waiting page goes with the open book's, or by itself", function()
    local b = reading(P(2, 1)); told_both(1, 1, 1000, 1000); other_waits(); b.turn(P(3, 3)); pass(20)
    assert(sent().xp == P(2, 3) and sent_other().xp == P(4, 4) and writes() == 1 and settings.earmark_unsent.other.at)
    other_waits(); files["earmark-from-reader.json"] = nil; b.plugin:sync("open"); assert(sent_other() and settings.earmark_unsent.other.at)
    other_waits(); files["earmark-from-reader.json"] = nil; b.plugin:onSuspend(); b.plugin:onResume(); pass(6); assert(sent_other() and settings.earmark_unsent.other.at)
    b.plugin:onCloseDocument()
end)
test("one that was listened to since, or is another edition now, waits for its book to be opened", function()
    for _, how in ipairs({ { nil, 9e12 }, { { epub = "e9" }, 1000 } }) do
        local b = reading(P(2, 1)); told_both(1, 1, 1000, how[2]); other_waits(how[1]); b.plugin:sync("open")
        assert(not sent_other() and not settings.earmark_unsent.other and writes() == 0); b.plugin:onCloseDocument()
    end
end)
test("trouble while sending keeps the page", function()
    local b = reading(P(2, 1)); b.plugin:onCloseDocument(); b.plugin:onCloseWidget(); told_both(1, 1, 1000, 1000); other_waits()
    local p = list(); answer = 500; pass(130); answer = nil; assert(settings.earmark_unsent.other and not settings.earmark_unsent.other.at)
    pass(60); assert(sent_other() and settings.earmark_unsent.other.at); p:onCloseWidget(); settings.earmark_unsent = nil
end)
test("very short paragraphs in a row are underlined together", function()
    local function starts(...) local l = {}; for _, t in ipairs({ ... }) do l[#l + 1] = { t } end
        local out = {}; for _, x in ipairs(core.joined(l, 0.6)) do out[#out + 1] = x[1] end; return table.concat(out, " ") end
    assert(starts(0, 10, 20) == "0 10 20" and starts(0, 10, 10.3, 20) == "0 10 10.3 20", "one alone stays")
    assert(starts(0, 10, 10.2, 10.4, 10.9, 20) == "0 10 10.9 20", starts(0, 10, 10.2, 10.4, 10.9, 20))
    assert(starts(0, 0.3, 0.6, 0.9, 1.2, 9) == "0 0.6 1.2 9" and starts() == "", starts(0, 0.3, 0.6, 0.9, 1.2, 9))
end)
-- ---- Another copy of the same edition ----
--- The same text with empty paragraphs put in: `more` of them at the start of each file, and one after the twelfth.
local function other_copy(more, f)
    local real = text
    text = {}
    for xp, t in pairs(real) do
        local head, p = xp:match("^(.*)%[(%d+)%]$")
        p = tonumber(p)
        text[("%s[%d]"):format(head, p + more + (p > 12 and 1 or 0))] = t
    end
    for file = 2, 6 do for p = 1, 21 + more do local xp = P(file, p); text[xp] = text[xp] or " " end end
    local ok, err = pcall(f, real)
    text = real
    if not ok then error(err, 0) end
end
test("moves a path to a neighbour", function()
    assert(core.moved("/body/DocFragment[2]/body/p[5]", 2) == "/body/DocFragment[2]/body/p[7]" and core.moved("/body/DocFragment[2]/body/p[2]", -2) == nil)
    assert(core.moved("/body/DocFragment[2]/body/div/p", 1) == "/body/DocFragment[2]/body/div/p[2]" and core.moved("/body/DocFragment[2]/body", 1) == nil and core.moved("/body/DocFragment[2]", 1) == nil)
    assert(core.paragraph("/body/DocFragment[2]/body/p[5]/em[2]/text()[1].4") == "/body/DocFragment[2]/body/p[5]" and core.paragraph("/body/DocFragment[2]/body/p[5].0") == "/body/DocFragment[2]/body/p[5]")
end)
test("another copy of the book, numbered differently, is recognised and jumped in", function()
    settings.earmark_follow = nil; clock = 0; UI.scheduleIn = function(_, s, f) if s < 20 then scheduled[#scheduled + 1] = f end end
    kept = {}; files["earmark-from-reader.json"] = nil; told(2, 5, 1000); local first = files["earmark-to-reader.json"]
    told(2, 15, 2000); local second = files["earmark-to-reader.json"]
    other_copy(2, function()
        files["earmark-to-reader.json"] = first; local b = open(P(1, 1)); assert(b.place() == P(3, 7), b.place())
        files["earmark-to-reader.json"] = second; b.plugin:sync("open"); assert(b.place() == P(3, 18), b.place())
    end)
end)
test("and the page read there goes back with its text's number", function()
    kept = {}; files["earmark-from-reader.json"] = nil; told(2, 5, 1000)
    other_copy(2, function(real)
        local b = open(P(1, 1)); b.turn(P(4, 17)); b.plugin:onCloseDocument() -- paragraph 14 of the original
        assert(sent().check == core.check(real[P(4, 14)]) and sent().xp:match("^/body/DocFragment%[3%]/body/p%[1[45]%]$"), sent().xp)
        b = open(P(4, 17)); b.turn(P(4, 15)); b.plugin:onCloseDocument() -- an empty one: the one before it
        assert(sent().check == core.check(real[P(4, 12)]))
    end)
end)
test("an exact copy sends no number", function()
    kept = {}; files["earmark-from-reader.json"] = nil; told(2, 5, 1000)
    local b = open(P(1, 1)); b.turn(P(4, 3)); b.plugin:onCloseDocument(); assert(sent() and sent().check == nil)
end)
test("another edition is still refused, and compared only once unless asked", function()
    kept = {}; files["earmark-from-reader.json"] = nil; told(2, 5, 1000)
    other_copy(2, function()
        for f = 2, 3 do for p = 1, 23 do if text[P(f, p)] ~= " " then text[P(f, p)] = "American words in file " .. f .. " paragraph " .. p end end end
        local b = open(P(1, 1)); assert(b.stack() == 0 and kept.earmark.not_these.e1)
        local n, real = 0, b.plugin.text
        b.plugin.text = function(self, xp) n = n + 1; return real(self, xp) end
        b.plugin:sync("open"); assert(n < 60, n); b.plugin:sync("menu"); assert(n > 60 and last().kind == "say")
    end)
end)
test("follows along in another copy", function()
    clock = 1; playing(2, 8, 5)
    other_copy(2, function() local b = follow(P(2, 1)); pass(4); assert(b.lit() == P(3, 10)); pass(30); assert(b.lit() == P(3, 13)) end)
end)

-- ---- Books sent from Earmark ----
clock, settings.earmark_follow = 0, nil
fakes["ui/uimanager"].scheduleIn = function(_, s, f) if s < 20 then scheduled[#scheduled + 1] = f end end
local home = TMP .. "/earmark-test-home"
local refreshed = 0
package.preload["apps/filemanager/filemanager"] = function() return { instance = { onRefresh = function() refreshed = refreshed + 1 end } } end
os.execute_real("rm -rf '" .. home .. "'")
settings.home_dir = home
local function waiting(over)
    local book = { id = "p1", title = "A/B: The Book?", author = "Jane", url = "https://home.example/readalong/v1/pickups/p1", code = "c0de", size = 5, expires = (NOW + 1000) * 1000 }
    for k, v in pairs(over or {}) do book[k] = v end
    files["earmark-books.json"] = { content = json.encode({ v = 1, books = { hash = book } }) }
end
local function among_files()
    shown, scheduled = {}, {}
    local real = os.time
    os.time = function(...) return ... and real(...) or real() + 100 * #calls end -- longer than a minute since the last look
    local plugin = Earmark:new{ ui = { menu = { registerToMainMenu = function() end } } }
    while #scheduled > 0 do table.remove(scheduled, 1)() end
    os.time = real
    return plugin
end
local function content(path) local f = io.open(path, "rb"); if not f then return nil end; local s = f:read("*a"); f:close(); return s end
local PATH = home .. "/A B The Book - Jane.epub"

test("names a file so that a Kindle's disk takes it", function()
    assert(core.file_name("A/B: C?", nil) == "A B C" and core.file_name("...", "") == "Book" and core.file_name("../x", nil) == "x")
    local long = core.file_name(("é"):rep(100), nil)
    assert(#long == 120 and long == ("é"):rep(60))
    assert(#core.file_name("a" .. ("é"):rep(100), nil) == 119)
end)
local function drain() while #scheduled > 0 do table.remove(scheduled, 1)() end end
local function by_hand(p) p:lookForBooks(true); drain() end
test("a sent book is put with the others without a question, and the server is told", function()
    waiting(); server.sends = "12345"
    among_files()
    assert(#shown == 1 and last().kind == "note" and last().text:find("The Book"))
    assert(content(PATH) == "12345" and server.told == 1 and refreshed == 1 and not content(PATH .. ".part"))
end)
test("a book that was collected is not fetched again, and the token stays with GitHub", function()
    local n = server.asked
    local p = among_files(); assert(#shown == 0)
    by_hand(p); assert(last().kind == "say" and last().text:find("No books") and server.asked == n)
end)
test("the same book sent again is not downloaded twice, another version gets a name of its own", function()
    local n = server.asked
    settings.earmark_got = nil; among_files(); assert(server.asked == n and server.told == 2)
    settings.earmark_got = nil; waiting({ size = 6 }); server.sends = "123456"; among_files()
    assert(content(home .. "/A B The Book - Jane (2).epub") == "123456" and content(PATH) == "12345")
end)
test("a book the server no longer has is said once", function()
    settings.earmark_got = nil; waiting({ size = 7 }); server.status = 404
    local p = among_files(); assert(#shown == 1 and last().text:find("no longer"))
    by_hand(p); assert(last().text:find("No books")); server.status = nil
end)
test("ignores one that has expired or isn't on https", function()
    for _, over in ipairs({ { expires = (NOW - 10) * 1000 }, { url = "http://home.example/readalong/v1/pickups/p1" }, { size = "x" } }) do
        settings.earmark_got = nil; waiting(over)
        by_hand(among_files()); assert(last().text:find("No books"))
    end
end)
test("opening another book fetches it too, but never leaving one", function()
    settings.earmark_got = nil; kept = {}; told(1, 1, 1000); waiting({ id = "p2", title = "Second" }); server.sends = "12345"
    local b = open(P(2, 1)); assert(last().kind == "note" and content(home .. "/Second - Jane.epub"))
    waiting({ id = "p3", title = "Third" }); shown = {}
    b.turn(P(3, 3)); b.plugin:onCloseDocument(); assert(#shown == 0 and not content(home .. "/Third - Jane.epub"))
end)
--- KOReader open among its files, with time passing.
local function idle()
    clock, later, shown, settings.earmark_got, settings.earmark_gist = 1, {}, {}, nil, "g1"
    UI.scheduleIn = function(_, s, f) later[#later + 1] = { at = clock + s, f = f } end
    files["earmark-books.json"] = nil
    local plugin = Earmark:new{ ui = { menu = { registerToMainMenu = function() end } } }
    pass(65); assert(#shown == 0)
    return plugin
end
test("books sent while KOReader is open arrive by themselves", function()
    local p = idle(); waiting({ id = "w1", title = "W1" })
    local n = #calls; pass(65); assert(#shown == 1 and content(home .. "/W1 - Jane.epub") and #calls == n + 2, "asked once a minute, and told the server")
    pass(300); assert(#shown == 1)
    local book = { title = "W2", author = "Jane", url = "https://home.example/readalong/v1/pickups/p1", code = "c0de", size = 5, expires = (NOW + 1000) * 1000 }
    local other = {}; for k, v in pairs(book) do other[k] = v end
    book.id, other.id, other.title = "w2", "w3", "W3"
    files["earmark-books.json"] = { content = json.encode({ v = 1, books = { a = book, b = other } }) }
    pass(65); assert(#shown == 3 and content(home .. "/W2 - Jane.epub") and content(home .. "/W3 - Jane.epub"), "both")
    p:onCloseWidget()
end)
test("one that breaks off is thrown away and tried three times, then only by hand", function()
    local p = idle(); waiting({ id = "w4", title = "W4" }); server.sends = "12"; local n, t = server.asked, server.told
    pass(65); assert(server.asked == n + 1 and #shown == 0 and not content(home .. "/W4 - Jane.epub") and not content(home .. "/W4 - Jane.epub.part"))
    pass(600); assert(server.asked == n + 3 and #shown == 1 and last().text:find("didn’t arrive") and server.told == t)
    server.sends = "12345"; p:lookForBooks(true); pass(5)
    assert(content(home .. "/W4 - Jane.epub") == "12345" and server.told == t + 1)
    p:onCloseWidget()
end)
test("nothing is asked while asleep, offline or closed, and it goes on after", function()
    local p = idle(); waiting({ id = "w5", title = "W5" })
    p:onSuspend(); local n = #calls; pass(100); assert(#calls == n and #shown == 0)
    online = false; p:onResume(); pass(100); assert(#calls == n)
    online = true; answer = 500; pass(65); assert(#shown == 0 and #calls > n); answer = nil
    pass(65); assert(#shown == 1)
    p:onCloseWidget(); pass(5); n = #calls; p:onResume(); pass(100); assert(#calls == n and #later == 0, "gone for good")
end)
test("with a book open it arrives too, within five minutes", function()
    clock = 1; files["earmark-books.json"] = nil; settings.earmark_got = nil; playing(2, 8, 5)
    local b = follow(P(2, 1)); pass(4); shown = {}
    waiting({ id = "w6", title = "W6" }); pass(305); assert(last().kind == "note" and content(home .. "/W6 - Jane.epub"))
    b.plugin:onCloseDocument(); b.plugin:onCloseWidget()
end)
settings.earmark_follow = nil
files["earmark-books.json"] = nil
os.execute_real("rm -rf '" .. home .. "'")
os.remove(token_file)
print(("%d plugin tests passed"):format(count))

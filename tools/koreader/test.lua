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
    ["ui/uimanager"] = { show = function(_, w) shown[#shown + 1] = w end, scheduleIn = function(_, _, f) scheduled[#scheduled + 1] = f end, close = function() end },
}
fakes["ui/widget/container/widgetcontainer"] = { extend = function(_, class)
    class.new = function(self, o) setmetatable(o, { __index = self }); o:init(); return o end
    return class
end }
for name, m in pairs(fakes) do package.preload[name] = function() return m end end
G_reader_settings = { readSetting = function(_, k) return settings[k] end, saveSetting = function(_, k, v) settings[k] = v end, delSetting = function(_, k) settings[k] = nil end }

-- ---- GitHub ----
local core = dofile("earmark.koplugin/earmark_core.lua")
local files, calls, answer = {}, {}, nil
local NOW = os.time() + 7200 -- this Kindle's clock is two hours slow
package.preload["earmark_request"] = function()
    return function(method, url, headers, body)
        calls[#calls + 1] = method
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
        return 200, json.encode({ files = files }), { date = date }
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
os.remove(token_file)
print(("%d plugin tests passed"):format(count))

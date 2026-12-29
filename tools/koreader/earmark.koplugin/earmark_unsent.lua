-- Pages read without a connection in books that are closed again. An open book sends its own page; without this, one closed offline would
-- only be sent when it is opened the next time. One page per book, kept in KOReader's settings until Earmark has it and, so that the
-- book hears of that too, until it is opened again.
local core = require("earmark_core")
local gist = require("earmark_gist")
local unsent = {}
local NAME = "earmark_unsent"

local function all() return G_reader_settings:readSetting(NAME) or {} end

--- The book is closed with a page Earmark doesn't have. xp, check: that page as Earmark numbers it.
function unsent.keep(state, here, xp, check)
    local pages = all()
    pages[state.key] = { xp = xp, check = check, here = here, epub = state.epub, read_at = state.read_at, seen = state.seen, sent = state.sent }
    G_reader_settings:saveSetting(NAME, pages)
end

--- The book is open again and sees to its page itself. If it was sent meanwhile, the book learns that here.
function unsent.opened(state)
    local pages = all()
    local page = state.key and pages[state.key]
    if not page then return end
    if page.at and page.read_at == state.read_at then -- not another copy of the book
        state.sent, state.place, state.read_at = page.at, page.here, nil
    end
    pages[state.key] = nil
    G_reader_settings:saveSetting(NAME, pages)
end

function unsent.waiting()
    for _, page in pairs(all()) do if not page.at then return true end end
    return false
end

--- Puts the waiting pages among files.from, to be written. Answers what done() wants: when each was read (ms, GitHub's clock), and those
-- not to send after all. Somebody also listened to such a book, or it is another edition now: it asks when it is opened.
function unsent.merge(files)
    local late, gone = {}, {}
    for key, page in pairs(all()) do
        if not page.at then
            local book, had = files.to[key], files.from[key]
            local at = (page.read_at + files.offset) * 1000
            if book and book.epub == page.epub and core.decide(page, book, true) == "send" and not (had and had.at > at) then
                files.from[key] = { xp = page.xp, epub = page.epub, at = at, check = page.check }
                late[key] = at
            else
                gone[key] = true
            end
        end
    end
    return late, gone
end

function unsent.done(late, gone)
    if not next(late) and not next(gone) then return end
    local pages = all()
    for key, at in pairs(late) do if pages[key] then pages[key].at = at end end
    for key in pairs(gone) do pages[key] = nil end
    G_reader_settings:saveSetting(NAME, pages)
end

--- Writes them with nothing else to write. Changes no settings, so it may run beside KOReader; the answer is for done().
function unsent.send(request, token, id, files)
    local late, gone = unsent.merge(files)
    if next(late) and not gist.write(request, token, id, files.from) then late = {} end
    return late, gone
end

return unsent

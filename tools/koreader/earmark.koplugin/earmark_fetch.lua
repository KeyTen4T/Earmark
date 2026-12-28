-- Downloads one file to a path with KOReader's own libraries. Gives the status, or nil when the connection failed.
local http = require("socket.http")
local ltn12 = require("ltn12")
local socket = require("socket")
local socketutil = require("socketutil")

return function(url, headers, path)
    local file = io.open(path, "wb")
    if not file then return nil end
    socketutil:set_timeout(15, 300)
    local code = socket.skip(1, http.request{
        url = url, headers = headers, redirect = false, -- the code is for this address only
        sink = (socketutil.file_sink or ltn12.sink.file)(file), -- closes it; KOReader's own also keeps to the total time
        verify = "peer", cafile = "data/ca-bundle.crt",
    })
    socketutil:reset_timeout()
    if io.type(file) == "file" then file:close() end
    return type(code) == "number" and code or nil
end

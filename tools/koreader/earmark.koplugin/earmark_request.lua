-- One HTTPS request with KOReader's own libraries. The certificate is checked, because a token goes along.
local http = require("socket.http")
local ltn12 = require("ltn12")
local socket = require("socket")
local socketutil = require("socketutil")

return function(method, url, headers, body)
    local out = {}
    if body then headers["Content-Length"] = tostring(#body) end
    socketutil:set_timeout(5, 15)
    local code, response = socket.skip(1, http.request{
        method = method, url = url, headers = headers,
        source = body and ltn12.source.string(body) or nil,
        sink = ltn12.sink.table(out),
        verify = "peer", cafile = "data/ca-bundle.crt",
    })
    socketutil:reset_timeout()
    if type(code) ~= "number" then return nil end
    return code, table.concat(out), response
end

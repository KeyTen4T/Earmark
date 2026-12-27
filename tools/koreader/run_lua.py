#!/usr/bin/env python3
"""Runs a Lua file with the system's LuaJIT library, the Lua that KOReader uses: run_lua.py test.lua"""
import ctypes, ctypes.util, os, sys
name = ctypes.util.find_library('luajit-5.1') or 'libluajit-5.1.so.2'
lua = ctypes.CDLL(name)
lua.luaL_newstate.restype = ctypes.c_void_p
lua.lua_tolstring.restype = ctypes.c_char_p
lua.lua_tolstring.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
for f in ('luaL_openlibs', 'luaL_loadfile', 'lua_pcall'): getattr(lua, f).argtypes = None
state = ctypes.c_void_p(lua.luaL_newstate())
lua.luaL_openlibs(state)
os.chdir(os.path.dirname(os.path.abspath(sys.argv[1])))
if lua.luaL_loadfile(state, os.path.basename(sys.argv[1]).encode()) or lua.lua_pcall(state, 0, 0, 0):
    sys.exit(lua.lua_tolstring(state, -1, None).decode())

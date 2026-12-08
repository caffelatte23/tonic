local ffi = require('ffi')
local options = { pid = 0 }
require('mp.options').read_options(options, 'tonic_parent')

ffi.cdef[[
  void* OpenProcess(unsigned long access, int inherit, unsigned long pid);
  unsigned long WaitForSingleObject(void* handle, unsigned long milliseconds);
  int CloseHandle(void* handle);
]]

local kernel = ffi.load('kernel32')
local SYNCHRONIZE = 0x00100000
local WAIT_TIMEOUT = 258
local parent = kernel.OpenProcess(SYNCHRONIZE, 0, options.pid)
if parent == nil then
  mp.msg.error('Cannot open the Tonic process')
  mp.commandv('quit', 1)
  return
end

mp.register_event('shutdown', function() kernel.CloseHandle(parent) end)
mp.add_periodic_timer(0.25, function()
  if kernel.WaitForSingleObject(parent, 0) ~= WAIT_TIMEOUT then
    mp.commandv('quit')
  end
end)

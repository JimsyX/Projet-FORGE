-- Lu par LÖVE juste avant le jeu, à la place de son « conf.lua » (voir src/players.ts), qui s'appelle alors « jeu0.lua ».
--
-- En clair : la version web de LÖVE (love.js 11.4.1) a trois manques que les jeux ne peuvent pas deviner.
--   1. Elle ne rattrape pas ses propres erreurs. Demander un fichier absent (la partie gardée, au premier
--      lancement) arrête tout le jeu en silence, au lieu de répondre « ce fichier n'existe pas ».
--   2. Elle a le Lua d'origine, alors que les jeux sont écrits pour LuaJIT, un peu plus riche.
--   3. Elle ne sait faire qu'une chose à la fois : un jeu qui charge « en arrière-plan » attendrait pour toujours.
-- Ce fichier les comble, et ne change rien d'autre.

local ERRORS = '/dit/erreur' -- la page y écrit la dernière erreur annoncée par LÖVE

-- ------------------------------------------------------------------------------ 1. Les erreurs de LÖVE

local create, resume, yield = coroutine.create, coroutine.resume, coroutine.yield
local type, select, tostring, error, pairs = type, select, tostring, error, pairs

-- Une fonction fragile est appelée dans une coroutine à part. Une erreur que LÖVE ne rattrape pas n'arrête
-- alors que cette coroutine : on le voit à la marque qui manque devant ses réponses, et on en refait une.
local DONE = {}
local function work(f, ...) return work(yield(DONE, f(...))) end
local idle

local function reason()
  local file = io.open(ERRORS)
  local text = file and file:read('*l') or ''
  if file then file:close() end
  return text ~= '' and text:gsub('\r', '\n') or 'erreur de LÖVE'
end

local function answer(helper, soft, alive, mark, ...)
  if alive and mark == DONE then
    idle = helper
    return ...
  end
  local message = alive and reason() or mark
  if alive and soft then return nil, message end
  if type(message) == 'string' then message = message:gsub('^conf%.lua:%d+: ', '') end
  return error(message, 3)
end

-- `soft` : cette fonction répond « nil, pourquoi » au lieu d'arrêter le jeu.
local function guard(f, soft)
  return function(...)
    local helper = idle or create(work)
    idle = nil -- une fonction de LÖVE peut appeler le jeu, qui rappelle LÖVE
    return answer(helper, soft, resume(helper, f, ...))
  end
end

local SOFT = {
  ['love.filesystem'] = { 'read', 'write', 'append', 'load', 'newFile', 'newFileData' },
  File = { 'open', 'read', 'write', 'setBuffer' },
}
local HARD = {
  ['love.filesystem'] = { 'lines' },
  ['love.graphics'] = { 'setNewFont', 'validateShader' },
  ['love.window'] = { 'setMode', 'updateMode', 'setIcon', 'setFullscreen' },
  ['love.data'] = { 'compress', 'decompress', 'encode', 'decode', 'hash', 'pack', 'unpack' },
  ['love.math'] = { 'compress', 'decompress', 'triangulate' },
  ['love.image'] = { 'isCompressed' },
  File = { 'lines' },
  ImageData = { 'encode' },
  Canvas = { 'newImageData' },
}

local function protect(name, functions)
  if type(functions) ~= 'table' then return end
  local soft = {}
  for _, key in ipairs(SOFT[name] or {}) do soft[key] = true end
  local fragile = {}
  for _, key in ipairs(HARD[name] or {}) do fragile[key] = true end
  for key, f in pairs(functions) do
    if type(f) == 'function' and (soft[key] or fragile[key] or (name:find('^love%.') and tostring(key):find('^new'))) then functions[key] = guard(f, soft[key]) end
  end
end

-- ------------------------------------------------------------------ 2. Ce que LuaJIT sait faire en plus

local format, plain_xpcall, plain_load = string.format, xpcall, load

-- string.format('%s', true)
function string.format(text, ...)
  for i = 1, select('#', ...) do
    local kind = type((select(i, ...)))
    if kind ~= 'string' and kind ~= 'number' then
      local values = { ... }
      local n = 0
      for directive in tostring(text):gsub('%%%%', ''):gmatch('%%[-+ #0-9.]*(%a)') do
        n = n + 1
        if directive == 's' and n <= select('#', ...) then values[n] = tostring(values[n]) end
      end
      return format(text, unpack(values, 1, select('#', ...)))
    end
  end
  return format(text, ...)
end

-- xpcall(f, erreur, arguments…)
function xpcall(f, handler, ...)
  if select('#', ...) == 0 then return plain_xpcall(f, handler) end
  local n, values = select('#', ...), { ... }
  return plain_xpcall(function() return f(unpack(values, 1, n)) end, handler)
end

-- load('return 1')
function load(code, name, mode, env)
  local f, why
  if type(code) == 'string' then
    f, why = loadstring(code, name)
  else
    f, why = plain_load(code, name)
  end
  if f and env then setfenv(f, env) end
  return f, why
end

-- require('bit')
package.preload.bit = function()
  local bit, floor = {}, math.floor
  local function signed(n)
    n = n % 4294967296
    return n >= 2147483648 and n - 4294967296 or n
  end
  local function pairwise(keep)
    local function two(a, b)
      a, b = floor(a) % 4294967296, floor(b) % 4294967296
      local out, power = 0, 1
      while a > 0 or b > 0 do
        local x, y = a % 2, b % 2
        if keep(x, y) then out = out + power end
        a, b, power = (a - x) / 2, (b - y) / 2, power * 2
      end
      return out
    end
    return function(first, ...)
      for i = 1, select('#', ...) do first = two(first, (select(i, ...))) end
      return signed(floor(first))
    end
  end
  bit.band = pairwise(function(x, y) return x + y == 2 end)
  bit.bor = pairwise(function(x, y) return x + y > 0 end)
  bit.bxor = pairwise(function(x, y) return x ~= y end)
  function bit.tobit(n) return signed(floor(n)) end
  function bit.bnot(n) return signed(-1 - floor(n)) end
  function bit.lshift(n, by) return signed(floor(n) % 2 ^ (32 - by % 32) * 2 ^ (by % 32)) end
  function bit.rshift(n, by) return signed(floor(floor(n) % 4294967296 / 2 ^ (by % 32))) end
  function bit.arshift(n, by) return signed(floor(signed(floor(n)) / 2 ^ (by % 32))) end
  function bit.rol(n, by) return bit.bor(bit.lshift(n, by), by % 32 == 0 and 0 or bit.rshift(n, 32 - by % 32)) end
  function bit.ror(n, by) return bit.rol(n, 32 - by % 32) end
  function bit.bswap(n) return bit.bor(bit.lshift(n, 24), bit.lshift(bit.band(n, 0xff00), 8), bit.band(bit.rshift(n, 8), 0xff00), bit.rshift(n, 24)) end
  function bit.tohex(n, digits)
    digits = digits or 8
    local text = format(digits < 0 and '%08X' or '%08x', floor(n) % 4294967296)
    return text:sub(-math.abs(digits))
  end
  return bit
end

-- Un programme enregistré par le Bloc-notes commence par trois octets invisibles, que LuaJIT saute.
table.insert(package.loaders, 2, function(name)
  local file = name:gsub('%.', '/')
  for pattern in love.filesystem.getRequirePath():gmatch('[^;]+') do
    local path = pattern:gsub('%?', file)
    if love.filesystem.getInfo(path, 'file') then
      local code = love.filesystem.read(path)
      if not code or code:sub(1, 3) ~= '\239\187\191' then return nil end
      local program, why = loadstring(code:sub(4), '@' .. path)
      return program or error(why, 0)
    end
  end
end)

-- ------------------------------------------------------------------ 3. Le travail en arrière-plan

-- Chaque « fil » (love.thread) devient une coroutine, qui avance d'un pas à chaque image du jeu et laisse sa place
-- dès qu'elle attend quelque chose. Personne n'attend plus de dix secondes un fil qui ne répond pas.
local PATIENCE = 10
local clock = os.clock
local waiting, turn = {}, nil

local function step()
  if turn then return end
  local now, broken = waiting, {}
  waiting = {}
  for _, thread in ipairs(now) do
    turn = thread.co
    local alive, why = resume(turn, unpack(thread.with, 1, thread.count))
    turn, thread.with, thread.count = nil, {}, 0
    if coroutine.status(thread.co) ~= 'dead' then
      waiting[#waiting + 1] = thread
    else
      thread.running = false
      if not alive then
        thread.why = tostring(why)
        broken[#broken + 1] = thread
      end
    end
  end
  for _, thread in ipairs(broken) do
    if love.threaderror then love.threaderror(thread, thread.why) end
  end
end

-- Attend que `ask` réponde : le fil rend la main ; le jeu, lui, fait avancer les fils.
local function wait_for(ask, seconds)
  local late = clock() + (seconds or PATIENCE)
  while true do
    local value = ask()
    if value ~= nil then return value end
    if turn and coroutine.running() == turn then
      if seconds and clock() >= late then return nil end
      yield()
    else
      if clock() >= late or (#waiting == 0 and not turn) then return nil end
      step()
    end
  end
end

local Thread = {}
Thread.__index = Thread
function Thread:start(...)
  if self.running then return false end
  local program, why = loadstring(self.code, self.name)
  self.why = nil
  self.co = create(program and setfenv(program, setmetatable({}, { __index = _G })) or function() error(why, 0) end)
  self.with, self.count, self.running = { ... }, select('#', ...), true
  waiting[#waiting + 1] = self
  return true
end
function Thread:wait() wait_for(function() return not self.running or nil end) end
function Thread:isRunning() return self.running end
function Thread:getError() return self.why end
function Thread:type() return 'Thread' end
function Thread:typeOf(kind) return kind == 'Thread' or kind == 'Object' end
function Thread:release() return true end

local function threads(m)
  function m.newThread(code)
    local name = '@thread'
    if type(code) == 'string' and #code < 1024 and not code:find('\n') then
      local text, why = love.filesystem.read(code)
      name, code = '@' .. code, text or error(why, 2)
    elseif type(code) == 'userdata' then
      code = code:typeOf('File') and code:read() or code:getString()
    end
    return setmetatable({ code = code, name = name, running = false }, Thread)
  end
  local Channel = debug.getregistry().Channel
  local pop, peek, push = Channel.pop, Channel.peek, Channel.push
  -- Un fil qui regarde sans cesse s'il a du travail laisse passer une image entre deux regards.
  local function look(f)
    return function(self)
      local value = f(self)
      if value == nil and turn and coroutine.running() == turn then
        yield()
        value = f(self)
      end
      return value
    end
  end
  Channel.pop, Channel.peek = look(pop), look(peek)
  function Channel:demand(seconds) return wait_for(function() return pop(self) end, seconds) end
  function Channel:supply(value, seconds)
    local id = push(self, value)
    return wait_for(function() return self:hasRead(id) or nil end, seconds) or false
  end
end

-- -------------------------------------------------------------------------- Les jeux d'avant LÖVE 11

-- Leurs couleurs vont de 0 à 255, et non de 0 à 1. Converties seulement quand le jeu dit sa version.
local function old_colors(name, m)
  local function change(key, make) if m and m[key] then m[key] = make(m[key]) end end
  local function lower(first, ...)
    if type(first) == 'table' then
      local color = {}
      for i, v in ipairs(first) do color[i] = type(v) == 'number' and v / 255 or v end
      return color, ...
    end
    local values = { first, ... }
    for i, v in pairs(values) do if type(v) == 'number' then values[i] = v / 255 end end
    return unpack(values, 1, select('#', ...) + 1)
  end
  local function higher(...)
    local values = { ... }
    for i, v in ipairs(values) do values[i] = v * 255 end
    return unpack(values)
  end
  local function method(convert)
    return function(f) return function(self, ...) if select('#', ...) == 0 then return f(self) end return f(self, convert(...)) end end
  end
  if name == 'love.graphics' then
    for _, key in ipairs({ 'setColor', 'setBackgroundColor', 'clear' }) do
      change(key, function(f) return function(...) if select('#', ...) == 0 then return f() end return f(lower(...)) end end)
    end
    for _, key in ipairs({ 'getColor', 'getBackgroundColor' }) do change(key, function(f) return function() return higher(f()) end end) end
    m = debug.getregistry().SpriteBatch
    change('setColor', method(lower))
    m = debug.getregistry().ParticleSystem
    change('setColors', method(lower))
  elseif name == 'love.image' then
    m = debug.getregistry().ImageData
    change('getPixel', function(f) return function(...) return higher(f(...)) end end)
    change('setPixel', function(f) return function(self, x, y, ...) return f(self, x, y, lower(...)) end end)
    change('mapPixel', function(f)
      return function(self, pixel, ...) return f(self, function(x, y, r, g, b, a) return lower(pixel(x, y, higher(r, g, b, a))) end, ...) end
    end)
  end
end

-- ------------------------------------------------------------------------------------- Le jeu, enfin

local old = false
local types = { ['love.filesystem'] = { 'File' }, ['love.image'] = { 'ImageData' }, ['love.graphics'] = { 'Canvas' } }
local function ready(name, m)
  protect(name, m)
  for _, kind in ipairs(types[name] or {}) do protect(kind, debug.getregistry()[kind]) end
  if old then old_colors(name, m) end
  if name == 'love.thread' then
    threads(m)
  elseif name == 'love.timer' then
    local sleep = m.sleep
    function m.sleep(seconds)
      if not turn or coroutine.running() ~= turn then return sleep(seconds) end
      local late = clock() + seconds
      repeat yield() until clock() >= late
    end
  elseif name == 'love.event' then
    local pump, quit = m.pump, m.quit
    function m.pump(...)
      step()
      return pump(...)
    end
    function m.quit(how)
      -- La page relance le jeu.
      local again = how == 'restart' and io.open('/dit/encore', 'w')
      if again then again:write('1') again:close() end
      return quit(how)
    end
  end
end
for name, start in pairs(package.preload) do
  if name:find('^love%.') then
    package.preload[name] = function(...)
      local m = start(...)
      ready(name, m)
      return m
    end
  end
end
for name, m in pairs(package.loaded) do if tostring(name):find('^love%.') then ready(name, m) end end

love.setDeprecationOutput(false)
if love.filesystem.getInfo('jeu0.lua') then require('jeu0') end
local conf = love.conf
function love.conf(c)
  if conf then conf(c) end
  old = tostring(c.version):find('^0%.') ~= nil
  c.version = love._version -- pas d'avertissement en anglais : l'application a déjà prévenu
end

local original = WoWAI and WoWAI.GameContext
if type(original) ~= 'function' then return end
local mode = 'auto'
local function safe(fn, ...)
    if type(fn) ~= 'function' then return nil end
    local ok, value = pcall(fn, ...)
    if not ok then return nil end
    if issecretvalue and issecretvalue(value) then return nil end
    if type(value) == 'number' then return value end
end
local function collect()
    local stats, gear = {}, {}
    local function add(label, fn, ...)
        local v = safe(fn, ...)
        if v ~= nil then stats[#stats+1] = label .. '=' .. string.format('%.4g', v) end
    end
    add('spell hit modifier', GetSpellHitModifier)
    add('shadow damage bonus', GetSpellBonusDamage, 6)
    add('fire damage bonus', GetSpellBonusDamage, 3)
    add('shadow crit', GetSpellCritChance, 6)
    add('fire crit', GetSpellCritChance, 3)
    add('Int (first API return)', UnitStat, 'player', 4)
    add('Sta (first API return)', UnitStat, 'player', 3)
    add('Spi (first API return)', UnitStat, 'player', 5)
    add('max HP', UnitHealthMax, 'player')
    add('max mana', UnitPowerMax, 'player', 0)
    for slot = 1, 19 do
        local id = safe(GetInventoryItemID, 'player', slot)
        if id and id > 0 then gear[#gear+1] = slot .. ':' .. id end
    end
    return 'Stats (API values; missing=unavailable): ' .. table.concat(stats, ', '), 'Equipment (slot:itemID): ' .. table.concat(gear, ',')
end
local function extended()
    local base = original()
    if mode == 'off' then return base end
    local ok, stats, gear = pcall(collect)
    if not ok then return base end
    local lines = {}
    for line in base:gmatch('[^\n]+') do lines[#lines+1] = line end
    local out = {}
    local used = 0
    local function push(line)
        local cost = #line + (#out > 0 and 1 or 0)
        if used + cost <= 2000 then out[#out+1] = line; used = used + cost end
    end
    for _, line in ipairs(lines) do if line:match('^Game:') or line:match('^Character:') then push(line) end end
    push(stats); push(gear)
    for _, line in ipairs(lines) do if not line:match('^Game:') and not line:match('^Character:') then push(line) end end
    return table.concat(out, '\n')
end
WoWAI.GameContext = extended
SLASH_WOWAIEXTENDED1 = '/waix'
SlashCmdList.WOWAIEXTENDED = function(msg)
    if msg == 'off' then mode = 'off'; print('WoWAI Extended: off')
    elseif msg == 'on' then mode = 'auto'; print('WoWAI Extended: on')
    else
        local ok, stats, gear = pcall(collect)
        if ok then print(stats); print(gear); print('Context bytes: ' .. #extended())
        else print('WoWAI Extended: collection failed') end
    end
end

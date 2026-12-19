'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
let everlookIndex, everlookSignature;
function loadEverlook(root) {
  const file = path.join(root,'reference','everlook','items.json');
  const stat = fs.statSync(file);
  const signature = file+':'+stat.size+':'+stat.mtimeMs;
  if (signature !== everlookSignature) {
    const data = JSON.parse(fs.readFileSync(file,'utf8'));
    const rows = Array.isArray(data) ? data : Object.values(data).find(Array.isArray);
    if (!rows || !rows.length || !rows.some(r=>r.id && r.name && 'spell_power' in r)) throw new Error('Unsupported Everlook schema');
    everlookIndex = new Map(rows.filter(r=>Number.isSafeInteger(Number(r.id)) && r.name).map(r=>[Number(r.id),r]));
    everlookSignature = signature;
  }
  return everlookIndex;
}
module.exports = function enrich(ctx) {
  if (!ctx) return ctx;
  const line = ctx.split('\n').find(l => l.startsWith('Equipment (slot:itemID): '));
  if (!line) return ctx;
  const ids = [...new Set([...line.matchAll(/(?:^|[ ,])(\d+):(\d+)(?=,|$)/g)].map(m=>Number(m[2])))].slice(0,19);
  if (!ids.length) return ctx;
  const root = process.env.FOREVER_DATA_DIR || 'D:/WoW-AI/Forever-Data';
  let cache, ref, getCache, getRef, build;
  const warnings = [];
  let everlook;
  try { everlook = loadEverlook(root); } catch { warnings.push('Everlook item data unavailable'); }
  try {
    try {
      cache = new DatabaseSync(path.join(root,'items.sqlite'), {readOnly:true});
      getCache = cache.prepare('SELECT fetched_at,data FROM items WHERE id=?');
    } catch { warnings.push('Wowhead cache unavailable'); }
    try {
      ref = new DatabaseSync(path.join(root,'reference','wow_forever.db'), {readOnly:true});
      build = ref.prepare("SELECT value FROM meta WHERE key='build'").get()?.value;
      getRef = ref.prepare('SELECT * FROM items WHERE id=?');
    } catch { warnings.push('Forever reference database unavailable'); }
    const fields = 'armor agility strength stamina intellect spirit attack_power ranged_attack_power hit crit haste spell_power healing spell_damage mp5 defense dodge parry block block_value bonus_armor fire_res frost_res nature_res shadow_res arcane_res expertise speed min_damage max_damage dps'.split(' ');
    const lines = ids.map(id => {
      const e = everlook?.get(id);
      let row, d, r;
      try { row = getCache?.get(id); if(row) d = JSON.parse(row.data); } catch { warnings.push('Invalid cache entry '+id); }
      try { r = getRef?.get(id); } catch { warnings.push('Reference lookup failed '+id); }
      const stale = row ? Date.now()-row.fetched_at>=7*86400000 : true;
      if (d && (!stale || (!e && (!r || r.estimated !== 0)))) {
        const stats = Object.fromEntries(Object.entries(d.equip || {}).filter(([k,v])=>typeof v==='number'));
        return {id,name:d.name,ilvl:d.base?.level,requiredLevel:d.base?.reqlevel,stats,source:d.source,stale, item_set:e?.set || undefined, set_reference_source:e?.set?'EverlookDB':undefined, tooltip_reference:e?.text || undefined};
      }
      if (e) {
        const keys = 'armor agi str sta int spi attack_power ranged_attack_power hit crit spell_hit spell_crit spell_pen spell_power healing mp5 hp5 defense dodge parry block block_value fire_res frost_res nature_res shadow_res arcane_res speed mindmg maxdmg dps'.split(' ');
        const stats = Object.fromEntries(keys.filter(k=>typeof e[k]==='number' && e[k]!==0).map(k=>[k,e[k]]));
        return {id,name:e.name,ilvl:e.ilvl,requiredLevel:e.reqlevel || null,quality:e.quality,slot:e.slot,stats,effects:e.effect,item_set:e.set,tooltip:e.text,obtainable:e.obtainable,internal:e.internal,source:'EverlookDB',verification:'reference, not independently verified',url:e.url};
      }
      if (r && r.name && !r.hidden) {
        const stats = Object.fromEntries(fields.filter(k=>r[k]!=null).map(k=>[k,r[k]]));
        return {id,name:r.name,ilvl:r.item_level,requiredLevel:r.required_level,quality:r.quality,slot:r.slot,stats,other_stats:r.other_stats,effects:r.effects,item_set:r.item_set,estimated:r.estimated===0?false:r.estimated===1?true:null,hidden:r.hidden,junk:r.junk,source:'gBlaku-wow-forever-kb',build};
      }
      return {id,unavailable:'not found in local databases'};
    });
    return ctx+'\nForever item cache and reference (base item data, not live enchanted stats; null or missing means unknown; Forever project rule (user supplied and documented at https://wowforeverclasses.com/articles/stats-explained-wow-forever): generic hit and crit apply to melee, ranged and spells; hit/spell_hit and crit/spell_crit may represent the same bonus, never blindly sum aliases; explicit tooltip restrictions take precedence; differing nonzero alias values require review; Everlook zero fields omitted, not proof of absence; healing and spell_power may describe the same effect, do not add them; deduplicate repeated set tooltip effects and count equipped slots only; estimated data is unverified; build match alone does not establish accuracy):\n'+lines.map(x=>JSON.stringify(x)).join('\n')+(warnings.length?'\nWarnings: '+[...new Set(warnings)].join('; '):'');
  } catch { return ctx+'\nForever item lookup unavailable.'; }
  finally { if(cache) cache.close(); if(ref) ref.close(); }
};

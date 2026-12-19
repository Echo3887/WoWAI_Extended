'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
module.exports = function enrich(ctx) {
  if (!ctx) return ctx;
  const line = ctx.split('\n').find(l => l.startsWith('Equipment (slot:itemID): '));
  if (!line) return ctx;
  const ids = [...new Set([...line.matchAll(/(?:^|[ ,])(\d+):(\d+)(?=,|$)/g)].map(m=>Number(m[2])))].slice(0,19);
  if (!ids.length) return ctx;
  let db;
  try {
    db = new DatabaseSync(path.join(process.env.FOREVER_DATA_DIR || 'D:/WoW-AI/Forever-Data','items.sqlite'), {readOnly:true});
    const get = db.prepare('SELECT fetched_at,data FROM items WHERE id=?');
    const lines = ids.map(id => {
      const row = get.get(id);
      if (!row) return JSON.stringify({id, unavailable:'not cached'});
      const d = JSON.parse(row.data);
      const stats = Object.fromEntries(Object.entries(d.equip || {}).filter(([k,v])=>typeof v==='number'));
      return JSON.stringify({id,name:d.name,ilvl:d.base?.level,requiredLevel:d.base?.reqlevel,stats,source:d.source,stale:Date.now()-row.fetched_at>=7*86400000});
    });
    return ctx+'\nForever item cache (reference data, not live enchanted stats; missing means unknown; numeric keys are source fields):\n'+lines.join('\n');
  } catch(e) {
    return ctx+'\nForever item cache unavailable.';
  } finally { if(db) db.close(); }
};

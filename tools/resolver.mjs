import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.FOREVER_DATA_DIR || 'D:/WoW-AI/Forever-Data';
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(join(dir, 'items.sqlite'));
db.exec('CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, fetched_at INTEGER NOT NULL, data TEXT NOT NULL)');
const get = db.prepare('SELECT * FROM items WHERE id = ?');
const put = db.prepare('INSERT INTO items VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET fetched_at=excluded.fetched_at,data=excluded.data');
const ttl = 7 * 86400000;
function fragment(xml, tag) {
  const match = xml.match(new RegExp('<'+tag+'>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>'));
  return match ? JSON.parse('{'+match[1]+'}') : {};
}
export function parseItem(xml, id) {
  const actual = Number(xml.match(/<item\s+id="(\d+)"/)?.[1]);
  if (actual !== id) throw new Error('Missing or mismatched item ID');
  const base = fragment(xml, 'json');
  const equip = fragment(xml, 'jsonEquip');
  const use = fragment(xml, 'jsonUse');
  if (base.id !== id || !base.name) throw new Error('Missing structured item data');
  const tooltip = xml.match(/<htmlTooltip><!\[CDATA\[([\s\S]*?)\]\]><\/htmlTooltip>/)?.[1] || '';
  return { id, name: base.name, base, equip, use, tooltip, source: 'wowhead-forever-xml' };
}
async function resolve(id, online) {
  const row = get.get(id);
  if (row && Date.now()-row.fetched_at < ttl) return {...JSON.parse(row.data), fetched_at: row.fetched_at, stale: false};
  if (!online) return row ? {...JSON.parse(row.data), fetched_at: row.fetched_at, stale: true} : {id, unavailable: 'not cached'};
  try {
    const response = await fetch('https://www.wowhead.com/forever/item='+id+'&xml', {signal: AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('HTTP '+response.status);
    const data = parseItem(await response.text(), id);
    const now = Date.now();
    put.run(id, now, JSON.stringify(data));
    return {...data, fetched_at: now, stale: false};
  } catch (e) {
    return row ? {...JSON.parse(row.data), fetched_at: row.fetched_at, stale: true, warning: e.message} : {id, unavailable: e.message};
  }
}
try {
  const args = process.argv.slice(2);
  const online = args.includes('--online');
  const ids = [...new Set(args.filter(x=>x !== '--online').map(x=>/^\d+$/.test(x)?Number(x):NaN))];
  if (!ids.length || ids.length > 20 || ids.some(x=>!Number.isSafeInteger(x)||x<=0)) throw new Error('Usage: node resolver.mjs [--online] ID ... (max 20)');
  for (const id of ids) {
    const result = await resolve(id, online);
    console.log(JSON.stringify(result));
    if (online) await new Promise(r=>setTimeout(r,3000));
    if (/HTTP (403|429)/.test(result.warning || result.unavailable || '')) break;
  }
} catch(e) { console.error(e.message); process.exitCode=1; }
finally { db.close(); }

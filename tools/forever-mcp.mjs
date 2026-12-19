// Read-only local MCP server, newline-delimited JSON-RPC over stdio.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const root = process.env.FOREVER_DATA_DIR || 'D:/WoW-AI/Forever-Data';
const tables = ['items','spells','quests','npcs','enchants','zones'];
const indexes = new Map();
function load(table) {
  if (!tables.includes(table)) throw Error('Unsupported table');
  const file = path.join(root,'reference','everlook',table+'.json');
  const stat = fs.statSync(file);
  const old = indexes.get(table);
  if(old && old.mtime===stat.mtimeMs && old.size===stat.size) return old;
  const raw = JSON.parse(fs.readFileSync(file,'utf8'));
  const rows = Array.isArray(raw)?raw:Object.values(raw).find(Array.isArray);
  if(!rows || !rows.length) throw Error('Invalid export: '+table);
  const entry = {rows, byId:new Map(rows.map(r=>[Number(r.id),r])),mtime:stat.mtimeMs,size:stat.size};
  indexes.set(table,entry); return entry;
}
const tableSchema={type:'string',enum:tables};
const statKeys=['spell_power','hit','crit','spell_hit','spell_crit','spell_pen','int','sta','spi','armor','mp5','ilvl','healing','reqlevel'];
const tools=[
 {name:'get_record',description:'Read one or up to 20 EverlookDB reference records by id or ids, including source fields for comparison. Not live or independently verified.',inputSchema:{type:'object',properties:{table:tableSchema,id:{type:'integer'},ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:20}},required:['table'],additionalProperties:false}},
 {name:'search_records',description:'Search local reference names. Optional case-insensitive exact slot, type, category or profession, level bounds, and multiple numeric requirements. Generic hit/crit are shared in Forever; do not sum aliases.',inputSchema:{type:'object',properties:{table:tableSchema,query:{type:'string'},slot:{type:'string'},profession:{type:'string'},type:{type:'string'},category:{type:'string'},max_required_level:{type:'integer'},min_item_level:{type:'integer'},max_item_level:{type:'integer'},requirements:{type:'object',properties:Object.fromEntries(statKeys.map(k=>[k,{type:'number'}])),additionalProperties:false},offset:{type:'integer',minimum:0},stat:{type:'string',enum:statKeys},minimum:{type:'number'},limit:{type:'integer',minimum:1,maximum:30}},required:['table'],additionalProperties:false}},
 {name:'database_status',description:'Report local export counts and file timestamps.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
];
function compact(r){return Object.fromEntries(Object.entries(r).filter(([k,v])=>v!==''&&v!==0&&v!==null&&k!=='text'&&k!=='description'));}
function call(name,a){
 if(name==='database_status')return tables.map(table=>{try{const d=load(table);return {table,count:d.rows.length,modified:new Date(d.mtime).toISOString()};}catch(e){return {table,error:e.message};}});
 const d=load(a.table);
 if(name==='get_record'){
  const get=id=>d.byId.get(Number(id))||{unavailable:true,id};
  if(Array.isArray(a.ids))return [...new Set(a.ids)].slice(0,20).map(get);
  if(!Number.isSafeInteger(a.id))throw Error('Provide id or ids');
  return get(a.id);
 }
 if(name==='search_records'){
  const q=String(a.query||'').toLowerCase();
  const stat=a.stat;
  if(stat&&!tools[1].inputSchema.properties.stat.enum.includes(stat))throw Error('Unsupported stat');
  const value=(r,k=stat)=>k==='hit'||k==='spell_hit'?Math.max(Number(r.hit)||0,Number(r.spell_hit)||0):k==='crit'||k==='spell_crit'?Math.max(Number(r.crit)||0,Number(r.spell_crit)||0):Number(r[k])||0;
  const eq=(x,y)=>String(x??'').toLowerCase()===String(y).toLowerCase();
  const req=Object.entries(a.requirements||{});
  if(req.some(([k,v])=>!statKeys.includes(k)||!Number.isFinite(v)))throw Error('Invalid requirements');
  const bound=(v,min,max)=> (min==null||Number.isFinite(v)&&v>=min)&&(max==null||Number.isFinite(v)&&v<=max);
  let rows=d.rows.filter(r=>!r.internal&&(a.table!=='items'||r.obtainable!==0)&&String(r.name||'').toLowerCase().includes(q)&&(!a.slot||eq(r.slot,a.slot)||(Array.isArray(r.slots)&&r.slots.some(s=>eq(s,a.slot))))&&(!a.profession||eq(r.profession,a.profession))&&(!a.type||eq(r.type,a.type))&&(!a.category||eq(r.category,a.category))&&bound(r.ilvl,a.min_item_level,a.max_item_level)&&(a.max_required_level==null||Number.isFinite(r.reqlevel)&&r.reqlevel>0&&r.reqlevel<=a.max_required_level)&&req.every(([k,v])=>value(r,k)>=v)&&(!stat||value(r)>=(a.minimum??0)));
  if(stat)rows.sort((x,y)=>value(y)-value(x));
  const offset=Math.max(0,Math.floor(Number(a.offset)||0));
  const limit=Math.max(1,Math.min(30,Math.floor(Number(a.limit)||10)));
  return {total:rows.length,offset,records:rows.slice(offset,offset+limit).map(r=>({...compact(r),normalized_hit:value(r,'hit'),normalized_crit:value(r,'crit'),alias_conflict:Boolean(r.hit&&r.spell_hit&&r.hit!==r.spell_hit||r.crit&&r.spell_crit&&r.crit!==r.spell_crit)})),note:'Exact type/category labels depend on export. Level filter excludes unknown/zero reqlevel; class eligibility not established. Alias maxima are provisional when conflicting; explicit tooltip restrictions take precedence.'};
 }
 throw Error('Unknown tool');
}
function send(x){process.stdout.write(JSON.stringify(x)+'\n');}
const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
for await(const line of rl){
 let m;try{m=JSON.parse(line);}catch{continue;}
 if(m.id===undefined)continue;
 try{
 let result;
 switch(m.method){
 case 'initialize': result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(m.params?.protocolVersion)?m.params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'forever-data',version:'0.2.0'}};break;
 case 'ping':result={};break;
 case 'tools/list':result={tools};break;
 case 'tools/call':try{result={content:[{type:'text',text:JSON.stringify({source:'EverlookDB local reference',data:call(m.params.name,m.params.arguments||{})})}]};}catch(e){result={isError:true,content:[{type:'text',text:e.message}]};}break;
 default:send({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Method not found'}});continue;
 }
 send({jsonrpc:'2.0',id:m.id,result});
 }catch(e){send({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}});}
}

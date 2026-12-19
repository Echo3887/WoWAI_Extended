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
const tools=[
 {name:'get_record',description:'Read an EverlookDB reference record by ID. Not live or independently verified.',inputSchema:{type:'object',properties:{table:tableSchema,id:{type:'integer'}},required:['table','id'],additionalProperties:false}},
 {name:'search_records',description:'Search local reference names. Optional exact slot or profession and minimum numeric attribute. Generic hit/crit are shared in Forever; do not sum aliases.',inputSchema:{type:'object',properties:{table:tableSchema,query:{type:'string'},slot:{type:'string'},profession:{type:'string'},stat:{type:'string',enum:['spell_power','hit','crit','spell_hit','spell_crit','spell_pen','int','sta','spi','armor','mp5','ilvl']},minimum:{type:'number'},limit:{type:'integer',minimum:1,maximum:30}},required:['table'],additionalProperties:false}},
 {name:'database_status',description:'Report local export counts and file timestamps.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
];
function compact(r){return Object.fromEntries(Object.entries(r).filter(([k,v])=>v!==''&&v!==0&&v!==null&&k!=='text'&&k!=='description'));}
function call(name,a){
 if(name==='database_status')return tables.map(table=>{try{const d=load(table);return {table,count:d.rows.length,modified:new Date(d.mtime).toISOString()};}catch(e){return {table,error:e.message};}});
 const d=load(a.table);
 if(name==='get_record')return d.byId.get(Number(a.id))||{unavailable:true,id:a.id};
 if(name==='search_records'){
  const q=String(a.query||'').toLowerCase();
  const stat=a.stat;
  if(stat&&!tools[1].inputSchema.properties.stat.enum.includes(stat))throw Error('Unsupported stat');
  const value=r=>stat==='hit'||stat==='spell_hit'?Math.max(Number(r.hit)||0,Number(r.spell_hit)||0):stat==='crit'||stat==='spell_crit'?Math.max(Number(r.crit)||0,Number(r.spell_crit)||0):Number(r[stat])||0;
  let rows=d.rows.filter(r=>!r.internal&&(a.table!=='items'||r.obtainable!==0)&&String(r.name||'').toLowerCase().includes(q)&&(!a.slot||r.slot===a.slot)&&(!a.profession||r.profession===a.profession)&&(!stat||value(r)>=(a.minimum??0)));
  if(stat)rows.sort((x,y)=>value(y)-value(x));
  return {total:rows.length,records:rows.slice(0,Math.max(1,Math.min(30,Number(a.limit)||10))).map(compact),note:'Search is not class or level eligibility validation. Alias conflicts require review.'};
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
 case 'initialize': result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(m.params?.protocolVersion)?m.params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'forever-data',version:'0.1.0'}};break;
 case 'ping':result={};break;
 case 'tools/list':result={tools};break;
 case 'tools/call':try{result={content:[{type:'text',text:JSON.stringify({source:'EverlookDB local reference',data:call(m.params.name,m.params.arguments||{})})}]};}catch(e){result={isError:true,content:[{type:'text',text:e.message}]};}break;
 default:send({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Method not found'}});continue;
 }
 send({jsonrpc:'2.0',id:m.id,result});
 }catch(e){send({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}});}
}

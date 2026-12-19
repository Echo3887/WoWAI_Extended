// Read-only local MCP server, newline-delimited JSON-RPC over stdio.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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
function referenceComparison(id,e){
 const sources={EverlookDB:e||null};
 const warnings=[];
 for(const [name,file,sql] of [
 ['gBlaku',path.join(root,'reference','wow_forever.db'),'SELECT * FROM items WHERE id=?'],
 ['Wowhead',path.join(root,'items.sqlite'),'SELECT fetched_at,data FROM items WHERE id=?']]){
 let db;
 try{db=new DatabaseSync(file,{readOnly:true});const row=db.prepare(sql).get(id);sources[name]=row?(name==='Wowhead'?{...JSON.parse(row.data),fetched_at:row.fetched_at,stale:Date.now()-row.fetched_at>=7*86400000}:row):null;}
 catch(err){warnings.push(name+': '+err.message);}
 finally{db?.close();}
 }
 const g=sources.gBlaku,w=sources.Wowhead;
 const fields={armor:['armor','armor','armor'],intellect:['int','intellect','int'],stamina:['sta','stamina','sta'],spirit:['spi','spirit','spi'],strength:['str','strength','str'],agility:['agi','agility','agi'],spell_power:['spell_power','spell_power','splpwr'],healing:['healing','healing','splheal'],spell_pen:['spell_pen',null,'splpen'],mp5:['mp5','mp5','manargn'],item_level:['ilvl','item_level',null],required_level:['reqlevel','required_level',null],min_damage:['mindmg','min_damage','dmgmin1'],max_damage:['maxdmg','max_damage','dmgmax1'],speed:['speed','speed','speed'],dps:['dps','dps','dps'],buy_price:['buy','buy_price_copper','buyprice'],sell_price:['sell','sell_price_copper','sellprice']};
 const comparison={};
 const numeric=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
 const speed=v=>v!=null&&v>=100?v/1000:v;
 function record(key,values,tolerance=0){
  const known=Object.values(values).filter(v=>v!==null);
  comparison[key]={values,conflict:known.length>1&&Math.max(...known)-Math.min(...known)>tolerance,missing:Object.keys(values).filter(k=>values[k]===null),comparable:known.length>=2};
 }
 for(const [key,[ek,gk,wk]] of Object.entries(fields)){
  let values={EverlookDB:numeric(e?.[ek])||null,gBlaku:gk?numeric(g?.[gk]):null,Wowhead:wk?numeric(w?.equip?.[wk]):key==='item_level'?numeric(w?.base?.level):key==='required_level'?numeric(w?.base?.reqlevel):null};
  if(key==='required_level')values=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v===0?null:v]));
  if(key==='speed')values=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,speed(v)]));
  record(key,values,key==='dps'?0.05:key==='speed'?0.001:0);
 }
 const alias=(a,b)=>{const v=[numeric(a),numeric(b)].filter(x=>x!==null&&x!==0);return v.length&&new Set(v).size===1?v[0]:null;};
 record('hit',{EverlookDB:alias(e?.hit,e?.spell_hit),gBlaku:numeric(g?.hit)||null,Wowhead:alias(w?.equip?.hit,w?.equip?.splhit)});
 record('crit',{EverlookDB:alias(e?.crit,e?.spell_crit),gBlaku:numeric(g?.crit)||null,Wowhead:alias(w?.equip?.crit,w?.equip?.splcrit)});
 for(const [key,wk] of Object.entries({shadow_power:'shasplpwr',fire_power:'firsplpwr',frost_power:'frosplpwr',arcane_power:'arcsplpwr',nature_power:'natsplpwr',holy_power:'holsplpwr'})){
  record(key,{EverlookDB:null,gBlaku:null,Wowhead:numeric(w?.equip?.[wk])});
 }
 const source_status={EverlookDB:e?'reference':'unavailable',gBlaku:!g?'unavailable':g.hidden||!g.name?'incomplete':g.estimated===1?'estimated':'reference',Wowhead:!w?'unavailable':w.stale?'stale':'cached'};
 for(const [name,status] of Object.entries(source_status))if(status!=='reference'&&status!=='cached')warnings.push(name+': '+status);
 const effect_review={EverlookDB:{effect:e?.effect??null,use:e?.use??null},gBlaku:{effects:g?.effects??null,other_stats:g?.other_stats??null},Wowhead:{tooltip:w?.tooltip??null}};

 return {id,sources,source_status,comparison,effect_review,warnings,note:'Reference only. Everlook zero treated as unknown; gBlaku estimated values are not verified; Wowhead cache may be stale. School-specific effects and hit/crit aliases require separate interpretation.'};
}
function schoolEffect(e,school){
 const raw=typeof e?.effect==='string'?e.effect.replace(/\s+\/\s+/g,'\n'):'';
 const matches=[...raw.matchAll(new RegExp('(?:^|[\\n;])\\s*Equip:\\s*Increases damage done by '+school+' spells(?: and effects)? by up to (\\d+(?:\\.\\d+)?)\\.?','gi'))];
 const values=[...new Set(matches.map(m=>Number(m[1])))];
 return values.length===1?values[0]:null;
}
function calculateSets(ids,d){
 const groups=new Map(),warnings=[],totals={spell_power:0,mp5:0,hit_pct:0,crit_pct:0,all_resistance:0};
 for(const id of new Set(ids)){const e=d.byId.get(id);const name=String(e?.set||'').trim();if(!name)continue;if(!groups.has(name))groups.set(name,[]);groups.get(name).push(e);}
 const sets=[];
 for(const [name,rows] of groups){
 const effects=new Map();
 for(const e of rows)for(const m of String(e.text||'').matchAll(/(?:^|\s\/\s)\((\d+)\) Set:\s*([^/]*?)(?=\s\/\s|$)/gi)){
 const threshold=Number(m[1]),text=m[2].trim();if(!text||threshold<1||threshold>20)continue;
 const key=threshold+':'+text.toLowerCase().replace(/\.$/,'');
 effects.set(key,{threshold,text});
 }
 const bonuses=[];
 for(const effect of effects.values()){
 const {threshold,text}=effect,active=rows.length>=threshold;
 const patterns=[['mp5',/^Restores (\d+(?:\.\d+)?) Mana per 5 sec\.?$/i],['spell_power',/^Increases damage and healing done by magical spells and effects by up to (\d+(?:\.\d+)?)\.?$/i],['hit_pct',/^Improves your chance to hit by (\d+(?:\.\d+)?)%\.?$/i],['crit_pct',/^Improves your chance to get a critical strike by (\d+(?:\.\d+)?)%\.?$/i],['all_resistance',/^\+?(\d+) (?:to )?all resistances\.?$/i],['all_resistance',/^Increases (?:all|your) resistances by (\d+)\.?$/i]];
 let stat=null,value=null;
 for(const [k,p] of patterns){const m=text.match(p);if(m){stat=k;value=Number(m[1]);break;}}
 bonuses.push({threshold,text,active,stat,value,source:'EverlookDB tooltip'});
 }
 for(const b of bonuses.filter(b=>b.active&&b.stat)){
 const peers=bonuses.filter(x=>x.active&&x.threshold===b.threshold&&x.stat===b.stat);
 if(new Set(peers.map(x=>x.value)).size>1){warnings.push(name+': conflicting '+b.stat+' at '+b.threshold+' pieces; excluded');continue;}
 if(peers[0]===b)totals[b.stat]+=b.value;
 }
 if(!bonuses.length)warnings.push(name+': no set bonus text found');
 if(bonuses.some(b=>b.active&&!b.stat))warnings.push(name+': active unparsed effects require review');
 sets.push({name,pieces:rows.length,item_ids:rows.map(e=>e.id),bonuses});
 }
 return {sets,totals,warnings:[...new Set(warnings)],note:'Reference tooltip set names and distinct item IDs; numeric patterns only. Procs and unparsed effects are not scored. No live verification.'};
}
function calculateEquipment(ids){
 if(!Array.isArray(ids)||ids.length<1||ids.length>20||ids.some(id=>!Number.isSafeInteger(id)||id<=0))throw Error('Provide 1–20 positive item IDs, one per equipped slot');
 const d=load('items');
 const mapping={spell_power:['spell_power','splpwr'],shadow_power:[null,'shasplpwr'],fire_power:[null,'firsplpwr'],frost_power:[null,'frosplpwr'],arcane_power:[null,'arcsplpwr'],nature_power:[null,'natsplpwr'],holy_power:[null,'holsplpwr'],intellect:['int','int'],stamina:['sta','sta'],spirit:['spi','spi'],armor:['armor','armor'],spell_penetration:['spell_pen','splpen'],mp5:['mp5','manargn'],hit_pct:['hit','hitstrkpct'],crit_pct:['crit','critstrkpct']};
 const num=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
 const totals=Object.fromEntries(Object.keys(mapping).map(k=>[k,0]));
 const coverage=Object.fromEntries(Object.keys(mapping).map(k=>[k,0]));
 const items=ids.map(id=>{
 const ref=referenceComparison(id,d.byId.get(id)),e=ref.sources.EverlookDB,w=ref.sources.Wowhead;
 const stats={},warnings=[];
 for(const [k,[ek,wk]] of Object.entries(mapping)){
 let ev=ek?num(e?.[ek]):k.endsWith('_power')?schoolEffect(e,k.split('_')[0]):null;
 let wv=!w?.stale?num(w?.equip?.[wk]):null;
 if(k==='hit_pct'||k==='crit_pct'){
 const aliases=k==='hit_pct'?[e?.hit,e?.spell_hit]:[e?.crit,e?.spell_crit];
 const wa=k==='hit_pct'?[wv,!w?.stale?num(w?.equip?.splhitstrkpct):null]:[wv,!w?.stale?num(w?.equip?.splcritstrkpct):null];
 const unique=a=>[...new Set(a.filter(v=>num(v)!==null&&v!==0))];
 const x=unique(aliases),y=unique(wa);
 if(x.length>1||y.length>1){warnings.push(k+' conflicting aliases; excluded');continue;}
 ev=x[0]??null;wv=y[0]??null;
 }
 if(ev===0)ev=null;
 if(wv!==null&&ev!==null&&wv!==ev){warnings.push(k+' source conflict; excluded');continue;}
 const value=wv??ev;
 if(value===null)continue;
 stats[k]={value,source:wv!==null?(ev!==null?'Wowhead+EverlookDB':'Wowhead'):'EverlookDB'};
 totals[k]+=value;coverage[k]++;
 }
 if(!e&&!w)warnings.push('No primary reference');
 if(!Object.keys(stats).length)warnings.push('No mapped numeric attributes; zero totals are not verified');
 if(/shadow|fire|frost|arcane|nature|holy/i.test(String(e?.effect||''))&&!Object.keys(stats).some(k=>k.endsWith('_power')&&k!=='spell_power'))warnings.push('School-related effect text requires review');
 return {id,name:e?.name??w?.name??null,stats,warnings,set:e?.set??null};
 });
 const set_bonuses=calculateSets(ids,d);
 const combined_totals={...totals};for(const [k,v] of Object.entries(set_bonuses.totals))combined_totals[k]=(combined_totals[k]||0)+v;
 return {items,totals,coverage,set_bonuses,combined_totals,school_totals:Object.fromEntries(['shadow','fire','frost','arcane','nature','holy'].map(k=>[k,totals.spell_power+totals[k+'_power']])),note:'Partial sums of explicitly mapped numeric base item fields only; absent fields are unknown, not verified zero. Excludes set bonuses, enchants, buffs, talents, temporary effects, healing-only conversion and unparsed effects. Conflicts excluded. Duplicate IDs count per slot. No equipment eligibility validation.'};
}
function rankUpgrades(a){
 const d=load('items'),current=d.byId.get(a.current_id);
 if(!current)throw Error('Current item not found');
 const weights=a.weights;
 const keys=['spell_power','shadow_power','fire_power','hit_pct','crit_pct','intellect','stamina','spirit','spell_penetration','mp5','armor'];
 if(!weights||!Object.keys(weights).length||Object.entries(weights).some(([k,v])=>!keys.includes(k)||!Number.isFinite(v)||v<0||v>1000))throw Error('Provide explicit nonnegative stat weights');
 const eq=(x,y)=>String(x??'').toLowerCase()===String(y??'').toLowerCase();
 const slot=a.slot||current.slot;
 if(!slot)throw Error('Unknown slot');
 const type=a.type||current.type;
 const category=a.category||current.category;
 const level=a.max_required_level??60;
 let classDb;
 const classBits={warrior:1,paladin:2,hunter:4,rogue:8,priest:16,shaman:64,mage:128,warlock:256,druid:1024};
 const bit=classBits[String(a.character_class||'').toLowerCase()];
 const restrictions=new Map();
 if(bit){try{classDb=new DatabaseSync(path.join(root,'reference','wow_forever.db'),{readOnly:true});for(const row of classDb.prepare('SELECT id,class_mask,estimated FROM items WHERE class_mask IS NOT NULL').all())restrictions.set(row.id,row);}catch{}finally{classDb?.close();}}
 const rewardIndex=new Map();
 const questRows=load('quests').rows;
 const idsFrom=v=>Array.isArray(v)?v.flatMap(idsFrom):typeof v==='number'&&Number.isSafeInteger(v)?[v]:typeof v==='string'&&/^\s*\d+(?:\s*[,;|]\s*\d+)*\s*$/.test(v)?v.split(/[,;|]/).map(Number):[];
 for(const q of questRows)for(const id of new Set([...idsFrom(q.reward_ids),...idsFrom(q.choice_ids)])){
 if(!rewardIndex.has(id))rewardIndex.set(id,[]);
 rewardIndex.get(id).push(q);
 }
 const factionEvidence=r=>{
 const faction=String(a.faction||'').toLowerCase();
 const opposite=faction==='horde'?'alliance':faction==='alliance'?'horde':'';
 const knownReputation={'the league of arathor':'alliance','the defilers':'horde'};
 const reqs=[...String(r.text||'').matchAll(/(?:^|\s\/\s)Requires ([^/]+?)\s+-\s+(Friendly|Honored|Revered|Exalted)(?=\s\/\s|$)/gi)];
 const warnings=[];
 let blocked=false;
 for(const m of reqs){const name=m[1].trim().toLowerCase(),side=knownReputation[name];if(side&&side===opposite)blocked=true;else if(!side)warnings.push('Reputation faction unverified: '+m[1]);}
 const vendors=[...String(r.source_ids||'').matchAll(/(?:^|,\s*)vendor:(\d+)/gi)].map(m=>Number(m[1]));
 const knownAlliance=new Set([12782,12777]),knownHorde=new Set([14581,12792]);
 const opposing=opposite==='alliance'?knownAlliance:knownHorde;
 if(opposite&&vendors.some(id=>opposing.has(id))&&!vendors.every(id=>opposing.has(id)))warnings.push('Mixed vendor sources: faction availability unverified');
 return {blocked,warnings};
 };
 const eligibility=r=>{
 if(factionEvidence(r).blocked)return 'faction_restricted';
 const row=restrictions.get(Number(r.id));
 const mask=row?.class_mask;
 if(bit&&row?.estimated===0&&Number.isInteger(mask)&&mask>0&&mask<=2047&&!(mask&bit))return 'excluded';
 const qs=[...(rewardIndex.get(Number(r.id))||[])];
 for(const m of String(r.source_ids||'').matchAll(/(?:^|,\s*)quest:(\d+)/gi)){const q=load('quests').byId.get(Number(m[1]));if(q&&!qs.includes(q))qs.push(q);}
 const faction=String(a.faction||'').toLowerCase();
 const opposite=faction==='horde'?'alliance':faction==='alliance'?'horde':'';
 if(opposite&&qs.length&&qs.every(q=>String(q.faction||'').toLowerCase()===opposite)&&String(r.source||'').toLowerCase()==='quest')return 'faction_restricted';
 if(opposite&&String(r.source||'').toLowerCase()==='vendor'){
 const vendors=[...String(r.source_ids||'').matchAll(/(?:^|,\s*)vendor:(\d+)/gi)].map(m=>Number(m[1]));
 const knownAlliance=new Set([12782,12777]),knownHorde=new Set([14581,12792]);
 const blocked=opposite==='alliance'?knownAlliance:knownHorde;
 if(vendors.length&&vendors.every(id=>blocked.has(id)))return 'faction_restricted';
 }
 if(a.professions&&typeof a.professions==='object'){
 const req=String(r.text||'').match(/(?:^|\s\/\s)Requires (Engineering|Tailoring|Leatherworking|Blacksmithing|Alchemy|Enchanting|Skinning|Mining|Herbalism)\s*\((\d+)\)/i);
 if(req){const skills=Object.fromEntries(Object.entries(a.professions).map(([k,v])=>[k.toLowerCase(),v]));if((skills[req[1].toLowerCase()]??0)<Number(req[2]))return 'profession_restricted';}
 }
 const direct=load('quests').byId.get(Number(r.reward_quest));
 if(direct&&!qs.includes(direct))qs.push(direct);
 const restricted=q=>{
 const names=String(q.class||'').toLowerCase().match(/warrior|paladin|hunter|rogue|priest|shaman|mage|warlock|druid/g);
 return !!(bit&&names?.length&&!names.includes(String(a.character_class).toLowerCase()));
 };
 if(qs.length&&qs.every(restricted)&&String(r.source||'').toLowerCase().includes('quest'))return 'quest_restricted';
 return 'unverified';
 };
 const candidates=d.rows.filter(r=>r.id!==current.id&&!r.internal&&r.obtainable!==0&&eq(r.slot,slot)&&(!a.allowed_types?.length?(!type||eq(r.type,type)):a.allowed_types.some(t=>eq(r.type,t)))&&(!category||eq(r.category,category))&&Number(r.reqlevel)>0&&Number(r.reqlevel)<=level&&eligibility(r)==='unverified');
 const score=r=>Object.entries(weights).reduce((s,[k,v])=>s+(r[k]??0)*v,0);
 const preview=r=>({shadow_power:schoolEffect(r,'shadow')??0,fire_power:schoolEffect(r,'fire')??0,spell_power:Number(r.spell_power)||0,hit_pct:Math.max(Number(r.hit)||0,Number(r.spell_hit)||0),crit_pct:Math.max(Number(r.crit)||0,Number(r.spell_crit)||0),intellect:Number(r.int)||0,stamina:Number(r.sta)||0,spirit:Number(r.spi)||0,spell_penetration:Number(r.spell_pen)||0,mp5:Number(r.mp5)||0,armor:Number(r.armor)||0});
 const shortlist=candidates.map(r=>({r,score:score(preview(r))})).sort((x,y)=>y.score-x.score||x.r.id-y.r.id).slice(0,30);
 const base=calculateEquipment([a.current_id]);
 const equipped=a.equipped_ids;
 if(equipped&&(!Array.isArray(equipped)||equipped.length>20||equipped.some(id=>!Number.isSafeInteger(id)||id<=0)||!equipped.includes(a.current_id)))throw Error('equipped_ids must contain current_id and valid item IDs');
 const beforeSets=equipped?calculateSets(equipped,d):null;
 const results=shortlist.map(({r})=>{
 const calc=calculateEquipment([Number(r.id)]);
 const delta=Object.fromEntries(keys.map(k=>[k,calc.totals[k]-base.totals[k]]));
 const afterSets=equipped?calculateSets(equipped.map((id,i)=>i===equipped.indexOf(a.current_id)?Number(r.id):id),d):null;
 const set_delta=beforeSets?Object.fromEntries(Object.keys(beforeSets.totals).map(k=>[k,afterSets.totals[k]-beforeSets.totals[k]])):null;
 const net_delta={...delta};if(set_delta)for(const [k,v] of Object.entries(set_delta))net_delta[k]=(net_delta[k]||0)+v;
 return {id:r.id,name:r.name,eligibility:eligibility(r),delta,set_delta,net_delta,score:score(net_delta),set_warnings:afterSets?.warnings??[],set:r.set||null,set_change:(current.set||null)!==(r.set||null),source:r.source,source_names:r.source_names,required_level:r.reqlevel,warnings:[...calc.items[0].warnings,...factionEvidence(r).warnings],coverage:calc.coverage};
 }).sort((x,y)=>y.score-x.score||x.id-y.id);
 return {current_id:a.current_id,current_set:current.set||null,weights,candidate_count:candidates.length,shortlist_count:shortlist.length,base_coverage:base.coverage,base_warnings:base.items[0].warnings,results:results.slice(0,Math.max(1,Math.min(15,Number(a.limit)||10))),note:'Provisional shortlist, not exhaustive BiS. Initial ranking uses Everlook numeric fields and narrowly matched permanent school effects; unmatched effects may be missing. Unknown values contribute zero to partial scores. Class eligibility remains unverified despite exclusion filters; unique-equipped rules, unparsed set bonuses, enchants, and actual DPS are not validated. Verify candidates before recommending.'};
}
const tableSchema={type:'string',enum:tables};
const statKeys=['spell_power','hit','crit','spell_hit','spell_crit','spell_pen','int','sta','spi','armor','mp5','ilvl','healing','reqlevel'];
const tools=[
 {name:'rank_upgrades',description:'Provisional same-slot equipment shortlist with explicit user stat weights. Not class eligibility or DPS validation.',inputSchema:{type:'object',properties:{current_id:{type:'integer'},equipped_ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:20,description:'Full equipped item ID list for set bonus comparison'},faction:{type:'string',enum:['horde','alliance']},professions:{type:'object',description:'Complete character profession skill list; omitted professions treated as absent',additionalProperties:{type:'integer',minimum:0}},character_class:{type:'string',enum:['warrior','paladin','hunter','rogue','priest','shaman','mage','warlock','druid']},allowed_types:{type:'array',items:{type:'string'},maxItems:10},slot:{type:'string'},type:{type:'string'},category:{type:'string'},max_required_level:{type:'integer',minimum:1,maximum:60},weights:{type:'object',additionalProperties:{type:'number'}},limit:{type:'integer',minimum:1,maximum:15}},required:['current_id','weights'],additionalProperties:false}},
 {name:'calculate_stats',description:'Calculate partial numeric base equipment totals and optionally compare two complete item ID lists. Preserve duplicate IDs per equipped slot; no buffs or set effects.',inputSchema:{type:'object',properties:{ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:20},compare_ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:20}},required:['ids'],additionalProperties:false}},
 {name:'get_record',description:'Read one or up to 20 EverlookDB reference records by id or ids, including source fields for comparison. Not live or independently verified.',inputSchema:{type:'object',properties:{table:tableSchema,compare_sources:{type:'boolean',description:'For items, include local gBlaku and Wowhead references and numeric differences'},id:{type:'integer'},ids:{type:'array',items:{type:'integer'},minItems:1,maxItems:20}},required:['table'],additionalProperties:false}},
 {name:'search_records',description:'Search local reference names. Optional case-insensitive exact slot, type, category or profession, level bounds, and multiple numeric requirements. Generic hit/crit are shared in Forever; do not sum aliases.',inputSchema:{type:'object',properties:{table:tableSchema,query:{type:'string'},slot:{type:'string'},profession:{type:'string'},type:{type:'string'},category:{type:'string'},max_required_level:{type:'integer'},min_item_level:{type:'integer'},max_item_level:{type:'integer'},requirements:{type:'object',properties:Object.fromEntries(statKeys.map(k=>[k,{type:'number'}])),additionalProperties:false},offset:{type:'integer',minimum:0},stat:{type:'string',enum:statKeys},minimum:{type:'number'},limit:{type:'integer',minimum:1,maximum:30}},required:['table'],additionalProperties:false}},
 {name:'database_status',description:'Report local export counts and file timestamps.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
];
function compact(r){return Object.fromEntries(Object.entries(r).filter(([k,v])=>v!==''&&v!==0&&v!==null&&k!=='text'&&k!=='description'));}
function call(name,a){
 if(name==='database_status')return tables.map(table=>{try{const d=load(table);return {table,count:d.rows.length,modified:new Date(d.mtime).toISOString()};}catch(e){return {table,error:e.message};}});
 if(name==='rank_upgrades')return rankUpgrades(a);
 if(name==='calculate_stats'){
 const base=calculateEquipment(a.ids);
 if(!a.compare_ids)return base;
 const alternative=calculateEquipment(a.compare_ids);
 return {base,alternative,delta:Object.fromEntries(Object.keys(base.totals).map(k=>[k,alternative.totals[k]-base.totals[k]])),school_delta:Object.fromEntries(Object.keys(base.school_totals).map(k=>[k,alternative.school_totals[k]-base.school_totals[k]])),note:'Differences of partial sums, not guaranteed actual gear changes; inspect coverage and warnings.'};
 }
 const d=load(a.table);
 if(name==='get_record'){
  const get=id=>a.compare_sources&&a.table==='items'?referenceComparison(Number(id),d.byId.get(Number(id))):d.byId.get(Number(id))||{unavailable:true,id};
  if(Array.isArray(a.ids))return [...new Set(a.ids)].slice(0,20).map(get);
  if(!Number.isSafeInteger(a.id))throw Error('Provide id or ids');
  return get(a.id);
 }
 if(name==='search_records'){
  const q=String(a.query||'').toLowerCase();
  const stat=a.stat;
  if(stat&&!statKeys.includes(stat))throw Error('Unsupported stat');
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
 case 'initialize': result={protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(m.params?.protocolVersion)?m.params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'forever-data',version:'0.5.4'}};break;
 case 'ping':result={};break;
 case 'tools/list':result={tools};break;
 case 'tools/call':try{result={content:[{type:'text',text:JSON.stringify({source:'EverlookDB local reference',data:call(m.params.name,m.params.arguments||{})})}]};}catch(e){result={isError:true,content:[{type:'text',text:e.message}]};}break;
 default:send({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Method not found'}});continue;
 }
 send({jsonrpc:'2.0',id:m.id,result});
 }catch(e){send({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}});}
}

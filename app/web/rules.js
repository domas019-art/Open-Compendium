"use strict";
/* =====================================================================
   Rules engine for the character builder.
   Data comes from the user's own Character Builder file (combined.dnd40.merged.xml), the homebrew packs in
   Libraries\Homebrew, and the core library (open-compendium-core.part: tables and lists the program needs).
   No game content is written into the program itself.

   How the data works, in short:
   - Every thing in the game is a "rules element" (race, class, feat, power…).
   - An element can GRANT other elements, ADD to stats (statadd),
     and ask the player to SELECT elements of some type.
   - Level 1 itself is an element ("ID_INTERNAL_LEVEL_1") that asks for
     a race, a class, a feat, powers, and so on. So building a character
     is just: start at Level 1, follow grants, and fill the selections.
   ===================================================================== */

const RULES = {
  raw: null,     // compact element list, stored locally
  db: null,      // lookups built from raw

  // Read the XML text into a compact form (runs once when the file is loaded).
  load(text){ this.use(this.parse(text)); },
  // add the entries of a CBLoader .part file. An entry with an ID that already exists replaces it only when
  // `replace` is set (our own additions file); otherwise only new entries are added. Nothing is ever doubled.
  /* a .part file on top of the rules. mode 'ours': our additions file, the whole truth for its entries (a newer
     version replaces the older one completely); 'newer': a part changed after the merged file was made: new
     entries are added, and what an entry gained (rules, categories, details) is added to the merged one, so
     nothing other files added to it is lost; 'add': only entries not there yet are added. */
  addPart(text, mode){
    const add=this.parse(text,true), at={};
    let raw=this.raw ? [...this.raw] : [];
    if(mode==='ours') raw=raw.filter(o=>!/^ID_OC_/.test(o.id));
    raw.forEach((o,i)=>at[o.id]=i);
    let n=0;
    for(const o of add){
      if(!(o.id in at)){ at[o.id]=raw.length; raw.push(o); n++; continue; }
      if(mode==='ours'){ raw[at[o.id]]=o; n++; }
      else if(mode==='newer'){
        const m=raw[at[o.id]], has=new Set((m.rules||[]).map(x=>JSON.stringify(x)));
        const rules=(o.rules||[]).filter(x=>!has.has(JSON.stringify(x))), cats=(o.cats||[]).filter(c=>!(m.cats||[]).includes(c));
        const spec=Object.keys(o.spec||{}).some(k=>!(k in (m.spec||{})));
        if(rules.length || cats.length || spec){ raw[at[o.id]]={...m, rules:[...(m.rules||[]),...rules], cats:[...(m.cats||[]),...cats], spec:{...(o.spec||{}),...(m.spec||{})}}; n++; }
      }
    }
    raw=this.applyOps(raw, add.ops);
    this.use(raw); return n+add.ops.length;
  },
  /* A .part file (CBLoader's format) holds entries (RulesElement) and changes to entries that already exist:
     AppendNodes adds to one (categories, rules, details), RemoveNodes takes things away from it, DeleteElement
     removes it. Entries come back as the list; the changes as list.ops, applied with applyOps. */
  parse(text, part){
    const doc=new DOMParser().parseFromString(text,'application/xml');
    if(doc.getElementsByTagName('parsererror').length) throw new Error('The builder file could not be read as XML.');
    const out=[], ops=[];
    for(const e of doc.documentElement.children){
      const tag=e.tagName, id=e.getAttribute('internal-id'); if(!id) continue;   // (MassAppend has ids instead: below)
      if(tag==='RulesElement'){
        const o={id, name:e.getAttribute('name')||'', type:e.getAttribute('type')||'', source:e.getAttribute('source')||''};
        Object.assign(o,this.readBody(e)); out.push(o);
      }
      else if(tag==='AppendNodes') ops.push({op:'append', id, ...this.readBody(e,true)});
      else if(tag==='RemoveNodes') ops.push({op:'remove', id, ...this.readRemove(e)});
      else if(tag==='DeleteElement') ops.push({op:'delete', id});
    }
    // MassAppend (CBLoader): the same additions to many entries at once, ids="a, b, c"
    for(const e of doc.documentElement.children) if(e.tagName==='MassAppend'){
      const body=this.readBody(e,true);
      for(const id of (e.getAttribute('ids')||'').split(',').map(x=>x.trim()).filter(Boolean)) ops.push({op:'append', id, ...body});
    }
    if(!out.length && !ops.length && !part) throw new Error('No rules found in that file.');
    out.ops=ops;
    return out;
  },
  // RemoveNodes, as CBLoader does it: <Category/> clears all categories, <rules/> all rules, <specific name="x"/>
  // that detail, <Prereqs/> <print-prereqs/> <Flavor/> those, <MainText/> the text
  readRemove(e){
    const o={spec:{}};
    for(const n of e.children){
      const t=n.tagName.toLowerCase();
      if(t==='category') o.clearCats=true; else if(t==='rules') o.clearRules=true; else if(t==='maintext') o.clearText=true;
      else if(t==='specific' && n.getAttribute('name')) o.spec[n.getAttribute('name')]='';
      else if(t==='prereqs') o.clearPre=true; else if(t==='print-prereqs') o.clearPpre=true; else if(t==='flavor') o.clearFlavor=true;
    }
    return o;
  },
  // what is inside an entry: categories, prerequisites, details ("specific"), rules and the text
  readBody(e, keepEmpty){
    const o={}, spec={}, rules=[]; let text='';
    for(const n of e.childNodes){
      if(n.nodeType===3){ text+=n.nodeValue; continue; }
      if(n.nodeType!==1) continue;
      const t=n.tagName;
      if(t==='Category') o.cats=[...(o.cats||[]), ...(n.textContent||'').split(',').map(x=>x.trim()).filter(Boolean)];
      else if(t==='Prereqs') o.pre=(n.textContent||'').trim();
      else if(t==='print-prereqs') o.ppre=(n.textContent||'').trim();
      else if(t==='Flavor') o.flavor=(n.textContent||'').trim();
      else if(t==='specific'){ const k=n.getAttribute('name'), v=(n.textContent||'').trim(); if(k && (v || keepEmpty)) spec[k]=v; }
      else if(t==='rules'){
        for(const r of n.children){ const a={}; for(const at of r.attributes) a[at.name.toLowerCase()]=at.value; rules.push([r.tagName.toLowerCase(),a]); }
      }
    }
    if(Object.keys(spec).length) o.spec=spec;
    if(rules.length) o.rules=rules;
    text=text.trim(); if(text) o.text=text;
    return o;
  },
  /* the changes of a .part to entries that already exist. An entry is never changed in place: it is copied first,
     so the rules as they were before (RULES.base, without homebrew) stay as they were. `by` marks what changed it. */
  applyOps(raw, ops, by, newIds){
    if(!ops || !ops.length) return raw;
    const at={}; raw.forEach((o,i)=>at[o.id]=i);
    const key=r=>JSON.stringify(r);
    for(const p of ops){
      const i=at[p.id]; if(i===undefined) continue;
      if(p.op==='delete'){ raw[i]=null; delete at[p.id]; continue; }
      const m={...raw[i], cats:[...(raw[i].cats||[])], rules:[...(raw[i].rules||[])], spec:{...(raw[i].spec||{})}}; delete m._cs;
      if(p.op==='append'){
        for(const c of p.cats||[]) if(!m.cats.includes(c)) m.cats.push(c);
        const has=new Set(m.rules.map(key)); for(const r of p.rules||[]) if(!has.has(key(r))) m.rules.push(r);
        Object.assign(m.spec,p.spec||{});
        if(p.pre) m.pre=p.pre; if(p.ppre) m.ppre=p.ppre; if(p.flavor) m.flavor=p.flavor;
        if(p.text && !(m.text||"").includes(p.text)) m.text=(m.text?m.text+"\n":"")+p.text;
      } else {
        if(p.clearCats) m.cats=[]; if(p.clearRules) m.rules=[]; if(p.clearText) delete m.text;
        if(p.clearPre) delete m.pre; if(p.clearPpre) delete m.ppre; if(p.clearFlavor) delete m.flavor;
        for(const k of Object.keys(p.spec||{})) delete m.spec[k];
      }
      // a pack that only lists one of its own new entries in an official entry's categories (a new class among
      // Athletics' class skills, say) leaves the official entry as it was for everyone else: it is not marked
      // (the same for a grant of one of its own: a new weapon's proficiency under "Military Melee")
      const onlyOwn=p.op==='append' && newIds && ((p.cats||[]).length || (p.rules||[]).length) && (p.cats||[]).every(c=>newIds.has(c))
        && (p.rules||[]).every(([t,a])=>t==='grant' && newIds.has(a.name)) && !Object.keys(p.spec||{}).length && !p.pre && !p.ppre && !p.flavor && !p.text;
      if(by && !onlyOwn) m.hbMod=[...new Set([...(m.hbMod||[]),by])];
      raw[i]=m;
    }
    return raw.filter(Boolean);
  },

  /* ---------- homebrew ----------
     A homebrew pack is a .part file in Libraries\Homebrew, made in the program's Homebrew workshop (or by hand, or
     an old one from the original builder's community). Its entries go on top of everything else: a new entry is
     added, one with the ID of an existing entry replaces it, and AppendNodes / RemoveNodes / DeleteElement change
     existing ones. RULES.base keeps the rules without homebrew, so a pack can be put on again after every change. */
  base:null, packs:[],
  applyHomebrew(packs){
    if(!this.base) this.base=this.raw||[];
    this.packs=packs;
    let raw=[...this.base];
    const baseIds=new Set(this.base.map(o=>o.id)), newIds=new Set();
    for(const p of packs){
      let els; try{ els=this.parse(p.text,true); p.error=''; }catch(e){ p.error=e.message; continue; }
      const at={}; raw.forEach((o,i)=>at[o.id]=i);
      for(const o of els){
        o.hb=p.name; if(!baseIds.has(o.id)) newIds.add(o.id);
        if(o.id in at){ if(baseIds.has(o.id)) o.hbReplaces=true; raw[at[o.id]]=o; } else { at[o.id]=raw.length; raw.push(o); }
      }
      raw=this.applyOps(raw, els.ops, p.name, newIds);
      p.count=els.length+els.ops.length;
    }
    this.use(raw);
  },

  // Build the lookup tables.
  use(raw){
    const els={}, byType={}, catByName={}, nameIdx={};
    for(const o of raw){
      o.cats ||= []; o.rules ||= []; o.spec ||= {};
      els[o.id]=o;
      (byType[o.type] ||= []).push(o.id);
      (nameIdx[o.name.toLowerCase()] ||= []).push(o.id);
      if(o.type==='Category') (catByName[o.name.toLowerCase()] ||= []).push(o.id.toLowerCase());
    }
    // patrons added in a library file (the sorcerer-kings in the additions file): a list group and related words
    for(const o of raw) if(o.spec['_Related Words']){
      o.group=o.spec['_Group']||o.group;
      o.added={city:o.spec['Patron of']||'', title:o.spec['_Patron Title']||'Patron of', words:o.spec['_Related Words'].split(',').map(x=>x.trim()).filter(Boolean)};
    }
    this.raw=raw;
    this.db={els, byType, catByName, nameIdx};
  }
};

const ABILITIES=['Strength','Constitution','Dexterity','Intelligence','Wisdom','Charisma'];
const ABIL_SHORT={str:'Strength',con:'Constitution',dex:'Dexterity',int:'Intelligence',wis:'Wisdom',cha:'Charisma'};
// The original builder's "Optional Details" (check all that apply), from the core library:
// {key, id or ids, name, text, homebrew}. The key is what the program acts on (inherent, featTax, darksun...).
let OPTIONAL_DETAILS=[];
// Resource Pool entries: counters kept in the character sheet's bar (power points, entropy points, soul shards, shrouds...)
let RESOURCE_POOLS=[];

/* ---------- the core library (open-compendium-core.part) ----------
   Rules and lists the program needs that are not in the book libraries: point buy and ability arrays, the XP and
   magic item value tables, Charge and Unarmed, combat actions, conditions, durations, Optional Details, the full
   names of the compendium's book codes and renamed builder books. Without the file these are simply empty. */
const CORE_FALLBACK_XP=[];
let CORE_KITS={}, CORE_STORAGE={};
let CORE_LOADED=false;   // false: no core library was found (the program says so)
function applyCore(list){
  list=Array.isArray(list)?list:[];
  CORE_LOADED=list.length>0;
  const of=type=>list.filter(o=>o.type===type), sp2=(o,k)=>(o.spec||{})[k]||'';
  const nums=s=>String(s||'').split(',').map(x=>+x.trim()).filter(x=>!isNaN(x));
  const pb=list.find(o=>o.id==='ID_OCC_POINT_BUY');
  POINT_COST={}; for(const pr of String(sp2(pb||{},'Costs')).split(',')){ const [a,b]=pr.split(':').map(x=>+x); if(!isNaN(a)&&!isNaN(b)) POINT_COST[a]=b; }
  POINT_BUDGET=+sp2(pb||{},'Points')||0;
  const arrs=of('Ability Array');
  ARRAYS=arrs.map(o=>nums(sp2(o,'Scores'))); STANDARD_IDX=Math.max(0,arrs.findIndex(o=>/^yes$/i.test(sp2(o,'Standard'))));
  STANDARD_ARRAY=ARRAYS[STANDARD_IDX]||[];
  const xp=list.find(o=>o.id==='ID_OCC_XP'); CORE_FALLBACK_XP.length=0; if(xp) CORE_FALLBACK_XP.push(0,...nums(sp2(xp,'Values')));
  START_GP=+sp2(list.find(o=>o.id==='ID_OCC_START_MONEY')||{},'Gold')||0;
  const iv=list.find(o=>o.id==='ID_OCC_ITEM_VALUE'); ITEM_VALUE=iv?[0,...nums(sp2(iv,'Values'))]:[];
  const ch=list.find(o=>o.id==='ID_OCC_CHARGE'); CHARGE=ch?{id:'charge', name:ch.name, type:'Power', spec:{...ch.spec}, rules:[], text:ch.text||''}:null;
  const un=list.find(o=>o.id==='ID_OCC_UNARMED'); UNARMED=un?{id:'unarmed', name:un.name, type:'Weapon', spec:{'Proficiency Bonus':'',...un.spec}, rules:[]}:null;
  const groups=[]; for(const o of of('Combat Action')){ const g=sp2(o,'Group')||'Other actions'; let G=groups.find(x=>x[0]===g); if(!G) groups.push(G=[g,[]]); G[1].push([o.name,o.text||'']); }
  COMBAT_ACTIONS=groups;
  CONDITIONS=of('Condition').map(o=>o.name); DURATIONS=of('Effect Duration').map(o=>o.name);
  OPTIONAL_DETAILS=of('Optional Detail').map(o=>{ const ids=String(sp2(o,'IDs')).split(',').map(x=>x.trim()).filter(Boolean);
    return {key:sp2(o,'Key'), id:ids.length===1?ids[0]:'', ids:ids.length>1?ids:undefined, name:o.name, text:o.text||'', homebrew:/^yes$/i.test(sp2(o,'Homebrew'))}; }).filter(o=>o.key);
  const md=list.find(o=>o.id==='ID_OCC_MONSTER_DAMAGE'), mo=list.find(o=>o.id==='ID_OCC_MONSTER_DAMAGE_OLD'), mm=list.find(o=>o.id==='ID_OCC_MONSTER_MATH');
  const strs=s=>String(s||'').split(',').map(x=>x.trim()).filter(Boolean);
  MONSTER_MATH = md && mo && mm ? {
    single:strs(sp2(md,'Single')), multi:strs(sp2(md,'Multiple')),
    oldBands:strs(sp2(mo,'Levels')).map(b=>b.split('-').map(Number)),
    oldCols:['Low','Medium','High','Limited Low','Limited Medium','Limited High'].map(k=>strs(sp2(mo,k))),
    brute:+sp2(mm,'Brute')||1, limited:+sp2(mm,'Limited')||1, minion:+sp2(mm,'Minion')||0.5, effectFloor:+sp2(mm,'Effect Floor')||1,
    baseAC:Object.fromEntries(strs(sp2(mm,'Base AC')).map(x=>{ const m=/^(.*?)\s+(-?\d+)$/.exec(x); return m?[m[1],+m[2]]:[x,14]; })), baseNAD:+sp2(mm,'Base Other Defenses')||12,
    eliteDefense:+sp2(mm,'Elite Defenses')||0, soloHp:[+sp2(mm,'Solo Hit Points Base')||0, +sp2(mm,'Solo Hit Points Per Level')||0, +sp2(mm,'Solo Hit Points Multiplier')||0, +sp2(mm,'Solo Hit Points Old Multiplier')||0], preMM2:strs(sp2(mm,'Pre-MM2 Books')), preMM3:strs(sp2(mm,'Pre-MM3 Books')), challengeFailures:+sp2(mm,'Skill Challenge Failures')||0, dc:(()=>{ const n=k=>String(sp2(mm,k)||'').split(',').map(x=>+x.trim()).filter(x=>x>0);
      return {bands:n('DC Old Bands'), y2008:[n('DC 2008 Easy'),n('DC 2008 Moderate'),n('DC 2008 Hard')], y2009:[n('DC 2009 Easy'),n('DC 2009 Moderate'),n('DC 2009 Hard')], now:[n('DC Easy'),n('DC Moderate'),n('DC Hard')]}; })()
  } : null;
  // making a monster: hit points by role and group, attack bonuses, saves and action points (the custom monster builder)
  const mb=list.find(o=>o.id==='ID_OCC_MONSTER_BUILD'), pairs=s=>Object.fromEntries(strs(s).map(x=>{ const m=/^(.*?)\s+(-?[\d.]+)$/.exec(x); return m?[m[1],+m[2]]:[x,0]; }));
  MONSTER_BUILD = mb ? {hp:pairs(sp2(mb,'Hit Points')), groupHp:pairs(sp2(mb,'Group Hit Points')), vsAC:+sp2(mb,'Attack vs AC')||0, vsOther:+sp2(mb,'Attack vs Other Defenses')||0,
    saves:pairs(sp2(mb,'Saving Throws')), ap:pairs(sp2(mb,'Action Points'))} : null;
  if(typeof MonsterMath!=='undefined') MonsterMath.reset();
  const ml=typeof document!=='undefined' && document.getElementById('mathLbl'); if(ml) ml.hidden=!MONSTER_MATH;   // no switch without the rules
  RESOURCE_POOLS=of('Resource Pool').map(o=>{
    const dmg=strs(sp2(o,'Damage Per Unit')).map(x=>{ const m=/^(?:(\d+):\s*)?(\d*d\d+)\s*(?:\+\s*(\d+))?$/.exec(x); return m ? {level:+(m[1]||1), per:[m[2],+(m[3]||0)]} : null; }).filter(Boolean);
    return {key:o.id, label:o.name, stat:sp2(o,'Stat'), by:strs(sp2(o,'Granted By')), max:sp2(o,'Maximum')!=='' ? +sp2(o,'Maximum') : null,
      shortRest:sp2(o,'Short Rest'), extendedRest:sp2(o,'Extended Rest'), tip:(o.text||'').trim(),
      damage:dmg, unit:sp2(o,'Unit')||'point', unitPlural:sp2(o,'Units')||(sp2(o,'Unit')||'point')+'s', missLess:+sp2(o,'Fewer On A Miss')||0};
  });
  // kits made of other gear, and storage (bags, a bag of holding, vehicles): by the builder library's ids
  CORE_KITS={}; for(const o of of('Kit')){ const id=sp2(o,'Item').trim(); if(id) CORE_KITS[id]=strs(sp2(o,'Contents')); }
  CORE_STORAGE={}; for(const o of of('Storage')) for(const id of strs(sp2(o,'Items'))) CORE_STORAGE[id]={kind:sp2(o,'Kind').trim().toLowerCase(), weight:sp2(o,'Weight').trim()};
  BOOK_NAMES={}; for(const o of of('Book')) if(sp2(o,'Code')) BOOK_NAMES[sp2(o,'Code')]=o.name;
  RENAMED_BOOKS={}; for(const o of of('Renamed Book')) if(sp2(o,'Old Name')) RENAMED_BOOKS[sp2(o,'Old Name')]=o.name;
}

// experience needed to reach each level (from the data; the standard table if missing)
function xpTable(){
  const t=[0,0]; let sum=0;
  for(let n=1;n<30;n++){ const e=RULES.db?.els['ID_INTERNAL_LEVEL_'+n]; const v=+(e?.spec['XP Needed']||0); sum+=v; t[n+1]=sum; }
  return sum>0 || !CORE_FALLBACK_XP.length ? t : CORE_FALLBACK_XP;
}
function levelForXp(xp){ const t=xpTable(); let l=1; for(let n=2;n<=30;n++) if(xp>=t[n]) l=n; return l; }
const SKILLS=['Acrobatics','Arcana','Athletics','Bluff','Diplomacy','Dungeoneering','Endurance','Heal','History','Insight','Intimidate','Nature','Perception','Religion','Stealth','Streetwise','Thievery'];

/* ---------- evaluating a character ----------
   ch = { level, abilities:{Strength:…}, picks:{ slotKey:[elementId,…] } }
   Returns the full state: granted elements, open selections, and a stat() function.
   Some rules only apply "if you have X", so we repeat until nothing changes. */
function evaluate(ch){
  const db=RULES.db; let prev=null;
  for(let pass=0; pass<8; pass++){
    const st={level:Math.min(30,Math.max(1,ch.level||1)), granted:new Map(), via:new Map(), lvl:new Map(), order:[], slots:[], adds:[], texts:{}, textList:{}, riders:[], alias:{}, replaced:new Set()};
    // at: the character level this element was gained at
    const visit=(id,via,at)=>{
      if(st.granted.has(id)) return;
      const el=db.els[id]; if(!el) return;
      st.granted.set(id,el); st.via.set(id,via); st.lvl.set(id,at); st.order.push(id);
      el.rules.forEach(([tag,a],i)=>{
        const lvl=+(a.level||0); if(lvl && lvl>st.level) return;
        const here=Math.max(at,lvl);
        // "WearingOffHandAxe", "WearingRod": what the character holds, checked against the equipment like "wearing"
        // (mixed with other conditions: "ID_FMP_FEAT_3522&11 level&WearingRod&WearingPactBlade")
        const reqParts=String(a.requires||'').split('&').map(x=>x.trim()).filter(Boolean);
        const wearParts=reqParts.filter(x=>/^Wearing/.test(x)), otherReq=reqParts.filter(x=>!/^Wearing/.test(x));
        const wearReq=wearParts.length ? wearingReq(wearParts.join('&')) : null;
        if(otherReq.length && !reqOk(otherReq.join('&'), prev)) return;
        if(tag==='grant'){ if(!hybridArmorOk(el,a.name,prev)) return; visit(a.name, id, here); }
        else if(tag==='statadd') st.adds.push({stat:a.name, value:a.value, half:a['half-point']==='true', type:a.type||'', cond:a.condition, wearing:a.wearing, wearReq, notWearing:a['not-wearing'], skip:('zero' in a)||('non-zero' in a), src:id});
        else if(tag==='textstring'){ st.texts[a.name]=a.value; (st.textList[a.name] ||= []).push({value:String(a.value||'').trim(), cond:a.condition||'', src:id});
          // extra damage dice for some attacks ("one-hand:damage" +1d8, once per turn): shown with those attacks
          const m=/^(.+):damage$/i.exec(a.name||''); if(m && /d\d|\d\s*\[?W\]?$/i.test(String(a.value||'').trim())) st.riders.push({quals:m[1].split(',').map(x=>x.trim().toLowerCase()), value:String(a.value).trim(), cond:a.condition||'', src:id}); }
        else if(tag==='statalias') st.alias[(a.alias||'').toLowerCase()]=a.name;
        else if(tag==='select'){
          const slot={key:id+'#'+i, owner:id, type:a.type, number:Math.max(1,+(a.number||1)), cat:a.category||'', optional:a.optional==='true', label:a.name||'', level:here, spellbook:a.spellbook||''};
          st.slots.push(slot);
          let picks=ch.picks[slot.key];
          if(!picks && a.default){            // e.g. wizards get Ritual Caster unless something else is chosen
            const d=(db.nameIdx[a.default.toLowerCase()]||[]).find(x=>db.els[x].type===a.type);
            if(d){ picks=[d]; slot.def=d; }
          }
          // a destroyed familiar gives none of its benefits until it comes back (Character Sheet)
          if(a.type==='Familiar' && ch.play?.familiar==='destroyed') picks=[];
          for(const pid of (picks||[]).slice(0,slot.number)) visit(pid, slot.key, here);
        }
        else if(tag==='replace' && a.powerswap){
          // levels 13/17/23/27: take a new encounter power in place of one you have
          const slot={key:id+'#'+i, owner:id, type:'Power', number:1, cat:a.powerswap, optional:a.optional==='true', label:a.name||'', level:here, swap:true};
          st.slots.push(slot);
          for(const pid of (ch.picks[slot.key]||[]).slice(0,1)) visit(pid, slot.key, here);
          const out=ch.swaps?.[slot.key]; if(out) st.replaced.add(out);
        }
      });
    };
    visit('ID_INTERNAL_LEVEL_1','start',1);
    for(let n=2;n<=st.level;n++) visit('ID_INTERNAL_LEVEL_'+n,'start',n);
    // optional details chosen for this character (inherent bonuses, Dark Sun, memberships...)
    for(const d of OPTIONAL_DETAILS) if(ch.details?.[d.key]) for(const id of d.ids||[d.id]) if(id) visit(id,'start',1);
    // house rule: Intimidate uses the best ability (ability bonuses don't stack, so the highest counts)
    if(ch.details?.intimHighest) for(const a of ABILITIES) st.adds.push({stat:'Intimidate', value:'+'+a+' modifier', type:'Ability', src:'homebrew'});
    for(const [type,list] of Object.entries(ch.extra||{})) for(const uid of (Array.isArray(list)?list:[])){
      const at=ch.extraLevel?.[uid]||1;
      // an extra feat that needs a higher level than the character has stays in its slot but doesn't count
      const slot={key:'extra:'+type+':'+uid, uid, owner:'', type, number:1, cat:'', optional:true, extra:true, label:'', level:at, inactive:at>st.level};
      st.slots.push(slot);
      if(!slot.inactive && !(type==='Familiar' && ch.play?.familiar==='destroyed')) for(const pid of (ch.picks[slot.key]||[]).slice(0,1)) visit(pid, slot.key, at);
    }
    // equipped items: armor, shields and magic items add their rules
    st.wear=wearContext(ch);
    for(const [slot,uid] of Object.entries(ch.equip||{})){
      const it=(ch.items||[]).find(x=>x.uid===uid); if(!it) continue;
      for(const iid of it.ids) visit(iid,'item:'+uid,st.level);
    }
    // items that work just by being owned, with no equipment slot (boons, The Nine Swords of Tyr entries...)
    for(const it of ch.items||[]){
      if(it.qty<=0 || itemSlots(it).length) continue;
      const m=itemParts(it).magic; if(!m) continue;
      if(!(BOON_TYPES.test(sp(m,'Magic Item Type')) || /^(Special|Any)$/.test(sp(m,'Magic Item Type')))) continue;
      // an entry tied to other items (The Nine Swords of Tyr -> its swords) only works while one of them is equipped
      const tied=[...sp(m,'_DisplayPowers').split(','), ...m.rules.filter(([t,a])=>t==='statadd' && /^FREEBEE:/.test(a.name||'')).map(([,a])=>a.name.slice(8))]
        .map(x=>x.trim()).filter(x=>db.els[x]?.type==='Magic Item');
      if(tied.length){
        const worn=new Set(Object.values(ch.equip||{}).flatMap(u=>(ch.items||[]).find(x=>x.uid===u)?.ids||[]));
        if(!tied.some(x=>worn.has(x))) continue;
      }
      visit(m.id,'item:'+it.uid,st.level);
    }
    // item sets: wearing enough pieces of a set gives its benefits
    { const count={};
      for(const uid of new Set(Object.values(ch.equip||{}))){ const it=(ch.items||[]).find(x=>x.uid===uid); if(!it) continue;
        const set=itemEls(it).map(e=>sp(e,'_Item_Set_ID')).find(Boolean); if(set) count[set]=(count[set]||0)+1; }
      for(const [setId,n] of Object.entries(count)) for(const bid of sp(db.els[setId],'Benefits').split(',').map(x=>x.trim()).filter(Boolean)){
        const b=db.els[bid]; if(b && (+sp(b,'Piece Count')||99)<=n) visit(bid,'set:'+setId,st.level); } }
    for(const r of st.replaced) st.granted.delete(r);          // powers swapped out at 13/17/23/27
    // Versatile Expertise's implement choice can't matter for a character with no implement proficiency (a ranger):
    // it becomes optional, so it isn't asked for
    if(![...st.granted.values()].some(e=>e.type==='Proficiency' && /^Implement Proficiency/i.test(e.name)))
      for(const s of st.slots) if(s.cat==='Versatile Expertise Implement'){ s.optional=true; s.noImplements=true; }
    // a hybrid's power points (Player's Handbook 3, "Hybrid Power Point Option"): each augmentable at-will attack power of
    // the psionic class is worth 2 power points (power level 1-10), 4 (11-20) or 6 (21-30)
    if(st.granted.has('ID_INTERNAL_INTERNAL_HYBRID_POWER_POINTS')){
      const psi=[...st.granted.values()].filter(e=>e.type==='Hybrid Class' && e.rules.some(([t,a])=>t==='grant' && /PSIONIC_AUGMENTATION/i.test(a.name||'')) ).map(e=>String(e.spec['_BaseClass']||'').trim());
      let pp=0;
      for(const p of st.granted.values()) if(p.type==='Power' && p.cats.includes('ID_INTERNAL_CATEGORY_AUGMENTABLE_AT-WILL') && (!psi.length || psi.includes(String(p.spec['Class']||'').trim()))){
        const lv=+String(p.spec['Level']||'1').trim()||1; pp+= lv>=21 ? 6 : lv>=11 ? 4 : 2; }
      st.adds.push({stat:'Hybrid Power Points', value:'+'+pp, type:'', src:'ID_INTERNAL_INTERNAL_HYBRID_POWER_POINTS'});
    }
    st.stat=makeStat(st,ch);
    st.names=new Set([...st.granted.values()].map(e=>e.name.toLowerCase()));
    st.sig=st.order.join('|');
    if(prev && prev.sig===st.sig) return st;
    prev=st;
  }
  return prev;
}

/* Versatile Expertise lists every weapon group among its implement choices too, because some characters use
   weapons as implements (a swordmage's blade, a wizard's staff or dagger). A weapon group counts as an implement
   choice only for a character with implement proficiency in that group; otherwise it would quietly give a second
   weapon group. */
const VE_WEAPON_GROUP='ID_INTERNAL_CATEGORY_VERSATILE_EXPERTISE_WEAPON_GROUP';
function implementGroups(st){
  if(st._implGroups) return st._implGroups;
  const g=new Set(), db=RULES.db;
  for(const e of st.granted.values()){
    const m=e.type==='Proficiency' && /^Implement Proficiency \((.+)\)$/i.exec(e.name); if(!m) continue;
    const x=m[1].trim();
    if(/\s+group$/i.test(x)){ g.add(x.replace(/\s+group$/i,'').toLowerCase()); continue; }
    g.add(x.toLowerCase());                     // "Staff": the staff implement is the staff group
    for(const id of db.nameIdx[x.toLowerCase()]||[]){ const w=db.els[id]; if(w?.type==='Weapon') sp(w,'Group').split(',').forEach(t=>t.trim() && g.add(t.trim().toLowerCase())); }
  }
  return st._implGroups=g;
}
/* Versatile Expertise lists every weapon group and implement type. Only the ones the character can actually use are
   offered: weapon groups with at least one weapon they're proficient with, implements they're proficient with. (The
   others are still legal, so "Show everything available" lists them without marking them homebrew.) */
function veRelevant(slot,e,st){
  if(!/^Versatile Expertise (Weapon Group|Implement)$/.test(slot.cat)) return true;
  const what=((/\(([^)]+)\)\s*$/.exec(e.name)||[])[1]||'').toLowerCase(), base=w=>w.replace(/(es|s)$/,'');
  if(slot.cat==='Versatile Expertise Weapon Group' || (e.cats||[]).includes(VE_WEAPON_GROUP)){
    if(slot.cat==='Versatile Expertise Implement') return true;          // weapon groups as implements: checked by veImplementOk
    if(!st._profGroups){ st._profGroups=new Set();
      for(const id of RULES.db.byType.Weapon||[]){ const w=RULES.db.els[id]; if(!w || /\+\d|secondary end|shield|rod of seven|\((heroic|paragon|epic) tier\)/i.test(w.name) || !Builder.profOk(w)) continue;
        sp(w,'Group').split(',').forEach(g=>g.trim() && st._profGroups.add(g.trim().toLowerCase())); } }
    return st._profGroups.has(what);
  }
  const ig=implementGroups(st);
  return [...ig].some(x=>base(x)===base(what) || x.startsWith(base(what)) || base(what).startsWith(base(x)));
}
function veImplementOk(slot,e,st){
  if(slot.cat!=='Versatile Expertise Implement' || !(e.cats||[]).includes(VE_WEAPON_GROUP)) return true;
  const grp=(/\(([^)]+)\)\s*$/.exec(e.name)||[])[1]||'';
  return implementGroups(st).has(grp.toLowerCase());
}

/* "while manifesting voidsoul", "while bloodied": bonuses that count while that is true in play (Character Sheet) */
function condActive(c,ch){
  c=String(c||'').trim().toLowerCase();
  const m=/^while manifesting (\w+)$/.exec(c); if(m) return (ch.play?.manifest||'').toLowerCase()===m[1];
  if(c==='while bloodied' || c==='while you are bloodied') return !!ch.play?.bloodied;
  if(/^while (?:you are )?raging$/.test(c)) return !!ch.play?.active?.rage;
  if(/^while (?:you are )?in a stance$/.test(c)) return !!ch.play?.active?.stance;
  return false;
}
// Stats: untyped bonuses add up; bonuses of the same type don't stack (the highest counts).
function makeStat(st,ch){
  const cache={}, busy={}, by={};
  const norm=n=>{ n=String(n).trim(); const a=st.alias[n.toLowerCase()]; return (a||n).toLowerCase(); };
  const push=(n,ad)=>(by[norm(n)] ||= []).push(ad);
  const w=st.wear||wearContext(ch);
  const on=c=>condActive(c,ch);
  for(const ad of st.adds) if((!ad.cond || on(ad.cond)) && !ad.skip && (!ad.wearing || w.ok(ad.wearing)) && (!ad.wearReq || ad.wearReq.every(x=>w.ok(x))) && (!ad.notWearing || !w.ok(ad.notWearing))) push(ad.stat,ad);
  for(const a of ABILITIES) push(a,{value:'+'+(+ch.abilities?.[a]||10), type:'Base'});
  const term=v=>{
    v=String(v).trim(); let sign=1;
    if(v[0]==='+') v=v.slice(1); else if(v[0]==='-'){ sign=-1; v=v.slice(1); }
    v=v.trim();
    if(/^\d+$/.test(v)) return sign*(+v);
    const m=/^ABILITYMOD\((.+)\)$/i.exec(v);
    if(m) return sign*Math.floor((stat(m[1])-10)/2);
    return sign*stat(v);
  };
  function stat(n){
    const k=norm(n); if(k in cache) return cache[k]; if(busy[k]) return 0; busy[k]=1;
    let sum=0; const typed={};
    for(const ad of by[k]||[]){ let x=term(ad.value); if(ad.half) x+=x<0?-0.5:0.5; if(!ad.type) sum+=x; else typed[ad.type] = ad.type in typed ? Math.max(typed[ad.type],x) : x; }
    for(const v of Object.values(typed)) sum+=v;
    // hybrid classes give half points ("7.5 hit points"): the two halves add up, a fraction left over is dropped
    sum=Math.trunc(sum);
    busy[k]=0; return cache[k]=sum;
  }
  stat.has=n=>norm(n) in by;
  stat.keys=()=>Object.keys(by);
  stat.parts=n=>(by[norm(n)]||[]).map(ad=>{ const x=term(ad.value); return {value:ad.half ? x+(x<0?-0.5:0.5) : x, type:ad.type, src:ad.src}; });
  return stat;
}

/* ---------- "requires" on a rule (machine format) ---------- */
function reqOk(expr, st){
  // "11 level&ID_FMP_CLASS_FEATURE_171": all of them (the original writes "&"; some entries use ",")
  return String(expr).split(/[,&]/).every(part=>{
    part=part.trim(); if(!part) return true;
    let neg=false; if(part[0]==='!'){ neg=true; part=part.slice(1); }
    const any=part.split('|').some(x=>reqAtom(x.trim(),st));
    return neg ? !any : any;
  });
}
function reqAtom(a,st){
  if(!st) return false;                       // first pass: nothing is known yet
  let m=/^(\d+)\s*level$/i.exec(a); if(m) return st.level>=+m[1];
  if(/^heroic tier$/i.test(a)) return st.level<11;
  // "Paragon Tier" in a rule: 11th level or higher (Toughness: +5, +5 more at Paragon Tier, +5 more at Epic Tier = 15 at 21st)
  if(/^paragon tier$/i.test(a)) return st.level>=11;
  if(/^epic tier$/i.test(a)) return st.level>=21;
  m=/^(.+?) Skill Training$/i.exec(a); if(m){ const k=SKILLS.find(x=>x.toLowerCase()===m[1].toLowerCase()); if(k) return st.stat(k+' Trained')>0; }   // "Acrobatics Skill Training" (Beast Guidance)
  if(st.granted.has(a) || st.names.has(a.toLowerCase())) return true;
  return st.stat.has(a) && st.stat(a)>0;
}

/* ---------- prerequisites (written for people, e.g. "Dwarf, Str 13, trained in Athletics") ----------
   Returns true when met. Anything we can't interpret is allowed rather than blocked. */
let PRE_SELF=null;
// whether a granted entry is the one being checked, or came from it (its grants, or a choice it offers)
function fromSelf(id,st){ const me=PRE_SELF?.id; if(!me) return false;
  for(let v=id, n=0; v && n<30; n++){ if(v===me) return true; const via=st.via.get(v); if(!via || via==='start') return false; v=String(via).split('#')[0]; }
  return false; }
function prereqOk(el, st){ const was=PRE_SELF; PRE_SELF=el; try{ return prereqOk1(el,st); } finally{ PRE_SELF=was; } }
function prereqOk1(el, st){
  const p=el.pre; if(!p) return true;
  if(/unselectable|not selectable/i.test(p)) return false;
  // feats of a higher tier need that tier
  if(el.type==='Feat'){ const t=(el.spec['Tier']||'').trim(); if(t==='Paragon' && st.level<11) return false; if(t==='Epic' && st.level<21) return false; }
  // "Dragonborn, genasi, half-orc, or human": a clause starting with "or" makes the list before it alternatives
  // a semicolon separates requirements that are all needed: "Shadar-kai; bard, sorcerer, or warlock class"
  const groups=[];
  for(const part of p.split(';')){
    const start=groups.length;
    for(let c of part.split(',')){
      c=c.trim(); if(!c) continue;
      if(/^or\s+/i.test(c) && groups.length>start){
        const alts=[c.replace(/^or\s+/i,'')];
        while(groups.length>start && !/\d|tier|level/i.test(groups[groups.length-1].join(' '))) alts.unshift(...groups.pop());
        alts.strict=true;                       // in such lists, an item we can't recognise doesn't count
        groups.push(alts);
      } else groups.push(c.split(/\s+or\s+/i));
    }
  }
  return groups.every(alts=>alts.some(x=>preAll(x.trim(),st,alts.strict)));
}
// "Warlord and fighter" needs both, unless the whole phrase is a name ("Circle of Smoke and Whispers")
function preAll(a,st,strict){
  if(/\s+and\s+/i.test(a) && !RULES.db.nameIdx[a.toLowerCase().replace(/^(membership in )?(the )?/,'')])
    return a.split(/\s+and\s+/i).every(x=>preAtom(x.trim(),st,strict));
  return preAtom(a,st,strict);
}
function preAtom(a,st,strict){
  if(!a) return true;
  // "~DWARF", "~Lunar Strike": the original's "not" (not a dwarf; not already having Lunar Strike); a name we don't know: allowed
  // ("_" stands for a space or a hyphen: THRI_KREEN, HALF_ELF, LONGTOOTH_SHIFTER: compared without either)
  // (the entry itself, and what it gives, don't count: Human's "~HUMAN" stops a second race, not Human)
  if(a[0]==='~'){ const k=s=>s.toLowerCase().replace(/[^a-z0-9]/g,''), key=k(a.slice(1));
    return ![...st.granted].some(([id,e])=>k(e.name)===key && !fromSelf(id,st)); }
  if(a[0]==='!') return !preAtom(a.slice(1).trim(),st);
  a=a.replace(/^(you )?must (be|have) (an? |the )?/i,'').replace(/^membership in (the )?/i,'').replace(/[.;:]+$/,'').trim();   // "...training in Intimidate." -> no full stop
  const al=[...st.granted.values()].find(e=>e.type==='Alignment');
  if(/nongood alignment/i.test(a)) return !!al && !/good/i.test(al.name);
  if(/non-?evil alignment/i.test(a)) return !!al && !/evil/i.test(al.name);
  if(/alchemical items/i.test(a)) return st.names.has('alchemist');
  // "a military melee weapon": the original builder doesn't check this part
  if(/\b(simple|military|superior)\s+(melee|ranged)\b/i.test(a) && /weapon/i.test(a)) return true;
  // "21st-level wizard"
  const lv=/^(\d+)(?:st|nd|rd|th)[- ]level\s+(.+)$/i.exec(a);
  if(lv) return st.level>=+lv[1] && preAtom(lv[2],st,strict);
  // "fey origin" (a racial trait such as Fey Origin)
  const org=/^(\w+) origin$/i.exec(a);
  if(org) return st.names.has(org[1].toLowerCase()+' origin');
  // "tome implement mastery" -> Tome of Binding, Tome of Readiness...
  const im=/^(\w+) implement mastery$/i.exec(a);
  if(im) return [...st.granted.values()].some(e=>e.type==='Class Feature' && e.name.toLowerCase().startsWith(im[1].toLowerCase()+' of'));
  // "fey pact with the Winter Fey": the pact is what counts
  const pact=/^([\w-]+) pact with .+$/i.exec(a);
  if(pact) return st.names.has(pact[1].toLowerCase()+' pact');
  if(/paragon multiclassing/i.test(a)) return [...st.names].some(n=>n.includes('paragon multiclass'));
  // "proficiency with longsword(s)": a specific weapon
  const pw=/^(?:proficiency|proficient) with\s+(?:a |an |the )?(.+?)s?$/i.exec(a);
  if(pw && !/armor|shield/i.test(pw[1])){
    const w=pw[1].toLowerCase();
    if((RULES.db.nameIdx[w]||RULES.db.nameIdx[w+'s']||[]).some(id=>RULES.db.els[id].type==='Weapon'))
      return st.names.has('weapon proficiency ('+w+')') || st.names.has('weapon proficiency ('+w+'s)');
  }
  const aff=/^affiliated with\s+(.+)$/i.exec(a);
  if(aff){ const place=aff[1].trim().toLowerCase(); return [...st.granted.values()].some(e=>/Background/.test(e.type) && e.name.toLowerCase().includes(place)); }
  if(/^ID_/.test(a)) return st.granted.has(a);
  let m=/^(str|con|dex|int|wis|cha)[a-z]*\s+(\d+)$/i.exec(a);
  if(m) return st.stat(ABIL_SHORT[m[1].toLowerCase()])>=+m[2];
  m=/^(\d+)(?:st|nd|rd|th)?\s+level$/i.exec(a) || /^level\s+(\d+)$/i.exec(a); if(m) return st.level>=+m[1];
  if(/^heroic tier$/i.test(a)) return st.level<11;
  if(/^paragon tier$/i.test(a)) return st.level>=11;
  if(/^epic tier$/i.test(a)) return st.level>=21;
  m=/^(?:trained|training) in\s+(.+)$/i.exec(a); if(m) return st.stat(m[1].trim()+' Trained')>0;
  m=/^(?:must )?worships?\s+(.+)$/i.exec(a); if(m) return st.names.has(m[1].trim().toLowerCase());
  // "you have a spellscar", "any class-specific multiclassing feat ..." need something the character must already have
  if(/spellscar/i.test(a)) return [...st.granted.values()].some(e=>/spellscar/i.test(e.name));
  if(/multiclass/i.test(a) && /feat/i.test(a)) return [...st.granted.values()].some(e=>e.type==='Feat' && (/multiclass/i.test(e.spec['type']||e.spec['Type']||'') || /\[multiclass/i.test(e.name)));
  m=/^(.+?)\s+background association$/i.exec(a);
  if(m) return [...st.granted.values()].some(e=>e.type==='Background Association' && e.name.toLowerCase()===m[1].trim().toLowerCase());
  // armor and shield proficiency ("proficiency with leather armor", "proficient with light shields")
  m=/^(?:proficiency|proficient) with\s+(?:a |an |any |the )?(.+)$/i.exec(a);
  if(m && /armor|shield|cloth|leather|hide|chainmail|scale|plate/i.test(m[1])){
    const t=m[1].toLowerCase();
    if(/heavy armor/.test(t)) return [...st.granted.values()].some(e=>e.type==='Proficiency' && /armor proficiency \((chainmail|scale|plate)\)/i.test(e.name));
    if(/light armor/.test(t)) return [...st.granted.values()].some(e=>e.type==='Proficiency' && /armor proficiency \((cloth|leather|hide)\)/i.test(e.name));
    const words=t.replace(/armor/g,'').replace(/shields?/g,'shield').split(/\s+/).filter(Boolean);
    return [...st.granted.values()].some(e=>e.type==='Proficiency' && words.every(w=>e.name.toLowerCase().includes(w)));
  }
  // "can use the Rod implement" (Superior Implement Training): proficiency with that implement, or a weapon used as one
  m=/^can use (?:the |a |an )?(.+?) implement$/i.exec(a);
  if(m){ const x=m[1].trim().toLowerCase(), ig=implementGroups(st);
    return [x, x+'s', x+'es', x==='ki focus'?'ki focuses':x].some(y=>ig.has(y) || st.names.has('implement proficiency ('+y+')')); }
  const sk=SKILLS.find(x=>x.toLowerCase()===a.toLowerCase());
  if(sk) return st.stat(sk+' Trained')>0;            // a bare skill name means "trained in"
  const n=a.replace(/^(any|an?)\s+/i,'')
           .replace(/\s+(class feature|racial power|racial trait|power source|power|feat|class|theme|background|role|countsasclass|paragon path|epic destiny|feature|origin|race|size|regional background|regional benefit|alignment|character|language)$/i,'')
           .trim().toLowerCase();
  if(st.names.has(n)) return true;
  if(RULES.db.nameIdx[n]) return false;     // a real game element the character doesn't have
  // "Blood Thirst [Multiclass Vampire]" -> "Blood Thirst"
  const nb=n.replace(/\s*\[[^\]]*\]\s*/g,' ').trim();
  if(nb!==n){ if(st.names.has(nb)) return true; if(RULES.db.nameIdx[nb]) return false; }
  // "Dwarf fighter": every word is a race or class, so all are needed
  const words=n.split(/\s+/);
  if(words.length>1 && words.length<=3 && words.every(w=>(RULES.db.nameIdx[w]||[]).some(id=>/^(Race|Class|Hybrid Class|Power Source)$/.test(RULES.db.els[id].type))))
    return words.every(w=>st.names.has(w));
  // a family of races, e.g. "shifter" covers Longtooth Shifter and Razorclaw Shifter
  const races=(RULES.db.byType['Race']||[]).map(id=>RULES.db.els[id].name.toLowerCase());
  if(races.some(r=>new RegExp('\\b'+n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b').test(r)))
    return [...st.granted.values()].some(e=>e.type==='Race' && e.name.toLowerCase().includes(n));
  // Like the original builder: a named class feature, power, feat or ability that doesn't exist can't be met
  if(/\s(class feature|racial power|power|feat|racial trait)$/i.test(a)) return false;
  return !strict;                           // can't tell: don't block (unless it's one item in a list of names)
}

/* ---------- which elements fit a selection ---------- */
function catHas(el,tok){
  const l=tok.toLowerCase();
  if(el.id.toLowerCase()===l || el.name.toLowerCase()===l) return true;
  const cs = el._cs ||= new Set(el.cats.map(c=>c.toLowerCase()));
  if(cs.has(l)) return true;
  for(const id of RULES.db.catByName[l]||[]) if(cs.has(id)) return true;
  for(const id of RULES.db.nameIdx[l]||[]) if(cs.has(id.toLowerCase())) return true;   // e.g. "Ritual Casting" = the feature's ID
  return false;
}
const HIDDEN_CLASS=/^ID_WOG_COMPANION|^ID_FMP_CLASS_0$|ORDER_ADEPT/;

/* Hybrid characters (Player's Handbook 3): "You start with only the armor proficiencies that are possessed by both of
   your classes." Each hybrid class's grants list all of its class's armor; an armor or shield proficiency is kept only
   when the other hybrid class grants it too. (Until both hybrid classes are chosen, nothing is taken away.) */
function hybridGrantsOf(hid){
  const h=RULES.db.els[hid]; if(!h) return null;
  const g=h.rules.find(([t,a])=>t==='grant' && /^ID_INTERNAL_GRANTS_HYBRID_/i.test(a.name||''));
  return g ? RULES.db.els[g[1].name] : null;
}
function hybridArmorOk(from, id, prev){
  if(from.type!=='Grants' || !/^ID_INTERNAL_GRANTS_HYBRID_/i.test(from.id) || !/_(ARMOR|SHIELD)_PROFICIENCY_/i.test(id) || !prev) return true;
  const mine=String(from.spec['_SupportsID']||'').trim();
  const others=[...prev.granted.values()].filter(e=>e.type==='Hybrid Class' && e.id!==mine);
  if(!others.length) return true;
  return others.every(o=>(hybridGrantsOf(o.id)?.rules||[]).some(([t,a])=>t==='grant' && a.name===id));
}

/* Hybrid characters (Player's Handbook 3): "if you have at least two powers in the same category (at-will attack,
   encounter attack, daily attack, or utility), at least one of those powers must come from each of your hybrid
   classes." Returns what breaks that, in words. (A psionic hybrid follows other rules for encounter powers.) */
function hybridPowerProblems(st){
  const g=[...st.granted.values()], hyb=g.filter(e=>e.type==='Hybrid Class');
  if(hyb.length!==2) return [];
  const base=hyb.map(e=>String(e.spec['_BaseClass']||'').trim());
  const psionic=g.some(e=>/Psionic Augmentation/i.test(e.name));
  const cat=p=>{ const u=String(p.spec['Power Usage']||''), t=String(p.spec['Power Type']||'');
    if(/utility/i.test(t)) return 'utility'; if(/at-will/i.test(u)) return 'at-will attack'; if(/encounter/i.test(u)) return 'encounter attack'; if(/daily/i.test(u)) return 'daily attack'; return ''; };
  // only powers chosen as the character levels up (the level slots and each hybrid class's own at-will) count; powers a
  // class feature gives or lets you choose (an executioner's guild attacks, a vampire's blood drinker) are apart
  const counted=p=>{ const v=st.via.get(p.id)||''; if(!/#/.test(v)) return false; const o=RULES.db.els[v.split('#')[0]];
    return !!o && (o.type==='Level' || o.type==='Hybrid Class'); };
  const n={}, slotsOf={};
  for(const p of g){ if(p.type!=='Power' || !counted(p)) continue;
    const i=base.indexOf(String(p.spec['Class']||'').trim()); const c=cat(p); if(i<0 || !c) continue;
    (n[c] ||= [0,0])[i]++; (slotsOf[c] ||= []).push(st.slots.find(s=>s.key===st.via.get(p.id))); }
  // a class that has no powers of that kind to choose (a hybrid vampire's encounter attacks) can't take its share
  // (a power tied to a class feature, or one listed under every class like a vampire's blood drinker, is not a pick of that class)
  const own=e=>!e.cats.some(x=>RULES.db.els[x]?.type==='Class Feature') && e.cats.filter(x=>RULES.db.els[x]?.type==='Class').length<3;
  const offers=(c,i)=>(slotsOf[c]||[]).some(s=>s && slotCandidates({...s, owner:''},st).some(e=>String(e.spec['Class']||'').trim()===base[i] && cat(e)===c && own(e)));
  const out=[];
  for(const [c,[a,b]] of Object.entries(n)){
    if(psionic && c==='encounter attack') continue;
    if(a+b>=2 && (!a || !b) && offers(c, a ? 1 : 0)) out.push(`You have ${a+b} ${c} powers, all from one class: at least one must come from each of your hybrid classes (${hyb.map(e=>e.name.replace(/^Hybrid\s+/i,'')).join(' and ')}).`);
  }
  return out;
}
// the class as shown: "Fighter" or, for a hybrid character, "Hybrid Fighter/Rogue"
function className(st){
  const g=[...(st?.granted.values()||[])], hyb=g.filter(e=>e.type==='Hybrid Class');
  if(hyb.length) return 'Hybrid '+hyb.map(e=>e.name.replace(/^Hybrid\s+/i,'')).join('/');
  return g.find(e=>e.type==='Class')?.name;
}
function classIds(st){
  // a hybrid character belongs to both classes: each hybrid class names itself, and counts as its base class
  const hyb=[...st.granted.values()].filter(e=>e.type==='Hybrid Class');
  if(hyb.length) return [...new Set(hyb.flatMap(e=>[String(e.spec['_BaseClass']||'').trim(), e.id]).filter(Boolean))];
  const ids=String(st.texts['_CLASSNAME']||'').split(/[\s()]+/).filter(Boolean);
  // the witch names only herself, but uses wizard powers: her parent class counts too (Essentials classes already name both)
  if(ids.length===1){ const par=String(RULES.db.els[ids[0]]?.spec?.['_ParentClass']||'').trim(); if(par && RULES.db.els[par]) ids.push(par); }
  return ids;
}
function slotCandidates(slot, st){
  // Essentials sub-classes name two classes: "ID_FMP_CLASS_3 (ID_FMP_CLASS_716)" is fighter (slayer); either counts
  // a hybrid class's own choice (its 1st-level at-will power) is from that class only: one at-will from each class
  const own=RULES.db.els[slot.owner], ownHyb=own?.type==='Hybrid Class' ? [String(own.spec['_BaseClass']||'').trim(), own.id].filter(Boolean) : null;
  const db=RULES.db, cls=(ownHyb||classIds(st)).join('|')||'__none__';
  // tokens: "$$LEVEL" = a level up to the character's, "$$CLASS" = your class, "$$NOT_CLASS" = any other class, "!X" = must not be X
  const hybrids=[...st.granted.values()].filter(e=>e.type==='Hybrid Class').map(e=>e.id).join('|')||'__none__';
  const toks=slot.cat ? slot.cat.split(',').map(t=>t.trim()).filter(Boolean)
    .map(t=>t.replace(/\$\$NOT_CLASS/gi,'!'+cls).replace(/\$\$CLASS_OR_MULTICLASS/gi,cls).replace(/\$\$HYBRID/gi,hybrids)
              .replace(/\$\$LEVEL/gi,Array.from({length:st.level},(_,i)=>i+1).join('|')).replace(/\$\$CLASS/gi,cls+'|ID_FMP_CLASS_0')) : [];   // ID_FMP_CLASS_0: skill powers, open to every class
  // things the character already has from somewhere else can't be picked again
  const elsewhere=new Set(); for(const [id,via] of st.via) if(via!==slot.key) elsewhere.add(id);
  const out=[];
  for(const id of db.byType[slot.type]||[]){
    const el=db.els[id];
    if(slot.type==='Class' && HIDDEN_CLASS.test(id)) continue;
    if(toks.length && !toks.every(t=> t[0]==='!' ? !t.slice(1).split('|').some(alt=>catHas(el,alt.trim()))
                                               : t.split('|').some(alt=>catHas(el,alt.trim())))) continue;
    if(elsewhere.has(id)) continue;
    out.push(el);
  }
  return out;
}

/* ---------- equipment ----------
   ch.items: [{uid, ids:[base item, magic item], qty}]   ch.equip: {slot: uid}
   A magic weapon or armor is a base item plus the magic item, like the original builder. */
const EQUIP_SLOTS=[['body','Body'],['main','Main hand'],['off','Off hand'],['head','Head'],['neck','Neck'],['arms','Arms'],['hands','Hands'],
  ['ring1','Ring'],['ring2','Ring'],['waist','Waist'],['feet','Feet'],['symbol1','Symbol / Ki'],['symbol2','Symbol / Ki'],['tattoo','Tattoo']];
const IMPLEMENT_TYPES=/^(Orb|Rod|Staff|Wand|Tome|Totem|Holy Symbol|Ki Focus)$/;
const sp=(e,k)=>((e && e.spec && e.spec[k])||'').trim();
function itemEls(it){ return (it?.ids||[]).map(id=>RULES.db.els[id]).filter(Boolean); }
// the plain item (armor, weapon, gear) and the magic item, if any
function itemParts(it){ const els=itemEls(it); let base=els.find(e=>e.type!=='Magic Item')||null;
  // Customize Item: a weapon's damage dice changed by the player (as in the original)
  const d=it?.custom?.damage; if(d && base && base.type==='Weapon') base=customBase(base,d);
  return {base, magic:els.find(e=>e.type==='Magic Item')||null}; }
const _customBase=new Map();
function customBase(b,d){ const k=b.id+'|'+d; let o=_customBase.get(k); if(!o){ o={...b, spec:{...b.spec, Damage:d}}; _customBase.set(k,o); } return o; }
// how many pieces a library entry is sold as ("count": 2 sunrods, 30 arrows); the character's quantity counts pieces
const itemPieces=e=>Math.max(1,Math.round(+String(e?.spec?.['count']||'1').trim()||1));
// storage the library marks ("_Storage"): carried, extradimensional (a bag of holding) or vehicle; '' for anything else
const storageOf=it=>{ for(const e of itemEls(it||{})){ const k=String(e.spec?.['_Storage']||'').trim().toLowerCase()||CORE_STORAGE[e.id]?.kind; if(k) return k; } return ''; };
/* what the character carries, in pounds: each piece's weight (a bundle's split), a kit by what is in it; nothing in a
   bag of holding (the bag itself does) or in a vehicle, and no vehicle. The equipment list and the sheet both use it. */
function carriedWeight(items){
  items=(items||[]).filter(it=>!it.freebie);
  const by=new Map(items.map(x=>[x.uid,x])), kind=it=>it.kit ? 'kit' : storageOf(it);
  const counts=it=>{ if(kind(it)==='vehicle') return false;
    for(let b=by.get(it.in), n=0; b && n<20; b=by.get(b.in), n++) if(/^(extradimensional|vehicle)$/.test(kind(b))) return false; return true; };
  return items.reduce((a,it)=>a+(counts(it) ? itemWeight(it)*(it.qty||1) : 0),0);
}
// a kit made of other gear (the library lists them: "_Kit Contents"), e.g. the Adventurer's Kit
const kitContents=e=>(e?.spec?.['_Kit Contents'] ? String(e.spec['_Kit Contents']).split(',') : CORE_KITS[e?.id]||[]).map(x=>x.trim()).filter(x=>x && RULES.db.els[x]);
const DAMAGE_DICE=['1d3','1d4','1d6','1d8','2d4','1d10','1d12','2d6','2d8','1d20','2d10','2d12'];
function itemName(it){
  if(it?.custom?.name) return it.custom.name;     // renamed by the player (Customize Item, as in the original)
  const {base,magic}=itemParts(it);
  // a bag with something in it is no longer "(empty)": "Backpack (empty)" -> "Backpack"
  if(it?.uid && !magic && base && /\s*\(empty\)$/i.test(base.name) && (typeof Builder!=='undefined' ? Builder.ch?.items||[] : []).some(x=>x.in===it.uid))
    return base.name.replace(/\s*\(empty\)$/i,'');
  // "Lifestealer Weapon +1" with a greataxe -> "Lifestealer Greataxe +1"
  if(magic && base) return /\b(Armor|Weapon)\b/.test(magic.name) ? magic.name.replace(/\b(Armor|Weapon)\b/, base.name) : magic.name+' ('+base.name+')';
  return (magic||base)?.name||'(unknown item)';
}
// which equipment slots an item can go in
function itemSlots(it){
  const {base,magic}=itemParts(it), e=base||magic; if(!e) return [];
  const isShield=x=>x && x.type==='Armor' && /shield/i.test(sp(x,'Armor Type')+' '+sp(x,'Armor Category'));
  if(base && base.type==='Armor') return isShield(base) ? ['off'] : ['body'];
  // a hexblade's pact weapon is manifested in the main hand, with the implement in the other
  if(base && base.type==='Weapon' && (magic?.rules||[]).some(([t,a])=>t==='grant' && a.name==='WearingPactBlade')) return ['main'];
  if(base && base.type==='Weapon') return /two/i.test(sp(base,'Hands Required')+sp(base,'Item Slot')) ? ['main'] : ['main','off'];
  if(implTwoHanded(base)) return ['main'];
  const slot=sp(e,'Item Slot').toLowerCase(), mt=sp(magic,'Magic Item Type');
  // a holy symbol or ki focus, magic or not; a superior one too (an astral symbol: its group says it)
  if(/ki focus/.test(slot) || /^(Holy Symbol|Ki Focus)$/.test(mt) || /holy symbol|ki focus/i.test(e.name) && e.type!=='Magic Item'
     || base?.type==='Superior Implement' && /^(holy symbol|ki focus)$/i.test(sp(base,'Group'))
     || /^(holy symbol|ki focus)$/i.test(sp(magic,'_ImplementEquiv')) && !IMPLEMENT_TYPES.test(mt)) return ['symbol1','symbol2'];   // an artifact that is one (Seal of the Lawbringer), not a staff that also counts as one
  if(/primordial shard/.test(slot)) return ['symbol1','symbol2'];
  if(/off-hand/.test(slot) || IMPLEMENT_TYPES.test(mt) || e.type==='Superior Implement') return ['main','off'];
  if(/^neck/.test(slot)) return ['neck']; if(/^head and neck/.test(slot)) return ['head','neck']; if(/^head/.test(slot)) return ['head'];
  if(/^arms/.test(slot)) return ['arms']; if(/^hands/.test(slot)) return ['hands']; if(/^feet/.test(slot)) return ['feet'];
  if(/^waist/.test(slot)) return ['waist']; if(/^ring/.test(slot)) return ['ring1','ring2']; if(/^tattoo/.test(slot)) return ['tattoo'];
  return [];
}
const twoHanded=it=>{ const {base}=itemParts(it); return !!base && (base.type==='Weapon' && /two/i.test(sp(base,'Hands Required')+sp(base,'Item Slot')) || implTwoHanded(base)); };
// a superior implement that is a two-handed weapon (a scythe) takes both hands; a staff is held as an implement
function implTwoHanded(b){ if(b?.type!=='Superior Implement' || /^staff$/i.test(sp(b,'Group'))) return false;
  const w=RULES.db.els[sp(b,'WeaponEquiv')]; return w?.type==='Weapon' && /two/i.test(sp(w,'Hands Required')); }
// a magic weapon or armor needs a base item; which ones fit?
function baseKind(m){
  if(!m || m.type!=='Magic Item') return '';
  const t=sp(m,'Magic Item Type');
  // artifacts that are a weapon or armor (Soul Sword: a greatsword) are made from that item too
  // (and intelligent items: Shivli is a spear, Khazid'hea a longsword)
  if((t==='Armor'||t==='Artifact'||t==='Intelligent Item') && sp(m,'Armor')) return 'Armor';
  if((t==='Weapon'||t==='Artifact'||t==='Intelligent Item') && sp(m,'Weapon')) return 'Weapon';
  return '';
}
// superior armor (Drakescale, Elderhide...) needs at least a +2 or better enchantment
function minEnhancement(b){
  const v=sp(b,'Minimum Enhancement Bonus') || (/Minimum Enhancement (?:Value|Bonus):\s*\+?(\d+)/i.exec(sp(b,'Full Text'))||[])[1] || '';
  return +String(v).replace(/[^\d]/g,'')||0;
}
// an item's enhancement: "+3" at the end of its name, else its Enhancement line ("+4 AC" on an artifact), else from its level
function enhancementOf(m){ const x=/\+(\d+)\s*$/.exec(m.name) || /^\s*\+(\d+)/.exec(sp(m,'Enhancement')); return x ? +x[1] : Math.ceil((+sp(m,'Level')||1)/5); }
function baseFits(m,b){
  const kind=baseKind(m); if(!kind || b.type!==kind) return false;
  const min=minEnhancement(b); if(min && enhancementOf(m)<min) return false;
  const want=sp(m,kind).toLowerCase().replace(/\(.*?\)/g,'').split(/,|\bor\b/).map(x=>x.trim()).filter(Boolean);
  if(kind==='Armor'){
    const shield=/shield/i.test(sp(b,'Armor Type')), cat=sp(b,'Armor Category').toLowerCase();
    // by category (Chain, Leather) or by the armor's own name (Chainmail, Leather Armor, Warplate Armor)
    return want.some(w=> w==='any' ? !shield : /shield/.test(w) ? shield && (w==='any shield' || cat.startsWith(w.replace(/s$/,''))) : !shield && (cat===w || b.name.toLowerCase()===w));
  }
  const grp=sp(b,'Group').toLowerCase(), cat=sp(b,'Weapon Category').toLowerCase(), props=sp(b,'Properties').toLowerCase(), nm=b.name.toLowerCase();
  if(/ammunition/i.test(sp(b,'Weapon Category')+grp) || /improvised/.test(cat)) return false;
  // a general description ("any one-handed melee", "one-handed melee weapon", "any melee except reach weapons"): every part must fit
  const general=w=>{
    if(!/^(any\b|one-handed\b|two-handed\b|(melee|ranged) weapons?$)/.test(w)) return null;
    const two=/two/i.test(sp(b,'Hands Required')+sp(b,'Item Slot'));
    if(/\bone-handed\b/.test(w) && two) return false;
    if(/\btwo-handed\b/.test(w) && !two) return false;
    if(/\bmelee\b/.test(w) && !/melee/.test(cat)) return false;
    if(/\branged\b/.test(w) && !/ranged/.test(cat)) return false;
    if(/\bthrown\b/.test(w) && !/thrown/.test(props)) return false;
    if(/except reach/.test(w) && /reach/.test(props)) return false;
    return true; };
  return want.some(w=> general(w) ?? (grp.split(/,\s*/).includes(w) || grp.split(/,\s*/).includes(w.replace(/s$/,'')) || nm===w || nm===w.replace(/s$/,'')));
}
// price in copper pieces
function itemCost(e){
  if(!e) return 0;
  const n=k=>+String(sp(e,k)).replace(/[^\d.]/g,'')||0;
  let cp=n('Gold')*100+n('Silver')*10+n('Copper');
  if(!cp && sp(e,'Market Price')) cp=parseMoney(sp(e,'Market Price'));
  return cp;
}
function parseMoney(s){
  let cp=0; String(s).replace(/,/g,'').replace(/(\d+(?:\.\d+)?)\s*(ad|pp|gp|sp|cp|g)\b/gi,(m,v,u)=>{ cp+=+v*({ad:1000000,pp:10000,gp:100,g:100,sp:10,cp:1}[u.toLowerCase()]); });
  if(!cp && /^\s*\d+\s*$/.test(s)) cp=+s*100;
  return Math.round(cp);
}
function fmtMoney(cp){
  cp=Math.round(cp||0); const neg=cp<0; cp=Math.abs(cp);
  const gp=Math.floor(cp/100), r=cp%100, parts=[];
  if(gp||!r) parts.push(gp.toLocaleString()+' gp'); if(Math.floor(r/10)) parts.push(Math.floor(r/10)+' sp'); if(r%10) parts.push(r%10+' cp');
  return (neg?'−':'')+parts.join(' ');
}
const itemWeight=it=>{ if(it?.kit) return 0;     // a kit weighs what is in it (each item counted on its own)
  if(it?.custom && it.custom.weight!=null && it.custom.weight!=='') return +it.custom.weight||0;
  // an entry sold in bundles ("Sunrod", 2 for 2 lb): each piece weighs its share
  const {base,magic}=itemParts(it), e=base||magic;
  return parseWeight(sp(e,'Weight')||CORE_STORAGE[e?.id]?.weight||'')/itemPieces(e); };
// a weight as the books write it: "2", "1.5 lb.", "1/10" (a tenth of a pound), "1 1/2"; "-" or nothing is 0
function parseWeight(w){
  const s=String(w||'').replace(/lbs?\.?/i,'').trim(), m=/^(?:(\d+(?:\.\d+)?)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(s);
  if(m) return (+(m[1]||0)) + (+m[3] ? +m[2]/+m[3] : 0);
  return +((/\d+(?:\.\d+)?/.exec(s)||[])[0]||0);
}

/* "requires" written as WearingOffHandLightBlade&WearingRod: a list of "wearing" conditions (one we can't check never holds) */
function wearingReq(r){
  return String(r).split('&').map(x=>{ x=x.trim().replace(/^Wearing/,'');
    let m=/^OffHand(.+)$/.exec(x); if(m) return 'offhand:'+m[1].replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase();
    return 'grant:wearing'+x.toLowerCase(); });      // WearingPactBlade, WearingRod: given by the item held
}
/* "wearing" conditions on rules: armor:heavy, weapon:light blade, SLOT:off hand, an item's name... */
function wearContext(ch){
  const db=RULES.db, eq=ch.equip||{}, items=ch.items||[];
  const at=s=>items.find(x=>x.uid===eq[s]);
  const body=at('body') && itemParts(at('body')).base;
  const offIt=at('off'), mainIt=at('main');
  const off=offIt && itemParts(offIt).base, main=mainIt && itemParts(mainIt).base;
  const shield=off && off.type==='Armor' ? off : null;
  const weapons=[main,off].filter(x=>x && x.type==='Weapon');
  const names=new Set(), filled=new Set(), grants=new Set();
  for(const [s,uid] of Object.entries(eq)){ const it=items.find(x=>x.uid===uid); if(!it) continue; filled.add(s); itemEls(it).forEach(e=>{ names.add(e.name.toLowerCase());
    for(const [t,a] of e.rules||[]) if(t==='grant' && a.type==='Category') grants.add(String(a.name).toLowerCase()); }); }
  if(mainIt && twoHanded(mainIt)) filled.add('off');
  const implKinds=new Set();
  for(const s of ['main','off','symbol1','symbol2']){ const it=at(s); if(!it) continue; const {base,magic}=itemParts(it);
    const t=sp(magic,'Magic Item Type'); if(IMPLEMENT_TYPES.test(t)) implKinds.add(t.toLowerCase());
    if(base){ const m=/^(orb|rod|staff|wand|tome|totem|holy symbol|ki focus)/i.exec(base.name); if(m) implKinds.add(m[1].toLowerCase()); if(/staff/i.test(sp(base,'Group'))) implKinds.add('staff'); } }
  const wfit=(w,c)=>{ c=c.trim().toLowerCase(); if(!c) return true; if(c[0]==='!') return !wfit(w,c.slice(1));
    const hands=sp(w,'Hands Required').toLowerCase(), grp=sp(w,'Group').toLowerCase().split(/,\s*/), props=sp(w,'Properties').toLowerCase(), cat=sp(w,'Weapon Category').toLowerCase();
    if(c==='two-handed') return /two/.test(hands); if(c==='one-handed') return /one/.test(hands);
    if(c==='melee'||c==='ranged') return cat.includes(c);
    return grp.includes(c) || grp.includes(c.replace(/s$/,'')) || w.name.toLowerCase()===c || props.includes(c); };
  const ok=expr=>{
    const m=/^([^:]*):(.*)$/.exec(String(expr).trim());
    if(!m) return names.has(String(expr).trim().toLowerCase());
    const kind=m[1].trim().toLowerCase(), rest=m[2].trim().toLowerCase();
    if(kind==='armor'){
      if(!rest) return !!body; if(rest==='*') return !!(body||shield);
      if(/shield/.test(rest)){ if(!shield) return false; return rest==='shield' || sp(shield,'Armor Category').toLowerCase().startsWith(rest.replace(/s$/,'')); }
      if(!body) return false;
      if(rest==='heavy'||rest==='light') return sp(body,'Armor Type').toLowerCase()===rest;
      return sp(body,'Armor Category').toLowerCase()===rest || body.name.toLowerCase().startsWith(rest);
    }
    if(kind==='weapon') return weapons.some(w=>rest.split(',').every(c=>wfit(w,c)));
    if(kind==='grant') return grants.has(rest) || (/^wearing(rod|wand|staff|orb|tome|totem)$/.test(rest) && implKinds.has(rest.slice(7)));
    if(kind==='offhand') return !!(off && off.type==='Weapon' && rest.split(',').every(c=>wfit(off,c)));
    if(kind==='only-weapon') return weapons.length===1 && rest.split(',').every(c=>wfit(weapons[0],c));
    if(kind==='implement') return implKinds.has(rest);
    if(kind==='slot') return filled.has({'off hand':'off','off-hand':'off','main hand':'main'}[rest]||rest);
    if(kind==='versatile'||kind==='defensive') return weapons.some(w=>sp(w,'Properties').toLowerCase().includes(kind));
    if(kind==='dual-wielding') return weapons.length===2 && (!rest || weapons.every(w=>rest.split(',').some(c=>wfit(w,c.replace(/-blade$/,'')))));
    return false;
  };
  return {ok, body, shield, weapons, main, off};
}

/* A power card as the character has it now: level entries such as "Fey Beast Companion: Fey Panther 3"
   rewrite fields of the card ("modify ... Field=Defenses"); the latest one granted wins. */
function modSpec(e, st){
  const spec={...e.spec}; if(!st) return spec;
  for(const id of st.order){ const g=st.granted.get(id); if(!g) continue;
    for(const [t,a] of g.rules||[]) if(t==='modify' && a.field && (a.name===e.name || a.name===e.id)) spec[a.field]=String(a.value); }
  return spec;
}

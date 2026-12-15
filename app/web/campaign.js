"use strict";
/* =====================================================================
   Campaign: the DM's campaign manager (planning and tracking, no virtual tabletop).
   A campaign is one file in the Campaigns folder next to the program (kind:'campaign').
     party:   the heroes, each made from a campaign card: the few numbers the DM needs from a character
              (made from a character on this computer, or imported from a card file a player sent)
     prepared conditions: per hero, the conditions their powers can put on a monster (read from the powers' text,
              changed by hand); the combat tracker will offer them when a monster is right-clicked
     XP:      awarded to the party, kept per hero
   Everything a hero, campaign or condition has an id, so the play log and online play never depend on names.
   adventure: the organiser (adventure.js); encounters and skill challenges (combat.js, challenge.js).
   The other parts come in later steps; their places are shown already.
   ===================================================================== */

const CAMP_SECTIONS=[['party','Party'],['adventure','Adventure'],['encounters','Encounters'],
  ['encyclopedia','Encyclopedia'],['npcs','NPCs'],['monsters','Custom Monsters'],['treasure','Treasure'],['maps','Maps'],['notes','Notes'],['logs','Logs']];
const CAMP_READY=new Set(['party','adventure','encounters']);

/* ---------- the campaign card: what the campaign needs from a character ---------- */
// the conditions a power's text puts on its target, with how long they last
const COND_WORDS=[['blinded','Blinded'],['dazed','Dazed'],['deafened','Deafened'],['dominated','Dominated'],['helpless','Helpless'],
  ['immobilized','Immobilized'],['petrified','Petrified'],['restrained','Restrained'],['slowed','Slowed'],['stunned','Stunned'],
  ['unconscious','Unconscious'],['weakened','Weakened']];
function condDuration(t){
  if(/\(save ends|save ends\)/i.test(t)) return 'save ends';
  if(/until the end of your next turn/i.test(t)) return 'until the end of your next turn';
  if(/until the end of (?:its|their|the target's|that creature's) next turn/i.test(t)) return 'until the end of its next turn';
  if(/until the start of (?:its|their|the target's) next turn/i.test(t)) return 'until the start of its next turn';
  if(/until the start of your next turn/i.test(t)) return 'until the start of your next turn';
  if(/until the end of your turn/i.test(t)) return 'until the end of your turn';
  if(/until the end of (?:its|their) turn/i.test(t)) return 'until the end of its turn';
  if(/until the end of the encounter/i.test(t)) return 'until the end of the encounter';
  if(/until you end the grab|until the grab ends/i.test(t)) return 'until the grab ends';
  return '';
}
function condsFromText(text){
  const out=[];
  for(const s of String(text||'').split(/\n+|(?<=[.;])\s+/)){
    const t=s.toLowerCase(); if(!t.trim()) continue;
    // about yourself or an ally, not the target
    const self=/\byou (?:are|become|fall|grant)\b/.test(t) && !/\b(?:target|enemy|creature|it is|they are)\b/.test(t);
    if(self || /\ban ally\b|\ballies\b/.test(t) && !/\btarget\b/.test(t)) continue;
    const dur=condDuration(s);
    for(const [w,name] of COND_WORDS) if(new RegExp('\\b'+w+'\\b').test(t) && !new RegExp('(?:not|isn\'t|no longer|can\'t be|immune to being) '+w).test(t)) out.push({name,dur});
    if(/\b(?:knock|knocks|knocked|fall|falls) (?:the target |it |them |each target |the enemy )?prone\b|\bprone\b/.test(t) && !/\bwhile .*prone|\bif .*prone|\bis prone\b/.test(t)) out.push({name:'Prone',dur});
    if(/\b(?:you )?mark(?:s|ed)? (?:the target|it|each target|them|the enemy)\b|\b(?:target|it|enemy) is marked\b/.test(t)) out.push({name:'Marked',dur:dur||'until the end of your next turn'});
    if(/\bas your quarry\b/.test(t)) out.push({name:"Hunter's Quarry",dur:'until the end of the encounter'});
    if(/\byou grab the target\b|\bthe target is grabbed\b/.test(t)) out.push({name:'Grabbed',dur:dur||'until the grab ends'});
    if(/grants? combat advantage/.test(t) && /\btarget|\bit\b|\benemy/.test(t) && !/\byou grant/.test(t)) out.push({name:'Grants combat advantage',dur});
    for(const m of t.matchAll(/ongoing (\d+) ?(\w+)? damage/g)){
      const kind=m[2] && !/^(and|or|damage)$/.test(m[2]) ? ' '+m[2] : '';
      out.push({name:`Ongoing ${m[1]}${kind} damage`,dur:dur||'save ends'});
    }
  }
  return out;
}
// the parts of a power that say what happens to the target
const COND_KEYS=k=>/^(Hit|Miss|Effect|Secondary Hit|Secondary Miss|Tertiary Hit|Aftereffect|Sustain|Special|Augment|Level \d+|.*Hit$)/i.test(k) && !/^_/.test(k);
// the same condition with the same end is one entry, whichever powers give it (their names are listed together)
const condKey=c=>[c.name,c.dur].join('|').toLowerCase();

const Camp={
  camps:null, cur:null, section:'party', sel:null, saving:null,

  /* ---------- the card ---------- */
  makeCard(c){
    const B=Builder, keep={ch:B.ch, st:B.st};
    try{
      const ch=JSON.parse(JSON.stringify(c)); B.ch=ch; B.st=evaluate(ch);
      const st=B.st, S=n=>st.stat(n)||0, granted=[...st.granted.values()];
      const hp=S('Hit Points'), conds=[], seen=new Set();
      for(const p of B.sheetPowers()){
        if(/^(Grab Attack|Bull Rush Attack|Escape)$/.test(p.name)) continue;      // actions everyone has
        const txt=Object.entries(p.spec||{}).filter(([k])=>COND_KEYS(k)).map(([,v])=>v).join('\n');
        for(const c of condsFromText(txt)){ const k=condKey(c), had=conds.find(x=>condKey(x)===k);
          if(had){ if(!had.src.split(', ').includes(p.name)) had.src+=', '+p.name; } else conds.push({...c, src:p.name}); }
      }
      return {kind:'card', v:1, charId:c.id, name:c.name||'Unnamed', player:c.info?.player||'',
        cls:className(st)||'', race:granted.find(e=>e.type==='Race')?.name||'', role:granted.filter(e=>e.type==='Role').map(e=>e.name).join(' / '),
        level:st.level||c.level||1, xp:c.xp||0, hp, surges:S('Healing Surges'), surgeValue:Math.floor(hp/4)+S('Healing Surge Value'),
        defs:{AC:S('AC'), Fort:S('Fortitude Defense'), Ref:S('Reflex Defense'), Will:S('Will Defense')},
        init:S('Initiative'), saves:S('Saving Throws'), speed:S('Speed'), insight:10+S('Insight'), perception:10+S('Perception'), skills:Object.fromEntries(SKILLS.map(k=>[k,S(k)])),
        // resistances from the sheet ("resist:Fire" 5); vulnerabilities and immunities are typed in on the hero
        resist:Object.fromEntries(st.stat.keys().filter(k=>/^resist:/.test(k)).map(k=>[k.slice(7).toLowerCase(),st.stat(k)]).filter(([,v])=>v>0)),
        conditions:conds, portrait:Portraits.of(c).name||'', made:Date.now()};
    } finally { B.ch=keep.ch; B.st=keep.st; }
  },
  // the character sheet's "Campaign card" button: the card as a file for the DM
  exportCard(c){
    const card=this.makeCard(c);
    const blob=new Blob([JSON.stringify(card,null,1)],{type:'application/json'});
    const a=el('a',{href:URL.createObjectURL(blob),download:(c.name||'character').replace(/[\\/:*?"<>|]+/g,'_')+'.card.json'});
    document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  },

  /* ---------- keeping campaigns ---------- */
  async load(){
    if(this.camps) return;
    try{ this.camps=OC.loadCamps ? await OC.loadCamps() : JSON.parse(localStorage.getItem('open-compendium-campaigns')||'{}'); }catch(e){ this.camps={}; }
    this.cur=null;      // the program starts on the list of campaigns
  },
  changed(){
    const c=this.camps[this.cur]; if(c){ c.updated=Date.now(); this.pruneEntries(c); }
    clearTimeout(this.saving); this.saving=setTimeout(()=>this.persist(),300);
    this.render();
  },
  async persist(){
    clearTimeout(this.saving); this.saving=null;
    try{ if(OC.saveCamps) await OC.saveCamps(this.camps); else localStorage.setItem('open-compendium-campaigns',JSON.stringify(this.camps)); }catch(e){ console.warn('campaigns not saved',e); }
  },
  camp(){ return this.camps?.[this.cur]||null; },
  /* ---------- the campaign's own copies of compendium entries ----------
     A monster, trap, hazard or terrain added to an encounter is copied into the campaign with its own id, with the math
     the Newer math switch had then; the switch and later library changes no longer touch it. (Skill challenges are
     copied the same way, into the campaign's challenges.) */
  entries(c=this.camp()){ return c ? (c.entries ||= {}) : {}; },
  entry(ref, c=this.camp()){ return c?.entries?.[ref] || null; },
  copyEntry(cat, src, name){
    const c=this.camp(), html=lib[cat]?.data?.[src]; if(!c || !html || cat==='challenge') return null;
    const on=!!S.newMath, use=on ? this.mathHtml(cat,src,true) : html;
    // already copied with these same numbers (into another encounter, say): that copy is used again
    const had=Object.values(this.entries(c)).find(x=>x.cat===cat && x.src===src && x.html===use && x.name===name && !x.edited && !x.from); if(had) return had;
    const cp={id:'cp-'+Play.id(), cat, src, name, html:use, newMath:on && use!==html, added:Date.now(), auto:true};
    this.entries(c)[cp.id]=cp; return cp;
  },
  // the stat block of a threat or combatant: its copy, or (when it could not be copied) the compendium's as shown now
  entryHtml(cat, ref){ return this.entry(ref)?.html ?? lib[cat]?.data?.[ref]; },
  hasEntry(cat, ref){ return !!this.entry(ref) || !!lib[cat]?.rows.some(r=>r[0]===ref); },
  renderEntry(box, cat, ref){ const cp=this.entry(ref); return renderInto(box, cat, ref, cp ? cp.html : undefined); },
  // copies made only by adding something to an encounter (auto) go when no encounter, fight or log uses them;
  // the ones made on purpose (Make a copy, Copy into this campaign, Import) and edited ones stay
  pruneEntries(c){
    // skill challenges copied only by adding them to an encounter: gone when no encounter, fight or log uses them and
    // they were not edited (one made, imported, copied on purpose or edited stays)
    if(c?.challenges?.some(x=>x.auto)){ const rest=JSON.stringify({...c, challenges:null});
      c.challenges=c.challenges.filter(x=>!x.auto || rest.includes('"'+x.id+'"') || (x.libKey && this.scKey(x)!==x.libKey)); }
    if(!c?.entries) return;
    const rest=JSON.stringify({...c, entries:null});
    for(const id of Object.keys(c.entries)) if(c.entries[id].auto && !rest.includes('"'+id+'"')) delete c.entries[id];
  },
  pick(id){ this.cur=id; this.sel=null; this.section='party'; this.render(); },
  newCampaign(){
    const id=Play.id(), n=Object.keys(this.camps).length+1;
    this.camps[id]={kind:'campaign', v:1, id, name:n>1?'New campaign '+n:'New campaign', created:Date.now(), updated:Date.now(), party:[], xpLog:[]};
    this.renaming=id; this.changed();
  },
  // a campaign file from elsewhere (another computer, a backup): added as it is, or as a copy if it is here already
  importCampaigns(files){
    const bad=[];
    Promise.all([...files].map(f=>f.text().then(t=>{ try{
      const c=JSON.parse(t); if(c?.kind!=='campaign') throw 0;
      if(this.camps[c.id]){ c.id=Play.id(); c.name+=' (copy)'; }
      this.camps[c.id]=c; }catch(e){ bad.push(f.name); } })))
      .then(()=>{ this.changed(); if(bad.length) tell('These files are not campaigns: '+bad.join(', ')+'.'); });
  },

  /* ---------- heroes ---------- */
  hero(id){ return this.camp()?.party.find(h=>h.id===id); },
  // "5 fire, 10 necrotic" → {fire:5, necrotic:10}; "poison, disease" → ['poison','disease']
  amountsOf(t){ const o={}; for(const m of String(t||'').matchAll(/(\d+)\s+([a-z]+)/gi)) o[m[2].toLowerCase()]=+m[1]; return o; },
  wordsOf(t){ return String(t||'').toLowerCase().split(/,\s*|\s+and\s+|;\s*/).map(x=>x.trim()).filter(Boolean); },
  // a hero's resistances (the sheet's, and any typed in: the higher counts), vulnerabilities and immunities
  heroTraits(h){
    const r={...(h?.card?.resist||{})}; for(const [k,v] of Object.entries(this.amountsOf(h?.resistText))) r[k]=Math.max(r[k]||0,v);
    return {resist:r, vuln:this.amountsOf(h?.vulnText), immune:this.wordsOf(h?.immuneText)};
  },
  // a new hero from a card, or an old one updated from a newer card (hit points and conditions in play are kept)
  addCard(card){
    const c=this.camp(); if(!c || card?.kind!=='card') return null;
    let h=c.party.find(x=>x.charId && x.charId===card.charId);
    if(!h){ h={id:Play.id(), charId:card.charId, player:card.player||'', xp:card.xp||0, conds:[], condsOff:[], joined:Date.now()}; c.party.push(h); }
    h.card=card; if((card.xp||0)>(h.xp||0)) h.xp=card.xp; if(!h.player && card.player) h.player=card.player;
    // prepared conditions: new ones from the powers come in (unless removed by hand before); ones the powers no longer give go
    const byKey=new Map(); for(const x of card.conditions||[]){ const k=condKey(x), had=byKey.get(k); if(had) had.src+=', '+x.src; else byKey.set(k,{...x}); }
    const kept=new Set();
    h.conds=h.conds.filter(x=>{ if(x.manual) return true; const k=condKey(x); if(!byKey.has(k) || kept.has(k)) return false; kept.add(k); x.src=byKey.get(k).src; return true; });
    for(const [k,x] of byKey) if(!h.condsOff.includes(k) && !h.conds.some(y=>condKey(y)===k)) h.conds.push({id:Play.id(), ...x});
    return h;
  },
  // a hero made by hand: the DM types the numbers in (the side panel opens with them)
  newHero(){
    const c=this.camp(), h={id:Play.id(), manual:true, player:'', xp:0, conds:[], condsOff:[], joined:Date.now(),
      card:{kind:'card', v:1, name:'New hero', player:'', cls:'', race:'', role:'', level:1, xp:0, hp:0, defs:{AC:10,Fort:10,Ref:10,Will:10}, init:0, insight:10, perception:10, conditions:[], made:Date.now()}};
    c.party.push(h); this.sel=h.id; this.changed();
  },
  importCards(files){
    let n=0, bad=[];
    Promise.all([...files].map(f=>f.text().then(t=>{ try{ const card=JSON.parse(t); if(this.addCard(card)) n++; else bad.push(f.name); }catch(e){ bad.push(f.name); } })))
      .then(()=>{ this.changed(); if(bad.length) tell('These files are not campaign cards: '+bad.join(', ')+'.\nA player makes one with the "Campaign card" button on the character sheet.'); });
  },
  async addFromCharacters(){
    const chars=Builder.chars && Object.keys(Builder.chars).length ? Builder.chars : await loadChars().catch(()=>({}));
    const c=this.camp(), have=new Set(c.party.map(h=>h.charId));
    const list=Object.values(chars).filter(x=>x && x.name).sort((a,b)=>(a.folder||'').localeCompare(b.folder||'')||a.name.localeCompare(b.name));
    const d=el('dialog',{class:'dmdlg'}), picked=new Set();
    const rows=list.map(ch=>{ const inParty=have.has(ch.id);
      const cb=el('input',{type:'checkbox',disabled:inParty,onchange:()=>{ cb.checked?picked.add(ch.id):picked.delete(ch.id); addBtn.disabled=!picked.size; }});
      return el('label',{class:'dmpickrow'+(inParty?' muted':'')}, cb, el('b',{text:ch.name}),
        el('span',{class:'muted small',text:' Level '+(ch.level||1)+(ch.folder?' · '+ch.folder:'')+(inParty?' · in the party (Update it from its card)':'')})); });
    const addBtn=el('button',{type:'button',class:'btn primary',text:'Add to the party',disabled:true,onclick:()=>{
      for(const id of picked) this.addCard(this.makeCard(chars[id])); d.close(); this.changed(); }});
    d.append(el('h3',{text:'Add from my characters'}), el('div',{class:'dmpicklist'}, ...(rows.length?rows:[el('p',{class:'muted',text:'No characters yet.'})])),
      el('div',{class:'brow',style:'justify-content:flex-end;margin-top:12px'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}), addBtn));
    d.addEventListener('close',()=>d.remove()); document.body.append(d); d.showModal();
  },
  // the hero's character on this computer, made into a card again
  updateFromCharacter(h){
    const ch=Builder.chars?.[h.charId]; if(!ch) return;
    this.addCard(this.makeCard(ch)); this.changed();
  },
  // split: among the heroes, and allies who take a full share each (Dungeon Master's Guide 2, companion characters)
  awardXP(amount, split, allies=0){
    const c=this.camp(), n=c.party.length; amount=Math.max(0,Math.floor(+amount||0)); if(!amount || !n) return;
    const each=split ? Math.floor(amount/(n+allies)) : amount;
    for(const h of c.party) h.xp=(h.xp||0)+each;
    c.xpLog.push({id:Play.id(), at:Date.now(), amount, each, heroes:c.party.map(h=>h.id)});
    this.changed();
  },

  /* ---------- the screen ---------- */
  // back on the tab: the campaign stays open as it was left, until the program is closed
  async show(){ await this.load(); if(this.cur && !this.camps[this.cur]) this.cur=null; this.render(); },
  render(){
    const root=$('#dm'); if(!root || !this.camps) return;
    const c=this.camp();
    if(!c){ root.replaceChildren(this.listPage()); return; }
    const bar=el('div',{class:'dmbar'},
      el('button',{type:'button',class:'btn small',text:'← Campaigns',onclick:()=>{ this.cur=null; this.sel=null; this.render(); }}),
      el('h2',{class:'dmtitle',text:c.name}), el('span',{class:'grow'}),
      (()=>{ const b=el('input',{type:'checkbox'}); b.checked=!!S.newMath; b.onchange=()=>setNewMath(b.checked);
        return el('label',{class:'small dmmath',title:'The same switch as in the compendium. What you add to an encounter is copied into the campaign with the math chosen here; switching later does not change it.'}, b, ' Newer math'); })());
    // the parts of a campaign; the ones still to come are shown greyed
    const nav=el('nav',{class:'dmnav'}, ...CAMP_SECTIONS.map(([k,l])=>el('button',{type:'button',class:(this.section===k?'on':'')+(CAMP_READY.has(k)?'':' later'),
      disabled:!CAMP_READY.has(k), title:CAMP_READY.has(k)?'':'Coming later', onclick:()=>{ this.section=k; this.render(); }}, el('span',{text:l}), k==='party' ? el('small',{text:String(c.party.length)}) : k==='adventure' ? el('small',{text:String(this.advCards(c).length||'')}) : k==='encounters' ? el('small',{text:String((c.encounters||[]).length)}) : null)));
    const page=this.section==='party' ? this.partyPage(c) : this.section==='adventure' ? this.adventurePage(c) : this.section==='encounters' ? this.encountersPage(c) : el('div');
    const h=this.sel && this.hero(this.sel);
    const showHero=h && this.section==='party';
    // keep the places: the pick list's scroll, the page's scroll, the search box being typed in
    const where=[this.cur,this.section,this.enc,this.scDraft?.ch.id,this.startScreen,this.advAt].join('|'), same=where===this._where; this._where=where;
    const keep={main:same?root.querySelector('.dmencmain')?.scrollTop:0, win:same?document.scrollingElement?.scrollTop:0, cp:root.querySelector('.dmcpanel')?.scrollTop, cpFor:this._cpFor, list:root.querySelector('.dmblist')?.scrollTop, page:root.querySelector('.dmpage')?.scrollTop, search:document.activeElement?.matches?.('.dmbrowse input[type=search]')};
    const logScroll=root.querySelector('.loglist')?.scrollTop;
    root.replaceChildren(bar, el('div',{class:'dmbody'+(showHero?' withpanel':'')}, nav, el('section',{class:'dmpage'+(this.section==='encounters'&&this.enc?' wide':'')}, page), showHero ? this.heroPanel(h) : null));
    // the fight's log: the same button and panel as on the character sheet (bottom left)
    if(this._logFor && this.section==='encounters' && this.enc===this._logFor.id){ this.placeFightLog(root, this._logFor, logScroll); this.placeFightDice(root, this._logFor); }
    this._logFor=null;
    const bl=root.querySelector('.dmblist'); if(bl && keep.list) bl.scrollTop=keep.list;
    const pg=root.querySelector('.dmpage'); if(pg && keep.page) pg.scrollTop=keep.page;
    if(keep.win && document.scrollingElement) document.scrollingElement.scrollTop=keep.win;
    const mn=root.querySelector('.dmencmain'); if(mn && keep.main) mn.scrollTop=keep.main;
    // the stat block stays where it was (rolling from a power further down), unless another combatant was picked
    const cp=root.querySelector('.dmcpanel'); if(cp && keep.cp && keep.cpFor===this.selC) cp.scrollTop=keep.cp; this._cpFor=this.selC;
    if(keep.search){ const q=root.querySelector('.dmbrowse input[type=search]'); if(q){ q.focus(); q.setSelectionRange(q.value.length,q.value.length); } }
  },

  // the campaigns, as cards: open one, rename or delete it; a new one, or one imported from a file
  listPage(){
    const fileIn=el('input',{type:'file',accept:'.json',multiple:true,hidden:true,onchange:()=>{ this.importCampaigns(fileIn.files); fileIn.value=''; }});
    const list=Object.values(this.camps).sort((a,b)=>(b.updated||0)-(a.updated||0));
    const card=c=>{
      if(this.renaming===c.id){
        const name=el('input',{type:'text',class:'dmcampname',value:c.name,'aria-label':'Campaign name'});
        const done=()=>{ if(this.renaming!==c.id) return; this.renaming=null; c.name=name.value.trim()||c.name; this.changed(); };
        name.onkeydown=e=>{ if(e.key==='Enter') done(); if(e.key==='Escape'){ this.renaming=null; this.render(); } }; name.onblur=done;
        setTimeout(()=>{ name.focus(); name.select(); },0);
        return el('div',{class:'dmcamp'}, name);
      }
      const del=el('button',{type:'button',class:'btn small',text:'Delete',title:'Moves the campaign file to Campaigns\\Deleted',onclick:ev=>{ ev.stopPropagation();
        if(!del.dataset.sure){ del.dataset.sure='1'; del.textContent='Click again to delete'; del.classList.add('danger'); setTimeout(()=>{ if(del.isConnected){ delete del.dataset.sure; del.textContent='Delete'; del.classList.remove('danger'); } },4000); return; }
        delete this.camps[c.id]; this.changed(); }});
      return el('div',{class:'dmcamp',role:'button',tabindex:0,title:'Open '+c.name,onclick:()=>this.pick(c.id),onkeydown:e=>{ if(e.key==='Enter') this.pick(c.id); }},
        el('b',{class:'dmcampn',text:c.name}),
        el('div',{class:'brow'}, el('button',{type:'button',class:'btn small',text:'Rename',onclick:ev=>{ ev.stopPropagation(); this.renaming=c.id; this.render(); }}), del));
    };
    return el('div',{class:'dmlist'},
      el('div',{class:'dmhead'}, el('h2',{text:'Campaigns'}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn primary',text:'New campaign',onclick:()=>this.newCampaign()}),
        el('button',{type:'button',class:'btn',text:'Import campaign…',title:'A campaign file from another computer or a backup',onclick:()=>fileIn.click()}), fileIn,
        OC.showCamps ? el('button',{type:'button',class:'btn',text:'Open folder',title:'Show the Campaigns folder',onclick:()=>OC.showCamps()}) : null),
      list.length ? el('div',{class:'dmcamps'}, ...list.map(card))
        : el('p',{class:'muted',text:'No campaigns yet. Plan and track a campaign here: the party, story, encounters, skill challenges and notes. Each campaign is kept as a file in the Campaigns folder next to the program.'}));
  },
  partyPage(c){
    const fileIn=el('input',{type:'file',accept:'.json',multiple:true,hidden:true,onchange:()=>{ this.importCards(fileIn.files); fileIn.value=''; }});
    const amt=el('input',{type:'number',min:0,class:'dmxpin',placeholder:'XP','aria-label':'Experience points'});
    const how=el('select',{'aria-label':'How to award'}, el('option',{value:'each',text:'to each hero'}), el('option',{value:'split',text:'split among the party'}));
    const lv=c.party.length ? Math.round(c.party.reduce((a,h)=>a+(h.card?.level||1),0)/c.party.length) : 0;
    const tools=el('div',{class:'dmtools'},
      el('button',{type:'button',class:'btn',text:'+ Add from my characters',onclick:()=>this.addFromCharacters()}),
      el('button',{type:'button',class:'btn',text:'Import campaign card…',title:'A card file a player made with the "Campaign card" button on their character sheet',onclick:()=>fileIn.click()}), fileIn,
      el('button',{type:'button',class:'btn',text:'+ New hero',title:'Make a hero card by hand, typing in the numbers',onclick:()=>this.newHero()}),
      el('span',{class:'grow'}),
      c.party.length ? el('span',{class:'dmxp'}, el('span',{class:'muted small',text:'Award'}), amt, how,
        el('button',{type:'button',class:'btn small',text:'Award XP',onclick:()=>this.awardXP(amt.value,how.value==='split')})) : null);
    const head=el('div',{class:'dmhead'}, el('h2',{text:'Party'}),
      c.party.length ? el('span',{class:'muted',text:`${c.party.length} hero${c.party.length===1?'':'es'} · party level ${lv}`}) : null);
    if(!c.party.length) return el('div',{}, head, tools, el('p',{class:'muted',text:'No heroes yet. Add characters from this computer, or import the campaign cards your players send you.'}));
    return el('div',{}, head, tools, el('div',{class:'dmgrid'}, ...c.party.map(h=>this.heroCard(h))));
  },
  heroCard(h){
    const k=h.card||{}, lvlNow=levelForXp(h.xp||0);
    const pic=k.portrait ? el('img',{class:'dmpic',src:Portraits.path(k.portrait),alt:'',onerror:e=>e.target.replaceWith(el('div',{class:'dmpic none',text:(k.name||'?')[0]}))}) : el('div',{class:'dmpic none',text:(k.name||'?')[0]});
    const n=(l,v)=>el('div',{class:'dmstat'}, el('span',{text:l}), el('b',{text:v}));
    return el('button',{type:'button',class:'dmhero'+(this.sel===h.id?' on':''),onclick:()=>{ this.sel=this.sel===h.id?null:h.id; this.render(); }},
      el('div',{class:'dmherotop'}, pic, el('div',{class:'dmheroname'}, el('b',{text:k.name}),
        el('span',{class:'muted small',text:[h.player, `Level ${k.level} ${k.race||''} ${k.cls||''}`.replace(/\s+/g,' ').trim()].filter(Boolean).join(' · ')}),
        el('span',{class:'muted small',text:k.role||''}))),
      el('div',{class:'dmstats'}, n('HP',k.hp), n('Init',fmt(k.init||0)), n('Insight',k.insight), n('Percep.',k.perception),
        n('AC',k.defs?.AC), n('Fort',k.defs?.Fort), n('Ref',k.defs?.Ref), n('Will',k.defs?.Will)),
      el('div',{class:'dmherofoot'}, el('span',{class:'small',text:(h.xp||0).toLocaleString()+' XP'}), lvlNow>(k.level||1) ? el('span',{class:'dmlevelup',text:'ready for level '+lvlNow}) : null,
        el('span',{class:'grow'}), el('span',{class:'muted small',text:h.conds.length+' condition'+(h.conds.length===1?'':'s')})));
  },
  // the classes or races the builder knows (the books and homebrew packs that are on), by name
  namesOf(type){
    const ok=e=>e.type===type && (type!=='Class' || String(sp(e,'Role')||'').trim() && !/^(Controller|Defender|Leader|Striker)$/.test(e.name));      // a real class has a role (not "Striker", "Any Class"...)
    return [...new Set(Object.values(RULES.db?.els||{}).filter(ok).map(e=>e.name))].sort((a,b)=>a.localeCompare(b));
  },
  // a class's role ("Striker"); a hybrid's two classes' roles
  roleOf(cls){
    const one=n=>{ const e=Object.values(RULES.db?.els||{}).find(x=>x.type==='Class' && x.name.toLowerCase()===String(n).trim().toLowerCase()); return e ? String(sp(e,'Role')||'').split('.')[0].trim() : ''; };
    const r=one(cls); if(r) return r;
    const parts=String(cls||'').replace(/^Hybrid\s+/i,'').split(/\s*[\/|]\s*|\s*-\s*/).filter(Boolean);
    return parts.length>1 ? [...new Set(parts.map(one).filter(Boolean))].join(' / ') : '';
  },
  manualFields(h){
    const k=h.card, box=el('div',{class:'dmmanual'});
    // a list to pick from (typing narrows it: "pal" leaves Paladin); list: the datalist's id
    const f=(label,get,set,type='number',list)=>{ const i=el('input',{type,value:get()??'','aria-label':label,list:list||null,autocomplete:'off',onchange:()=>{ set(type==='number'?(+i.value||0):i.value.trim()); this.changed(); }});
      return el('label',{class:'dmmf'}, el('span',{text:label}), i); };
    const opts=(id,type)=>el('datalist',{id}, ...this.namesOf(type).map(n=>el('option',{value:n})));
    box.append(opts('dmClassList','Class'), opts('dmRaceList','Race'),
      f('Name',()=>k.name,v=>k.name=v||'New hero','text'),
      f('Class',()=>k.cls,v=>{ k.cls=v; k.role=this.roleOf(v); },'text','dmClassList'), f('Race',()=>k.race,v=>k.race=v,'text','dmRaceList'),
      el('div',{class:'dmmf'}, el('span',{text:'Role'}), el('b',{class:'dmrole',text:k.role||'(from the class)'})),
      f('Level',()=>k.level,v=>k.level=Math.max(1,Math.min(30,v))), f('Max HP',()=>k.hp,v=>k.hp=v), f('Initiative',()=>k.init,v=>k.init=v),
      f('Passive Insight',()=>k.insight,v=>k.insight=v), f('Passive Perception',()=>k.perception,v=>k.perception=v),
      f('AC',()=>k.defs.AC,v=>k.defs.AC=v), f('Fortitude',()=>k.defs.Fort,v=>k.defs.Fort=v), f('Reflex',()=>k.defs.Ref,v=>k.defs.Ref=v), f('Will',()=>k.defs.Will,v=>k.defs.Will=v));
    return el('div',{}, el('p',{class:'muted small',text:'Made by hand: type in the numbers.'}), box);
  },
  heroPanel(h){
    const k=h.card||{}, local=Builder.chars?.[h.charId];
    const fileIn=el('input',{type:'file',accept:'.json',hidden:true,onchange:()=>{ this.importCards(fileIn.files); fileIn.value=''; }});
    const player=el('input',{type:'text',value:h.player||'',placeholder:'Player name',onchange:()=>{ h.player=player.value.trim(); this.changed(); }});
    const xp=el('input',{type:'number',min:0,value:h.xp||0,class:'dmxpin',onchange:()=>{ h.xp=Math.max(0,+xp.value||0); this.changed(); }});
    const rm=el('button',{type:'button',class:'btn small',text:'Remove from the party',onclick:()=>{
      if(!rm.dataset.sure){ rm.dataset.sure='1'; rm.textContent='Click again to remove'; rm.classList.add('danger'); setTimeout(()=>{ if(rm.isConnected){ delete rm.dataset.sure; rm.textContent='Remove from the party'; rm.classList.remove('danger'); } },4000); return; }
      const c=this.camp(); c.party=c.party.filter(x=>x!==h); this.sel=null; this.changed(); }});
    // the prepared conditions
    const condRow=x=>{
      const name=el('input',{type:'text',value:x.name,class:'dmcname','aria-label':'Condition',list:'dmCondList',onchange:()=>{ x.name=name.value.trim()||x.name; x.manual=true; this.changed(); }});
      const dur=el('select',{'aria-label':'Lasts',onchange:()=>{ x.dur=dur.value; x.manual=true; this.changed(); }},
        ...[...new Set(['',...DURATIONS.map(d=>d.toLowerCase()),'until the end of your next turn','until the start of your next turn','until the end of its next turn','until the start of its next turn','until the end of the encounter','until the grab ends',x.dur||''])].map(d=>el('option',{value:d,text:d||'(no time given)',selected:d===(x.dur||'')})));
      const src=el('input',{type:'text',value:x.src||'',placeholder:'From (power)',class:'dmcsrc','aria-label':'From',onchange:()=>{ x.src=src.value.trim(); x.manual=true; this.changed(); }});
      const note=el('input',{type:'text',value:x.note||'',placeholder:'Note',class:'dmcnote','aria-label':'Note',onchange:()=>{ x.note=note.value.trim(); this.changed(); }});
      return el('div',{class:'dmcond'}, name, dur, src, note,
        el('button',{type:'button',class:'logdel',text:'×',title:'Remove','aria-label':'Remove',onclick:()=>{
          h.conds=h.conds.filter(y=>y!==x); if(!x.manual) h.condsOff.push(condKey(x)); this.changed(); }}));
    };
    const dl=el('datalist',{id:'dmCondList'}, ...[...CONDITIONS,'Grants combat advantage','Ongoing 5 damage'].map(n=>el('option',{value:n})));
    const off=h.condsOff.length ? el('button',{type:'button',class:'linkbtn small',text:`Bring back ${h.condsOff.length} removed`,title:'Conditions from the powers you removed',onclick:()=>{ h.condsOff=[]; if(k.charId) this.addCard(k); this.changed(); }}) : null;
    return el('aside',{class:'dmpanel'},
      el('div',{class:'dmpanelhead'}, el('h3',{text:k.name}), el('span',{class:'grow'}), el('button',{type:'button',class:'logdel',text:'×','aria-label':'Close',onclick:()=>{ this.sel=null; this.render(); }})),
      h.manual ? this.manualFields(h) : el('p',{class:'muted small',text:`Level ${k.level} ${k.race} ${k.cls}${k.role?' · '+k.role:''}. Card made ${new Date(k.made||Date.now()).toLocaleDateString()}.`}),
      el('label',{class:'dmfield'}, el('span',{text:'Player'}), player),
      el('label',{class:'dmfield'}, el('span',{text:'Experience'}), xp),
      el('div',{class:'brow wrap'},
        h.manual ? null : local ? el('button',{type:'button',class:'btn small',text:'Update from character',title:'Read '+local.name+' from your Characters again',onclick:()=>this.updateFromCharacter(h)}) : null,
        h.manual ? null : el('button',{type:'button',class:'btn small',text:'Import newer card…',onclick:()=>fileIn.click()}), fileIn),
      el('h4',{text:'Resistances'}),
      (()=>{ const t=(label,key,ph)=>{ const i=el('input',{type:'text',value:h[key]||'',placeholder:ph,'aria-label':label,onchange:()=>{ h[key]=i.value.trim(); this.changed(); }}); return el('label',{class:'dmfield'}, el('span',{text:label}), i); };
        const fromSheet=Object.entries(k.resist||{}).map(([d,v])=>`${v} ${d}`).join(', ');
        return el('div',{}, h.manual ? null : el('p',{class:'muted small',text:'From the character sheet: '+(fromSheet||'none')+'. Add others here (an item, a power in play); the higher one counts.'}),
          t('Resist','resistText','5 fire, 10 necrotic'), t('Vulnerable','vulnText','5 radiant'), t('Immune','immuneText','poison, disease')); })(),
      el('h4',{text:'Prepared conditions'}),
      el('p',{class:'muted small',text:'What this hero\'s powers can put on a monster. Read from the powers; change, add or remove them. In combat they are offered when you right-click a monster.'}),
      dl, el('div',{class:'dmconds'}, ...h.conds.map(condRow)),
      el('div',{class:'brow wrap'}, el('button',{type:'button',class:'btn small',text:'+ Add a condition',onclick:()=>{ h.conds.push({id:Play.id(), name:'Marked', dur:'until the end of your next turn', src:'', note:'', manual:true}); this.changed(); }}), off),
      el('div',{class:'dmpanelfoot'}, rm));
  },
};

/* =====================================================================
   Encounters: the threats (monsters, traps and hazards from the compendium), their XP against the party's budget,
   and notes. The tables (XP of a threat by level and kind, skill DCs by level) are read from the compendium's own
   glossary entries ("Experience Points Reward", "Skill Check Difficulty Class"): no game numbers in the program.
     encounter = {id, name, notes, extraXP, party:{size, level} (empty: the campaign's party), threats:[threat]}
     threat    = {id, cat:'monster'|'trap', ref (the compendium entry), name, level, role, group, xp, count, adj (levels up or down)}
   Changing a threat's level changes its XP by the table; its stat block is adjusted in a later step.
   ===================================================================== */
const ENC_GROUPS=['Standard','Minion','Elite','Solo'];
Object.assign(Camp,{
  enc:null,          // the encounter open in the editor (its id)
  browse:{tab:'monster', q:'', near:true},

  // the tables from the glossary: {xp:{level:{Standard,Minion,Elite,Solo}}, dc:{level:[easy,moderate,hard]}}
  tables(){
    if(this._tables) return this._tables;
    const g=lib.glossary, find=name=>{ const r=g?.rows.find(r=>r[1]===name); return r && g.data[r[0]]; };
    const rows=html=>{ if(!html) return []; const d=new DOMParser().parseFromString(html,'text/html');
      return [...d.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('td')].map(td=>{ const t=td.textContent.trim(); return /^[\d,]+$/.test(t) ? t.replace(/,/g,'') : t; })).filter(r=>r.length>1 && /^\d+$/.test(r[0])); };
    const xp={}, dc={};
    for(const r of rows(find('Experience Points Reward'))) xp[+r[0]]={Standard:+r[1], Minion:+r[2], Elite:+r[3], Solo:+r[4]};
    for(const r of rows(find('Skill Check Difficulty Class'))) dc[+r[0]]=[+r[1],+r[2],+r[3]];
    const cx={}, cxp={};
    for(const r of rows(find('Skill Challenge Complexity'))) cx[+r[0]]={successes:+r[1], advantages:/^\d+$/.test(r[2])?+r[2]:0, dcs:r[3]||''};
    for(const r of rows(find('Skill Challenge XP Rewards'))) cxp[+r[0]]=r.slice(1).map(Number);
    return this._tables = Object.keys(xp).length ? {xp, dc, cx, cxp} : null;
  },
  xpFor(level, group){ const t=this.tables(); const row=t?.xp[Math.max(1,Math.min(40,level))]; return row ? (row[group]||row.Standard) : 0; },
  groupOf(g){ g=String(g||''); return /minion/i.test(g) ? 'Minion' : /solo/i.test(g) ? 'Solo' : /elite/i.test(g) ? 'Elite' : 'Standard'; },
  // a threat's XP: a skill challenge's from its level and complexity; terrain none
  threatXP(t,e){
    if(t.cat==='challenge'){ const ch=this.scFind(this.camp(),t.ref); return ch ? this.scXPOf(ch,this.scLevelOf(ch,e)) : 0; }
    if(t.terrain || t.noXP) return 0;                 // terrain, and a trap whose XP is in its skill challenge's
    return t.adj ? this.xpFor(t.level+t.adj, t.group) : (t.xp || this.xpFor(t.level, t.group)); },
  // the party the encounter is built for: its own numbers, or the campaign's party
  encParty(e){
    const c=this.camp(), n=c.party.length, lv=n ? Math.round(c.party.reduce((a,h)=>a+(h.card?.level||1),0)/n) : 1;
    return {size:e.party?.size || n || 5, level:e.party?.level || lv, own:!!(e.party?.size || e.party?.level)};
  },
  // total XP, the encounter's level and how hard it is for the party
  encStats(e){
    // allies are treated as party members (Dungeon Master's Guide 2, companion characters): each adds a standard monster of its level to the budget
    const allies=e.threats.filter(t=>t.side==='ally' && t.cat==='monster'), allyN=allies.reduce((a,t)=>a+(t.count||1),0);
    const allyXP=allies.reduce((a,t)=>a+this.xpFor(t.level+(t.adj||0),'Standard')*(t.count||1),0);
    const {size,level}=this.encParty(e), std=L=>size*this.xpFor(L,'Standard')+allyXP;
    const xp=e.threats.filter(t=>t.side!=='ally').reduce((a,t)=>a+this.threatXP(t,e)*(t.count||1),0);      // allies earn the party nothing
    let L=0; for(let l=1;l<=40;l++){ if(std(l)<=xp) L=l; else break; }
    const d=L-level, diff=!xp ? '' : d< -2 ? 'Trivial' : d<0 ? 'Easy' : d<=1 ? 'Standard' : d<=4 ? 'Hard' : 'Too hard';
    const range=(a,b)=>a<1&&b<1 ? null : [std(Math.max(1,a)), std(Math.max(1,b))];
    return {xp, total:xp+(+e.extraXP||0), level:L, diff, size, allyN, partyLevel:level,
      ranges:{Easy:level>1?range(level-2,level-1):null, Standard:range(level,level+1), Hard:range(level+2,level+4)}};
  },

  /* ---------- the list ---------- */
  encountersPage(c){
    c.encounters ||= []; this.scMigrate(c);
    if(this.scDraft){ if(this.scDraft.camp===c.id) return this.scEditor(c,this.scDraft.ch); this.scDraft=null; }
    if(!this.tables()) return el('div',{}, el('h2',{text:'Encounters'}), el('p',{class:'muted',text:'The compendium library has no "Experience Points Reward" table, which encounters need for their XP. Check that the Compendium library files are in the Libraries folder.'}));
    const e=this.enc && c.encounters.find(x=>x.id===this.enc);
    if(e) return this.encEditor(c,e);
    const card=e=>{
      const st=this.encStats(e), del=el('button',{type:'button',class:'btn small',text:'Delete',onclick:ev=>{ ev.stopPropagation();
        if(!del.dataset.sure){ del.dataset.sure='1'; del.textContent='Click again to delete'; del.classList.add('danger'); setTimeout(()=>{ if(del.isConnected){ delete del.dataset.sure; del.textContent='Delete'; del.classList.remove('danger'); } },4000); return; }
        c.encounters=c.encounters.filter(x=>x!==e); this.changed(); }});
      const copy=el('button',{type:'button',class:'btn small',text:'Copy',onclick:ev=>{ ev.stopPropagation();
        const x=JSON.parse(JSON.stringify(e)); x.id=Play.id(); x.name=e.name+' (copy)'; for(const t of x.threats) t.id=Play.id(); c.encounters.splice(c.encounters.indexOf(e)+1,0,x); this.changed(); }});
      const who=e.threats.map(t=>(t.count>1?t.count+'× ':'')+(t.cat==='challenge'?(this.scFind(c,t.ref)?.name||t.name)+' (skill challenge)':t.name)).join(', ');
      return el('div',{class:'dmcamp dmenc',role:'button',tabindex:0,onclick:()=>{ this.enc=e.id; this.render(); },onkeydown:ev=>{ if(ev.key==='Enter'){ this.enc=e.id; this.render(); } }},
        el('div',{}, el('b',{class:'dmcampn',text:e.name}),
          el('div',{class:'small'}, st.xp ? `Level ${st.level} · ${st.xp.toLocaleString()} XP` : 'No threats yet', st.diff ? el('span',{class:'dmdiff d'+st.diff.replace(/\s/g,''),text:st.diff}) : null),
          who ? el('div',{class:'muted small dmencwho',text:who}) : null,
          ...this.advWhere(c,e.id).map(w=>el('div',{class:'small dmencwhere',text:'On the board: '+w}))),
        e.run ? el('div',{class:'dmrunning',text:'In progress: round '+e.run.round}) : null,
        el('div',{class:'brow'}, copy, del));
    };
    return el('div',{},
      el('div',{class:'dmhead'}, el('h2',{text:'Encounters'}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn primary',text:'+ New encounter',onclick:()=>{ const x={id:Play.id(), kind:'combat', name:'New encounter', notes:'', extraXP:0, threats:[], created:Date.now()};
          c.encounters.push(x); this.enc=x.id; this.changed(); }})),
      c.encounters.length ? el('div',{class:'dmcamps'}, ...c.encounters.map(card)) : el('p',{class:'muted',text:'No encounters yet. An encounter is built from the compendium\'s monsters, traps, hazards and terrain, and from skill challenges. Its XP is weighed against your party.'}));
  },

  /* ---------- one encounter ---------- */
  encEditor(c,e){
    if(e.run) return this.tracker(c,e);                       // a fight going on (it keeps itself; leaving and coming back continues it)
    if(this.startScreen===e.id) return this.startPage(c,e);
    const st=this.encStats(e), P=this.encParty(e);
    const name=el('input',{type:'text',class:'dmencname',value:e.name,'aria-label':'Encounter name',onchange:()=>{ e.name=name.value.trim()||e.name; this.changed(); }});
    const num=(v,set,label,min=1,max=40)=>{ const i=el('input',{type:'number',min,max,value:v,class:'dmnum','aria-label':label,onchange:()=>{ set(Math.max(min,Math.min(max,+i.value||min))); this.changed(); }}); return i; };
    // the party it's built for
    const party=el('div',{class:'dmencparty'}, el('span',{class:'muted small',text:'For'}),
      num(P.size,v=>{ (e.party ||= {}).size=v; },'Number of heroes',1,12), el('span',{class:'muted small',text:'heroes of level'}), num(P.level,v=>{ (e.party ||= {}).level=v; },'Party level',1,30),
      P.own ? el('button',{type:'button',class:'linkbtn small',text:'use the party',title:'Go back to the campaign party\'s size and level',onclick:()=>{ delete e.party; this.changed(); }}) : el('span',{class:'muted small',text:'(the party)'}),
      st.allyN ? el('span',{class:'muted small',text:` + ${st.allyN} all${st.allyN>1?'ies':'y'} (each counts as a party member)`}) : null);
    // the difficulty: the three bands and where the encounter is
    const band=(k,r)=>r ? el('div',{class:'dmband'+(st.diff===k?' on':'')}, el('b',{text:k}), el('span',{text:r[0].toLocaleString()+'–'+r[1].toLocaleString()+' XP'})) : null;
    const meter=el('div',{class:'dmmeter'},
      el('div',{class:'dmmeterhead'}, el('span',{}, el('b',{text:st.xp.toLocaleString()+' XP'}), st.level ? '  ·  Level '+st.level+' encounter' : ''),
        st.diff ? el('span',{class:'dmdiff d'+st.diff.replace(/\s/g,''),text:st.diff}) : el('span',{class:'muted small',text:'Add threats from the list on the right'})),
      el('div',{class:'dmbands'}, band('Easy',st.ranges.Easy), band('Standard',st.ranges.Standard), band('Hard',st.ranges.Hard)));
    // the threats
    const row=t=>{
      if(t.cat==='challenge'){ const ch=this.scFind(c,t.ref), L=ch?this.scLevelOf(ch,e):0, xp=this.threatXP(t,e);
        return el('tr',{oncontextmenu:ev=>this.threatMenu(ev,e,t),title:'Right-click for more'},
          el('td',{}, el('button',{type:'button',class:'linkbtn',text:ch?.name||t.name+' (missing)',title:'Show stat block',onclick:()=>ch && this.scWindow(c,ch,e)})),
          el('td',{class:'small',text:ch?`Level ${L}, ${this.scGoal(ch)}`:''}),
          el('td',{class:'dmcountcell muted',text:'1'}), el('td',{class:'num',text:xp.toLocaleString()}), el('td',{}), el('td',{}), el('td',{}),
          el('td',{}, el('button',{type:'button',class:'logdel',text:'×',title:'Remove','aria-label':'Remove '+(ch?.name||t.name),onclick:()=>{ e.threats=e.threats.filter(x=>x!==t && x.fromSc!==t.ref); this.changed(); }}))); }
      const lv=t.level+(t.adj||0), xp=this.threatXP(t,e);
      const cnt=el('b',{class:'dmcount',text:t.count});
      const set=fn=>()=>{ fn(); this.changed(); };
      return el('tr',{oncontextmenu:ev=>this.threatMenu(ev,e,t),title:'Right-click for more'},
        el('td',{}, el('button',{type:'button',class:'linkbtn',text:t.name,title:'Show its stat block',onclick:()=>this.statBlock(t)}),
          t.adj ? el('span',{class:'muted small',text:` (level ${t.adj>0?'+':''}${t.adj})`}) : null),
        el('td',{class:'small',text:t.terrain ? (t.role||'Terrain') : 'Level '+lv+' '+[t.group!=='Standard'?t.group:'', t.role].filter(Boolean).join(' ')}),
        el('td',{class:'dmcountcell'}, el('button',{type:'button',class:'tiny',text:'−','aria-label':'One fewer',onclick:set(()=>{ t.count--; if(t.count<1) e.threats=e.threats.filter(x=>x!==t); })}), cnt,
          el('button',{type:'button',class:'tiny',text:'+','aria-label':'One more',onclick:set(()=>{ t.count++; })})),
        el('td',{class:'num',text:t.side==='ally'||t.terrain?'—':(xp*t.count).toLocaleString()}),
        // who it fights for, which group shares its initiative, which round it arrives (terrain: none of these)
        ...(t.terrain ? [el('td',{}), el('td',{}), el('td',{})] : [el('td',{}, (()=>{ const s=el('select',{class:'dmside','aria-label':'Side',onchange:()=>{ t.side=s.value; this.changed(); }},
          el('option',{value:'',text:'Enemy',selected:t.side!=='ally'}), el('option',{value:'ally',text:'Ally',selected:t.side==='ally'})); return s; })()),
        el('td',{}, (()=>{ const g=el('input',{type:'text',class:'dmgroupin',value:t.band||'',placeholder:'—',list:'dmBandList',title:'Threats in the same group share one initiative (the highest)','aria-label':'Group',
          onchange:()=>{ t.band=g.value.trim(); this.changed(); }}); return g; })()),
        el('td',{}, (()=>{ const w=el('input',{type:'number',min:1,max:99,class:'dmwave',value:t.wave||1,title:'The round it joins the fight','aria-label':'Arrives in round',
          onchange:()=>{ t.wave=Math.max(1,+w.value||1); this.changed(); }}); return w; })())]),
        el('td',{}, el('button',{type:'button',class:'logdel',text:'×',title:'Remove','aria-label':'Remove '+t.name,onclick:set(()=>{ e.threats=e.threats.filter(x=>x!==t); })})));
    };
    // the threats in sections, as at the table: creatures, traps and hazards, terrain, skill challenges
    const rows=this.threatSections(e).flatMap(([title,L])=>[el('tr',{class:'dmgrp'}, el('td',{colspan:8,text:title})), ...L.map(row)]);
    const bands=el('datalist',{id:'dmBandList'}, ...[...new Set(e.threats.map(t=>t.band).filter(Boolean))].map(b=>el('option',{value:b})));
    const table=el('table',{class:'dmthreats'}, el('tr',{}, el('th',{text:'Threat'}), el('th',{text:'Level and role'}), el('th',{text:'Count'}), el('th',{class:'num',text:'XP'}),
      el('th',{text:'Side'}), el('th',{text:'Group',title:'Shares initiative'}), el('th',{text:'Round',title:'The round it arrives (waves)'}), el('th',{})), ...rows);
    const extra=num(+e.extraXP||0,v=>{ e.extraXP=v; },'Additional XP',0,999999);
    const notes=el('textarea',{class:'dmnotes',rows:6,placeholder:'Setup, tactics, read-aloud text…',onchange:()=>{ e.notes=notes.value; this.changed(); }}); notes.value=e.notes||'';
    const left=el('div',{class:'dmencmain'},
      el('div',{class:'dmencbar'}, el('button',{type:'button',class:'btn small',text:'← Encounters',onclick:()=>{ this.enc=null; this.render(); }}), name, el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Information',title:'Quick reference for the party\'s level: skill DCs and monster damage',onclick:()=>this.infoWindow(P.level)}),
        e.threats.length ? el('button',{type:'button',class:'btn primary',text:'Start encounter',onclick:()=>{ this.startScreen=e.id; this.render(); }}) : null),
      bands,
      party, meter,
      e.threats.length ? table : el('p',{class:'muted',text:'No threats yet. Pick monsters, traps or hazards on the right.'}),
      el('div',{class:'dmencextra'}, el('label',{class:'small'}, 'Additional XP (a quest, a story award) ', extra), st.total!==st.xp ? el('span',{class:'small',text:'  Total reward: '+st.total.toLocaleString()+' XP, '+Math.floor(st.total/(st.size+st.allyN)).toLocaleString()+' each'}) : el('span',{class:'small',text:st.xp?'  Each hero earns '+Math.floor(st.xp/(st.size+st.allyN)).toLocaleString()+' XP':''})),
      el('h4',{text:'Notes'}), notes);
    return el('div',{class:'dmencgrid'}, left, this.browser(e,P));
  },

  /* ---------- picking threats from the compendium ----------
     The search box finds by name; the filters (closed by default) narrow by role, group, origin, type, keyword,
     size, level and book, like MasterPlan's. Origins, types and keywords are the glossary's monster terms. */
  monsterTerms(){
    if(this._mterms) return this._mterms;
    const g=lib.glossary, of=t=>new Set((g?.rows||[]).filter(r=>r[2]==='Monsters' && r[3]===t).map(r=>r[1].toLowerCase()));
    return this._mterms={origin:of('Origin'), type:of('Type'), role:of('Role')};
  },
  // "Magical, Natural, Beast, Reptile" -> {origin:'Natural', type:'Magical beast', keywords:['Reptile']}
  creatureKinds(text){
    const T=this.monsterTerms(); let toks=String(text||'').split(',').map(x=>x.trim()).filter(Boolean);
    const low=toks.map(x=>x.toLowerCase());
    if(low.includes('magical') && low.includes('beast')){ toks=toks.filter(x=>!/^(magical|beast)$/i.test(x)); toks.push('Magical beast'); }
    const out={origin:'', type:'', keywords:[]};
    for(const t of toks){ const l=t.toLowerCase(); if(T.origin.has(l) && !out.origin) out.origin=t; else if(T.type.has(l) && !out.type) out.type=t; else out.keywords.push(t); }
    return out;
  },
  browser(e,P){
    const B=this.browse, box=el('div',{class:'dmbrowse'}), F=(B.f ||= {});
    const tabs=el('div',{class:'dmtabs'}, ...[['monster','Monsters'],['trap','Traps & Hazards'],['terrain','Terrain'],['challenge','Skill Challenges']].map(([k,l])=>el('button',{type:'button',class:k===B.tab?'on':'',text:l,onclick:()=>{ B.tab=k; this.render(); }})));
    if(B.tab==='challenge'){ box.append(tabs, this.scBrowser(e,P)); return box; }
    const terr=B.tab==='terrain', c=lib[terr?'trap':B.tab]; if(!c){ box.append(tabs, el('p',{class:'muted',text:'Not in the loaded library.'})); return box; }
    const ci=k=>c.cols.indexOf(k), iN=ci('Name'), iL=ci('Level'), iR=ci('CombatRole'), iG=ci('GroupRole'), iT=ci('Type'), iX=ci('XP'), iS=ci('SourceBook'), iZ=ci('Size'), iC=ci('CreatureType');
    const mon=B.tab==='monster', f=(F[B.tab] ||= {near:true});
    // what each row is, worked out once
    const info=this._binfo?.[terr?'trap':B.tab] || ((this._binfo ||= {})[terr?'trap':B.tab]=Object.fromEntries(c.rows.map(r=>{
      const roles=iR>=0 ? String(r[iR]).split(',').map(x=>x.trim()).filter(x=>x && !/^no role$/i.test(x)) : [];
      const k=mon ? this.creatureKinds(r[iC]) : {origin:'',type:'',keywords:[]};
      return [r[0], {roles, group:this.groupOf(iG>=0?r[iG]:''), kind:iT>=0?r[iT]:'', size:iZ>=0?String(r[iZ]).split(',')[0].trim():'', book:iS>=0?String(r[iS]).split(',')[0].trim():'', ...k}];
    })));
    const vals=key=>[...new Set(Object.values(info).flatMap(x=>[].concat(x[key]).filter(Boolean)))].sort((a,b)=>a.localeCompare(b));
    const sel=(label,key,opts,name)=>{ const s=el('select',{'aria-label':label,onchange:()=>{ f[key]=s.value; fill(); sum(); }},
        el('option',{value:'',text:'Any'}), ...opts.map(o=>el('option',{value:o,text:name?name(o):o,selected:f[key]===o})));
      return el('label',{class:'dmf'}, el('span',{text:label}), s); };
    const bookName=b=>(typeof BOOK_NAMES!=='undefined' && BOOK_NAMES[b]) || b;
    const lvIn=(key,label)=>{ const i=el('input',{type:'number',min:0,max:40,value:f[key]??'',placeholder:label,'aria-label':label,class:'dmnum',onchange:()=>{ f[key]=i.value===''?undefined:+i.value; fill(); sum(); }}); return i; };
    const near=el('input',{type:'checkbox',checked:!!f.near,onchange:()=>{ f.near=near.checked; fill(); sum(); }});
    const filters=terr ? el('div',{hidden:true}) : el('div',{class:'dmfilters',hidden:!B.open},
      mon ? sel('Role','role',vals('roles')) : sel('Kind','kind',vals('kind').filter(x=>!/terrain/i.test(x))),
      sel(mon?'Group':'Group','group',['Standard','Minion','Elite','Solo']),
      mon ? sel('Origin','origin',vals('origin')) : null, mon ? sel('Type','type',vals('type')) : null,
      mon ? sel('Keyword','keyword',vals('keywords')) : null, mon ? sel('Size','size',vals('size')) : null,
      el('label',{class:'dmf'}, el('span',{text:'Level'}), el('span',{class:'dmflv'}, lvIn('lo','from'), '–', lvIn('hi','to'))),
      el('label',{class:'dmf dmfwide'}, near, ` Level-appropriate only (${Math.max(1,P.level-3)}–${P.level+4})`),
      sel('Book','book',vals('book'),bookName),
      el('button',{type:'button',class:'linkbtn small',text:'Clear filters',onclick:()=>{ F[B.tab]={near:false}; this.render(); }}));
    const summary=el('span',{class:'muted small'});
    const sum=()=>{ const on=[f.role,f.kind,f.group,f.origin,f.type,f.keyword,f.size,f.book&&bookName(f.book)].filter(Boolean);
      if(f.near) on.push(`levels ${Math.max(1,P.level-3)}–${P.level+4}`); else if(f.lo!=null||f.hi!=null) on.push(`levels ${f.lo??0}–${f.hi??40}`);
      summary.textContent=on.length ? on.join(' · ') : 'no filters'; };
    const toggle=el('button',{type:'button',class:'linkbtn small',text:B.open?'Hide filters':'Filters',onclick:()=>{ B.open=!B.open; filters.hidden=!B.open; toggle.textContent=B.open?'Hide filters':'Filters'; }});
    const q=el('input',{type:'search',placeholder:'Name',value:B.q,'aria-label':'Search by name'});
    const list=el('div',{class:'dmblist'}), count=el('div',{class:'muted small'});
    const fill=()=>{
      const words=searchWords(B.q), lo=f.near ? P.level-3 : (f.lo??-1), hi=f.near ? P.level+4 : (f.hi??99), out=[];
      let n=0;
      for(const r of c.rows){
        const x=info[r[0]];
        if(!mon && /terrain/i.test(x.kind)!==terr) continue;                            // terrain has its own tab (no level, no XP)
        const lv=+r[iL]||0; if(!terr && (lv<lo || lv>hi)) continue;
        if(f.role && !x.roles.includes(f.role)) continue;
        if(f.kind && x.kind!==f.kind) continue;
        if(f.group && x.group!==f.group) continue;
        if(f.origin && x.origin!==f.origin) continue;
        if(f.type && x.type!==f.type) continue;
        if(f.keyword && !x.keywords.includes(f.keyword)) continue;
        if(f.size && x.size!==f.size) continue;
        if(f.book && x.book!==f.book) continue;
        if(words.length && !wordsIn(words, c.hay?.[r[0]]||searchNorm(r[iN]))) continue;
        if(iS>=0 && !bookOk(r[iS])) continue;                                           // the compendium's book choices
        n++; if(out.length<500) out.push(r);
      }
      out.sort((a,b)=>String(a[iN]).localeCompare(String(b[iN])));
      count.textContent=n>out.length ? `${n} found; the first ${out.length} are shown. Narrow the search or filters.` : `${n} found`;
      // two entries with the same name and level (a book's version and a later reprint): the book tells them apart
      const nl=r=>r[iN]+'|'+r[iL], seen={}; for(const r of out) seen[nl(r)]=(seen[nl(r)]||0)+1;
      // the campaign's own copies of this kind, first (search words apply; the filters are for the library)
      const kind=terr?'trap':B.tab, all=Object.values(this.entries()).filter(cp=>cp.cat===kind && (kind!=='trap' || !!(cp.terrain ?? /terrain/i.test(info[cp.src]?.kind||''))===terr));
      const mine=all.filter(cp=>!words.length || wordsIn(words, searchNorm(cp.name))).sort((a,b)=>a.name.localeCompare(b.name));
      const mineRows=mine.map(cp=>{ const x=info[cp.src]||{}, role=mon ? (x.roles||[]).join(', ') : (x.kind||cp.role||''), lv=cp.level ?? (lib[kind]?.rows.find(r=>r[0]===cp.src)?.[iL]||'');
        const grp=cp.group||x.group||'Standard';
        return el('div',{class:'dmbrow',title:'Click for the stat block; right-click for more',onclick:()=>this.statBlock({cat:kind, ref:cp.id, name:cp.name}),oncontextmenu:ev=>this.entryMenu(ev,kind,cp)},
          el('span',{class:'dmbname',text:cp.name}),
          el('span',{class:'muted small',text:(terr ? 'Terrain' : `Level ${lv} ${grp!=='Standard'?grp+' ':''}${role}`.trim())+(cp.newMath?' · newer math':'')}),
          el('button',{type:'button',class:'btn small',text:'+',title:'Add this campaign copy to the encounter',onclick:ev=>{ ev.stopPropagation(); this.addCopy(e,cp); }})); });
      const head=all.length ? [el('div',{class:'dmbgrp',text:'This campaign'}), ...(mineRows.length ? mineRows : [el('p',{class:'muted small',text:'None match.'})]), el('div',{class:'dmbgrp',text:'Library'})] : [];
      list.replaceChildren(...head, ...out.map(r=>{
        const x=info[r[0]], role=mon ? x.roles.join(', ') : x.kind, bk=seen[nl(r)]>1 && iS>=0 ? bookName(String(r[iS]).split(',')[0].trim()) : '';
        const cat=terr?'trap':B.tab;
        const add=el('button',{type:'button',class:'btn small',text:'+',title:'Add to the encounter',onclick:ev=>{ ev.stopPropagation(); this.addThreat(e,cat,r,{iN,iL,iR,iG,iT,iX}); }});
        return el('div',{class:'dmbrow',title:'Click for the stat block; right-click for more',onclick:()=>this.statBlock({cat, ref:r[0], name:r[iN]}),oncontextmenu:ev=>this.entryMenu(ev,cat,null,r,r[iN])},
          el('span',{class:'dmbname',text:r[iN]}), el('span',{class:'muted small',text:terr ? 'Terrain' : `Level ${r[iL]} ${x.group!=='Standard'?x.group+' ':''}${role}`.trim()+(bk?' · '+bk:'')}), add);
      }));
    };
    let t=null; q.oninput=()=>{ B.q=q.value; clearTimeout(t); t=setTimeout(fill,150); };
    const fileIn=el('input',{type:'file',accept:'.json',multiple:true,hidden:true,onchange:()=>{ this.entryImport(fileIn.files); fileIn.value=''; }});
    const tools=el('div',{class:'brow'}, el('button',{type:'button',class:'btn small',text:'Import…',title:'Monster, trap and terrain files exported from any campaign',onclick:()=>fileIn.click()}), fileIn);
    put(box, tabs, tools, q, terr ? null : el('div',{class:'dmfbar'}, toggle, summary), filters, count, list); fill(); sum();
    return box;
  },
  threatSections(e){
    const S=[['Combatants',t=>t.cat==='monster'],['Traps / Hazards',t=>t.cat==='trap'&&!t.terrain],['Terrain',t=>t.terrain],['Skill Challenges',t=>t.cat==='challenge']];
    return S.map(([n,f])=>[n,e.threats.filter(f)]).filter(([,L])=>L.length);
  },
  addThreat(e,cat,r,ix){
    // the same entry added again with the same math: one more of it (a copy made with the other math is its own line)
    const same=e.threats.find(t=>(t.src||t.ref)===r[0] && !t.adj && !!this.entry(t.ref)?.newMath===!!S.newMath);
    if(same) same.count++;
    else e.threats.push(this.threatOf(cat,r,ix));
    this.changed();
  },
  /* ---------- right-click on a monster, trap or terrain in the lists (as for skill challenges) ----------
     a campaign copy: Show stat block, Edit…, Make a copy, Export to a file…, Delete…
     a library entry: Show stat block, Edit a copy…, Copy into this campaign, Export to a file… */
  entryMenu(ev, cat, cp, r, name){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    const c=this.camp(); let m=null;
    const item=(label,fn,off)=>el('button',{type:'button',disabled:!!off,title:off||'',text:label,onclick:()=>{ m.remove(); fn&&fn(); }});
    const later='Coming with the editor';
    const libCopy=()=>{ const x=this.copyEntry(cat,r[0],name); if(x){ delete x.auto; if(x.level===undefined) this.threatOf(cat,r,null,x); } return x; };
    m=cp ? el('div',{class:'dmmenu',role:'menu'},
        item('Show stat block',()=>this.statBlock({cat, ref:cp.id, name:cp.name})),
        item('Edit…',null,later),
        item('Make a copy',()=>{ const x=JSON.parse(JSON.stringify(cp)); x.id='cp-'+Play.id(); x.name+=' (copy)'; delete x.auto; x.added=Date.now(); this.entries(c)[x.id]=x; this.changed(); }),
        item('Export to a file…',()=>this.entryExport([cp])),
        el('hr'),
        item('Delete…',()=>this.entryDelete(c,cp)))
      : el('div',{class:'dmmenu',role:'menu'},
        item('Show stat block',()=>this.statBlock({cat, ref:r[0], name})),
        item('Edit a copy…',null,later),
        item('Copy into this campaign',()=>{ libCopy(); this.changed(); }),
        item('Export to a file…',()=>{ const html=S.newMath ? this.mathHtml(cat,r[0],true) : lib[cat]?.data?.[r[0]];
          const t=this.threatOf.call({copyEntry:()=>null, groupOf:this.groupOf.bind(this)}, cat, r);
          this.entryExport([{cat, src:r[0], name, html, newMath:!!S.newMath && html!==lib[cat]?.data?.[r[0]], level:t.level, role:t.role, group:t.group, xp:t.xp, terrain:!!t.terrain}]); }));
    m.style.left=Math.min(ev.clientX,innerWidth-240)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-220)+'px'; document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },
  entryExport(list){
    const out=list.map(({id,auto,added,...x})=>x);
    const blob=new Blob([JSON.stringify({kind:'entries', v:1, entries:out},null,1)],{type:'application/json'});
    const name=(list.length===1?list[0].name:'entries').replace(/[\\/:*?"<>|]+/g,'_')+'.entry.json';
    const a=el('a',{href:URL.createObjectURL(blob),download:name}); document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  },
  async entryImport(files){
    const c=this.camp(); if(!c) return; let n=0, bad=0;
    for(const f of files){ try{ const d=JSON.parse(await f.text());
      for(const x of (d.kind==='entries' && Array.isArray(d.entries) ? d.entries : [])){
        if(!x || !x.html || !['monster','trap'].includes(x.cat)){ bad++; continue; }
        const id='cp-'+Play.id(); const y={...x, id, added:Date.now(), from:f.name}; delete y.auto; this.entries(c)[id]=y; n++; } }catch(e){ bad++; } }
    this.changed();
    if(!n || bad) this.window('Import', el('p',{text:n ? `${n} imported; ${bad} could not be read.` : 'Nothing could be imported: the file is not an exported monster, trap or terrain file.'}));
  },
  entryDelete(c,cp){
    const used=(c.encounters||[]).filter(e=>e.threats.some(t=>t.ref===cp.id));
    let d=null;
    const go=()=>{ for(const e of used) e.threats=e.threats.filter(t=>t.ref!==cp.id); delete this.entries(c)[cp.id]; d?.close(); this.changed(); };
    if(!used.length) return go();
    d=this.window('Delete '+cp.name, el('div',{class:'dmdmg'},
      el('p',{text:`It is in ${used.length} encounter${used.length>1?'s':''} (${used.map(e=>e.name).join(', ')}); it will be taken out of ${used.length>1?'them':'it'}.`}),
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}), el('button',{type:'button',class:'btn danger',text:'Delete',onclick:go}))));
  },
  addCopy(e,cp){
    const same=e.threats.find(t=>t.ref===cp.id && !t.adj);
    if(same) same.count++;
    else{ const r=lib[cp.cat]?.rows.find(r=>r[0]===cp.src);
      e.threats.push(r ? this.threatOf(cp.cat,r,null,cp) : {id:Play.id(), cat:cp.cat, ref:cp.id, src:cp.src, name:cp.name, level:cp.level||1, role:cp.role||'', group:cp.group||'Standard', xp:cp.xp||0, count:1, adj:0, terrain:!!cp.terrain}); }
    this.changed();
  },
  // a threat from its compendium row (ix: the columns; worked out when not given)
  threatOf(cat,r,ix,given){
    if(!ix){ const c=lib[cat], ci=k=>c?.cols.indexOf(k)??-1; ix={iN:ci('Name'), iL:ci('Level'), iR:ci('CombatRole'), iG:ci('GroupRole'), iT:ci('Type'), iX:ci('XP')}; }
    const cp=given || this.copyEntry(cat,r[0],r[ix.iN]);
    const t={id:Play.id(), cat, ref:cp?cp.id:r[0], src:r[0], name:cp?.name||r[ix.iN], level:+r[ix.iL]||1,
      role:ix.iR>=0 ? String(r[ix.iR]).replace(/^No role$/i,'') : (ix.iT>=0?r[ix.iT]:''), group:this.groupOf(ix.iG>=0?r[ix.iG]:''),
      xp:ix.iX>=0 ? +String(r[ix.iX]).replace(/,/g,'')||0 : 0, count:1, adj:0, terrain:cat==='trap' && ix.iT>=0 && /terrain/i.test(r[ix.iT])};
    if(cp && cp.level===undefined) Object.assign(cp,{level:t.level, role:t.role, group:t.group, xp:t.xp, terrain:!!t.terrain});
    return t;
  },
  // right-click on a threat: what can be done with it (the creature builder, themes and templates come later)
  threatMenu(ev,e,t){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    let m=null;
    const item=(label,fn,off)=>el('button',{type:'button',disabled:!!off,title:off||'',text:label,onclick:()=>{ m.remove(); fn&&fn(); }});
    // a challenge takes the creatures and traps that came with it along
    const remove=item('Remove from the encounter',()=>{ e.threats=e.threats.filter(x=>x!==t && !(t.cat==='challenge' && x.fromSc===t.ref)); this.changed(); });
    if(t.cat==='challenge'){ const c=this.camp(), ch=this.scFind(c,t.ref);
      m=el('div',{class:'dmmenu',role:'menu'}, item('Show stat block',()=>ch && this.scWindow(c,ch,e)), item('Edit…',()=>{ if(ch) this.scOpen(c,ch,{back:e.id}); }), el('hr'), remove); }
    else if(t.cat==='trap') m=el('div',{class:'dmmenu',role:'menu'}, item('Show stat block',()=>this.statBlock(t)), item('Edit…',null,'Coming with the editor'), el('hr'), remove);
    else m=el('div',{class:'dmmenu',role:'menu'},
      item('Show stat block',()=>this.statBlock(t)),
      item('Edit in the creature builder…',null,'Coming with the creature builder: change its level and numbers there'),
      item('Apply a theme…',null,'Coming later'), item('Apply a template…',null,'Coming later'),
      el('hr'), remove);
    m.style.left=Math.min(ev.clientX,innerWidth-260)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-220)+'px';
    document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },

  /* ---------- windows: a stat block, the quick reference ---------- */
  window(title, body){
    const d=el('dialog',{class:'dmdlg dmwin'});
    d.append(el('div',{class:'dmwinhead'}, el('b',{text:title}), el('span',{class:'grow'}), el('button',{type:'button',class:'logdel',text:'×','aria-label':'Close',onclick:()=>d.close()})), body);
    d.addEventListener('click',ev=>{ if(ev.target===d) d.close(); });
    d.addEventListener('close',()=>d.remove()); document.body.append(d); d.showModal();
    return d;
  },
  statBlock(t){
    if(t.cat==='challenge'){ const ch=this.scFind(this.camp(),t.ref); if(ch) this.scWindow(this.camp(),ch); return; }
    const box=el('div',{class:'entry dmsb'});
    if(!this.hasEntry(t.cat,t.ref)){ box.append(el('p',{class:'muted',text:'This entry is not in the loaded compendium.'})); }
    else this.renderEntry(box, t.cat, t.ref);
    if(t.adj) box.prepend(el('div',{class:'notice',text:`In this encounter it is ${t.adj>0?'raised':'lowered'} ${Math.abs(t.adj)} level${Math.abs(t.adj)>1?'s':''} (level ${t.level+t.adj}, ${this.threatXP(t).toLocaleString()} XP). Its numbers below are the book's; the creature builder will adjust them.`}));
    this.window(t.name, box);
  },
  infoWindow(level){
    const T=this.tables(), L=Math.max(1,Math.min(30,level)), dc=T?.dc[L];
    const row=(a,b)=>el('tr',{}, el('td',{text:a}), el('td',{class:'num',text:b}));
    const body=el('div',{class:'dminfo'},
      el('p',{class:'muted small',text:'For level '+L+'. From the compendium\'s tables.'}),
      dc ? el('table',{class:'dmthreats'}, el('tr',{}, el('th',{text:'Skill DCs'}), el('th',{})), row('Easy','DC '+dc[0]), row('Moderate','DC '+dc[1]), row('Hard','DC '+dc[2])) : null,
      MONSTER_MATH ? el('table',{class:'dmthreats'}, el('tr',{}, el('th',{text:'Damage'}), el('th',{})),
        row('Against a single target', MONSTER_MATH.single[L-1]||''), row('Against multiple targets', MONSTER_MATH.multi[L-1]||''),
        row('From a minion', String(Math.round(MonsterMath.avg(MonsterMath.newDice(L,false))*MONSTER_MATH.minion)))) : null);
    const lv=el('input',{type:'number',min:1,max:30,value:L,class:'dmnum','aria-label':'Level',onchange:()=>{ d.close(); this.infoWindow(+lv.value||1); }});
    const d=this.window('Information', el('div',{}, el('label',{class:'small'}, 'Level ', lv), body));
  },
});

"use strict";
/* =====================================================================
   The combat tracker: running a combat encounter at the table (planning and tracking only, no map).
     start:   initiative rolled or typed in for heroes and monsters, the heroes' hit points, names
     the fight: the order, whose turn it is, damage and healing (with the monster's resistances, vulnerabilities and
              immunities), conditions (from a hero's prepared list or the general one) that end by themselves,
              saving throws and ongoing damage at the right moment, Delay, waves arriving, the defeated
     the end: the party's XP, the heroes' hit points kept for the next fight, the log kept as a record
   A fight in progress is kept in the encounter (e.run) and saved as it goes: leaving and coming back continues it.
   Every change goes through one step (runDo) that writes it in the log with its exact edits, ready for rewinding
   and for online play later.
   ===================================================================== */

// append, leaving out the parts that aren't there (null would show as the word "null")
const put=(box,...items)=>box.append(...items.filter(x=>x!=null && x!==false));
const MON_SKILLS=new Set(['Acrobatics','Arcana','Athletics','Bluff','Diplomacy','Dungeoneering','Endurance','Heal','History','Insight','Intimidate','Nature','Perception','Religion','Stealth','Streetwise','Thievery']);
const DUR_RULES={      // how a condition ends: whose turn (by: who put it on, target: who has it), start or end, at once or the next one
  'until the end of your next turn':{who:'by', edge:'end', next:true},
  'until the start of your next turn':{who:'by', edge:'start'},
  'until the end of your turn':{who:'by', edge:'end'},
  'until the end of its next turn':{who:'target', edge:'end', next:true},
  'until the start of its next turn':{who:'target', edge:'start'},
  'until the end of its turn':{who:'target', edge:'end'},
};

Object.assign(Camp,{
  /* ---------- what a monster's stat block says (HP, initiative, defences, resistances) ---------- */
  // a stat block's text: the campaign's own copy, or the compendium's (with the newer math when on is set)
  mathHtml(cat, ref, on){
    const cp=this.entry?.(ref); if(cp) return cp.html;
    const html=lib[cat]?.data?.[ref]; if(!html || !on || typeof MonsterMath==='undefined') return html;
    return MonsterMath.newer(cat,ref)?.html || html;
  },
  monsterStats(cat, ref, on=S.newMath){
    let html=this.mathHtml(cat,ref,on); if(!html) return null;
    // regeneration: "Regeneration 5" at the top (older), or a trait: "regains 5 hit points whenever it starts its turn" (newer); what stops it, from anywhere
    const all=new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi,' ').replace(/<\/?(p|h1|h2|h3|div|span|td|tr|table)\b/gi,' $&'),'text/html').body.textContent.replace(/\s+/g,' ');
    const rgT=/regains (\d+) hit points whenever (?:it|he|she|they) starts? (?:its|his|her|their) turn/i.exec(all), rgStop=/[^.;(]*regeneration (?:does not|doesn't) function[^.;)]*/i.exec(all)?.[0]?.trim()||'';
    // only the numbers at the top: powers and traits below talk about other creatures' resistances
    const cut=html.search(/<h2\b|<p class='flavor alt'|<p class="flavor alt"/i); if(cut>0) html=html.slice(0,cut);
    // line breaks and block ends become spaces, so "+8<br>HP 18" reads "+8 HP 18"
    const t=new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi,' ').replace(/<\/?(p|h1|h2|h3|div|span|td|tr|table)\b/gi,' $&'),'text/html').body.textContent.replace(/\s+/g,' ');
    const n=re=>{ const m=re.exec(t); return m ? +m[1] : null; };
    const list=re=>{ const m=re.exec(t); return m ? m[1] : ''; };
    const resist={}, vuln={}, kinds=new Set(this.damageTypes().map(x=>x.toLowerCase()));
    for(const [txt,into] of [[list(/\bResist(?:ance)?\s+([^;]+?)(?=;|\bVulnerable\b|\bImmune\b|\bSpeed\b|$)/),resist],[list(/\bVulnerable\s+([^;]+?)(?=;|\bResist|\bImmune\b|\bSpeed\b|$)/),vuln]])
      for(const m of txt.matchAll(/(\d+)\s+([a-z]+)/gi)){ const k=m[2].toLowerCase(); if(k==='all' || kinds.has(k)) into[k]=+m[1]; }
    const imm=list(/\bImmune\s+([^;]+?)(?=;|\bResist|\bVulnerable\b|\bSpeed\b|$)/).toLowerCase();
    return {hp:n(/\bHP\s+(\d+)/), init:n(/\bInitiative\s+([+-]?\d+)/), defs:{AC:n(/\bAC\s+(\d+)/), Fort:n(/\bFortitude\s+(\d+)/), Ref:n(/\bReflex\s+(\d+)/), Will:n(/\bWill\s+(\d+)/)},
      regen:n(/\bRegeneration\s+(\d+)/) ?? (rgT ? +rgT[1] : null), regenNote:((/\bRegeneration\s+\d+\s*(?:\(([^)]*)\))?/.exec(t)?.[1]||'').trim() || rgStop),
      ap:n(/\bAction Points?\s+(\d+)/), saves:n(/\bSaving Throws?\s*\+\s*(\d+)/), resist, vuln, immune:imm.split(/,\s*|\s+and\s+/).map(x=>x.trim()).filter(Boolean), insub:/\binsubstantial\b/i.test(list(/\bResist\s+([^;]+)/))};
  },
  damageTypes(){ return [...new Set((lib.glossary?.rows||[]).filter(r=>r[3]==='Damage Type').map(r=>r[1]))].sort(); },

  /* ---------- the start: who fights, their initiative and hit points ---------- */
  draftFor(c,e){
    const d=(this._draft ||= {})[e.id]; if(d) return d;
    const list=[];
    for(const h of c.party){ const k=h.card||{}, cur=h.cur||{};
      list.push({id:Play.id(), kind:'hero', heroId:h.id, name:k.name, side:'party', init:null, initBonus:k.init||0, max:k.hp||0, hp:cur.hp??k.hp??0, temp:cur.temp||0,
        defs:k.defs, conds:[], deathFails:0, wave:1, joined:true}); }
    for(const t of e.threats){
      if(t.cat==='challenge') continue;                       // a skill challenge has its own section, no initiative
      const st=this.monsterStats(t.cat,t.ref)||{}, kind=t.terrain?'terrain':t.cat==='trap'?'trap':'monster';
      // traps and hazards take a turn only if they have an initiative; terrain never
      const noInit=kind==='terrain' || (kind==='trap' && st.init==null);
      for(let i=1;i<=(t.count||1);i++) list.push({id:Play.id(), kind, noInit, threatId:t.id, cat:t.cat, ref:t.ref,
        name:t.count>1 ? `${t.name} ${i}` : t.name, side:t.side==='ally'?'ally':'enemy', band:t.band||'', wave:t.wave||1, joined:(t.wave||1)<=1,
        // traps, hazards and terrain take no damage here (their stat block says how to disable them)
        init:null, initBonus:st.init??0, max:kind!=='monster'?0:t.group==='Minion'?1:(st.hp??0), hp:kind!=='monster'?0:t.group==='Minion'?1:(st.hp??0), temp:0, defs:st.defs||{},
        resist:st.resist||{}, vuln:st.vuln||{}, immune:st.immune||[], insub:!!st.insub, ap:st.ap||0, apMax:st.ap||0, saves:st.saves||0, regen:st.regen||0, regenNote:st.regenNote||'', minion:t.group==='Minion', level:t.level, group:t.group, conds:[]});
    }
    return this._draft[e.id]={list, heroes:'manual', monsters:'auto', share:false, rolls:{}};
  },
  startPage(c,e){
    const D=this.draftFor(c,e);
    const radio=(key,val,label)=>el('label',{class:'small'}, el('input',{type:'radio',name:'dm'+key,checked:D[key]===val,onchange:()=>{ D[key]=val; this.render(); }}), ' '+label);
    const manual=x=>x.kind==='hero' ? D.heroes==='manual' : D.monsters==='manual';
    const rows=D.list.map(x=>{
      const nm=el('input',{type:'text',value:x.name,class:'dmrename','aria-label':'Name',onchange:()=>{ x.name=nm.value.trim()||x.name; }});
      const roll=x.noInit ? el('span',{class:'muted small',text:'no initiative'}) : x.later ? el('span',{class:'muted small',text:'rolled later'}) : manual(x) && x.joined ? el('input',{type:'number',min:1,max:40,class:'dmnum',value:D.rolls[x.id]??'',placeholder:'d20','aria-label':'Initiative roll of '+x.name,
        onchange:()=>{ D.rolls[x.id]=roll.value===''?undefined:+roll.value; }}) : el('span',{class:'muted small',text:x.joined?'rolled':'—'});
      const hp=x.kind==='hero' ? el('span',{class:'dmhpedit'},
        (()=>{ const i=el('input',{type:'number',class:'dmnum',value:x.hp,'aria-label':'Current HP',onchange:()=>{ x.hp=+i.value||0; }}); return i; })(), ' / '+x.max+'  temp ',
        (()=>{ const i=el('input',{type:'number',min:0,class:'dmnum',value:x.temp||0,'aria-label':'Temporary HP',onchange:()=>{ x.temp=Math.max(0,+i.value||0); }}); return i; })(),
        el('button',{type:'button',class:'btn small',text:'Full heal',onclick:()=>{ x.hp=x.max; x.temp=0; this.render(); }})) : el('span',{class:'small',text:x.max?x.max+' HP':'—'});
      return el('tr',{class:x.side}, el('td',{},nm),
        el('td',{class:'small',text:x.kind==='hero'?'Hero':x.side==='ally'?'Ally':'Enemy'}),
        el('td',{class:'small',text:(x.band?'Group '+x.band:'')+(x.joined?'':(x.band?', ':'')+'arrives in round '+x.wave)}),
        el('td',{}, roll, el('span',{class:'muted small',text:' '+fmt(x.initBonus||0)})),
        el('td',{}, x.noInit ? null : el('input',{type:'checkbox',checked:!!x.later,'aria-label':'Roll the initiative of '+x.name+' later',title:'Not in the order at the start: a Roll button brings it in when it acts',onchange:ev=>{ x.later=ev.target.checked; this.render(); }})),
        el('td',{},hp));
    });
    return el('div',{class:'dmencmain'},
      el('div',{class:'dmencbar'}, el('button',{type:'button',class:'btn small',text:'← Back',onclick:()=>{ this.startScreen=null; this.render(); }}),
        el('h2',{class:'dmtitle',text:'Start: '+e.name}), el('span',{class:'grow'})),
      el('div',{class:'dmmeter dmstartopts'},
        el('div',{}, el('b',{text:'Initiative of the heroes: '}), radio('heroes','manual','type in their rolls'), radio('heroes','auto','roll for them')),
        el('div',{}, el('b',{text:'Initiative of the monsters: '}), radio('monsters','auto','roll for them'), radio('monsters','manual','type in the rolls')),
        el('label',{class:'small'}, el('input',{type:'checkbox',checked:D.share,onchange:ev=>{ D.share=ev.target.checked; }}), ' Copies of the same monster share one initiative (groups always do)'),
        el('p',{class:'muted small',text:'Typed rolls are the d20 alone: the bonus is added. Leave one empty and it is rolled.'})),
      el('table',{class:'dmthreats dmstarttable'}, el('tr',{}, el('th',{text:'Name'}), el('th',{text:'Side'}), el('th',{text:'Group, wave'}), el('th',{text:'Initiative'}), el('th',{text:'Later',title:'Roll its initiative later, during the fight'}), el('th',{text:'Hit points'})), ...rows),
      el('div',{class:'brow'}, el('button',{type:'button',class:'btn',text:'Full heal all heroes',onclick:()=>{ for(const x of D.list) if(x.kind==='hero'){ x.hp=x.max; x.temp=0; } this.render(); }}),
        el('span',{class:'grow'}), el('button',{type:'button',class:'btn primary',text:'Roll initiative and start',onclick:()=>this.beginFight(c,e)})));
  },
  // initiative for some combatants: typed rolls or d20s, plus their bonus.
  // A group (or copies, when shared) rolls once and adds the lowest bonus among its members (house rule: the slowest sets the pace)
  rollInits(list, rolls, share){
    list=list.filter(x=>!x.noInit);
    const key=x=>x.band ? 'b:'+x.band : share && x.threatId ? 't:'+x.threatId : null, groups={};
    for(const x of list){ delete x.initSub; const k=key(x); if(k) (groups[k]=groups[k]||[]).push(x); else x.init=(rolls[x.id] ?? Play.die(20))+(x.initBonus||0); }
    for(const L of Object.values(groups)){
      const roll=L.map(x=>rolls[x.id]).find(r=>r!=null) ?? Play.die(20), low=Math.min(...L.map(x=>x.initBonus||0));
      for(const x of L) x.init=roll+low;
    }
  },
  beginFight(c,e){
    const D=this.draftFor(c,e);
    for(const x of D.list) if(x.later) x.joined=false;
    const now=D.list.filter(x=>x.joined);
    const rolls={}; for(const x of now){ const man=x.kind==='hero' ? D.heroes==='manual' : D.monsters==='manual'; if(man && D.rolls[x.id]!=null) rolls[x.id]=D.rolls[x.id]; }
    this.rollInits(now, rolls, D.share);
    e.run={round:1, cur:null, share:D.share, list:D.list, log:[], started:Date.now(), notes:[]};
    e.run.cur=this.order(e)[0]?.id||null;
    for(const x of D.list) if(x.kind==='hero'){ const h=this.hero(x.heroId); if(h) h.cur={hp:x.hp, temp:x.temp}; }
    delete this._draft[e.id]; this.startScreen=null; this.selC=e.run.cur;
    this.runLog(e,'The encounter starts. Round 1.',{mark:'round'});
    this.turnStarts(e);
    if(e.run.cur) this.runLog(e,this.cbt(e,e.run.cur).name+"'s turn.",{mark:'turn'});
    this.changed();
  },

  /* ---------- the order ---------- */
  cbt(e,id){ return e.run.list.find(x=>x.id===id); },
  out(x){ return x.defeated || (x.kind!=='hero' && x.hp<=0 && x.max>0); },
  // who acts this round, in order (the delayed at the end)
  order(e){ return e.run.list.filter(x=>x.joined && !x.noInit && !this.out(x)).sort((a,b)=>this.cmpInit(a,b)); },
  // initSub: a creature back from a delay goes right after the one whose turn had just ended, at the same count
  cmpInit(a,b,noDelay){ const k=x=>[!noDelay && x.delayed?1:0, -(x.init??-99), -(x.initSub||0), -(x.initBonus||0), x.name]; const A=k(a), B=k(b);
    for(let i=0;i<5;i++) if(A[i]!==B[i]) return A[i]<B[i]?-1:1; return 0; },

  /* ---------- the one step every change goes through: logged with its exact edits ---------- */
  runDo(e, text, fn, extra={}){
    const before=JSON.parse(JSON.stringify(e.run.list)), meta={round:e.run.round, cur:e.run.cur, notes:e.run.notes};
    const r=fn(); if(r===false) return;
    const ops=Play.diff({list:before}, {list:JSON.parse(JSON.stringify(e.run.list))});
    this.runLog(e, text, {ops, at:meta, ...extra});
    this.changed();
  },
  runLog(e, text, extra={}){
    const l={id:Play.id(), t:Date.now(), round:e.run.round, turn:e.run.cur, text, ...extra};
    // the start of each turn keeps a picture of the fight, so it can be gone back to (the last 60 turns)
    if(extra.mark==='turn'){ l.snap=JSON.stringify({list:e.run.list, round:e.run.round, cur:e.run.cur, notes:e.run.notes});
      const old=e.run.log.filter(x=>x.snap); if(old.length>=60) delete old[0].snap; }
    e.run.log.push(l);
  },
  // back to the start of a turn: everything after it is undone, and its lines leave the log
  rewind(e, l){
    const R=e.run, i=R.log.indexOf(l); if(i<0 || !l.snap) return;
    const S=JSON.parse(l.snap);
    R.list=S.list; R.round=S.round; R.cur=S.cur; R.notes=S.notes; R.undoDelay=null;
    R.log=R.log.slice(0,i+1); this.selC=R.cur; this.lastRoll=null; this._logSeen=null;
    this.changed();
  },

  /* ---------- damage and healing ---------- */
  // what a hit really does: halved (a miss), then resistance, vulnerability, immunity, insubstantial
  damageFor(y, amount, type, halve){
    // a hero's come from the party (the sheet, and what is typed in there)
    const x=y.kind==='hero' ? {...y, ...this.heroTraits(this.hero(y.heroId))} : y;
    let n=Math.max(0,Math.floor(+amount||0)); const why=[];
    if(halve){ n=Math.floor(n/2); why.push('halved'); }
    const ty=(type||'').toLowerCase();
    if(ty && (x.immune||[]).includes(ty)){ return {n:0, why:['immune to '+ty]}; }
    if(x.insub){ n=Math.floor(n/2); why.push('insubstantial: half'); }
    const res=Math.max(ty ? (x.resist?.[ty]||0) : 0, x.resist?.all||0, y.conds?.some(k=>/^petrified$/i.test(k.name)) ? 20 : 0);
    if(res && n>0){ n=Math.max(0,n-res); why.push(`resist ${res}${x.resist?.[ty]===res?' '+ty:' all'}`); }
    const vul=Math.max(ty ? (x.vuln?.[ty]||0) : 0, x.vuln?.all||0);
    if(vul && n>0){ n+=vul; why.push(`vulnerable ${vul}${x.vuln?.[ty]?' '+ty:' all'}`); }
    return {n, why};
  },
  hurt(e, x, amount, type, halve){ this.hurtParts(e, x, [{n:amount, type}], halve); },
  // damage in parts ("1d6+5 damage plus 1d6 thunder damage"): each part meets the resistances on its own
  hurtParts(e, x, parts, halve, from){
    const ds=parts.map(p=>({...this.damageFor(x,p.n,p.type,halve), type:p.type})), n=ds.reduce((s,d)=>s+d.n,0), was=x.hp;
    const words=ds.length>1 ? ' ('+ds.map(d=>`${d.n}${d.type?' '+d.type.toLowerCase():''}${d.why.length?': '+d.why.join(', '):''}`).join(' + ')+')'
      : (ds[0].type?' '+ds[0].type.toLowerCase():'')+' damage'+(ds[0].why.length?' ('+ds[0].why.join(', ')+')':'');
    this.runDo(e, `${x.name} takes ${n}${ds.length>1?' damage':''}${words}${from?' from '+from:''}`, ()=>{
      const t=Math.min(x.temp||0,n); x.temp=(x.temp||0)-t; x.hp-=n-t;
      if(x.minion && n>0) x.hp=0;
      if(x.kind==='hero') x.hp=Math.max(x.hp, -Math.floor(x.max/2)-1);
      // first bloodied: powers that recharge then are back
      if(x.kind!=='hero' && x.max && was>x.max/2 && x.hp<=x.max/2 && x.hp>0) for(const k of Object.keys(x.spent||{})) if(x.spent[k]==='bloodied' || this.useOf(x,k)==='bloodied'){ delete x.spent[k]; this.runLog(e,`${x.name}: ${k} recharges (bloodied)`); }
      if(x.kind!=='hero' && x.hp<=0 && x.max>0){ x.defeated=true; if(e.run.cur===x.id) this.advance(e,true); }
    }, {kind:'damage', target:x.id, amount:n, was});
  },
  // how a monster's power comes back, read from its stat block: 'recharge' (with the number), 'bloodied', 'encounter'
  useOf(x,name){ const I=this.powersOf(x).find(p=>p.name===name); return I?.use||''; },
  rechargeOf(x,name){ return this.powersOf(x).find(p=>p.name===name)?.recharge||null; },
  powersOf(x){
    const k=x.cat+':'+x.ref+(this.entry(x.ref)||!S.newMath?'':':new'), C=(this._powers ||= {}); if(C[k]) return C[k];
    if(!this.entryHtml(x.cat,x.ref)) return [];
    const sb=el('div'); try{ this.renderEntry(sb,x.cat,x.ref); }catch(err){ return []; }
    return C[k]=[...sb.querySelectorAll('p.flavor.alt')].filter(h=>h.querySelector('b') && !h.querySelector('.statcols')).map(h=>this.powerInfo(h));
  },
  heal(e, x, amount, temp){
    const n=Math.max(0,Math.floor(+amount||0)); if(!n) return;
    this.runDo(e, temp ? `${x.name} gains ${n} temporary hit points` : `${x.name} heals ${n}`, ()=>{
      if(temp){ x.temp=Math.max(x.temp||0,n); return; }
      if(x.hp<0) x.hp=0; x.hp=Math.min(x.max||Infinity, x.hp+n); if(x.hp>0){ x.deathFails=0; x.defeated=false; }
    }, {kind:temp?'temp':'heal', target:x.id, amount:n});
  },
  damageWindow(e,x){
    const types=this.damageTypes(); let amt=0;
    const box=el('div',{class:'dmdmg'});
    const val=el('input',{type:'number',min:0,value:'',class:'dmbig','aria-label':'Damage'});
    const ty=el('select',{'aria-label':'Damage type'}, el('option',{value:'',text:'(untyped)'}), ...types.map(t=>el('option',{value:t,text:t})));
    const half=el('input',{type:'checkbox'}), out=el('div',{class:'dmfinal'});
    const show=()=>{ const d=this.damageFor(x,+val.value||0,ty.value,half.checked); out.replaceChildren(...[el('b',{text:d.n}), d.why.length ? el('span',{class:'muted small',text:'  '+d.why.join(', ')}) : null].filter(Boolean)); };
    const quick=el('div',{class:'brow wrap'}, ...[1,2,5,10,20,50,100].map(n=>el('button',{type:'button',class:'tiny',text:'+'+n,onclick:()=>{ val.value=(+val.value||0)+n; show(); }})),
      el('button',{type:'button',class:'tiny',text:'Reset',onclick:()=>{ val.value=''; show(); }}));
    val.oninput=show; ty.onchange=show; half.onchange=show;
    const X=x.kind==='hero' ? this.heroTraits(this.hero(x.heroId)) : x;
    const traits=[Object.entries(X.resist||{}).map(([k,v])=>`resist ${v} ${k}`).join(', '), Object.entries(X.vuln||{}).map(([k,v])=>`vulnerable ${v} ${k}`).join(', '),
      (X.immune||[]).length ? 'immune '+X.immune.join(', ') : '', x.insub?'insubstantial':''].filter(Boolean).join('; ');
    const ok=()=>{ if(!(+val.value>0)) return; d.close(); this.hurt(e,x,+val.value,ty.value,half.checked); };
    val.onkeydown=ev=>{ if(ev.key==='Enter') ok(); };
    put(box,quick, el('label',{class:'dmfield'}, el('span',{text:'Damage'}), val), el('label',{class:'dmfield'}, el('span',{text:'Type'}), ty),
      el('label',{class:'small'}, half, ' Halve it (a miss)'), traits ? el('p',{class:'muted small',text:x.name+': '+traits}) : null,
      el('div',{class:'dmfield'}, el('span',{text:'Final'}), out),
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}), el('button',{type:'button',class:'btn primary',text:'Deal damage',onclick:ok})));
    show(); const d=this.window('Damage: '+x.name, box); setTimeout(()=>val.focus(),0);
  },
  healWindow(e,x){
    const box=el('div',{class:'dmdmg'}), val=el('input',{type:'number',min:0,class:'dmbig','aria-label':'Healing'}), tmp=el('input',{type:'checkbox'});
    const h=x.kind==='hero' && this.hero(x.heroId), sv=h?.card?.surgeValue;
    const ok=()=>{ if(!(+val.value>0)) return; d.close(); this.heal(e,x,+val.value,tmp.checked); };
    val.onkeydown=ev=>{ if(ev.key==='Enter') ok(); };
    put(box,el('label',{class:'dmfield'}, el('span',{text:'Amount'}), val),
      sv ? el('div',{}, el('button',{type:'button',class:'btn small',text:`Surge value (${sv})`,onclick:()=>{ val.value=sv; }})) : null,
      el('label',{class:'small'}, tmp, ' Temporary hit points'),
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}), el('button',{type:'button',class:'btn primary',text:'Heal',onclick:ok})));
    const d=this.window('Heal: '+x.name, box); setTimeout(()=>val.focus(),0);
  },

  /* ---------- conditions ---------- */
  fxText(fx){ const L={atk:'attack',dmg:'damage',AC:'AC',Fort:'Fortitude',Ref:'Reflex',Will:'Will',all:'all defences',speed:'speed'};
    return Object.entries(fx).filter(([,v])=>v).map(([k,v])=>`${v>0?'+':'−'}${Math.abs(v)} ${L[k]}`).join(', '); },
  addCond(e, x, name, dur, byId, note, fx){
    const by=byId ? this.cbt(e,byId) : null, rule=DUR_RULES[dur];
    const c={id:Play.id(), name, dur:dur||'', by:byId||'', byName:by?.name||'', note:note||''};
    if(fx && Object.values(fx).some(v=>v)){ c.fx=fx; if(!c.note) c.note=this.fxText(fx); }
    if(rule){ c.who=rule.who==='by' ? (byId||x.id) : x.id; c.edge=rule.edge; c.armed=!(rule.next && e.run.cur===c.who); }
    // the same condition again doesn't stack: the newer one replaces it. Ongoing damage of one type: only the higher counts.
    const og=k=>/^ongoing (\d+)\s*([a-z]*)/i.exec(k.name+' '+(k.note||'')), mine=og(c), typ=m=>(m && !/^damage$/i.test(m[2]) ? m[2].toLowerCase() : '');
    const same=x.conds.find(k=>{ const o=og(k); return mine ? o && typ(o)===typ(mine) : !o && k.name.toLowerCase()===name.toLowerCase(); });
    if(same && mine && +og(same)[1]>+mine[1]){ this.runLog(e,`${x.name}: ${name} doesn't count (${same.name} is higher)`); this.changed(); return; }
    this.runDo(e, `${x.name}: ${name}${note?' '+note:''}${dur?' ('+dur+')':''}${by?', from '+by.name:''}${same?' (replaces '+(same.name===name?'the earlier one':same.name)+')':''}`, ()=>{
      if(same){ x.conds=x.conds.filter(k=>k!==same); e.run.notes=e.run.notes.filter(n=>n.cond!==same.id); }
      x.conds.push(c); }, {kind:'addCondition', target:x.id, cond:c.id});
  },
  dropCond(e, x, c, why){
    this.runDo(e, `${x.name}: ${c.name} ends${why?' ('+why+')':''}`, ()=>{ x.conds=x.conds.filter(y=>y.id!==c.id); }, {kind:'removeCondition', target:x.id, cond:c.id});
  },
  condWindow(e,x){
    const c=this.camp(), box=el('div',{class:'dmcondwin'});
    const others=e.run.list.filter(y=>y.joined && y.id!==x.id || y.kind==='hero');
    const from=el('select',{'aria-label':'From'}, el('option',{value:'',text:'(no one)'}), ...others.map(y=>el('option',{value:y.id,text:y.name,selected:y.id===e.run.cur})));
    const name=el('input',{type:'text',list:'dmCondList2',placeholder:'Condition','aria-label':'Condition'});
    const durs=['save ends',...Object.keys(DUR_RULES),'until the end of the encounter',''];
    const dur=el('select',{'aria-label':'Lasts'}, ...durs.map(d=>el('option',{value:d,text:d||'(until removed)'})));
    const note=el('input',{type:'text',placeholder:'Note (ongoing 5 fire…)','aria-label':'Note'});
    // numbers that count in the rolls and the stat block (a buff or a debuff: +2 to attacks, −2 AC, +2 speed…)
    const fxIn={}, fxBox=el('div',{class:'dmfx'}, ...[['atk','Attack'],['dmg','Damage'],['AC','AC'],['Fort','Fortitude'],['Ref','Reflex'],['Will','Will'],['all','All defences'],['speed','Speed']].map(([k,l])=>{
      const i=el('input',{type:'number',min:-20,max:20,class:'dmnum',placeholder:'0','aria-label':l}); fxIn[k]=i; return el('label',{class:'dmmf'}, el('span',{text:l}), i); }));
    const fxOf=()=>Object.fromEntries(Object.entries(fxIn).map(([k,i])=>[k,+i.value||0]).filter(([,v])=>v));
    const done=(n,du,by,no,fx)=>{ d.close(); this.addCond(e,x,n,du,by,no,fx); };
    // each hero's prepared conditions: one click
    const heroes=e.run.list.filter(y=>y.kind==='hero').map(y=>{ const h=this.hero(y.heroId); return h && h.conds.length ? el('div',{class:'dmcondhero'},
      el('b',{text:y.name}), el('div',{class:'brow wrap'}, ...h.conds.map(k=>el('button',{type:'button',class:'btn small',title:[k.dur,k.src,k.note].filter(Boolean).join(' · '),
        text:k.name+(k.dur?' · '+k.dur.replace(/^until the /,''):''),onclick:()=>done(k.name,k.dur,y.id,k.note||'')})))) : null; }).filter(Boolean);
    put(box,el('datalist',{id:'dmCondList2'}, ...[...CONDITIONS,'Grants combat advantage','Ongoing 5 damage'].map(n=>el('option',{value:n}))),
      ...(heroes.length ? [el('h4',{text:'From a hero'}), ...heroes] : []),
      el('h4',{text:'Any condition'}),
      el('div',{class:'dmmanual'}, el('label',{class:'dmmf'}, el('span',{text:'Condition'}), name), el('label',{class:'dmmf'}, el('span',{text:'Lasts'}), dur),
        el('label',{class:'dmmf'}, el('span',{text:'From'}), from), el('label',{class:'dmmf'}, el('span',{text:'Note'}), note)),
      el('h4',{text:'Changes it makes (optional)'}), el('p',{class:'muted small',text:'Bonuses (+) or penalties (−) that count in its rolls, its defences and its stat block while it lasts.'}), fxBox,
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}),
        el('button',{type:'button',class:'btn primary',text:'Add',onclick:()=>{ const fx=fxOf(); const n=name.value.trim() || (Object.keys(fx).length ? 'Effect' : ''); if(n) done(n,dur.value,from.value,note.value.trim(),fx); }})));
    const d=this.window('Condition on '+x.name, box);
  },

  /* ---------- turns ---------- */
  // the start of the current combatant's turn: conditions that end now, reminders of ongoing damage
  turnStarts(e){
    const x=this.cbt(e,e.run.cur); if(!x) return;
    e.run.notes=e.run.notes.filter(n=>n.kind==='wave');
    for(const y of e.run.list) for(const c of [...y.conds]) if(c.who===x.id && c.edge==='start' && c.armed){ y.conds=y.conds.filter(k=>k!==c); this.runLog(e,`${y.name}: ${c.name} ends (start of ${x.name}'s turn)`); }
    // a monster: its actions come back; used powers with a recharge roll for it (a d6)
    if(x.kind!=='hero'){ x.acts={}; x.turnUsed={};
      for(const k of Object.keys(x.spent||{})){ const need=this.useOf(x,k)==='recharge' && this.rechargeOf(x,k); if(need) e.run.notes.push({id:Play.id(), kind:'recharge', target:x.id, power:k, need}); } }
    for(const c of x.conds){ const m=/ongoing (\d+)\s*([a-z]*)/i.exec(c.name+' '+c.note);
      if(m) e.run.notes.push({id:Play.id(), kind:'ongoing', target:x.id, cond:c.id, amount:+m[1], type:/^(damage)?$/i.test(m[2])?'':m[2]}); }
    if(x.kind==='hero' && x.hp<=0 && !x.dead) e.run.notes.push({id:Play.id(), kind:'death', target:x.id});
    // regeneration (with at least 1 hit point; only the largest counts): from its stat block or a condition ("Regeneration 2")
    if(x.kind==='monster' && x.regen===undefined){ const st=this.monsterStats(x.cat,x.ref); x.regen=st?.regen||0; x.regenNote=st?.regenNote||''; }
    let rg=0, why='';
    if(x.regen && !(/while (it is |the \w+ is )?bloodied/i.test(x.regenNote) && !this.bloodied(x))){ rg=x.regen; why=x.regenNote; }
    for(const c of x.conds){ const m=/regeneration (\d+)/i.exec(c.name+' '+(c.note||'')); if(m && +m[1]>rg){ rg=+m[1]; why=c.name; } }
    if(rg && x.hp>=1 && x.hp<x.max) e.run.notes.push({id:Play.id(), kind:'regen', target:x.id, amount:rg, why});
  },
  // the end of the current combatant's turn: conditions that end now, saving throws
  turnEnds(e){
    const x=this.cbt(e,e.run.cur); if(!x) return [];
    const saves=[];
    for(const y of e.run.list) for(const c of [...y.conds]) if(c.who===x.id && c.edge==='end'){
      if(c.armed){ y.conds=y.conds.filter(k=>k!==c); this.runLog(e,`${y.name}: ${c.name} ends (end of ${x.name}'s turn)`); } else c.armed=true; }
    for(const c of x.conds) if(/save ends/i.test(c.dur) || /save ends/i.test(c.note)) saves.push({id:Play.id(), kind:'save', target:x.id, cond:c.id});
    return saves;
  },
  // a delayed creature whose own initiative count comes up again before it came back: its delayed turn is lost, and it acts
  // now at its old initiative. What it put off when it delayed (saving throws, harmful effects ending) happens first.
  delayLost(e, nx){
    const L=e.run.list.filter(x=>x.joined && !this.out(x) && x.delayed && e.run.round>(x.delayRound||0) && (!nx || this.cmpInit(x,nx,true)<0)).sort((a,b)=>this.cmpInit(a,b,true));
    const x=L[0]; if(!x) return {nx, saves:[]};
    const keep=e.run.cur; e.run.cur=x.id; const saves=this.turnEnds(e); e.run.cur=keep;
    x.delayed=false; delete x.delayRound;
    this.runLog(e, `${x.name} didn't come back before its initiative came up again: the delayed turn is lost`);
    return {nx:x, saves};
  },
  // the next turn. skipEnd: the current one is delaying, so its end of turn doesn't happen now
  advance(e, quiet, skipEnd){
    const ord=this.order(e).filter(x=>!x.delayed || x.id===e.run.cur); if(!ord.length && !e.run.list.some(x=>x.delayed)) return;
    const saves=skipEnd ? [] : this.turnEnds(e);
    let i=ord.findIndex(x=>x.id===e.run.cur);
    // the one whose turn it was has just left the order (defeated, removed): carry on from where it stood
    const was=this.cbt(e,e.run.cur); if(i<0 && was){ i=-1; ord.forEach((y,j)=>{ if(this.cmpInit(y,was,true)<0) i=j; }); }
    let nx=ord[i+1], lost=this.delayLost(e,nx);
    if(lost.nx!==nx){ nx=lost.nx; saves.push(...lost.saves); }
    else if(!nx){      // a new round: waves due now arrive
      e.run.round++; this.runLog(e,'Round '+e.run.round+'.',{mark:'round'});
      const due=e.run.list.filter(x=>!x.joined && !x.later && x.wave<=e.run.round && !e.run.notes.some(n=>n.kind==='wave' && n.ids.includes(x.id)));
      if(due.length){ e.run.notes.push({id:Play.id(), kind:'wave', ids:due.map(x=>x.id)});
        e.run.cur=null; e.run.notes.unshift(...saves); this.runLog(e,'Waiting for the arrivals before the round starts.'); return; }
      nx=this.order(e).filter(x=>!x.delayed)[0];
      lost=this.delayLost(e,nx); nx=lost.nx; saves.push(...lost.saves);
    }
    e.run.cur=nx?.id||null; this.selC=e.run.cur;
    this.turnStarts(e);
    e.run.notes.unshift(...saves);
    this.runLog(e, (nx?.name||'')+"'s turn.", {mark:'turn'});
  },
  nextTurn(e){
    // arrivals still waiting: they roll now, and the round starts
    const w=e.run.notes.find(n=>n.kind==='wave'); if(!e.run.cur && w){ this.waveJoin(e,w,{}); return; }
    e.run.undoDelay=null;
    const before=JSON.parse(JSON.stringify(e.run.list));
    this.advance(e);
    e.run.log[e.run.log.length-1].ops=Play.diff({list:before},{list:JSON.parse(JSON.stringify(e.run.list))});
    this.changed();
  },
  /* Delay (PHB 288, RC 241). Only when its turn is about to start; the start of its turn has already happened.
     At once: effects it put on anyone "until the end of its (next) turn" end (nothing good lasts longer).
     Put off until it acts: its saving throws, and the effects on it that end at the end of its turn (nothing bad ends sooner).
     Back in after any turn: its initiative moves to that spot. Not back before its count comes up again: that turn is lost. */
  delay(e,x){
    const R=e.run;
    if(!x.delayed){
      if(R.cur!==x.id) return;
      const snap={id:x.id, list:JSON.stringify(R.list), notes:JSON.stringify(R.notes), round:R.round};
      this.runDo(e, `${x.name} delays`, ()=>{
        for(const y of R.list) for(const c of [...y.conds]) if(c.who===x.id && c.edge==='end' && c.armed && c.by===x.id){
          y.conds=y.conds.filter(k=>k!==c); this.runLog(e,`${y.name}: ${c.name} ends (${x.name} delays)`); }
        const round=R.round; this.advance(e,true,true);
        x.delayed=true; x.delayRound=round; delete x.initSub;
        snap.next=R.cur; R.undoDelay=snap;
      });
    } else {
      const u=R.undoDelay, cur=this.cbt(e,R.cur);
      // straight back (nothing happened since): as if it never delayed
      if(u?.id===x.id && R.cur===u.next){
        this.runDo(e, `${x.name} doesn't delay after all`, ()=>{ R.list=JSON.parse(u.list); R.notes=JSON.parse(u.notes); R.round=u.round; R.cur=x.id; R.undoDelay=null; });
      } else if(!cur){
        this.runDo(e, `${x.name} comes back into the order`, ()=>{ x.delayed=false; delete x.delayRound; R.undoDelay=null; });
      } else {
        // after the current turn: that turn ends, and the delayed one acts right after it, at its initiative
        this.runDo(e, `${x.name} comes back after ${cur.name}'s turn (initiative ${cur.init})`, ()=>{
          const saves=this.turnEnds(e);
          const same=this.order(e).filter(y=>!y.delayed && y.init===cur.init); same.forEach((y,i)=>{ y.initSub=-2*i; });
          x.init=cur.init; x.initSub=(cur.initSub||0)-1; x.delayed=false; delete x.delayRound;
          R.cur=x.id; R.undoDelay=null;
          e.run.notes=e.run.notes.filter(n=>n.kind==='wave'); e.run.notes.unshift(...saves);
          this.runLog(e, x.name+"'s turn (back from the delay).", {mark:'turn'});
        });
      }
    }
    this.selC=x.id; this.render();
  },
  // one held back at the start ("roll later"): its initiative now, and it joins the order
  joinLater(e,x){
    this.runDo(e, `${x.name} joins the fight`, ()=>{
      this.rollInits([x],{},false); x.joined=true; x.later=false;
      if(!e.run.cur){ e.run.cur=x.id; this.selC=x.id; this.turnStarts(e); }
    });
    this.runLog(e, `${x.name}: initiative ${x.init}`); this.changed();
  },
  waveJoin(e, note, rolls){
    const L=note.ids.map(id=>this.cbt(e,id)).filter(Boolean); let starts=false;
    this.runDo(e, 'Arriving: '+L.map(x=>x.name).join(', '), ()=>{
      this.rollInits(L, rolls||{}, e.run.share); for(const x of L) x.joined=true;
      e.run.notes=e.run.notes.filter(n=>n!==note);
      // the round was waiting for them: it starts now, with whoever is first
      if(!e.run.cur && !e.run.notes.some(n=>n.kind==='wave')){ const lost=this.delayLost(e,this.order(e).filter(x=>!x.delayed)[0]); e.run.cur=lost.nx?.id||null; e.run.notes.unshift(...lost.saves); this.selC=e.run.cur; this.turnStarts(e); starts=true; }
    });
    // after the arrival line, so the log reads in order
    if(starts && e.run.cur){ this.runLog(e,this.cbt(e,e.run.cur).name+"'s turn.",{mark:'turn'}); this.changed(); }
  },
  // a monster's "Saving Throws +2" (the first number; "+4 against charm" is for you to judge); a hero's from the card
  saveBonus(x){
    if(x.kind==='hero') return this.hero(x.heroId)?.card?.saves||0;
    if(x.saves===undefined){ const st=this.monsterStats(x.cat,x.ref); x.saves=st?.saves||0; }
    return x.saves||0;
  },
  rechargeFor(e, note, result){
    const x=this.cbt(e,note.target), d=result ?? Play.die(6), ok=result!=null ? result>=note.need : d>=note.need;
    this.runDo(e, `${x?.name}: ${note.power} ${result!=null ? (ok?'recharges (by hand)':"doesn't recharge (by hand)") : `recharge roll ${d} (needs ${note.need}): ${ok?'recharges':"doesn't recharge"}`}`, ()=>{
      if(ok && x?.spent) delete x.spent[note.power]; e.run.notes=e.run.notes.filter(n=>n!==note); }, {kind:'roll'});
  },
  rollSaveFor(e, note, result){
    const x=this.cbt(e,note.target), c=x?.conds.find(k=>k.id===note.cond); if(!c){ e.run.notes=e.run.notes.filter(n=>n!==note); this.changed(); return; }
    const b=this.saveBonus(x), d=result ?? Play.die(20), r=result!=null ? result : d+b, ok=r>=10;
    this.runDo(e, `${x.name} saving throw against ${c.name}: ${result!=null?(ok?'saved (by hand)':'failed (by hand)'):`${r} (d20 ${d}${b?` ${b<0?'−':'+'} ${Math.abs(b)} saving throw bonus`:''})${ok?', saved':', failed'}`}`, ()=>{
      if(ok) x.conds=x.conds.filter(k=>k!==c); e.run.notes=e.run.notes.filter(n=>n!==note); }, {kind:'save', target:x.id, roll:r});
  },

  /* ---------- the end ---------- */
  endWindow(c,e){
    // a skill challenge gives its XP only when the heroes won it
    const chs=e.threats.filter(t=>t.cat==='challenge').map(t=>{ const ch=this.scFind(c,t.ref), S=e.run.sc?.[t.id]; return {name:ch?.name||t.name, xp:this.threatXP(t,e), won:S?.done==='success', done:S?.done}; });
    const st0=this.encStats(e), st={...st0, total:st0.total-chs.filter(x=>!x.won).reduce((a,x)=>a+x.xp,0)}, allies=st0.allyN||0, n=(c.party.length||1)+allies, each=Math.floor(st.total/n);
    const finish=award=>{
      d.close();
      for(const x of e.run.list) if(x.kind==='hero'){ const h=this.hero(x.heroId); if(h) h.cur={hp:x.hp, temp:0}; }
      (c.logs ||= []).push({id:Play.id(), enc:e.id, name:e.name, kind:'combat', started:e.run.started, ended:Date.now(), rounds:e.run.round, xp:award?st.total:0,
        log:e.run.log.map(l=>({t:l.t, round:l.round, text:l.text, mark:l.mark}))});
      if(award && c.party.length) this.awardXP(st.total,true,allies);
      delete e.run; this.selC=null; this.changed();
    };
    const box=el('div',{class:'dmdmg'},
      el('p',{text:`${st.total.toLocaleString()} XP: ${each.toLocaleString()} for each of the ${n-allies} hero${n-allies===1?'':'es'}${allies?` (${allies} all${allies>1?'ies':'y'} take a share each)`:''}.`}),
      ...chs.map(x=>el('p',{class:'small',text:`${x.name}: ${x.won?`won (${x.xp.toLocaleString()} XP included)`:x.done==='failure'?'lost (no XP)':'not finished (no XP)'}`})),
      el('p',{class:'muted small',text:'The heroes keep their hit points for the next fight (a rest heals them). The encounter\'s log is kept in Logs.'}),
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}),
        el('button',{type:'button',class:'btn',text:'End without XP',onclick:()=>finish(false)}),
        el('button',{type:'button',class:'btn primary',text:'End and award XP',onclick:()=>finish(true)})));
    const d=this.window('End the encounter', box);
  },

  /* ---------- the tracker's screen ---------- */
  tracker(c,e){
    const R=e.run, ord=this.order(e), cur=R.cur; this._logFor=e;
    const chs=e.threats.filter(t=>t.cat==='challenge'), selSC=String(this.selC||'').startsWith('sc:') && chs.find(t=>'sc:'+t.id===this.selC);
    if(!selSC && (!this.selC || !this.cbt(e,this.selC))) this.selC=cur || (chs[0] ? 'sc:'+chs[0].id : null);
    const st=this.encStats(e), n=(c.party.length||1)+(st.allyN||0);
    const hpTxt=x=>x.max ? `${x.hp} / ${x.max}` : '—';
    const row=x=>{
      const bloodied=x.max && x.hp<=x.max/2 && x.hp>0, down=x.kind==='hero' && x.hp<=0;
      const chips=x.conds.map(k=>el('span',{class:'dmchip',title:[k.dur,k.byName?'from '+k.byName:'',k.note].filter(Boolean).join(' · ')}, k.name+(k.note?' '+k.note:''),
        el('button',{type:'button',class:'x',text:'×','aria-label':'Remove '+k.name,onclick:ev=>{ ev.stopPropagation(); this.dropCond(e,x,k); }})));
      const death=down ? el('span',{class:'dmdeath',title:'Failed death saving throws'}, ...[1,2,3].map(i=>el('button',{type:'button',class:'dot'+((x.deathFails||0)>=i?' on':''),'aria-label':'Failed death save '+i,
        onclick:ev=>{ ev.stopPropagation(); this.runDo(e, `${x.name}: ${(x.deathFails||0)>=i?i-1:i} failed death saves`, ()=>{ x.deathFails=(x.deathFails||0)>=i?i-1:i; x.dead=x.deathFails>=3; }); }})),
        x.dead ? el('b',{class:'dmdead',text:' Dead'}) : null) : null;
      return el('tr',{class:'dmcrow'+(x.id===cur?' cur':'')+(x.id===this.selC?' sel':'')+(this.out(x)?' out':'')+(x.side==='party'?' hero':x.side==='ally'?' ally':''),
        onclick:()=>{ this.selC=x.id; this.render(); }, oncontextmenu:ev=>this.cbtMenu(ev,e,x)},
        el('td',{class:'dmturn',text:x.id===cur?'▶':''}),
        el('td',{}, el('span',{class:'dmcname'}, x.name, x.invisible ? el('span',{class:'muted small',title:'The heroes can\'t see it',text:' (unseen)'}) : null), death, chips.length ? el('div',{class:'dmchips'}, ...chips) : null),
        x.later && !x.joined ? el('td',{class:'num'}, el('button',{type:'button',class:'btn small',text:'Roll',title:'Roll its initiative: it joins the order',onclick:ev=>{ ev.stopPropagation(); this.joinLater(e,x); }}))
          : el('td',{class:'num',text:x.noInit?'—':x.delayed?'('+x.init+')':(x.init??'—')}),
        el('td',{class:'num dmhp'+(bloodied?' bloodied':'')+(x.hp<=0?' zero':'')}, x.kind!=='hero'&&this.out(x) ? 'down' : hpTxt(x), x.temp ? el('span',{class:'dmtemp',text:' +'+x.temp}) : null),
        (x.kind==='trap'||x.kind==='terrain') ? el('td',{}) : (()=>{ const auto=!x.ca && this.caFrom(x,true);
          return el('td',{class:'dmca',title:x.ca?'Grants combat advantage: attacks against it get +2':auto?'From a condition: '+auto.replace(/^combat advantage \(|\)$/g,'')+(/prone/.test(auto)?' (melee attacks only)':''):'Grants combat advantage (attacks against it get +2)',onclick:ev=>ev.stopPropagation()},
            el('input',{type:'checkbox',checked:!!x.ca,'aria-label':'Grants combat advantage: '+x.name,onchange:ev=>{ const v=ev.target.checked; this.runDo(e, `${x.name} ${v?'grants':'no longer grants'} combat advantage`, ()=>{ x.ca=v; }); }}),
            auto ? el('span',{class:'dmcaauto',text:'auto'}) : null); })(),
        (x.kind==='trap'||x.kind==='terrain') ? el('td',{}) : el('td',{class:'dmact'}, el('button',{type:'button',class:'tiny dmg',text:'−',title:'Damage',onclick:ev=>{ ev.stopPropagation(); this.damageWindow(e,x); }}),
          el('button',{type:'button',class:'tiny heal',text:'+',title:'Heal',onclick:ev=>{ ev.stopPropagation(); this.healWindow(e,x); }})));
    };
    const group=(title,L)=>L.length ? [el('tr',{class:'dmgrp'}, el('td',{colspan:6,text:title})), ...L.map(row)] : [];
    // creatures in the order; traps, hazards and terrain in their own sections (a trap with initiative shows it, and Next turn comes to it there)
    const isThing=x=>x.kind==='trap' || x.kind==='terrain';
    const fighting=ord.filter(x=>!x.delayed && !isThing(x)), delayed=ord.filter(x=>x.delayed && !isThing(x));
    const later=R.list.filter(x=>!x.joined && x.later && !isThing(x));
    const waiting=R.list.filter(x=>!x.joined && !x.later && !isThing(x)).sort((a,b)=>a.wave-b.wave), defeated=R.list.filter(x=>x.joined && this.out(x) && !isThing(x));
    const traps=R.list.filter(x=>x.kind==='trap').sort((a,b)=>(a.noInit-b.noInit) || this.cmpInit(a,b,true)), terrain=R.list.filter(x=>x.kind==='terrain');
    const scRow=t=>{ const ch=this.scFind(c,t.ref), S=this.scState(e,t);
      return el('tr',{class:'dmcrow scrow2'+(this.selC==='sc:'+t.id?' sel':'')+(S.done?' out':''),onclick:()=>{ this.selC='sc:'+t.id; this.render(); }},
        el('td',{class:'dmturn'}), el('td',{}, el('span',{class:'dmcname',text:ch?.name||t.name}), S.done ? el('span',{class:'small '+(S.done==='success'?'scwin':'sclose'),text:S.done==='success'?(ch?.open?' · Finished':' · Victory'):(ch?.open?' · Ended':' · Defeat')}) : null),
        el('td',{class:'num',text:'—'}), el('td',{class:'num small',colspan:3,text:ch?this.scCount(ch,S,this.scHeroes(e)):''})); };
    // reminders: saving throws, ongoing damage, a hero dying, a wave arriving
    const notes=R.notes.map(nt=>{
      const x=this.cbt(e,nt.target), k=x?.conds.find(c=>c.id===nt.cond);
      if(nt.kind==='save' && x && k) return el('div',{class:'dmnote'}, el('span',{text:`${x.name}: saving throw against ${k.name}`}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Roll',onclick:()=>this.rollSaveFor(e,nt)}), el('button',{type:'button',class:'btn small',text:'Saved',onclick:()=>this.rollSaveFor(e,nt,10)}),
        el('button',{type:'button',class:'btn small',text:'Failed',onclick:()=>this.rollSaveFor(e,nt,1)}));
      if(nt.kind==='regen' && x) return el('div',{class:'dmnote'}, el('span',{text:`${x.name}: regeneration ${nt.amount}`}), nt.why ? el('span',{class:'muted small',text:' ('+nt.why+')'}) : null, el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Apply',onclick:()=>{ e.run.notes=e.run.notes.filter(n=>n!==nt); this.heal(e,x,nt.amount); }}),
        el('button',{type:'button',class:'btn small',text:'Skip',title:'It does not regenerate this turn',onclick:()=>{ e.run.notes=e.run.notes.filter(n=>n!==nt); this.runLog(e,`${x.name}: no regeneration this turn`); this.changed(); }}));
      if(nt.kind==='ongoing' && x) return el('div',{class:'dmnote'}, el('span',{text:`${x.name}: ongoing ${nt.amount}${nt.type?' '+nt.type:''} damage`}),
        (()=>{ const d=this.damageFor(x,nt.amount,nt.type,false); return d.why.length ? el('span',{class:'muted small',text:` → ${d.n} (${d.why.join(', ')})`}) : null; })(), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Apply',onclick:()=>{ R.notes=R.notes.filter(n=>n!==nt); this.hurt(e,x,nt.amount,nt.type?nt.type[0].toUpperCase()+nt.type.slice(1):'',false); }}),
        el('button',{type:'button',class:'btn small',text:'Skip',onclick:()=>{ R.notes=R.notes.filter(n=>n!==nt); this.changed(); }}));
      if(nt.kind==='recharge' && x) return el('div',{class:'dmnote'}, el('span',{text:`${x.name}: does ${nt.power} recharge? (${nt.need}${nt.need<6?' or higher':''} on a d6)`}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Roll',onclick:()=>this.rechargeFor(e,nt)}), el('button',{type:'button',class:'btn small',text:'Recharged',onclick:()=>this.rechargeFor(e,nt,6)}),
        el('button',{type:'button',class:'btn small',text:'Not yet',onclick:()=>this.rechargeFor(e,nt,0)}));
      if(nt.kind==='death' && x) return el('div',{class:'dmnote'}, el('span',{text:`${x.name} is dying: death saving throw (under 10 fails; 20 spends a healing surge)`}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Done',onclick:()=>{ R.notes=R.notes.filter(n=>n!==nt); this.changed(); }}));
      if(nt.kind==='wave'){ const L=nt.ids.map(id=>this.cbt(e,id)).filter(Boolean), rolls={};
        const ins=L.map(y=>{ const i=el('input',{type:'number',min:1,max:40,class:'dmnum',placeholder:'d20','aria-label':'Initiative roll of '+y.name,onchange:()=>{ rolls[y.id]=i.value===''?undefined:+i.value; }}); return el('label',{class:'small'}, y.name+' ', i); });
        return el('div',{class:'dmnote wave'}, el('b',{text:'Arriving now: '+L.map(y=>y.name).join(', ')}), el('div',{class:'brow wrap'}, ...ins),
          el('div',{class:'brow'}, el('button',{type:'button',class:'btn small primary',text:'Roll initiative (empty ones)',onclick:()=>this.waveJoin(e,nt,rolls)}))); }
      return null;
    }).filter(Boolean);
    const sel=this.cbt(e,this.selC);
    const main=el('div',{class:'dmencmain'},
      el('div',{class:'dmencbar'}, el('button',{type:'button',class:'btn small',text:'← Encounters',title:'The fight is kept: come back to continue it',onclick:()=>{ this.enc=null; this.render(); }}),
        el('h2',{class:'dmtitle',text:e.name}), el('span',{class:'dmround',text:'Round '+R.round}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn small',text:'Information',onclick:()=>this.infoWindow(this.encParty(e).level)}),
        el('button',{type:'button',class:'btn small',text:'End encounter',onclick:()=>this.endWindow(c,e)})),
      el('div',{class:'brow'}, el('button',{type:'button',class:'btn primary',text:'Next turn',onclick:()=>this.nextTurn(e)}),
        (()=>{ const s=this.cbt(e,this.selC), who=s?.delayed ? s : this.cbt(e,cur); if(!who) return null;
          const undo=who.delayed && R.undoDelay?.id===who.id && R.cur===R.undoDelay.next, curX=this.cbt(e,cur);
          return el('button',{type:'button',class:'btn'+(who.delayed?' on':''),text:!who.delayed?'Delay':undo?'Undo delay: '+who.name:curX?`${who.name} acts after ${curX.name}`:'Back: '+who.name,
            title:!who.delayed?`${who.name} waits to act later this round (its sustained and helpful end-of-turn effects end now; saves wait)`:undo?'As if it never delayed':curX?`Ends ${curX.name}'s turn; ${who.name} takes its delayed turn there and its initiative moves to that spot`:'',onclick:()=>this.delay(e,who)}); })(),
        el('span',{class:'grow'}), el('span',{class:'muted small',text:`${st.total.toLocaleString()} XP (${Math.floor(st.total/n).toLocaleString()} each) · encounter level ${st.level}`})),
      notes.length ? el('div',{class:'dmnotes2'}, ...notes) : null,
      el('table',{class:'dmthreats dmctable'}, el('tr',{}, el('th',{}), el('th',{text:'Name'}), el('th',{class:'num',text:'Init'}), el('th',{class:'num',text:'HP'}), el('th',{class:'dmca',text:'CA',title:'Grants combat advantage'}), el('th',{})),
        ...group('Combatants',fighting), ...group('Delayed',delayed), ...group('Initiative not rolled yet',later), ...[...new Set(waiting.map(x=>x.wave))].flatMap(w=>group('Arriving in round '+w,waiting.filter(x=>x.wave===w))), ...group('Defeated',defeated),
        ...group('Traps / Hazards',traps), ...group('Terrain',terrain),
        ...(chs.length ? [el('tr',{class:'dmgrp'}, el('td',{colspan:6,text:'Skill Challenges'})), ...chs.map(scRow)] : [])),
      el('p',{class:'muted small',text:'Click a name for its details; right-click for conditions, Delay and more.'}));
    const scT=String(this.selC||'').startsWith('sc:') && chs.find(t=>'sc:'+t.id===this.selC);
    return el('div',{class:'dmencgrid wideside'}, main, scT ? this.scRunPanel(c,e,scT) : this.cbtPanel(e,sel));
  },
  // the fight's log, like the character sheet's: a button bottom left, the panel above it, oldest at the top
  // the dice, as on the character sheet (bottom right): the rolls go to the fight's log
  placeFightDice(root, e){
    const btn=el('button',{type:'button',class:'dock dockdice'+(this.diceOpen?' on':''),title:this.diceOpen?'Close the dice':'Dice','aria-label':'Dice','aria-expanded':String(!!this.diceOpen),
      onclick:()=>{ this.diceOpen=!this.diceOpen; this.render(); }}, dieSvg(20,null));
    // as far from the page's scroll bar as on the sheet
    const pg=root.querySelector('.dmencgrid > .dmcpanel') || root.querySelector('.dmpage'), r=pg?.getBoundingClientRect();
    if(r && r.width) root.style.setProperty('--dockright',Math.max(16,window.innerWidth-r.right+(pg.offsetWidth-pg.clientWidth)+16)+'px');
    root.append(btn); if(!this.diceOpen) return;
    this.diceN ||= 1;
    const n=el('b',{class:'dicen',text:this.diceN});
    const step=d=>el('button',{type:'button',class:'btn small',text:d>0?'+':'−','aria-label':d>0?'One more die':'One die fewer',onclick:()=>{ this.diceN=Math.max(1,Math.min(20,this.diceN+d)); n.textContent=this.diceN; }});
    const last=this.diceLastE?.enc===e.id ? this.diceLastE.r : null;
    root.append(el('div',{class:'dockpanel dicepanel',role:'dialog','aria-label':'Dice'},
      el('div',{class:'dicegrid'}, ...[4,6,8,10,12,20,100].map(sz=>el('button',{type:'button',class:'diebtn',title:'Roll '+(this.diceN>1?this.diceN:'')+'d'+sz,'aria-label':'Roll '+(this.diceN>1?this.diceN:'')+'d'+sz,
        onclick:()=>{ const r=Play.roll((this.diceN>1?this.diceN:'')+'d'+sz,[{n:this.diceN,s:sz}]); this.diceLastE={enc:e.id, r};
          this.runLog(e, `Dice: ${r.label} = ${r.total}${r.dice[0].r.length>1?' ('+r.dice[0].r.join(' + ')+')':''}`, {kind:'roll'}); this.changed(); }}, dieSvg(sz,String(sz))))),
      el('div',{class:'dicerow'}, el('span',{class:'muted small',text:'How many'}), step(-1), n, step(1)),
      last ? el('div',{class:'dicelast'}, el('span',{class:'muted small',text:last.label+': '}), el('b',{class:'dicetotal',text:last.total}),
        last.dice[0].r.length>1 ? el('span',{class:'muted small',text:'  ('+last.dice[0].r.join(' + ')+')'}) : null) : null));
  },
  placeFightLog(root, e, keep){
    const btn=el('button',{type:'button',class:'dock docklog'+(this.logOpen?' on':''),title:this.logOpen?'Close the log':'Log: what happened in this fight','aria-expanded':String(!!this.logOpen),
      onclick:()=>{ this.logOpen=!this.logOpen; this._logSeen=null; this.render(); }}, el('span',{class:'docklogicon',text:'☰'}), el('span',{text:'Log'}));
    root.append(btn); if(!this.logOpen) return;
    const log=e.run.log, list=el('div',{class:'loglist'}); let round=null;
    for(const l of log){
      if(l.round!=null && l.round!==round){ round=l.round; list.append(el('div',{class:'logday',text:'Round '+round})); }
      if(l.mark==='round' && !/starts/.test(l.text)) continue;        // "Round 2." is the heading above
      const time=new Date(l.t).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
      const del=el('button',{type:'button',class:'logdel',title:'Remove this line from the log (it doesn\'t undo what happened)','aria-label':'Remove this line',text:'×',onclick:()=>{
        e.run.log=e.run.log.filter(x=>x!==l); this._keepLog=true; this.changed(); }});
      // a turn's start can be gone back to (click twice: it undoes everything after it)
      const back=l.snap && log[log.length-1]!==l ? el('button',{type:'button',class:'logback',title:'Go back to the start of this turn (everything after it is undone)','aria-label':'Go back to here',text:'↶',onclick:()=>{
        if(!back.dataset.sure){ back.dataset.sure='1'; back.textContent='Go back here?'; back.classList.add('sure'); setTimeout(()=>{ if(back.isConnected){ delete back.dataset.sure; back.textContent='↶'; back.classList.remove('sure'); } },4000); return; }
        this.rewind(e,l); }}) : null;
      list.append(el('div',{class:'logrow'+(l.mark==='turn'?' turn':'')+(l.kind==='roll'?' roll':'')}, el('span',{class:'logtime',text:time}), el('span',{class:'logtext',text:l.text}), back, del));
    }
    if(!log.length) list.append(el('p',{class:'muted small',text:'Nothing yet. Everything that happens in the fight (turns, damage, healing, conditions, saving throws, delays) is written here.'}));
    const clear=el('button',{type:'button',class:'btn small',text:'Clear log',disabled:!log.length,onclick:()=>{
      if(!clear.dataset.sure){ clear.dataset.sure='1'; clear.textContent='Click again to clear'; clear.classList.add('danger'); setTimeout(()=>{ if(clear.isConnected){ delete clear.dataset.sure; clear.textContent='Clear log'; clear.classList.remove('danger'); } },4000); return; }
      e.run.log=[]; this.changed(); }});
    root.append(el('div',{class:'dockpanel logpanel',role:'dialog','aria-label':'Log'},
      el('div',{class:'loghead'}, el('b',{text:'Log'}), el('span',{class:'muted small',text:' '+e.name}), el('span',{class:'grow'}), clear), list));
    // stays where it was when a line is deleted; goes to the bottom when something new is added
    const n=log.length, grew=n>(this._logSeen??-1);
    list.scrollTop=(grew || keep==null) && !this._keepLog ? list.scrollHeight : (keep??0);
    this._logSeen=n; this._keepLog=false;
  },
  /* ---------- a monster's rolls: buttons in its stat block, its targets, the result under the power ---------- */
  // who it attacks: its foes first; kept per monster
  // a readied action: a reminder among its conditions; gone at the start of its next turn if not used
  readyBox(e,x){
    const c=x.conds.find(k=>k.name==='Readied action');
    return el('label',{class:'dmmod'+(c?' on':''),title:'It has readied an action (write the trigger in the note). Untick it when it is used; it ends by itself at the start of its next turn.'},
      el('input',{type:'checkbox',checked:!!c,onchange:ev=>{ if(ev.target.checked){ this.addCond(e,x,'Readied action','until the start of its next turn',null,''); }
        else this.runDo(e,`${x.name}: readied action used or dropped`,()=>{ x.conds=x.conds.filter(k=>k.name!=='Readied action'); }); }}), ' Readied action');
  },
  targetsRow(e,x){
    const T=((this.tgts||={})[x.id] ||= []), foe=y=>(y.side==='enemy')!==(x.side==='enemy');
    const L=e.run.list.filter(y=>y.joined && !this.out(y) && y.id!==x.id && y.kind!=='trap' && y.kind!=='terrain').sort((a,b)=>(foe(b)-foe(a)) || this.cmpInit(a,b,true));
    for(const id of [...T]) if(!L.some(y=>y.id===id)) T.splice(T.indexOf(id),1);
    return el('div',{class:'dmtgts'}, el('span',{class:'muted small',text:'Targets'}),
      ...L.map(y=>el('button',{type:'button',class:'dmtgt'+(T.includes(y.id)?' on':'')+(foe(y)?'':' friend'),'aria-pressed':String(T.includes(y.id)),
        title:y.defs?.AC!=null ? `AC ${y.defs.AC}, Fortitude ${y.defs.Fort}, Reflex ${y.defs.Ref}, Will ${y.defs.Will}` : '',
        text:y.name,onclick:()=>{ const i=T.indexOf(y.id); if(i<0) T.push(y.id); else T.splice(i,1); this.render(); }})),
      T.length ? el('button',{type:'button',class:'tiny',text:'Clear',onclick:()=>{ T.length=0; this.render(); }}) : null,
      this.readyBox(e,x),
      el('label',{class:'dmmod'+(x.hasCA?' on':''),title:'It has combat advantage against its targets (flanking, unseen…): +2 to its attacks, until you untick it'},
        el('input',{type:'checkbox',checked:!!x.hasCA,onchange:ev=>{ const v=ev.target.checked; this.runDo(e, `${x.name} ${v?'has':'no longer has'} combat advantage`, ()=>{ x.hasCA=v; }); }}), ' Has combat advantage'));
  },
  // the numbers in the stat block become buttons: attacks (+6 vs. AC), damage (1d8 + 5, "plus 1d6 thunder" rolled with it),
  // skills, Perception, ability checks. Each power's heading gets its use (Encounter, Recharge: used or not) and, for traits
  // and powers that give a bonus (+2 to AC, combat advantage, +1 to the next attack and 5 extra damage), a check mark.
  rollify(e,x,sb){
    const kinds=new Set([...this.damageTypes().map(t=>t.toLowerCase()),'extra']);
    const paras=[...sb.querySelectorAll('p')], orig=new Map(paras.map(q=>[q,q.textContent]));
    // the Hit text of an attack: the rest of its own paragraph (older stat blocks), or the "Hit:" line below it
    const hitText=(p,m0)=>{ const own=orig.get(p)||'', i=own.indexOf(m0), after=i>=0 ? own.slice(i+m0.length) : '';
      for(let q=p?.nextElementSibling; q && q.tagName!=='H2' && !q.matches('p.flavor.alt'); q=q.nextElementSibling){ if(q.tagName!=='P') continue; const t=orig.get(q)||q.textContent;
        if(/^\s*Hit:/i.test(t)) return t.replace(/^\s*Hit:/i,''); if(/^\s*Attack/i.test(t)) break; }
      return after; };
    // "Miss: half damage" in the attack's own paragraph or the lines below it
    const missHalf=p=>{ let t=orig.get(p)||''; for(let q=p?.nextElementSibling; q && q.tagName!=='H2' && !q.matches('p.flavor.alt'); q=q.nextElementSibling) if(q.tagName==='P') t+=' '+(orig.get(q)||''); return /Miss:?\s*Half damage/i.test(t); };
    const heads=new Map();            // a power's heading → what it is (name, action, use, keywords, bonuses)
    const headOf=p=>{ let q=p; while(q && !q.matches('p.flavor.alt') && q.tagName!=='H2' && q.tagName!=='H1') q=q.previousElementSibling; return q?.matches?.('p.flavor.alt') ? q : null; };
    const infoOf=p=>{ const h=headOf(p); if(!h) return {name:'Attack'}; if(!heads.has(h)) heads.set(h,this.powerInfo(h)); return heads.get(h); };
    const btn=(text,title,fn)=>el('button',{type:'button',class:'dmroll',title,onclick:ev=>{ ev.stopPropagation(); fn(); }}, dieSvg(20,null), text);
    const dmgRe=/\b(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)((?:\s+[a-z]+,?)*?)\s+damage\b/gi;
    const typeOf=w=>{ const words=w.toLowerCase().split(/[\s,]+/).filter(v=>v && v!=='and' && v!=='or'); if(words.some(v=>!kinds.has(v))) return null;
      return words.filter(v=>v!=='extra').map(v=>v[0].toUpperCase()+v.slice(1)).join(' and '); };
    // the damage in a text: its first roll, with "plus 1d6 thunder damage" after it
    const partsIn=t=>{ dmgRe.lastIndex=0;
      for(const m of String(t).matchAll(dmgRe)){ const type=typeOf(m[2]); if(type==null || /ongoing\s*$/i.test(t.slice(0,m.index))) continue;
        const parts=[{expr:m[1], type}], pm=/^\s*plus\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)((?:\s+[a-z]+,?)*?)\s+damage\b/i.exec(t.slice(m.index+m[0].length));
        if(pm && typeOf(pm[2])!=null) parts.push({expr:pm[1], type:typeOf(pm[2])}); return parts; }
      return null; };
    // what changes its rolls right now, next to the buttons (+1 Infernal Wrath, −2 prone; +5 damage, weakened)
    const caMod=Object.entries(x.mods||{}).find(([,M])=>M.ca), am=[...this.atkMods(x), ...(x.hasCA?[[2,'combat advantage']]:caMod?[[2,'combat advantage ('+caMod[0]+')']]:[])], xd=Object.entries(x.mods||{}).filter(([,M])=>M.dmg), weak=this.hasCond(x,'weakened');
    const tagEl=t=>el('span',{class:'dmlivetag',text:t});
    const atkTag=b=>{ if(!am.length) return b; const f=document.createDocumentFragment(); f.append(b, tagEl(am.map(([v,w])=>`${v<0?'−':'+'}${Math.abs(v)} ${w}`).join(', '))); return f; };
    const dmgTag=b=>{ const t=[...xd.map(([n,M])=>`+${M.dmg} ${n}`), ...x.conds.filter(c=>c.fx?.dmg).map(c=>`${c.fx.dmg>0?'+':'−'}${Math.abs(c.fx.dmg)} ${c.name}`), weak?'half: weakened':''].filter(Boolean); if(!t.length) return b; const f=document.createDocumentFragment(); f.append(b, tagEl(t.join(', '))); return f; };
    const walk=document.createTreeWalker(sb, NodeFilter.SHOW_TEXT), nodes=[];
    while(walk.nextNode()) if(!walk.currentNode.parentElement.closest('h1')) nodes.push(walk.currentNode);
    for(const n of nodes){
      const p=n.parentElement.closest('p'), pi=paras.indexOf(p), prevB=(n.previousSibling?.nodeName==='B' ? n.previousSibling.textContent.trim() : '');
      const text=n.textContent, cands=[], prevT=(n.previousSibling?.textContent||'').trim();
      const add=(i,len,b)=>cands.push({i,len,b});
      // attacks; "(+11 against a bloodied target)" right after is used against a bloodied target
      for(const m of text.matchAll(/([+-]\d+)\s+vs\.?\s+(AC|Fortitude|Reflex|Will)\b/g)){
        const alt=/^;?\s*\(\+(\d+) against a bloodied (?:target|enemy|creature)\)/i.exec(text.slice(m.index+m[0].length));
        const hit=hitText(p,m[0]), o={bonus:+m[1], alt:alt?+alt[1]:null, def:m[2], pi, hit, parts:partsIn(hit), missHalf:missHalf(p)};
        add(m.index, m[0].length, atkTag(btn(m[0]+(alt?' / +'+alt[1]:''),o.parts?'Roll the attack and its damage against the targets':'Roll the attack against the targets',()=>this.monAttack(e,x,infoOf(p),o)))); }
      // damage: dice (or a number) followed only by damage types, then "damage"; not ongoing damage. "… plus 1d6 thunder damage" goes with it.
      dmgRe.lastIndex=0;
      for(const m of text.matchAll(dmgRe)){
        const type=typeOf(m[2]); if(type==null || /ongoing\s*$/i.test(text.slice(0,m.index)) || /plus\s*$/i.test(text.slice(0,m.index))) continue;
        const parts=[{expr:m[1], type}]; let end=m.index+m[1].length;
        const rest=text.slice(m.index+m[0].length), pm=/^\s*plus\s+(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)((?:\s+[a-z]+,?)*?)\s+damage\b/i.exec(rest);
        if(pm && typeOf(pm[2])!=null){ parts.push({expr:pm[1], type:typeOf(pm[2])}); end=m.index+m[0].length+pm[0].length; }
        const label=parts.length>1 ? text.slice(m.index,end) : m[1];
        add(m.index, end-m.index, dmgTag(btn(label,'Roll the damage',()=>this.monDamage(e,x,infoOf(p),parts,pi)))); }
      // checks: skills (named in the text or just before it, as a link), ability scores' modifiers
      for(const m of text.matchAll(/([A-Z][a-z]+)?(\s*)([+-]\d+)\b/g)){ const name=m[1] || (m.index===0 || !text.slice(0,m.index).trim() ? prevT : '');
        if(MON_SKILLS.has(name)) add(m.index+(m[1]||'').length+m[2].length, m[3].length, btn(m[3],name+' check',()=>this.monCheck(e,x,name,+m[3]))); }
      const ab={Str:'Strength',Dex:'Dexterity',Con:'Constitution',Int:'Intelligence',Wis:'Wisdom',Cha:'Charisma'}[prevB];
      if(ab){ const m=/\((\+?-?\d+)\)/.exec(text); if(m) add(m.index, m[0].length, btn(m[0],ab+' check',()=>this.monCheck(e,x,ab,+m[1]))); }
      cands.sort((a,b)=>a.i-b.i); const bits=[]; let last=0;
      for(const c of cands) if(c.i>=last){ bits.push(text.slice(last,c.i), c.b); last=c.i+c.len; }
      if(!bits.length) continue;
      bits.push(text.slice(last)); n.replaceWith(...bits.filter(b=>b!==''));
    }
    // every power's and trait's heading: its use, and a check mark for its bonus
    for(const h of sb.querySelectorAll('p.flavor.alt')){
      if(!h.querySelector('b') || h.querySelector('.statcols')) continue;
      const I=heads.get(h)||this.powerInfo(h); heads.set(h,I);
      const tools=el('span',{class:'dmptools'});
      if(I.use){ const sp=(x.spent||{})[I.name];
        tools.append(el('button',{type:'button',class:'dmused'+(sp?' on':''),title:sp?'Used: click when it is back':'Click to mark it used',
          text:sp ? (I.use==='recharge'?`Used · recharges on ${I.recharge}${I.recharge<6?'+':''}`:I.use==='bloodied'?'Used · back when first bloodied':'Used') : (I.use==='recharge'?`Recharge ${I.recharge}${I.recharge<6?'+':''}`:I.use==='bloodied'?'Recharges when bloodied':I.use==='daily'?'Daily':'Encounter'),
          onclick:ev=>{ ev.stopPropagation(); this.runDo(e, `${x.name}: ${I.name} ${sp?'can be used again':'used'}`, ()=>{ const S=(x.spent ||= {}); if(sp) delete S[I.name]; else S[I.name]=1; }); }})); }
      if(I.mod){ const on=!!(x.mods||{})[I.name];
        tools.append(el('label',{class:'dmmod'+(on?' on':''),title:I.mod.text+(I.mod.once?' (gone after its next attack roll)':' (until you untick it)')},
          el('input',{type:'checkbox',checked:on,onchange:ev=>{ const v=ev.target.checked; this.runDo(e, `${x.name}: ${I.name} ${v?'on':'off'} (${I.mod.text})`, ()=>{
            const M=(x.mods ||= {}); if(v){ M[I.name]={...I.mod}; if(I.act || I.use) this.usePower(e,x,I); } else delete M[I.name]; }); }}), ' '+I.mod.text)); }
      if(tools.childNodes.length) h.append(tools);
    }
    this.liveStats(e,x,sb);
    // the last roll of this monster: under the power it came from
    const R=this.lastRoll; if(R && R.by===x.id && R.enc===e.id){ const box=this.rollBox(e,x,R), p=paras[R.pi]; if(p && sb.contains(p)) p.after(box); else sb.prepend(box); }
  },
  // the stat block as it is now in the fight: hit points, defences and speed as changed, action points left, conditions
  liveStats(e,x,sb){
    const top=sb.querySelector('p.flavor'); if(!top) return;
    const D={AC:'AC',Fortitude:'Fort',Reflex:'Ref',Will:'Will'}, sign=v=>(v<0?'−':'+')+Math.abs(v);
    for(const b of [...top.querySelectorAll('b')]){
      const label=b.textContent.trim(), n=b.nextSibling; if(!n || n.nodeType!==3) continue;
      const m=/^(\s*)(\d+)/.exec(n.textContent); if(!m) continue;
      const base=+m[2]; let now=null, why='', strike=true, cls='';
      if(label==='HP'){ now=`${x.hp} / ${x.max||base}`+(x.temp?` (+${x.temp} temporary)`:''); strike=false; cls=this.bloodied(x)?' bloodied':x.hp<=0?' zero':''; }
      else if(D[label]){ const ms=this.defMods(x,D[label]); if(ms.length){ now=String(this.defOf(x,D[label])); why=ms.map(([v,w])=>sign(v)+' '+w).join(', '); } }
      else if(label==='Speed'){ const stop=['immobilized','restrained','grabbed'].find(c=>this.hasCond(x,c)), slow=this.hasCond(x,'slowed') && base>2;
        const fx=x.conds.filter(c=>c.fx?.speed), plus=fx.reduce((a,c)=>a+c.fx.speed,0);
        if(stop){ now='0'; why=stop; } else if(slow){ now='2'; why='slowed'; } else if(plus){ now=String(Math.max(0,base+plus)); why=fx.map(c=>`${c.fx.speed>0?'+':'−'}${Math.abs(c.fx.speed)} ${c.name}`).join(', '); } }
      else if(/^Action Points?$/.test(label) && (x.ap??base)!==base){ now=`${x.ap} of ${base}`; strike=false; why='spent'; }
      if(now==null) continue;
      n.textContent=n.textContent.slice(m[0].length);
      n.before(m[1], strike ? el('s',{class:'dmold',text:base}) : '', strike?' ':'', el('span',{class:'dmlive'+cls,title:why,text:now}), why && strike ? el('span',{class:'dmlivetag',text:why}) : '');
    }
    if(x.conds.length){ const h=sb.querySelector('h1');
      const line=el('div',{class:'dmnowconds'}, el('b',{text:'Now: '}), x.conds.map(k=>k.name+(k.dur?' ('+k.dur+')':'')).join(' · '));
      if(h) h.after(line); else sb.prepend(line); }
  },
  // what a power heading says: its name, the action it takes (from the section it is in), how often, its keywords,
  // and the bonus its text gives (for the check mark)
  powerInfo(h){
    let q=h.previousElementSibling; while(q && q.tagName!=='H2') q=q.previousElementSibling;
    const sec=(q?.textContent||'').toLowerCase(), ht=h.textContent, name=(h.querySelector('b')?.textContent||'').trim();
    const body=[]; for(let n=h.nextElementSibling; n && n.tagName==='P' && !n.matches('p.flavor.alt'); n=n.nextElementSibling) body.push(n.textContent);
    const all=ht+' '+body.join(' ');
    const act=/standard/.test(sec)?'standard' : /move/.test(sec)?'move' : /minor/.test(sec)?'minor' : /immediate (interrupt|reaction)/i.test(all)?'immediate' : '';
    const dice={'⚀':1,'⚁':2,'⚂':3,'⚃':4,'⚄':5,'⚅':6}, rc=/recharge(?!s when)\s*([⚀-⚅\d\s]+)/i.exec(ht);
    const recharge=rc ? Math.min(...[...rc[1]].map(c=>dice[c]||+c).filter(v=>v>=1&&v<=6)) : Infinity;
    const use=/recharges? when first bloodied/i.test(ht)?'bloodied' : isFinite(recharge)?'recharge' : /\bdaily\b/i.test(ht)?'daily' : /\bencounter\b/i.test(ht)?'encounter' : '';
    const kw=new Set((ht.match(/\b(charm|fear|illusion|poison|sleep|gaze)\b/gi)||[]).map(w=>w.toLowerCase()));
    // the bonus: attack (+N or combat advantage), defences, extra damage; "next attack" means once
    const b=body.join(' '); let mod=null;
    const atk=/\+(\d+)\s+(?:\w+\s+)?bonus to (?:its |his |her |their |the )?(?:next )?attack rolls?/i.exec(b), ca=/\bgains? combat advantage\b/i.test(b);
    const def=/\+(\d+)\s+(?:\w+\s+)?bonus to (AC|all defenses|Fortitude|Reflex|Will)\b/i.exec(b), xd=/\b(\d+d\d+|\d+) extra damage\b/i.exec(b);
    if(atk||ca||def||(xd && (atk||ca))){
      mod={atk:atk?+atk[1]:0, ca, def:def?{k:{'ac':'AC','all defenses':'all','fortitude':'Fort','reflex':'Ref','will':'Will'}[def[2].toLowerCase()], v:+def[1]}:null, dmg:xd?xd[1]:'', once:/next attack/i.test(b)};
      mod.text=[mod.atk?`+${mod.atk} attack`:'', ca?'combat advantage':'', mod.def?`+${mod.def.v} ${mod.def.k==='all'?'defences':mod.def.k}`:'', mod.dmg?`+${mod.dmg} damage`:''].filter(Boolean).join(', ');
    }
    return {name:name||'Attack', act, use, recharge:isFinite(recharge)?recharge:null, kw:[...kw], mod, melee:/⚔|\bmelee\b/i.test(all.slice(0,300))};
  },
  // using a power: its action (a bigger one in its place if that one is gone) and its use; once per power each turn
  usePower(e,x,I){
    const T=(x.turnUsed ||= {}); if(T[I.name]) return; T[I.name]=1;
    if(I.act){ const A=(x.acts ||= {}), cap=t=>1+(t==='standard'?(A.extra||0):0), free=t=>(A[t]||0)<cap(t);
      const from=({minor:['minor','move','standard'], move:['move','standard'], standard:['standard'], immediate:['immediate']}[I.act]||[]).find(free);
      if(from) A[from]=(A[from]||0)+1; }
    if(I.use) (x.spent ||= {})[I.name]=1;
  },
  // its defences with its ticked bonuses (Latcher: +2 AC)
  defOf(y,k){ let v=y.defs?.[k]; if(v==null) return null; for(const [d] of this.defMods(y,k)) v+=d; return v; },
  defMods(y,k){ const out=[];
    for(const [n,M] of Object.entries(y.mods||{})) if(M.def && (M.def.k===k || M.def.k==='all')) out.push([M.def.v,n]);
    for(const c of y.conds||[]){ const v=(c.fx?.[k]||0)+(c.fx?.all||0); if(v) out.push([v,c.name]); }
    if(this.hasCond(y,'unconscious')) out.push([-5,'unconscious']);
    return out; },
  // grants combat advantage: ticked by hand, or a condition that does (prone: against melee only)
  caFrom(t,melee){ if(t.ca) return 'combat advantage';
    const c=t.conds.find(k=>/^(blinded|dazed|helpless|restrained|stunned|surprised|unconscious|grants combat advantage)$/i.test(k.name) || melee && /^prone$/i.test(k.name));
    return c ? 'combat advantage ('+c.name.toLowerCase()+')' : ''; },
  // a monster's text speaks of itself by name ("until the end of the gnawer's next turn"): that is "your next turn"
  monsterText(t){ return String(t||'').replace(/until the (end|start) of (?:the )?(?!target|creature|enemy|ally|its\b|their\b)([a-z' -]{2,40}?)'s? next turn/gi,'until the $1 of your next turn').replace(/until the (end|start) of (?:his|her) next turn/gi,'until the $1 of your next turn'); },
  // what a hit does besides damage: the conditions in its Hit text (up to Miss, Effect…)
  hitConds(t){
    t=String(t||'').split(/\b(?:Miss|Effect|Hit or Miss|Aftereffect|Special|Secondary Attack|Sustain\w*)\s*:/i)[0];
    return condsFromText(this.monsterText(t)).filter(c=>c.name!=="Hunter's Quarry" && c.name!=='Marked');
  },
  defKey:{AC:'AC',Fortitude:'Fort',Reflex:'Ref',Will:'Will'},
  bloodied(y){ return y.max && y.hp<=y.max/2 && y.hp>0; },
  hasCond(y,name){ return y.conds.some(k=>k.name.toLowerCase()===name || name==='unconscious' && /^petrified$/i.test(k.name)); },
  // what changes a monster's attack rolls whoever it attacks: ticked bonuses, prone or restrained (−2), blinded (its targets have total concealment: −5)
  atkMods(x){
    const out=[]; for(const [n,M] of Object.entries(x.mods||{})) if(M.atk) out.push([M.atk,n]);
    for(const c of x.conds) if(c.fx?.atk) out.push([c.fx.atk,c.name]);
    if(this.hasCond(x,'prone')) out.push([-2,'prone']); if(this.hasCond(x,'restrained')) out.push([-2,'restrained']);
    if(this.hasCond(x,'blinded')) out.push([-5,'blinded: total concealment']);
    return out;
  },
  // what it can do this turn: stunned, unconscious (or petrified): nothing; dazed: one action, no immediate ones
  actLimit(x){ if(['stunned','unconscious'].some(n=>this.hasCond(x,n))) return 'none'; if(this.hasCond(x,'dazed')) return 'one'; return ''; },
  monAttack(e,x,I,o){
    const T=(this.tgts?.[x.id]||[]).map(id=>this.cbt(e,id)).filter(Boolean);
    this.usePower(e,x,I);
    const mods=Object.entries(x.mods||{}).filter(([,M])=>M.atk||M.ca||M.dmg), blind=this.hasCond(x,'blinded');
    const R={enc:e.id, by:x.id, power:I.name, info:I, pi:o.pi, def:o.def, missHalf:o.missHalf, weak:this.hasCond(x,'weakened'), atk:[], dmg:null, conds:this.hitConds(o.hit), condOff:[], condsDone:[],
      extra:mods.map(([,M])=>M.dmg).filter(Boolean)};
    for(const t of (T.length?T:[null])){
      const parts=[], add=(v,why)=>{ if(v) parts.push([v,why]); };
      add(o.alt!=null && t && this.bloodied(t) ? o.alt : o.bonus, o.alt!=null && t && this.bloodied(t) ? 'against a bloodied target' : 'attack bonus');
      for(const [v,w] of this.atkMods(x)) add(v,w);
      const ca=!blind && t ? (this.caFrom(t,I.melee) || (x.hasCA ? 'combat advantage' : '') || (mods.some(([,M])=>M.ca) ? 'combat advantage ('+mods.find(([,M])=>M.ca)[0]+')' : '')) : '';
      if(ca) add(2, ca);
      const r=Play.roll('Attack',[{n:1,s:20}],parts,{vs:o.def}), val=t ? this.defOf(t,this.defKey[o.def]) : null;
      const crit=r.nat===20, hit=r.nat===1 ? false : crit ? true : val!=null ? r.total>=val : null;
      R.atk.push({t:t?.id||null, d20:r.nat, total:r.total, val, hit, crit, why:parts.slice(1).map(([v,w])=>`${v<0?'−':'+'}${Math.abs(v)} ${w}`).join(', ')});
      this.runLog(e, `${x.name}: ${I.name}${t?' against '+t.name:''}: ${r.total} vs ${o.def}${val!=null?' '+val:''} (d20 ${r.nat}, `+parts.map(([v,w])=>`${v<0?'−':'+'}${Math.abs(v)} ${w}`).join(', ')+')'+
        (crit?': critical hit':r.nat===1?': natural 1, a miss':hit===true?': hit':hit===false?': miss':''), {kind:'roll'});
    }
    // bonuses for the next attack only are gone now
    for(const [n,M] of mods) if(M.once) delete x.mods[n];
    // the damage is rolled with it (once, for every target), unless every attack missed and a miss does nothing
    if(o.parts && R.atk.some(a=>a.hit!==false || R.missHalf)) this.rollDamage(e,x,R,o.parts);
    this.lastRoll=R; this.changed();
  },
  missHalf(p){ let t=p?.textContent||''; for(let n=p?.nextElementSibling, i=0; n && i<3 && !n.matches('p.flavor.alt'); n=n.nextElementSibling, i++) t+=' '+n.textContent; return /Miss:?\s*Half damage/i.test(t); },
  monDamage(e,x,I,parts,pi){
    let R=this.lastRoll;
    if(!(R && R.by===x.id && R.enc===e.id && R.power===I.name)){ this.usePower(e,x,I); R={enc:e.id, by:x.id, power:I.name, info:I, pi, atk:[], dmg:null, conds:[], condOff:[], condsDone:[], extra:[]}; }
    // a new damage roll for the same attack: targets that took the earlier one keep it
    this.rollDamage(e,x,R,parts); this.lastRoll=R; this.changed();
  },
  rollDamage(e,x,R,parts){
    const I=R.info||{name:R.power};
    const crit=R.atk.some(a=>a.crit), out=[];
    const all=[...parts, ...(R.extra||[]).map(d=>({expr:d, type:'', extra:true})), ...x.conds.filter(c=>c.fx?.dmg && R.atk.length).map(c=>({expr:String(c.fx.dmg), type:'', extra:true}))];
    for(const P of all){
      const dice=Play.diceIn(P.expr), fm=/([+-])\s*(\d+)\s*$/.exec(P.expr), flat=dice.length ? (fm ? (fm[1]==='-'?-1:1)*(+fm[2]) : 0) : +P.expr;
      const r=Play.roll('Damage',dice,flat?[[flat,'bonus']]:[]), mx=crit ? Play.roll('Damage',dice,flat?[[flat,'bonus']]:[],{max:true}) : null;
      out.push({n:r.total, max:mx?.total, type:P.type, extra:!!P.extra, how:dice.length ? r.dice.map(d=>d.r.join('+')).join(' + ')+(flat?` ${flat<0?'−':'+'} ${Math.abs(flat)}`:'') : ''});
    }
    const sum=k=>out.reduce((s,p)=>s+(p[k]??p.n),0);
    R.dmg={parts:out, n:sum('n'), max:crit?sum('max'):null, applied:R.dmg?.applied||[]};
    const words=out.map(p=>`${p.n}${p.type?' '+p.type.toLowerCase():''}${p.extra?' extra':''}${p.how?' ('+p.how+')':''}`).join(' + ');
    this.runLog(e, `${x.name}: ${I.name} damage ${R.dmg.n}${out.length>1?' = '+words:' '+words.replace(/^\d+\s*/,'')}${crit?', critical hit: '+R.dmg.max:''}`, {kind:'roll'});
  },
  monCheck(e,x,what,bonus){
    if(what==='Perception' && this.hasCond(x,'blinded')) bonus-=10;
    const r=Play.roll(what,[{n:1,s:20}],[[bonus,'bonus']]);
    this.lastRoll={enc:e.id, by:x.id, power:what+' check', pi:-1, atk:[], dmg:null, check:r.total, d20:r.nat, bonus, conds:[], condOff:[], condsDone:[]};
    this.runLog(e, `${x.name}: ${what} check ${r.total} (d20 ${r.nat} ${bonus<0?'−':'+'} ${Math.abs(bonus)})`, {kind:'roll'});
    this.changed();
  },
  // a condition a hit puts on: not on a creature immune to it (or to the power's keyword: poison, fear…)
  immuneTo(t,c,I){ const im=t.kind==='hero' ? this.heroTraits(this.hero(t.heroId)).immune : (t.immune||[]);
    const m=/^ongoing \d+ (\w+) damage$/i.exec(c.name);
    if(m) return im.includes(m[1].toLowerCase());
    return im.includes(c.name.toLowerCase()) || (I?.kw||[]).some(k=>im.includes(k)); },
  // a hit: the damage (each part with the target's resistances), then the conditions
  applyHit(e,x,R,t,half){
    const D=R.dmg; R.condsDone ||= [];
    if(D && !D.applied.includes(t.id)){ D.applied.push(t.id);
      const a=R.atk.find(q=>q.t===t.id), crit=a?.crit;
      // weakened: an attack's damage is halved (and a miss's half is halved again)
      const ps=D.parts.map(p=>({n:crit&&p.max!=null?p.max:p.n, type:p.type})); if(R.weak && R.atk.length) for(const q of ps) q.n=Math.floor(q.n/2);
      this.hurtParts(e,t,ps,half, `${x.name}'s ${R.power}${R.weak && R.atk.length?' (weakened: half)':''}`); }
    if(half || R.condsDone.includes(t.id)) return;
    R.condsDone.push(t.id);
    for(const c of R.conds||[]){ if(R.condOff.includes(c.name) || this.out(t)) continue;
      if(this.immuneTo(t,c,R.info)){ this.runLog(e,`${t.name} is immune: no ${c.name.toLowerCase()}`); this.changed(); continue; }
      this.addCond(e,this.cbt(e,t.id),c.name,c.dur,x.id); }
  },
  // the result: each target hit or missed, the damage, and buttons that put it on them (resistances, conditions and all)
  rollBox(e,x,R){
    const box=el('div',{class:'dmrollres'}), D=R.dmg;
    box.append(el('div',{class:'dmrollhead'}, el('b',{text:R.power}), el('span',{class:'grow'}), el('button',{type:'button',class:'logdel',text:'×','aria-label':'Close',onclick:()=>{ this.lastRoll=null; this.render(); }})));
    if(R.check!=null) box.append(el('div',{}, el('b',{class:'dmrollnum',text:R.check}), el('span',{class:'muted small',text:` d20 ${R.d20} ${R.bonus<0?'−':'+'} ${Math.abs(R.bonus)}`})));
    const dDone=t=>!D || D.applied.includes(t.id), cDone=t=>!R.conds?.length || (R.condsDone||[]).includes(t.id), done=t=>dDone(t) && cDone(t);
    for(const a of R.atk){ const t=a.t && this.cbt(e,a.t);
      const line=el('div',{class:'dmrollline'}, el('b',{class:'dmrollnum'+(a.d20===20?' nat20':a.d20===1?' nat1':''),text:a.total,title:a.why||''}),
        el('span',{text:` vs ${R.def}${a.val!=null?' '+a.val:''}${t?' · '+t.name:''}`}),
        el('span',{class:'dmhit '+(a.hit===true?'hit':a.hit===false?'miss':''),text:a.crit?'critical hit':a.d20===1?'miss (natural 1)':a.hit===true?'hit':a.hit===false?'miss':''}),
        a.why ? el('span',{class:'muted small',text:a.why}) : null);
      if(t){
        const half=a.hit===false && R.missHalf && !t.minion && D;
        if(!D && !R.conds?.length){}
        else if(done(t)) line.append(el('span',{class:'muted small',text:' · put on'}));
        else if(a.hit!==false) line.append(el('button',{type:'button',class:'btn small',
          text:D && !dDone(t) ? `Apply ${a.crit&&D.max!=null?D.max:D.n}` : 'Apply conditions', title:`Put it on ${t.name} (its resistances, vulnerabilities and immunities count)`, onclick:()=>this.applyHit(e,x,R,t,false)}));
        else if(half) line.append(el('button',{type:'button',class:'btn small',text:`Apply half`,title:'Miss: half damage',onclick:()=>this.applyHit(e,x,R,t,true)}));
      }
      box.append(line);
    }
    if(R.conds?.length) box.append(el('div',{class:'dmrollline dmhitconds'}, el('span',{class:'muted small',text:'On a hit:'}),
      ...R.conds.map(c=>el('label',{class:'small',title:c.dur||''}, el('input',{type:'checkbox',checked:!R.condOff.includes(c.name),onchange:ev=>{ R.condOff=ev.target.checked ? R.condOff.filter(n=>n!==c.name) : [...R.condOff,c.name]; }}),
        ' '+c.name+(c.dur?' ('+c.dur+')':'')))));
    if(D){
      box.append(el('div',{class:'dmrollline'}, el('span',{text:'Damage '}), el('b',{class:'dmrollnum',text:D.n}), R.weak && R.atk.length ? el('span',{class:'small',text:'(weakened: half when applied)'}) : null,
        el('span',{class:'muted small',text:' '+D.parts.map(p=>`${p.n}${p.type?' '+p.type.toLowerCase():''}${p.extra?' extra':''}${p.how?' ('+p.how+')':''}`).join(' + ')}),
        D.max!=null ? el('span',{class:'small',text:` · critical: ${D.max}`}) : null));
      const hitT=R.atk.filter(a=>a.t && a.hit!==false && !D.applied.includes(a.t));
      if(hitT.length>1) box.append(el('div',{class:'brow'}, el('button',{type:'button',class:'btn small primary',text:'Apply to all hit',onclick:()=>{
        for(const a of hitT){ const t=this.cbt(e,a.t); if(t) this.applyHit(e,x,R,t,false); } }})));
      if(!R.atk.length){
        const T=(this.tgts?.[x.id]||[]).map(id=>this.cbt(e,id)).filter(Boolean).filter(t=>!D.applied.includes(t.id));
        if(T.length) box.append(el('div',{class:'brow wrap'}, ...T.map(t=>el('button',{type:'button',class:'btn small',text:`Apply ${D.n} to ${t.name}`,onclick:()=>this.applyHit(e,x,R,t,false)}))));
        else box.append(el('div',{class:'muted small',text:'Pick targets at the top to put the damage on them.'}));
      }
    }
    return box;
  },
  // a monster's actions this turn and its action points, like a hero's on the character sheet
  actionsRow(e,x){
    const A=x.acts||{}, mine=e.run.cur===x.id, lim=this.actLimit(x), usedAny=['standard','move','minor'].some(k=>A[k]);
    const act=(k,label)=>{ let u=A[k]||0; const mx=1+(k==='standard'?(A.extra||0):0);
      if(lim==='none' || lim==='one' && (k==='immediate' || usedAny && !A[k])) u=mx;
      return el('button',{type:'button',class:'vact'+(u>=mx?' spent':''),title:`${label}: ${Math.max(0,mx-u)} left (click to mark one used)`,onclick:()=>this.runDo(e, `${x.name}: ${label.toLowerCase()} action ${u>=mx?'available again':'used'}`, ()=>{ const B=(x.acts ||= {}); B[k]=u>=mx?0:u+1; })},
        el('span',{text:label}), el('b',{text:`${Math.max(0,mx-u)}/${mx}`})); };
    const ap=x.ap||0, spentNow=x.apRound===e.run.round;
    return el('div',{class:'vacts dmacts'}, lim ? el('span',{class:'small dmlimit',text:lim==='none'?'No actions ('+(this.hasCond(x,'stunned')?'stunned':'unconscious')+')':'Dazed: one action, no immediate ones'}) : null, el('span',{class:'muted small',text:'This turn'}), act('standard','Standard'), act('move','Move'), act('minor','Minor'),
      el('span',{class:'muted small',text:'Each round'}), act('immediate','Immediate'),
      ap || x.apMax ? el('span',{class:'muted small',text:`Action points ${ap}`}) : null,
      ap ? el('button',{type:'button',class:'btn small',text:'Spend',disabled:!mine || spentNow,title:!mine?'Only on its own turn':spentNow?'A monster can spend only one action point each round':'Free action: an extra action this turn',
        onclick:()=>this.runDo(e, `${x.name} spends an action point (${ap-1} left)`, ()=>{ x.ap=ap-1; x.apRound=e.run.round; const B=(x.acts ||= {}); B.extra=(B.extra||0)+1; })}) : null);
  },
  // the right side: the selected combatant's numbers (a monster's stat block, a hero's card)
  cbtPanel(e,x){
    const box=el('div',{class:'dmbrowse dmcpanel'}); if(!x) return box;
    if(x.kind!=='hero'){
      if(x.ap===undefined && x.kind==='monster'){ const st=this.monsterStats(x.cat,x.ref); x.ap=x.apMax=st?.ap||0; }
      if(x.kind!=='terrain') box.append(this.targetsRow(e,x)); if(x.kind==='monster') box.append(this.actionsRow(e,x));
      if(this.hasEntry(x.cat,x.ref)){ const sb=el('div',{class:'entry dmsb'}); this.renderEntry(sb,x.cat,x.ref); this.rollify(e,x,sb); if(x.kind==='trap') this.trapChallenges(e,x,sb); box.append(sb); }
      else box.append(el('h3',{text:x.name}), el('p',{class:'muted small',text:'Its stat block is not in the loaded compendium.'}));
      return box;
    }
    const head=el('div',{}, el('h3',{text:x.name}),
      el('div',{class:'small'}, `HP ${x.hp}${x.max?' / '+x.max:''}${x.temp?' (+'+x.temp+' temporary)':''}${x.max&&x.hp<=x.max/2&&x.hp>0?' · bloodied':''}`),
      x.defs?.AC!=null ? el('div',{class:'small',text:`AC ${x.defs.AC}, Fortitude ${x.defs.Fort}, Reflex ${x.defs.Ref}, Will ${x.defs.Will}`}) : null,
      x.conds.length ? el('div',{class:'small',text:'Conditions: '+x.conds.map(k=>k.name+(k.dur?' ('+k.dur+')':'')).join('; ')}) : null);
    box.append(head);
    if(x.kind==='hero'){ const h=this.hero(x.heroId), k=h?.card||{};
      put(box,el('div',{class:'small'}, `Level ${k.level} ${k.race||''} ${k.cls||''}${h?.player?' · '+h.player:''}`),
        el('div',{class:'small',text:`Initiative ${fmt(k.init||0)} · passive Insight ${k.insight} · passive Perception ${k.perception}`}),
        k.surgeValue ? el('div',{class:'small',text:`Surge value ${k.surgeValue}`}) : null,
        el('div',{}, this.readyBox(e,x)),
        (()=>{ const T=this.heroTraits(h), txt=[Object.entries(T.resist).map(([d,v])=>`resist ${v} ${d}`).join(', '), Object.entries(T.vuln).map(([d,v])=>`vulnerable ${v} ${d}`).join(', '), T.immune.length?'immune '+T.immune.join(', '):''].filter(Boolean).join('; ');
          return el('div',{class:'small',text:txt ? txt[0].toUpperCase()+txt.slice(1) : 'No resistances (add them on the Party page)'}); })()); }
    else if(this.hasEntry(x.cat,x.ref)){ const sb=el('div',{class:'entry dmsb'}); this.renderEntry(sb,x.cat,x.ref); put(box,sb); }
    return box;
  },
  /* a trap's or hazard's own skill challenge (a countermeasure: "Complexity 1 (4 successes before 3 failures)"): the dots
     and Success and Failure buttons under that countermeasure, as for a skill challenge. The numbers are read from
     the stat block as it is shown (the campaign's copy, with the math it was added with). Kept in the fight with the trap. */
  trapChallenges(e,x,sb){
    const W={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
    const num=t=>/^\d+$/.test(t) ? +t : W[t.toLowerCase()]||0;
    const RX=/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*successes?\s+before\s+(?:they\s+get\s+|attaining\s+|getting\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+failures?/i;
    // the innermost pieces of text that say it (a countermeasure bullet, a paragraph)
    const hits=[...sb.querySelectorAll('span.bul,p,span.trapblockbody,div')].filter(n=>RX.test(n.textContent) && ![...n.children].some(k=>RX.test(k.textContent)));
    const seen=new Set();   // the same challenge said again further down (its Success paragraph, say) gets no second tracker
    hits.forEach((n,i)=>{
      const m=RX.exec(n.textContent), need=num(m[1]), max=num(m[2]); if(!need || !max || seen.has(need)) return; seen.add(need);
      const T=(x.tsc ||= {}), S=T[i] ||= {s:0, f:0, hist:[], done:null};
      // the text of the outcomes, if the countermeasure says them ("Success disables the trap. Failure causes...")
      const txt=n.textContent.replace(/\s+/g,' '), out=k=>(new RegExp('\\b'+k+'\\b[^.]*\\.','i').exec(txt.slice(m.index+m[0].length))||[''])[0].trim();
      const pips=(have,of,cls)=>el('span',{class:'scpips'}, ...Array.from({length:of},(_,j)=>el('span',{class:'scpip '+cls+(j<have?' on':'')})));
      const count=()=>`${S.s}/${need} successes · ${S.f}/${max} failures`;
      const act=ok=>this.runDo(e, `${x.name}: skill challenge ${ok?'success':'failure'}`, ()=>{ if(S.done) return false;
        ok ? S.s++ : S.f++; S.hist.push(ok?'s':'f'); S.done=S.s>=need ? 'success' : S.f>=max ? 'failure' : null; },{kind:'check'});
      const fix=()=>{ const l=e.run.log[e.run.log.length-1]; if(l && /skill challenge (success|failure)$/.test(l.text)) l.text+=' · '+count()+(S.done?(S.done==='success'?' · it succeeds':' · it fails'):''); };
      const undo=()=>this.runDo(e, `${x.name}: the last skill challenge check is undone`, ()=>{ const h=S.hist.pop(); if(!h) return false; h==='s' ? S.s-- : S.f--; S.done=null; });
      const prog=el('div',{class:'scprog'+(S.done?' '+S.done:'')},
        el('div',{}, el('b',{text:'Successes '}), pips(S.s,need,'ok'), el('span',{class:'small',text:` ${S.s} of ${need}`})),
        el('div',{}, el('b',{text:'Failures '}), pips(S.f,max,'bad'), el('span',{class:'small',text:` ${S.f} of ${max}`})),
        S.done ? el('div',{class:'scresult',text:S.done==='success' ? (out('Success')||'The heroes succeed.') : (out('Failure')||'The heroes fail.')}) : null,
        el('div',{class:'brow'},
          S.done ? null : el('span',{class:'scbtns',style:'margin-left:0'},
            el('button',{type:'button',class:'scok',text:'Success',title:'A successful check in this skill challenge',onclick:()=>{ act(true); fix(); }}),
            el('button',{type:'button',class:'scbad',text:'Failure',title:'A failed check in this skill challenge',onclick:()=>{ act(false); fix(); }})),
          S.done==='success' && !this.out(x) ? el('button',{type:'button',class:'btn small',text:'Mark the trap disabled',onclick:()=>this.runDo(e,`${x.name} is disabled`,()=>{ x.defeated=true; if(e.run.cur===x.id) this.advance(e,true); })}) : null,
          S.hist.length ? el('button',{type:'button',class:'btn small',text:'Undo last',onclick:undo}) : null));
      n.after(prog);
    });
  },
  cbtMenu(ev,e,x){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    if(this.selC!==x.id){ this.selC=x.id; this.render(); }
    const item=(label,fn,check)=>el('button',{type:'button',text:(check!=null?(check?'☑ ':'☐ '):'')+label,onclick:()=>{ m.remove(); fn(); }});
    // traps and hazards: effects, their turn, disabled; terrain: only taking it away
    const thing=x.kind==='trap'||x.kind==='terrain';
    if(x.kind==='terrain'){ const m=el('div',{class:'dmmenu',role:'menu'}, el('button',{type:'button',text:'Remove from the fight',onclick:()=>{ m.remove(); this.runDo(e,`${x.name} is gone`,()=>{ e.run.list=e.run.list.filter(y=>y!==x); }); }}));
      m.style.left=Math.min(ev.clientX,innerWidth-260)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-100)+'px'; document.body.append(m);
      setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0); return; }
    const m=el('div',{class:'dmmenu',role:'menu'},
      thing ? null : item('Damage…',()=>this.damageWindow(e,x)), thing ? null : item('Heal…',()=>this.healWindow(e,x)),
      item(thing?'Add an effect…':'Add a condition…',()=>this.condWindow(e,x)),
      el('hr'),
      x.joined && !this.out(x) && (x.delayed || e.run.cur===x.id) ? item(x.delayed?(e.run.cur?'Act after '+this.cbt(e,e.run.cur).name:'Back into the order'):'Delay',()=>this.delay(e,x)) : null,
      x.noInit ? null : item('Set initiative…',()=>{ const i=el('input',{type:'number',value:x.init??'',class:'dmbig','aria-label':'Initiative'});
        const d=this.window('Initiative: '+x.name, el('div',{class:'dmdmg'}, i, el('div',{class:'brow',style:'justify-content:flex-end'},
          el('button',{type:'button',class:'btn primary',text:'Set',onclick:()=>{ d.close(); this.runDo(e,`${x.name}: initiative ${+i.value||0}`,()=>{ x.init=+i.value||0; delete x.initSub; }); }})))); }),
      x.kind==='monster' ? item('Unseen by the heroes',()=>this.runDo(e,`${x.name} is ${x.invisible?'seen':'unseen'}`,()=>{ x.invisible=!x.invisible; }), !!x.invisible) : null,
      x.kind!=='hero' ? item(this.out(x)?(thing?'Active again':'Back into the fight'):(thing?'Disabled':'Defeated'),()=>this.runDo(e,this.out(x)?`${x.name} is back`:`${x.name} is ${thing?'disabled':'defeated'}`,()=>{
        if(this.out(x)){ x.defeated=false; if(x.hp<=0) x.hp=1; } else { x.defeated=true; if(e.run.cur===x.id) this.advance(e,true); } })) : null,
      el('hr'),
      item('Remove from the fight',()=>this.runDo(e,`${x.name} leaves the fight`,()=>{ if(e.run.cur===x.id) this.advance(e,true); e.run.list=e.run.list.filter(y=>y!==x); })));
    m.style.left=Math.min(ev.clientX,innerWidth-260)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-360)+'px';
    document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },
});

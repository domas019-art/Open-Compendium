"use strict";
/* =====================================================================
   Custom Monsters: the campaign's own monsters, made with a form.
   A custom monster is a campaign copy (c.entries) like any other: {id, cat:'monster', name, html, level, role, group,
   xp, src (the library monster it started from, if any), custom: the form's values}. Its stat block (html) is written
   from the form in the newer layout, so the stat block window, encounters and the combat tracker read it like any
   library monster.
   Starting points: an empty monster with the rules' numbers for its level, role and group; a library monster (read
   from its stat block, either layout); a campaign copy ("Edit…" on it). The rules (hit points by role, defenses,
   attack bonuses, damage by level) are tables in the core library: Monster Builder Rules and Monster Math Rules.
   ===================================================================== */
const MON_ROLES=['Artillery','Brute','Controller','Lurker','Skirmisher','Soldier'];
const MON_GROUPS=['Standard','Elite','Solo','Minion'];
const MON_SIZES=['Tiny','Small','Medium','Large','Huge','Gargantuan'];
const MON_ORIGINS=['aberrant','elemental','fey','immortal','natural','shadow'];
const MON_TYPES=['animate','beast','humanoid','magical beast'];
const MON_ABIL=[['str','Str'],['con','Con'],['dex','Dex'],['int','Int'],['wis','Wis'],['cha','Cha']];
const MON_ICONS=[['','(none)'],['(⚔)','⚔ Melee basic'],['⚔','⚔ Melee'],['(➶)','➶ Ranged basic'],['➶','➶ Ranged'],['ᗕ','ᗕ Close'],['✻','✻ Area'],['☼','☼ Aura']];
const MON_USES=['At-Will','Encounter','Daily','Recharge','Aura',''];
const MON_LINES=['Attack','Hit','Miss','Effect','Trigger','Requirement','Secondary Attack','Aftereffect','Sustain Minor','Special',''];
const MON_DICE=['⚀','⚁','⚂','⚃','⚄','⚅'];
const MON_READER=2;                      // raise when read() changes, so the kept index of library powers is made again

const MonBuild={
  mod(score,level){ return Math.floor(((+score||10)-10)/2)+Math.floor((+level||1)/2); },
  sign(n){ n=+n||0; return (n>=0?'+':'')+n; },
  esc(s){ return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); },
  blank(){ return {name:'New monster', level:1, role:'Skirmisher', leader:false, group:'Standard', size:'Medium', origin:'natural', type:'humanoid', kw:'',
    hp:0, init:0, ac:0, fort:0, ref:0, will:0, perc:0, senses:'', speed:'6', saves:0, ap:0, resist:'', immune:'', vuln:'', other:'',
    str:10, con:10, dex:10, int:10, wis:10, cha:10, skills:'', align:'unaligned', langs:'', equip:'', notes:'', powers:[]}; },
  // the rules' numbers for the monster's level, role, group and abilities
  rules(m){
    const B=MONSTER_BUILD, M=MONSTER_MATH; if(!B || !M) return null;
    const L=Math.max(1,Math.min(40,+m.level||1)), minion=m.group==='Minion';
    const hp=minion ? 1 : Math.round(((B.hp[m.role]||8)*(L+1)+(+m.con||10))*(B.groupHp[m.group]||1));
    const nad=L+M.baseNAD;
    return {hp, ac:L+(M.baseAC[m.role]??14), fort:nad, ref:nad, will:nad, init:this.mod(m.dex,L), perc:this.mod(m.wis,L),
      saves:B.saves[m.group]||0, ap:B.ap[m.group]||0, vsAC:L+B.vsAC, vsOther:L+B.vsOther};
  },
  // the kind of attack the rules' damage depends on: more than one target? limited (encounter, recharge, daily)?
  dmgKind(p){ const text=(p.lines||[]).map(l=>l.t).join(' ');
    return {multi:/\b(close|area)\b/i.test(text) || p.icon==='ᗕ' || p.icon==='✻', limited:/^(Encounter|Recharge|Daily)$/.test(p.use)}; },
  // the rules' average damage for it at a level
  dmgAvg(m,p,level){
    const M=MONSTER_MATH, L=Math.max(1,Math.min(30,+level||1)), k=this.dmgKind(p), brute=m.role==='Brute'?M.brute:1;
    if(m.group==='Minion') return MonsterMath.avg(MonsterMath.newDice(L,false))*M.minion*brute;
    return MonsterMath.avg(MonsterMath.newDice(L,k.multi))*brute*(k.limited?M.limited:1);
  },
  // other dice with about the same average (the books pick the dice to suit the creature)
  dmgOptions(m,p){
    if(!MONSTER_MATH || m.group==='Minion') return [];
    const A=this.dmgAvg(m,p,m.level), out=[];
    for(const [n,s] of [[1,4],[1,6],[1,8],[1,10],[1,12],[2,4],[2,6],[2,8],[2,10],[2,12],[3,6],[3,8],[3,10],[3,12],[4,6],[4,8],[4,10],[4,12]]){
      const avg=n*(s+1)/2, b=Math.round(A-avg); if(b<2 || avg<A*0.35) continue; out.push(MonsterMath.fmt({n,s,b})); }
    return out;
  },
  // the rules' damage for one of its attacks (the Monster Damage table, x Brute and x Limited; a minion's is flat)
  damage(m,p){
    if(!MONSTER_MATH || typeof MonsterMath==='undefined') return '';
    const M=MONSTER_MATH, L=Math.max(1,Math.min(30,+m.level||1)), text=(p.lines||[]).map(l=>l.t).join(' ');
    const multi=/\b(close|area)\b/i.test(text) || p.icon==='ᗕ' || p.icon==='✻', limited=/^(Encounter|Recharge|Daily)$/.test(p.use);
    const base=MonsterMath.newDice(L,multi), f=(m.role==='Brute'?M.brute:1)*(limited?M.limited:1);
    if(m.group==='Minion') return String(Math.round(MonsterMath.avg(MonsterMath.newDice(L,false))*M.minion*(m.role==='Brute'?M.brute:1)));
    const d={n:base.n,s:base.s,b:0}; d.b=Math.round(MonsterMath.avg(base)*f-MonsterMath.avg(d));
    return MonsterMath.fmt(d);
  },
  xp(m){ return Camp.xpFor(+m.level||1, m.group||'Standard'); },
  // a new level: every number moves by what the rules change between the two levels, so the monster's own
  // adjustments stay (17/19/18 at level 6 is 18/20/19 at 7): hit points by the role's amount, defenses and attack
  // bonuses by the levels, initiative, Perception and skills by half levels, damage by the change of the rules' average
  relevel(m,from,to){
    from=+from||1; to=+to||1; if(from===to || !MONSTER_BUILD) return;
    const dl=to-from, dh=Math.floor(to/2)-Math.floor(from/2), r=n=>Math.sign(n)*Math.round(Math.abs(n));
    if(m.group!=='Minion'){ const a=this.rules({...m,level:from}), b=this.rules({...m,level:to}); m.hp=Math.max(1,(+m.hp||0)+b.hp-a.hp); }
    for(const k of ['ac','fort','ref','will']) m[k]=(+m[k]||0)+dl;
    m.init=(+m.init||0)+dh; m.perc=(+m.perc||0)+dh;
    m.skills=String(m.skills||'').replace(/([A-Za-z ]+?)\s*([+-]\d+)/g,(x,n,v)=>n+' '+this.sign(+v+dh));
    for(const p of m.powers||[]){ const dd=r(this.dmgAvg(m,p,to)-this.dmgAvg(m,p,from));
      // a line written for any level ("level + 3 vs. Will; 1d8 + one-half level") is worked out again; the others move
      for(const l of p.lines||[]) l.t=l.lv ? this.forLevel(l.lv,to) : this.shiftLine(l.t,dl,dd,m.group==='Minion'); }
    m.level=to;
  },
  // a power line's numbers moved: attack bonuses by dl ("+12 vs. AC"), damage by dd ("2d10 + 4 damage",
  // "2d6 + 7 fire damage"; a minion's "5 damage")
  shiftLine(t,dl,dd,minion){
    t=String(t||'').replace(/([+-]\d+)(\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will))/g,(x,v,rest)=>this.sign(+v+dl)+rest);
    t=t.replace(/(\d+d\d+)\s*([+−-])\s*(\d+)/g,(x,d,sg,v)=>{ const n=(sg==='+'?1:-1)*+v+dd; return d+(n>0?' + '+n:n<0?' − '+(-n):''); })
      .replace(/(\d+d\d+)(?!\s*[+−-]\s*\d)(?=\s+(?:[a-z]+\s+)?damage)/g,(x,d)=>dd>0?d+' + '+dd:d);
    if(minion && !/\d+d\d+/.test(t)) t=t.replace(/\b(\d+)(?=\s+(?:[a-z]+\s+)?damage\b)/g,(x,v)=>String(Math.max(1,+v+dd)));
    return t;
  },
  // a power taken from another monster (src: its level, role, group) made to fit this one: its attack bonuses become
  // the rules' for this monster (vs. AC, vs. the other defenses: older books' numbers vary a lot), its damage keeps
  // its dice and moves by the difference of the rules' averages for the two monsters
  adapt(p,src,m){
    const q=JSON.parse(JSON.stringify(p)); q.id=Play.id(); delete q.from;
    const R=this.rules(m); if(!R) return q;
    const r=n=>Math.sign(n)*Math.round(Math.abs(n));
    const dd=r(this.dmgAvg(m,q,m.level)-this.dmgAvg({role:src.role, group:src.group},q,src.level));
    const minionToOther=src.group==='Minion' && m.group!=='Minion';    // (a minion's flat damage has no dice to keep)
    for(const l of q.lines||[]){
      l.t=String(l.t||'').replace(/([+-]\d+)(\s+vs\.?\s+(AC|Fortitude|Reflex|Will))/g,(x,v,rest,d)=>this.sign(d==='AC'?R.vsAC:R.vsOther)+rest);
      if(!minionToOther) l.t=this.shiftLine(l.t,0,dd,m.group==='Minion');
    }
    return q;
  },
  /* ---------- templates (Dungeon Master's Guide) and themes (Dungeon Master's Guide 2) ---------- */
  // the action a power heading's brackets name: "(minor; recharge ⚄ ⚅)", "(immediate reaction, when…)"; an aura is a trait
  actOf(t){ t=String(t||'').toLowerCase();
    if(/\baura\b/.test(t) && !/\((standard|minor|move|free|immediate)/.test(t)) return 'Traits';
    const m=/\((standard|minor|move|free|immediate|no action|opportunity)/.exec(t);
    return !m ? 'Traits' : m[1]==='standard' ? 'Standard Actions' : m[1]==='minor' ? 'Minor Actions' : m[1]==='move' ? 'Move Actions' : m[1]==='free' ? 'Free Actions' : 'Triggered Actions'; },
  // numbers written for any level ("level + 3 vs. Will", "5 + 1/2 level") made this monster's
  forLevel(t,L){ const half=Math.floor(L/2), lvl=/(?:1\/2|one-half)\s+(?:its\s+|the\s+monster’s\s+|the\s+monster's\s+|this\s+creature’s\s+|this\s+creature's\s+)?level/.source;
    return String(t||'').replace(/\blevel\s*\+\s*(\d+)/gi,(x,n)=>'+'+(L+ +n))
      .replace(new RegExp('(\\d+d\\d+)\\s*\\+\\s*'+lvl,'gi'),(x,d)=>d+' + '+half)                                 // "1d8 + one-half level"
      .replace(new RegExp('(?<![\\dd])(\\d+)\\s*\\+\\s*'+lvl,'gi'),(x,n)=>String(+n+half))                       // "5 + 1/2 level"
      .replace(new RegExp('\\b'+lvl,'gi'),String(half)); },
  // the powers written in a template's or theme's text, as powers of the form
  powersIn(nodes,L){
    const out=[];
    for(const n of nodes){
      if(n.matches('p.flavor.alt, p.tpower')){ const p=this.readPower(n,this.actOf(n.textContent));
        const k=/\s*\(([^)]*)\)\s*$/.exec(p.name); if(k && !/^(standard|minor|move|free|immediate)/i.test(k[1])){ p.kw=p.kw ? k[1]+', '+p.kw : k[1]; p.name=p.name.slice(0,k.index).trim(); }
        if(p.use==='Aura' && !p.icon) p.icon='☼';
        out.push(p); continue; }
      if(n.matches('p.flavorIndent') && out.length){ const p=out[out.length-1];
        for(const seg of n.innerHTML.split(/<br\s*\/?>/i)){ const d=document.createElement('div'); d.innerHTML=seg; const i=d.firstElementChild, txt=d.textContent.replace(/\s+/g,' ').trim(); if(!txt) continue;
          const lead=i && i.tagName==='I' && !String(d.firstChild?.textContent||'').trim().length || d.firstChild===i;
          // (a line written for any level keeps how it was written, so a new level works it out again)
          const line=(lab,raw)=>{ const t=this.forLevel(raw,L); p.lines.push(t!==raw ? {l:lab, t, lv:raw} : {l:lab, t}); };
          if(i && i.tagName==='I' && lead) line(i.textContent.replace(/:\s*$/,'').trim(), txt.slice(i.textContent.length).replace(/^\s*:?\s*/,''));
          else line('', txt); } }
    }
    return out;
  },
  // the name shows the templates and themes applied, in brackets: "Human Veteran (Battle Champion, Those Who Hear)"
  appliedName(m){
    const list=[...(m.templates||[]), ...(m.themes||[])];
    let base=String(m.name||'').trim();
    if(m.nameTag && base.endsWith(m.nameTag)) base=base.slice(0,-m.nameTag.length);       // (the brackets added last time)
    m.nameTag=list.length ? ' ('+list.join(', ')+')' : ''; m.name=base+m.nameTag;
  },
  // a template: its role and group, the lines that change the numbers, its powers
  template(html){
    const box=document.createElement('div'); box.innerHTML=html;
    const h=box.querySelector('h1.monster'); if(!h) return null;
    const lv=(h.querySelector('.level')?.firstChild?.textContent||'').trim();
    const roles=MON_ROLES.filter(r=>new RegExp('\\b'+r+'\\b','i').test(lv));
    const t={name:(h.firstChild?.textContent||'').trim(), group:/\bSolo\b/i.test(lv)?'Solo':/\bElite\b/i.test(lv)?'Elite':'', roles, leader:/\(leader\)/i.test(lv),
      type:(h.querySelector('.type')?.textContent||'').trim(), stats:{}, powers:[], nodes:[]};
    const pre=[...box.querySelectorAll('p')].find(p=>/^\s*Prerequisite:/i.test(p.textContent)); t.pre=pre ? pre.textContent.replace(/^\s*Prerequisite:\s*/i,'').trim() : '';
    let n=h.nextElementSibling;
    if(n?.matches('p.flavor')){ for(const seg of n.innerHTML.split(/<br\s*\/?>/i)){ const d=document.createElement('div'); d.innerHTML=seg; const b=d.querySelector('b'); if(!b) continue;
      t.stats[b.textContent.trim()]=d.textContent.slice(d.textContent.indexOf(b.textContent)+b.textContent.length).replace(/\s+/g,' ').trim(); } n=n.nextElementSibling; }
    for(; n; n=n.nextElementSibling){ if(n.matches('p.flavor:not(.alt), p.publishedIn')) break; if(n.matches('p.flavor.alt, p.flavorIndent')) t.nodes.push(n); }
    return t;
  },
  // apply a template (Dungeon Master's Guide, page 175): it becomes elite (an elite becomes solo) with the template's
  // role; the template's defenses, saving throws, action point and hit points are added; its senses, resistances and
  // other lines join the monster's; its powers are added; class templates' proficiencies and features go in the notes
  applyTemplate(m,t,role){
    // (lists joined item by item, without repeats: "disease, poison" and "disease, poison" stay one)
    const L=+m.level||1, st=t.stats, add=(a,b,sep='; ')=>{ if(!a) return b; if(!b) return a;
      const have=a.toLowerCase().split(/[;,]\s*/).map(x=>x.trim()); let out=a;
      for(const x of (sep==='\n' ? [b] : b.split(/[;,]\s*/))){ const y=x.trim(); if(y && !have.includes(y.toLowerCase())){ out+=(sep==='\n'?sep:', ')+y; have.push(y.toLowerCase()); } }
      return out; };
    // resistances (and vulnerabilities) of one damage type don't add up: the higher one stays ("10 necrotic", "8 necrotic")
    const byType=(a,b)=>{ const map=new Map(), other=[];
      for(const x of [a,b].join(', ').split(/[;,]\s*/).map(y=>y.trim()).filter(Boolean)){ const r=/^(\d+)\s+(.+)$/.exec(x);
        if(!r){ if(!other.some(o=>o.toLowerCase()===x.toLowerCase())) other.push(x); continue; }
        const k=r[2].toLowerCase(); if(!map.has(k) || +r[1]>map.get(k)[0]) map.set(k,[+r[1],r[2]]); }
      return [...[...map.values()].map(([n,t])=>n+' '+t), ...other].join(', '); };
    m.group=m.group==='Elite'||m.group==='Solo' ? 'Solo' : 'Elite';
    if(role) m.role=role; if(t.leader) m.leader=true;
    const kw=/\(([^)]*)\)/.exec(t.type)?.[1]; if(kw && !new RegExp('\\b'+kw+'\\b','i').test(m.kw)) m.kw=add(m.kw,kw,', ');
    for(const [k,v] of Object.entries(st)){
      const key=k.replace(/:$/,'').trim();
      if(/^Defenses?$/i.test(key)){ for(const x of v.matchAll(/([+-]\d+)\s+(?:to\s+)?(AC|Fortitude|Reflex|Will|all defenses)/gi)){ const d=+x[1], w=x[2].toLowerCase();
          for(const f of w==='all defenses'?['ac','fort','ref','will']:[{ac:'ac',fortitude:'fort',reflex:'ref',will:'will'}[w]]) m[f]=(+m[f]||0)+d; } }
      else if(/^Saving Throws?$/i.test(key)) m.saves=(+m.saves||0)+(+(/[+-]?\d+/.exec(v)||[0])[0]);
      else if(/^Action Points?$/i.test(key)) m.ap=(+m.ap||0)+(+(/\d+/.exec(v)||[0])[0]);
      else if(/^Hit Points$/i.test(key)){
        // "+8 per level + Constitution score (controller) or +6 per level + Constitution score (artillery)"
        const opts=[...v.matchAll(/\+(\d+)\s+per level(?:\s*\+\s*Constitution score)?(?:\s*\(([^)]*)\))?/gi)];
        const o=opts.find(x=>x[2] && x[2].toLowerCase()===String(m.role).toLowerCase())||opts[0];
        if(o && m.group!=='Minion') m.hp=(+m.hp||0)+(+o[1])*L+(/Constitution/i.test(o[0])?(+m.con||10):0); }
      else if(/^Senses$/i.test(key)) m.senses=add(m.senses,v.replace(/^[A-Z](?=[a-z])/,x=>x.toLowerCase()),', ');
      else if(/^Resist(ance)?$/i.test(key)) m.resist=byType(m.resist,this.forLevel(v,L));
      else if(/^Immune$/i.test(key)) m.immune=add(m.immune,v,', ');
      else if(/^Vulnerable$/i.test(key)) m.vuln=byType(m.vuln,this.forLevel(v,L));
      else if(/^(Weapon Proficiency|Armor Proficiency|Trained Skills|Class Features|Powers?|Skills|Implements?)$/i.test(key)) m.notes=add(m.notes,`${t.name}: ${key} ${v}`,'\n');
      else m.other=add(m.other,`${key} ${this.forLevel(v,L)}`,'\n');
    }
    m.powers.push(...this.powersIn(t.nodes,L));
    (m.templates ||= []).push(t.name); this.appliedName(m);
  },
  // a theme's powers (Dungeon Master's Guide 2): those written in its text, not the sample monster's
  themePowers(html,L){
    const box=document.createElement('div'); box.innerHTML=html;
    for(const x of box.querySelectorAll('.sample')) x.remove();
    const nodes=[...box.querySelectorAll('p.tpower, p.flavorIndent')].filter(n=>!n.closest('.sample'));
    const skill=[...box.querySelectorAll('p')].find(p=>/^\s*Skill Modification:/i.test(p.textContent));
    return {powers:this.powersIn(nodes,L), skill:skill ? skill.textContent.replace(/^\s*Skill Modification:\s*/i,'').trim() : ''};
  },
  // every power of the library's monsters, read once (a few seconds) and kept until the library changes;
  // identical powers are one entry with the monsters that have them
  async powerIndex(progress){
    if(this._pidx) return this._pidx;
    const sig=MON_READER+'|'+await loadKey('libsig'), saved=await loadKey('monpowers');     // (read again when the library or the reader changes)
    if(saved && saved.sig===sig && saved.list){ this._pidx=saved.list; return this._pidx; }
    const L=lib.monster, iN=L.cols.indexOf('Name'), iL=L.cols.indexOf('Level'), iR=L.cols.indexOf('CombatRole'), iG=L.cols.indexOf('GroupRole');
    const map=new Map(), rows=L.rows.filter(r=>L.data[r[0]]);
    for(let i=0;i<rows.length;i++){
      const r=rows[i], m=this.read(L.data[r[0]]);
      for(const p of m.powers){
        if(!p.name && !p.lines.length) continue;
        const key=JSON.stringify([p.act,p.icon,p.name,p.kw,p.use,p.useX,p.lines]);
        let x=map.get(key);
        if(!x){ x={act:p.act, icon:p.icon, name:p.name, kw:p.kw, use:p.use, useX:p.useX, lines:p.lines, from:[]}; map.set(key,x); }
        x.from.push([r[0], r[iN], m.level, m.role, m.group]);
      }
      if(i%150===149){ progress&&progress(i+1,rows.length); await new Promise(z=>setTimeout(z,0)); }
    }
    this._pidx=[...map.values()]; await saveKey('monpowers',{sig, list:this._pidx});
    return this._pidx;
  },
  // a power's heading: "⚔ Claw (fire) ✦ At-Will", "Recharge ⚄ ⚅", "Aura 1"
  useHtml(p){
    if(!p.use) return '';
    if(p.use==='Recharge'){ const n=+p.useX; return ' ✦ <b>Recharge</b> '+(n>=2&&n<=6 ? MON_DICE.slice(n-1).join(' ') : this.esc(p.useX||'')); }
    return ' ✦ <b>'+p.use+'</b>'+(p.useX ? ' '+this.esc(p.useX) : '');
  },
  // the stat block, in the newer layout (as the Monster Vault and later books print it)
  html(m){
    const e=s=>this.esc(s), L=+m.level||1, minion=m.group==='Minion';
    const typeLine=[m.size, m.origin, m.type].filter(Boolean).join(' ')+(m.kw?` (${m.kw})`:'');
    const lvl=`Level ${L} ${m.group!=='Standard'?m.group+' ':''}${m.role}${m.leader?' (Leader)':''}`;
    const others=[m.resist?'<b>Resist</b> '+e(m.resist):'', m.immune?'<b>Immune</b> '+e(m.immune):'', m.vuln?'<b>Vulnerable</b> '+e(m.vuln):'',
      +m.saves?'<b>Saving Throws</b> +'+(+m.saves):'', +m.ap?'<b>Action Points</b> '+(+m.ap):''].filter(Boolean);
    const extra=String(m.other||'').split('\n').map(x=>x.trim()).filter(Boolean).map(e);
    const hp=minion ? '<b>HP</b> 1; a missed attack never damages a minion.' : `<b>HP</b> ${+m.hp||0}; <b>Bloodied</b> ${Math.floor((+m.hp||0)/2)}`;
    let out=`<h1 class=monster>${e(m.name)}<br><span class=type>${e(typeLine)}</span><br><span class=level>${e(lvl)}<span class=xp> XP ${this.xp(m)}</span></span></h1>`
      +`<table class=bodytable><tr><td>${hp}<td class=rightalign><b>Initiative</b> ${this.sign(m.init)}`
      +`<tr><td><b>AC</b> ${+m.ac||0}, <b>Fortitude</b> ${+m.fort||0}, <b>Reflex</b> ${+m.ref||0}, <b>Will</b> ${+m.will||0}<td class=rightalign><b>Perception</b> ${this.sign(m.perc)}`
      +`<tr><td><b>Speed</b> ${e(m.speed||'6')}<td class=rightalign>${e(m.senses)}`
      +(others.length||extra.length ? `<tr><td colspan=2>${[others.join('; '), ...extra].filter(Boolean).join('<br>')}` : '')+'</table>';
    for(const g of ACTION_GROUPS){
      const ps=(m.powers||[]).filter(p=>(p.act||'Standard Actions')===g); if(!ps.length) continue;
      out+=`<h2>${g}</h2>`;
      for(const p of ps){
        out+=`<p class='flavor alt'>${p.icon?p.icon+' ':''}<b>${e(p.name)}</b>${p.kw?' ('+e(p.kw)+')':''}${this.useHtml(p)}</p>`;
        for(const l of p.lines||[]) if(String(l.t||'').trim()) out+=`<p class=flavorIndent>${l.l?'<i>'+e(l.l)+':</i> ':''}${e(l.t)}</p>`;
      }
    }
    const ab=k=>`<b>${k[1]}</b> ${+m[k[0]]||10} (${this.sign(this.mod(m[k[0]],L))})`, sp='                ';
    out+=`<p class='flavor alt'>${m.skills?'<b>Skills</b> '+e(m.skills)+'<br> ':''}${[MON_ABIL[0],MON_ABIL[2],MON_ABIL[4]].map(ab).join(sp)}<br>${[MON_ABIL[1],MON_ABIL[3],MON_ABIL[5]].map(ab).join(sp)}</p>`;
    out+=`<p class=flavor><b>Alignment</b> ${e(m.align||'unaligned')}       <b> Languages</b> ${e(m.langs||'—')}${m.equip?'<br><b>Equipment</b>: '+e(m.equip):''}</p>`;
    if(m.notes) out+=`<p class=flavor>${e(m.notes).replace(/\n/g,'<br>')}</p>`;
    return out;
  },

  /* ---------- reading a stat block (either layout) into the form ---------- */
  read(html){
    const box=document.createElement('div'); renderInto(box,'monster',null,html);
    const m=this.blank(), T=x=>(x?.textContent||'').replace(/\s+/g,' ').trim();
    const h1=box.querySelector('h1'); if(!h1) return m;
    m.name=T(h1.firstChild);
    // "Small natural humanoid (goblin)"
    // (keywords in brackets; some add a race after a comma: "humanoid (cold), goblin")
    let ty=T(h1.querySelector('.type')); const kw=/\(([^)]*)\)/.exec(ty), after=/,\s*(.*)$/.exec(ty.replace(/\([^)]*\)/,''));
    m.kw=[kw?.[1].trim(), after?.[1].trim()].filter(Boolean).join(', '); ty=ty.replace(/\([^)]*\)/,'').replace(/,.*$/,'').trim();
    const w=ty.split(/\s+/); m.size=MON_SIZES.find(s=>s.toLowerCase()===(w[0]||'').toLowerCase()) ? MON_SIZES.find(s=>s.toLowerCase()===w[0].toLowerCase()) : ''; if(m.size) w.shift();
    if(MON_ORIGINS.includes((w[0]||'').toLowerCase())) m.origin=w.shift().toLowerCase(); else m.origin='';
    m.type=w.join(' ').replace(/\s*,.*$/,'').toLowerCase();
    // "Level 5 Elite Soldier (Leader)"
    const lv=T(h1.querySelector('.level')).replace(/XP.*$/,'');
    m.level=+(/Level\s+(\d+)/.exec(lv)||[])[1]||1; m.group=MON_GROUPS.find(g=>new RegExp('\\b'+g+'\\b').test(lv))||'Standard';
    m.role=MON_ROLES.find(r=>new RegExp('\\b'+r+'\\b').test(lv))||'Skirmisher'; m.leader=/\(Leader\)/.test(lv);
    // the core stats: one part per line (and per gap or semicolon)
    const stat=h1.nextElementSibling?.matches('p.flavor:not(.alt)') ? h1.nextElementSibling : null, other=[];
    if(stat) for(const seg of stat.innerHTML.split(/<br\s*\/?>|<span class="gap"><\/span>/i)){
      const t=T(Object.assign(document.createElement('div'),{innerHTML:seg})); if(!t) continue;
      if(/^Senses\b/.test(t)){ const s=t.replace(/^Senses\s*/,''), pm=/Perception\s*([+-]\d+)/i.exec(s); if(pm) m.perc=+pm[1];
        m.senses=s.replace(/Perception\s*[+-]\d+\s*[;,]?\s*/i,'').trim().replace(/^[A-Z](?=[a-z])/,x=>x.toLowerCase()); continue; }
      if(/^AC\b/.test(t)){ const n=k=>+((new RegExp('\\b'+k+'\\s+(\\d+)')).exec(t)||[])[1]||0; m.ac=n('AC'); m.fort=n('Fortitude'); m.ref=n('Reflex'); m.will=n('Will'); continue; }
      if(/^Speed\b/.test(t)){ m.speed=t.replace(/^Speed\s*/,''); continue; }
      const rest=[];
      for(const part of t.split(/;\s*/)){
        let x;
        if((x=/^Initiative\s*([+-]?\d+)/.exec(part))) m.init=+x[1];
        else if((x=/^HP\s*(\d+)/.exec(part))) m.hp=+x[1];
        else if(/^Bloodied\b|missed attack never damages a minion/i.test(part)) {}
        else if((x=/^Saving Throws?\s*\+?(\d+)/i.exec(part))) m.saves=+x[1];
        else if((x=/^Action Points?\s*(\d+)/i.exec(part))) m.ap=+x[1];
        else if((x=/^Resist(?:ance)?\s+(.*)/i.exec(part))) m.resist=x[1];
        else if((x=/^Immune\s+(.*)/i.exec(part))) m.immune=x[1];
        else if((x=/^Vulnerable\s+(.*)/i.exec(part))) m.vuln=x[1];
        else if((x=/^Perception\s*([+-]\d+)/i.exec(part))) m.perc=+x[1];
        else rest.push(part);
      }
      if(rest.length) other.push(rest.join('; '));
    }
    m.other=other.join('\n');
    // the powers, under their headings; the end block (skills, abilities, alignment) after them
    let act='Traits'; const tail=[];
    for(const n of box.children){
      if(n===h1 || n===stat) continue;
      if(n.tagName==='H2'){ act=ACTION_GROUPS.includes(n.textContent.trim()) ? n.textContent.trim() : 'Traits'; continue; }
      if(n.matches('p.flavor.alt') && !/<b>\s*(Skills|Str|Alignment|Languages|Equipment)\b/.test(n.innerHTML) && !n.querySelector('.statcols')){
        m.powers.push(this.readPower(n,act)); continue; }
      if(n.matches('p.flavorIndent') && m.powers.length && !tail.length){
        // "<i>Attack:</i> ..." (the label may hold a keyword link): the label, and the text after it
        const p=m.powers[m.powers.length-1], i=n.firstElementChild, lead=n.firstChild===i || !String(n.firstChild?.textContent||'').trim();
        if(i && i.tagName==='I' && lead){ const lab=T(i).replace(/:\s*$/,''), all=T(n); p.lines.push({l:lab, t:all.slice(T(i).length).replace(/^\s*:?\s*/,'')}); }
        else p.lines.push({l:'', t:T(n)});
        continue; }
      if(n.matches('p.publishedIn')){ m.notes=('Based on '+m.name+'. '+T(n)).trim(); continue; }
      // (line breaks and the ability columns' cells kept apart)
      const d=document.createElement('div'); d.innerHTML=n.innerHTML.replace(/<span class="term"[^>]*>(.*?)<\/span>/gi,'$1').replace(/<br\s*\/?>|<\/span>|<\/div>/gi,'$&\n'); tail.push(d.textContent.replace(/[ \t]+/g,' '));
    }
    const all=tail.join('\n');
    const g=re=>(re.exec(all)||[])[1]?.trim()||'';
    m.skills=g(/Skills\s+(.*?)(?=\n|\bStr\b|$)/).replace(/[,\s]+$/,'');
    for(const [k,l] of MON_ABIL){ const v=g(new RegExp('\\b'+l+'\\s+(\\d+)')); if(v) m[k]=+v; }
    m.align=g(/Alignment\s+(.*?)(?=\s*Languages\b|\n|$)/)||'unaligned'; m.langs=g(/Languages\s+(.*?)(?=\n|Equipment|$)/).replace(/^—$/,'');
    m.equip=g(/Equipment:?\s+(.*?)(?=\n|$)/).replace(/\s+,/g,',').replace(/\s+\.$/,'').replace(/\.$/,'');
    return m;
  },
  readPower(h,act){
    const p={id:Play.id(), act, icon:'', name:'', kw:'', use:'', useX:'', lines:[]};
    // the icon before the name, the name (the first bold), and the rest of the line as text
    const b=h.querySelector('b'), before=[], after=[]; let seen=false;
    for(const n of h.childNodes){ if(n===b){ seen=true; continue; } (seen?after:before).push(n.textContent); }
    const icon=before.join('').trim();
    p.icon=MON_ICONS.some(([k])=>k===icon) ? icon : (icon.split(/\s+/).find(x=>MON_ICONS.some(([k])=>k===x))||'');
    p.name=(b?.textContent||'').trim();
    const rest=after.join('').replace(/\s+/g,' ').trim();
    const usage=t=>{ const u=/\b(at-will|encounter|daily|recharges?|aura)\b(.*)$/i.exec(t); if(!u) return false;
      p.use=MON_USES.find(x=>x.toLowerCase()===u[1].toLowerCase().replace(/s$/,''));
      let x=u[2].replace(/^[\s;,]+/,'').trim();
      // "(recharges when first bloodied, Fire)": the recharge, then keywords
      if(p.use==='Recharge' && /^when\b/i.test(x) && x.includes(',')){ const k=x.slice(x.indexOf(',')+1).split(',').map(y=>y.trim()).filter(y=>y && !/^(at-will|encounter|daily)$/i.test(y)).join(', '); x=x.slice(0,x.indexOf(',')).trim(); if(k) p.kw=p.kw ? p.kw+', '+k : k; }
      if(p.use==='Recharge'){ const d=[...x].map(c=>MON_DICE.indexOf(c)).filter(i=>i>=0); x=d.length ? String(Math.min(...d)+1) : (/^(\d)\+?/.exec(x)||[])[1] || x; }
      // "aura 1; any enemy that enters the aura…": the size, and what it does as a line
      if(p.use==='Aura' && /^\d+\s*;/.test(x)){ p.lines.push({l:'', t:x.slice(x.indexOf(';')+1).trim()}); x=x.slice(0,x.indexOf(';')).trim(); }
      p.useX=x; return true; };
    for(const part of rest.split('✦').map(x=>x.trim()).filter(Boolean)){
      const par=/^\((.*)\)$/.exec(part);
      if(par){ if(!usage(par[1])) p.kw=p.kw ? p.kw+', '+par[1] : par[1];
        else { const when=/(?:^|[;,]\s*)((?:immediate|opportunity|free|no action)[^;]*|when [^;]*)/i.exec(par[1]); if(when && !/^(at-will|encounter|daily|recharge)/i.test(when[1])) p.lines.push({l:'Trigger', t:when[1].trim()}); } }
      else if(!usage(part)) p.kw=p.kw ? p.kw+', '+part : part;
    }
    return p;
  },
};

Object.assign(Camp,{
  // the campaign's custom monsters
  monList(c){ return Object.values(this.entries(c)).filter(x=>x.cat==='monster' && x.custom).sort((a,b)=>a.name.localeCompare(b.name)); },
  monUsedBy(c,id){ return (c.encounters||[]).filter(e=>e.threats.some(t=>t.ref===id)); },

  /* ---------- the page: the list, or the form ---------- */
  monstersPage(c){
    if(this.monDraft && this.monDraft.camp!==c.id) this.monDraft=null;
    if(this.monDraft) return this.monEditor(c);
    if(!MONSTER_BUILD) return el('div',{}, el('h2',{text:'Custom Monsters'}), el('p',{class:'muted',text:'The core library has no "Monster Builder Rules": update the program\'s core library to make monsters.'}));
    const list=this.monList(c);
    const fileIn=el('input',{type:'file',accept:'.json',multiple:true,hidden:true,onchange:()=>{ this.entryImport(fileIn.files); fileIn.value=''; }});
    const card=cp=>{
      const used=this.monUsedBy(c,cp.id), m=cp.custom;
      const del=el('button',{type:'button',class:'btn small',text:'Delete',onclick:ev=>{ ev.stopPropagation(); this.entryDelete(c,cp); }});
      const copy=el('button',{type:'button',class:'btn small',text:'Copy',onclick:ev=>{ ev.stopPropagation();
        const x=JSON.parse(JSON.stringify(cp)); x.id='cp-'+Play.id(); x.name+=' (copy)'; x.custom.name=x.name; x.html=MonBuild.html(x.custom); x.added=Date.now(); this.entries(c)[x.id]=x; this.changed(); }});
      const exp=el('button',{type:'button',class:'btn small',text:'Export…',onclick:ev=>{ ev.stopPropagation(); this.entryExport([cp]); }});
      return el('div',{class:'dmcamp dmenc',role:'button',tabindex:0,onclick:()=>this.monOpen(c,{cp}),onkeydown:ev=>{ if(ev.key==='Enter') this.monOpen(c,{cp}); }},
        el('div',{}, el('b',{class:'dmcampn',text:cp.name}),
          el('div',{class:'small',text:`Level ${m.level} ${m.group!=='Standard'?m.group+' ':''}${m.role}${m.leader?' (Leader)':''} · ${(cp.xp||0).toLocaleString()} XP`}),
          el('div',{class:'muted small',text:[m.size,m.origin,m.type].filter(Boolean).join(' ')+(m.kw?` (${m.kw})`:'')}),
          used.length ? el('div',{class:'small dmencwhere',text:'In: '+used.map(e=>e.name).join(', ')}) : null),
        el('div',{class:'brow'}, copy, exp, del));
    };
    return el('div',{},
      el('div',{class:'dmhead'}, el('h2',{text:'Custom Monsters'}), el('span',{class:'grow'}),
        el('button',{type:'button',class:'btn',text:'Import…',title:'A monster file exported from a campaign',onclick:()=>fileIn.click()}), fileIn,
        el('button',{type:'button',class:'btn',text:'From a library monster…',title:'Start from a monster of the compendium: change what you like',onclick:()=>this.monPickLib(c)}),
        el('button',{type:'button',class:'btn primary',text:'+ New monster',title:'Start from the rules\' numbers for a level and role',onclick:()=>this.monOpen(c,{})})),
      list.length ? el('div',{class:'dmcamps'}, ...list.map(card))
        : el('p',{class:'muted',text:'No custom monsters yet. Make one from the rules, start from a library monster, or right-click a monster in the encounter builder and choose Edit.'}));
  },
  // a library monster to start from: search by name
  monPickLib(c){
    const L=lib.monster; if(!L) return;
    const iN=L.cols.indexOf('Name'), iL=L.cols.indexOf('Level'), iR=L.cols.indexOf('CombatRole'), iG=L.cols.indexOf('GroupRole');
    const q=el('input',{type:'search',placeholder:'Monster name','aria-label':'Search monsters'}), out=el('div',{class:'dmblist monpick'});
    const fill=()=>{ const w=searchWords(q.value); out.replaceChildren();
      if(!w.length){ out.append(el('p',{class:'muted small',text:'Type a name.'})); return; }
      const hits=L.rows.filter(r=>wordsIn(w,searchNorm(r[iN]))).slice(0,60);
      out.append(...hits.map(r=>el('div',{class:'dmbrow',onclick:()=>{ d.close(); this.monOpen(c,{src:r[0]}); }},
        el('span',{class:'dmbname',text:r[iN]}), el('span',{class:'muted small',text:`Level ${r[iL]} ${/standard/i.test(r[iG])?'':r[iG]+' '}${r[iR]}`}))),
        hits.length ? '' : el('p',{class:'muted small',text:'None by that name.'})); };
    q.oninput=fill; fill();
    const d=this.window('Start from a library monster', el('div',{}, q, out)); setTimeout(()=>q.focus(),0);
  },
  // open the form: {cp} a campaign copy (a custom one, or any copy: it becomes custom when saved); {src} a library
  // monster (with the Newer math switch's numbers); {} a new one. back: {enc} to return to an encounter
  monOpen(c,{cp,src,back}={}){
    let m;
    if(cp) m=cp.custom ? JSON.parse(JSON.stringify(cp.custom)) : MonBuild.read(cp.html);
    else if(src) m=MonBuild.read(S.newMath ? this.mathHtml('monster',src,true) : lib.monster.data[src]);
    else { m=MonBuild.blank(); this.monFill(m); }
    for(const p of m.powers) p.id ||= Play.id();
    this.monDraft={camp:c.id, orig:cp?.id||null, src:cp?.src||src||null, m, saved:JSON.stringify(m), back:back||null};
    this.section='monsters'; this.enc=null; this.render();
  },
  monFill(m){ const r=MonBuild.rules(m); if(!r) return; Object.assign(m,{hp:r.hp, ac:r.ac, fort:r.fort, ref:r.ref, will:r.will, init:r.init, perc:r.perc, saves:r.saves, ap:r.ap}); },
  monClose(){ const D=this.monDraft; this.monDraft=null;
    if(D?.back?.enc){ this.section='encounters'; this.enc=D.back.enc; } this.render(); },
  // saving: into the copy it came from, or a new one; a copy that encounters use asks first
  monSave(c,asNew){
    const D=this.monDraft, m=D.m, html=MonBuild.html(m);
    const fields={name:m.name, html, level:+m.level||1, role:m.role, group:m.group, xp:MonBuild.xp(m), custom:JSON.parse(JSON.stringify(m)), edited:true};
    let cp=!asNew && D.orig && this.entry(D.orig,c);
    if(cp){ Object.assign(cp,fields); delete cp.auto; delete cp.newMath;
      for(const e of this.monUsedBy(c,cp.id)) for(const t of e.threats) if(t.ref===cp.id) Object.assign(t,{name:cp.name, level:cp.level, role:cp.role, group:cp.group, xp:cp.xp}); }
    else { cp={id:'cp-'+Play.id(), cat:'monster', src:D.src||null, added:Date.now(), ...fields}; this.entries(c)[cp.id]=cp;
      // saved as new from an encounter's monster: the new one joins that encounter, beside the old one
      if(asNew && D.orig && D.back?.enc){ const e=(c.encounters||[]).find(x=>x.id===D.back.enc), t=e?.threats.find(x=>x.ref===D.orig);
        if(t) e.threats.splice(e.threats.indexOf(t)+1,0,{...JSON.parse(JSON.stringify(t)), id:Play.id(), ref:cp.id, name:cp.name, level:cp.level, role:cp.role, group:cp.group, xp:cp.xp, count:1}); }
      D.orig=cp.id; }
    D.saved=JSON.stringify(m); this.changed();
  },

  /* ---------- templates and themes ---------- */
  // from an encounter's monster: the template or theme window over the encounter; once applied, where it goes:
  // Replace (the monster changes wherever it is used), Save as new (beside the old one in this encounter), or Cancel
  monApplyTo(c,e,t,kind){
    const cp=this.entry(t.ref), src=cp?.src||t.src||null;
    const html=cp ? cp.html : (S.newMath ? this.mathHtml('monster',t.ref,true) : lib.monster.data[t.ref]); if(!html) return;
    const m=cp?.custom ? JSON.parse(JSON.stringify(cp.custom)) : MonBuild.read(html); for(const p of m.powers) p.id ||= Play.id();
    const done=()=>{
      const what=kind==='template' ? (m.templates||[]).slice(-1)[0] : (m.themes||[]).slice(-1)[0];
      const fin=asNew=>{ d.close();
        this.monDraft={camp:c.id, orig:cp?.id||null, src, m, saved:'', back:{enc:e.id}, chosen:true};
        if(!cp){ this.monSave(c,true); const nid=this.monDraft.orig, x=this.entry(nid);           // (a library monster: its new copy takes its place)
          if(!asNew) for(const y of e.threats) if(y.ref===t.ref) Object.assign(y,{ref:nid, name:x.name, level:x.level, role:x.role, group:x.group, xp:x.xp});
          else e.threats.splice(e.threats.indexOf(t)+1,0,{...JSON.parse(JSON.stringify(t)), id:Play.id(), ref:nid, name:x.name, level:x.level, role:x.role, group:x.group, xp:x.xp, count:1}); }
        else this.monSave(c,asNew);
        this.monDraft=null; this.changed(); };
      const used=cp ? this.monUsedBy(c,cp.id) : [e];
      const d=this.window(`${what||'Applied'}: ${m.name}`, el('div',{class:'monapply'},
        el('p',{text:`${what} is applied to ${m.name} (now level ${m.level} ${m.group!=='Standard'?m.group+' ':''}${m.role}, ${MonBuild.xp(m).toLocaleString()} XP). Where should it go?`}),
        el('div',{class:'brow'},
          el('button',{type:'button',class:'btn primary',text:'Replace',title:used.length>1?`It changes in every encounter that uses it (${used.map(x=>x.name).join(', ')})`:'It changes in this encounter',onclick:()=>fin(false)}),
          el('button',{type:'button',class:'btn',text:'Save as new',title:'A new monster, added to this encounter beside the old one',onclick:()=>fin(true)}),
          el('button',{type:'button',class:'btn',text:'Cancel',title:'Nothing changes',onclick:()=>d.close()})),
        used.length>1 ? el('p',{class:'small muted',text:`It is used in ${used.length} encounters: ${used.map(x=>x.name).join(', ')}.`}) : ''));
    };
    if(kind==='template') this.monTemplatePick(m,done); else this.monThemePick(m,done);
  },
  monTemplatePick(m,redraw){
    const L=lib.monstertemplate; if(!L) return;
    const col=k=>L.cols.indexOf(k), iN=col('Name'), iK=col('Kind'), iR=col('Role'), iP=col('Prerequisite'), iB=col('SourceBook');
    const q=el('input',{type:'search',placeholder:'Template name','aria-label':'Search templates'}), list=el('div',{class:'dmblist tplist'}), detail=el('div',{class:'tpdetail'});
    const kind=el('select',{'aria-label':'Kind'}, ...[['','All'],['Functional','Functional'],['Class','Class']].map(([v,t])=>el('option',{value:v,text:t})));
    const show=r=>{
      const t=MonBuild.template(L.data[r[0]]); detail.replaceChildren();
      if(!t){ detail.append(el('p',{class:'muted small',text:'This entry has no template block to apply.'})); return; }
      const roles=t.roles.length ? t.roles : [m.role];
      const rs=roles.length>1 ? el('select',{'aria-label':'Role'}, ...roles.map(x=>el('option',{value:x,text:x}))) : null;
      const prev=el('div',{class:'entry dmsb tpprev'}); renderInto(prev,'monstertemplate',r[0]);
      detail.append(
        el('div',{class:'brow'}, el('b',{text:t.name}), el('span',{class:'muted small',text:` ${r[iR]}${r[iP]?' · Prerequisite: '+r[iP]:''}`}), el('span',{class:'grow'}),
          rs ? el('label',{class:'small'}, 'Role ', rs) : null,
          el('button',{type:'button',class:'btn small primary',text:`Apply to ${m.name||'the monster'}`,onclick:()=>{ MonBuild.applyTemplate(m,t,rs?rs.value:roles[0]); d.close(); redraw(); }})),
        el('p',{class:'small muted',text:`It becomes ${m.group==='Elite'||m.group==='Solo'?'solo':'elite'}; you can change anything afterwards, or leave without saving to undo it.`}),
        prev); };
    const fill=()=>{ const w=searchWords(q.value);
      const rows=L.rows.filter(r=>(!kind.value || r[iK]===kind.value) && (!w.length || wordsIn(w,searchNorm(r[iN]))));
      list.replaceChildren(...rows.map(r=>{ const x=el('div',{class:'dmbrow',onclick:()=>{ for(const y of list.children) y.classList.remove('on'); x.classList.add('on'); show(r); }},
        el('span',{class:'dmbname',text:r[iN]}), el('span',{class:'muted small',text:`${r[iK]} · ${r[iR]} · ${r[iB]}`})); return x; })); };
    q.oninput=fill; kind.onchange=fill; fill();
    const has=m.templates||[];
    const d=this.window('Apply a template', el('div',{class:'tpick'},
      has.length ? el('p',{class:'notice small',text:`It already has ${has.length>1?'the templates':'a template'}: ${has.join(', ')}. The Dungeon Master's Guide uses one template to make an elite, and a second only to make an elite into a solo; you can still apply another.`}) : '',
      el('div',{class:'brow'}, q, kind), el('div',{class:'tpcols'}, list, detail)));
    setTimeout(()=>q.focus(),0);
  },
  monThemePick(m,redraw){
    const L=lib.monstertheme; if(!L) return;
    const iN=L.cols.indexOf('Name'), iK=L.cols.indexOf('Kind'), iB=L.cols.indexOf('SourceBook');
    const list=el('div',{class:'dmblist tplist'}), detail=el('div',{class:'tpdetail'});
    const show=r=>{
      const th=MonBuild.themePowers(L.data[r[0]],+m.level||1), picks=th.powers.map(()=>false);
      const skillCk=el('input',{type:'checkbox',checked:!!th.skill});
      detail.replaceChildren(
        el('div',{class:'brow'}, el('b',{text:r[iN]}), el('span',{class:'muted small',text:' '+r[iB]}), el('span',{class:'grow'}),
          el('button',{type:'button',class:'btn small primary',text:'Add the ticked powers',onclick:()=>{
            th.powers.forEach((p,i)=>{ if(picks[i]) m.powers.push(p); });
            if(th.skill && skillCk.checked){ const x=/([+-]\d+)\s+bonus to\s+([A-Za-z ]+?)\s+checks/i.exec(th.skill), re=x && new RegExp('\\b'+x[2]+'\\s*([+-]\\d+)','i');
              if(x && re.test(m.skills||'')) m.skills=m.skills.replace(re,(y,v)=>x[2]+' '+MonBuild.sign(+v + +x[1]));
              else m.notes=(m.notes?m.notes+'\n':'')+r[iN]+': '+th.skill; }
            (m.themes ||= []).push(r[iN]); MonBuild.appliedName(m); d.close(); redraw(); }})),
        th.skill ? el('label',{class:'small'}, skillCk, ' Skill: '+th.skill) : '',
        el('p',{class:'small muted',text:th.powers.length ? `Tick the powers to add (numbers written for any level are made level ${m.level}'s). A theme usually adds one or two; the Dungeon Master's Guide 2 suggests replacing one of the monster's powers with one of these.` : 'This entry has no powers to add.'}),
        ...th.powers.map((p,i)=>el('label',{class:'tppow'}, el('input',{type:'checkbox',onchange:ev=>{ picks[i]=ev.target.checked; }}),
          el('div',{}, el('b',{text:(p.icon?p.icon+' ':'')+p.name}), el('span',{class:'muted',text:`${p.kw?' ('+p.kw+')':''}${p.use?' ✦ '+p.use+(p.useX?' '+p.useX:''):''} · ${p.act.replace(/ Actions$/,'')}`}),
            ...p.lines.map(l=>el('div',{class:'small'}, l.l?el('i',{text:l.l+': '}):null, l.t))))));
    };
    const rows=L.rows.filter(r=>r[iK]!=='Rules');
    list.append(...rows.map(r=>{ const x=el('div',{class:'dmbrow',onclick:()=>{ for(const y of list.children) y.classList.remove('on'); x.classList.add('on'); show(r); }},
      el('span',{class:'dmbname',text:r[iN]}), el('span',{class:'muted small',text:r[iB]})); return x; }));
    const has=m.themes||[];
    const d=this.window('Apply a theme', el('div',{class:'tpick'},
      has.length ? el('p',{class:'notice small',text:`It already has ${has.length>1?'the themes':'a theme'}: ${has.join(', ')}. A monster usually takes one theme (Dungeon Master's Guide 2); you can still add more.`}) : '',
      el('div',{class:'tpcols'}, list, detail)));
  },

  /* ---------- choosing a power from the library's monsters ---------- */
  monPowerPick(m,redraw){
    const kindOf=icon=>({'(⚔)':'melee','⚔':'melee','(➶)':'ranged','➶':'ranged','ᗕ':'close','✻':'area','☼':'aura'})[icon]||'none';
    const blankF=()=>({act:'',kind:'',basic:false,use:'',tool:'',inc:'',exc:'',only:false,lmin:'',lmax:'',q:'',adapt:true});
    const F=(this._ppF ||= blankF());
    const box=el('div',{class:'ppick'}), out=el('div',{class:'pplist'}), count=el('span',{class:'muted small'});
    let idx=null, shown=60;
    const words=v=>String(v||'').toLowerCase().split(/[,;]+/).map(x=>x.trim()).filter(Boolean);
    const sel=(k,label,opts)=>{ const s=el('select',{'aria-label':label,onchange:()=>{ F[k]=s.value; shown=60; fill(); }}, ...opts.map(([v,t])=>el('option',{value:v,text:t,selected:F[k]===v}))); return el('label',{class:'monf'}, el('span',{text:label}), s); };
    const inp=(k,label,ph,w)=>{ const i=el('input',{type:k==='lmin'||k==='lmax'?'number':'search',value:F[k],placeholder:ph||'','aria-label':label,style:w?`width:${w}px`:'',oninput:()=>{ F[k]=i.value; shown=60; fill(); }}); return el('label',{class:'monf'}, el('span',{text:label}), i); };
    const filters=el('div',{class:'ppfilters'},
      el('div',{class:'monrow'},
        sel('act','Action',[['','Any'],...ACTION_GROUPS.map(g=>[g,g.replace(/ Actions$/,'')])]),
        sel('kind','Kind',[['','Any'],['melee','Melee'],['ranged','Ranged'],['close','Close'],['area','Area'],['aura','Aura'],['none','No icon']]),
        el('label',{class:'monf monck'}, el('input',{type:'checkbox',checked:F.basic,onchange:ev=>{ F.basic=ev.target.checked; shown=60; fill(); }}), el('span',{text:'Basic attacks only'})),
        sel('use','Usage',[['','Any'],['At-Will','At-Will'],['Encounter','Encounter'],['Recharge','Recharge'],['Daily','Daily'],['Aura','Aura'],['-','None']]),
        sel('tool','Weapon',[['','Any'],['weapon','Weapon'],['implement','Implement'],['neither','Neither']])),
      el('div',{class:'monrow'},
        inp('inc','Has the keywords','fire, charm',170), inp('exc','Not the keywords','poison, fear',170),
        el('label',{class:'monf monck',title:'Only powers whose keywords are all among "Has the keywords" (and the Weapon choice): with nothing typed there, powers without keywords'},
          el('input',{type:'checkbox',checked:F.only,onchange:ev=>{ F.only=ev.target.checked; shown=60; fill(); }}), el('span',{text:'No other keywords'})),
        inp('lmin','From level','1',70), inp('lmax','To level','30',70), inp('q','Name or text','',200)),
      el('div',{class:'brow'}, el('label',{class:'small'}, el('input',{type:'checkbox',checked:F.adapt,onchange:ev=>{ F.adapt=ev.target.checked; shown=60; fill(); }}),
        ` Adjust its attack and damage to this monster (level ${m.level}${m.group!=='Standard'?' '+m.group:''} ${m.role}): the list shows them adjusted`), el('span',{class:'grow'}), count,
        el('button',{type:'button',class:'btn small',text:'Clear the filters',onclick:()=>{ Object.assign(F,blankF()); d.close(); this.monPowerPick(m,redraw); }})));
    const fill=()=>{
      if(!idx) return;
      const inc=words(F.inc), exc=words(F.exc), q=searchWords(F.q), lo=+F.lmin||0, hi=+F.lmax||99;
      const hits=idx.filter(p=>{
        if(F.act && p.act!==F.act) return false;
        if(F.kind && kindOf(p.icon)!==F.kind) return false;
        if(F.basic && !/^\(/.test(p.icon)) return false;
        if(F.use==='-' ? p.use : F.use && p.use!==F.use) return false;
        const kw=words(p.kw);
        if(F.tool==='weapon' && !kw.includes('weapon') || F.tool==='implement' && !kw.includes('implement') || F.tool==='neither' && (kw.includes('weapon')||kw.includes('implement'))) return false;
        if(inc.some(k=>!kw.includes(k)) || exc.some(k=>kw.includes(k))) return false;
        if(F.only && kw.some(k=>!inc.includes(k) && !(k===F.tool))) return false;
        if(lo||hi<99){ if(!p.from.some(f=>f[2]>=lo && f[2]<=hi)) return false; }
        if(q.length && !wordsIn(q, searchNorm(p.name+' '+p.lines.map(l=>l.l+' '+l.t).join(' ')))) return false;
        return true; });
      // adjusted: each power as it would be for this monster; those that come out the same are one row
      let list=hits;
      if(F.adapt){ const map=new Map();
        for(const p of hits) for(const f of p.from){ if(f[2]<lo || f[2]>hi) continue;
          const q=MonBuild.adapt(p,{level:f[2], role:f[3], group:f[4]},m); delete q.id;
          const key=JSON.stringify([q.act,q.icon,q.name,q.kw.toLowerCase(),q.use,q.useX,q.lines]);
          const x=map.get(key); if(x) x.from.push(f); else map.set(key,{...q, from:[f]}); }
        list=[...map.values()]; }
      count.textContent=list.length.toLocaleString()+' power'+(list.length===1?'':'s');
      out.replaceChildren(...list.slice(0,shown).map(p=>{
        const f=p.from[0], more=p.from.length-1;
        const add=()=>{ const q={...JSON.parse(JSON.stringify(p)), id:Play.id()}; delete q.from; m.powers.push(q); d.close(); redraw(); };
        return el('div',{class:'pprow',role:'button',tabindex:0,title:'Add it to the monster',onclick:add,onkeydown:ev=>{ if(ev.key==='Enter') add(); }},
          el('div',{class:'pphead'}, el('b',{text:(p.icon?p.icon+' ':'')+(p.name||'(no name)')}), p.kw ? el('span',{class:'muted',text:` (${p.kw})`}) : null,
            p.use ? el('span',{text:` ✦ ${p.use}${p.useX?' '+(p.use==='Recharge' && /^\d$/.test(p.useX) ? p.useX+(p.useX==='6'?'':'+') : p.useX):''}`}) : null,
            el('span',{class:'grow'}), el('span',{class:'muted small',text:(p.act||'').replace(/ Actions$/,'')})),
          el('div',{class:'small muted',text:`${f[1]} (level ${f[2]}${f[4]&&f[4]!=='Standard'?' '+f[4]:''} ${f[3]})${more?` and ${more} more`:''}`,title:p.from.map(x=>`${x[1]} (level ${x[2]})`).join('\n')}),
          ...p.lines.slice(0,4).map(l=>el('div',{class:'small ppline'}, l.l ? el('i',{text:l.l+': '}) : null, l.t)));
      }), list.length>shown ? el('button',{type:'button',class:'btn small',text:`Show more (${(list.length-shown).toLocaleString()} left)`,onclick:()=>{ shown+=100; fill(); }}) : '',
        list.length ? '' : el('p',{class:'muted small',text:'No power matches.'}));
    };
    box.append(filters, out);
    const d=this.window('Add a power from the library', box);
    if(this._pidxOk || MonBuild._pidx){ MonBuild.powerIndex().then(x=>{ idx=x; fill(); }); }
    else { const bar=el('div',{class:'small muted',text:'Reading the powers of the library\'s monsters (once)…'}); out.replaceChildren(bar);
      MonBuild.powerIndex((i,n)=>{ bar.textContent=`Reading the powers of the library's monsters (once): ${Math.round(i/n*100)}%`; }).then(x=>{ idx=x; this._pidxOk=true; fill(); }); }
  },

  /* ---------- the form, with the stat block beside it ---------- */
  monEditor(c){
    const D=this.monDraft, m=D.m;
    const preview=el('div',{class:'entry dmsb monprev'});
    const hints=[];                                           // the rules' numbers beside the fields, kept up to date
    const dirty=()=>JSON.stringify(m)!==D.saved;
    const state=el('span',{class:'small muted'}), saveBtn=el('button',{type:'button',class:'btn small primary',text:'Save'});
    const ask=el('div',{class:'scask',hidden:true});
    const refresh=()=>{ renderInto(preview,'monster',null,MonBuild.html(m)); const r=MonBuild.rules(m); for(const h of hints) h(r);
      const d=dirty(); saveBtn.disabled=!d && !!D.orig; state.textContent=d ? 'Not saved' : D.orig ? 'Saved' : 'Not in the campaign yet: it is added when you save'; };
    const redraw=()=>this.render();
    // fields
    const num=(k,label,opt={})=>{ const i=el('input',{type:'number',value:m[k]??0,min:opt.min??-99,max:opt.max??999,class:'monnum','aria-label':label,oninput:()=>{ m[k]=+i.value||0; if(opt.re) opt.re(); refresh(); }});
      const hint=opt.rule ? el('span',{class:'monhint'}) : null;
      if(hint) hints.push(r=>{ const v=r?.[opt.rule]; hint.textContent=v==null?'':'rules '+(opt.signed?MonBuild.sign(v):v); hint.classList.toggle('off',v!==+m[k]); });
      return el('label',{class:'monf'}, el('span',{text:label}), i, hint); };
    const txt=(k,label,ph,wide)=>{ const i=el('input',{type:'text',value:m[k]||'',placeholder:ph||'','aria-label':label,oninput:()=>{ m[k]=i.value; refresh(); }});
      return el('label',{class:'monf'+(wide?' wide':'')}, el('span',{text:label}), i); };
    const sel=(k,label,opts,re)=>{ const s=el('select',{'aria-label':label,onchange:()=>{ m[k]=s.value; if(re) re(); refresh(); }}, ...opts.map(o=>el('option',{value:o,text:o||'(none)',selected:m[k]===o})));
      return el('label',{class:'monf'}, el('span',{text:label}), s); };
    const area=(k,label,ph,rows=2)=>{ const t=el('textarea',{rows,placeholder:ph||'','aria-label':label,oninput:()=>{ m[k]=t.value; refresh(); }}); t.value=m[k]||'';
      return el('label',{class:'monf wide'}, el('span',{text:label}), t); };
    const sec=(title,...kids)=>el('section',{class:'monsec'}, el('h3',{text:title}), ...kids);
    const lvl=num('level','Level',{min:1,max:40});
    { const i=lvl.querySelector('input'); let was=+m.level||1;
      i.oninput=null; i.onchange=()=>{ const v=Math.max(1,Math.min(40,Math.round(+i.value||1))); MonBuild.relevel(m,was,v); was=v; redraw(); }; }
    const basics=sec('The monster',
      el('div',{class:'monrow'}, txt('name','Name','',true)),
      el('div',{class:'monrow'}, lvl, sel('role','Role',MON_ROLES), sel('group','Group',MON_GROUPS),
        el('label',{class:'monf monck'}, el('input',{type:'checkbox',checked:!!m.leader,onchange:ev=>{ m.leader=ev.target.checked; refresh(); }}), el('span',{text:'Leader'})),
        (()=>{ const x=el('span',{class:'monxp'}); hints.push(()=>{ x.textContent=MonBuild.xp(m).toLocaleString()+' XP'; }); return el('div',{class:'monf'}, el('span',{text:'Worth'}), x); })()),
      el('div',{class:'monrow'}, sel('size','Size',MON_SIZES), sel('origin','Origin',['',...MON_ORIGINS]), sel('type','Type',MON_TYPES.includes(m.type)?MON_TYPES:[...MON_TYPES,m.type]), txt('kw','Keywords','goblin, undead')),
      el('div',{class:'brow montmpl'},
        el('button',{type:'button',class:'btn small',text:'Apply a template…',title:'A functional or class template (Dungeon Master\'s Guide): makes it elite (an elite becomes solo) and adds its numbers and powers',disabled:!lib.monstertemplate||m.group==='Minion',onclick:()=>this.monTemplatePick(m,redraw)}),
        el('button',{type:'button',class:'btn small',text:'Apply a theme…',title:'A monster theme (Dungeon Master\'s Guide 2): choose which of its powers to add',disabled:!lib.monstertheme,onclick:()=>this.monThemePick(m,redraw)}),
        (m.templates||[]).length||(m.themes||[]).length ? el('span',{class:'small muted',text:[(m.templates||[]).length?'Templates: '+m.templates.join(', '):'', (m.themes||[]).length?'Themes: '+m.themes.join(', '):''].filter(Boolean).join(' · ')}) : null,
        m.group==='Minion' ? el('span',{class:'small muted',text:'(a minion takes no template)'}) : null));
    const numbers=sec('Numbers',
      el('div',{class:'brow monfill'}, el('button',{type:'button',class:'btn small',text:'Fill in from the rules',title:'Hit points, defenses, initiative, Perception, saving throws and action points for its level, role, group and abilities',onclick:()=>{ this.monFill(m); redraw(); }}),
        el('span',{class:'muted small',text:'"rules" beside a number shows what the rules give; it is greyed out when yours is the same.'})),
      el('div',{class:'monrow'}, num('hp','Hit points',{rule:'hp',min:0,max:9999}), num('init','Initiative',{rule:'init',signed:true}), num('perc','Perception',{rule:'perc',signed:true}),
        num('saves','Saving throws +',{rule:'saves',min:0,max:20}), num('ap','Action points',{rule:'ap',min:0,max:5})),
      el('div',{class:'monrow'}, num('ac','AC',{rule:'ac'}), num('fort','Fortitude',{rule:'fort'}), num('ref','Reflex',{rule:'ref'}), num('will','Will',{rule:'will'})),
      el('p',{class:'monhint wide montip',text:'Tip: the rules give the same number for Fortitude, Reflex and Will. Published monsters usually move one or two points between them to suit the creature (a quick flier higher Reflex, a hulking brute higher Fortitude), keeping the same total.'}),
      el('div',{class:'monrow'}, txt('speed','Speed','6, fly 8 (hover)'), txt('senses','Senses','darkvision'), txt('resist','Resist','10 fire'), txt('immune','Immune','poison'), txt('vuln','Vulnerable','5 radiant')),
      el('div',{class:'monrow'}, ...MON_ABIL.map(([k,l])=>num(k,l,{min:1,max:40}))),
      el('div',{class:'monrow'}, area('other','Other lines at the top','Regeneration 5 (if it takes radiant damage, regeneration doesn\'t function on its next turn)',2)));
    // the powers
    const powerEl=(p,ix)=>{
      const set=(k,v)=>{ p[k]=v; refresh(); };
      const name=el('input',{type:'text',value:p.name,placeholder:'Power name','aria-label':'Power name',class:'monpname',oninput:()=>set('name',name.value)});
      const act=el('select',{'aria-label':'Kind of action',onchange:()=>set('act',act.value)}, ...ACTION_GROUPS.map(g=>el('option',{value:g,text:g,selected:(p.act||'Standard Actions')===g})));
      const icon=el('select',{'aria-label':'Icon',onchange:()=>{ set('icon',icon.value); }}, ...MON_ICONS.map(([v,t])=>el('option',{value:v,text:t,selected:p.icon===v})));
      const use=el('select',{'aria-label':'Usage',onchange:()=>{ p.use=use.value; if(p.use!=='Recharge' && /^\d$/.test(p.useX)) p.useX=''; redraw(); }}, ...MON_USES.map(v=>el('option',{value:v,text:v||'(none)',selected:p.use===v})));
      const useX=p.use==='Recharge' ? el('select',{'aria-label':'Recharge on',onchange:()=>set('useX',useX.value)},
          ...['6','5','4','3','2'].map(v=>el('option',{value:v,text:v+(v==='6'?'':'+')+' ('+MON_DICE.slice(+v-1).join('')+')',selected:String(p.useX)===v})),
          el('option',{value:'when first bloodied',text:'when first bloodied',selected:p.useX==='when first bloodied'}),
          ...(/^\d$|^when first bloodied$|^$/.test(p.useX||'') ? [] : [el('option',{value:p.useX,text:p.useX,selected:true})]))
        : p.use ? el('input',{type:'text',value:p.useX||'',placeholder:p.use==='Aura'?'size (1)':'(more)','aria-label':'Usage detail',class:'monusex',oninput:ev=>set('useX',ev.target.value)}) : null;
      const kw=el('input',{type:'text',value:p.kw||'',placeholder:'keywords (fire, weapon)','aria-label':'Keywords',class:'monkw',oninput:()=>set('kw',kw.value)});
      const lineEl=(l,j)=>{
        const lab=el('select',{'aria-label':'Line',onchange:()=>{ l.l=lab.value; refresh(); }}, ...[...new Set([...MON_LINES, l.l])].map(v=>el('option',{value:v,text:v||'(plain)',selected:l.l===v})));
        // a line can be written for any level: "level + 3 vs. Will", "1d8 + one-half level" (or "1/2 level") are kept as
        // written here and worked out for the monster's level in the stat block, and again when the level changes
        const t=el('textarea',{rows:1,'aria-label':'Text',title:'Write "level + 3" or "one-half level" (or "1/2 level") to have a number follow the monster\'s level',
          oninput:()=>{ const v=t.value, w=MonBuild.forLevel(v,+m.level||1); if(w!==v){ l.lv=v; l.t=w; } else { delete l.lv; l.t=v; } refresh(); }});
        t.value=l.lv||l.t||'';
        return el('div',{class:'monline'}, lab, t, el('button',{type:'button',class:'logdel',text:'×',title:'Remove the line',onclick:()=>{ p.lines.splice(j,1); redraw(); }})); };
      const ruleNote=el('div',{class:'monhint wide'});
      hints.push(r=>{ if(!r){ ruleNote.textContent=''; return; } const dmg=MonBuild.damage(m,p);
        const k=MonBuild.dmgKind(p), alt=MonBuild.dmgOptions(m,p).filter(x=>x!==dmg);
        ruleNote.textContent=`Rules for level ${m.level}: attack +${r.vsAC} vs. AC, +${r.vsOther} vs. other defenses; damage ${dmg}`
          +(m.group==='Minion'?'':` (${k.limited?'limited':'at-will'}, ${k.multi?'more than one target':'one target'}${m.role==='Brute'?', brute':''})`)
          +(alt.length?`. Same average with other dice: ${alt.join(', ')}.`:''); });
      const move=d=>{ const k=ix+d; if(k<0||k>=m.powers.length) return; [m.powers[ix],m.powers[k]]=[m.powers[k],m.powers[ix]]; redraw(); };
      return el('div',{class:'monpower'},
        el('div',{class:'monprow'}, icon, name, use, useX, kw),
        el('div',{class:'monprow'}, act, el('span',{class:'grow'}),
          el('button',{type:'button',class:'tiny',text:'↑',title:'Move up',disabled:!ix,onclick:()=>move(-1)}),
          el('button',{type:'button',class:'tiny',text:'↓',title:'Move down',disabled:ix===m.powers.length-1,onclick:()=>move(1)}),
          el('button',{type:'button',class:'tiny',text:'Copy',onclick:()=>{ const x=JSON.parse(JSON.stringify(p)); x.id=Play.id(); x.name+=' (copy)'; m.powers.splice(ix+1,0,x); redraw(); }}),
          el('button',{type:'button',class:'tiny',text:'Delete',onclick:()=>{ m.powers.splice(ix,1); redraw(); }})),
        ...p.lines.map(lineEl),
        p.lines.some(l=>l.lv) ? el('div',{class:'monhint wide',text:'Lines with "level + N" or "one-half level" follow the monster\'s level; the stat block shows the numbers.'}) : '',
        el('div',{class:'brow'}, el('button',{type:'button',class:'btn small',text:'+ Line',onclick:()=>{ p.lines.push({l:p.lines.length?'Hit':'Attack', t:''}); redraw(); }})),
        ruleNote);
    };
    const powers=sec('Powers',
      el('p',{class:'monhint wide montip',text:'Tip: in a line, write "level + 3 vs. Will" or "1d8 + one-half level damage" to have the number follow the monster\'s level.'}),
      ...m.powers.map(powerEl),
      el('div',{class:'brow'},
        el('button',{type:'button',class:'btn small',text:'+ Attack',title:'An at-will melee attack with Attack and Hit lines',onclick:()=>{
          const r=MonBuild.rules(m);
          m.powers.push({id:Play.id(), act:'Standard Actions', icon:'⚔', name:'Attack', kw:'', use:'At-Will', useX:'', lines:[{l:'Attack', t:`Melee 1 (one creature); +${r?.vsAC??0} vs. AC`},{l:'Hit', t:MonBuild.damage(m,{use:'At-Will',icon:'⚔',lines:[]})+' damage.'}]}); redraw(); }}),
        el('button',{type:'button',class:'btn small',text:'+ From the library…',title:'Choose a power of a library monster: filter by action, kind, usage and keywords',onclick:()=>this.monPowerPick(m,redraw)}),
        el('button',{type:'button',class:'btn small',text:'+ From a template…',title:'Apply a template: its numbers and powers are added here, ready to edit',disabled:!lib.monstertemplate||m.group==='Minion',onclick:()=>this.monTemplatePick(m,redraw)}),
        el('button',{type:'button',class:'btn small',text:'+ From a theme…',title:'Add powers of a monster theme, ready to edit',disabled:!lib.monstertheme,onclick:()=>this.monThemePick(m,redraw)}),
        el('button',{type:'button',class:'btn small',text:'+ Other power',title:'A trait, aura or other power: fill it in',onclick:()=>{ m.powers.push({id:Play.id(), act:'Traits', icon:'', name:'Power', kw:'', use:'', useX:'', lines:[{l:'Effect', t:''}]}); redraw(); }})));
    const rest=sec('The rest',
      el('div',{class:'monrow'}, txt('skills','Skills','Stealth +8, Thievery +8',true)),
      el('div',{class:'monrow'}, txt('align','Alignment','unaligned'), txt('langs','Languages','Common'), txt('equip','Equipment','leather armor, short sword',true)),
      el('div',{class:'monrow'}, area('notes','Notes (shown under the stat block)','',3)));
    // leaving and saving
    const trySave=(asNew,after)=>{
      const used=D.orig && !asNew ? this.monUsedBy(c,D.orig) : [];
      if(!used.length || D.chosen){ this.monSave(c,asNew); after&&after(); return; }
      ask.replaceChildren(el('span',{text:`It is in ${used.length} encounter${used.length>1?'s':''} (${used.map(e=>e.name).join(', ')}).`}),
        el('button',{type:'button',class:'btn small primary',text:'Replace',title:'Save over it: every encounter that uses it changes',onclick:()=>{ D.chosen=true; ask.hidden=true; this.monSave(c,false); after&&after(); }}),
        el('button',{type:'button',class:'btn small',text:'Save as new',title:D.back?.enc?'A new monster, added to this encounter beside the old one':'A new monster; the encounters keep the old one',onclick:()=>{ ask.hidden=true; D.chosen=true; this.monSave(c,true); after&&after(); }}),
        el('button',{type:'button',class:'btn small',text:'Cancel',title:'Nothing is saved; keep editing',onclick:()=>{ ask.hidden=true; }}));
      ask.hidden=false; };
    saveBtn.onclick=()=>trySave(false);
    const back=()=>{ if(!dirty()) return this.monClose();
      ask.replaceChildren(el('span',{text:'This has changes that are not saved.'}),
        el('button',{type:'button',class:'btn small primary',text:'Save',onclick:()=>trySave(false,()=>this.monClose())}),
        el('button',{type:'button',class:'btn small',text:'Discard',onclick:()=>this.monClose()}),
        el('button',{type:'button',class:'btn small',text:'Keep editing',onclick:()=>{ ask.hidden=true; }}));
      ask.hidden=false; };
    const form=el('div',{class:'monform'},
      // the bar and its questions (save, discard…) stay at the top while scrolling
      el('div',{class:'edhead'}, el('div',{class:'dmencbar'}, el('button',{type:'button',class:'btn small',text:D.back?.enc?'← Encounter':'← Custom Monsters',onclick:back}),
        el('b',{class:'monttl',text:D.orig?'Edit monster':'New monster'}), el('span',{class:'grow'}), state, saveBtn), ask),
      basics, numbers, powers, rest);
    refresh();
    return el('div',{class:'monedit'}, form, el('aside',{class:'monside'}, preview));
  },
});

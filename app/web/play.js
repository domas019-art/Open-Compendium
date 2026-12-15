"use strict";
/* =====================================================================
   Play log and dice.
   Everything that happens in play on the character sheet goes through one step, logged():
     - the change is worked out as a list of exact edits (ops) to the character's play data, items and equipment,
     - it is written to the character's log (ch.playLog) with a line of text saying what happened,
     - later, the DM's campaign tracker and online play send and receive these same entries.
   The changes a DM makes to a character (damage, healing, conditions, a new turn, rests) are named messages
   (Builder.apply({type:'damage', amount:7})): the sheet's own buttons use them too.
   Rolls (the dice panel, and the Roll buttons on powers, skills and saves) are log entries without edits.
   Every character, item and log entry has a permanent id, so nothing depends on names.
   ===================================================================== */

const LOG_MAX=600;          // the oldest entries go first once a character's log is this long

const Play={
  id(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,8); },
  // what the log keeps track of: the play data, the items and what is equipped
  snap(ch){ return JSON.parse(JSON.stringify({play:ch.play||{}, items:ch.items||[], equip:ch.equip||{}})); },
  // the exact edits from a to b: [{p:path, v:new value (missing: removed), o:old value}]
  diff(a,b,path=[],out=[]){
    if(JSON.stringify(a)===JSON.stringify(b)) return out;
    const obj=x=>x && typeof x==='object' && !Array.isArray(x);
    if(obj(a) && obj(b)){ for(const k of new Set([...Object.keys(a),...Object.keys(b)])) Play.diff(a[k],b[k],[...path,k],out); return out; }
    if(Array.isArray(a) && Array.isArray(b) && a.length===b.length){ a.forEach((x,i)=>Play.diff(x,b[i],[...path,i],out)); return out; }
    out.push(b===undefined ? {p:path, o:a} : a===undefined ? {p:path, v:b} : {p:path, v:b, o:a});
    return out;
  },
  // put edits on (or take them off again, undo=true): on {play, items, equip}
  patch(obj,ops,undo){
    for(const op of undo ? [...ops].reverse() : ops){
      const v=undo ? op.o : op.v; let o=obj;
      for(const [i,k] of op.p.slice(0,-1).entries()){ if(o[k]==null) o[k]=typeof op.p[i+1]==='number' ? [] : {}; o=o[k]; }
      const last=op.p[op.p.length-1];
      if(v===undefined){ if(Array.isArray(o)) o.splice(last,1); else delete o[last]; }
      else o[last]=JSON.parse(JSON.stringify(v));
    }
  },
  // a fair die: 1..sides
  die(sides){
    const a=new Uint32Array(1), lim=Math.floor(0x100000000/sides)*sides;
    do crypto.getRandomValues(a); while(a[0]>=lim);
    return a[0]%sides+1;
  },
  // "2d6+1d8" -> [{n:2,s:6},{n:1,s:8}]
  diceIn(t){ return [...String(t||'').matchAll(/(\d+)d(\d+)/gi)].map(m=>({n:+m[1], s:+m[2]})); },
  /* one roll: dice and bonuses. max=true: the dice count their highest number (a critical hit).
     -> {label, dice:[{s, r:[...]}], parts:[[value,label]], total, nat (the d20, if one d20 was rolled)} */
  roll(label, dice, parts=[], opt={}){
    const ds=dice.map(d=>({s:d.s, r:Array.from({length:d.n},()=>opt.max ? d.s : Play.die(d.s))}));
    const total=ds.reduce((a,d)=>a+d.r.reduce((x,y)=>x+y,0),0)+parts.reduce((a,[v])=>a+(+v||0),0);
    const out={label, dice:ds, parts:parts.filter(([v])=>+v), total};
    if(ds.length===1 && ds[0].s===20 && ds[0].r.length===1) out.nat=ds[0].r[0];
    if(opt.max) out.max=true;
    if(opt.vs) out.vs=opt.vs;
    return out;
  },
  // "d20 = 7, +6 Wisdom modifier, +5 half your level"
  rollParts(r){
    const out=r.dice.map(d=>(d.r.length>1 ? d.r.length : '')+'d'+d.s+' = '+(d.r.length>1 ? d.r.join(' + ')+' = '+d.r.reduce((a,b)=>a+b,0) : d.r[0])+(r.max?' (maximum)':'')+(d.note?' '+d.note:''));
    for(const [v,l] of r.parts) out.push((v<0?'−'+(-v):'+'+v)+' '+l);
    return out;
  },
};

/* ---------- the dice drawn as dice: the face shows its number ---------- */
const DIE_SHAPES={
  4:{outer:'50,7 95,88 5,88', lines:[], num:[50,60], size:36},
  6:{outer:'10,10 90,10 90,90 10,90', lines:[], num:[50,52], size:48},
  8:{outer:'50,3 94,27 94,73 50,97 6,73 6,27', lines:['50,3 92,74 8,74 50,3','8,74 50,97 92,74'], num:[50,51], size:32},
  // the d10 as a kite: a long top, the sides low, a short bottom
  10:{outer:'50,3 96,58 50,97 4,58', lines:['50,3 74,62 50,76 26,62 50,3','26,62 4,58','74,62 96,58','50,76 50,97'], num:[50,52], size:26},
  12:null, 20:null,
};
// the d12 and d20 are worked out (a face in the middle, edges out to the outline)
(()=>{
  const pt=(r,a)=>[50+r*Math.cos(a*Math.PI/180), 51+r*Math.sin(a*Math.PI/180)].map(v=>Math.round(v*10)/10);
  const dec=Array.from({length:10},(_,i)=>pt(48,-90+i*36)), pen=Array.from({length:5},(_,i)=>pt(31,-90+i*72));
  DIE_SHAPES[12]={outer:dec.map(p=>p.join(',')).join(' '), lines:[pen.concat([pen[0]]).map(p=>p.join(',')).join(' '), ...pen.map((p,i)=>p.join(',')+' '+dec[i*2].join(','))], num:[50,52], size:30};
  const hex=Array.from({length:6},(_,i)=>pt(48,-90+i*60)), tri=[pt(38,-90),pt(38,30),pt(38,150)];
  DIE_SHAPES[20]={outer:hex.map(p=>p.join(',')).join(' '), lines:[tri.concat([tri[0]]).map(p=>p.join(',')).join(' '),
    tri[0].join(',')+' '+hex[0].join(','), tri[1].join(',')+' '+hex[2].join(','), tri[2].join(',')+' '+hex[4].join(',')], num:[50,54], size:25};
})();
// an outline with gently rounded corners
function roundedPath(points, r=5){
  const p=points.trim().split(/\s+/).map(x=>x.split(',').map(Number)), n=p.length, out=[];
  for(let i=0;i<n;i++){
    const [x,y]=p[i], [px,py]=p[(i+n-1)%n], [nx,ny]=p[(i+1)%n];
    const d1=Math.hypot(px-x,py-y), d2=Math.hypot(nx-x,ny-y), k1=Math.min(r,d1/2)/d1, k2=Math.min(r,d2/2)/d2;
    const a=[x+(px-x)*k1, y+(py-y)*k1], b=[x+(nx-x)*k2, y+(ny-y)*k2];
    out.push((i?'L':'M')+a.map(v=>v.toFixed(1)).join(' ')+' Q'+x+' '+y+' '+b.map(v=>v.toFixed(1)).join(' '));
  }
  return out.join(' ')+' Z';
}
function dieSvg(sides, label){
  const sh=DIE_SHAPES[sides===100?10:sides], ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'); svg.setAttribute('viewBox','0 0 100 100'); svg.setAttribute('class','diesvg'); svg.setAttribute('aria-hidden','true');
  const add=(tag,attrs)=>{ const e=document.createElementNS(ns,tag); for(const [k,v] of Object.entries(attrs)) e.setAttribute(k,v); svg.append(e); return e; };
  add('path',{d:roundedPath(sh.outer, sides===6?9:6),class:'dieface'});
  for(const l of sh.lines) add('polyline',{points:l,class:'dieedge'});
  if(label!=null){ const t=add('text',{x:sh.num[0],y:sh.num[1],'text-anchor':'middle','dominant-baseline':'central',class:'dienum','font-size':String(String(label).length>2?sh.size*0.72:sh.size)}); t.textContent=label; }
  return svg;
}

Object.assign(Builder,{
  /* ---------- the one step every change in play goes through ---------- */
  // the state the next entry is measured from: taken after each sheet render, so changes made elsewhere
  // (buying in the shop, the builder) are not put in the log
  playBase(force){
    if(force || this._baseFor!==this.ch || this._baseStale){ this._base=Play.snap(this.ch); this._baseFor=this.ch; this._baseStale=false; }
    return this._base;
  },
  /* after a change in play: log it (type: what kind, text: what happened, data: anything else to keep), save, show.
     text can be a function: it's asked after the change, so it can tell the new numbers. */
  logged(type, text, data={}){
    const ch=this.ch; ch.id ||= Play.id();
    const before=this.playBase(), now=Play.snap(ch), ops=Play.diff(before,now);
    if(ops.length || data.roll || data.rolls || data.keep){
      const e={id:Play.id(), at:Date.now(), who:ch.name||'', type, text:typeof text==='function' ? text() : text, ...data};
      delete e.keep; if(ops.length) e.ops=ops;
      (ch.playLog ||= []).push(e);
      if(ch.playLog.length>LOG_MAX) ch.playLog.splice(0, ch.playLog.length-LOG_MAX);
      this.lastEntry=e;
    }
    this._base=now; this._baseFor=ch;
    this._logging=true; try{ this.changed(); } finally { this._logging=false; }
    return this.lastEntry;
  },
  /* named messages: what a DM (or another device) can send to a character. The sheet's own buttons use them too.
     A message that carries ops is put on as it is. */
  apply(msg){
    if(msg.ops){ const s=Play.snap(this.ch); Play.patch(s,msg.ops); this.ch.play=s.play; this.ch.items=s.items; this.ch.equip=s.equip; return this.logged(msg.type, msg.text||'', {from:msg.from}); }
    const h=PLAY_MESSAGES[msg.type]; if(!h) return null;
    return h.call(this,msg);
  },

  /* ---------- rolling ---------- */
  // log a roll (or several together: an attack and its damage); key: which Roll button it came from (shows the result there)
  logRolls(text, rolls, key, label, note){
    this.recentRoll={key:key||''};      // set first: the sheet is redrawn while the roll is logged
    const e=this.logged('roll', text, {rolls, key:key||'', label:label||'', note:note||''});
    this.recentRoll={key:key||'', id:e?.id};
    return e;
  },
  // a check: d20 + bonus, with the bonus's parts when known
  rollCheck(what, total, parts, key, judge){
    const ps=parts?.length ? parts : [[total,'bonus']];
    const sum=ps.reduce((a,[v])=>a+(+v||0),0); if(sum!==total) ps.push([total-sum,'conditions and effects']);
    const r=Play.roll(what,[{n:1,s:20}],ps);
    const verdict=judge ? judge(r) : '';
    return this.logRolls(`${what}: ${r.total}${verdict?' ('+verdict+')':''}`, [r], key, what, verdict);
  },
  // what adds up to a number, in words, for a roll's details ("+5 half your level", "+3 Dexterity modifier", "+2 Feat bonus - Improved Initiative")
  partsOf(stat, ability){
    let half=false;
    return this.st.stat.parts(stat).filter(x=>x.value).map(x=>{
      const e=RULES.db.els[x.src], internal=!e || /^ID_INTERNAL_/.test(x.src);
      if(x.type==='Ability') return [x.value,(ability||'ability')+' modifier'];
      if(internal && !x.type && !half && x.value===Math.floor(this.st.level/2)){ half=true; return [x.value,'half your level']; }
      if(internal && /SKILLRULES/.test(x.src) && x.value===5 && this.st.stat(stat+' Trained')>0) return [x.value,'trained'];
      // a part that is another number ("Initiative Misc": feats, items, powers...): what adds up to that one
      if(internal && !x.type && !/ Misc$/.test(stat) && this.st.stat(stat+' Misc')===x.value) return this.partsOf(stat+' Misc', ability);
      if(internal && e?.name && !/^\d+$/.test(e.name) && !/RULES|_LEVEL_/.test(x.src)) return [x.value,(x.type?x.type+' bonus - ':'')+e.name];
      if(internal) return [x.value, x.type ? x.type+' bonus' : 'other'];
      return [x.value,(x.type?x.type+' bonus - ':'')+e.name];
    }).reduce((out,x)=>(Array.isArray(x[0]) ? out.push(...x) : out.push(x), out),[]);
  },
  // a saving throw (kind 'save') or a death saving throw ('death')
  rollSave(kind){
    const death=kind==='death', stat=this.sv('Saving Throws'), extra=death ? this.st.stat('Death Saving Throws')||0 : 0;
    const parts=[...this.partsOf('Saving Throws'), ...(death ? this.partsOf('Death Saving Throws') : [])];
    return this.rollCheck(death?'Death saving throw':'Saving throw', stat+extra, parts, kind, r=>
      death ? (r.nat===20 ? 'natural 20: spend a healing surge' : r.total<10 ? 'failed' : 'no change') : (r.total>=10 ? 'saved' : 'failed'));
  },
  // a condition or effect that a save ends: click its name to roll the saving throw; saved, it ends (in the same log line)
  saveBtn(label, fn){
    return el('button',{type:'button',class:'savebtn',title:'Roll a saving throw against it',onclick:ev=>{ ev.stopPropagation(); fn(); }}, dieSvg(20,null), label ? el('span',{text:label}) : null);
  },
  rollSaveAgainst(kind, id){
    const P=this.play(), list=kind==='cond' ? P.conditions : P.effects, x=list.find(c=>String(c.id)===String(id)); if(!x) return;
    const what=kind==='cond' ? x.name+(x.note?' '+x.note:'') : `${fmt(+x.value)} ${x.stat}${x.note?' ('+x.note+')':''}`;
    const r=Play.roll('Saving throw',[{n:1,s:20}],(()=>{ const ps=this.partsOf('Saving Throws'), t=this.sv('Saving Throws'), sum=ps.reduce((a,[v])=>a+v,0); if(sum!==t) ps.push([t-sum,'conditions and effects']); return ps; })());
    const saved=r.total>=10;
    if(saved){ if(kind==='cond') P.conditions=P.conditions.filter(c=>c!==x); else P.effects=P.effects.filter(c=>c!==x); }
    return this.logRolls(`Saving throw against ${what}: ${r.total} (${saved?'saved, it ends':'failed'})`, [r], 'save:'+id, 'Saving throw against '+what, saved?'saved, it ends':'failed');
  },
  /* using a consumable on yourself: what its power does to your healing surges, hit points and temporary hit points
     (Potion of Healing: "spend a healing surge. Instead of the hit points you would normally regain, you regain 10").
     Returns what happened, for the log. Other effects (resistances, saving throws) stay as text on the card. */
  consumeEffects(it){
    const {magic}=itemParts(it); if(!magic) return '';
    const pk=Object.keys(magic.spec).find(k=>/^Power/i.test(k)); let t=pk ? String(magic.spec[pk]).replace(/\s+/g,' ') : ''; if(!t) return '';
    if(/functions as a potion of recovery/i.test(t)) t='Drink the potion and spend a healing surge. Instead of the hit points you would normally regain, you regain 50 hit points.';
    const P=this.play(), max=this.maxHP(), surges=this.st.stat('Healing Surges'), left=surges-(P.surgesUsed||0);
    const out=[], heal=n=>{ const was=P.hp; if(P.hp<0) P.hp=0; P.hp=Math.min(max,P.hp+n); if(P.hp>0) P.deathFails=0; out.push(`${was} → ${P.hp} HP`); };
    const temp=n=>{ const was=P.temp||0; P.temp=Math.max(was,n); out.push(P.temp>was ? `${n} temporary hit points` : `${n} temporary hit points (kept the ${was} you had)`); };
    const rollN=x=>{ const d=Play.diceIn(x), flat=+((/\+\s*(\d+)/.exec(x)||[])[1]||0); if(!d.length) return +x;
      const r=Play.roll('',d,flat?[[flat,'']]:[]); out.push(x.replace(/\s+/g,'')+' rolled '+r.total); return r.total; };
    const self=/\b(?:drink|consume|you eat|you spend a healing surge|apply the blood to your body)\b/i.test(t) && !/administered to/i.test(t);
    const surge=self && /(?:spend|lose) a healing surge(?! to)(?! this day)/i.test(t) && !/next time you spend|whenever you spend/i.test(t);
    if(surge && left<=0){
      const alt=/no healing surges[^.]*?gain (\d+) temporary hit points/i.exec(t);
      if(alt){ temp(+alt[1]); return out.join(', '); }
      return 'no healing surges left';
    }
    if(surge){ P.surgesUsed=(P.surgesUsed||0)+1; out.push(`spent a healing surge (${left-1} left)`); }
    let m;
    if(surge && (m=/Instead of the hit points you would normally regain, you regain (\d+) hit points/i.exec(t))) heal(+m[1]);
    else if(surge && (m=/regain (\d+) additional hit points/i.exec(t))) heal(this.surgeValue()+ +m[1]);
    else if(surge && (m=/you regain (?:only )?(\d+d\d+(?:\s*\+\s*\d+)?) hit points/i.exec(t))) heal(rollN(m[1]));
    else if(surge && /You do not (?:re)?gain hit points as normal/i.test(t)){ if((m=/Instead, gain (\d+) temporary hit points/i.exec(t))) temp(+m[1]); }
    else if(surge && /lose a healing surge\. If you do/i.test(t)){ /* the surge buys the effect, no hit points */ }
    else if(surge) heal(this.surgeValue());
    else if(self && (m=/you regain (\d+d\d+(?:\s*\+\s*\d+)?|\d+) hit points/i.exec(t)) && !/whenever|next time|if you spend an action point/i.test(t)) heal(rollN(m[1]));
    else if(self && (m=/you gain (\d+) temporary hit points/i.exec(t))) temp(+m[1]);
    if(/hit points,? and make (?:a|one) saving throw/i.test(t) && out.length) out.push(/each effect/i.test(t) ? 'make a saving throw against each effect a save can end' : 'make a saving throw');
    return out.join(', ');
  },
  // a Roll button, with the result of its last roll beside it (click the number for the dice and bonuses)
  rollCell(key, fn, tag='td'){
    return el(tag,{class:'rollcell'}, el('button',{type:'button',class:'btn small rollbtn',title:'Roll',onclick:ev=>{ ev.stopPropagation(); fn(); }}, dieSvg(20,null), 'Roll'), this.rollResult(key));
  },
  // a power's attack with one weapon (a row of the power's numbers): the attack roll, then its damage
  // Hunter's Quarry: its extra damage dice (1d6, 2d6 at 11th level, 3d6 at 21st; d8s with Lethal Hunter) and any bonus to it; null without it
  quarryDice(){
    const n=this.st.stat("Hunter's Quarry Dice")||0, has=n || this.sheetPowers?.().some(p=>p.name==="Hunter's Quarry"); if(!has) return null;
    const dice=n||1+(this.st.level>=11)+(this.st.level>=21), flat=this.st.stat("Hunter's Quarry")||0;
    const s=[...this.st.granted.values()].some(e=>e.name==='Lethal Hunter') ? 8 : 6;      // Lethal Hunter: d8s
    return {n:dice, s, flat, text:'+'+dice+'d'+s+(flat?'+'+flat:'')};
  },
  rollAttack(p, row, key, opt={}){
    const atk=Play.roll('Attack',[{n:1,s:20}],row.atkParts.length?row.atkParts:[[row.atk,'attack bonus']],{vs:row.def});
    const rolls=[atk];
    const dice=Play.diceIn(row.dice || row.dmg), flat=row.dmgParts||[];
    const crit=atk.nat===20, miss=atk.nat===1;
    const Q=opt.quarry && this.quarryDice();
    if(row.dmg && (dice.length || flat.length)){
      if(!Q) rolls.push(Play.roll(crit?'Damage (critical hit)':'Damage', dice, flat, {max:crit}));
      else { const r=Play.roll(crit?'Damage (critical hit)':'Damage', [...dice,{n:Q.n,s:Q.s}], [...flat, ...(Q.flat?[[Q.flat,"Hunter's Quarry"]]:[])], {max:crit});
        r.dice[r.dice.length-1].note="Hunter's Quarry"; rolls.push(r); }
    }
    const name=p.name+(row.weapon && row.weapon!=='—' ? ' ('+row.weapon+')' : '');
    const tail=crit ? ', critical hit' : miss ? ', natural 1: a miss' : '';
    // the first roll of a power in a turn uses it, like its Use button (actions, an encounter or daily power marked used);
    // rolling it again in the same turn (another weapon, a reroll) doesn't use it again
    const P=this.play(); P.rolled ||= {}; let used='';
    if(p.id && !P.rolled[p.id]){ P.rolled[p.id]=1; if(this._powerUse?.[p.id]?.()) used='used'; }
    return this.logRolls(`${name}: ${atk.total} vs ${row.def}${tail}${rolls[1]?', '+rolls[1].total+' damage':''}${Q?" (with Hunter's Quarry)":''}`, rolls, key, name, [crit?'critical hit':miss?'natural 1: a miss':'', Q&&rolls[1]?"with Hunter's Quarry":'', used].filter(Boolean).join(', '));
  },
  // the result of the last roll from this Roll button: a number to click for the dice and bonuses
  rollResult(key){
    const R=this.recentRoll; if(!R || R.key!==key) return null;
    const log=this.ch.playLog||[], e=R.id ? log.find(x=>x.id===R.id) : log[log.length-1]; if(!e || e.type!=='roll') return null;
    return this.rollChips(e,true);
  },
  // the totals of a log entry's rolls; clicking one shows its dice and bonuses underneath
  rollChips(e, inline){
    const box=el('span',{class:'rollchips'+(inline?' inline':'')}), how=el('div',{class:'rollhow',hidden:true});
    for(const r of e.rolls||[]){
      const b=el('button',{type:'button',class:'rollnum'+(r.nat===20?' nat20':r.nat===1?' nat1':''),title:'Show the dice and bonuses'},
        e.rolls.length>1 ? el('span',{class:'small',text:r.label.replace(/ \(critical hit\)/,'')+' '}) : null, el('b',{text:r.total}), r.vs ? el('span',{class:'small',text:' vs '+r.vs}) : null);
      b.onclick=ev=>{ ev.stopPropagation(); const same=!how.hidden && how.dataset.r===r.label; how.hidden=same; how.dataset.r=r.label;
        how.replaceChildren(el('b',{text:r.label+': '+r.total}), el('ul',{class:'plainlist small'}, ...Play.rollParts(r).map(t=>el('li',{text:t})))); };
      box.append(b);
    }
    return el('span',{class:'rollwrap'}, box, how);
  },

  /* ---------- the dice button (bottom right) and the log button (bottom left) ---------- */
  docks(){
    const out=[];
    // dice: the panel stays open (while moving around the sheet) until the button is clicked again
    const dbtn=el('button',{type:'button',class:'dock dockdice'+(this.diceOpen?' on':''),title:this.diceOpen?'Close the dice':'Dice','aria-label':'Dice','aria-expanded':String(!!this.diceOpen),
      onclick:()=>{ this.diceOpen=!this.diceOpen; this.placeDocks(); }}, dieSvg(20,null));
    out.push(dbtn);
    if(this.diceOpen){
      this.diceN ||= 1;
      const n=el('b',{class:'dicen',text:this.diceN});
      const step=d=>el('button',{type:'button',class:'btn small',text:d>0?'+':'−','aria-label':d>0?'One more die':'One die fewer',onclick:()=>{ this.diceN=Math.max(1,Math.min(20,this.diceN+d)); n.textContent=this.diceN; }});
      const last=this.diceLast ? (this.ch.playLog||[]).find(x=>x.id===this.diceLast) : null;
      const panel=el('div',{class:'dockpanel dicepanel',role:'dialog','aria-label':'Dice'},
        el('div',{class:'dicegrid'}, ...[4,6,8,10,12,20,100].map(s=>el('button',{type:'button',class:'diebtn',title:'Roll '+(this.diceN>1?this.diceN:'')+'d'+s,'aria-label':'Roll '+(this.diceN>1?this.diceN:'')+'d'+s,
          onclick:()=>{ const r=Play.roll((this.diceN>1?this.diceN:'')+'d'+s,[{n:this.diceN,s}]);
            const e=this.logRolls(`Rolled ${r.label}: ${r.total}`,[r],'dice','Rolled '+r.label); this.diceLast=e?.id; }}, dieSvg(s,String(s))))),
        el('div',{class:'dicerow'}, el('span',{class:'muted small',text:'How many'}), step(-1), n, step(1)),
        last ? el('div',{class:'dicelast'}, el('span',{class:'muted small',text:last.rolls[0].label+': '}), el('b',{class:'dicetotal',text:last.rolls[0].total}),
          last.rolls[0].dice[0].r.length>1 ? el('span',{class:'muted small',text:'  ('+last.rolls[0].dice[0].r.join(' + ')+')'}) : null) : null);
      out.push(panel);
    }
    // the log: newest first, by day
    const lbtn=el('button',{type:'button',class:'dock docklog'+(this.logOpen?' on':''),title:this.logOpen?'Close the log':'Log: what happened in play','aria-expanded':String(!!this.logOpen),
      onclick:()=>{ this.logOpen=!this.logOpen; this._logScroll=null; this.placeDocks(); }}, el('span',{class:'docklogicon',text:'☰'}), el('span',{text:'Log'}));
    out.push(lbtn);
    if(this.logOpen) out.push(this.logPanel());
    return out;
  },
  logPanel(){
    const log=this.ch.playLog||[], list=el('div',{class:'loglist'});
    let day='';
    const dayName=t=>{ const d=new Date(t), now=new Date(), y=new Date(now); y.setDate(now.getDate()-1);
      return d.toDateString()===now.toDateString() ? 'Today' : d.toDateString()===y.toDateString() ? 'Yesterday' : d.toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'}); };
    for(const e of log){      // oldest at the top, newest at the bottom
      const dn=dayName(e.at); if(dn!==day){ day=dn; list.append(el('div',{class:'logday',text:dn})); }
      const time=new Date(e.at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
      const del=el('button',{type:'button',class:'logdel',title:'Remove this line from the log (it doesn\'t undo what happened)','aria-label':'Remove this line',text:'×',onclick:()=>{
        this.ch.playLog=(this.ch.playLog||[]).filter(x=>x!==e); if(this.recentRoll?.id===e.id) this.recentRoll=null; if(this.diceLast===e.id) this.diceLast=null; this.changed(); }});
      list.append(el('div',{class:'logrow'+(e.type==='roll'?' roll':'')}, el('span',{class:'logtime',text:time}),
        el('span',{class:'logtext'}, e.type==='roll' ? (e.label||e.text) : e.text, e.type==='roll' ? ' ' : null, e.type==='roll' ? this.rollChips(e) : null,
          e.type==='roll' && e.note ? el('span',{class:'muted small',text:' '+e.note}) : null), del));
    }
    if(!log.length) list.append(el('p',{class:'muted small',text:'Nothing yet. Rolls and everything that changes in play (damage, healing, powers used, conditions, rests) are written here.'}));
    const clear=el('button',{type:'button',class:'btn small',text:'Clear log',disabled:!log.length,onclick:()=>{
      if(!clear.dataset.sure){ clear.dataset.sure='1'; clear.textContent='Click again to clear'; clear.classList.add('danger'); setTimeout(()=>{ if(clear.isConnected){ delete clear.dataset.sure; clear.textContent='Clear log'; clear.classList.remove('danger'); } },4000); return; }
      this.ch.playLog=[]; this.recentRoll=null; this.diceLast=null; this.logged('log','',{});
    }});
    return el('div',{class:'dockpanel logpanel',role:'dialog','aria-label':'Log'},
      el('div',{class:'loghead'}, el('b',{text:'Log'}), el('span',{class:'muted small',text:' '+(this.ch.name||'')}), el('span',{class:'grow'}), clear), list);
  },
  // the docks sit on the sheet; while a power's window is open they move into it, so they stay usable
  placeDocks(){
    document.querySelectorAll('.dockhost').forEach(x=>x.remove());
    if(this.section!=='sheet' || this.none) return;
    const host=el('div',{class:'dockhost'}, ...this.docks());
    // as far from the scroll bar as from the bottom of the window
    const sc=document.getElementById('bChoices'), r=sc?.getBoundingClientRect();
    if(r && r.width){ const bar=sc.offsetWidth-sc.clientWidth-(parseFloat(getComputedStyle(sc).borderLeftWidth)||0)-(parseFloat(getComputedStyle(sc).borderRightWidth)||0);
      host.style.setProperty('--dockright',Math.max(0,window.innerWidth-r.right+bar+16)+'px'); }
    const d=document.getElementById('sheetDetail');
    (d?.open ? d : document.querySelector('.sheetwrap') || document.body).append(host);
    // the log keeps its place (deleting a line); when something new is added it goes to the bottom
    const ll=host.querySelector('.loglist');
    if(ll){ const n=(this.ch.playLog||[]).length, grew=n>(this._logSeen??-1);
      ll.scrollTop=grew || this._logScroll==null ? ll.scrollHeight : this._logScroll;
      this._logSeen=n; this._logScroll=ll.scrollTop;
      ll.addEventListener('scroll',()=>{ this._logScroll=ll.scrollTop; }); }
  },
});

// a change made outside play (the builder, the shop): not logged, and the next entry is measured from after it
{ const orig=Builder.changed; Builder.changed=function(){ if(!this._logging) this._baseStale=true; return orig.apply(this,arguments); }; }

/* ---------- named messages: what can be sent to a character ---------- */
const PLAY_MESSAGES={
  damage(m){
    const P=this.play(), n=Math.max(0,+m.amount||0), half=Math.floor(this.maxHP()/2), was=P.hp, tw=P.temp||0;
    const t=Math.min(tw,n); P.temp=tw-t; P.hp-=n-t; P.hp=Math.max(P.hp,-half-1);
    return this.logged('damage',`Took ${n} damage${t?` (${t} from temporary hit points)`:''}: ${was} → ${P.hp} HP`,{amount:n, by:m.by});
  },
  heal(m){
    const P=this.play(), n=Math.max(0,+m.amount||0), was=P.hp;
    if(P.hp<0) P.hp=0; P.hp=Math.min(this.maxHP(),P.hp+n); if(P.hp>0) P.deathFails=0;
    return this.logged('heal',`Healed ${n}: ${was} → ${P.hp} HP`,{amount:n, by:m.by});
  },
  tempHP(m){
    const P=this.play(), n=Math.max(0,+m.amount||0), was=P.temp||0;
    P.temp=Math.max(was,n);
    return this.logged('tempHP', P.temp>was ? `Gained ${n} temporary hit points` : `Gained ${n} temporary hit points (kept the ${was} you had)`,{amount:n, by:m.by, keep:true});
  },
  addCondition(m){
    const P=this.play(), c={id:m.id||Play.id(), name:m.name, note:m.note||'', dur:m.dur||''}; if(m.by) c.by=m.by;
    P.conditions.push(c);
    return this.logged('addCondition',`${m.name}${m.note?' '+m.note:''}${m.dur?' ('+m.dur+')':''}${m.by?', from '+m.by:''}`,{cond:c.id, by:m.by});
  },
  removeCondition(m){
    const P=this.play(), c=P.conditions.find(x=>x.id===m.id || (!m.id && x.name===m.name)); if(!c) return null;
    P.conditions=P.conditions.filter(x=>x!==c);
    return this.logged('removeCondition',`${c.name} ended`,{cond:c.id});
  },
  addEffect(m){
    const P=this.play(), e={id:m.id||Play.id(), stat:m.stat, value:+m.value, note:m.note||'', dur:m.dur||''};
    P.effects.push(e);
    return this.logged('addEffect',`${fmt(e.value)} ${e.stat}${e.note?' ('+e.note+')':''}${e.dur?', '+e.dur:''}`,{eff:e.id});
  },
  removeEffect(m){
    const P=this.play(), e=P.effects.find(x=>String(x.id)===String(m.id)); if(!e) return null;
    P.effects=P.effects.filter(x=>x!==e);
    return this.logged('removeEffect',`${fmt(+e.value)} ${e.stat}${e.note?' ('+e.note+')':''} ended`,{eff:e.id});
  },
  // the start of the character's turn (the sheet's "Next turn" button; later, the DM's Next Turn)
  turnStart(m){ delete this.play().rolled; const r=this.nextTurn(); return this.logged('turnStart','Start of turn'+(r?`: regeneration, +${r} HP`:''),{by:m.by, keep:true}); },
  shortRest(){ delete this.play().rolled; this.shortRest(); return this.logged('shortRest','Short rest',{keep:true}); },
  extendedRest(){ delete this.play().rolled; this.extendedRest(); return this.logged('extendedRest','Extended rest',{keep:true}); },
};

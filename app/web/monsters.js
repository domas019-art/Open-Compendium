/* ---------- the newer math: older entries with the newer numbers and the rules updates ----------
   One engine behind the "Newer math" switch (the compendium, and what the campaign copies when something is added).
   MonsterMath.newer(cat, id) -> everything the switch changes in one entry: {html, changes, record}
     monsters: update() below; traps and hazards: trap() (skill challenge failures, damage, DCs); skill challenges:
     challenge() (DCs); any entry: the library's own "Newer Math" entries (rules updates), apply()
   MonsterMath.update(cat, id) -> {record, html, changes} or null when nothing changes.
     record:  level, group (Standard / Elite / Solo / Minion), role, brute, and each attack with its damage
              as printed and as updated (dice, average, why)
     html:    the entry with the updated numbers, for the screen
     changes: one line per change ("Claw: 1d6 + 3 -> 2d8 + 4"), so it is always clear what was calculated
   The rules are tables in the core library (applyCore fills MONSTER_MATH): nothing here is a game number.
   - damage: the Dungeon Master's Kit damage by level (one target, or two or more for close and area attacks),
     x Brute factor for brutes, x Limited factor for encounter and recharge powers; minions deal a flat share
   - an attack that dealt less than the original table's value for its kind (usually because of an effect)
     keeps that cut, never more than Effect Floor below
   - elites and solos from books before Monster Manual 2: the defenses that carry the old +2 lose it
   - solos built with the old x5 hit points get the newer x4 (8 + 8 per level + Constitution score, x4)
   Only the older stat block layout is changed: newer monsters already use these numbers.
   Traps and hazards (trap): damage as for monsters (older layout, books before Monster Manual 3); DCs by the newer
   table (dcPlan: whichever older table the entry was written with). */
let MONSTER_MATH=null;   // from the core library
let MONSTER_BUILD=null;  // making a monster (the custom monster builder): from the core library

const MonsterMath={
  _cache:new Map(),
  // damage expression helpers
  avg(d){ return d.n*(d.s+1)/2+d.b; },
  parse(e){ const m=/^(\d+)d(\d+)(?:\+(\d+))?$/.exec(String(e).replace(/\s+/g,'')); return m?{n:+m[1],s:+m[2],b:+(m[3]||0)}:null; },
  fmt(d){ return d.n+'d'+d.s+(d.b>0?' + '+d.b:d.b<0?' − '+(-d.b):''); },
  lv(level){ return Math.max(1,Math.min(30,+level||1)); },
  // the newer table: the value for one target or for two or more
  newDice(level,multi){ const t=MONSTER_MATH[multi?'multi':'single']; return this.parse(t[this.lv(level)-1]); },
  // the original Dungeon Master's Guide table, by column (0 low, 1 medium, 2 high; +3 for limited)
  oldAvg(level,col){ const L=this.lv(level); const b=MONSTER_MATH.oldBands.findIndex(([lo,hi])=>L>=lo&&L<=hi); return this.avg(this.parse(MONSTER_MATH.oldCols[col][b])); },

  update(cat,id){
    if(!MONSTER_MATH || cat!=='monster') return null;
    const key=id; if(this._cache.has(key)) return this._cache.get(key);
    const c=lib.monster, html=c && c.data[id]; let res=null;
    if(html && !/class=bodytable/.test(html)){ const row=c.rows.find(r=>r[0]===id); res=this.compute(html,row,c.cols); }
    this._cache.set(key,res); return res;
  },
  reset(){ this._cache.clear(); },
  /* traps and hazards: a skill challenge to disable one ends at the usual number of failures (the core library's
     Skill Challenge Failures; the 2012 rules updates changed the traps that still said 2 to it), and the library's
     own "Newer Math" entries (a number an update changed in a sister entry, say) are put in. Older traps' damage follows the newer table too (trapDamage). */
  trap(id){
    if(!MONSTER_MATH) return null;
    const key='trap:'+id; if(this._cache.has(key)) return this._cache.get(key);
    const html=lib.trap?.data[id]; let res=null;
    if(html){
      let out=html; const changes=[], F=MONSTER_MATH.challengeFailures;
      if(F) out=out.replace(/(\d+)\s*successes before (\d+) failures?/g,(m0,n,f)=>{ if(+f>=F) return m0;   // only the old 2 goes up; more stays
        changes.push(`Skill challenge: ${n} successes before ${f} failures → ${n} successes before ${F} failures`); return `${n} successes before ${F} failures`; });
      const fixes=this.fixes(id), fx=this.apply(out,id); out=fx.html; changes.push(...fx.changes);
      // damage: the newer table, for traps and hazards in the older layout from books before Monster Manual 3;
      // not where an update already set the damage (a "Newer Math" entry, or one marked Keep)
      const row=lib.trap.rows.find(r=>r[0]===id), iS=lib.trap.cols.indexOf('SourceBook');
      const books=String(row?.[iS]??'').split(',').map(x=>x.trim()).filter(Boolean);
      const older=books.length && books.every(b=>(MONSTER_MATH.preMM3||[]).some(x=>b===x || b.startsWith(x+' ') || b.startsWith(x+'-')));
      if(/^<h1 class=trap>/.test(html) && older && !fixes.length && !this.keeps(id)) out=this.trapDamage(out, changes);
      // DCs: the newer table, whichever older table the entry was written with
      const lv=+((/Level (\d+)/.exec(html)||[])[1]||0);
      if(lv){ const plan=this.dcPlan(lv, this.dcsIn(out)); if(plan){ out=out.replace(this.DCRX,(m0,a,d)=>plan.map[d] ? a+plan.map[d] : m0); changes.push(this.dcLine(plan)); } }
      res={html:changes.length?out:null, changes};
    }
    this._cache.set(key,res); return res;
  },
  // the trap's attacks ("Hit:" lines under each Attack heading) and a control panel's explosion on a failed challenge
  trapDamage(html, changes){
    const level=+((/Level (\d+)/.exec(html)||[])[1]||1);
    const formula=t=>/\d+d\d+\s*\+\s*(?:one-half|half|the|its|your|[a-z]+'s)\b|\blevel\b/i.test(t);
    let n=0;
    // the stat block in sections: each <span class=trapblocktitle>…</span> and what follows it
    const parts=html.split(/(?=<span class=trapblocktitle>)/);
    const out=parts.map(sec=>{
      const title=(/^<span class=trapblocktitle>([^<]*)<\/span>/.exec(sec)||[])[1]||'';
      if(/^\s*Attack/i.test(title)){
        const multi=/\b(close|area)\b|\bburst \d|\bblast \d|\b(all|each) (creatures?|enemies|targets)\b|\bcreatures in\b/i.test(sec);
        const limited=/\b(encounter|recharge|daily|single-use)\b/i.test(sec);
        return sec.replace(/(<b>Hit:\s*<\/b>\s*)([^<]*)/g,(m0,lead,clause)=>{
          if(formula(clause)) return m0;
          const r=this.clause(clause,{name:'Hit'+(++n>1?' '+n:''),level,group:'Standard',brute:false,limited,multi});
          if(!r) return m0; changes.push(r.change); return lead+r.text; });
      }
      if(/^\s*Countermeasure/i.test(title))
        return sec.replace(/(\((?:close|area) (?:blast|burst) \d+[^,()]*,\s*)(\d+d\d+(?:\s*\+\s*\d+)?\s+(?:[a-z]+\s+)?damage)/gi,(m0,lead,clause)=>{
          const r=this.clause(clause,{name:'Explosion',level,group:'Standard',brute:false,limited:true,multi:true});
          if(!r) return m0; changes.push(r.change); return lead+r.text; });
      return sec;
    }).join('');
    return out;
  },
  /* skill check DCs. Three tables were used over the years: the Dungeon Master's Guide's first one (2008), its
     update (2009, also in the Dungeon Master's Guide 2) and the newer one (Rules Compendium, 2010). An entry's DCs
     show which one it was written with (the one most of them match); each DC that is that table's easy, moderate or
     hard value for the entry's level becomes the newer table's. Other DCs (a jump, an opposed check) stay. */
  DCRX:/(\b(?<!escape )DC\s*)(\d+)/gi,
  dcsIn(text){ return [...String(text).matchAll(this.DCRX)].map(m=>+m[2]); },
  dcRow(t,L){ const D=MONSTER_MATH.dc; if(t==='now') return D.now.map(c=>c[Math.max(1,Math.min(30,L))-1]);
    let b=0; D.bands.forEach((x,i)=>{ if(L>=x) b=i; }); return D[t].map(c=>c[b]); },
  dcPlan(L, dcs){
    const D=MONSTER_MATH?.dc; if(!D?.now?.[0]?.length || !dcs.length || L<1) return null;
    const hits=t=>{ const r=this.dcRow(t,L); return dcs.filter(d=>r.includes(d)).length; };
    const a=hits('y2008'), b=hits('y2009'), c=hits('now');
    const era=a>b ? 'y2008' : b>a ? 'y2009' : null;          // a tie: not clear which table, left as printed
    if(!era || Math.max(a,b)<=c) return null;                  // already the newer table (or nothing matches)
    if(Math.max(a,b)<2 || Math.max(a,b)<0.4*dcs.length) return null;   // one DC that happens to match proves nothing
    const from=this.dcRow(era,L), to=this.dcRow('now',L), map={}, names=['easy','moderate','hard'];
    const used=[]; from.forEach((d,i)=>{ if(d!==to[i] && dcs.includes(d)){ map[d]=to[i]; used.push(`${d} → ${to[i]} (${names[i]})`); } });
    return used.length ? {map, used, year:era.slice(1)} : null;
  },
  dcLine(p){ return `DCs (the ${p.year} table → the newer one): ${p.used.join(', ')}`; },
  // a library skill challenge with the newer DCs: {ch, changes} or null
  challenge(ch){
    const L=ch.partyLevel ? 0 : +ch.level||0; if(!L) return null;
    const plain=v=>typeof v==='number' || (typeof v==='string' && /^\s*\d+(\s|$|\(|\/|or\b)/.test(v) && !/\b(AC|opposed|defenses?)\b/i.test(v));
    const dcs=[];
    // every "dc" (skills, and the entries of stages and areas) and every "DC n" in the text
    const walk=v=>typeof v==='string' ? dcs.push(...this.dcsIn(v)) : Array.isArray(v) ? v.forEach(walk) : v && typeof v==='object' ? Object.entries(v).forEach(([k,x])=>{
      if(k==='dc'){ if(plain(x)) dcs.push(...String(x).match(/\d+/g).map(Number)); else walk(x); } else if(k!=='id') walk(x); }) : 0;
    walk(ch);
    const plan=this.dcPlan(L,dcs); if(!plan) return null;
    const out=JSON.parse(JSON.stringify(ch));
    const fix=v=>typeof v==='string' ? v.replace(this.DCRX,(m0,a,d)=>plan.map[d] ? a+plan.map[d] : m0) : Array.isArray(v) ? v.map(fix) : v && typeof v==='object' ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k, k==='id'?x : k==='dc' ? fixDc(x) : fix(x)])) : v;
    const fixDc=v=>!plain(v) ? fix(v) : typeof v==='number' ? (plan.map[v]||v) : v.replace(/\d+/g,d=>plan.map[d]||d);
    const res=fix(out); res.libId=ch.libId;
    return {ch:res, changes:[this.dcLine(plan)]};
  },
  keeps(id){
    const t=v=>String(v??'').trim();
    return (typeof RULES!=='undefined' && RULES.raw || []).some(o=>o.type==='Newer Math' && /damage/i.test(t(o.spec?.Keep)) && t(o.spec?.Only).split(',').map(x=>x.trim()).includes(id));
  },
  // everything the switch changes in one compendium entry: {html (null: nothing changed), changes, record}
  newer(cat, id){
    const html=lib[cat]?.data?.[id]; if(!html || !MONSTER_MATH) return null;
    const base=cat==='monster' ? this.update(cat,id) : cat==='trap' ? this.trap(id) : null;
    let out=base?.html || html, changes=[...(base?.changes||[])];
    if(cat!=='trap'){ const u=this.apply(out,id); out=u.html; changes.push(...u.changes); }   // a trap's are in trap()
    return {html:changes.length ? out : null, changes, record:base?.record||null, checked:!!base};
  },
  // the "Newer Math" entries for one entry, put into its text: {html, changes}
  apply(html, id){ const changes=[]; let out=html;
    for(const c of this.fixes(id)){ if(!out.includes(c.wrong)) continue;
      out=out.split(c.wrong).join(c.right); if(c.why!=='-') changes.push(c.field ? `${c.field}: ${this.plain(c.wrong)} → ${this.plain(c.right)}${c.why?' ('+c.why+')':''}` : `${this.plain(c.wrong)} → ${this.plain(c.right)}${c.why?' ('+c.why+')':''}`); }
    return {html:out, changes}; },
  plain(s){ return String(s).replace(/<[^>]*>/g,'').trim(); },
  // the library's "Newer Math" entries for one compendium entry: its name is the new text, Wrong the printed one
  fixes(id){
    const t=v=>String(v??'').trim();
    return (typeof RULES!=='undefined' && RULES.raw || []).filter(o=>o.type==='Newer Math' && t(o.spec?.Wrong) && t(o.spec?.Only).split(',').map(x=>x.trim()).includes(id))
      .map(o=>({right:t(o.name), wrong:t(o.spec.Wrong), field:t(o.spec.Field), why:t(o.spec.Why)}));
  },

  compute(html,row,cols){
    const col=k=>row?String(row[cols.indexOf(k)]??''):'';
    const lvlM=/Level (\d+)/.exec(html), level=+(col('Level')||lvlM?.[1]||1);
    const group=col('GroupRole')||'Standard', role=col('CombatRole').split(',')[0].trim();
    const rec={level, group, role, brute:role==='Brute', attacks:[]}, changes=[];
    const M=MONSTER_MATH;
    // each power: its heading line and the text under it, up to the next power or the end block
    let out=html.replace(/(<p class='flavor alt'>)(.*?)(<\/p>)((?:\s*<p class=flavorIndent>.*?<\/p>)*)/gs,(all,o,head,c2,body)=>{
      const name=(/<b>([^<]+)<\/b>/.exec(head)||[])[1]||'';
      if(!name || /^(Alignment|Skills|Str|Con|Equipment)$/.test(name.trim())) return all;
      const use=(/<\/b>\s*\(([^)<]*)/.exec(head)||[])[1]||'';
      const limited=/encounter|recharge|daily/i.test(use) && !/at-will/i.test(use);
      let changedBody=body.replace(/(vs\.?\s*(?:AC|Fortitude|Reflex|Will)\s*[;,]\s*)([^.<]*)/g,(m0,lead,clause)=>{
        const r=this.clause(clause,{name,level,group,brute:rec.brute,limited,multi:/\b(close|area)\s+(burst|blast|wall)\b|\bburst \d|\bblast \d/i.test(body)});
        if(!r) return m0;
        rec.attacks.push(r.attack); changes.push(r.change);
        return lead+r.text;
      });
      // the later older layout: "Attack: ... vs. AC" and the damage on its own "Hit:" line
      changedBody=changedBody.replace(/(<i>Hit:<\/i>\s*)([^<]*?)(?=\.\s*<|<|$)/g,(m0,lead,clause)=>{
        const r=this.clause(clause,{name,level,group,brute:rec.brute,limited,multi:/\b(close|area)\s+(burst|blast|wall)\b|\bburst \d|\bblast \d/i.test(body)});
        if(!r) return m0;
        rec.attacks.push(r.attack); changes.push(r.change);
        return lead+r.text;
      });
      return o+head+c2+changedBody;
    });
    // elites and solos from before Monster Manual 2: the defenses that carry the old elite/solo +2
    const books=col('SourceBook').split(',').map(s=>s.trim()).filter(Boolean);
    const preMM2=books.length && books.every(b=>M.preMM2.some(x=>b===x || b.startsWith(x+' ')));   // "DDN 2008-10 Tower of Maraj"
    if((group==='Elite'||group==='Solo') && preMM2){
      out=out.replace(/(<b>AC<\/b>\s*)(\d+)((?:\s*\([^)]*\))?[;,]\s*<b>Fortitude<\/b>\s*)(\d+)((?:\s*\([^)]*\))?,\s*<b>Reflex<\/b>\s*)(\d+)((?:\s*\([^)]*\))?,\s*<b>Will<\/b>\s*)(\d+)/,(m0,a,ac,b,f,c3,r,d,w)=>{
        // only the defenses 2 or more above the role's value
        const base=[M.baseAC[role]??14,M.baseNAD,M.baseNAD,M.baseNAD];
        const n=[ac,f,r,w].map((x,i)=>+x-level-base[i]>=-M.eliteDefense ? +x+M.eliteDefense : +x);
        if(n.every((x,i)=>x===+[ac,f,r,w][i])) return m0;
        changes.push(`Defenses: AC ${ac}, Fortitude ${f}, Reflex ${r}, Will ${w} → AC ${n[0]}, Fortitude ${n[1]}, Reflex ${n[2]}, Will ${n[3]}`);
        rec.defenses={ac:n[0],fortitude:n[1],reflex:n[2],will:n[3]};
        return a+n[0]+b+n[1]+c3+n[2]+d+n[3];
      });
    }
    // solos, from any book: one built with the old x5 hit points gets the newer x4
    // (Base + Per Level x level + Constitution score); one already at x4 or below stays as printed
    const [hb,hl,hNew,hOld]=M.soloHp||[];
    const con=+((/<b>Con<\/b>\s*(\d+)/.exec(html)||[])[1]||0);
    if(group==='Solo' && hNew && hOld && con){
      const unit=hb+hl*level+con;
      out=out.replace(/(<b>HP<\/b>\s*)([\d,]+)(;\s*<b>Bloodied<\/b>\s*)([\d,]+)/,(m0,a,hpS,b)=>{
        const hp=+hpS.replace(/,/g,''), n=unit*hNew;
        if(hp < unit*(hNew+hOld)/2) return m0;            // closer to x4 than to x5: already the newer standard
        changes.push(`Hit points: ${hpS} → ${n}`); rec.hp=n;
        return a+n+b+Math.floor(n/2);
      });
    }
    if(!changes.length) return {record:rec, html:null, changes:[]};
    return {record:rec, html:out, changes};
  },

  // one attack's damage: "2d6 + 4 damage plus 1d6 fire damage, and ..." or a minion's "5 damage"
  clause(text,p){
    const M=MONSTER_MATH, L=p.level, multi=p.multi;
    const dice=[...text.matchAll(/(\d+)d(\d+)(?:\s*\+\s*(\d+))?/g)].filter(m=>!/crit(?:ical)?(?: hit)?:?\s*$/i.test(text.slice(Math.max(0,m.index-14),m.index)));   // not the critical-hit dice
    if(!dice.length){
      // a minion: a flat number before "damage"
      const fm=p.group==='Minion' && /^\s*(\d+)(\s+(?:[a-z]+\s+)?damage)/i.exec(text);
      if(!fm) return null;
      let v=Math.max(+fm[1],Math.round(this.avg(this.newDice(L,false))*M.minion*(p.brute?M.brute:1)));
      if(v===+fm[1]) return null;
      return {text:text.replace(/\d+/,String(v)), attack:{power:p.name,from:fm[1],to:String(v),avgFrom:+fm[1],avgTo:v},change:`${p.name}: ${fm[1]} → ${v} damage`};
    }
    // the main expression is the first. Extra dice in the same hit ("plus 1d6 fire") stay as they are and count
    // toward the total; an alternative ("or 3d6 + 9 if bloodied") moves by the same amount as the main one
    const main=dice[0], d0={n:+main[1],s:+main[2],b:+(main[3]||0)};
    const before=m=>text.slice(Math.max(0,m.index-12),m.index), after=m=>text.slice(m.index,m.index+60);
    const extraM=dice.slice(1).filter(m=>/plus\s*$/i.test(before(m)) && !/extra\s*$/i.test(before(m)));
    const altM=dice.slice(1).filter(m=>/\bor\s*$/i.test(before(m)) && !/critical/i.test(after(m)));
    const extras=extraM.reduce((t,m)=>t+this.avg({n:+m[1],s:+m[2],b:+(m[3]||0)}),0);
    const oldTotal=this.avg(d0)+extras;
    const base=this.newDice(L,multi);
    let target=this.avg(base)*(p.brute?M.brute:1)*(p.limited?M.limited:1);
    // an attack that was below the original table for its kind keeps that cut (at most Effect Floor)
    const oldKind=this.oldAvg(L,(p.limited?3:0)+(multi?0:1));
    const cut=Math.max(M.effectFloor,Math.min(1,oldTotal/oldKind));
    target*=cut;
    target=Math.max(target,oldTotal);      // never lower: Wizards' own updates kept damage that was already above the table
    // the main expression uses the table's dice; its bonus makes up the rest of the total
    const nd={n:base.n,s:base.s,b:0}; nd.b=Math.round(target-extras-this.avg(nd));
    if(nd.b<0){ nd.n=d0.n; nd.s=d0.s; nd.b=Math.max(0,Math.round(target-extras-this.avg({n:d0.n,s:d0.s,b:0}))); }
    const from=main[0], to=this.fmt(nd);
    if(this.fmt(d0)===to || this.avg(nd)<=this.avg(d0)+0.5) return null;      // no real increase: keep it as printed
    const delta=Math.round(this.avg(nd)-this.avg(d0));
    // rewrite from the end so the positions stay right
    let out=text;
    for(const m of [...altM].reverse()){ const d={n:+m[1],s:+m[2],b:Math.max(0,+(m[3]||0)+delta)}; out=out.slice(0,m.index)+this.fmt(d)+out.slice(m.index+m[0].length); }
    out=out.slice(0,main.index)+to+out.slice(main.index+from.length);
    return {text:out,
      attack:{power:p.name,from,to,avgFrom:oldTotal,avgTo:this.avg(nd)+extras,mainTo:this.avg(nd),multi,limited:p.limited,cut:+cut.toFixed(2)},
      change:`${p.name}: ${from.replace(/\s*\+\s*/,' + ')} → ${to}`};
  }
};

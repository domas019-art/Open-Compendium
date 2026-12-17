"use strict";
/* =====================================================================
   Skill challenges: made in a campaign, added to encounters like traps, run in the tracker.
     a challenge: name, level (or the party's), complexity (successes before failures), setup text,
                  skills (primary, secondary or special: DC, most successes, group check, text),
                  sections of its own (Desert Setbacks, consequences, stages: text and entries with a check;
                  what a success and a failure there do), and the Victory and Defeat texts
     the stat block: laid out like a trap's; while running, Success and Failure buttons by each skill and entry
     the library's challenges are copied into the campaign when used (added to an encounter, copied, edited);
     a copy only added to an encounter goes when nothing uses it; an edited one becomes the campaign's own.
     A challenge can be exported to a file and imported anywhere.
   Saved in the campaign (c.challenges). No game content here: the DCs and XP come from the glossary tables.
   ===================================================================== */
Object.assign(Camp,{
  scAll(c){ return (c.challenges ||= []); },
  scFind(c,id){ return c ? this.scAll(c).find(x=>x.id===id) : null; },
  scBlank(){ return {kind:'challenge', v:1, id:Play.id(), name:'New skill challenge', partyLevel:true, level:1, complexity:1, successes:null, failures:3,
    setup:'', skills:[], sections:[], advantages:'', success:'', failure:'', notes:'', made:Date.now()}; },
  scAdvOf(ch){ return this.tables()?.cx[ch.complexity||1]?.advantages||0; },
  scLevelOf(ch,e){ return ch.partyLevel && this.camp?.() ? this.encParty(e||{}).level : (ch.level===0 ? 0 : Math.max(1,ch.level||1)); },
  // the library's skill challenges (Libraries: the "challenge" category), read once
  scLib(){
    const c=lib?.challenge; if(!c?.rows?.length) return [];
    const m=!!S.newMath; if(this._scLib?.n===c.rows.length && this._scLib.m===m) return this._scLib.list;
    const list=[]; for(const r of c.rows){ try{ let ch=JSON.parse(c.data[r[0]]); ch.libId=r[0];
      if(m && typeof MonsterMath!=='undefined' && MONSTER_MATH){ const up=MonsterMath.challenge(ch); if(up) ch=up.ch; }
      list.push(ch); }catch(e){} }
    this._scLib={n:c.rows.length, m, list}; return list;
  },
  // what a skill's checks count toward: 'both' | 'fail' (only failures) | 'succ' (only successes) | 'none'
  scCounts(k){ const c=k.counts ?? (k.kind||'primary')!=='secondary'; return c===true?'both':c===false?'none':c; },
  // an open challenge (like Moving Through Suderham): no goal of successes, failures don't end it; the DM ends it
  scNeedOf(ch){ if(ch.open) return null; return ch.successes || this.tables()?.cx[ch.complexity||1]?.successes || [4,6,8,10,12][(ch.complexity||1)-1]; },
  scFailsOf(ch){ return ch.open ? null : ch.failures||3; },
  // a branching challenge (DMG2): each success goes toward one of its outcomes; the first to reach its successes wins
  scBranches(ch){ return !ch.open && !ch.perChar && ch.branches?.length>=2 ? ch.branches : null; },
  // each character on his or her own (like Pushing Through): every hero has successes and failures of his or her own
  scPerChar(ch){ return !ch.open && !!ch.perChar; },
  scBrNeed(ch,b){ return b.need || this.scNeedOf({...ch, branches:null}); },
  scGoal(ch){ if(ch.goal) return ch.goal; const B=this.scBranches(ch); if(B) return B.map(b=>`${this.scBrNeed(ch,b)} successes toward ${b.name||'?'}`).join(' or ')+` before ${this.scFailsOf(ch)} failures`;
    return ch.open ? 'no goal of successes; it ends when the DM says so' : `${this.scNeedOf(ch)} successes before ${this.scFailsOf(ch)} failures${ch.perChar?', each character on his or her own':''}`; },
  scCount(ch,S,heroes){ const B=this.scBranches(ch);
    if(this.scPerChar(ch)){ const H=heroes||[], n=H.filter(h=>S.pc?.[h.id]?.done==='success').length, x=H.filter(h=>S.pc?.[h.id]?.done==='failure').length;
      return `${n} of ${H.length} character${H.length===1?'':'s'} through${x?` · ${x} failed`:''}`; }
    if(B) return B.map((b,i)=>`${b.name}: ${S.bs?.[i]||0}/${this.scBrNeed(ch,b)}`).join(' · ')+` · ${S.f}/${this.scFailsOf(ch)} failures`;
    return ch.open ? `${S.s} successes · ${S.f} failures` : `${S.s}/${this.scNeedOf(ch)} successes · ${S.f}/${this.scFailsOf(ch)} failures`; },
  // XP: the table by level and complexity (the same as that many standard monsters of its level)
  scXPOf(ch,L){ if(ch.xp || ch.xp===0) return +ch.xp; const T=this.tables(), C=Math.max(1,Math.min(5,+ch.complexity||1)); L=Math.max(1,Math.min(40,L));
    return T?.cxp[L]?.[C-1] || C*this.xpFor(L,'Standard'); },
  scDCOf(dc,L){ if(dc==null || dc==='none') return null; if(typeof dc==='number') return dc; if(!['easy','moderate','hard'].includes(dc)) return null;
    const d=this.tables()?.dc[Math.max(1,Math.min(30,L))]; return d ? d[{easy:0,moderate:1,hard:2}[dc]] : null; },
  scDCText(dc,L){ if(dc==null || dc==='none') return 'no check'; if(typeof dc==='string' && !['easy','moderate','hard'].includes(dc)) return dc; const n=this.scDCOf(dc,L); return typeof dc==='number' ? 'DC '+dc : `${dc} DC${n!=null?' '+n:''}`; },

  // the old skill challenge encounters (before 1.45.14) become a challenge in an encounter
  scMigrate(c){
    for(const e of c.encounters||[]) if(e.kind==='challenge'){
      const ch={...this.scBlank(), name:e.name, partyLevel:false, level:e.level||1, complexity:e.complexity||1, failures:e.failures??3,
        setup:e.intro||'', success:e.success||'', failure:e.failure||'', notes:e.notes||'',
        skills:(e.skills||[]).filter(k=>k.name).map(k=>({id:k.id||Play.id(), kind:k.use==='secondary'?'secondary':'primary', name:k.name, dc:k.dc||'moderate', max:null, group:false, text:k.note||''}))};
      this.scAll(c).push(ch);
      e.kind='combat'; e.threats=[{id:Play.id(), cat:'challenge', ref:ch.id, name:ch.name, level:ch.level, group:'', count:1}];
      for(const k of ['level','complexity','failures','skills','intro','success','failure','run']) delete e[k];
    }
  },

  /* ---------- the stat block ----------
     run: {state, act(item, ok, section)} when it is being run: progress at the top, buttons by each check */
  scBlock(c,ch,e,run){
    const L=this.scLevelOf(ch,e), S=run?.state, box=el('div',{class:'entry dmsb scblock'});
    const pre=t=>this.scText(t,'thBody');
    box.append(el('h1',{class:'thHead'}, ch.name||'Skill challenge', el('br'), el('span',{class:'thSubHead',text:'Skill Challenge'}), el('br'),
      el('span',{class:'thLevel'}, ch.partyLevel && !this.camp?.() ? 'Level: the party\'s' : `Level ${L}${ch.partyLevel?' (the party\'s)':''}`, ch.partyLevel && !this.camp?.() ? null : el('span',{class:'thXP',text:'XP '+this.scXPOf(ch,L).toLocaleString()}))));
    const adv=this.scAdvOf(ch);
    box.append(el('p',{class:'thStat'}, el('b',{text:'Complexity '}), ch.open ? `${ch.complexity==='special'?'Special':ch.complexity||1} (${this.scGoal(ch)})` : `${ch.complexity==='special'?'Special':ch.complexity||1} (${ch.goal?'':'requires '}${this.scGoal(ch)})`),
      ...(adv ? [el('p',{class:'thStat'}, el('b',{text:'Advantages '}), String(adv))] : []));
    if(S) box.append(this.scProgress(ch,S,run));
    if(ch.setup) box.append(pre(ch.setup));
    const BR=this.scBranches(ch);
    const btns=(item,sec)=>{ if(!run) return null;
      const PC=this.scPerChar(ch), P=PC ? S.pc?.[S.who] : S, used=P?.used?.[item.id]||0, full=item.max && used>=item.max, tl=S.tally?.[item.id];
      const noOne=PC && (!S.who || P?.done) ? (S.who ? 'This character is done with the challenge' : 'First choose the character above') : '';
      // how many successes and failures its checks have had (counting toward the challenge or not)
      const tally=tl && (tl.s||tl.f) ? el('span',{class:'sctally',title:'Its checks so far'}, el('span',{class:'ok',text:'✓'+tl.s}), ' ', el('span',{class:'bad',text:'✗'+tl.f})) : null;
      if(S.done) return tally ? el('span',{class:'scbtns'}, tally) : null;
      const counts=this.scGives(item,sec), fails=item.fails>1 ? ` (${item.fails} failures)` : '', wins=item.wins>1 ? ` (${item.wins} successes)` : '';
      const okB=(br,label)=>el('button',{type:'button',class:'scok',disabled:!!full||!!noOne,title:noOne||(full?'It has given its most successes':'A success'+(br!=null?' toward '+BR[br].name:'')),text:label,onclick:()=>run.act(item,true,sec,br)});
      const oks=BR && counts.s ? (item.branch!=null && BR[item.branch] ? [okB(item.branch,'Success: '+BR[item.branch].name)] : BR.map((b,i)=>okB(i,'Success: '+(b.name||i+1)))) : [okB(null,'Success'+wins)];
      // an automatic success (a ritual, a bribe, a powerful spell: no check to fail) has only the Success button
      const auto=item.dc==='none' && (item.kind==='special' || item.btn);
      // ...and one that can only go wrong (a bad idea: no check to pass) has only the Failure button
      const onlyBad=auto && this.scCounts(item)==='fail';
      return el('span',{class:'scbtns'}, tally, ...(onlyBad ? [] : oks),
        auto && !onlyBad ? null : el('button',{type:'button',class:'scbad',disabled:!!noOne,text:'Failure'+fails,title:noOne||'A failure',onclick:()=>run.act(item,false,sec)})); };
    const skillLine=k=>{
      const used=(this.scPerChar(ch) ? S?.pc?.[S.who] : S)?.used?.[k.id]||0, bits=[this.scDCText(k.dc,L), k.group?'group check':'', {both:'',none:'doesn\'t count',fail:'only failures count',succ:'only successes count',cancel:'a success removes 1 failure'}[this.scCounts(k)], k.max?`at most ${k.max} success${k.max>1?'es':''}${ch.perChar?' for each character':''}${S?` (${used} so far)`:''}`:'', BR && k.branch!=null && BR[k.branch] ? 'toward '+BR[k.branch].name : '', k.fails>1?`a failure counts as ${k.fails}`:''].filter(Boolean);
      return [el('p',{class:'th2 scline'}, el('b',{text:k.name||'Skill'}), el('span',{class:'scmeta',text:' ('+bits.join('; ')+')'}), btns(k)), k.text ? this.scText(k.text,'tbod') : null]; };
    const prim=ch.skills.filter(k=>k.kind!=='secondary'), sec=ch.skills.filter(k=>k.kind==='secondary');
    if(prim.length) box.append(el('h2',{class:'thHead',text:'Primary Skills'}), ...prim.flatMap(skillLine));
    if(sec.length) box.append(el('h2',{class:'thHead',text:'Secondary Skills'}), ...sec.flatMap(skillLine));
    for(const s of ch.sections||[]){
      box.append(el('h2',{class:'thHead',text:s.title||'Section'}));
      const rule=[s.onSuccess==='success'?'a success here counts as a success in the challenge':'', s.onFailure==='failure'?'a failure here counts as a failure in the challenge':''].filter(Boolean);
      if(s.text) box.append(pre(s.text));
      if(rule.length && (s.entries||[]).some(x=>x.skill)) box.append(el('p',{class:'tbod muted small',text:rule.join('; ')[0].toUpperCase()+rule.join('; ').slice(1)+'.'}));
      for(const x of s.entries||[]){
        const chk=x.skill ? [x.skill===x.name?'':x.skill, this.scDCText(x.dc,L), x.group?'group check':'', x.counts!=null ? {both:'counts in the challenge',none:'doesn\'t count',fail:'only failures count',succ:'only successes count',cancel:'a success removes 1 failure'}[this.scCounts(x)] : '', BR && x.branch!=null && BR[x.branch] ? 'toward '+BR[x.branch].name : '', x.fails>1?`a failure counts as ${x.fails}`:''].filter(Boolean).join(', ') : '';
        box.append(el('p',{class:'th2 scline'}, el('b',{text:x.name||'Entry'}), chk ? el('span',{class:'scmeta',text:' ('+chk+')'}) : null, x.skill || x.btn ? btns(x,s) : null));
        if(x.text) box.append(this.scText(x.text,'tbod'));
      }
    }
    if(ch.threats?.length){
      box.append(el('h2',{class:'thHead',text:'Creatures and Traps'}),
        ...ch.threats.map(x=>{ const r=lib[x.cat]?.rows.find(r=>r[0]===x.ref), c=lib[x.cat], ci=k=>c?.cols.indexOf(k)??-1;
          const what=r ? [x.cat==='trap'?r[ci('Type')]:'', 'Level '+r[ci('Level')], x.cat==='monster'?[r[ci('GroupRole')],r[ci('CombatRole')]].filter(v=>v && !/^(standard|no role)$/i.test(v)).join(' '):''].filter(Boolean).join(' ') : 'not in the loaded compendium';
          return el('p',{class:'th2 scline'}, el('span',{text:(x.count>1?x.count+' × ':'')}),
            el('button',{type:'button',class:'linkbtn',text:x.name,title:'Show its stat block',onclick:()=>this.statBlock({cat:x.cat, ref:x.ref, name:x.name})}),
            el('span',{class:'scmeta',text:` (${what}${(x.wave||1)>1?`; arrives in round ${x.wave}`:''}${x.noXP?'; no XP of its own':''})`})); }),
        el('p',{class:'tbod muted small',text:'They are added to the encounter with the challenge.'}));
    }
    if(ch.advantages) box.append(el('h2',{class:'thHead',text:'Advantages'}), pre(ch.advantages));
    if(ch.success) box.append(el('h2',{class:'thHead',text:'Victory'}), pre(ch.success));
    if(ch.failure) box.append(el('h2',{class:'thHead',text:'Defeat'}), pre(ch.failure));
    if(ch.book) box.append(el('p',{class:'publishedIn',text:`Published in ${ch.book}${ch.page?`, page(s) ${ch.page}`:''}.`}));
    // a published challenge's notes (the adventure it is from, how to run it): the first sentence repeats the book and page
    const nt=ch.book ? String(ch.notes||'').replace(/^[^.]*?\bpages? [\w–-]+\.\s*/,'').trim() : '';
    if(nt) box.append(el('p',{class:'publishedIn scnotes',text:'Notes: '+nt}));
    return box;
  },
  // a text: lines that start with "|" make a table (the first of them is its heading row)
  scText(t,cls){
    const out=el('div',{class:'sctext'}), lines=String(t).split('\n');
    let buf=[], tab=[];
    const flushP=()=>{ const x=buf.join('\n').replace(/^\n+|\n+$/g,''); if(x) out.append(el('p',{class:cls+' scpre',text:x})); buf=[]; };
    const flushT=()=>{ if(!tab.length) return; const rows=tab.map(l=>l.trim().replace(/^\||\|$/g,'').split('|').map(c=>c.trim()));
      out.append(el('table',{class:'sctable'}, el('tr',{}, ...rows[0].map(c=>el('th',{text:c}))), ...rows.slice(1).map(r=>el('tr',{}, ...r.map(c=>el('td',{text:c})))))); tab=[]; };
    // "| a | b" lines are a table; a paragraph starting with "> " is text to read aloud to the players
    for(const l of lines){ if(/^\s*\|/.test(l)){ flushP(); tab.push(l); } else if(/^> /.test(l)){ flushP(); flushT(); out.append(el('p',{class:cls+' scpre scread',text:l.slice(2)})); } else { flushT(); buf.push(l); } }
    flushP(); flushT();
    return out;
  },
  // the dots: successes and failures, and the result when it is reached
  scProgress(ch,S,run){
    const pips=(have,of,cls)=>el('span',{class:'scpips'}, ...Array.from({length:of},(_,i)=>el('span',{class:'scpip '+cls+(i<have?' on':'')})));
    const need=this.scNeedOf(ch), max=this.scFailsOf(ch), B=this.scBranches(ch);
    if(this.scPerChar(ch)){ const H=run?.heroes||[];
      return el('div',{class:'scprog scpc'+(S.done?' '+S.done:'')},
        H.length ? el('div',{class:'small muted',text:S.done?'':'Choose who makes the check, then use the buttons below.'}) : el('div',{class:'small muted',text:'No heroes in this fight.'}),
        ...H.map(h=>{ const P=S.pc?.[h.id]||{s:0,f:0};
          return el('label',{class:'scpcrow'+(S.who===h.id?' on':'')+(P.done?' '+P.done:'')},
            el('input',{type:'radio',name:'scwho'+(run.key||''),checked:S.who===h.id,disabled:!!S.done,onchange:()=>run.who(h.id)}),
            el('b',{text:' '+h.name+' '}), pips(P.s,need,'ok'), pips(P.f,max,'bad'),
            el('span',{class:'small',text:P.done==='success'?' through':P.done==='failure'?' failed':` ${P.s} of ${need}, ${P.f} of ${max} failures`}),
            P.done==='failure' && !S.done ? el('button',{type:'button',class:'btn small',text:'Try again',title:'The character starts the challenge over',onclick:ev=>{ ev.preventDefault(); run.again(h.id); }}) : null); }),
        S.done ? el('div',{class:'scresult',text:S.done==='success'?'Finished: its XP is awarded when the encounter ends.':'Ended without XP.'})
          : run?.finish ? el('span',{}, el('button',{type:'button',class:'btn small',text:'Finished (award its XP)',onclick:()=>run.finish('success')}), ' ', el('button',{type:'button',class:'btn small',text:'Ended (no XP)',onclick:()=>run.finish('failure')})) : null,
        run?.undo && S.hist?.length ? el('button',{type:'button',class:'btn small',text:'Undo last',onclick:run.undo}) : null); }
    if(B) return el('div',{class:'scprog'+(S.done?' '+S.done:'')},
      ...B.map((b,i)=>{ const n=this.scBrNeed(ch,b), h=S.bs?.[i]||0; return el('div',{}, el('b',{text:(b.name||'Outcome '+(i+1))+' '}), pips(h,n,'ok'), el('span',{class:'small',text:` ${h} of ${n}`})); }),
      el('div',{}, el('b',{text:'Failures '}), pips(S.f,max,'bad'), el('span',{class:'small',text:` ${S.f} of ${max}`})),
      S.done ? el('div',{class:'scresult',text:S.done==='success'?`Victory: ${B[S.win]?.name||''} (its XP is awarded when the encounter ends).`:'Defeat: the heroes fail (no XP for it).'}) : null,
      run?.undo && S.hist?.length ? el('button',{type:'button',class:'btn small',text:'Undo last',onclick:run.undo}) : null);
    if(ch.open) return el('div',{class:'scprog'+(S.done?' '+S.done:'')},
      el('div',{}, el('b',{text:'Successes '}), el('span',{text:String(S.s)})),
      el('div',{}, el('b',{text:'Failures '}), el('span',{text:String(S.f)})),
      S.done ? el('div',{class:'scresult',text:S.done==='success'?'Finished: its XP is awarded when the encounter ends.':'Ended without XP.'})
        : run?.finish ? el('span',{}, el('button',{type:'button',class:'btn small',text:'Finished (award its XP)',onclick:()=>run.finish('success')}), ' ', el('button',{type:'button',class:'btn small',text:'Ended (no XP)',onclick:()=>run.finish('failure')})) : null,
      run?.undo && S.hist?.length ? el('button',{type:'button',class:'btn small',text:'Undo last',onclick:run.undo}) : null);
    return el('div',{class:'scprog'+(S.done?' '+S.done:'')},
      el('div',{}, el('b',{text:'Successes '}), pips(S.s,need,'ok'), el('span',{class:'small',text:` ${S.s} of ${need}`})),
      el('div',{}, el('b',{text:'Failures '}), pips(S.f,max,'bad'), el('span',{class:'small',text:` ${S.f} of ${max}`})),
      S.done ? el('div',{class:'scresult',text:S.done==='success'?'Victory: the heroes succeed (its XP is awarded when the encounter ends).':'Defeat: the heroes fail (no XP for it).'}) : null,
      run?.undo && S.hist?.length ? el('button',{type:'button',class:'btn small',text:'Undo last',onclick:run.undo}) : null);
  },
  scWindow(c,ch,e){
    // an unedited campaign copy of a library challenge that the library has since corrected: offer the new text
    const L=this.scLibOf(ch), mine=c && this.scAll(c).includes(ch);
    const note=mine && L && ch.libKey && this.scKey(ch)===ch.libKey && this.scKey(L)!==ch.libKey ? el('div',{class:'scask'},
      el('span',{text:'The library has a newer version of this challenge.'}),
      el('button',{type:'button',class:'btn small primary',text:'Update from the library',title:'Replace this campaign copy with the library version (encounters keep using it)',onclick:()=>{ this.scSyncOne(ch,L); document.querySelector('dialog[open]')?.close(); this.changed(); this.scWindow(c,ch,e); }})) : null;
    this.window(ch.name, el('div',{}, note, this.scBlock(c,ch,e)));
  },
  // the library challenge an unedited campaign copy came from, in the math the copy was made with
  scLibOf(ch){
    if(!ch?.libId || ch.edited) return null;
    const raw=lib?.challenge?.data?.[ch.libId]; if(!raw) return null;
    try{ let L=JSON.parse(raw); L.libId=ch.libId;
      if(ch.newMath && typeof MonsterMath!=='undefined' && MONSTER_MATH){ const up=MonsterMath.challenge(L); if(up) L=up.ch; }
      return L; }catch(e){ return null; }
  },
  // what a challenge says, without what only the campaign keeps
  scKey(x){ const {id,made,from,libId,libKey,newMath,auto,edited,...rest}=x||{}; return JSON.stringify(rest); },
  scSyncOne(ch,L){ const keep={id:ch.id, made:ch.made, from:ch.from}, nm=ch.newMath;
    for(const k of Object.keys(ch)) delete ch[k];
    Object.assign(ch, JSON.parse(JSON.stringify(L)), keep, {libId:L.libId}); if(nm!==undefined) ch.newMath=nm; ch.libKey=this.scKey(ch); },

  /* ---------- running it (in the tracker): the state lives in the fight, by the threat's id ---------- */
  scState(e,t){ const R=e.run; R.sc ||= {}; return R.sc[t.id] ||= {s:0, f:0, used:{}, hist:[], done:null}; },
  // what a check's success and failure give toward the challenge
  scGives(item,sec){
    if(sec && item.counts==null) return {s:sec.onSuccess==='success', f:sec.onFailure==='failure'};
    const C=this.scCounts(item); return {s:C==='both'||C==='succ', f:C==='both'||C==='fail', cancel:C==='cancel'};
  },
  scDoneOf(ch,S){
    if(ch.open) return S.done;
    const B=this.scBranches(ch);
    if(B){ const i=B.findIndex((b,i)=>(S.bs?.[i]||0)>=this.scBrNeed(ch,b)); if(i>=0){ S.win=i; return 'success'; } }
    else if(S.s>=this.scNeedOf(ch)) return 'success';
    return S.f>=this.scFailsOf(ch) ? 'failure' : null;
  },
  scHeroes(e){ return (e.run?.list||[]).filter(x=>x.kind==='hero').map(x=>({id:x.id, name:x.name})); },
  scAct(e,t,ch,item,ok,sec,br){
    if(this.scPerChar(ch)) return this.scActPC(e,t,ch,item,ok,sec);
    const S=this.scState(e,t), G=this.scGives(item,sec), B=this.scBranches(ch);
    let ds=0, df=0, du=0, why='';
    if(ok && G.s){ ds=Math.max(1,item.wins||1); du=1; } else if(!ok && G.f) df=Math.max(1,item.fails||1);
    else if(ok && G.cancel){ if(S.f>0){ df=-1; why=' (1 failure removed)'; } else why=' (no failure to remove)'; }
    else if(!why) why=ok?' (a success here doesn\'t count in the challenge)':' (a failure here doesn\'t count in the challenge)';
    if(ds && B){ br=br ?? item.branch ?? 0; (S.bs ||= [])[br]=(S.bs[br]||0)+1; } else br=null;
    S.s+=ds; S.f+=df; if(du) S.used[item.id]=(S.used[item.id]||0)+1;
    const T=(S.tally ||= {})[item.id] ||= {s:0,f:0}; ok ? T.s++ : T.f++;
    S.hist.push({id:item.id, ds, df, du, ok, br});
    const before=S.done; if(!S.done) S.done=this.scDoneOf(ch,S);
    this.runLog(e, `${ch.name}: ${sec?sec.title+': ':''}${item.name} ${ok?'success':'failure'}${br!=null?' toward '+B[br].name:''}${df>1?' ('+df+' failures)':''}${why} · ${this.scCount(ch,S)}`, {kind:'check'});
    if(S.done && !before) this.runLog(e, `${ch.name}: ${S.done==='success'?'Victory'+(B?': '+B[S.win].name:''):'Defeat'}.`);
    this.changed();
  },
  // each character on his or her own: the check is the chosen hero's
  scActPC(e,t,ch,item,ok,sec){
    const S=this.scState(e,t), G=this.scGives(item,sec), H=this.scHeroes(e), who=S.who, P=who && ((S.pc ||= {})[who] ||= {s:0, f:0, used:{}, done:null});
    if(!P || P.done || S.done) return;
    let ds=0, df=0, du=0, why='';
    if(ok && G.s){ ds=Math.max(1,item.wins||1); du=1; } else if(!ok && G.f) df=Math.max(1,item.fails||1);
    else if(ok && G.cancel){ if(P.f>0){ df=-1; why=' (1 failure removed)'; } else why=' (no failure to remove)'; }
    else why=ok?' (a success here doesn\'t count in the challenge)':' (a failure here doesn\'t count in the challenge)';
    P.s+=ds; P.f+=df; if(du) P.used[item.id]=(P.used[item.id]||0)+1;
    const T=(S.tally ||= {})[item.id] ||= {s:0,f:0}; ok ? T.s++ : T.f++;
    const name=H.find(h=>h.id===who)?.name||'?';
    P.done=P.s>=this.scNeedOf(ch) ? 'success' : P.f>=this.scFailsOf(ch) ? 'failure' : null;
    S.hist.push({id:item.id, ds, df, du, ok, who});
    this.runLog(e, `${ch.name}: ${name}: ${sec?sec.title+': ':''}${item.name} ${ok?'success':'failure'}${df>1?' ('+df+' failures)':''}${why} · ${P.s}/${this.scNeedOf(ch)} successes, ${P.f}/${this.scFailsOf(ch)} failures`, {kind:'check'});
    if(P.done) this.runLog(e, `${ch.name}: ${name} ${P.done==='success'?'is through':'fails (can try again)'}.`);
    // everyone through: the challenge is won
    if(H.length && H.every(h=>S.pc[h.id]?.done==='success')){ S.done='success'; this.runLog(e, `${ch.name}: everyone is through. Victory.`); }
    this.changed();
  },
  scUndo(e,t,ch){
    const S=this.scState(e,t), h=S.hist.pop(); if(!h) return;
    if(h.who!==undefined && this.scPerChar(ch)){ const P=S.pc?.[h.who];
      if(h.again){ S.pc[h.who]=h.again; }
      else if(h.end) S.done=null;
      else if(P){ P.s-=h.ds; P.f-=h.df; if(h.du) P.used[h.id]--; if(S.tally?.[h.id]) h.ok ? S.tally[h.id].s-- : S.tally[h.id].f--;
        P.done=P.s>=this.scNeedOf(ch) ? 'success' : P.f>=this.scFailsOf(ch) ? 'failure' : null; if(S.done==='success') S.done=null; }
      this.runLog(e, `${ch.name}: the last ${h.end?'ending':h.again?'"try again"':'check'} is undone`); this.changed(); return; }
    S.s-=h.ds; S.f-=h.df; if(h.du) S.used[h.id]--;
    if(h.br!=null && S.bs) S.bs[h.br]--;
    if(h.ok!=null && S.tally?.[h.id]) h.ok ? S.tally[h.id].s-- : S.tally[h.id].f--;
    if(h.end) S.done=null;
    else if(!ch.open){ S.done=null; S.done=this.scDoneOf(ch,S); }
    this.runLog(e, `${ch.name}: the last ${h.end?'ending':'check'} is undone · ${this.scCount(ch,S)}`); this.changed();
  },
  scFinish(e,t,ch,how){
    const S=this.scState(e,t); if(S.done) return;
    S.done=how; S.hist.push({id:null, ds:0, df:0, du:0, end:true, ...(this.scPerChar(ch)?{who:null}:{})});
    this.runLog(e, `${ch.name}: ${how==='success'?'finished (its XP is awarded)':'ended without XP'} · ${this.scCount(ch,S,this.scHeroes(e))}`); this.changed();
  },
  scRunPanel(c,e,t){
    const ch=this.scFind(c,t.ref);
    if(!ch) return el('div',{class:'dmcpanel'}, el('p',{class:'muted',text:'This skill challenge is no longer in the campaign.'}));
    const S=this.scState(e,t);
    return el('div',{class:'dmcpanel'}, this.scBlock(c,ch,e,{state:S, key:t.id, heroes:this.scHeroes(e),
      who:id=>{ S.who=id; this.changed(); },
      again:id=>{ const P=S.pc?.[id]; if(!P) return; S.hist.push({id:null, ds:0, df:0, du:0, who:id, again:JSON.parse(JSON.stringify(P))}); S.pc[id]={s:0, f:0, used:{}, done:null};
        this.runLog(e, `${ch.name}: ${this.scHeroes(e).find(h=>h.id===id)?.name||'?'} tries again`); this.changed(); },
      act:(item,ok,sec)=>this.scAct(e,t,ch,item,ok,sec), undo:()=>this.scUndo(e,t,ch), finish:how=>this.scFinish(e,t,ch,how)}));
  },

  /* ---------- the list in the encounter builder: this campaign's, then the library's ---------- */
  scBrowser(e,P){
    const c=this.camp(), B=this.browse;
    const fileIn=el('input',{type:'file',accept:'.json',multiple:true,hidden:true,onchange:()=>{ this.scImport(c,fileIn.files); fileIn.value=''; }});
    const q=el('input',{type:'search',placeholder:'Name',value:B.scq||'','aria-label':'Search skill challenges'});
    const list=el('div',{class:'dmblist'});
    const fill=()=>{
      const words=searchWords(B.scq||''), ok=ch=>!words.length || wordsIn(words, searchNorm(ch.name||''));
      const rowOf=(ch,from)=>{
        const L=this.scLevelOf(ch,e), inEnc=e.threats.some(t=>t.cat==='challenge' && t.ref===ch.id);
        const add=el('button',{type:'button',class:'btn small',text:inEnc?'✓':'+',disabled:inEnc,title:inEnc?'In this encounter':from?'Copy it into this campaign and add it':'Add to the encounter',
          onclick:ev=>{ ev.stopPropagation(); this.scAddTo(c,e,ch,from); }});
        return el('div',{class:'dmbrow',title:'Click for the stat block; right-click for more',onclick:()=>this.scWindow(c,ch,e),oncontextmenu:ev=>this.scMenu(ev,c,ch,from,e)},
          el('span',{class:'dmbname',text:ch.name}), el('span',{class:'muted small',text:`Level ${L}${ch.partyLevel?' (party)':''}`}), add);
      };
      const mine=this.scAll(c).filter(ok), out=[];
      if(this.scAll(c).length) out.push(...this.mineGroup(mine.map(ch=>rowOf(ch,null)), mine.length, !!words.length, 'challenge'));
      // the library (from the books): one list by level, then name, like the other encounter pieces
      const lb=this.scLib().filter(ok).filter(ch=>typeof bookOk!=='function' || bookOk(ch.src||''))
        .map(ch=>[ch,this.scLevelOf(ch,e)]).sort((a,b)=>a[1]-b[1] || a[0].name.localeCompare(b[0].name)).map(x=>x[0]);
      if(out.length) out.push(el('div',{class:'dmbgrp',text:'Library'}));
      out.push(...lb.map(ch=>rowOf(ch,{name:ch.book||'Library', lib:true})));
      if(!out.length) out.push(el('p',{class:'muted small',text:this.scLib().length?'None match.':'None yet: make one with "+ New".'}));
      list.replaceChildren(...out);
    };
    let tm=null; q.oninput=()=>{ B.scq=q.value; clearTimeout(tm); tm=setTimeout(fill,150); };
    fill();
    return el('div',{class:'scbrowse'},
      el('div',{class:'brow'}, el('button',{type:'button',class:'btn small primary',text:'+ New',title:'Make a skill challenge in this campaign',onclick:()=>this.scOpen(c,this.scBlank(),{fresh:true, back:e.id})}),
        el('button',{type:'button',class:'btn small',text:'Import…',title:'Skill challenge files (exported from any campaign)',onclick:()=>fileIn.click()}), fileIn),
      q, list);
  },
  // from: the library entry's book (a library challenge is copied into the campaign); null: the campaign's own
  scAddTo(c,e,ch,from){
    let mine=ch;
    if(from){
      // the copy already made (same numbers, not edited) is used again; otherwise a copy that goes when nothing uses it
      mine=this.scAll(c).find(x=>x.libId===ch.libId && !!x.newMath===!!S.newMath && x.libKey && this.scKey(x)===x.libKey && this.scKey(x)===this.scKey(ch))
        || this.scLibCopy(c,ch,from,true); }
    e.threats.push({id:Play.id(), cat:'challenge', ref:mine.id, name:mine.name, level:mine.level||1, group:'', count:1});
    // the creatures and traps that are part of it come with it, arriving in the round it says
    for(const x of mine.threats||[]){ const r=lib[x.cat]?.rows.find(r=>r[0]===x.ref);
      const t=r ? this.threatOf(x.cat,r) : {id:Play.id(), cat:x.cat, ref:x.ref, name:x.name, level:x.level||1, role:'', group:'Standard', xp:0, adj:0};
      t.count=Math.max(1,x.count||1); if((x.wave||1)>1) t.wave=x.wave; if(x.noXP) t.noXP=true; t.fromSc=mine.id; e.threats.push(t); }
    this.changed();
  },
  // a library challenge copied into the campaign (auto: made by adding it to an encounter, gone when nothing uses it)
  scLibCopy(c,ch,from,auto){
    const x=JSON.parse(JSON.stringify(ch)); x.id=Play.id(); x.from=from.name; x.libId=ch.libId; x.newMath=!!S.newMath;
    if(auto) x.auto=true; x.libKey=this.scKey(x); this.scAll(c).push(x); return x;
  },
  scMenu(ev,c,ch,from,e){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    const item=(label,fn)=>el('button',{type:'button',text:label,onclick:()=>{ m.remove(); fn(); }});
    const m=el('div',{class:'dmmenu',role:'menu'},
      item('Show stat block',()=>this.scWindow(c,ch,e)),
      // a library challenge is never changed: editing it makes this campaign's own copy
      from ? item('Edit a copy…',()=>this.scOpen(c,ch,{copy:from, back:e?.id})) : item('Edit…',()=>this.scOpen(c,ch,{back:e?.id})),
      from ? item('Copy into this campaign',()=>{ this.scLibCopy(c,ch,from,false); this.changed(); }) : null,
      // a copy made on purpose is the campaign's own: not tied to the library, not removed when unused
      from ? null : item('Make a copy',()=>{ const x=JSON.parse(JSON.stringify(ch)); x.id=Play.id(); x.name+=' (copy)'; delete x.auto; delete x.libId; delete x.libKey;
        this.scAll(c).splice(this.scAll(c).indexOf(ch)+1,0,x); this.changed(); }),
      item('Export to a file…',()=>this.scExport([ch])),
      from ? null : el('hr'),
      from ? null : item('Delete…',()=>this.scDelete(c,ch)));
    m.style.left=Math.min(ev.clientX,innerWidth-240)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-220)+'px'; document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },
  // deleting one that encounters use: it is taken out of them too (the window says which)
  scDelete(c,ch){
    const used=(c.encounters||[]).filter(e=>e.threats.some(t=>t.cat==='challenge' && t.ref===ch.id));
    let d=null;
    const go=()=>{ c.challenges=this.scAll(c).filter(x=>x!==ch); for(const e of used) e.threats=e.threats.filter(t=>!(t.cat==='challenge' && t.ref===ch.id)); if(this.scDraft?.orig===ch.id) this.scDraft=null; d?.close(); this.changed(); };
    // not in any of this campaign's encounters: nothing to warn about
    if(!used.length) return go();
    d=this.window('Delete '+ch.name, el('div',{class:'dmdmg'},
      el('p',{text:used.length?`It is in ${used.length} encounter${used.length>1?'s':''} (${used.map(e=>e.name).join(', ')}); it will be taken out of ${used.length>1?'them':'it'}.`:'It is not in any encounter.'}),
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}), el('button',{type:'button',class:'btn danger',text:'Delete',onclick:go}))));
  },
  scExport(list){
    const data={kind:'challenges', v:1, challenges:list.map(({auto,...x})=>x)};
    const blob=new Blob([JSON.stringify(data,null,1)],{type:'application/json'});
    const name=(list.length===1?list[0].name:'skill challenges').replace(/[\\/:*?"<>|]+/g,'_')+'.challenge.json';
    const a=el('a',{href:URL.createObjectURL(blob),download:name}); document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  },
  async scImport(c,files){
    let n=0, same=0; const bad=[];
    for(const f of files){ try{ const d=JSON.parse(await f.text()), L=d.kind==='challenges' ? d.challenges : d.kind==='challenge' ? [d] : null;
      if(!Array.isArray(L)) throw 0;
      const key=x=>JSON.stringify({...x, id:0, made:0, from:0});
      for(const ch of L){ if(!ch || typeof ch!=='object') continue; const x={...this.scBlank(), ...ch, id:Play.id(), skills:Array.isArray(ch.skills)?ch.skills:[], sections:Array.isArray(ch.sections)?ch.sections:[]}; delete x.auto;   // an imported one stays, used or not
        if(this.scAll(c).some(y=>key({...this.scBlank(),...y})===key(x))){ same++; continue; } this.scAll(c).push(x); n++; }
    }catch(err){ bad.push(f.name); } }
    this.changed();
    if(bad.length || same) this.window('Import', el('p',{text:[`${n} imported.`, same?`${same} already in this campaign (skipped).`:'', bad.length?`Not skill challenge files: ${bad.join(', ')}.`:''].filter(Boolean).join(' ')}));
  },

  /* ---------- making and editing one: the form on the left, the stat block as it will look on the right ----------
     The editor works on a draft: nothing is added or changed in the campaign until "Save". Leaving with changes asks
     (in the editor's own bar) to save or discard them. Editing a library challenge makes this
     campaign's own copy, "<name> (copy)", only when it is saved. */
  scOpen(c,ch,{copy=null,fresh=false,back=null}={}){
    const x=JSON.parse(JSON.stringify(ch));
    if(copy){ x.id=Play.id(); x.from=copy.name; x.name=(x.name||'')+' (copy)'; delete x.libId; }
    this.scDraft={camp:c.id, ch:x, orig:copy||fresh ? null : ch.id, base:JSON.stringify(x), back, ask:false};
    this.render();
  },
  scDirty(){ const d=this.scDraft; return !!d && JSON.stringify(d.ch)!==d.base; },
  scSave(c){
    const d=this.scDraft; if(!d) return;
    const L=this.scAll(c), old=d.orig && L.find(x=>x.id===d.orig);
    if(d.ch.libId!==undefined || d.ch.libKey){ delete d.ch.libId; delete d.ch.libKey; delete d.ch.auto; d.ch.edited=true; }
    const copy=JSON.parse(JSON.stringify(d.ch));       // the campaign keeps its own object; the editor goes on with the draft
    if(old){ for(const k of Object.keys(old)) delete old[k]; Object.assign(old,copy); }
    else L.push(copy);
    for(const e of c.encounters||[]) for(const t of e.threats) if(t.cat==='challenge' && t.ref===d.ch.id){ t.name=d.ch.name; t.level=d.ch.level||1; }
    d.base=JSON.stringify(d.ch); d.orig=d.ch.id; d.ask=false;
  },
  scUsedBy(c,id){ return id ? (c.encounters||[]).filter(e=>e.threats.some(t=>t.cat==='challenge' && t.ref===id)) : []; },
  // save as a new challenge: the one the encounters use stays; editing from an encounter, that encounter takes the new one
  scSaveNew(c){
    const d=this.scDraft; if(!d) return; const old=d.orig;
    d.ch.id=Play.id(); delete d.ch.auto; d.orig=null; this.scSave(c);
    const e=d.back && (c.encounters||[]).find(x=>x.id===d.back);
    if(e) for(const t of e.threats){ if(t.cat==='challenge' && t.ref===old){ t.ref=d.ch.id; t.name=d.ch.name; t.level=d.ch.level||1; } if(t.fromSc===old) t.fromSc=d.ch.id; }
  },
  scClose(){ const d=this.scDraft; this.scDraft=null; if(d?.back) this.enc=d.back; },
  scEditor(c,ch){
    const T=this.tables(), cx=T?.cx||{}, L=this.scLevelOf(ch,null);
    // typing changes only the preview (and is saved): the form is not redrawn, so the place and the focus stay.
    // Adding, removing and moving things redraw it.
    const preview=el('div',{}, this.scBlock(c,ch,null));
    const D=this.scDraft;
    const soft=()=>{ preview.replaceChildren(this.scBlock(c,ch,null)); bar(); };
    const set=fn=>()=>{ fn(); this.changed(); };
    const txt=(obj,key,ph,label)=>{ const i=el('input',{type:'text',value:obj[key]||'',placeholder:ph||'','aria-label':label||ph||key,oninput:()=>{ obj[key]=i.value.trim(); soft(); }}); return i; };
    const area=(obj,key,ph,rows=3)=>{ const a=el('textarea',{class:'dmnotes',rows,placeholder:ph,oninput:()=>{ obj[key]=a.value; soft(); }}); a.value=obj[key]||''; return a; };
    const num=(obj,key,label,min,max,blank)=>{ const i=el('input',{type:'number',min,max,class:'dmnum',value:obj[key]??'',placeholder:blank||'','aria-label':label,
      onchange:()=>{ obj[key]=i.value==='' ? null : Math.max(min,Math.min(max,+i.value)); soft(); }}); return i; };
    const dcSel=(obj)=>{ const v=obj.dc??'moderate';
      const s=el('select',{'aria-label':'DC',onchange:()=>{ obj.dc=s.value==='number' ? (this.scDCOf('moderate',L)||15) : s.value==='other' ? 'opposed by ' : s.value; this.changed(); }},
        ...[['easy','Easy'],['moderate','Moderate'],['hard','Hard']].map(([k,l])=>el('option',{value:k,selected:v===k,text:`${l} (DC ${this.scDCOf(k,L)??'?'})`})),
        el('option',{value:'number',selected:typeof v==='number',text:'A number'}),
        el('option',{value:'other',selected:typeof v==='string' && !['easy','moderate','hard','none'].includes(v),text:'Other (an opposed check…)'}),
        el('option',{value:'none',selected:v==='none',text:'No check'}));
      const other=typeof v==='string' && !['easy','moderate','hard','none'].includes(v);
      return el('span',{class:'scdc'}, s, typeof v==='number' ? num(obj,'dc','DC',1,60) : other ? txt(obj,'dc','opposed by Insight +11','DC') : null); };
    const up=(arr,x)=>{ const i=arr.indexOf(x); if(i>0){ arr.splice(i,1); arr.splice(i-1,0,x); } };
    // removing asks for a second click
    const tools=(arr,x,label)=>{ const rm=el('button',{type:'button',class:'logdel',text:'×',title:'Remove','aria-label':'Remove '+label,onclick:()=>{
        if(!rm.dataset.sure){ rm.dataset.sure='1'; rm.textContent='Remove?'; rm.classList.add('sure'); setTimeout(()=>{ if(rm.isConnected){ delete rm.dataset.sure; rm.textContent='×'; rm.classList.remove('sure'); } },4000); return; }
        arr.splice(arr.indexOf(x),1); this.changed(); }});
      return el('span',{class:'sctools'}, el('button',{type:'button',class:'tiny',text:'↑',title:'Move up','aria-label':'Move '+label+' up',onclick:set(()=>up(arr,x))}), rm); };
    // toward which outcome a success goes (branching), and how many failures a failed check adds
    const brSel=o=>ch.branches?.length>=2 ? (()=>{ const x=el('select',{'aria-label':'A success goes toward',title:'In a branching challenge: which outcome its successes go toward',onchange:()=>{ o.branch=x.value===''?null:+x.value; soft(); }},
        el('option',{value:'',text:'Toward: the heroes choose',selected:o.branch==null}), ...ch.branches.map((b,i)=>el('option',{value:i,text:'Toward: '+(b.name||'outcome '+(i+1)),selected:o.branch===i}))); return x; })() : null;
    const failsIn=o=>el('span',{}, el('label',{class:'small',title:'How many successes a successful check adds (usually 1)'}, 'Success = ', num(o,'wins','Successes a successful check adds',1,5,'1')), ' ',
      el('label',{class:'small',title:'How many failures a failed check adds (usually 1)'}, 'Failure = ', num(o,'fails','Failures a failed check adds',1,5,'1')));
    const skillDl=el('datalist',{id:'scSkills'}, ...this.namesOf('Skill').map(n=>el('option',{value:n})));
    // a skill
    const skillEd=k=>el('div',{class:'scitem'},
      el('div',{class:'scrow'},
        (()=>{ const s=el('select',{'aria-label':'Kind',onchange:()=>{ k.kind=s.value; delete k.counts; this.changed(); }}, ...[['primary','Primary'],['secondary','Secondary'],['special','Special']].map(([v,l])=>el('option',{value:v,text:l,selected:(k.kind||'primary')===v}))); return s; })(),
        (()=>{ const i=txt(k,'name','Skill (or a name for a special one)','Name'); i.setAttribute('list','scSkills'); return i; })(),
        dcSel(k),
        el('label',{class:'small',title:'The most successes it can give (empty: no limit)'}, 'Max ', num(k,'max','Most successes',1,20,'—')), failsIn(k), brSel(k),
        el('label',{class:'small'}, el('input',{type:'checkbox',checked:!!k.group,onchange:ev=>{ k.group=ev.target.checked; soft(); }}), ' Group'),
        (()=>{ const x=el('select',{'aria-label':'What its checks count toward',title:'What its checks count toward in the challenge (usually: primary and special both, secondary nothing)',onchange:()=>{ k.counts=x.value==='both'?true:x.value==='none'?false:x.value; soft(); }},
          ...[['both','Counts: successes and failures'],['fail','Counts: only failures'],['succ','Counts: only successes'],['cancel','A success removes 1 failure'],['none','Counts: nothing']].map(([v,l])=>el('option',{value:v,text:l,selected:this.scCounts(k)===v}))); return x; })(),
        tools(ch.skills,k,k.name||'skill')),
      area(k,'text','What it does, when it can be used, what a failure means…',2));
    // a section of its own
    const secEd=s=>el('div',{class:'scsec'},
      el('div',{class:'scrow scsechead'}, txt(s,'title','Section title (Desert Setbacks, Consequences…)','Section title'), tools(ch.sections,s,s.title||'section')),
      area(s,'text','How it works: when it happens, what the checks do…',3),
      el('div',{class:'scrow small'}, 'A success on its checks: ',
        (()=>{ const x=el('select',{'aria-label':'A success here',onchange:()=>{ s.onSuccess=x.value; soft(); }}, el('option',{value:'success',text:'counts as a success',selected:s.onSuccess==='success'}), el('option',{value:'none',text:'changes nothing',selected:s.onSuccess!=='success'})); return x; })(),
        ' A failure: ',
        (()=>{ const x=el('select',{'aria-label':'A failure here',onchange:()=>{ s.onFailure=x.value; soft(); }}, el('option',{value:'failure',text:'counts as a failure',selected:s.onFailure==='failure'}), el('option',{value:'none',text:'only its effect',selected:s.onFailure!=='failure'})); return x; })()),
      ...(s.entries||[]).map(x=>el('div',{class:'scitem'},
        el('div',{class:'scrow'}, txt(x,'name','Name (Extreme Heat…)','Entry name'), (()=>{ const i=txt(x,'skill','Check (a skill; empty: none)','Check'); i.setAttribute('list','scSkills'); return i; })(),
          dcSel(x), el('label',{class:'small'}, el('input',{type:'checkbox',checked:!!x.group,onchange:ev=>{ x.group=ev.target.checked; soft(); }}), ' Group'),
          (()=>{ const y=el('select',{'aria-label':'What its checks count toward',onchange:()=>{ if(y.value==='sec') delete x.counts; else x.counts=y.value==='both'?true:y.value==='none'?false:y.value; soft(); }},
            ...[['sec','Counts: as the section says'],['both','Counts: successes and failures'],['fail','Counts: only failures'],['succ','Counts: only successes'],['cancel','A success removes 1 failure'],['none','Counts: nothing']].map(([v,l])=>el('option',{value:v,text:l,selected:(x.counts==null?'sec':this.scCounts(x))===v}))); return y; })(),
          failsIn(x), brSel(x),
          tools(s.entries,x,x.name||'entry')),
        area(x,'text','What happens…',2))),
      el('button',{type:'button',class:'btn small',text:'+ Entry',onclick:set(()=>(s.entries ||= []).push({id:Play.id(), name:'', skill:'', dc:'moderate', group:false, text:''}))}));
    // leaving: with changes, the bar asks to save or discard them
    const back=()=>{ if(this.scDirty()){ D.ask=true; bar(); return; } this.scClose(); this.render(); };
    // saving a challenge that encounters use: Replace (they all change), Save as new (they keep the old one) or Cancel
    const choose=el('div',{class:'scask',hidden:true});
    const trySave=after=>{
      const used=D.chosen ? [] : this.scUsedBy(c,D.orig);
      if(!used.length){ this.scSave(c); after&&after(); this.changed(); return; }
      const fromEnc=D.back && used.some(e=>e.id===D.back);
      choose.replaceChildren(
        el('span',{text:`It is in ${used.length} encounter${used.length>1?'s':''} (${used.map(e=>e.name).join(', ')}).`}),
        el('button',{type:'button',class:'btn small primary',text:'Replace',title:'Save over it: every encounter that uses it changes',onclick:()=>{ D.chosen=true; choose.hidden=true; this.scSave(c); after&&after(); this.changed(); }}),
        el('button',{type:'button',class:'btn small',text:'Save as new',title:fromEnc?'A new skill challenge; this encounter uses it, the others keep the old one':'A new skill challenge; the encounters keep the old one',onclick:()=>{ choose.hidden=true; D.chosen=true; this.scSaveNew(c); after&&after(); this.changed(); }}),
        el('button',{type:'button',class:'btn small',text:'Cancel',title:'Nothing is saved; keep editing',onclick:()=>{ choose.hidden=true; }}));
      choose.hidden=false; D.ask=false; bar();
    };
    const saveBtn=el('button',{type:'button',class:'btn small primary',text:'Save',onclick:()=>trySave()});
    const state=el('span',{class:'small muted'});
    const ask=el('div',{class:'scask',hidden:true}, el('span',{text:'This has changes that are not saved.'}),
      el('button',{type:'button',class:'btn small primary',text:'Save',onclick:()=>trySave(()=>this.scClose())}),
      el('button',{type:'button',class:'btn small',text:'Discard',onclick:()=>{ this.scClose(); this.render(); }}),
      el('button',{type:'button',class:'btn small',text:'Keep editing',onclick:()=>{ D.ask=false; bar(); }}));
    const bar=()=>{ const dirty=this.scDirty(); saveBtn.disabled=!dirty;
      state.textContent=dirty ? 'Not saved' : D.orig ? 'Saved' : 'Not in the campaign yet: it is added when you save';
      ask.hidden=!(D.ask && dirty); };
    const del=D.orig ? el('button',{type:'button',class:'btn small',text:'Delete',onclick:()=>{ const x=this.scFind(c,D.orig); if(x) this.scDelete(c,x); }}) : null;
    const form=el('div',{class:'dmencmain scedit'},
      // the bar and its questions (save, discard…) stay at the top while scrolling
      el('div',{class:'edhead'}, el('div',{class:'dmencbar'}, el('button',{type:'button',class:'btn small',text:'← Back',onclick:back}),
        (()=>{ const i=el('input',{type:'text',class:'dmencname',value:ch.name,'aria-label':'Skill challenge name',oninput:()=>{ if(i.value.trim()){ ch.name=i.value.trim(); soft(); } }}); return i; })(),
        el('span',{class:'grow'}), state, saveBtn, el('button',{type:'button',class:'btn small',text:'Export…',onclick:()=>this.scExport([ch])}), del),
      ask, choose),
      el('div',{class:'dmmeter scmeta2'},
        el('label',{class:'small'}, el('input',{type:'checkbox',checked:!!ch.partyLevel,onchange:ev=>{ ch.partyLevel=ev.target.checked; this.changed(); }}), ' Level: the party\'s'),
        ch.partyLevel ? null : el('label',{class:'small'}, 'Level ', num(ch,'level','Level',1,40)),
        el('label',{class:'small',title:'No goal of successes, and failures don\'t end it: you end it when the heroes are done'}, el('input',{type:'checkbox',checked:!!ch.open,onchange:ev=>{ ch.open=ev.target.checked; if(ch.open && !ch.xp) ch.xp=this.scXPOf({...ch,open:false},this.scLevelOf(ch)); this.changed(); }}), ' Open-ended'),
        ch.open ? null : el('label',{class:'small'}, 'Complexity ', (()=>{ const s=el('select',{'aria-label':'Complexity',onchange:()=>{ ch.complexity=+s.value; this.changed(); }},
          ...[1,2,3,4,5].map(n=>el('option',{value:n,selected:n===(ch.complexity||1),text:`${n} (${cx[n]?.successes??'?'} successes)`}))); return s; })()),
        ch.open ? null : el('label',{class:'small',title:'Empty: as the complexity says'}, 'Successes ', num(ch,'successes','Successes needed',1,30,String(this.scNeedOf({complexity:ch.complexity})))),
        ch.open ? null : el('label',{class:'small'}, 'before ', num(ch,'failures','Failures',1,10), ' failures'),
        el('label',{class:'small',title:'Empty: by its level and complexity'}, 'XP ', num(ch,'xp','XP',1,999999,'by level')),
        ch.open ? null : el('label',{class:'small',title:'Every character makes the checks on his or her own and has successes and failures of his or her own (like Pushing Through)'}, el('input',{type:'checkbox',checked:!!ch.perChar,onchange:ev=>{ if(ev.target.checked){ ch.perChar=true; delete ch.branches; } else delete ch.perChar; this.changed(); }}), ' Each character on his or her own'),
        ch.open || ch.perChar ? null : el('label',{class:'small',title:'Each success goes toward one of two (or more) outcomes; the first to reach its successes wins'}, el('input',{type:'checkbox',checked:ch.branches?.length>=2,onchange:ev=>{ if(ev.target.checked) ch.branches=[{name:'First',need:null},{name:'Second',need:null}]; else delete ch.branches; this.changed(); }}), ' Branching'),
        cx[ch.complexity||1]?.dcs ? el('span',{class:'muted small',text:'Typical DCs: '+cx[ch.complexity||1].dcs+(this.scAdvOf(ch)?` · Advantages: ${this.scAdvOf(ch)}`:'')}) : null),
      ch.branches?.length>=2 && !ch.open ? el('div',{class:'scbranches'}, el('b',{class:'small',text:'Outcomes '}),
        ...ch.branches.map((b,i)=>el('span',{class:'scrow'}, txt(b,'name','Outcome name','Outcome name'), el('label',{class:'small'}, ' needs ', num(b,'need','Successes for it',1,30,String(this.scNeedOf({complexity:ch.complexity}))), ' successes'),
          ch.branches.length>2 ? el('button',{type:'button',class:'logdel',text:'×',title:'Remove',onclick:set(()=>{ ch.branches.splice(i,1); for(const k of [...ch.skills,...(ch.sections||[]).flatMap(s=>s.entries||[])]) if(k.branch!=null){ if(k.branch===i) k.branch=null; else if(k.branch>i) k.branch--; } })}) : null)),
        el('button',{type:'button',class:'btn small',text:'+ Outcome',onclick:set(()=>ch.branches.push({name:'',need:null}))})) : null,
      el('p',{class:'muted small',text:'In any text, lines that start with | make a table: | Door | Mechanism 1 | Mechanism 2 (the first such line is the heading row).'}),
      el('h4',{text:'Setup'}), area(ch,'setup','How it starts, what the heroes know, special rules to read first…',4),
      el('h4',{text:'Skills'}), skillDl, ...ch.skills.map(skillEd),
      el('div',{}, el('button',{type:'button',class:'btn small',text:'+ Skill',onclick:set(()=>ch.skills.push({id:Play.id(), kind:'primary', name:'', dc:'moderate', max:null, group:false, text:''}))})),
      el('h4',{text:'Sections of its own'}), el('p',{class:'muted small',text:'For anything else the challenge has: setbacks, consequences of failures, stages, advantages. Each can have entries with a check of their own.'}),
      ...(ch.sections||[]).map(secEd),
      el('div',{}, el('button',{type:'button',class:'btn small',text:'+ Section',onclick:set(()=>(ch.sections ||= []).push({id:Play.id(), title:'', text:'', onSuccess:'success', onFailure:'none', entries:[]}))})),
      el('h4',{text:'Creatures and traps'}), el('p',{class:'muted small',text:'Monsters and traps from the compendium (the books\' and your own) that are part of the challenge. They are added to the encounter with it.'}),
      ...(ch.threats||[]).map(x=>el('div',{class:'scrow'},
        el('button',{type:'button',class:'linkbtn',text:x.name,title:'Show its stat block',onclick:()=>this.statBlock({cat:x.cat, ref:x.ref, name:x.name})}),
        el('span',{class:'muted small',text:x.cat==='trap'?'trap':'monster'}),
        el('label',{class:'small'}, 'Count ', num(x,'count','Count',1,20)),
        el('label',{class:'small',title:'The round it joins the fight (1: from the start)'}, 'Arrives in round ', num(x,'wave','Arrives in round',1,99,'1')),
        el('label',{class:'small',title:'Its XP is part of the challenge\'s XP (like a trap whose stat block says XP —)'}, el('input',{type:'checkbox',checked:!!x.noXP,onchange:ev=>{ if(ev.target.checked) x.noXP=true; else delete x.noXP; soft(); }}), ' No XP of its own'),
        tools(ch.threats,x,x.name))),
      (()=>{ const q=el('input',{type:'search',placeholder:'Find a monster or trap by name','aria-label':'Find a monster or trap'}), out=el('div',{class:'scfind'});
        const fill=()=>{ const w=searchWords(q.value); if(!w.length){ out.replaceChildren(); return; }
          const hits=[];
          for(const cat of ['monster','trap']){ const c=lib[cat]; if(!c) continue; const iN=c.cols.indexOf('Name'), iL=c.cols.indexOf('Level'), iS=c.cols.indexOf('SourceBook');
            for(const r of c.rows){ if(hits.length>=30) break; if(!wordsIn(w, c.hay?.[r[0]]||searchNorm(r[iN]))) continue; hits.push({cat,r,iN,iL,iS}); } }
          out.replaceChildren(...hits.map(h=>el('div',{class:'dmbrow'},
            el('span',{class:'dmbname',text:h.r[h.iN]}), el('span',{class:'muted small',text:`${h.cat==='trap'?'Trap':'Monster'}, level ${h.r[h.iL]}${h.iS>=0?' · '+String(h.r[h.iS]).split(',')[0]:''}`}),
            el('button',{type:'button',class:'btn small',text:'+',title:'Add to the challenge',onclick:set(()=>(ch.threats ||= []).push({cat:h.cat, ref:h.r[0], name:h.r[h.iN], count:1, wave:1}))}))),
            ...(hits.length ? [] : [el('p',{class:'muted small',text:'None found.'})])); };
        let tm=null; q.oninput=()=>{ clearTimeout(tm); tm=setTimeout(fill,150); };
        return el('div',{}, q, out); })(),
      el('h4',{text:'Advantages'}), area(ch,'advantages','Optional: what can give the heroes an advantage, and what it does',2),
      el('h4',{text:'Victory'}), area(ch,'success','When the heroes reach the successes',3),
      el('h4',{text:'Defeat'}), area(ch,'failure','When they reach the failures',3),
      el('h4',{text:'Notes'}), area(ch,'notes','Only for you (not in the stat block)',3));
    bar();
    return el('div',{class:'dmencgrid wideside'}, form, el('div',{class:'dmcpanel scpreview'}, el('div',{class:'muted small',text:'As it will look'}), preview));
  },
});

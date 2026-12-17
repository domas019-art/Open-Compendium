"use strict";
/* =====================================================================
   Adventure: the campaign's plan, as scenes.
   A scene is one card that can hold any mix of: an encounter (monsters, traps, skill challenges: one encounter per
   scene), notes (a paragraph starting with "> " is read aloud, "|" lines make a table), loot (items from
   the library and coins), and scenes of its own inside it (a dungeon's rooms, a city's districts), as deep as wanted.
   Scenes on the same board can be linked ("this leads to that"). The board lays them out as a tree, like a flowchart:
   a scene nothing leads to sits in the top row; a linked scene sits one row below the lowest scene leading to it.
   Within a row the order is the DM's (drag a scene left or right). Each scene has a state: active, done or skipped.
   Kept in c.adventure: {scenes:[{id, parent, name, order, state, links:[ids], enc (encounter id), text,
     loot:{items:[{id, qty}], gp, pp, ad}}]}.
   ===================================================================== */
const ADV_W=210, ADV_H=112, ADV_HG=36, ADV_VG=84, ADV_PAD=36;
const ADV_STATES=[['','Active'],['done','Done'],['skipped','Skipped']];

Object.assign(Camp,{
  advScenes(c){ const a=(c.adventure ||= {}); if(a.cards) delete a.cards; return (a.scenes ||= []); },   // (the first draft's cards are dropped)
  advTidy(c){ for(const x of this.advScenes(c)) delete x.img; },                                     // (pictures were taken out again)
  advIn(c,parent){ return this.advScenes(c).filter(x=>(x.parent||null)===(parent||null)); },
  advScene(c,id){ return id ? this.advScenes(c).find(x=>x.id===id)||null : null; },
  advPath(c,id){ const out=[]; let x=this.advScene(c,id); while(x){ out.unshift(x); x=this.advScene(c,x.parent); } return out; },
  advAll(c,id){ const out=[]; const walk=p=>{ for(const x of this.advIn(c,p)){ out.push(x); walk(x.id); } }; walk(id); return out; },   // everything inside, at any depth
  advEnc(c,x){ return x?.enc ? (c.encounters||[]).find(e=>e.id===x.enc)||null : null; },
  // where an encounter is used ("Adventure › The crypt › Hallway"), for the Encounters list
  advWhere(c,ref){ return this.advScenes(c).filter(x=>x.enc===ref).map(x=>['Adventure',...this.advPath(c,x.id).map(p=>p.name)].join(' › ')); },
  // saved without drawing the page again (typing in the notes)
  advQuiet(c){ c.updated=Date.now(); clearTimeout(this.saving); this.saving=setTimeout(()=>this.persist(),300); },

  advAdd(c){
    const parent=this.advAt||null, here=this.advIn(c,parent);
    const x={id:Play.id(), parent, name:'New scene', order:Math.max(-1,...here.map(o=>o.order??0))+1, state:'', links:[]};
    this.advScenes(c).push(x); this.advSel=x.id; this.changed(); return x;
  },
  // a scene and everything inside it (their encounters stay in the Encounters list)
  advDelete(c,x){
    const gone=new Set([x.id, ...this.advAll(c,x.id).map(y=>y.id)]);
    // an Encounters folder named after a deleted scene keeps its name
    for(const f of c.encFolders||[]) if(gone.has(f.scene)){ f.name=this.advScene(c,f.scene)?.name||f.name; delete f.scene; }
    c.adventure.scenes=this.advScenes(c).filter(y=>!gone.has(y.id));
    for(const y of c.adventure.scenes) y.links=(y.links||[]).filter(l=>!gone.has(l));
    if(gone.has(this.advSel)) this.advSel=null;
    this.changed();
  },
  // into another scene, or out to a board above: its links stay behind (links join scenes on one board)
  advMove(c,x,parent){
    parent=parent||null;
    if((x.parent||null)===parent || x.id===parent || this.advPath(c,parent).some(p=>p.id===x.id)) return false;
    x.parent=parent; x.links=[]; for(const y of this.advScenes(c)) y.links=(y.links||[]).filter(l=>l!==x.id);
    x.order=Math.max(-1,...this.advIn(c,parent).filter(y=>y!==x).map(y=>y.order??0))+1;
    if(this.advSel===x.id) this.advSel=null;
    this.changed(); return true;
  },
  // can b be reached from a by following the links? (a link back would make a loop)
  advReaches(here,a,b){ const byId=new Map(here.map(x=>[x.id,x])), seen=new Set(), todo=[a];
    while(todo.length){ const id=todo.pop(); if(id===b) return true; if(seen.has(id)) continue; seen.add(id); for(const l of byId.get(id)?.links||[]) todo.push(l); }
    return false; },
  // link a → b (again: unlink). The newly placed scene goes under the scene leading to it, between its new neighbours.
  advLink(c,a,b){
    a.links ||= [];
    if(a.links.includes(b.id)){ a.links=a.links.filter(l=>l!==b.id); this.changed(); return; }
    const here=this.advIn(c,a.parent);
    if(this.advReaches(here,b.id,a.id)){ this.advNote=`"${b.name}" already leads to "${a.name}": a link back would make a loop. Use the Skipped state for a scene the players can pass by.`; this.render(); return; }
    a.links.push(b.id);
    const L=this.advLayout(here), row=L.rows[L.row.get(b.id)], ps=here.filter(p=>(p.links||[]).includes(b.id));
    const want=ps.reduce((s,p)=>s+L.pos.get(p.id).x,0)/ps.length;
    const others=row.filter(y=>y!==b); let i=others.findIndex(y=>L.pos.get(y.id).x>want); if(i<0) i=others.length;
    others.splice(i,0,b); others.forEach((y,k)=>y.order=k);
    this.changed();
  },

  /* ---------- the layout: rows by depth, order within a row, each row placed under the scenes leading to it ---------- */
  advLayout(here){
    const ids=new Set(here.map(x=>x.id)), into=new Map(here.map(x=>[x.id,[]]));
    for(const a of here) for(const l of a.links||[]) if(ids.has(l)) into.get(l).push(a.id);
    // depth: the longest chain of links leading to the scene (a loop, if one ever got in, is cut)
    const depth=new Map(), busy=new Set();
    const dep=id=>{ if(depth.has(id)) return depth.get(id); if(busy.has(id)) return 0; busy.add(id);
      const d=into.get(id).length ? Math.max(...into.get(id).map(p=>dep(p)+1)) : 0; busy.delete(id); depth.set(id,d); return d; };
    for(const x of here) dep(x.id);
    const rows=[]; for(const x of here) (rows[depth.get(x.id)] ||= []).push(x);
    for(let r=0;r<rows.length;r++){ rows[r] ||= []; rows[r].sort((a,b)=>(a.order??0)-(b.order??0)); }
    const pos=new Map(), row=new Map();
    rows.forEach((list,r)=>{
      const want=list.map((x,i)=>{ const ps=into.get(x.id).filter(p=>pos.has(p)); return ps.length ? ps.reduce((s,p)=>s+pos.get(p).x,0)/ps.length : null; });
      let xs;
      if(r===0 || want.every(w=>w==null)) xs=list.map((x,i)=>i*(ADV_W+ADV_HG));
      else {
        // where each would like to be (under its scenes; one without them next to its neighbour), pushed apart, then shifted back
        const w=want.map((v,i)=>v ?? null); for(let i=0;i<w.length;i++) if(w[i]==null) w[i]=i ? w[i-1]+ADV_W+ADV_HG : (w.find(v=>v!=null)??0)-(ADV_W+ADV_HG)*(w.findIndex(v=>v!=null));
        xs=[]; for(let i=0;i<w.length;i++) xs.push(i ? Math.max(w[i], xs[i-1]+ADV_W+ADV_HG) : w[i]);
        const shift=w.reduce((s,v,i)=>s+(v-xs[i]),0)/w.length; xs=xs.map(v=>v+shift);
        for(let i=1;i<xs.length;i++) xs[i]=Math.max(xs[i], xs[i-1]+ADV_W+ADV_HG);
      }
      list.forEach((x,i)=>{ pos.set(x.id,{x:xs[i], y:r*(ADV_H+ADV_VG)}); row.set(x.id,r); });
    });
    // the whole tree starts at 0 (the board centres it)
    const all=[...pos.values()], min=Math.min(0,...all.map(p=>p.x)); for(const p of all) p.x-=min;
    const width=Math.max(ADV_W,...all.map(p=>p.x+ADV_W));
    return {rows, row, pos, into, width, height:rows.length*(ADV_H+ADV_VG)-ADV_VG};
  },
  // the arrows' paths: to the next row a smooth S; further down along the gaps between rows and between scenes,
  // so an arrow never runs under a scene
  advPaths(here,L){
    const out=[], R=10;
    const round=pts=>{ let d=`M${pts[0][0]},${pts[0][1]}`;
      for(let i=1;i<pts.length-1;i++){ const [px,py]=pts[i-1], [x,y]=pts[i], [nx,ny]=pts[i+1];
        const a=Math.min(R,Math.hypot(x-px,y-py)/2), b=Math.min(R,Math.hypot(nx-x,ny-y)/2);
        const ux=(x-px)/(Math.hypot(x-px,y-py)||1), uy=(y-py)/(Math.hypot(x-px,y-py)||1), vx=(nx-x)/(Math.hypot(nx-x,ny-y)||1), vy=(ny-y)/(Math.hypot(nx-x,ny-y)||1);
        d+=` L${x-ux*a},${y-uy*a} Q${x},${y} ${x+vx*b},${y+vy*b}`; }
      const e=pts[pts.length-1]; return d+` L${e[0]},${e[1]}`; };
    // first each link's way: straight to the next row, or down the free gap nearest the line between the two scenes
    const links=[];
    for(const a of here) for(const l of a.links||[]) if(L.pos.has(l)){
      const A=L.pos.get(a.id), B=L.pos.get(l), ra=L.row.get(a.id), rb=L.row.get(l), ax=A.x+ADV_W/2, bx=B.x+ADV_W/2;
      let xc=null;
      if(rb>ra+1){
        const blocked=[]; for(let r=ra+1;r<rb;r++) for(const x of L.rows[r]){ const p=L.pos.get(x.id); blocked.push([p.x-12,p.x+ADV_W+12]); }
        const free=v=>blocked.every(([s,e])=>v<=s||v>=e), aim=(ax+bx)/2;
        const cands=[aim, ...blocked.flatMap(([s,e])=>[s,e])].filter(free);
        xc=cands.reduce((best,v)=>Math.abs(v-aim)<Math.abs(best-aim)?v:best, cands[0]);
      }
      links.push({a:a.id, b:l, A, B, xc, outX:xc??bx, inX:xc??ax});
    }
    // the ends spread along a scene's edge, in the order their arrows leave or arrive, so they do not cross there
    const spread=(list,x)=>(list.indexOf(x)-(list.length-1)/2)*14;
    const outs=new Map(), ins=new Map();
    for(const k of links){ (outs.get(k.a)||outs.set(k.a,[]).get(k.a)).push(k); (ins.get(k.b)||ins.set(k.b,[]).get(k.b)).push(k); }
    for(const l of outs.values()) l.sort((p,q)=>p.outX-q.outX);
    for(const l of ins.values()) l.sort((p,q)=>p.inX-q.inX);
    for(const k of links){
      const so=spread(outs.get(k.a),k), si=spread(ins.get(k.b),k);
      const x1=k.A.x+ADV_W/2+so, y1=k.A.y+ADV_H, x2=k.B.x+ADV_W/2+si, y2=k.B.y-2;
      let d;
      if(k.xc==null){ const h=(y2-y1)/2; d=`M${x1},${y1} C${x1},${y1+h} ${x2},${y2-h} ${x2},${y2}`; }
      else { const g1=y1+ADV_VG/2+so/3, g2=y2-ADV_VG/2+si/3; d=round([[x1,y1],[x1,g1],[k.xc,g1],[k.xc,g2],[x2,g2],[x2,y2]]); }
      out.push({a:k.a, b:k.b, d});
    }
    return out;
  },

  /* ---------- the page: the path, the board, the scene's panel ---------- */
  adventurePage(c){
    this.advTidy(c);
    if(this.advAt && !this.advScene(c,this.advAt)) this.advAt=null;
    const at=this.advAt||null, here=this.advIn(c,at), path=this.advPath(c,at);
    if(this.advSel && !here.some(x=>x.id===this.advSel)) this.advSel=null;
    const crumb=(label,id)=>el('button',{type:'button',class:'advcrumb'+((id||null)===at?' on':''),'data-board':id||'',text:label,
      title:'Open this board; drop a scene here to move it here', onclick:()=>{ this.advAt=id||null; this.advSel=null; this.render(); }});
    // the path, once inside a scene
    const crumbs=at ? el('div',{class:'advpath'}, crumb('Adventure',null), ...path.flatMap(p=>[el('span',{class:'muted',text:'›'}), crumb(p.name,p.id)])) : null;
    const note=this.advNote; this.advNote=null;
    const sel=this.advScene(c,this.advSel);
    return el('div',{class:'advpage'},
      crumbs,
      el('div',{class:'brow advtools'},
        el('button',{type:'button',class:'btn small',text:'+ Scene',title:'A new scene in the top row of this board (or right-click the board)',onclick:()=>this.advAdd(c)}),
        el('span',{class:'grow'}), here.length ? el('span',{class:'muted small',text:this.advCounts(c,here,at)}) : null),
      note ? el('div',{class:'notice advnote',text:note}) : null,
      el('div',{class:'advmain'}, this.advBoard(c,here), sel ? this.advPanel(c,sel) : this.advInfo(c,here,at)));
  },
  // the XP of every encounter on this board and inside it
  advXP(c,at){ const inside=at ? this.advAll(c,at) : this.advScenes(c);
    return [...(at?[this.advScene(c,at)]:[]), ...inside].reduce((s,x)=>{ const e=this.advEnc(c,x); return s+(e?this.encStats(e).total:0); },0); },
  advCounts(c,here,at){ const done=here.filter(x=>x.state==='done').length, skipped=here.filter(x=>x.state==='skipped').length, xp=this.advXP(c,at);
    return `${here.length} scene${here.length>1?'s':''} · ${done} done${skipped?` · ${skipped} skipped`:''}${xp?` · ${xp.toLocaleString()} XP`:''}`; },
  // the panel with no scene chosen: this board, and how to use it
  advInfo(c,here,at){
    const b=this.advScene(c,at), xp=this.advXP(c,at);
    return el('aside',{class:'advpanel'},
      el('div',{class:'advphead'}, el('b',{class:'advptitle',text:b?b.name:'Adventure'})),
      el('div',{class:'small',text:here.length ? this.advCounts(c,here,at) : 'No scenes yet'}),
      xp ? el('div',{class:'small muted',text:`XP here and inside: ${xp.toLocaleString()}`}) : null,
      el('div',{class:'advsec small muted'},
        el('p',{text:here.length ? 'Click a scene to see and fill it in; double-click to go inside it.' :
          at ? 'Add the scenes that happen in here.' : 'Plan the adventure as scenes: a fight, a trap, a meeting, a dungeon, a city. Link them in the order they can happen; go inside one to plan what happens there.'}),
        el('p',{text:'Link: drag ⇣ from a scene to another, or drop a scene on the lower edge of the scene leading to it. Drop it on the middle of a scene to put it inside. Drag sideways to reorder a row. Click an arrow to remove it.'})));
  },
  advBoard(c,here){
    const L=this.advLayout(here);
    const inner=el('div',{class:'advinner',style:`width:${L.width}px;height:${Math.max(ADV_H,L.height)}px`});
    const board=el('div',{class:'advboard',style:`width:${L.width+2*ADV_PAD}px;min-height:max(100%,${Math.max(ADV_H,L.height)+2*ADV_PAD}px)`,
      onclick:ev=>{ if(ev.target===board||ev.target===inner){ if(this.advSel){ this.advSel=null; this.render(); } } },
      oncontextmenu:ev=>{ if(ev.target===board||ev.target===inner) this.advBoardMenu(ev,c); }}, inner);
    const wrap=el('div',{class:'advwrap',onscroll:()=>{ this._advScroll=[wrap.scrollLeft,wrap.scrollTop,this.advAt]; }}, board);
    const NS='http://www.w3.org/2000/svg', svg=document.createElementNS(NS,'svg');
    svg.setAttribute('class','advlinks'); svg.setAttribute('width',L.width); svg.setAttribute('height',Math.max(ADV_H,L.height));
    svg.innerHTML='<defs><marker id="advarrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>';
    const byId=new Map(here.map(x=>[x.id,x]));
    for(const p of this.advPaths(here,L)){
      const ln=document.createElementNS(NS,'path'); ln.setAttribute('d',p.d); ln.setAttribute('marker-end','url(#advarrow)');
      if(this.advSel && (p.a===this.advSel||p.b===this.advSel)) ln.setAttribute('class','on');
      const hit=document.createElementNS(NS,'path'); hit.setAttribute('d',p.d); hit.setAttribute('class','advhit');
      const t=document.createElementNS(NS,'title'); t.textContent=`${byId.get(p.a).name} → ${byId.get(p.b).name} (click to remove this link)`; hit.append(t);
      hit.onclick=ev=>{ ev.stopPropagation(); const a=byId.get(p.a); a.links=a.links.filter(l=>l!==p.b); this.changed(); };
      svg.append(ln,hit);
    }
    inner.append(svg);
    for(const x of here) inner.append(this.advCardEl(c,x,L,inner));
    // the board fills the page below it, and keeps its scroll when drawn again
    requestAnimationFrame(()=>{ if(!wrap.isConnected) return; this.advFit();
      if(!this._advFit){ this._advFit=true; addEventListener('resize',()=>this.advFit()); }
      const sc=this._advScroll; if(sc && sc[2]===this.advAt){ wrap.scrollLeft=sc[0]; wrap.scrollTop=sc[1]; } });
    return wrap;
  },
  // the board and the panel reach the bottom of the window, without the page itself scrolling
  advFit(){
    const w=document.querySelector('.advwrap'); if(!w) return;
    const set=h=>{ w.style.height=Math.max(240,h)+'px'; const pn=document.querySelector('.advpanel'); if(pn) pn.style.height=w.style.height; };
    set(innerHeight-w.getBoundingClientRect().top-16);
    let sc=w.parentElement; while(sc && sc!==document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc=sc.parentElement;
    sc=sc && sc!==document.body ? sc : document.scrollingElement;
    const over=sc.scrollHeight-sc.clientHeight; if(over>0) set(parseFloat(w.style.height)-over);
  },
  // while dragging near an edge of the board, it scrolls that way (faster nearer the edge); tick() redraws what is dragged
  advAutoScroll(wrap,tick){
    let pt=null, raf=0, on=true;
    const maxL=wrap.scrollWidth-wrap.clientWidth, maxT=wrap.scrollHeight-wrap.clientHeight;   // the board as it was when the drag began
    const step=()=>{ if(!on) return; raf=requestAnimationFrame(step); if(!pt) return;
      const r=wrap.getBoundingClientRect(), Z=60, sp=v=>Math.round(Math.min(Z,Math.max(0,Z-v))/Z*18);
      const dx=sp(r.right-pt.x)-sp(pt.x-r.left), dy=sp(r.bottom-pt.y)-sp(pt.y-r.top);
      const l=Math.max(0,Math.min(maxL,wrap.scrollLeft+dx)), t=Math.max(0,Math.min(maxT,wrap.scrollTop+dy));
      if(l!==wrap.scrollLeft || t!==wrap.scrollTop){ wrap.scrollLeft=l; wrap.scrollTop=t; tick(pt); } };
    raf=requestAnimationFrame(step);
    return {move:p=>{ pt=p; }, stop:()=>{ on=false; cancelAnimationFrame(raf); }};
  },
  advBoardMenu(ev,c){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    const m=el('div',{class:'dmmenu',role:'menu'}, el('button',{type:'button',text:'New scene',onclick:()=>{ m.remove(); this.advAdd(c); }}));
    m.style.left=Math.min(ev.clientX,innerWidth-260)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-120)+'px'; document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },
  // what a scene holds, in a few short lines
  advSummary(c,x){
    const e=this.advEnc(c,x), n=this.advIn(c,x.id).length, lines=[];
    if(e){ const st=this.encStats(e), sc=e.threats.filter(t=>t.cat==='challenge').length, tr=e.threats.filter(t=>t.cat==='trap').length;
      lines.push(['enc', st.xp ? `Level ${st.level} · ${st.total.toLocaleString()} XP${st.diff?' · '+st.diff:''}` : 'Encounter: nothing in it yet']);
      if(sc||tr) lines.push(['enc', [tr?`${tr} trap${tr>1?'s':''}`:'', sc?`${sc} skill challenge${sc>1?'s':''}`:''].filter(Boolean).join(' · ')]); }
    const lt=x.loot, li=(lt?.items||[]).reduce((s,i)=>s+(i.qty||1),0), coins=lt ? [lt.ad&&lt.ad+' ad',lt.pp&&lt.pp+' pp',lt.gp&&lt.gp+' gp'].filter(Boolean) : [];
    if(li||coins.length) lines.push(['loot', [li?`${li} item${li>1?'s':''}`:'', ...coins].filter(Boolean).join(' · ')]);
    if(n) lines.push(['in', `Inside: ${n} scene${n>1?'s':''}`]);
    const t=String(x.text||'').replace(/^> /gm,'').split('\n').find(l=>l.trim()); if(t) lines.push(['note',t]);
    return lines;
  },
  advCardEl(c,x,L,inner){
    const p=L.pos.get(x.id);
    const handle=el('span',{class:'advhandle',title:'Drag to another scene to link them (this one leads to that one)',text:'⇣'});
    const lines=this.advSummary(c,x);
    const card=el('div',{class:'advcard s-'+(x.state||'active')+(this.advSel===x.id?' sel':''),style:`left:${p.x}px;top:${p.y}px`,'data-id':x.id,tabindex:0,
      title:'Click to see it; double-click to go inside; right-click for more',
      onkeydown:ev=>{ if(ev.key==='Enter'){ this.advAt=x.id; this.advSel=null; this.render(); } },
      oncontextmenu:ev=>this.advMenu(ev,c,x)},
      el('div',{class:'advtop'}, el('b',{class:'advname',text:x.name}), x.state ? el('span',{class:'advstate',text:x.state==='done'?'Done':'Skipped'}) : null),
      ...lines.slice(0,4).map(([k,t])=>el('div',{class:'small advline l-'+k,text:t})),
      lines.length ? null : el('div',{class:'small muted advline',text:'Empty: click to fill it in'}),
      handle);
    // a click selects; a drag sideways reorders the row; let go on the path above to move it to that board
    card.onpointerdown=ev=>{
      if(ev.button!==0 || ev.target===handle) return;
      const sx=ev.clientX, sy=ev.clientY, wrap=card.closest('.advwrap'), sl=wrap.scrollLeft, st=wrap.scrollTop; let moved=false, over=null, overHow=null;
      card.setPointerCapture(ev.pointerId);
      const auto=this.advAutoScroll(wrap,pt=>card.onpointermove?.({clientX:pt.x, clientY:pt.y}));
      card.onpointermove=e=>{ const dx=e.clientX-sx+wrap.scrollLeft-sl, dy=e.clientY-sy+wrap.scrollTop-st; if(!moved && Math.hypot(dx,dy)<5) return; moved=true; card.classList.add('dragging');
        auto.move({x:e.clientX, y:e.clientY});
        card.style.transform=`translate(${dx}px,${dy}px)`;
        card.style.pointerEvents='none'; const u=document.elementFromPoint(e.clientX,e.clientY); card.style.pointerEvents='';
        // on the path: move there; on another scene's lower edge: link under it; on its middle: put inside it
        let t=u?.closest('.advcrumb'), how='move';
        if(!t){ t=u?.closest('.advcard'); if(t){ const r=t.getBoundingClientRect(); how=e.clientY>r.bottom-r.height*0.3 ? 'link' : 'into'; } }
        if(t!==over || how!==overHow){ over?.classList.remove('advover','advover-link','advover-into'); over=t; overHow=how;
          over?.classList.add(how==='link'?'advover-link':how==='into'?'advover-into':'advover'); } };
      card.onpointerup=e=>{ auto.stop(); card.onpointermove=card.onpointerup=null; card.classList.remove('dragging'); over?.classList.remove('advover','advover-link','advover-into');
        if(!moved){ const now=Date.now(), last=this._advClick; this._advClick={id:x.id, t:now};
          if(last && last.id===x.id && now-last.t<450){ this._advClick=null; this.advAt=x.id; this.advSel=null; this.render(); return; }
          if(this.advSel!==x.id){ this.advSel=x.id; this.render(); } return; }
        if(over && overHow==='move'){ if(!this.advMove(c,x,over.dataset.board||null)) this.render(); return; }
        if(over){ const t=this.advScene(c,over.dataset.id);
          if(t && overHow==='into'){ if(!this.advMove(c,x,t.id)) this.render(); return; }
          if(t && overHow==='link'){ if((t.links||[]).includes(x.id)) this.render(); else this.advLink(c,t,x); return; } }
        // the new place in its row: by where it was let go
        const row=L.rows[L.row.get(x.id)], cx=p.x+ADV_W/2+(e.clientX-sx)+(wrap.scrollLeft-sl);
        const others=row.filter(y=>y!==x); let i=others.findIndex(y=>L.pos.get(y.id).x+ADV_W/2>cx); if(i<0) i=others.length;
        others.splice(i,0,x); others.forEach((y,k)=>y.order=k); this.changed(); };
    };
    // linking: drag from ⇣ to another scene (again on a linked one removes the link)
    handle.onpointerdown=ev=>{
      ev.stopPropagation(); handle.setPointerCapture(ev.pointerId);
      const svg=inner.querySelector('svg'), NS='http://www.w3.org/2000/svg', wrap=card.closest('.advwrap');
      const auto=this.advAutoScroll(wrap,pt=>handle.onpointermove?.({clientX:pt.x, clientY:pt.y}));
      const ln=document.createElementNS(NS,'line'); ln.setAttribute('class','advdraft');
      for(const [k,v] of Object.entries({x1:p.x+ADV_W/2,y1:p.y+ADV_H,x2:p.x+ADV_W/2,y2:p.y+ADV_H})) ln.setAttribute(k,v); svg.append(ln);
      let over=null;
      handle.onpointermove=e=>{ const r=inner.getBoundingClientRect(); auto.move({x:e.clientX, y:e.clientY}); ln.setAttribute('x2',e.clientX-r.left); ln.setAttribute('y2',e.clientY-r.top);
        const t=document.elementFromPoint(e.clientX,e.clientY)?.closest('.advcard'); const ok=t && t!==card ? t : null;
        if(ok!==over){ over?.classList.remove('advover'); over=ok; over?.classList.add('advover'); } };
      handle.onpointerup=()=>{ auto.stop(); handle.onpointermove=handle.onpointerup=null; ln.remove(); over?.classList.remove('advover');
        if(!over) return; const b=this.advScene(c,over.dataset.id); if(b) this.advLink(c,x,b); };
    };
    return card;
  },
  advMenu(ev,c,x){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    let m=null; const item=(label,fn,off)=>el('button',{type:'button',disabled:!!off,title:off||'',text:label,onclick:()=>{ m.remove(); fn&&fn(); }});
    const parent=this.advScene(c,x.parent), sibs=this.advIn(c,x.parent).filter(y=>y!==x);
    m=el('div',{class:'dmmenu',role:'menu'},
      item('Go inside',()=>{ this.advAt=x.id; this.advSel=null; this.render(); }),
      ...ADV_STATES.filter(([k])=>k!==(x.state||'')).map(([k,l])=>item('Mark: '+l,()=>{ x.state=k; this.changed(); })),
      (x.links||[]).length ? item('Remove the links from it',()=>{ x.links=[]; this.changed(); }) : null,
      sibs.length ? item('Move into another scene…',()=>this.advMoveInto(c,x,sibs)) : null,
      x.parent ? item('Move out to '+(parent?.parent ? this.advScene(c,parent.parent)?.name : 'Adventure'),()=>this.advMove(c,x,parent?.parent||null)) : null,
      el('hr'),
      item('Delete…',()=>this.advAskDelete(c,x)));
    m.style.left=Math.min(ev.clientX,innerWidth-260)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-260)+'px'; document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },
  advMoveInto(c,x,sibs){
    let d=null;
    d=this.window('Move "'+x.name+'" into…', el('div',{class:'advpick'}, el('div',{class:'dmblist'},
      ...sibs.map(y=>el('div',{class:'dmbrow',onclick:()=>{ d.close(); this.advMove(c,x,y.id); }}, el('span',{class:'dmbname',text:y.name}),
        el('span',{class:'muted small',text:(n=>n?`${n} scene${n>1?'s':''} inside`:'Nothing inside yet')(this.advIn(c,y.id).length)}))))));
  },
  advAskDelete(c,x){
    const n=this.advAll(c,x.id).length;
    const d=this.window('Delete '+x.name, el('div',{},
      el('p',{text:(n?`It has ${n} scene${n>1?'s':''} inside, which go too. `:'')+'Encounters stay in the Encounters list.'}),
      el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}),
        el('button',{type:'button',class:'btn danger',text:'Delete',onclick:()=>{ d.close(); this.advDelete(c,x); }}))));
  },

  /* ---------- the scene's panel: everything it holds, edited in place ---------- */
  advPanel(c,x){
    const sec=(title,...kids)=>el('div',{class:'advsec'}, el('div',{class:'advsech',text:title}), ...kids);
    const name=el('input',{type:'text',class:'advpname',value:x.name,onchange:()=>{ x.name=name.value.trim()||'Scene'; this.changed(); }});
    const states=el('div',{class:'advstates'}, ...ADV_STATES.map(([k,l])=>el('button',{type:'button',class:'btn small'+((x.state||'')===k?' on':''),text:l,onclick:()=>{ x.state=k; this.changed(); }})));
    return el('aside',{class:'advpanel'},
      el('div',{class:'advphead'}, name, el('button',{type:'button',class:'logdel',text:'×',title:'Close',onclick:()=>{ this.advSel=null; this.render(); }})),
      states,
      sec('Encounter', this.advEncPart(c,x)),
      sec('Notes', this.advNotesPart(c,x)),
      sec('Loot', this.advLootPart(c,x)),
      sec('Inside', (n=>el('div',{class:'brow'}, el('span',{class:'small muted grow',text:n?`${n} scene${n>1?'s':''}`:'Nothing yet'}),
        el('button',{type:'button',class:'btn small',text:'Go inside →',onclick:()=>{ this.advAt=x.id; this.advSel=null; this.render(); }})))(this.advIn(c,x.id).length)),
      el('div',{class:'brow advpfoot'}, el('span',{class:'grow'}), el('button',{type:'button',class:'btn small danger',text:'Delete scene…',onclick:()=>this.advAskDelete(c,x)})));
  },
  advEncPart(c,x){
    const e=this.advEnc(c,x);
    const open=en=>{ this.section='encounters'; this.enc=en.id; this.encBack='adventure'; this.render(); };
    if(e){ const st=this.encStats(e), who=e.threats.map(t=>(t.count>1?t.count+'× ':'')+(t.cat==='challenge'?(this.scFind(c,t.ref)?.name||t.name):t.name)).join(', ');
      return el('div',{},
        el('div',{}, el('b',{text:e.name}), ' ', st.diff ? el('span',{class:'dmdiff d'+st.diff.replace(/\s/g,''),text:st.diff}) : null),
        el('div',{class:'small muted',text:st.xp ? `Level ${st.level} · ${st.total.toLocaleString()} XP` : 'Nothing in it yet'}),
        who ? el('div',{class:'small advwho',text:who}) : null,
        el('div',{class:'brow'}, el('button',{type:'button',class:'btn small primary',text:'Open',title:'Monsters, traps, skill challenges; run it from there',onclick:()=>open(e)}),
          el('button',{type:'button',class:'btn small',text:'Take out of the scene',title:'It stays in the Encounters list',onclick:()=>{ delete x.enc; this.changed(); }}))); }
    return el('div',{class:'brow advencnew'},
      el('button',{type:'button',class:'btn small',text:'New encounter',title:'A new encounter named after the scene: monsters, traps, skill challenges',onclick:()=>{
        const en={id:Play.id(), kind:'combat', name:x.name, notes:'', extraXP:0, threats:[], created:Date.now(), fresh:x.name};
        en.folder=this.encFolderFor(c,x.id)?.id;                 // into the folder of the scene on the main board it is in
        (c.encounters ||= []).push(en); x.enc=en.id; open(en); }}),
      (c.encounters||[]).length ? el('button',{type:'button',class:'btn small',text:'Add Encounter',title:'Pick one of the campaign\'s encounters on the Encounters page',
        onclick:()=>{ this.encPick=x.id; this.enc=null; this.section='encounters'; this.render(); }}) : null);
  },
  advNotesPart(c,x){
    const box=el('div',{});
    const show=()=>box.replaceChildren(
      x.text ? el('div',{class:'advread'}, this.scText(x.text,'')) : el('div',{class:'small muted',text:'No notes'}),
      el('div',{class:'brow'}, el('button',{type:'button',class:'btn small',text:x.text?'Edit':'Write notes',onclick:edit})));
    const edit=()=>{ const ta=el('textarea',{rows:10,placeholder:'What happens here. A paragraph starting with "> " is read aloud to the players; lines starting with "|" make a table.'}); ta.value=x.text||'';
      ta.oninput=()=>{ x.text=ta.value; this.advQuiet(c); };
      box.replaceChildren(ta, el('div',{class:'brow'}, el('button',{type:'button',class:'btn small primary',text:'Done',onclick:()=>{ x.text=ta.value.replace(/\s+$/,''); this.changed(); }})));
      setTimeout(()=>ta.focus(),0); };
    show(); return box;
  },
  // loot: items from the character builder's library (to hand to the heroes later) and coins
  advLootPart(c,x){
    const lt=(x.loot ||= {items:[]}); lt.items ||= [];
    const db=RULES.db?.els||{};
    const coin=(k,label)=>{ const i=el('input',{type:'number',min:0,class:'advcoin',value:lt[k]||'',placeholder:'0',onchange:()=>{ const v=Math.max(0,Math.floor(+i.value||0)); if(v) lt[k]=v; else delete lt[k]; this.changed(); }});
      return el('label',{class:'small advcoinl'}, i, ' '+label); };
    const rows=lt.items.map((it,ix)=>{ const e=db[it.id];
      const q=el('input',{type:'number',min:1,class:'advqty',value:it.qty||1,onchange:()=>{ it.qty=Math.max(1,Math.floor(+q.value||1)); this.changed(); }});
      return el('div',{class:'advloot'}, q, el('span',{class:'grow',text:e?e.name:'(not in the library)'}),
        e && sp(e,'Level') ? el('span',{class:'small muted',text:'lv '+sp(e,'Level')}) : null,
        el('button',{type:'button',class:'logdel',text:'×',title:'Remove',onclick:()=>{ lt.items.splice(ix,1); this.changed(); }})); });
    const res=el('div',{class:'advfound'});
    const find=el('input',{type:'search',placeholder:Object.keys(db).length?'Add an item: type its name…':'The character builder library is still loading…',disabled:!Object.keys(db).length,
      oninput:()=>{ const q=find.value.trim().toLowerCase(); res.replaceChildren(); if(q.length<2) return;
        const hits=Object.values(db).filter(e=>/^(Magic Item|Weapon|Armor|Gear|Superior Implement|Alchemical Item|Ritual Scroll)$/.test(e.type) && e.name.toLowerCase().includes(q))
          .sort((a,b)=>a.name.toLowerCase().indexOf(q)-b.name.toLowerCase().indexOf(q) || a.name.localeCompare(b.name)).slice(0,25);
        res.append(...hits.map(e=>el('div',{class:'advfoundrow',onclick:()=>{ const had=lt.items.find(i=>i.id===e.id); if(had) had.qty=(had.qty||1)+1; else lt.items.push({id:e.id, qty:1}); this.changed(); }},
          el('span',{class:'grow',text:e.name}), el('span',{class:'small muted',text:[sp(e,'Level')&&'lv '+sp(e,'Level'), sp(e,'Magic Item Type')||e.type].filter(Boolean).join(' · ')}))),
          hits.length ? '' : el('div',{class:'small muted',text:'Nothing by that name'})); }});
    return el('div',{}, ...rows, el('div',{class:'brow advcoins'}, coin('gp','gp'), coin('pp','pp'), coin('ad','ad')), find, res,
      el('div',{class:'small muted',text:'Random treasure (parcels, treasure by party level) will come later.'}));
  },
});

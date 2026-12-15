"use strict";
/* =====================================================================
   Adventure: the campaign's organiser. A tree of cards, sorted on boards like a table top:
     a folder holds a board of its own (cards inside, folders inside folders, as deep as wanted);
     a note holds text (a paragraph starting with "> " is read aloud, "|" lines make a table);
     a picture is an image kept in the campaign file;
     an encounter or a skill challenge card points to the campaign's own (one can be on several boards; it is
     changed in one place).
   Cards on the same board can be linked: an arrow from one card to another ("this leads to that").
   Each card can be ticked done. Kept in c.adventure: {cards:[{id, parent, kind, name, x, y, done, links:[ids],
     text (note), img (picture), ref (encounter / challenge id)}]}.
   ===================================================================== */
const ADV_KINDS={folder:'Folder', note:'Note', picture:'Picture', encounter:'Encounter', challenge:'Skill challenge'};
const ADV_W=210, ADV_H=118, ADV_GAP=24;

Object.assign(Camp,{
  advCards(c){ return ((c.adventure ||= {cards:[]}).cards ||= []); },
  advIn(c,parent){ return this.advCards(c).filter(x=>(x.parent||null)===(parent||null)); },
  advCard(c,id){ return this.advCards(c).find(x=>x.id===id) || null; },
  advPath(c,id){ const out=[]; let x=id && this.advCard(c,id); while(x){ out.unshift(x); x=x.parent && this.advCard(c,x.parent); } return out; },
  // a free place on the board: the first gap in rows of four
  advSpot(c,parent){
    const here=this.advIn(c,parent);
    for(let i=0;;i++){ const x=ADV_GAP+(i%4)*(ADV_W+ADV_GAP), y=ADV_GAP+Math.floor(i/4)*(ADV_H+ADV_GAP);
      if(!here.some(o=>Math.abs(o.x-x)<ADV_W && Math.abs(o.y-y)<ADV_H)) return {x,y}; }
  },
  advAdd(c,kind,extra={}){
    const parent=this.advAt||null, at=this.advSpot(c,parent);
    const x={id:Play.id(), parent, kind, name:extra.name||ADV_KINDS[kind], ...at, done:false, links:[], ...extra};
    this.advCards(c).push(x); this.changed(); return x;
  },
  // a card and everything inside it; links to them go too (the encounters and challenges themselves stay)
  advDelete(c,card){
    const gone=new Set([card.id]); let more=true;
    while(more){ more=false; for(const x of this.advCards(c)) if(x.parent && gone.has(x.parent) && !gone.has(x.id)){ gone.add(x.id); more=true; } }
    c.adventure.cards=this.advCards(c).filter(x=>!gone.has(x.id));
    for(const x of c.adventure.cards) x.links=(x.links||[]).filter(l=>!gone.has(l));
    this.changed();
  },
  // moved to another board: links to the cards it leaves behind go (links stay on one board)
  advMove(c,card,parent){
    if(card.parent===parent || card.id===parent || this.advPath(c,parent).some(p=>p.id===card.id)) return false;
    card.parent=parent||null; Object.assign(card, this.advSpot(c,card.parent));
    card.links=[]; for(const x of this.advCards(c)) x.links=(x.links||[]).filter(l=>l!==card.id);
    this.changed(); return true;
  },
  // what an encounter or challenge card points to (null: deleted since)
  advTarget(c,card){ return card.kind==='encounter' ? (c.encounters||[]).find(e=>e.id===card.ref)||null : card.kind==='challenge' ? this.scFind(c,card.ref)||null : null; },
  // where an encounter is used on the boards ("Chapter 1 › The crypt"), for the Encounters list
  advWhere(c,ref){ return this.advCards(c).filter(x=>x.ref===ref).map(x=>['Adventure',...this.advPath(c,x.parent).map(p=>p.name)].join(' › ')); },

  open(c,card){
    if(card.kind==='folder'){ this.advAt=card.id; this.render(); return; }
    if(card.kind==='encounter'){ if(this.advTarget(c,card)){ this.section='encounters'; this.enc=card.ref; this.render(); } return; }
    if(card.kind==='challenge'){ const ch=this.advTarget(c,card); if(ch) this.scWindow(c,ch,null); return; }
    this.advEdit(c,card);
  },
  // a note or a picture: its window (name, text or image, done)
  advEdit(c,card){
    const name=el('input',{type:'text',class:'dmencname',value:card.name});
    const body=el('div',{class:'advedit'});
    let d=null;
    if(card.kind==='note'){
      const ta=el('textarea',{rows:14,placeholder:'Text. A paragraph starting with "> " is read aloud to the players; lines starting with "|" make a table.'}); ta.value=card.text||'';
      const prev=el('div',{class:'advprev'}); const draw=()=>prev.replaceChildren(this.scText(ta.value,''));
      ta.oninput=draw; draw(); body.append(ta, el('div',{class:'small muted',text:'As it reads:'}), prev);
      d=this.window(ADV_KINDS[card.kind], el('div',{class:'advwin'}, name, body, el('div',{class:'brow',style:'justify-content:flex-end'},
        el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}),
        el('button',{type:'button',class:'btn primary',text:'Save',onclick:()=>{ card.name=name.value.trim()||'Note'; card.text=ta.value; d.close(); this.changed(); }}))));
    } else if(card.kind==='picture'){
      const img=el('img',{class:'advimg',alt:card.name}); if(card.img) img.src=card.img;
      const file=el('input',{type:'file',accept:'image/*',hidden:true,onchange:async()=>{ const f=file.files[0]; if(!f) return; img.src=await this.advImage(f); }});
      body.append(img, el('div',{class:'brow'}, el('button',{type:'button',class:'btn small',text:card.img?'Change the picture…':'Choose a picture…',onclick:()=>file.click()}), file));
      d=this.window(ADV_KINDS[card.kind], el('div',{class:'advwin'}, name, body, el('div',{class:'brow',style:'justify-content:flex-end'},
        el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}),
        el('button',{type:'button',class:'btn primary',text:'Save',onclick:()=>{ card.name=name.value.trim()||'Picture'; if(img.src) card.img=img.src; d.close(); this.changed(); }}))));
    }
    setTimeout(()=>name.focus(),0);
  },
  // a picture is kept in the campaign file: made no larger than 1600 pixels across
  advImage(f){
    return new Promise((ok,no)=>{ const r=new FileReader(); r.onerror=no; r.onload=()=>{ const im=new Image(); im.onerror=no; im.onload=()=>{
      const k=Math.min(1,1600/Math.max(im.width,im.height)), cv=document.createElement('canvas'); cv.width=Math.round(im.width*k); cv.height=Math.round(im.height*k);
      cv.getContext('2d').drawImage(im,0,0,cv.width,cv.height); ok(cv.toDataURL('image/jpeg',0.85)); }; im.src=r.result; }; r.readAsDataURL(f); });
  },
  // pick one of the campaign's encounters or skill challenges for a card
  advPick(c,kind){
    const list=kind==='encounter' ? (c.encounters||[]) : this.scAll(c);
    let d=null;
    const rows=list.map(x=>el('div',{class:'dmbrow',onclick:()=>{ d.close(); this.advAdd(c,kind,{name:x.name, ref:x.id}); }},
      el('span',{class:'dmbname',text:x.name}), el('span',{class:'muted small',text:kind==='encounter' ? (this.advWhere(c,x.id)[0]||'Not on a board yet') : `Level ${x.level||'?'}`})));
    d=this.window(kind==='encounter'?'Add an encounter':'Add a skill challenge', el('div',{class:'advpick'},
      rows.length ? el('div',{class:'dmblist'}, ...rows) : el('p',{class:'muted',text:kind==='encounter'?'The campaign has no encounters yet: make one with "New encounter".':'The campaign has no skill challenges yet: add one to an encounter, or copy one in from the library (Encounters, Skill Challenges tab).'})));
  },

  /* ---------- the page: the path, the buttons, the board ---------- */
  adventurePage(c){
    if(this.advAt && !this.advCard(c,this.advAt)) this.advAt=null;
    const at=this.advAt||null, here=this.advIn(c,at), path=this.advPath(c,at);
    // the path: each step opens that board; a card dropped on it moves there
    const crumb=(label,id)=>el('button',{type:'button',class:'advcrumb'+((id||null)===at?' on':''),'data-board':id||'',text:label,onclick:()=>{ this.advAt=id||null; this.render(); }});
    const crumbs=el('div',{class:'advpath'}, crumb('Adventure',null), ...path.flatMap(p=>[el('span',{class:'muted',text:'›'}), crumb(p.name,p.id)]));
    const add=(label,fn,title)=>el('button',{type:'button',class:'btn small',text:label,title,onclick:fn});
    const tools=el('div',{class:'brow advtools'},
      add('+ Folder',()=>this.advAdd(c,'folder',{name:'New folder'}),'A folder: a board of its own'),
      add('+ Note',()=>{ const x=this.advAdd(c,'note',{name:'New note', text:''}); this.advEdit(c,x); },'Text, read-aloud text, tables'),
      add('+ Picture',()=>{ const x=this.advAdd(c,'picture',{name:'New picture'}); this.advEdit(c,x); },'An image kept in the campaign'),
      add('+ New encounter',()=>{ const e={id:Play.id(), kind:'combat', name:'New encounter', notes:'', extraXP:0, threats:[], created:Date.now()};
        (c.encounters ||= []).push(e); this.advAdd(c,'encounter',{name:e.name, ref:e.id}); this.section='encounters'; this.enc=e.id; this.render(); },'A new encounter, placed here'),
      add('+ Encounter…',()=>this.advPick(c,'encounter'),'One of the campaign\'s encounters'),
      add('+ Skill challenge…',()=>this.advPick(c,'challenge'),'One of the campaign\'s skill challenges'));
    const board=this.advBoard(c,here);
    const done=here.filter(x=>x.done).length;
    return el('div',{class:'advpage'},
      el('div',{class:'dmhead'}, el('h2',{text:'Adventure'}), el('span',{class:'grow'}), here.length ? el('span',{class:'muted small',text:`${here.length} card${here.length>1?'s':''} · ${done} done`}) : null),
      crumbs, tools,
      here.length ? null : el('p',{class:'muted small',text:at ? 'This folder is empty. Add cards with the buttons above.' :
        'Sort your adventure here: folders for chapters, places or sessions, with notes, pictures, encounters and skill challenges inside. Drag cards to arrange them, drag a card onto a folder (or onto the path above) to move it, and drag from a card\'s ⇢ handle to another card to link them.'}),
      board);
  },
  advBoard(c,here){
    const W=Math.max(900, ...here.map(x=>x.x+ADV_W+ADV_GAP)), H=Math.max(420, ...here.map(x=>x.y+ADV_H+ADV_GAP));
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('class','advlinks'); svg.setAttribute('width',W); svg.setAttribute('height',H);
    svg.innerHTML='<defs><marker id="advarrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>';
    const board=el('div',{class:'advboard',style:`width:${W}px;height:${H}px`});
    const wrap=el('div',{class:'advwrap'}, board);
    board.append(svg);
    const byId=new Map(here.map(x=>[x.id,x]));
    // an arrow from the edge of one card to the edge of the other
    const edge=(a,b)=>{ const ax=a.x+ADV_W/2, ay=a.y+ADV_H/2, bx=b.x+ADV_W/2, by=b.y+ADV_H/2, dx=bx-ax, dy=by-ay;
      const t=k=>Math.min(Math.abs((ADV_W/2+k)/(dx||1e-9)), Math.abs((ADV_H/2+k)/(dy||1e-9)));
      return [ax+dx*t(2), ay+dy*t(2), bx-dx*t(6), by-dy*t(6)]; };
    const drawLinks=()=>{ for(const l of [...svg.querySelectorAll('line')]) l.remove();
      for(const a of here) for(const id of a.links||[]){ const b=byId.get(id); if(!b) continue; const [x1,y1,x2,y2]=edge(a,b);
        const ln=document.createElementNS('http://www.w3.org/2000/svg','line'); for(const [k,v] of Object.entries({x1,y1,x2,y2})) ln.setAttribute(k,v);
        ln.setAttribute('marker-end','url(#advarrow)'); const hit=ln.cloneNode(); hit.setAttribute('class','advhit'); hit.removeAttribute('marker-end');
        const t=document.createElementNS('http://www.w3.org/2000/svg','title'); t.textContent=`${a.name} → ${b.name} (click to remove the link)`; hit.append(t);
        hit.onclick=()=>{ a.links=a.links.filter(x=>x!==id); this.changed(); };
        svg.append(ln,hit); } };
    drawLinks();
    for(const x of here) board.append(this.advCardEl(c,x,board,drawLinks,byId));
    return wrap;
  },
  advCardEl(c,x,board,drawLinks,byId){
    const tgt=this.advTarget(c,x);
    let sub='';
    if(x.kind==='folder'){ const n=this.advIn(c,x.id); sub=n.length ? `${n.length} card${n.length>1?'s':''} · ${n.filter(y=>y.done).length} done` : 'Empty'; }
    else if(x.kind==='note') sub=String(x.text||'').replace(/^> /gm,'').split('\n').find(l=>l.trim())||'Empty';
    else if(x.kind==='encounter'){ if(tgt){ const st=this.encStats(tgt); sub=st.xp ? `Level ${st.level} · ${st.xp.toLocaleString()} XP${st.diff?' · '+st.diff:''}` : 'No threats yet'; } else sub='Deleted from the encounters'; }
    else if(x.kind==='challenge') sub=tgt ? `Level ${tgt.level||'?'} · complexity ${tgt.complexity??'?'}` : 'Deleted from the campaign';
    const name=x.kind==='encounter'||x.kind==='challenge' ? (tgt?.name||x.name) : x.name;
    const tick=el('input',{type:'checkbox',title:'Done',onclick:ev=>ev.stopPropagation(),onchange:ev=>{ x.done=ev.target.checked; this.changed(); }}); tick.checked=!!x.done;
    const handle=el('span',{class:'advhandle',title:'Drag to another card to link them',text:'⇢'});
    const card=el('div',{class:`advcard k-${x.kind}`+(x.done?' done':'')+(tgt||!x.ref?'':' gone'),style:`left:${x.x}px;top:${x.y}px`,'data-id':x.id,tabindex:0,
      title:x.kind==='folder'?'Double-click to open':'Double-click to open; right-click for more',
      ondblclick:()=>this.open(c,x), onkeydown:ev=>{ if(ev.key==='Enter') this.open(c,x); }, oncontextmenu:ev=>this.advMenu(ev,c,x)},
      el('div',{class:'advtop'}, el('span',{class:'advkind',text:ADV_KINDS[x.kind]}), el('span',{class:'grow'}), tick),
      x.kind==='picture' && x.img ? el('img',{class:'advthumb',src:x.img,alt:''}) : null,
      el('b',{class:'advname',text:name}),
      x.kind==='picture' ? null : el('div',{class:'small muted advsub',text:sub}),
      handle);
    // moving: drag the card; let go on a folder card or on the path to move it there
    card.onpointerdown=ev=>{
      if(ev.button!==0 || ev.target===tick || ev.target===handle) return;
      const sx=ev.clientX, sy=ev.clientY, ox=x.x, oy=x.y; let moved=false, over=null;
      card.setPointerCapture(ev.pointerId);
      const drop=t=>t?.closest?.('.advcard.k-folder:not([data-id="'+x.id+'"]), .advcrumb');
      card.onpointermove=e=>{ const dx=e.clientX-sx, dy=e.clientY-sy; if(!moved && Math.hypot(dx,dy)<4) return; moved=true; card.classList.add('dragging');
        x.x=Math.max(0,Math.round((ox+dx)/10)*10); x.y=Math.max(0,Math.round((oy+dy)/10)*10); card.style.left=x.x+'px'; card.style.top=x.y+'px'; drawLinks();
        card.style.pointerEvents='none'; const t=drop(document.elementFromPoint(e.clientX,e.clientY)); card.style.pointerEvents='';
        if(t!==over){ over?.classList.remove('advover'); over=t; over?.classList.add('advover'); } };
      card.onpointerup=()=>{ card.onpointermove=card.onpointerup=null; card.classList.remove('dragging'); over?.classList.remove('advover');
        if(!moved) return;
        if(over){ const to=over.classList.contains('advcrumb') ? (over.dataset.board||null) : over.dataset.id;
          if(!this.advMove(c,x,to)){ x.x=ox; x.y=oy; this.render(); } return; }
        this.changed(); };
    };
    // linking: drag from the handle to another card (again on a linked one removes the link)
    handle.onpointerdown=ev=>{
      ev.stopPropagation(); handle.setPointerCapture(ev.pointerId);
      const svg=board.querySelector('svg'), r=board.getBoundingClientRect();
      const ln=document.createElementNS('http://www.w3.org/2000/svg','line'); ln.setAttribute('class','advdraft'); ln.setAttribute('x1',x.x+ADV_W); ln.setAttribute('y1',x.y+ADV_H/2); ln.setAttribute('x2',x.x+ADV_W); ln.setAttribute('y2',x.y+ADV_H/2); svg.append(ln);
      let over=null;
      handle.onpointermove=e=>{ ln.setAttribute('x2',e.clientX-r.left); ln.setAttribute('y2',e.clientY-r.top);
        const t=document.elementFromPoint(e.clientX,e.clientY)?.closest('.advcard'); const ok=t && t!==card ? t : null;
        if(ok!==over){ over?.classList.remove('advover'); over=ok; over?.classList.add('advover'); } };
      handle.onpointerup=()=>{ handle.onpointermove=handle.onpointerup=null; ln.remove(); over?.classList.remove('advover');
        if(!over) return; const to=over.dataset.id; x.links ||= [];
        x.links=x.links.includes(to) ? x.links.filter(l=>l!==to) : [...x.links, to]; this.changed(); };
    };
    return card;
  },
  advMenu(ev,c,x){
    ev.preventDefault(); document.querySelector('.dmmenu')?.remove();
    let m=null; const item=(label,fn,off)=>el('button',{type:'button',disabled:!!off,title:off||'',text:label,onclick:()=>{ m.remove(); fn&&fn(); }});
    const parent=x.parent ? this.advCard(c,x.parent) : null;
    m=el('div',{class:'dmmenu',role:'menu'},
      item('Open',()=>this.open(c,x), (x.kind==='encounter'||x.kind==='challenge') && !this.advTarget(c,x) ? 'It was deleted' : ''),
      x.kind==='encounter'||x.kind==='challenge' ? null : item('Rename…',()=>this.advRename(c,x)),
      item(x.done?'Mark not done':'Mark done',()=>{ x.done=!x.done; this.changed(); }),
      (x.links||[]).length ? item('Remove its links',()=>{ x.links=[]; this.changed(); }) : null,
      x.parent ? item('Move up to '+(parent?.parent ? this.advCard(c,parent.parent)?.name : 'Adventure'),()=>this.advMove(c,x,parent?.parent||null)) : null,
      el('hr'),
      item(x.kind==='folder' ? 'Delete (with everything in it)…' : x.kind==='encounter'||x.kind==='challenge' ? 'Remove from the board' : 'Delete',()=>{
        const n=x.kind==='folder' ? this.advIn(c,x.id).length : 0;
        if(n){ const d=this.window('Delete '+x.name, el('div',{},
          el('p',{text:`It holds ${n} card${n>1?'s':''} (and what is inside them). They go too; encounters and skill challenges stay in the campaign.`}),
          el('div',{class:'brow',style:'justify-content:flex-end'}, el('button',{type:'button',class:'btn',text:'Cancel',onclick:()=>d.close()}),
            el('button',{type:'button',class:'btn danger',text:'Delete',onclick:()=>{ d.close(); this.advDelete(c,x); }})))); }
        else this.advDelete(c,x); }));
    m.style.left=Math.min(ev.clientX,innerWidth-260)+'px'; m.style.top=Math.min(ev.clientY,innerHeight-240)+'px'; document.body.append(m);
    setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0);
  },
  // a name typed on the card itself
  advRename(c,x){
    const card=document.querySelector(`.advcard[data-id="${x.id}"] .advname`); if(!card) return;
    const inp=el('input',{type:'text',class:'advnamein',value:x.name});
    const done=save=>{ if(save){ x.name=inp.value.trim()||x.name; } this.changed(); };
    inp.onkeydown=e=>{ if(e.key==='Enter') done(true); if(e.key==='Escape') done(false); e.stopPropagation(); };
    inp.onblur=()=>done(true); inp.onpointerdown=e=>e.stopPropagation();
    card.replaceWith(inp); inp.focus(); inp.select();
  },
});

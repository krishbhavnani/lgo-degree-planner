// ===========================================================================
// PLAN VIEW — schedule sandbox + degree-requirement tracker
// ===========================================================================
// The degree rules come from programs/*.json (loaded as programs.js): the student's major, plus
// the shared LGO file it extends. The student's plan is saved as State v2 (app/state.js), with
// the major as its program.
// Every major (each program file that extends another), resolved, in file order: the first is
// the default for a new plan.
const MAJORS=Object.fromEntries(Object.values(window.PROGRAMS||{}).filter(p=>p.extends)
  .map(m=>[m.id,Engine.resolve(window.PROGRAMS[m.extends],m)]));
const DEFAULT_MAJOR=Object.keys(MAJORS)[0];
// The program the whole app reads (Plan, Schedule, Browse), and what follows from it. useMajor()
// is the one place that sets them.
let PROGRAM,CATEGORIES,ADDONS,ADDON_IDS,CLAIMABLE,TAGCLASS,CTX;
function useMajor(id){
  PROGRAM=MAJORS[id]||MAJORS[DEFAULT_MAJOR];
  CATEGORIES=PROGRAM.categories.filter(c=>c.kind!=="addon");   // one per course
  ADDONS=PROGRAM.categories.filter(c=>c.kind==="addon");        // on top of the category
  ADDON_IDS=new Set(ADDONS.map(c=>c.id));
  // Lists a student may count a course toward on their own call (each says which courses).
  CLAIMABLE=Object.entries(PROGRAM.lists).filter(([,l])=>l.claimable);
  TAGCLASS=Object.fromEntries(PROGRAM.categories.map(c=>[c.id,c.style?"t-"+c.style:""]));
  CTX={program:PROGRAM,cat:CAT,majors:MAJORS};
}
useMajor(DEFAULT_MAJOR);
const courseInfo=key=>CAT.get(key)?CAT.info(key):{};   // what the rules read about a course
const CATALOG_NUMBERS=CAT.courses.map(c=>c.number);   // lets notes name a list's current members
const PLS={state:"lgo-dp.state",unreadable:"lgo-dp.state-unreadable",view:"lgo-dp.view",
  v1plan:"lgo-dp.plan",v1reqs:"lgo-dp.reqs",v1backup:"lgo-dp.v1-backup"};
// Graduation years on offer today; a new plan starts as the class now in its first year.
const GRAD_YEARS=State.gradYearOptions(PROGRAM,CAT.today);
const DEFAULT_GRAD_YEAR=GRAD_YEARS[GRAD_YEARS.length-2];

let notices=[];  // shown once above the term grid
function loadPlanState(){
  const saved=load(PLS.state,null);
  if(saved){
    try{ const s=State.validate(CTX,saved); useMajor(s.program); State.fixCourseIds(CTX,s); notices.push(...State.reconcile(CTX,s)); return s; }
    catch(e){ useMajor(DEFAULT_MAJOR); save(PLS.unreadable,saved);
      notices.push(`Your saved plan couldn't be read (${e.message}), so the planner started again from the LGO base plan. The old copy is kept in this browser.`); }
  }
  // A plan saved by the earlier version: convert it once, keep the original as a backup.
  const v1={plan:load(PLS.v1plan,null),reqs:load(PLS.v1reqs,null)};
  if(v1.plan||v1.reqs){
    const m=State.migrateV1(CTX,v1);
    notices.push(...m.notes,...State.reconcile(CTX,m.state));
    save(PLS.v1backup,v1); save(PLS.state,m.state);
    localStorage.removeItem(PLS.v1plan); localStorage.removeItem(PLS.v1reqs);
    return m.state;
  }
  return State.newState(PROGRAM,DEFAULT_GRAD_YEAR);
}
let STATE=loadPlanState();
// Derived from STATE on every change: the items the grid and engine use, and the term names.
let planItems=[], PLAN_TERMS=[], SLOT_OF={};
function refreshItems(){
  const labels=State.slotLabels(PROGRAM,STATE.gradYear);
  PLAN_TERMS=PROGRAM.terms.map(t=>labels[t.slot]);
  SLOT_OF=Object.fromEntries(Object.entries(labels).map(([slot,label])=>[label,slot]));
  SLOT_OF[Engine.UNASSIGNED]=State.UNASSIGNED;
  planItems=State.toItems(CTX,STATE);
}
function planSave(){save(PLS.state,STATE); refreshItems();}
if(notices.length) save(PLS.state,STATE);
refreshItems();
let hideAudit=false;

// From Browse or the add-course box (a course id or number). A title or units means a course
// typed in by hand.
function addPlanItem(key,title,units,term){
  term=term||Engine.UNASSIGNED;
  const slot=SLOT_OF[term];
  let id=null;
  if(title!=null||units!=null) State.addCustom(CTX,STATE,{number:key,title,units},slot);
  else{ id=CAT.get(key)?key:(CAT.resolve(key,term===Engine.UNASSIGNED?null:term)||key); State.addCourse(STATE,id,slot); }
  planSave(); renderPlan(); track("course-added");
  if(id&&CAT.get(id)) offerPartners(CAT.get(id).number,term);
}
// A bundle lead (6.C51) counts fully only with a partner module: offer the current modules for
// the same term, unless the plan already has one.
function offerPartners(number,term){
  const b=PROGRAM.bundles.find(x=>x.lead===number); if(!b||!b.notes.add_prompt) return;
  const isPartner=n=>Engine.listMembers(PROGRAM,b.partners,[n],courseInfo).length>0;
  if(planItems.some(it=>isPartner(it.number))) return;
  const real=term!==Engine.UNASSIGNED;
  const rows=Engine.listMembers(PROGRAM,b.partners,CATALOG_NUMBERS,courseInfo).map(n=>{
    const cid=CAT.resolve(n,real?term:null), o=CAT.offering(cid,real?term:null), u=o&&o.units&&o.units.total;
    return `<div class="addresult" data-partner="${esc(cid)}">${real?badgeHtml(CAT.status(cid,term)):''}<b>${esc(n)}</b> ${esc(CAT.title(cid,real?term:null))}
      <span class="hint">${u!=null?u+'u':''}</span><span class="ar-add">＋ add</span></div>`;}).join("");
  openModal("Add a co-req module?",
    `<div class="hint" style="margin-bottom:8px">${esc(b.notes.add_prompt)}</div>
     <div style="max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:7px">${rows}</div>
     <div style="margin-top:10px"><button id="partner-skip">Not now</button></div>`);
  document.getElementById("modal-body").querySelector("[data-partner]")?.parentElement.addEventListener("click",e=>{
    const r=e.target.closest("[data-partner]"); if(!r) return;
    State.addCourse(STATE,r.getAttribute("data-partner"),SLOT_OF[term]); planSave(); renderPlan(); track("course-added"); closeModal();});
  document.getElementById("partner-skip").addEventListener("click",closeModal);
}
// A course's status in a term, as a small badge with a plain-language tooltip (the same badges
// everywhere: Browse, the add-course search and the plan). A term with no schedule data gets no
// badge; termNote() says so once in the term's header.
const badgeHtml=b=>b.symbol?`<span class="tb tb-${b.code}" title="${esc(b.label)}: ${esc(b.tip)}">${b.symbol}</span>`:"";
const termNote=term=>{const c=term===Engine.UNASSIGNED?null:CAT.coverage(term);
  return c?`<div class="term-note">${c==="before"?"No schedule data for this term":"MIT hasn't published this far ahead"}</div>`:"";};
// The claimable lists an item may be counted toward on the student's own call (Engine.canClaim);
// a course typed in by hand isn't in the data, so every claimable list is offered for it.
const claimsFor=it=>it.base||it.required?[]:CLAIMABLE.filter(([lid])=>it.course&&CAT.get(it.course)
  ?Engine.canClaim(PROGRAM,lid,it.number,()=>courseInfo(it.course)):!!it.number);
const STATUS_RANK={listed:0,ran:0,expected:1,unverified:2,no_record:3,not_projected:3};
const rankOf=b=>STATUS_RANK[b.code]??4;

function evaluatePlan(){return Engine.evaluate(PROGRAM,planItems,courseInfo,STATE.targets,CATALOG_NUMBERS);}
function renderReqPanel(res=evaluatePlan()){
  const groups={}; res.requirements.forEach(b=>{(groups[b.group]=groups[b.group]||[]).push(b);});
  let h="";
  for(const g of Object.keys(groups)){
    h+=`<div class="reqgroup"><h4>${esc(g)}</h4>`;
    for(const b of groups[g]){
      const met=b.met, n=b.value;
      let label, pct;
      if(b.type==="from_set"){ label=`${n} / ${b.target}u · ${b.courses}/${b.min_courses} courses`; pct=Math.min(100,100*n/b.target);}
      else if(b.type==="count"){ label=`${n} / ${b.target}`; pct=Math.min(100,100*n/(b.target||1));}
      else { label=`${n} / ${b.target}u`; pct=Math.min(100,100*n/(b.target||1));}
      const info=b.counted&&b.counted.length?["Counted: "+b.counted.join(", ")]:[];
      if(b.headline){
        h+=`<div class="reqtotal ${met?'met':''}">
            <span class="rt-l">${esc(b.label)}</span>
            <span class="rt-v">${met?'✓ ':''}${n}<span class="rt-t">/ ${b.target}u</span></span></div>`;
        continue;
      }
      h+=`<div class="reqrow ${met?'met':''}">
        <div class="rl"><span class="rn">${esc(b.label)}</span>
        <span class="rv ${met?'':'short'}">${met?'✓ ':''}${label}</span></div>
        <div class="bar ${met?'done':''}"><i style="width:${pct}%"></i></div>
        ${info.map(n=>`<div class="hint" style="margin-top:3px">${esc(n)}</div>`).join("")}
        ${b.notes.map(n=>`<div class="hint" style="margin-top:3px">⚠ ${esc(n)}</div>`).join("")}</div>`;
    }
    h+="</div>";
  }
  document.getElementById("reqpanel").innerHTML=h;
}

// ---- term grid ----
function renderTerms(res=evaluatePlan()){
  const grid=document.getElementById("termgrid");
  const order=["Unassigned",...PLAN_TERMS];
  // A half-term course's chip: its half, or "H1 / H2" while a course offered in both halves has
  // no section picked (Calendar.halfOf decides).
  const HALF_NAME={H1:'first',H2:'second'};
  const halfChip=({half,choices})=>half
    ?`<span class="chip half" title="Half-term course: ${HALF_NAME[half]} half${choices.length>1?` (also offered in ${choices.filter(x=>x!==half).join(', ')})`:''}">${half}</span>`
    :choices.length>1?`<span class="chip half" title="Offered in both halves of the term: pick a section in the Schedule tab">${choices.join(' / ')}</span>`:'';
  let h="";
  for(const term of order){
    const items=planItems.filter(it=>it.term===term && (!hideAudit||!it.audit));
    items.sort((a,b)=>(a.audit-b.audit) || ((+b.units||0)-(+a.units||0)));  // size desc; audits last
    // An empty Unassigned stays hidden; it appears (last) while dragging, as a drop target.
    const empty=term==="Unassigned" && items.length===0;
    const tot=(res.terms[term]||{units:0}).units;  // every unit counts
    const limit=PROGRAM.term_unit_limit, cap=term==="Unassigned"?Infinity:limit;
    // Half-term courses load only their half (the half of the section they use: Calendar.halfOf);
    // full-term courses load both.
    const halfOf=it=>Calendar.halfOf(it,CAT,term);
    const load={full:0,H1:0,H2:0}; let hasHalf=false;
    for(const it of items){ if(it.audit) continue; const hh=halfOf(it).effective; if(hh) hasHalf=true; load[hh||"full"]+=(+it.units||0); }
    const halves=hasHalf&&term!=="Unassigned"?` <span class="hint halfload" title="Half-term courses load only their half of the term">H1 ${load.full+load.H1}u · H2 ${load.full+load.H2}u</span>`:"";
    h+=`<div class="term ${term==='Unassigned'?'unassigned':''} ${empty?'empty':''}" data-term="${esc(term)}"><div class="term-h">${esc(term)}${term==='Unassigned'?' <span class="hint" style="font-weight:400">· not counted toward requirements</span>':''}
        <span class="tu ${tot>cap?'over':''}" ${tot>cap?`title="Over the limit of ${limit} units per term"`:''}>${term==='Unassigned'?'':`${tot}u${tot>cap?` · over ${limit}u limit`:''}`}${halves}</span></div>${termNote(term)}<div class="term-body">`;
    for(const it of items){
      const req=!!it.required, lockTags=!!(it.base||it.required);  // base-plan categories are fixed
      const cat=(it.tags||[]).find(t=>!ADDON_IDS.has(t))||"";
      const tagChips=lockTags?(it.tags||[]).map(t=>`<span class="tagchip ${TAGCLASS[t]||''}">${esc(t)}</span>`).join(""):
        `<select class="catsel ${TAGCLASS[cat]||''}" data-act="cat" data-id="${it.id}" title="Which requirement this course counts toward"><option value="">no category</option>${CATEGORIES.map(c=>`<option ${c.id===cat?'selected':''}>${esc(c.id)}</option>`).join("")}</select>`+
        ADDONS.map(a=>{const on=(it.tags||[]).includes(a.id);
          return `<span class="tagchip ${TAGCLASS[a.id]||''} ${on?'':'off'}" data-act="addon" data-id="${it.id}" data-tag="${esc(a.id)}" title="${on?'click to remove':'click to add'}">${on?'':'+ '}${esc(a.id)}${on?' ✕':''}</span>`;}).join("")+
        claimsFor(it).map(([lid,l])=>{const on=(it.claims||[]).includes(lid);
          return `<span class="tagchip claim ${on?'on':'off'}" data-act="claim" data-id="${it.id}" data-list="${esc(lid)}" title="${on
            ?`Counting toward ${esc(l.claim_label)} on your own call: get it approved before you rely on it. Click to stop.`
            :`Not on the ${esc(l.claim_label)} list. Click to count it anyway (needs approval).`}">${on?`${esc(l.claim_label)} (your call) ✕`:`+ ${esc(l.claim_label)}?`}</span>`;}).join("");
      const termOpts=order.filter(t=>canMove(it.id,t));
      const termsel=`<select data-act="term" data-id="${it.id}">${termOpts.map(t=>`<option ${t===it.term?'selected':''}>${esc(t)}</option>`).join("")}</select>`;
      const known=it.course&&CAT.get(it.course), design=known&&courseInfo(it.course).design;
      const itemHalf=halfOf(it);
      const placeholder=!it.number;
      h+=`<div class="pitem ${it.audit?'audit':''} ${placeholder?'placeholder':''}" draggable="true" data-item="${it.id}">
        <div class="pi-top">${known&&term!=="Unassigned"?badgeHtml(CAT.status(it.course,term)):''}<span class="pi-num">${placeholder?'TBD':esc(it.number)}</span>
          ${design?`<span class="dz dz-${design}" title="${design==='approved'?'Pre-approved design class':'Conditionally approved design class: check the LGO handbook'}">🎨</span>`:''}
          ${halfChip(itemHalf)}
          <span class="pi-title" title="${esc([it.title,known?CAT.sourcesNote(it.course,term):''].filter(Boolean).join('\n'))}">${placeholder?esc((it.tags[0]||'Any category')+' placeholder'):esc(it.title)}</span>
          <input class="pi-u" type="number" min="0" value="${it.units}" data-act="units" data-id="${it.id}">
          ${req?'':`<span class="pi-x" data-act="rm" data-id="${it.id}" title="remove">✕</span>`}</div>
        <div class="pi-tags">${tagChips}</div>
        <div class="pi-controls">${termsel}
          ${req?'':`<label><input type="checkbox" data-act="audit" data-id="${it.id}" ${it.audit?'checked':''}> audit</label>`}</div>
      </div>`;
    }
    h+="</div></div>";
  }
  grid.innerHTML=h;
}
function renderNotice(){
  const box=document.getElementById("plan-notice");
  box.hidden=!notices.length;
  box.innerHTML=notices.map(n=>`<div>${esc(n)}</div>`).join("")+`<button class="notice-x" title="dismiss">✕</button>`;
}
// "Graduating: [2028]  Starts Summer 2026 · Graduates Spring 2028". A saved year outside today's
// window (an older plan) stays in the list.
function yearOptions(){
  const ys=[...new Set([...GRAD_YEARS,STATE.gradYear])].sort((a,b)=>a-b);
  return ys.map(y=>`<option ${y===STATE.gradYear?'selected':''}>${y}</option>`).join("");
}
const yearSpan=()=>`Starts ${PLAN_TERMS[0]} · Graduates ${PLAN_TERMS[PLAN_TERMS.length-1]}`;
function renderGradYear(){
  document.getElementById("major").innerHTML=majorOptions();
  document.getElementById("grad-year").innerHTML=yearOptions();
  document.getElementById("grad-span").textContent=yearSpan();
}
// Counted (gradyear/<year>) when the question is answered or Plan opens, not on every change.
function setGradYear(year){
  STATE.gradYear=year; STATE.yearChosen=true; planSave(); renderPlan(); renderSchedule();   // the year is asked on either tab
}
document.getElementById("grad-year").addEventListener("change",e=>setGradYear(+e.target.value));
// The major: every program file that extends lgo.json, by its own name ("major").
const majorOptions=()=>Object.values(MAJORS).map(p=>
  `<option value="${esc(p.id)}" ${p.id===PROGRAM.id?'selected':''}>${esc(p.major)}</option>`).join("");
// Switching keeps every course (the base plan is shared); only the rules, and Browse's
// major-specific columns, change.
function setMajor(id){
  STATE.program=id; useMajor(id); planSave(); renderPlan(); renderSchedule(); renderAll();
}
document.getElementById("major").addEventListener("change",e=>setMajor(e.target.value));
// The first time someone opens Plan, ask for their major and class (once; the header pickers stay).
function askGradYearOnce(){
  if(STATE.yearChosen){ track("gradyear/"+STATE.gradYear); track("major/"+STATE.program); return; }
  STATE.yearChosen=true; planSave();
  openModal("Your major and class",
    `<div class="setrow">Major: <select id="ask-major">${majorOptions()}</select></div>
     <div class="setrow">Graduating: <select id="ask-year">${yearOptions()}</select></div>
     <div class="hint" id="ask-span" style="margin:4px 0 12px">${esc(yearSpan())}</div>
     <div class="hint" style="margin-bottom:12px">Your major sets the engineering requirements, and every term in your plan follows the year. You can change both any time from the Plan header.</div>
     <button class="primary" id="ask-done">Done</button>`);
  document.getElementById("ask-major").addEventListener("change",e=>setMajor(e.target.value));
  document.getElementById("ask-year").addEventListener("change",e=>{
    setGradYear(+e.target.value); document.getElementById("ask-span").textContent=yearSpan();});
  document.getElementById("ask-done").addEventListener("click",()=>{track("gradyear/"+STATE.gradYear); track("major/"+STATE.program); closeModal();});
}
function renderPlan(){ const res=evaluatePlan(); renderGradYear(); renderReqPanel(res); renderTerms(res); renderNotice(); }
document.getElementById("plan-notice").addEventListener("click",e=>{if(e.target.closest(".notice-x")){notices=[]; renderNotice();}});

// ---- plan event handling ----
function itemById(id){return planItems.find(x=>x.id===id);}
// The one move path: the term menu and drag and drop both come here. State decides what may go
// where (required courses only to their allowed terms).
const canMove=(id,term)=>State.canMoveTo(CTX,STATE,id,SLOT_OF[term]);
function moveItem(id,term){ if(!State.moveTo(CTX,STATE,id,SLOT_OF[term])) return; planSave(); renderPlan(); }
document.getElementById("termgrid").addEventListener("change",e=>{
  const t=e.target, id=t.getAttribute("data-id"), act=t.getAttribute("data-act"); if(!id)return;
  const it=itemById(id); if(!it)return;
  if(act==="term"){ moveItem(id,t.value); return; }
  else if(act==="cat"){ if(it.base||it.required) return; State.setCategory(CTX,STATE,id,t.value||null); }   // category locked
  else if(it.required && act!=="units") return;
  else if(act==="units"){ State.setUnits(CTX,STATE,id,+t.value||0); }
  else if(act==="audit"){ State.setAudit(STATE,id,t.checked); }
  else return;
  planSave(); renderPlan();
});
document.getElementById("termgrid").addEventListener("click",e=>{
  const t=e.target.closest("[data-act]"); if(!t)return;
  const act=t.getAttribute("data-act"), id=t.getAttribute("data-id"), it=itemById(id); if(!it)return;
  if(act==="rm"){ if(!State.removeItem(CTX,STATE,id)) return; }
  else if(act==="addon"){ if(it.base||it.required) return; State.toggleAddon(STATE,id,t.getAttribute("data-tag")); }
  else if(act==="claim"){ const lid=t.getAttribute("data-list"); if(!claimsFor(it).some(([l])=>l===lid)) return; State.toggleClaim(STATE,id,lid); }
  else return;
  planSave(); renderPlan();
});
// Drag a card to another term (desktop; the term menu is the keyboard and touch path). While
// dragging, the terms the course may go to are drop targets and the rest are dimmed.
const termGrid=document.getElementById("termgrid");
let dragId=null;
// A card's own inputs and menus keep working: a press on one doesn't start a drag.
termGrid.addEventListener("pointerdown",e=>{const c=e.target.closest(".pitem"); if(c) c.draggable=!e.target.closest("input,select,label");});
termGrid.addEventListener("dragstart",e=>{
  const card=e.target.closest(".pitem"); if(!card) return;
  dragId=card.getAttribute("data-item");
  e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/plain",dragId);
  // After the browser has taken the drag image: fade the card and mark the terms.
  setTimeout(()=>{ if(!dragId) return; card.classList.add("dragged"); termGrid.classList.add("dragging");
    for(const t of termGrid.querySelectorAll(".term")) t.classList.toggle("drop-ok",canMove(dragId,t.getAttribute("data-term"))); });
});
const dropTerm=e=>{const t=dragId&&e.target.closest(".term.drop-ok"); return t&&t.getAttribute("data-term");};
termGrid.addEventListener("dragover",e=>{
  const term=dropTerm(e);
  for(const t of termGrid.querySelectorAll(".term.over")) if(t.getAttribute("data-term")!==term) t.classList.remove("over");
  if(!term) return;                       // not a drop target: the browser refuses the drop
  e.preventDefault(); e.dataTransfer.dropEffect="move";
  e.target.closest(".term").classList.add("over");
});
function endDrag(){ dragId=null; termGrid.classList.remove("dragging");
  for(const el of termGrid.querySelectorAll(".dragged,.drop-ok,.over")) el.classList.remove("dragged","drop-ok","over"); }
termGrid.addEventListener("drop",e=>{ const term=dropTerm(e), id=dragId; endDrag(); if(!term) return; e.preventDefault(); moveItem(id,term); });
document.addEventListener("dragend",endDrag);
document.getElementById("hide-audit").addEventListener("change",e=>{hideAudit=e.target.checked; renderTerms();});

// ---- modal (add course + settings) ----
const modal=document.getElementById("modal");
function openModal(title,bodyHTML){document.getElementById("modal-title").textContent=title;document.getElementById("modal-body").innerHTML=bodyHTML;modal.hidden=false;}
function closeModal(){modal.hidden=true;}
document.getElementById("modal-x").addEventListener("click",closeModal);
modal.addEventListener("click",e=>{if(e.target===modal)closeModal();});

function addCourseModal(){
  const termOpts=["Unassigned",...PLAN_TERMS].map(t=>`<option>${esc(t)}</option>`).join("");
  openModal("Add course to plan",
    `<div class="setrow">Add to term: <select id="add-term">${termOpts}</select></div>
     <input id="add-search" placeholder="Search catalog by number or title…" style="width:100%;padding:7px;border:1px solid var(--line);border-radius:7px;margin:6px 0">
     <div id="add-results" style="max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:7px"></div>
     <div class="hint" style="margin-top:10px">Not in the catalog? Add a custom course:</div>
     <div class="setrow"><input id="cu-num" placeholder="Number (e.g. 15.S99)" style="width:120px;padding:4px;border:1px solid var(--line);border-radius:6px">
       <input id="cu-title" placeholder="Title" style="flex:1;padding:4px;border:1px solid var(--line);border-radius:6px">
       <input id="cu-u" type="number" placeholder="units" style="width:60px;padding:4px;border:1px solid var(--line);border-radius:6px">
       <button id="cu-add">Add</button></div>`);
  const resBox=document.getElementById("add-results");
  const doSearch=()=>{
    const q=document.getElementById("add-search").value.trim().toLowerCase();
    const term=document.getElementById("add-term").value, real=term!==Engine.UNASSIGNED;
    const past=real&&CAT.isPastTracked(term);
    if(!q){resBox.innerHTML=`<div class="hint" style="padding:8px">Type to search ${CAT.courses.length} courses…${past?` For ${esc(term)}, only courses offered that term are shown.`:''}</div>`;return;}
    const inPlan=new Set(planItems.map(it=>it.course));
    let hits=CAT.courses.filter(c=>(c.number+" "+c.title).toLowerCase().includes(q));
    if(past) hits=hits.filter(c=>CAT.addable(c.id,term));       // a past term: only what ran
    const scored=hits.map(c=>({c,b:real?CAT.status(c.id,term):null,o:CAT.offering(c.id,real?term:null)}));
    if(real) scored.sort((x,y)=>rankOf(x.b)-rankOf(y.b));
    resBox.innerHTML=scored.slice(0,40).map(({c,b,o})=>{const added=inPlan.has(c.id);const u=o&&o.units&&o.units.total;
      return `<div class="addresult ${added?'added':''}" data-add="${added?'':esc(c.id)}">${b?badgeHtml(b):''}<b>${esc(c.number)}</b> ${esc(CAT.title(c.id,real?term:null))}
      <span class="hint">${u!=null?u+'u':''}</span>${added?'<span class="ar-in">✓ in plan</span>':'<span class="ar-add">＋ add</span>'}</div>`;}).join("")||'<div class="hint" style="padding:8px">no matches</div>';
  };
  document.getElementById("add-search").addEventListener("input",doSearch);
  document.getElementById("add-term").addEventListener("change",doSearch); doSearch();
  resBox.addEventListener("click",e=>{const r=e.target.closest("[data-add]");if(!r)return;
    const num=r.getAttribute("data-add"); if(!num)return; const term=document.getElementById("add-term").value;
    addPlanItem(num,null,null,term); doSearch();});
  document.getElementById("cu-add").addEventListener("click",()=>{
    const num=document.getElementById("cu-num").value.trim(); if(!num)return;
    addPlanItem(num,document.getElementById("cu-title").value.trim()||num,+document.getElementById("cu-u").value||0,document.getElementById("add-term").value);
    closeModal();});
}
// A placeholder: "MBA Elective — TBD, 9u". Counts toward requirements like a course.
function placeholderModal(){
  const termOpts=["Unassigned",...PLAN_TERMS].map(t=>`<option>${esc(t)}</option>`).join("");
  openModal("Add a placeholder",
    `<div class="hint" style="margin-bottom:8px">Hold a spot for a course you haven't picked yet. It counts toward its requirement like a real course.</div>
     <div class="setrow">Term: <select id="ph-term">${termOpts}</select></div>
     <div class="setrow">Counts toward: <select id="ph-cat">${CATEGORIES.map(c=>`<option>${esc(c.id)}</option>`).join("")}</select></div>
     <div class="setrow">Units: <input id="ph-u" type="number" min="0" value="9" style="width:60px;padding:4px;border:1px solid var(--line);border-radius:6px"></div>
     <button class="primary" id="ph-add">Add placeholder</button>`);
  document.getElementById("ph-add").addEventListener("click",()=>{
    State.addPlaceholder(STATE,{category:document.getElementById("ph-cat").value,units:+document.getElementById("ph-u").value||0},
      SLOT_OF[document.getElementById("ph-term").value]);
    planSave(); renderPlan(); closeModal();});
}
function settingsModal(){
  const rows=PROGRAM.requirements.map(b=>`<div class="setrow"><span class="sn">${esc(b.label)} <span class="hint">(${esc(b.group)}, counts: ${b.pool.join(', ')||'—'})</span></span>
    <input type="number" data-req="${esc(b.id)}" value="${STATE.targets[b.id]??Engine.defaultTarget(b)}"> ${b.type==='count'?'courses':'units'}</div>`).join("");
  openModal("Requirement settings (editable)",
    `<div class="hint" style="margin-bottom:8px">Adjust the target for any requirement. These are your editable model of the LGO degree rules.</div>
     ${rows}<div style="margin-top:12px"><button id="req-reset">↺ Reset requirements to LGO defaults</button></div>`);
  document.getElementById("modal-body").addEventListener("change",e=>{
    const id=e.target.getAttribute("data-req"); if(id==null)return;
    State.setTarget(PROGRAM,STATE,id,+e.target.value||0); planSave(); renderPlan();
  });
  document.getElementById("req-reset").addEventListener("click",()=>{
    STATE.targets={}; planSave(); renderPlan(); settingsModal();
  });
}
document.getElementById("plan-add").addEventListener("click",addCourseModal);
document.getElementById("plan-placeholder").addEventListener("click",placeholderModal);
document.getElementById("plan-settings").addEventListener("click",settingsModal);
document.getElementById("plan-export").addEventListener("click",()=>{
  const blob=new Blob([JSON.stringify(STATE,null,2)],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="lgo_plan.json";a.click();
});
document.getElementById("plan-import").addEventListener("click",()=>{
  const inp=document.createElement("input");inp.type="file";inp.accept=".json";
  inp.onchange=()=>{const f=inp.files[0];if(!f)return;const r=new FileReader();
    r.onload=()=>{let d;
      try{d=JSON.parse(r.result);}catch(err){alert("Could not read that file: it isn't a plan export (JSON).");return;}
      try{const m=State.fromFile(CTX,d); STATE=m.state; useMajor(STATE.program);
        notices=[...m.notes,...State.reconcile(CTX,STATE)]; planSave(); renderPlan(); renderSchedule(); renderAll();}
      catch(err){alert("Could not import that plan: "+err.message+".");}};
    r.readAsText(f);};
  inp.click();
});
document.getElementById("plan-reset").addEventListener("click",()=>{
  if(!confirm("Reset the schedule AND requirements to the LGO sample defaults? Your current plan will be lost."))return;
  const year=STATE.gradYear, chosen=STATE.yearChosen;
  STATE=State.newState(PROGRAM,year); if(chosen) STATE.yearChosen=true;
  planSave(); renderPlan();
});

document.getElementById("plan-blank").addEventListener("click",()=>{
  if(!confirm("Clear your schedule and start from a blank plan? Your current plan will be lost (requirement settings stay; required courses go back to Unassigned)."))return;
  State.startBlank(CTX,STATE); planSave(); renderPlan();
});

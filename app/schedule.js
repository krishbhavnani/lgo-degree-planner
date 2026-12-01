// ===========================================================================
// SCHEDULE VIEW — one term of the plan as a week, with a section menu per component
// ===========================================================================
// Calendar.layout (app/calendar.js) decides sections, blocks, lanes and conflicts; this file only
// draws its output. A section choice is saved on the plan item (State.setSection).
const HOUR_PX=44;
let schedTerm=null;
// The term students are in today when the plan has it, else the plan's next term, else its last.
function defaultSchedTerm(){
  const now=CAT.termKey(CAT.currentTerm);
  return PLAN_TERMS.includes(CAT.currentTerm)?CAT.currentTerm
    :PLAN_TERMS.find(t=>CAT.termKey(t)>=now)||PLAN_TERMS[PLAN_TERMS.length-1];
}
// One 12-hour clock for the grid's hour labels ("1 PM") and the blocks' tooltips ("1:30 PM").
const clock12=m=>{const h=Math.floor(m/60); return `${(h+11)%12+1}:${String(m%60).padStart(2,"0")} ${h<12?"AM":"PM"}`;};
const hourLabel=m=>clock12(m).replace(":00","");

// A block, top to bottom: number and kind (never cut), the title (cut with "…" to the lines
// fitTitles finds room for), the room.
function blockHtml(b,L){
  const top=(b.start-L.from)/60*HOUR_PX, height=(b.end-b.start)/60*HOUR_PX;
  const tip=`${b.number}${b.title?` ${b.title}`:''} · ${b.kind}${b.half?` (${b.half==='H1'?'first':'second'} half of term)`:''}: `+
    `${b.day} ${clock12(b.start)}–${clock12(b.end)}${b.room?`, ${b.room}`:''}${b.conflict?' · overlaps another class':''}`;
  return `<div class="wk-block cc${b.color%8} ${b.conflict?'clash':''}" style="top:${top}px;height:${height}px;left:${100*b.lane/b.lanes}%;width:${100/b.lanes}%"
    title="${esc(tip)}">
    <div class="wk-head-line">${b.conflict?'<span class="wk-warn">⚠</span> ':''}<b>${esc(b.number)}</b> ${esc(b.label)}${b.half?` <span class="chip half">${b.half}</span>`:''}</div>
    ${b.title?`<div class="wk-title">${esc(b.title)}</div>`:''}
    <div class="wk-room">${esc(b.room)}</div></div>`;
}

// Each title gets as many lines as fit between the number line and the room, at least one.
// Measured after layout, since the number line wraps in narrow side-by-side blocks. The view
// redraws whenever it's shown, so a draw while hidden (one line each) never stays on screen.
function fitTitles(){
  for(const t of document.querySelectorAll("#sched-grid .wk-title")){
    const b=t.parentElement, cs=getComputedStyle(b);
    const free=b.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom)
      -b.querySelector(".wk-head-line").offsetHeight-b.querySelector(".wk-room").offsetHeight;
    t.style.webkitLineClamp=Math.max(1,Math.floor(free/parseFloat(getComputedStyle(t).lineHeight)));
  }
}

function renderSchedule(){
  if(!PLAN_TERMS.includes(schedTerm)) schedTerm=defaultSchedTerm();
  document.getElementById("sched-term").innerHTML=PLAN_TERMS.map(t=>
    `<option value="${esc(t)}" ${t===schedTerm?'selected':''}>${esc(t)}${t===CAT.currentTerm?' (now)':''}</option>`).join("");
  const L=Calendar.layout(planItems,CAT,schedTerm);

  document.getElementById("sched-courses").innerHTML=L.courses.length?L.courses.map(c=>`
    <div class="sc-course cc${c.color%8}">
      <div class="sc-head"><b>${esc(c.number)}</b><span class="sc-title" title="${esc(c.title)}">${esc(c.title)}</span></div>
      ${c.components.map(k=>`<div class="sc-comp"><span class="sc-kind">${esc(k.kind)}</span>${k.options.length>1
        ?`<select data-id="${esc(c.id)}" data-kind="${esc(k.kind)}">${k.options.map(o=>`<option value="${esc(o.key)}" ${o.key===k.chosen?'selected':''}>${esc(o.label)}</option>`).join("")}</select>`
        :`<span>${esc(k.options[0].label)}</span>`}
        ${k.missing?`<div class="sc-missing">The section you picked (${esc(k.missing)}) isn't listed any more, so the default one is shown.</div>`:''}</div>`).join("")}
    </div>`).join("")
    :`<div class="hint">No course in ${esc(schedTerm)} has meeting times.</div>`;

  document.getElementById("sched-conflicts").innerHTML=L.conflicts.length?
    `<div class="sched-clash">${L.conflicts.map(c=>`<div>⚠ ${esc(c.text)}</div>`).join("")}</div>`:"";

  const hours=[]; for(let m=L.from;m<L.to;m+=60) hours.push(m);
  document.getElementById("sched-grid").innerHTML=`<div class="wk" style="--cols:${L.days.length}">
    <div class="wk-row wk-head"><div></div>${L.days.map(d=>`<div>${d}</div>`).join("")}</div>
    <div class="wk-row wk-body" style="height:${(L.to-L.from)/60*HOUR_PX}px;--hour:${HOUR_PX}px">
      <div class="wk-times">${hours.map(m=>`<div style="top:${(m-L.from)/60*HOUR_PX}px">${hourLabel(m)}</div>`).join("")}</div>
      ${L.days.map(d=>`<div class="wk-day">${L.blocks.filter(b=>b.day===d).map(b=>blockHtml(b,L)).join("")}</div>`).join("")}
    </div></div>`;
  fitTitles();

  document.getElementById("sched-untimed").innerHTML=L.untimed.length?
    `<h4>No meeting times listed</h4><ul>${L.untimed.map(u=>`<li><b>${esc(u.number)}</b> ${esc(u.title)}${u.note?` <span class="hint">· ${esc(u.note)}</span>`:''}</li>`).join("")}</ul>`:"";
}
document.getElementById("sched-term").addEventListener("change",e=>{schedTerm=e.target.value; renderSchedule();});
document.getElementById("sched-courses").addEventListener("change",e=>{
  const s=e.target.closest("select[data-kind]"); if(!s) return;
  State.setSection(STATE,s.getAttribute("data-id"),s.getAttribute("data-kind"),s.value); planSave(); renderSchedule();
});

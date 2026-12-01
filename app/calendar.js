// The Schedule tab's week for one term: which section of each component a course meets in,
// where its blocks go, and which of them overlap. Pure (no DOM), so node tests load it too.
//
//   Calendar.layout(items, cat, term) -> {days, from, to, courses, blocks, conflicts, untimed}
//     items   the plan's items (State.toItems); each may carry sections: {kind: section key}
//     days    "Mon".."Fri", plus "Sat" when a course meets then
//     from/to the hours shown, in minutes from midnight (at least 8:00-18:00)
//     courses the term's courses with meeting times, in plan order: {id, number, title, color,
//             components: [{kind, options: [{key, label}], chosen, missing}]} (missing: a saved
//             section MIT no longer lists, so the default one is shown instead)
//     blocks  one per meeting per day: {id, number, title, kind, label, room, day, start, end,
//             half, color, lane, lanes, conflict} (title: the course's, as on the plan item)
//     conflicts  [{text}] ("15.401 Lec overlaps 6.7900 Lec, Tue/Thu 10:00–11:30")
//     untimed the term's other items: {id, number, title, note} (TBA, times that couldn't be
//             read, terms MIT hasn't posted times for, placeholders); note is the schedule's
//             own text when it has one ("TBA", "see the class site")
//   Calendar.clock(minutes)  "10:00"
//   Calendar.sectionKey(section)  what a saved choice stores: the section's code, plus its own
//     dates when it has any (one course can run TR10-11.30 in each half of the term)
//   Calendar.sectionsOf(item, cat, term)  the section the item uses in each component:
//     [{comp, section, picked, missing}] (see below)
//   Calendar.halfOf(item, cat, term)  {half, choices, effective}: the Plan's half-term chip and
//     load (see below)
const Calendar = (() => {
  const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const LETTER = { Mon: "M", Tue: "T", Wed: "W", Thu: "R", Fri: "F", Sat: "S" };
  const SHORT = { Lecture: "Lec", Recitation: "Rec", Lab: "Lab" };
  const minutes = t => { const [h, m] = t.split(":"); return +h * 60 + +m; };
  const clock = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  // MIT writes times on a 12-hour clock without AM/PM ("TR 1–2:30"); so does the section menu.
  const mitClock = t => { const [h, m] = t.split(":").map(Number); return `${h > 12 ? h - 12 : h}${m ? ":" + String(m).padStart(2, "0") : ""}`; };

  const sectionKey = s => s.date ? `${s.code} (${s.date})` : s.code;
  // "TR 10–11:30, E62-233"; "TR 10–11:30 (Begins Mar 29), E51-145"; "TBA"
  function sectionLabel(s) {
    const days = mt => mt.days.map(d => LETTER[d]).join("");
    const when = s.meetings.map(mt => mt.start ? `${days(mt)} ${mitClock(mt.start)}–${mitClock(mt.end)}` : days(mt)).join(", ") || s.code;
    return [when + (s.date ? ` (${s.date})` : ""), s.room].filter(Boolean).join(", ");
  }

  // The offering an item has in a term, if any.
  const offeringOf = (it, cat, term) => { const c = it.course && cat.get(it.course); return (c && c.offerings[term]) || null; };

  // The section an item uses in each component that lists sections: the one the student saved,
  // else the default, which is the first section in the half the offering's header states, else
  // the first section. (MIT's header can say "first half" for a course whose sections run in
  // both halves: 15.286 lists its "Begins Mar 29" sections first.) picked: the student's own
  // choice is in use; missing: a saved choice MIT no longer lists (so the default is used).
  function sectionsOf(it, cat, term) {
    const off = offeringOf(it, cat, term);
    return ((off && off.schedule) || []).filter(comp => comp.sections.length).map(comp => {
      const saved = (it.sections || {})[comp.kind];
      const found = saved ? comp.sections.find(s => sectionKey(s) === saved) : null;
      const section = found || comp.sections.find(s => off.half && s.half === off.half) || comp.sections[0];
      return { comp, section, picked: !!found, missing: saved && !found ? saved : null };
    });
  }

  // An item's half of the term, for the Plan. choices: the halves its sections run in (the
  // offering's stated half when its sections carry none); half: the half of the section the
  // student picked, else the only choice, else null (offered in both: not decided yet);
  // effective: the half its units load, from the sections it uses (sectionsOf), so the term's
  // H1/H2 load always adds up. null half/effective means full term.
  function halfOf(it, cat, term) {
    const off = offeringOf(it, cat, term), uses = sectionsOf(it, cat, term);
    if (!off) return { half: null, choices: [], effective: null };
    const halves = [...new Set(uses.flatMap(u => u.comp.sections.map(s => s.half)).filter(Boolean))].sort();
    const choices = halves.length ? halves : off.half ? [off.half] : [];
    const picked = uses.find(u => u.picked && u.section.half);
    const used = uses.find(u => u.section.half);
    return { half: picked ? picked.section.half : choices.length === 1 ? choices[0] : null, choices,
      effective: used ? used.section.half : off.half || null };
  }

  // Side-by-side lanes for blocks that overlap on the same day (H1 and H2 courses in one slot too).
  function assignLanes(dayBlocks) {
    dayBlocks.sort((a, b) => a.start - b.start || a.end - b.end);
    let cluster = [], ends = [], clusterEnd = -1;
    const close = () => cluster.forEach(b => { b.lanes = ends.length; });
    for (const b of dayBlocks) {
      if (b.start >= clusterEnd) { close(); cluster = []; ends = []; }
      let lane = ends.findIndex(e => e <= b.start);
      if (lane < 0) { lane = ends.length; ends.push(0); }
      ends[lane] = b.end; b.lane = lane;
      cluster.push(b); clusterEnd = Math.max(clusterEnd, b.end);
    }
    close();
  }

  // Two blocks clash when they meet on the same day at overlapping times, unless both are
  // half-term courses in different halves.
  function findConflicts(blocks) {
    const groups = new Map();
    for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i], b = blocks[j];
      if (a.day !== b.day || (a.id === b.id && a.kind === b.kind)) continue;
      if (a.half && b.half && a.half !== b.half) continue;
      const start = Math.max(a.start, b.start), end = Math.min(a.end, b.end);
      if (start >= end) continue;
      a.conflict = b.conflict = true;
      const key = [a.id, a.kind, b.id, b.kind, start, end].join("|");
      if (!groups.has(key)) groups.set(key, { a, b, start, end, days: [] });
      groups.get(key).days.push(a.day);
    }
    return [...groups.values()].map(g => ({
      text: `${g.a.number} ${g.a.label} overlaps ${g.b.number} ${g.b.label}, ${g.days.join("/")} ${clock(g.start)}–${clock(g.end)}` }));
  }

  function layout(items, cat, term) {
    const courses = [], blocks = [], untimed = [];
    for (const it of items.filter(x => x.term === term)) {
      const c = it.course && cat.get(it.course), off = c && c.offerings[term];
      const schedule = (off && off.schedule) || [];
      const course = { id: it.id, number: it.number || "TBD", title: it.title, color: courses.length, components: [] };
      const mine = [];
      for (const { comp, section: sec, missing } of sectionsOf(it, cat, term)) {
        course.components.push({ kind: comp.kind, chosen: sectionKey(sec), missing,
          options: comp.sections.map(s => ({ key: sectionKey(s), label: sectionLabel(s) })) });
        for (const mt of sec.meetings) if (mt.start) for (const day of mt.days)
          mine.push({ id: it.id, number: course.number, title: course.title, kind: comp.kind, label: SHORT[comp.kind] || comp.kind, room: sec.room || "",
            day, start: minutes(mt.start), end: minutes(mt.end), half: sec.half || off.half || null, color: course.color,
            lane: 0, lanes: 1, conflict: false });
      }
      if (mine.length) { courses.push(course); blocks.push(...mine); }
      else untimed.push({ id: it.id, number: course.number, title: it.title, note: schedule.map(comp => comp.raw).filter(Boolean).join("; ") });
    }
    const conflicts = findConflicts(blocks);
    for (const day of WEEK) assignLanes(blocks.filter(b => b.day === day));
    const days = WEEK.slice(0, blocks.some(b => b.day === "Sat") ? 6 : 5);
    const from = Math.min(8 * 60, ...blocks.map(b => Math.floor(b.start / 60) * 60));
    const to = Math.max(18 * 60, ...blocks.map(b => Math.ceil(b.end / 60) * 60));
    return { days, from, to, courses, blocks, conflicts, untimed };
  }

  return { layout, sectionsOf, halfOf, sectionKey, sectionLabel, clock };
})();

if (typeof module !== "undefined") module.exports = Calendar;

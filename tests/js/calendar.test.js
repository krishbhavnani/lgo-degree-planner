// Calendar.layout: the Schedule tab's week, on a small db.js-shaped fixture with schedules
// shaped like the pipeline's (components with every section).
const test = require("node:test");
const assert = require("node:assert/strict");
const Catalog = require("../../app/catalog.js");
const Calendar = require("../../app/calendar.js");

const T = "Spring 2027";
const mt = (days, start, end) => ({ days, start, end });
const sec = (code, meetings, room, extra = {}) => ({ code, meetings, room, date: null, half: null, ...extra });
const course = (id, schedule, extra = {}) => ({ id, number: id, kind: "regular", title: id, department: "Course 15 — Management",
  offerings: { [T]: { status: "listed", units: { total: 9 }, ...(schedule ? { schedule } : {}), ...extra } } });
const db = {
  meta: { updated: "2026-11-30", current_term: "IAP 2027", terms: ["Fall 2026", "IAP 2027", T, "Fall 2027"] },
  courses: [
    course("15.401", [
      { kind: "Lecture", sections: [sec("TR10-11.30", [mt(["Tue", "Thu"], "10:00", "11:30")], "E62-233"),
                                    sec("TR1-2.30", [mt(["Tue", "Thu"], "13:00", "14:30")], "E51-395"),
                                    sec("MW10-11.30", [mt(["Mon", "Wed"], "10:00", "11:30")], "E52-164")] },
      { kind: "Recitation", sections: [sec("F10", [mt(["Fri"], "10:00", "11:00")], "E51-145")] }]),
    course("6.7900", [{ kind: "Lecture", sections: [sec("TR10-11.30", [mt(["Tue", "Thu"], "10:00", "11:30")], "45-230")] }]),
    course("15.014", [{ kind: "Lecture", sections: [sec("MW10-11.30", [mt(["Mon", "Wed"], "10:00", "11:30")], "E62-250")] }], { half: "H1" }),
    course("15.005", [{ kind: "Lecture", sections: [sec("MW10-11.30", [mt(["Mon", "Wed"], "10:00", "11:30")], "E62-276")] }], { half: "H2" }),
    course("15.S04", [{ kind: "Lecture", sections: [sec("TBA", [], null)], raw: "TBA" }]),
    // MIT's header says "first half", but the sections run in both halves, the second-half ones first.
    course("15.286", [{ kind: "Lecture", sections: [
      sec("TR10-11.30", [mt(["Tue", "Thu"], "10:00", "11:30")], "E51-145", { date: "Begins Mar 29", half: "H2" }),
      sec("MW1-2.30", [mt(["Mon", "Wed"], "13:00", "14:30")], "E51-151", { date: "Begins Mar 29", half: "H2" }),
      sec("TR10-11.30", [mt(["Tue", "Thu"], "10:00", "11:30")], "E51-145", { date: "Ends Mar 12", half: "H1" }),
      sec("MW1-2.30", [mt(["Mon", "Wed"], "13:00", "14:30")], "E51-151", { date: "Ends Mar 12", half: "H1" })] }], { half: "H1" }),
    course("15.THG", null),
  ],
};
const cat = Catalog.load(db, { today: new Date(2026, 11, 1) });
const item = (number, extra = {}) => ({ id: "i-" + number, course: number, number, title: number, term: T, ...extra });
const week = (...items) => Calendar.layout(items, cat, T);
const blocksOf = (res, number) => res.blocks.filter(b => b.number === number).map(b => `${b.label} ${b.day} ${b.start}-${b.end} ${b.room}`);

test("a component shows its first section by default, and the one the student chose by code", () => {
  const first = week(item("15.401"));
  assert.deepEqual(blocksOf(first, "15.401"), ["Lec Tue 600-690 E62-233", "Lec Thu 600-690 E62-233", "Rec Fri 600-660 E51-145"]);
  const [lec, rec] = first.courses[0].components;
  assert.deepEqual(lec.options.map(o => o.label), ["TR 10–11:30, E62-233", "TR 1–2:30, E51-395", "MW 10–11:30, E52-164"]);
  assert.deepEqual([lec.chosen, lec.missing, rec.options.length], ["TR10-11.30", null, 1]);

  const chosen = week(item("15.401", { sections: { Lecture: "MW10-11.30" } }));
  assert.deepEqual(blocksOf(chosen, "15.401"), ["Lec Mon 600-690 E52-164", "Lec Wed 600-690 E52-164", "Rec Fri 600-660 E51-145"]);
  assert.equal(chosen.courses[0].components[0].chosen, "MW10-11.30");
});

test("a saved section MIT no longer lists falls back to the default, and says so", () => {
  const res = week(item("15.401", { sections: { Lecture: "MW2.30-4" } }));
  const lec = res.courses[0].components[0];
  assert.deepEqual([lec.chosen, lec.missing], ["TR10-11.30", "MW2.30-4"]);
  assert.deepEqual(blocksOf(res, "15.401").slice(0, 2), ["Lec Tue 600-690 E62-233", "Lec Thu 600-690 E62-233"]);
});

test("overlapping courses are a conflict, listed once with every day they clash", () => {
  const res = week(item("15.401"), item("6.7900"));
  assert.deepEqual(res.conflicts.map(c => c.text), ["15.401 Lec overlaps 6.7900 Lec, Tue/Thu 10:00–11:30"]);
  assert.deepEqual(res.blocks.filter(b => b.conflict).map(b => `${b.number} ${b.day}`).sort(),
    ["15.401 Thu", "15.401 Tue", "6.7900 Thu", "6.7900 Tue"]);
  // Side by side in the grid: two lanes where they overlap.
  assert.deepEqual(res.blocks.filter(b => b.day === "Tue").map(b => [b.lane, b.lanes]), [[0, 2], [1, 2]]);
  // Choosing another section clears it.
  assert.deepEqual(week(item("15.401", { sections: { Lecture: "TR1-2.30" } }), item("6.7900")).conflicts, []);
});

test("half-term courses in different halves don't conflict; a full-term course clashes with both", () => {
  const res = week(item("15.014"), item("15.005"));
  assert.deepEqual(res.conflicts, []);
  assert.deepEqual(res.blocks.filter(b => b.day === "Mon").map(b => [b.number, b.half]), [["15.014", "H1"], ["15.005", "H2"]]);
  // A full-term course in that slot clashes with both.
  const full = week(item("15.014"), item("15.005"), item("15.401", { sections: { Lecture: "MW10-11.30" } }));
  assert.deepEqual(full.conflicts.map(c => c.text), ["15.014 Lec overlaps 15.401 Lec, Mon/Wed 10:00–11:30",
    "15.005 Lec overlaps 15.401 Lec, Mon/Wed 10:00–11:30"]);
});

test("courses without meeting times are listed, not drawn; the grid fits the courses shown", () => {
  const res = week(item("15.401"), item("15.S04"), item("15.THG"), { id: "ph", course: null, number: "", title: "MBA Elective placeholder", term: T },
    item("6.7900", { term: "Fall 2027" }));
  assert.deepEqual(res.untimed.map(u => [u.number, u.note]), [["15.S04", "TBA"], ["15.THG", ""], ["TBD", ""]]);
  assert.deepEqual(res.courses.map(c => c.number), ["15.401"]);   // other terms aren't shown
  assert.deepEqual([res.days, res.from, res.to], [["Mon", "Tue", "Wed", "Thu", "Fri"], 480, 1080]);
});

test("blocks carry the course title from the plan item, a custom title included", () => {
  const res = week(item("15.401", { title: "Finance Theory I" }), item("6.7900", { title: "My own name for it" }));
  assert.deepEqual([...new Set(res.blocks.map(b => `${b.number} ${b.title}`))], ["15.401 Finance Theory I", "6.7900 My own name for it"]);
  // A custom course has no catalog schedule: listed with its own title, never drawn.
  const custom = week({ id: "c1", course: null, number: "9.99", title: "Cross-registered at Harvard", term: T });
  assert.deepEqual([custom.blocks, custom.untimed.map(u => u.title)], [[], ["Cross-registered at Harvard"]]);
});

test("a half-term course offered in both halves: H1 / H2 until a section is picked", () => {
  const half = it => Calendar.halfOf(it, cat, T);
  // No choice: both halves on offer, undecided; the default section is in the header's half.
  const none = item("15.286");
  assert.deepEqual(half(none), { half: null, choices: ["H1", "H2"], effective: "H1" });
  assert.equal(Calendar.sectionsOf(none, cat, T)[0].section.date, "Ends Mar 12");
  assert.deepEqual(blocksOf(week(none), "15.286").slice(0, 1), ["Lec Tue 600-690 E51-145"]);
  assert.deepEqual([...new Set(week(none).blocks.map(b => b.half))], ["H1"]);   // Schedule agrees with the Plan
  // Picking a second-half section: H2 everywhere.
  const h2 = item("15.286", { sections: { Lecture: "MW1-2.30 (Begins Mar 29)" } });
  assert.deepEqual(half(h2), { half: "H2", choices: ["H1", "H2"], effective: "H2" });
  assert.deepEqual(week(h2).blocks.map(b => `${b.day} ${b.half}`), ["Mon H2", "Wed H2"]);
  // A normal half-term course and a full-term course are unchanged.
  assert.deepEqual(half(item("15.014")), { half: "H1", choices: ["H1"], effective: "H1" });
  assert.deepEqual(half(item("15.401")), { half: null, choices: [], effective: null });
  assert.equal(Calendar.sectionsOf(item("15.401"), cat, T)[0].section.code, "TR10-11.30");   // first, as before
});

test("a section key names a section uniquely: its code, plus its own dates", () => {
  assert.equal(Calendar.sectionKey(sec("TR10-11.30", [], "E51-145", { date: "Begins Mar 29" })), "TR10-11.30 (Begins Mar 29)");
  assert.equal(Calendar.sectionKey(sec("F2", [], null)), "F2");
});

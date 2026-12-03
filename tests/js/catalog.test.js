// Catalog: db.js lookups, term status and Browse rows, on a small db.js-shaped fixture.
const test = require("node:test");
const assert = require("node:assert/strict");
const Catalog = require("../../app/catalog.js");

const units = total => ({ raw: total == null ? null : `${total / 3}-0-${(2 * total) / 3}`, total, kind: total == null ? "arranged" : "fixed" });
const off = (status, total = 12, extra = {}) => ({ status, units: units(total), first_seen: "2026-10-28", last_seen: "2026-11-02", ...extra });
const db = {
  meta: { updated: "2026-11-02", current_term: "Fall 2026", academic_year: "2026-2027", aags_departments: ["Course 6 — EECS"],
    terms: ["Fall 2026", "IAP 2027", "Spring 2027", "Summer 2027", "Fall 2027", "IAP 2028", "Spring 2028", "Summer 2028"] },
  courses: [
    { id: "6.5060", number: "6.5060", kind: "regular", title: "Algorithm Engineering", department: "Course 6 — EECS",
      designations: { aags: { value: "Approved-Offered" } }, prereq_numbers: ["6.1220"],
      evals: { hours_in: 3, hours_out: 7, responses: 20, term: "Fall 2025", instructor: null, instructor_match: true },
      offerings: { "Fall 2026": off("listed", 12, { instructor: "J. Shun", schedule_summary: "MW 1-2:30" }), "Fall 2027": off("expected") } },
    { id: "6.1220", number: "6.1220", kind: "regular", title: "Design and Analysis of Algorithms", department: "Course 6 — EECS",
      offerings: { "Spring 2027": off("listed"), "Spring 2028": off("unverified") } },
    { id: "6.5130", number: "6.5130", kind: "regular", title: "Not offered this year", department: "Course 6 — EECS",
      offerings: { "Fall 2026": off("not_offered"), "Fall 2027": off("not_offered") } },
    { id: "15.007", number: "15.007", kind: "regular", title: "Dropped", department: "Course 15 — Management",
      offerings: { "IAP 2027": off("removed", 6, { last_seen: "2026-10-30" }) } },
    { id: "15.005", number: "15.005", kind: "regular", title: "Half term", department: "Course 15 — Management",
      offerings: { "Spring 2027": off("listed", 6, { half: "H2" }) } },
    { id: "15.S04~generative-ai-lab", number: "15.S04", kind: "special", title: "Generative AI Lab", department: "Course 15 — Management",
      designations: { design: { value: "approved" }, action_learning: { code: "GENAI-LAB", name: "Generative AI Lab", term: "Spring" } },
      offerings: { "Spring 2027": off("listed", null) } },
    { id: "15.S04~special-seminar-in-management", number: "15.S04", kind: "special", title: "Special Seminar in Management",
      department: "Course 15 — Management", offerings: { "Fall 2026": off("listed", 9) } },
  ],
};
// "Now" comes from the date, never from meta.current_term (the catalog's term); tests pass it.
const day = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const NOV2 = { today: day("2026-11-02") };
const cat = Catalog.load(db, NOV2);

test("term order: IAP, Spring, Summer, Fall within a year", () => {
  const ts = ["Fall 2027", "IAP 2027", "Summer 2026", "Spring 2027", "Fall 2026"];
  assert.deepEqual([...ts].sort((a, b) => Catalog.termKey(a) - Catalog.termKey(b)),
    ["Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027", "Fall 2027"]);
});

test("status in every kind of term", () => {
  const code = (id, t) => cat.status(id, t).code;
  assert.equal(code("6.5060", "Summer 2026"), "no_record");      // before tracking began
  assert.equal(code("6.5060", "Fall 2028"), "not_projected");    // beyond the catalog
  assert.equal(code("6.5060", "Fall 2026"), "listed");
  assert.equal(code("6.5060", "Spring 2027"), "not_listed");
  assert.equal(code("6.5060", "Fall 2027"), "expected");
  assert.equal(code("6.1220", "Spring 2028"), "unverified");
  assert.equal(code("6.5130", "Fall 2027"), "not_offered");
  assert.equal(code("15.007", "IAP 2027"), "removed");
  assert.equal(cat.status("6.5060", "Fall 2026").symbol, "✓");
  for (const k of Object.keys(Catalog.LEGEND)) assert.ok(Catalog.LEGEND[k].tip && Catalog.LEGEND[k].label, k);
});

test("students see four marks; a term with no schedule data gets none", () => {
  const sym = code => Catalog.LEGEND[code].symbol;
  assert.deepEqual([...new Set(Object.keys(Catalog.LEGEND).map(sym))].sort(), ["", "?", "~", "✓", "✕"].sort());
  for (const c of ["not_offered", "removed", "not_listed", "didnt_run"]) assert.equal(Catalog.LEGEND[c].label, "Not offered", c);
  assert.equal(sym("no_record"), "");
  assert.equal(sym("not_projected"), "");
  assert.equal(cat.coverage("Summer 2026"), "before");
  assert.equal(cat.coverage("Fall 2026"), null);
  assert.equal(cat.coverage("Summer 2028"), null);
  assert.equal(cat.coverage("Fall 2028"), "after");
});

test("past terms inside tracking: ran or didn't run, and only courses that ran can be added", () => {
  const later = Catalog.load(db, { today: day("2027-03-01") });   // Spring 2027
  assert.equal(later.status("6.5060", "Fall 2026").code, "ran");
  assert.equal(later.status("6.1220", "Fall 2026").code, "didnt_run");
  assert.equal(later.addable("6.1220", "Fall 2026"), false);
  assert.equal(later.addable("6.1220", "Summer 2026"), true);   // before tracking: anything
  assert.equal(later.isPastTracked("Fall 2026"), true);
  assert.equal(later.isPastTracked("Summer 2026"), false);
  assert.deepEqual(["Summer 2026", "Fall 2026", "Summer 2028", "Fall 2028"].map(cat.tracked), [false, true, true, false]);
});

test("a special subject's number resolves to the topic running that term", () => {
  assert.equal(cat.resolve("15.S04", "Spring 2027"), "15.S04~generative-ai-lab");
  assert.equal(cat.resolve("15.S04", "Fall 2026"), "15.S04~special-seminar-in-management");
  assert.equal(cat.resolve("6.5060", "Spring 2027"), "6.5060");
  assert.equal(cat.resolve("99.999", "Fall 2026"), null);
});

test("what the rules read about a course", () => {
  // On the AAGS list: "Approved" (this fixture holds an older stored value, which reads the same).
  assert.deepEqual(cat.info("6.5060"), { aags: "Approved", design: null, department: "Course 6 — EECS", kind: "regular", same_as: [] });
  assert.equal(cat.info("6.1220").aags, "Not approved");          // AAGS department, not on the list
  assert.equal(cat.info("15.005").aags, "N/A");                    // not a department the list covers
  assert.equal(cat.info("15.S04~generative-ai-lab").design, "approved");
});

test("Browse rows come from the current or next offering", () => {
  const r = cat.row(cat.get("6.5060"));
  assert.deepEqual([r.units_total, r.eval_hours_out, r.prereqs[0].name], [12, 7, "Design and Analysis of Algorithms"]);
  assert.deepEqual(cat.byTerm(r, [], "instructor"), [{ term: null, value: "J. Shun" }]);   // no plan terms: reference offering
  assert.deepEqual(cat.byTerm(cat.row(cat.get("15.005")), [], "half"), [{ term: null, value: "H2" }]);
  const lab = cat.row(cat.get("15.S04~generative-ai-lab"));
  assert.deepEqual([lab.units_raw, lab.units_total, lab.action_learning, lab.design_approved], ["arranged", null, "GENAI-LAB", "approved"]);
});

test("titles and offerings by term", () => {
  assert.equal(cat.title("6.5060", "Fall 2027"), "Algorithm Engineering");
  assert.equal(cat.offering("15.005", "Spring 2027").half, "H2");
  assert.equal(cat.offering("6.5060", "Spring 2027").status, "listed");   // no offering then: reference one
  assert.equal(cat.get("nope"), null);
});

test("an AAGS designation from the EECS Subject Updates reads Approved, with its source", () => {
  const db2 = JSON.parse(JSON.stringify(db));
  db2.courses.push({ id: "6.S978~engineering-ai", number: "6.S978", kind: "special", title: "Engineering AI", department: "Course 6 — EECS",
    designations: { aags: { value: "Approved", source: "EECS subject updates", scope: "Fall 2026", text: "AUS, AAGS in Computer Systems" } },
    offerings: { "Fall 2026": off("listed") } });
  const c2 = Catalog.load(db2, NOV2);
  const r = c2.row(c2.get("6.S978~engineering-ai"));
  assert.deepEqual([r.aags, r.aags_source], ["Approved", 'EECS subject updates, Fall 2026: "AUS, AAGS in Computer Systems"']);
  assert.equal(c2.row(c2.get("6.5060")).aags_source, "On the EECS AAGS list");
  assert.equal(c2.row(c2.get("6.1220")).aags_source, null);
  assert.deepEqual(Catalog.AAGS_FILTER.map(([, label]) => label), ["AAGS approved", "Not approved"]);
  assert.equal(c2.info("6.S978~engineering-ai").aags, "Approved");           // the rules count it
});

test("Term scope: your remaining terms by default; 'all' or the term itself shows the rest", () => {
  const db2 = JSON.parse(JSON.stringify(db));
  db2.meta.current_term = "IAP 2027";                     // MIT's catalog after the flip
  db2.courses.push({ id: "6.S978~engineering-ai", number: "6.S978", kind: "special", title: "Engineering AI",
    department: "Course 6 — EECS", offerings: { "Fall 2026": off("listed") } },
    { id: "15.010", number: "15.010", kind: "regular", title: "Economic Analysis", department: "Course 15 — Management",
      offerings: { "Fall 2027": off("expected") } });
  const c2 = Catalog.load(db2, { today: day("2027-01-05") }), row = id => c2.row(c2.get(id));
  // Class of 2027 in January: IAP and Spring 2027 remain.
  const class27 = ["Summer 2025", "Fall 2025", "IAP 2026", "Spring 2026", "Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027"];
  const eco = row("15.010");
  assert.equal(c2.inScope(eco, "", class27), false);       // only in Fall 2027: after the plan ends
  assert.equal(c2.inScope(eco, "all", class27), true);
  assert.equal(c2.inScope(eco, "Fall 2027", class27), true);
  const past = row("6.S978~engineering-ai");
  assert.equal(c2.termsSummary(past, class27).reason, "Last offered Fall 2026");
  assert.equal(c2.inScope(past, "", class27), false);
  assert.equal(c2.inScope(past, "all", class27), true);
  assert.equal(c2.inScope(past, "Fall 2026", class27), true);
  assert.equal(c2.inScope(past, "Spring 2027", class27), false);
  assert.equal(c2.inScope(row("6.1220"), "", class27), true);   // Spring 2027 listed: a chip
});

test("Your terms: chips for the student's remaining terms, or why there are none", () => {
  const db2 = JSON.parse(JSON.stringify(db));
  db2.courses.push({ id: "15.010", number: "15.010", kind: "regular", title: "Economic Analysis", department: "Course 15 — Management",
    offerings: { "Fall 2027": off("expected") } });
  const c2 = Catalog.load(db2, NOV2), s = (id, terms) => c2.termsSummary(c2.row(c2.get(id)), terms);
  // Class of 2027, current term Fall 2026: Summer 2025 .. Spring 2027, of which Fall 2026 on remain.
  const class27 = ["Summer 2025", "Fall 2025", "IAP 2026", "Spring 2026", "Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027"];
  assert.deepEqual(c2.remaining(class27), ["Fall 2026", "IAP 2027", "Spring 2027"]);
  const alg = s("6.5060", class27);
  assert.deepEqual([alg.chips.map(x => x.term + " " + x.badge.symbol), alg.reason, alg.first], [["Fall 2026 ✓"], "", "Fall 2026"]);
  assert.deepEqual(s("15.010", class27), { chips: [], reason: "Next offered Fall 2027", first: "Fall 2027" });
  assert.deepEqual(s("6.5130", class27), { chips: [], reason: "Not offered 2026–27", first: null });
  assert.deepEqual(s("15.007", class27).reason, "No longer listed since 2026-10-30");
  // Class of 2028 reaches Fall 2027, so the same course gets a chip.
  const class28 = ["Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027", "Summer 2027", "Fall 2027", "IAP 2028", "Spring 2028"];
  assert.deepEqual(s("15.010", class28).chips.map(x => x.term + " " + x.badge.symbol), ["Fall 2027 ~"]);
  assert.deepEqual(s("15.010", []).reason, "Next offered Fall 2027");          // nothing left: next from now
});

test("instructors and schedules per Your-terms term, collapsed when they agree", () => {
  const db2 = JSON.parse(JSON.stringify(db));
  db2.courses.push(
    { id: "15.071", number: "15.071", kind: "regular", title: "The Analytics Edge", department: "Course 15 — Management",
      offerings: { "Fall 2026": off("listed", 12, { instructor: "A. Jacquillat", schedule_summary: "Lecture: Mon/Wed 08:30–10:00" }),
                   "Spring 2027": off("listed", 12, { instructor: "N. Golrezaei, S. Gupta, R. Ramakrishnan", schedule_summary: "Lecture: Tue/Thu 13:00–14:30" }),
                   "Fall 2027": off("expected") } },
    { id: "15.618", number: "15.618", kind: "regular", title: "Same teacher", department: "Course 15 — Management",
      offerings: { "Fall 2026": off("listed", 6, { instructor: "J. Doe", schedule_summary: "Lecture: Wed 17:30–19:00" }),
                   "Spring 2027": off("listed", 6, { instructor: "J. Doe", schedule_summary: "Lecture: Mon/Wed 16:00–17:30", half: "H2" }) } },
    { id: "15.010", number: "15.010", kind: "regular", title: "Economic Analysis", department: "Course 15 — Management",
      offerings: { "Fall 2027": off("listed", 12, { instructor: "R. Later" }), "Fall 2028": off("expected") } });
  const c2 = Catalog.load(db2, { today: day("2026-12-01") }), row = id => c2.row(c2.get(id));
  // Class of 2027 on Dec 1, 2026: Fall 2026, IAP 2027 and Spring 2027 remain.
  const class27 = ["Summer 2025", "Fall 2025", "IAP 2026", "Spring 2026", "Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027"];
  const ae = row("15.071");
  assert.deepEqual(c2.byTerm(ae, class27, "instructor"), [{ term: "Fall 2026", value: "A. Jacquillat" },
    { term: "Spring 2027", value: "N. Golrezaei, S. Gupta, R. Ramakrishnan" }]);
  assert.deepEqual(c2.byTerm(ae, class27, "schedule_summary").map(e => Catalog.shortTerm(e.term)), ["F26", "S27"]);
  assert.ok(ae.search.includes("golrezaei") && ae.search.includes("jacquillat"));
  // The same instructor every term: one entry, no label. Its schedule and half-term differ.
  const same = row("15.618");
  assert.deepEqual(c2.byTerm(same, class27, "instructor"), [{ term: null, value: "J. Doe" }]);
  assert.deepEqual(c2.byTerm(same, class27, "half"), [{ term: "Fall 2026", value: "" }, { term: "Spring 2027", value: "H2" }]);
  // No listed term among the student's remaining ones: the reference offering, as before.
  assert.deepEqual(c2.byTerm(row("15.010"), class27, "instructor"), [{ term: null, value: "R. Later" }]);
  // The search text has every term's instructor, shown or not: with only Fall 2026 left, the
  // column shows Jacquillat alone, and searching Golrezaei still finds the course.
  assert.deepEqual(c2.byTerm(ae, ["Fall 2026"], "instructor"), [{ term: null, value: "A. Jacquillat" }]);
  assert.ok(ae.search.includes("golrezaei"));
});

test("departments and course numbers sort in MIT order, not as text", () => {
  const depts = ["Common Ground — other depts", "Course 21M — Music", "Course 15 — Management", "Course 2 — MechE",
    "Course 18 — Mathematics", "Course 14 — Economics", "Course 6 — EECS", "Course 16 — Aero/Astro"];
  assert.deepEqual([...depts].sort(Catalog.mitCompare), ["Course 2 — MechE", "Course 6 — EECS", "Course 14 — Economics",
    "Course 15 — Management", "Course 16 — Aero/Astro", "Course 18 — Mathematics", "Course 21M — Music", "Common Ground — other depts"]);
  const nums = ["21M.301", "15.S12", "6.C51", "15.401", "2.001", "14.01", "6.100A", "6.1010", "15.990"];
  assert.deepEqual([...nums].sort(Catalog.mitCompare), ["2.001", "6.100A", "6.1010", "6.C51", "14.01", "15.401", "15.990", "15.S12", "21M.301"]);
  assert.deepEqual(["21W.1", "21M.1", "21A.1"].sort(Catalog.mitCompare), ["21A.1", "21M.1", "21W.1"]);
});

test("the current term comes from the date, by MIT's calendar", () => {
  const on = s => Catalog.termOn(day(s));
  assert.deepEqual(["2026-11-25", "2026-12-31", "2027-01-05", "2027-02-01", "2027-06-01", "2027-09-01"].map(on),
    ["Fall 2026", "Fall 2026", "IAP 2027", "Spring 2027", "Summer 2027", "Fall 2027"]);
  assert.equal(Catalog.load(db, { today: day("2026-11-25") }).currentTerm, "Fall 2026");
});

test("after MIT's catalog flips to IAP/Spring, Fall is still now until January", () => {
  const db2 = JSON.parse(JSON.stringify(db));
  db2.meta.current_term = "IAP 2027";                     // what MIT's catalog says from Nov 23
  db2.courses.push({ id: "6.S978~engineering-ai", number: "6.S978", kind: "special", title: "Engineering AI",
    department: "Course 6 — EECS", offerings: { "Fall 2026": off("listed") } });
  const class27 = ["Summer 2025", "Fall 2025", "IAP 2026", "Spring 2026", "Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027"];
  const id = "6.S978~engineering-ai";
  const nov = Catalog.load(db2, { today: day("2026-11-25") }), r = nov.row(nov.get(id));
  assert.equal(nov.inScope(r, "", class27), true);
  assert.equal(nov.status(id, "Fall 2026").code, "listed");
  assert.equal(nov.isPastTracked("Fall 2026"), false);
  assert.deepEqual(nov.remaining(class27), ["Fall 2026", "IAP 2027", "Spring 2027"]);
  const jan = Catalog.load(db2, { today: day("2027-01-05") }), rj = jan.row(jan.get(id));
  assert.equal(jan.isPastTracked("Fall 2026"), true);
  assert.equal(jan.inScope(rj, "", class27), false);
  assert.equal(jan.termsSummary(rj, class27).reason, "Last offered Fall 2026");
  assert.equal(jan.status(id, "Fall 2026").code, "ran");
});

test("a special subject's title tooltip lists the sources that confirm each term", () => {
  const withSources = JSON.parse(JSON.stringify(db));
  const off = (sources) => ({ status: "listed", sources, units: { raw: "3-0-9", total: 12, kind: "fixed" } });
  withSources.courses.push(
    { id: "6.S985~modeling-multimodal-approaches", number: "6.S985", kind: "special",
      title: "Modeling: Multimodal Approaches", offerings: { "Spring 2027": off(["websis", "wtw"]) } },
    { id: "6.S898~spring-2027", number: "6.S898", kind: "special",
      title: "Special Subject in Computer Science", offerings: { "Spring 2027": off(["websis"]) } },
    { id: "6.S978~engineering-ai", number: "6.S978", kind: "special", title: "Engineering AI",
      offerings: { "Fall 2026": off(["eecs_updates", "wtw"]), "Spring 2027": off(["websis", "eecs_updates", "wtw", "action_learning"]) } });
  const c = Catalog.load(withSources, { today: new Date(2026, 10, 2) });
  assert.equal(c.sourcesNote("6.S985~modeling-multimodal-approaches"), "Spring 2027: WebSIS · Who's Teaching What");
  assert.equal(c.sourcesNote("6.S898~spring-2027"), "Spring 2027: WebSIS only");
  assert.equal(c.sourcesNote("6.S978~engineering-ai"),
    "Fall 2026: EECS subject updates · Who's Teaching What\nSpring 2027: WebSIS · EECS subject updates · Who's Teaching What · Action Learning booklet");
  assert.equal(c.sourcesNote("6.S978~engineering-ai", "Fall 2026"), "Fall 2026: EECS subject updates · Who's Teaching What");
  assert.equal(c.row(c.get("6.S898~spring-2027")).sources_note, "Spring 2027: WebSIS only");
  // Only special subjects get one.
  assert.equal(c.sourcesNote("6.5060"), "");
  assert.equal(c.row(c.get("6.5060")).sources_note, "");
});

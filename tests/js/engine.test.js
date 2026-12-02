// Golden tests: the engine, reading programs/*.json, must reproduce what the app showed before the
// rules moved out of code (tests/js/golden/, captured from the live app on 2026-11-02).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Engine = require("../../app/engine.js");

const ROOT = path.join(__dirname, "..", "..");
const GOLDEN = path.join(__dirname, "golden");
const readJson = p => JSON.parse(fs.readFileSync(p, "utf8"));
const program = Engine.resolve(readJson(path.join(ROOT, "programs/lgo.json")), readJson(path.join(ROOT, "programs/eecs.json")));
// Course facts come from a frozen db.js subset, read through catalog.js as the app does.
const Catalog = require("../../app/catalog.js");
const cat = Catalog.load(readJson(path.join(GOLDEN, "db.json")), { today: new Date(2026, 10, 2) });   // captured Nov 2, 2026
const info = key => cat.get(key) ? cat.info(key) : {};
const known = cat.courses.map(c => c.number);   // lets notes name a list's current members

// The fields the app shows, in the shape the fixtures recorded them.
const shown = r => ({ id: r.id, n: r.value, courses: r.courses, target: r.target, met: r.met,
  info: r.counted && r.counted.length ? ["Counted: " + r.counted.join(", ")] : [], notes: r.notes });

const goldens = fs.readdirSync(GOLDEN).filter(f => /^[a-z]\d*_\w+\.json$/.test(f));

test("there are golden plans", () => assert.ok(goldens.length >= 9));

for (const file of goldens) {
  const g = readJson(path.join(GOLDEN, file));
  test(`golden ${file}: ${g.description}`, () => {
    const res = Engine.evaluate(program, g.plan, info, g.targets, known);
    assert.deepEqual(res.requirements.map(shown), g.expected.requirements);
    for (const t of g.expected.terms) {
      const got = res.terms[t.term] || { units: 0, over: false };
      assert.deepEqual({ term: t.term, units: got.units, over: got.over }, t);
    }
  });
}

test("term labels follow the start year", () => {
  assert.deepEqual(Engine.termLabels(program, 2026),
    ["Summer 2026", "Fall 2026", "IAP 2027", "Spring 2027", "Summer 2027", "Fall 2027", "IAP 2028", "Spring 2028"]);
  assert.equal(Engine.termLabels(program, 2027)[0], "Summer 2027");
});

test("every course gets the same default category as before", () => {
  const rows = readJson(path.join(GOLDEN, "classify.json")).courses;
  const wrong = [];
  for (const [number, department, expected] of rows) {
    const got = Engine.classify(program, number, n => n === number ? { department } : {});
    // Designations don't affect default categories, so the department alone reproduces them.
    if ((got[0] || null) !== expected) wrong.push(`${number}: ${got[0] || "none"}, expected ${expected || "none"}`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(rows.length > 700);
});

test("targets the user didn't change come from the program", () => {
  const res = Engine.evaluate(program, [], info, {});
  const byId = Object.fromEntries(res.requirements.map(r => [r.id, r.target]));
  assert.equal(byId.mba_total, 157);
  assert.equal(byId.python, 1);
  assert.equal(Engine.evaluate(program, [], info, { mba_total: 150 }).requirements.find(r => r.id === "mba_total").target, 150);
});

test("a special subject counts toward AAGS only when the student claims it, with a note", () => {
  const it = (id, number, units, extra = {}) => ({ id, number, title: number, units, tags: ["Eng Elective"], term: "Fall 2026", audit: false, ...extra });
  const items = [it("a", "6.5060", 12), it("b", "6.5080", 12), it("c", "6.S978", 12)];
  const aags = items => Engine.evaluate(program, items, info).requirements.find(r => r.id === "aags");
  const before = aags(items);
  assert.deepEqual([before.value, before.courses, before.counted, before.notes], [24, 2, ["6.5060", "6.5080"], []]);
  const after = aags([...items.slice(0, 2), it("c", "6.S978", 12, { claims: ["aags"] })]);
  assert.deepEqual([after.value, after.courses, after.met], [36, 3, true]);
  assert.equal(after.notes.length, 1);
  assert.match(after.notes[0], /^Counted toward AAGS on your own call: 6\.S978\./);
  // Claiming an already-approved course changes nothing and adds no note.
  const approved = aags([it("a", "6.5060", 12, { claims: ["aags"] })]);
  assert.deepEqual([approved.value, approved.notes], [12, []]);
});

test("a course the EECS Subject Updates approve counts toward AAGS without a claim", () => {
  const db = readJson(path.join(GOLDEN, "db.json"));
  db.courses.push({ id: "6.S978~engineering-ai", number: "6.S978", kind: "special", title: "Engineering AI",
    department: "Course 6 — EECS", offerings: { "Fall 2026": { status: "listed", units: { total: 12 } } },
    designations: { aags: { value: "Approved", source: "EECS subject updates", scope: "Fall 2026",
      text: "AUS, AAGS in Computer Systems and Artificial Intelligence" } } });
  const cat2 = Catalog.load(db, { today: new Date(2026, 10, 2) });
  const it = (id, number) => ({ id, course: cat2.resolve(number, "Fall 2026"), number, title: number, units: 12,
    tags: ["Eng Elective"], term: "Fall 2026", audit: false });
  const res = Engine.evaluate(program, [it("a", "6.5060"), it("b", "6.5080"), it("c", "6.S978")],
    key => cat2.get(key) ? cat2.info(key) : {}).requirements.find(r => r.id === "aags");
  assert.deepEqual([res.value, res.courses, res.met, res.notes], [36, 3, true, []]);
  assert.ok(res.counted.includes("6.S978"));
});

test("a claimable list offers its claim only to the courses it names, minus those already on it", () => {
  // EECS: special subjects not on the AAGS list, as before the rule moved into the program file.
  const kinds = { "6.S978": { kind: "special" }, "6.S979": { kind: "special", aags: "Approved" }, "6.1220": { kind: "regular" } };
  const can = n => Engine.canClaim(program, "aags", n, () => kinds[n]);
  assert.deepEqual(["6.S978", "6.S979", "6.1220"].map(can), [true, false, false]);
  assert.equal(Engine.canClaim(program, "c51_modules", "6.S978", () => kinds["6.S978"]), false);   // not claimable
});

test("from_set: a per-course unit minimum, and a list leaving out cross-listings", () => {
  const p = { ...program, lists: { ...program.lists,
      c2: { pattern: "^2\\.", not_same_as: "^15\\.", claimable: "c2_all", claim_label: "C2", claim_note: "Yours: {courses}." },
      c2_all: { pattern: "^2\\." } },
    requirements: [{ id: "c2", group: "X", label: "C2", type: "from_set", pool: ["Eng Elective"], list: "c2",
      min_courses: 2, min_course_units: 12, min_units: 24 },
      { id: "rest", group: "X", label: "Rest", type: "sum", pool: ["Eng Elective"], exclude_claimed: "c2", min_units: 0 }] };
  const facts = { "2.907": { same_as: ["10.807", "15.371"] }, "2.29": { same_as: [] }, "2.140": {}, "2.S01": {} };
  const it = (id, number, units, extra = {}) => ({ id, number, title: number, units, tags: ["Eng Elective"], term: "Fall 2026", audit: false, ...extra });
  const run = items => Object.fromEntries(Engine.evaluate(p, items, n => facts[n] || {}).requirements.map(r => [r.id, r]));
  // A 9u subject doesn't count toward C2 but stays an elective; 2.907 (= 15.371) isn't on the list.
  let res = run([it("a", "2.29", 12), it("b", "2.S01", 9), it("c", "2.907", 12)]);
  assert.deepEqual([res.c2.value, res.c2.courses, res.c2.met, res.c2.counted], [12, 1, false, ["2.29"]]);
  assert.deepEqual(res.rest.counted, ["2.S01", "2.907"]);
  assert.equal(Engine.canClaim(p, "c2", "2.907", () => facts["2.907"]), true);
  assert.equal(Engine.canClaim(p, "c2", "2.29", () => facts["2.29"]), false);    // already on it
  // Claimed, 2.907 counts, with the claim note.
  res = run([it("a", "2.29", 12), it("b", "2.S01", 9), it("c", "2.907", 12, { claims: ["c2"] })]);
  assert.deepEqual([res.c2.value, res.c2.met, res.c2.notes], [24, true, ["Yours: 2.907."]]);
  assert.deepEqual(res.rest.counted, ["2.S01"]);
});

test("Mechanical Engineering: three 12u Course 2 subjects, 12u of electives, 72u in all", () => {
  const meche = Engine.resolve(readJson(path.join(ROOT, "programs/lgo.json")), readJson(path.join(ROOT, "programs/meche.json")));
  const facts = { "2.907": { same_as: ["10.807", "15.371"] } };
  const infoOf = n => facts[n] || {};
  const it = (id, number, units, extra = {}) => ({ id, number, title: number, units, term: "Fall 2026", audit: false,
    tags: Engine.classify(meche, number, infoOf), ...extra });
  const run = items => Object.fromEntries(Engine.evaluate(meche, items, infoOf).requirements.map(r => [r.id, r]));
  const lgo = [it("r1", "15.066", 12), it("r2", "15.087", 12)];
  assert.deepEqual(lgo.map(x => x.tags), [["LGO Required Eng"], ["LGO Required Eng"]]);   // the shared rule matches first
  assert.deepEqual(it("x", "16.460", 12).tags, ["Eng Elective"]);

  let res = run([...lgo, it("a", "2.29", 12), it("b", "2.140", 12), it("c", "2.71", 12)]);
  assert.deepEqual([res.eng_lgo.value, res.eng_lgo.met], [24, true]);
  assert.deepEqual([res.meche_subjects.value, res.meche_subjects.courses, res.meche_subjects.met], [36, 3, true]);
  assert.deepEqual([res.meche_elec.value, res.meche_elec.met], [0, false]);
  assert.equal(res.aags, undefined);                                   // no AAGS for MechE

  // A 9u Course 2 subject doesn't count toward MechE Subjects but does as an elective.
  res = run([...lgo, it("a", "2.29", 12), it("b", "2.140", 12), it("c", "2.S01", 9)]);
  assert.deepEqual([res.meche_subjects.courses, res.meche_subjects.met, res.meche_elec.value], [2, false, 9]);
  // 2.907 (= 15.371) doesn't count unless the student claims it (with the advisor's approval).
  res = run([...lgo, it("a", "2.29", 12), it("b", "2.140", 12), it("c", "2.907", 12)]);
  assert.deepEqual([res.meche_subjects.courses, res.meche_subjects.met], [2, false]);
  assert.equal(Engine.canClaim(meche, "meche_subjects", "2.907", () => infoOf("2.907")), true);
  res = run([...lgo, it("a", "2.29", 12), it("b", "2.140", 12), it("c", "2.907", 12, { claims: ["meche_subjects"] })]);
  assert.equal(res.meche_subjects.met, true);
  assert.match(res.meche_subjects.notes[0], /^Counted as a MechE subject on your own call: 2\.907\./);

  // 12u of Course 16 meets the electives; the total is 72.
  res = run([...lgo, it("a", "2.29", 12), it("b", "2.140", 12), it("c", "2.71", 12), it("d", "16.460", 12)]);
  assert.deepEqual([res.meche_elec.value, res.meche_elec.met], [12, true]);
  assert.deepEqual([res.meche_total.value, res.meche_total.target, res.meche_total.met], [72, 72, true]);
  assert.deepEqual([...new Set(Engine.evaluate(meche, [], infoOf).requirements.filter(r => /^(eng_lgo|meche)/.test(r.id)).map(r => r.group))],
    ["Mechanical Engineering"]);
});

test("listMembers names a list's current members in catalog order", () => {
  const nums = ["SCM.C51", "6.C51", "15.C51", "6.C511", "2.C51", "1.C53", "15.C51"];
  assert.deepEqual(Engine.listMembers(program, "c51_modules", nums, info), ["2.C51", "6.C511", "15.C51", "SCM.C51"]);
  assert.deepEqual(Engine.listMembers(program, "c51_modules", [], info), []);
});

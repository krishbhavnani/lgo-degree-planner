// Course data from db.js (courses x term offerings): lookups, a course's status in a given term,
// the term badges, and the fields Browse shows. Pure (no DOM), so node tests load it too.
//
//   const cat = Catalog.load(window.COURSE_DB)       ({today} for tests; default: the clock)
//   cat.currentTerm / cat.today   the term students are in today ("now" everywhere in the app)
//   cat.get(id) / cat.byNumber(number) / cat.resolve(number, term)
//   cat.info(id)            {aags, design, department, kind, same_as}  (what the degree rules read)
//   cat.offering(id, term)  that term's offering, or the course's reference offering
//   cat.status(id, term)    {code, symbol, label, tip}  (see LEGEND)
//   cat.coverage(term)      "before" | "after" | null   (why a term has no schedule data)
//   cat.row(course)         the flat fields Browse renders
//   cat.termsSummary(row, planTerms)  {chips, reason, first}: Browse's "Your terms"
//   cat.byTerm(row, planTerms, field)  [{term, value}]: an offering field (instructor, schedule,
//                           half-term) per Your-terms term, or one entry when they agree
//   cat.inScope(row, scope, planTerms)  Browse's Term filter: "" your remaining terms, "all", or one term
const Catalog = (() => {
  // Within a calendar year: IAP (January), Spring, Summer, Fall.
  const SEASONS = ["IAP", "Spring", "Summer", "Fall"];
  const termKey = t => { const [s, y] = String(t).split(" "); return +y * 4 + SEASONS.indexOf(s); };
  // MIT order for course numbers and departments ("21M.301" or "Course 21M — Music"): numbered
  // courses by number, then letter suffix (2, 6, 14, 15, 21A, 21M); anything else after them,
  // alphabetically. Within a course the part after the dot compares as text, which keeps MIT's
  // own order (6.100A, 6.1010, 6.1200, 6.C51; 15.9xx before 15.S12).
  function mitCompare(a, b) {
    const parse = s => { const m = /^(?:Course\s+)?(\d+)([A-Z]*)(?:\.(\S+))?/.exec(String(s));
      return m ? [0, +m[1], m[2], m[3] || ""] : [1, 0, "", String(s)]; };
    const x = parse(a), y = parse(b);
    for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  }
  // The term students are in on a date, by MIT's calendar: January is IAP, February-May Spring,
  // June-August Summer, September-December Fall. December counts as Fall: finals end in mid-
  // December and nothing is taken over the break, so no exact-date table is needed.
  const SEASON_BY_MONTH = ["IAP", "Spring", "Spring", "Spring", "Spring", "Summer", "Summer", "Summer",
    "Fall", "Fall", "Fall", "Fall"];
  const termOn = date => `${SEASON_BY_MONTH[date.getMonth()]} ${date.getFullYear()}`;
  // Academic year of a term: Fall 2026 .. Summer 2027 is "2026–27".
  // The short term label Browse's chips and per-term values use: "F26", "S27", "I27", "Su27".
  const SEASON_SHORT = { Fall: "F", IAP: "I", Spring: "S", Summer: "Su" };
  const shortTerm = t => { const [s, y] = t.split(" "); return (SEASON_SHORT[s] || s) + y.slice(2); };
  const ayOf = t => { const [s, y] = t.split(" "); const start = s === "Fall" ? +y : +y - 1; return `${start}–${String(start + 1).slice(2)}`; };

  // One set of badges for Browse, the add-course search and the plan. Students see four marks
  // (✓ ~ ? ✕); the codes stay distinct so the tooltip can say exactly why. A term with no
  // schedule data (before tracking began, or beyond the published catalog) gets no mark at all:
  // the plan says so once in the term's header instead of on every course.
  const LEGEND = {
    listed:      { symbol: "✓", label: "Offered", tip: "On MIT's schedule for this term." },
    ran:         { symbol: "✓", label: "Offered", tip: "Was offered this term." },
    expected:    { symbol: "~", label: "Likely offered", tip: "Usually offered this term; MIT hasn't posted the schedule yet." },
    unverified:  { symbol: "?", label: "Check with dept.", tip: "Offered irregularly; confirm with the department before counting on it." },
    not_offered: { symbol: "✕", label: "Not offered", tip: "MIT's catalog says it isn't offered this term." },
    removed:     { symbol: "✕", label: "Not offered", tip: "Was on this term's schedule, then removed from the catalog." },
    not_listed:  { symbol: "✕", label: "Not offered", tip: "Not on MIT's schedule for this term." },
    didnt_run:   { symbol: "✕", label: "Not offered", tip: "Wasn't offered this term, so it can't be added here." },
    no_record:   { symbol: "", label: "No data", tip: "No schedule data this far back: any course can be planned here." },
    not_projected: { symbol: "", label: "No data", tip: "MIT hasn't published schedules this far ahead." },
  };
  const badge = code => ({ code, ...LEGEND[code] });
  // Browse's AAGS filter: the labels aagsLabel gives an AAGS department's courses.
  const AAGS_FILTER = [["Approved", "AAGS approved"], ["Not approved", "Not approved"]];
  const AVAILABLE = new Set(["listed", "expected", "unverified"]);
  // The pipeline's names for the sources that confirm a special subject's offering.
  const SOURCE_LABELS = { websis: "WebSIS", eecs_updates: "EECS subject updates",
    wtw: "Who's Teaching What", action_learning: "Action Learning booklet" };

  // `today` sets "now". meta.current_term is a different thing: the term MIT's online catalog
  // describes, which flips weeks before that term starts (to "IAP/Spring 2027" on Nov 23, 2026,
  // while Fall classes run to mid-December). The pipeline uses it to decide what's fresh; the
  // app uses the current term for everything that means now, past or remaining.
  function load(db, { today = new Date() } = {}) {
    const courses = db.courses, meta = db.meta;
    const byId = new Map(courses.map(c => [c.id, c]));
    const byNum = new Map();
    for (const c of courses) { if (!byNum.has(c.number)) byNum.set(c.number, []); byNum.get(c.number).push(c); }
    const first = termKey(meta.terms[0]), last = termKey(meta.terms[meta.terms.length - 1]);
    const currentTerm = termOn(today), current = termKey(currentTerm);
    // Departments the AAGS list covers (from the pipeline's config): there, a course not on the
    // list is "Not approved"; elsewhere AAGS doesn't apply.
    const aagsDepts = new Set(meta.aags_departments || []);

    // A course's earlier identities (aliases): a renumbered subject's old number, or a special
    // subject's "number~term" from before its real title turned up. Plans saved under one find it.
    const byAlias = new Map();
    for (const c of courses) for (const a of c.aliases || []) if (!byId.has(a) && !byAlias.has(a)) byAlias.set(a, c);
    const get = id => byId.get(id) || byAlias.get(id) || null;
    const byNumber = n => byNum.get(n) || [];
    const termsOf = c => Object.keys(c.offerings).sort((a, b) => termKey(a) - termKey(b));
    // A number to a course id; a special subject's number can have several topics, so prefer the
    // one running in `term`.
    function resolve(number, term) {
      const cs = byNumber(number);
      if (!cs.length) return null;
      const running = term && cs.find(c => c.offerings[term] && AVAILABLE.has(c.offerings[term].status));
      return (running || cs.find(c => c.offerings[term]) || cs[0]).id;
    }
    // The offering Browse describes: the current term's, else the next one, else the latest.
    function reference(c) {
      const ts = termsOf(c);
      return ts.find(t => termKey(t) >= current) || ts[ts.length - 1];
    }
    function offering(id, term) {
      const c = get(id);
      if (!c) return null;
      return (term && c.offerings[term]) || c.offerings[reference(c)] || null;
    }
    const title = (id, term) => { const c = get(id), o = c && term && c.offerings[term]; return c ? (o && o.title) || c.title : null; };
    function info(id) {
      const c = get(id);
      if (!c) return {};
      const d = c.designations || {};
      return { aags: aagsLabel(c), design: d.design ? d.design.value : null, department: c.department,
        kind: c.kind, same_as: c.same_as || [] };
    }
    // AAGS: "Approved" when the course has an aags designation (the official AAGS list, or the
    // EECS Subject Updates saying it satisfies AAGS; the pipeline decides which, so its presence
    // is enough; older data stored one of three "Approved-..." values, which all read as this).
    const aagsLabel = c => (c.designations && c.designations.aags) ? "Approved"
      : aagsDepts.has(c.department) ? "Not approved" : "N/A";
    // Where an approval comes from, for the badge's tooltip.
    const aagsSource = a => a.source === "EECS subject updates" ? `EECS subject updates, ${a.scope}: "${a.text}"`
      : "On the EECS AAGS list";

    // A special subject's sources, for its title's tooltip: one line per term ("Spring 2027:
    // WebSIS · Who's Teaching What", "Spring 2027: WebSIS only"), or just `term`'s. Empty for
    // other courses: only special subjects need corroborating (the pipeline's special_subjects.py).
    function sourcesNote(id, term) {
      const c = get(id);
      if (!c || c.kind !== "special") return "";
      const line = t => {
        const s = (c.offerings[t].sources || []).map(x => SOURCE_LABELS[x] || x);
        return s.length ? `${t}: ${s.length === 1 ? `${s[0]} only` : s.join(" · ")}` : "";
      };
      return (term && c.offerings[term] ? [term] : termsOf(c)).map(line).filter(Boolean).join("\n");
    }

    function status(id, term) {
      const k = termKey(term);
      if (k < first) return badge("no_record");
      if (k > last) return badge("not_projected");
      const o = get(id) && get(id).offerings[term];
      if (k < current) return badge(o && o.status === "listed" ? "ran" : "didnt_run");
      if (!o) return badge("not_listed");
      return badge(o.status);
    }
    // Past terms inside tracking only take courses that ran; anything else can be planned.
    const addable = (id, term) => status(id, term).code !== "didnt_run";
    const isPastTracked = term => termKey(term) < current && termKey(term) >= first;
    // Inside the terms the catalog covers (not before tracking began, not beyond it).
    const tracked = term => termKey(term) >= first && termKey(term) <= last;
    // Why a term has no schedule data: "before" tracking began, "after" the published catalog,
    // or null when the catalog covers it.
    const coverage = term => termKey(term) < first ? "before" : termKey(term) > last ? "after" : null;

    // Why a course isn't offered from the current term on: taken off the schedule, last ran in a
    // past term, or not offered in the catalog's academic year. That last one is the catalog's
    // own statement ("Not offered this year (2026-2027)"), so it names the catalog's year.
    function notOfferedReason(c) {
      const removed = termsOf(c).find(t => termKey(t) >= current && c.offerings[t].status === "removed");
      if (removed) return `No longer listed since ${c.offerings[removed].last_seen}`;
      const lastRan = termsOf(c).filter(t => termKey(t) < current && c.offerings[t].status === "listed").pop();
      if (lastRan) return `Last offered ${lastRan}`;
      return `Not offered ${ayOf(meta.current_term)}`;
    }
    // What's left of the student's plan: their terms from the current one on.
    const remaining = planTerms => planTerms.filter(t => termKey(t) >= current);
    // Browse's "Your terms": the remaining terms the course is offered in (chips, each with its
    // badge), or, with none, why not: the next term it's offered after them, else why it isn't
    // offered. `first` (the first chip's term, else that next term) orders the column; chip terms
    // all come before any next term, so one key sorts both.
    function termsSummary(r, planTerms) {
      const left = remaining(planTerms);
      const chips = left.map(term => ({ term, badge: status(r.id, term) })).filter(x => AVAILABLE.has(x.badge.code));
      if (chips.length) return { chips, reason: "", first: chips[0].term };
      const after = left.length ? termKey(left[left.length - 1]) : current - 1, c = get(r.id);
      const next = termsOf(c).find(t => termKey(t) > after && AVAILABLE.has(c.offerings[t].status));
      return { chips, reason: next ? `Next offered ${next}` : notOfferedReason(c), first: next || null };
    }
    // Browse's one Term control: "" = offered in one of the student's remaining terms (the same
    // rule as the Your terms chips, so the two can't disagree), "all" = no restriction, or a term
    // (past ones included) = offered that term.
    const OFFERED = new Set(["listed", "expected", "unverified", "ran"]);
    const inScope = (r, scope, planTerms) => !scope ? termsSummary(r, planTerms).chips.length > 0
      : scope === "all" || OFFERED.has(status(r.id, scope).code);
    // What Browse shows for a field that can change from term to term (instructor,
    // schedule_summary, half): the value in each Your-terms term where the course is on MIT's
    // schedule, as [{term, value}] in term order. When every such term has the same value it's
    // one entry with term null; with no such term, the reference offering's value (term null).
    // Values are strings, "" when the offering has none (for half, "" is a full-term course).
    function byTerm(r, planTerms, field) {
      const c = get(r.id), val = o => (o && o[field]) || "";
      const entries = termsSummary(r, planTerms).chips.filter(x => x.badge.code === "listed")
        .map(({ term }) => ({ term, value: val(c.offerings[term]) }));
      if (!entries.length) return [{ term: null, value: val(c.offerings[reference(c)]) }];
      return entries.every(e => e.value === entries[0].value) ? [{ term: null, value: entries[0].value }] : entries;
    }

    // Instructor, schedule and half-term aren't here: they can differ by term, so Browse reads
    // them through byTerm(). Units don't differ between a course's terms today.
    function row(c) {
      const o = c.offerings[reference(c)] || {}, u = o.units || {}, d = c.designations || {}, ev = c.evals || {};
      const al = d.action_learning;
      // Browse's search text: every term's instructor, not just the ones shown, so searching
      // any of them finds the course.
      const instructors = [...new Set(Object.values(c.offerings).map(x => x.instructor).filter(Boolean))];
      return {
        id: c.id, number: c.number, kind: c.kind, title: c.title, department: c.department || "",
        category: c.category || "", description: c.description || "", url: c.url,
        prereq_raw: c.prereq_raw || "",
        prereqs: (c.prereq_numbers || []).map(n => ({ number: n, name: (byNumber(n)[0] || {}).title || "" })),
        units_raw: u.raw || (u.kind === "arranged" ? "arranged" : ""), units_total: u.total ?? null,
        aags: aagsLabel(c), aags_source: d.aags ? aagsSource(d.aags) : null,
        sources_note: sourcesNote(c.id),
        design_approved: d.design ? d.design.value : null,
        action_learning: al ? al.code : null, al_term: al ? al.term : null, al_name: al ? al.name : null,
        eval_hours_in: ev.hours_in ?? null, eval_hours_out: ev.hours_out ?? null, eval_responses: ev.responses ?? null,
        eval_term: ev.term || null, eval_instructor: ev.instructor || null,
        eval_instructor_match: ev.instructor_match ?? null, eval_status: c.evals ? "ok" : null,
        search: [c.number, c.title, ...instructors, c.description, c.category, c.department].filter(Boolean).join(" ").toLowerCase(),
      };
    }

    return { meta, courses, today, currentTerm, get, byNumber, resolve, offering, title, info, status, sourcesNote, addable, isPastTracked, tracked, coverage, row, remaining, termsSummary, inScope, byTerm, termKey };
  }

  return { load, LEGEND, AAGS_FILTER, termKey, termOn, shortTerm, mitCompare };
})();

if (typeof module !== "undefined") module.exports = Catalog;

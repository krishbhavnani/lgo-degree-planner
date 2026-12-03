"""Special subjects: one merge of WebSIS, the EECS subject updates, EECS Who's Teaching What and the
Action Learning booklet, per subject number and term.

MIT reuses a special-subject number (6.S985, 15.S04, 2.S988) for a different topic each term, and
WebSIS (the MIT subject listing) usually shows it only under a placeholder title ("Special Subject
in Electrical Engineering and Computer Science", "Special Seminar in Management"); many of those
numbers are reserved and never run. So each number is merged term by term.

Terms looked at: the catalog's terms for the number from the current term on (this academic year
and next), plus every term a secondary source names for it.

Included for a term only with evidence that the number really runs then:
  - WebSIS gives meeting times for that term, or
  - that term's EECS subject updates, Who's Teaching What or Action Learning booklet lists it, or
  - WebSIS's title names a real topic rather than the placeholder (for the terms WebSIS lists).
A number exists only if WebSIS or the EECS updates list it; Who's Teaching What and the booklet
only corroborate. The LGO design list isn't evidence: it names no term.

Each field comes from the first source that has it:
  status, units, schedule   WebSIS, then the EECS updates (WebSIS's "Units arranged", which it
                            prints for placeholders, is no figure: the updates' units win)
  title                     EECS updates, Who's Teaching What, the booklet's lab name, WebSIS
  instructor                WebSIS, Who's Teaching What, EECS updates
  description               EECS updates, WebSIS
  url                       WebSIS's catalog entry, else the EECS updates entry
  link                      WebSIS's own "URL:" line, kept as a link only (6.S898's points to an
                            older subject-updates page; no title is taken from it)
The offering records which sources confirm it ("sources": ["websis", "wtw", ...]).

EECS update listings that WebSIS doesn't have at all (a new number, a non-EECS cross-listing) go
through the same merge, so each is one listed offering in the term the updates name.
"""

import re

from . import db, identity, terms
from .sources import action_learning, catalog, catalog_index, eecs_updates
from .sources.common import dedupe

SOURCE_NAMES = ("websis", "eecs_updates", "wtw", "action_learning")
WTW_DEPARTMENT = "6."   # Who's Teaching What covers EECS: only its numbers are checked against it
# MIT's placeholder titles: "Special Subject in Electrical Engineering and Computer Science",
# "Graduate Special Subject in Mechanical Engineering", "Special Seminar in Management",
# "Special Distance Learning Seminar in Management", "Special Studies: EECS". A topic after a
# colon ("Special Subject in EECS: Robotics") makes it a real title.
PLACEHOLDER_RE = re.compile(r"(?:Graduate )?Special (?:Subject|Seminar|Distance Learning Seminar)"
                            r" in [^:]+|Special Studies: [^:]+", re.I)


def is_placeholder(title):
    return bool(PLACEHOLDER_RE.fullmatch(identity.clean_title(title)))


def handles(number):
    """Numbers merged term by term: special subjects (not range rows)."""
    return identity.is_special(number) and not identity.is_range(number)


# ---------------------------------------------------------------------------
# EECS update records
# ---------------------------------------------------------------------------
_UNITS3_RE = re.compile(r"(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)")


def _num(x):
    v = float(x)
    return int(v) if v.is_integer() else v


def parse_units(raw):
    """'3-0-9', '3–0–9', '3 - 0 - 9', '12 units (3-1.5-7.5)', '12' -> (units_raw, units, total)."""
    raw = raw or ""
    m = _UNITS3_RE.search(raw)
    if m:
        lec, lab, prep = (_num(g) for g in m.groups())
        return ("%s-%s-%s" % (lec, lab, prep), {"lec": lec, "lab": lab, "prep": prep},
                _num(lec + lab + prep))
    m = re.match(r"\s*(\d+)", raw)
    empty = {"lec": None, "lab": None, "prep": None}
    return (m.group(1), empty, int(m.group(1))) if m else (None, empty, None)


def clean_instructors(raw):
    """'Omar Khattab (EECS) Alex Matveev (Outside lecturer)' -> 'Omar Khattab, Alex Matveev'."""
    names = re.findall(r"\s*([^()]+?)\s*\([^)]*\)", raw or "")
    return ", ".join(n.strip(" ,;") for n in names) if names else (raw or None)


def research_area(satisfies, areas):
    """First catalog research area named in the EECS 'Satisfies' line, else None."""
    text = (satisfies or "").lower()
    hits = [(text.find(a.lower()), a) for a in areas if a.lower() in text]
    return min(hits)[1] if hits else None


def graduate_numbers(rec):
    """A listing's graduate numbers. "Undergraduate and Graduate" pairs the two versions,
    undergraduate first (14.C396/14.C896), so only the last is graduate; a graduate-only listing
    (6.S891/6.S893/12.S992) is one subject under all of its numbers."""
    nums = rec["numbers"]
    return nums[-1:] if "Undergraduate" in (rec.get("level") or "") else list(nums)


def _update_base(number, rec, index_records):
    """Course-level fields of a subject WebSIS doesn't list, from its EECS update record."""
    prefix = number.split(".")[0]
    return {
        "number": number, "title": rec["title"],
        "department": catalog_index.department_name(prefix, index_records),
        "category": "Special Subject", "terms": [], "offering_status": "Offered",
        "offering_notes": [], "meets_with": [], "same_as": [],
        "prereq_raw": rec.get("prereq_raw", ""),
        "prereq_numbers": dedupe(catalog.NUM_RE.findall(rec.get("prereq_raw", "") or "")),
        "prereqs": [], "units_raw": None, "units": {"lec": None, "lab": None, "prep": None},
        "units_total": None, "units_kind": None, "half_term": None, "date_note": None,
        "schedule": [], "schedule_summary": "", "description": "", "instructors": {},
        "source_page": rec.get("_page") or (rec.get("_src") or {}).get("page"),
        "url": rec.get("url"),
        "eval_status": None, "eval_hours_in": None, "eval_hours_out": None,
        "eval_responses": None, "eval_term": None, "eval_instructor": None,
        "eval_instructor_match": None, "eval_url": None,
        "rating": None, "rating_rationale": None, "aags": "Not approved",
    }


# ---------------------------------------------------------------------------
# The merge
# ---------------------------------------------------------------------------
def _lab_runs(lab, term, years):
    return bool(lab) and lab.get("status") == "confirmed" and terms.ay_of(term) == years["this"] and \
        terms.season(term) in action_learning.seasons(lab.get("term"))


def _on_websis(row, term, years):
    """WebSIS lists the number in that term (its season, this academic year or next)."""
    return row is not None and terms.season(term) in (row.get("terms") or []) and \
        terms.ay_of(term) in (years["this"], terms.next_ay(years["this"]))


def _websis_schedule(row, term, years):
    """WebSIS's schedule for that term: only the terms the catalog lists now have one."""
    listed = years.get("listed") or [years["term"]]
    return (row.get("schedule") or []) if _on_websis(row, term, years) and term in listed else []


def _timed(comps):
    return any(c["sections"] for c in comps)


def merge(number, term, years, row=None, update=None, wtw=None, lab=None):
    """What the sources say about `number` in `term`, or None when it isn't offered then.

    row     WebSIS's catalog row for the number (any term), or None
    update  the EECS subject-update record naming it for this term, or None
    wtw     the Who's Teaching What row naming it for this term, or None
    lab     the Action Learning booklet's lab for the number (this academic year), or None
    years   the catalog's years: term (current), listed (terms its schedules are for), this AY

    Returns the term's fields (title, status, units, schedule, instructor, description, url,
    link, sources) in the catalog row's shape.
    """
    if row is None and update is None:
        return None   # Who's Teaching What or the booklet alone don't make a subject
    season = terms.season(term)
    on_websis = _on_websis(row, term, years)
    comps = _websis_schedule(row, term, years)
    timed = _timed(comps)
    lab_here = _lab_runs(lab, term, years)
    real_title = on_websis and not is_placeholder(row.get("title"))
    if not (timed or update or wtw or lab_here or real_title):
        return None

    if on_websis:
        this, nxt = db.statuses(row, special=True)
        status = this if terms.ay_of(term) == years["this"] else nxt
    else:
        status = "listed"   # a source names it for this term
    raw, u, total = parse_units((update or {}).get("units_raw"))
    if row is not None and (row.get("units_raw") or not raw):
        units = {k: row.get(k) for k in ("units_raw", "units", "units_total", "units_kind")}
    else:
        units = {"units_raw": raw, "units": u, "units_total": total,
                 "units_kind": "fixed" if raw else None}
    schedule = comps or eecs_updates.parse_schedule((update or {}).get("schedule_raw"))
    instructor = (db.instructor_for(row, season) if on_websis and terms.ay_of(term) == years["this"]
                  else None) or ", ".join((wtw or {}).get("lecturers") or []) or \
        clean_instructors((update or {}).get("instructors")) or None
    sources = [name for name, there in zip(SOURCE_NAMES, (on_websis, update, wtw, lab_here))
               if there]
    return dict(units, **{
        "term": term, "term_status": status, "sources": sources,
        "title": (update or {}).get("title") or (wtw or {}).get("title") or
        (lab.get("name") if lab_here else None) or (row or {}).get("title"),
        "schedule": schedule, "schedule_summary": catalog.schedule_summary(schedule),
        "half_term": row.get("half_term") if on_websis else None,
        "date_note": row.get("date_note") if comps else None,
        "instructors": {"": instructor} if instructor else {},
        "description": (update or {}).get("description") or (row or {}).get("description") or "",
        "url": row["url"] if row is not None else update.get("url"),
        "home_url": (row or {}).get("home_url"),
        "eecs_update": update,
    })


# ---------------------------------------------------------------------------
# Rows for the build
# ---------------------------------------------------------------------------
def _candidate_terms(row, named, years):
    out = set(named)
    if row is not None:
        for season in row.get("terms") or []:
            for ay in (years["this"], terms.next_ay(years["this"])):
                t = terms.term(season, ay)
                if terms.key(t) >= terms.key(years["term"]):
                    out.add(t)
    return sorted(out, key=terms.key)


def _unlisted_course_6(numbers, known):
    """A Who's Teaching What row with a Course 6 number, none of which WebSIS lists."""
    ours = [x for x in numbers if x.startswith(WTW_DEPARTMENT)]
    return bool(ours) and not any(x in known for x in ours)


def rows(catalog_records, update_records, wtw_records, labs, years, index_records=(),
         areas=(), all_titles=None):
    """Course rows for every special subject on WebSIS and every EECS update listing WebSIS
    doesn't have: one row per number and term that merge() includes. Returns (rows, notes);
    notes are run-summary info lines."""
    websis = {r["number"]: r for r in catalog_records}
    updates, wtw, named = {}, {}, {}
    for rec in update_records:
        for n in graduate_numbers(rec):
            updates.setdefault((n, rec["term"]), rec)
            named.setdefault(n, set()).add(rec["term"])
    for r in wtw_records:
        for n in r["numbers"]:
            wtw.setdefault((n, r["term"]), r)
            named.setdefault(n, set()).add(r["term"])
    for n, lab in labs.items():
        named.setdefault(n, set()).update(
            terms.term(s, years["this"]) for s in action_learning.seasons(lab.get("term")))

    numbers = [n for n in websis if handles(n)]
    for rec in update_records:   # a listing WebSIS doesn't have: under its first graduate number
        nums = graduate_numbers(rec)
        if not any(n in websis for n in nums):
            numbers.append(nums[0])
    out, left_out, timed_not_in_wtw = [], [], []
    for n in dedupe(numbers):
        row = websis.get(n)
        kept = 0
        for t in _candidate_terms(row, named.get(n, ()), years):
            update = updates.get((n, t))
            facts = merge(n, t, years, row, update, wtw.get((n, t)), labs.get(n))
            if not facts:
                continue
            kept += 1
            base = dict(row) if row is not None else _update_base(n, update, index_records)
            if update:
                # EECS's research area beats WebSIS's section heading ("Special Subjects").
                base["category"] = research_area(update.get("satisfies"), areas) or \
                    base["category"]
                if not base.get("same_as"):
                    base["same_as"] = [x for x in graduate_numbers(update) if x != n]
            base.update(facts)
            base["terms"] = [terms.season(t)]
            out.append(base)
            if n.startswith(WTW_DEPARTMENT) and "wtw" not in facts["sources"] and \
                    _timed(_websis_schedule(row, t, years)):
                timed_not_in_wtw.append("%s (%s)" % (n, t))
        if row is not None and not kept:
            left_out.append(n)
    notes = []
    if left_out:
        notes.append("special subjects left out, no times or source for any term (MIT "
                     "placeholders): %d: %s" % (len(left_out), ", ".join(left_out)))
    if timed_not_in_wtw:
        notes.append("WebSIS-timed special subjects missing from Who's Teaching What: %s" %
                     ", ".join(timed_not_in_wtw))
    known = set(all_titles or ()) | set(websis)
    current = terms.key(years["term"])
    unlisted = dedupe("%s %s (%s)" % ("/".join(r["numbers"]), r["title"], r["term"])
                      for r in wtw_records if terms.key(r["term"]) >= current and
                      _unlisted_course_6(r["numbers"], known))
    if unlisted:
        notes.append("Course 6 rows in Who's Teaching What with no WebSIS listing: %s" %
                     "; ".join(unlisted))
    return out, notes


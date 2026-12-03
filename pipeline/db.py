"""Course database: courses x offerings, kept across runs on the data branch (db/courses.json).

    course   one per identity (see identity.py): number, title, department, description,
             joint group, meets-with links, aliases, designations (AAGS, design, Action
             Learning, each with source and scope), evaluation hours, first/last seen, history
    offering one per course per term: status, title, units, half term, instructor, schedule
             (the terms the catalog lists: each component with every section, and each
             section's half when its own dates give one), first/last seen, history

Offering status
    listed       in this academic year's catalog for that term
    not_offered  the catalog says "Not offered academic year ..."
    expected     next academic year; regularly offered in that season and not flagged
    unverified   next academic year with no basis (special subjects, "not offered regularly",
                 "not currently listed"), or this year when the catalog lists no schedule icon
    removed      was listed, then disappeared (never deleted; keeps last_seen)

Each run: observe() turns this run's parsed sources into a fresh view; merge() folds it into
the stored database and returns the list of changes. Past terms are frozen: only the current
term and later are marked removed, and a source that still names a past term (EECS subject
updates, Who's Teaching What, the Action Learning booklet) may correct its fields but not blank
them.
"""

import copy
import json
import os
import re

from . import identity, terms
from .sources import aags as aags_source, action_learning, catalog

# Format 2: a schedule component lists every section (format 1 kept only the first time code).
FORMAT = 2
DB_PATH = os.path.join("db", "courses.json")

COURSE_FIELDS = ("number", "kind", "title", "department", "category", "description", "url",
                 "prereq_raw", "prereq_numbers", "meets_with", "same_as", "group",
                 "range_numbers", "designations", "evals")
OFFERING_FIELDS = ("status", "title", "units", "half", "instructor", "schedule_summary",
                   "schedule", "date_note", "sources", "link")
_NOT_LOGGED = {"schedule"}   # schedule_summary carries the readable change


def empty():
    return {"format": FORMAT, "run_id": None, "updated": None, "courses": {},
            "renumber_candidates": []}


def load(root):
    path = os.path.join(root, DB_PATH)
    if not os.path.exists(path):
        return empty()
    with open(path, encoding="utf-8") as f:
        return _upgrade(json.load(f))


def _upgrade(db):
    """A format-1 database to format 2. Past-term offerings are frozen (never observed again),
    so their schedules are converted from the text each component kept, by the catalog parser
    itself; current ones convert to what this run observes, so the upgrade logs no changes."""
    if db.get("format", 1) >= 2:
        return db
    for c in db["courses"].values():
        for t, off in c["offerings"].items():
            if off.get("schedule"):
                comps = [catalog.parse_component(x["kind"], x["raw"]) for x in off["schedule"]]
                off["schedule"] = schedule_for(comps, terms.season(t))
                off["schedule_summary"] = catalog.schedule_summary(comps)
    db["format"] = FORMAT
    return db


def save(root, db):
    path = os.path.join(root, DB_PATH)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    db = dict(db, courses={k: db["courses"][k] for k in sorted(db["courses"])})
    with open(path, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=1)
        f.write("\n")


# ---------------------------------------------------------------------------
# Observe: this run's view
# ---------------------------------------------------------------------------
_MONTHS = {m: i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}


def half_from_date_note(note, season):
    """'Ends Oct 23' in Fall -> H1; 'Begins Nov 2' -> H2 (current term only)."""
    m = re.match(r"(Begins|Ends) ([A-Z][a-z]{2}) (\d{1,2})", note or "")
    if not m or m.group(2) not in _MONTHS:
        return None
    md = (_MONTHS[m.group(2)], int(m.group(3)))
    mid = {"Fall": (10, 24), "Spring": (3, 22)}.get(season)
    if not mid:
        return None
    if m.group(1) == "Ends" and md <= (mid[0], mid[1] + 7):
        return "H1"
    if m.group(1) == "Begins" and md >= (mid[0], mid[1] - 10):
        return "H2"
    return None


def schedule_for(comps, season):
    """A term's copy of a parsed schedule, each section with its half of the term when its own
    dates give one ("Begins Mar 29" in Spring is H2), by the same rule as the course's."""
    comps = copy.deepcopy(comps or [])
    for comp in comps:
        for s in comp["sections"]:
            s["half"] = half_from_date_note(s["date"], season)
    return comps or None


def _units(row):
    u = row.get("units") or {}
    return {"raw": row.get("units_raw"), "lec": u.get("lec"), "lab": u.get("lab"),
            "prep": u.get("prep"), "total": row.get("units_total"),
            "kind": row.get("units_kind") or ("fixed" if row.get("units_raw") else None)}


def statuses(row, special):
    """(status for this academic year, status for next) from the catalog offering status."""
    st = row.get("offering_status") or "Offered"
    notes = " ".join(row.get("offering_notes") or [])
    this = "not_offered" if st.startswith("Not offered this year") else (
        "unverified" if st.startswith("Not currently listed") else "listed")
    if st.startswith("Not offered next year"):
        nxt = "not_offered"
    elif special or "Not offered regularly" in notes or this == "unverified":
        nxt = "unverified"
    else:
        nxt = "expected"
    return this, nxt


def _lab_runs_in_row(row, this_ay):
    """A special subject's lab is this row's only if the booklet runs it in the row's term (the
    number's other terms are other topics)."""
    t = row.get("term")
    return bool(t) and terms.ay_of(t) == this_ay and \
        terms.season(t) in action_learning.seasons(row.get("al_term"))


def _add(out, course):
    """One course per identity: rows of the same course in other terms (a special subject's
    merged rows) add their offerings, designations and aliases; course fields come from the
    latest term's row."""
    have = out.get(course["id"])
    if have is None:
        out[course["id"]] = course
        return
    latest = lambda c: max((terms.key(t) for t in c["offerings"]), default=(0, 0))
    newer, older = (course, have) if latest(course) > latest(have) else (have, course)
    for t, off in older["offerings"].items():
        newer["offerings"].setdefault(t, off)
    for k, d in older["designations"].items():
        newer["designations"].setdefault(k, d)
    newer["aliases"] = newer["aliases"] + [a for a in older["aliases"] if a not in newer["aliases"]]
    out[course["id"]] = newer


def observe(ctx):
    """ctx (from scrape.build): rows (published course rows), special (EECS subject-update
    records), eval_records (by number), design_rows, years. Returns {id: course view}."""
    years = ctx["years"]
    this_ay, current = years["this"], years["term"]
    # The terms the catalog lists now (e.g. IAP + Spring 2027): its schedules belong to them.
    listed = set(years.get("listed") or [current])
    next_ay = terms.next_ay(this_ay)
    special_by_num = {}
    for rec in ctx["special"]:
        for n in rec["numbers"]:
            special_by_num.setdefault(n, rec)
    out = {}
    for row in ctx["rows"]:
        n = row["number"]
        special = identity.is_special(n) and not identity.is_range(n)
        # A special subject's row is already merged for one term (special_subjects.py): its
        # title is that term's topic.
        topic = identity.clean_title(row.get("title"))
        cid = identity.course_id(n, topic, row.get("term"))
        kind = "range" if identity.is_range(n) else ("special" if special else "regular")
        same_as = row.get("same_as") or []
        lab = not special or _lab_runs_in_row(row, this_ay)
        course = {
            "id": cid, "number": n, "kind": kind, "title": topic,
            "department": row.get("department"), "category": row.get("category"),
            "description": row.get("description") or "", "url": row.get("url"),
            "prereq_raw": row.get("prereq_raw") or "",
            "prereq_numbers": row.get("prereq_numbers") or [],
            "meets_with": row.get("meets_with") or [], "same_as": same_as,
            "group": "+".join(sorted(set([n] + same_as))) if same_as else None,
            "range_numbers": row.get("range_numbers"),
            "designations": _designations(row, special, topic, ctx, this_ay, lab=lab),
            "evals": _evals(row, special, topic, ctx),
            "aliases": [],
            "offerings": {},
        }
        if row.get("term"):   # merged for one term (special_subjects.py): one offering, with
            # that term's schedule whichever terms the catalog lists now
            t = row["term"]
            season = terms.season(t)
            course["offerings"][t] = {
                "status": row["term_status"], "title": topic, "units": _units(row),
                "half": row.get("half_term") or half_from_date_note(row.get("date_note"), season),
                "instructor": instructor_for(row, season),
                "schedule_summary": row.get("schedule_summary") or None,
                "schedule": schedule_for(row.get("schedule"), season),
                "date_note": row.get("date_note"), "sources": row["sources"],
                "link": row.get("home_url")}
        else:
            this, nxt = statuses(row, special)
            for season in row.get("terms") or []:
                for ay, status in ((this_ay, this), (next_ay, nxt)):
                    t = terms.term(season, ay)
                    if terms.key(t) < terms.key(current):
                        continue   # e.g. Summer of this AY when the current term is Fall
                    off = {"status": status, "title": topic, "units": _units(row),
                           "half": row.get("half_term"),
                           "instructor": instructor_for(row, season) if ay == this_ay else None,
                           "schedule_summary": None, "schedule": None, "date_note": None}
                    if t in listed:
                        off["schedule_summary"] = row.get("schedule_summary") or None
                        off["schedule"] = schedule_for(row.get("schedule"), season)
                        off["date_note"] = row.get("date_note")
                        off["half"] = off["half"] or half_from_date_note(off["date_note"], season)
                    course["offerings"][t] = off
        # The EECS update record for this course: a merged row's own term's record; a regular
        # subject's record in any term. A special subject's number is reused for other topics,
        # so another term's record says nothing about this one.
        update = row.get("eecs_update") if row.get("term") else (
            None if special else special_by_num.get(n))
        if update:   # EECS "(was X)" notes
            course["aliases"] = list(update.get("was") or [])
        # A course the EECS Subject Updates list as satisfying AAGS (with or without a
        # concentration) counts as AAGS: EECS's educational officers confirmed in Dec 2026 that
        # these are acceptable toward LGO's AAGS units alongside the official AAGS list, which is
        # updated by hand and lags the updates. The official list's designation wins when both
        # apply.
        if update and "aags" not in course["designations"] and update_satisfies_aags(update, n):
            course["designations"]["aags"] = {"value": aags_source.APPROVED,
                                              "source": "EECS subject updates",
                                              "scope": update["term"],
                                              "text": update["satisfies"].strip()}
        _add(out, course)
    return out


# "(for 14.C896 only) AAGS in Artificial Intelligence": AAGS for those numbers of the
# cross-listing only (the qualifier applies to the item right after it).
_FOR_ONLY_AAGS = re.compile(r"\(for ([^)]*?) only\)\s*AAGS\b")


def update_satisfies_aags(update, number):
    """Whether an EECS subject-update record says `number` satisfies AAGS: "AAGS" as a word in
    its Satisfies text, unless the text limits AAGS to other numbers of the cross-listing."""
    text = update.get("satisfies") or ""
    if not re.search(r"\bAAGS\b", text):
        return False
    only = _FOR_ONLY_AAGS.search(text)
    return not only or number in re.findall(r"\b\w+\.\w+\b", only.group(1))


def _designations(row, special, topic, ctx, this_ay, lab=True, aags=True, design=True):
    d = {}
    if aags and row.get("aags") == aags_source.APPROVED:
        d["aags"] = {"value": row["aags"], "source": "EECS AAGS list", "scope": this_ay}
    dz = row.get("design_approved") if design else None
    if dz and special:
        # Special-subject numbers are reused: the design list must name this topic.
        ok = any(row["number"] in r.get("numbers", []) and
                 identity.titles_match(r.get("name"), topic) for r in ctx["design_rows"])
        dz = dz if ok else None
    if dz:
        d["design"] = {"value": dz, "source": "LGO handbook, Appendix 2"}
    if lab and row.get("action_learning"):
        d["action_learning"] = {"code": row["action_learning"], "name": row.get("al_name"),
                                "term": row.get("al_term"),
                                "status": row.get("al_status", "confirmed"),
                                "source": "MIT Sloan Action Learning booklet",
                                "scope": this_ay}
    return d


def instructor_for(row, season):
    """The row's instructor for one season: its own line ("Spring: C. Palmer"), else the
    unlabeled name that covers every season."""
    names = row.get("instructors") or {}
    return names.get(season) or names.get("")


def _evals(row, special, topic, ctx):
    rec = ctx["eval_records"].get(row["number"])
    if not rec or (rec.get("hours_in") is None and rec.get("hours_out") is None):
        return None
    if special and not identity.titles_match(rec.get("title"), topic):
        return None   # can't verify the evaluation is for this topic
    return {k: rec.get(k) for k in ("hours_in", "hours_out", "responses", "term", "instructor",
                                    "instructor_match")}


# ---------------------------------------------------------------------------
# Merge
# ---------------------------------------------------------------------------
def _change(changes, date, run_id, course, kind, term=None, field=None, old=None, new=None):
    c = {"date": date, "run_id": run_id, "id": course["id"], "number": course["number"],
         "kind": kind}
    if term:
        c["term"] = term
    if field:
        c.update(field=field, old=old, new=new)
    changes.append(c)


def merge(db, observed, run_id, date, current_term, aliases=(), undergraduate=()):
    """Fold this run's observed courses into db (in place). Returns the list of changes.

    The database holds graduate subjects only. A stored course whose number the catalog now shows
    as undergraduate was listed by mistake (e.g. a parse error), so it is deleted outright rather
    than kept as "removed"."""
    changes = []
    courses = db["courses"]
    added_ids, removed_ids = [], []
    undergraduate = set(undergraduate)
    for cid in [i for i, c in courses.items() if c["number"] in undergraduate and i not in observed]:
        del courses[cid]

    _take_over_placeholders(courses, observed, changes, run_id, date)
    for cid, obs in observed.items():
        c = courses.get(cid)
        if c is None:
            c = {k: copy.deepcopy(obs[k]) for k in ("id",) + COURSE_FIELDS}
            c.update(aliases=list(obs["aliases"]), first_seen=date, last_seen=date,
                     history=[], offerings={})
            courses[cid] = c
            added_ids.append(cid)
            _change(changes, date, run_id, c, "course_added")
        else:
            if c.get("removed"):
                _change(changes, date, run_id, c, "course_returned", old=c["removed"])
                del c["removed"]
            for f in COURSE_FIELDS:
                if c.get(f) != obs.get(f):
                    if f not in ("prereq_numbers",):
                        c["history"].append({"date": date, "field": f, "old": c.get(f),
                                             "new": obs.get(f)})
                        _change(changes, date, run_id, c, "changed", field=f, old=c.get(f),
                                new=obs.get(f))
                    c[f] = copy.deepcopy(obs.get(f))
            for a in obs["aliases"]:
                if a not in c["aliases"]:
                    c["aliases"].append(a)
            c["last_seen"] = date
        _merge_offerings(c, obs["offerings"], changes, run_id, date, current_term)

    for cid, c in courses.items():
        if cid in observed or c.get("removed"):
            continue
        if all(terms.key(t) < terms.key(current_term) for t in c["offerings"]):
            continue   # every offering is past: it ran, it wasn't removed (e.g. a Fall-only special)
        c["removed"] = date
        removed_ids.append(cid)
        _change(changes, date, run_id, c, "course_removed")
        for t, off in c["offerings"].items():
            if terms.key(t) >= terms.key(current_term) and off["status"] != "removed":
                _set(off, "status", "removed", changes, run_id, date, c, t)

    _apply_aliases(db, aliases, observed)
    cands = identity.renumber_candidates([courses[i] for i in removed_ids],
                                         [courses[i] for i in added_ids])
    known = {(x["old"], x["new"]) for x in db.get("renumber_candidates", [])}
    for cand in cands:
        if (cand["old"], cand["new"]) not in known:
            cand["flagged"] = date
            db.setdefault("renumber_candidates", []).append(cand)
    db["run_id"], db["updated"] = run_id, date
    return changes


def _take_over_placeholders(courses, observed, changes, run_id, date):
    """A special subject seen under a new identity takes over the stored course of the same
    number known only by MIT's placeholder title in one of its terms: a real title has turned up
    for it (6.S898~spring-2027 -> 6.S898~<topic>), or the placeholder identity has changed form.
    The course keeps its history and lists the old identity in its aliases."""
    for cid in sorted(observed):
        obs = observed[cid]
        if cid in courses or obs["kind"] != "special":
            continue
        for old_id, c in sorted(courses.items()):
            if old_id in observed or c["number"] != obs["number"] or \
                    not identity.is_placeholder(c["title"]) or \
                    not set(c["offerings"]) & set(obs["offerings"]):
                continue
            del courses[old_id]
            c["id"] = cid
            c["aliases"].append(old_id)
            c["history"].append({"date": date, "field": "id", "old": old_id, "new": cid})
            courses[cid] = c
            _change(changes, date, run_id, c, "changed", field="id", old=old_id, new=cid)
            break


def _set(off, field, value, changes, run_id, date, course, term):
    old = off.get(field)
    off[field] = copy.deepcopy(value)
    if field not in _NOT_LOGGED:
        off.setdefault("history", []).append({"date": date, "field": field, "old": old,
                                              "new": value})
        _change(changes, date, run_id, course, "changed", term=term, field=field, old=old,
                new=value)


def _merge_offerings(c, observed, changes, run_id, date, current_term):
    offs = c["offerings"]
    for t, obs in observed.items():
        off = offs.get(t)
        if off is None:
            off = {k: copy.deepcopy(obs.get(k)) for k in OFFERING_FIELDS}
            off.update(first_seen=date, last_seen=date, history=[])
            offs[t] = off
            _change(changes, date, run_id, c, "offering_added", term=t, new=obs["status"])
            continue
        past = terms.key(t) < terms.key(current_term)
        for f in OFFERING_FIELDS:
            if past and obs.get(f) in (None, [], ""):
                continue   # a source still naming a past term may correct it, but what the
                # catalog listed then (its schedule, say) isn't erased because it has moved on
            if off.get(f) != obs.get(f):
                _set(off, f, obs.get(f), changes, run_id, date, c, t)
        off["last_seen"] = date
    for t, off in offs.items():
        if t in observed or terms.key(t) < terms.key(current_term):
            continue   # past terms are frozen
        if off["status"] != "removed":
            _set(off, "status", "removed", changes, run_id, date, c, t)


def _apply_aliases(db, aliases, observed):
    """Confirmed renumberings (aliases.json): the new course lists the old number; the old
    course points at the new one."""
    courses = db["courses"]
    by_number = {}
    for cid, c in courses.items():
        by_number.setdefault(c["number"], []).append(cid)
    for a in aliases:
        for new_id in by_number.get(a["new"], []):
            if a["old"] not in courses[new_id]["aliases"]:
                courses[new_id]["aliases"].append(a["old"])
        for old_id in by_number.get(a["old"], []):
            if old_id not in observed:
                courses[old_id]["renumbered_to"] = a["new"]
    confirmed = {(a["old"], a["new"]) for a in aliases}
    db["renumber_candidates"] = [
        x for x in db.get("renumber_candidates", [])
        if (courses.get(x["old"], {}).get("number"), courses.get(x["new"], {}).get("number"))
        not in confirmed]

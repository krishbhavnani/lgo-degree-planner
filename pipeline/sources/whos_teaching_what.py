"""EECS Who's Teaching What (eecsis.mit.edu/who_is_teaching_what.pcgi) -> whos_teaching_what extract.

One page per semester lists every EECS subject being taught, with its lecturers and recitation
instructors, and the real title of a special subject that the catalog shows only under MIT's
placeholder ("Special Subject in Electrical Engineering and Computer Science"). The page without
parameters shows the latest semester and a menu of all of them (back to Fall 2014); every
semester from config.EECS_FIRST_TERM on is read, so new ones appear without a code change.

It corroborates the catalog and the EECS subject updates, never decides on its own: a fetch or
parse problem is a warning that never blocks publishing (scrape.secondary(blocking=False)).

Rows: {term, numbers, title, lecturers, recitation_instructors, area}. The number cell carries
the pre-2022 number in a span ("6.5350<span class="old">6.847</span>"), dropped here, and EECS's
slash shorthand ("6.3700/2", "6.S102/S180", "6.S985/MAS.S60"), expanded by
common.expand_numbers. A cross-reference row ("6.9130 | see 6.9110/9130") has no title or
instructors of its own and is skipped. A cell that doesn't read as subject numbers is a warning
naming it, and its row is skipped: never a guess.
"""

import re

from .. import config, terms
from .common import NUMBER_RE, expand_numbers, strip_tags

KIND = "whos-teaching-what"
SEASONS = {"F": "Fall", "S": "Spring"}   # the semester menu's letters
_OPTION_RE = re.compile(r'<option value="([A-Z]),(\d{4})"([^>]*)>', re.I)
_ROW_RE = re.compile(r"<tr\b[^>]*>(.*?)</tr>", re.I | re.S)
_CELL_RE = re.compile(r"<td\b([^>]*)>(.*?)</td>", re.I | re.S)
_OLD_RE = re.compile(r'<span class="old">.*?</span>', re.I | re.S)


def _term(letter, year):
    season = SEASONS.get(letter.upper())
    return "%s %s" % (season, year) if season else None


def semesters(page_html):
    """Every semester in the page's menu, newest first: ['Spring 2027', 'Fall 2026', ...]."""
    return [t for t in (_term(l, y) for l, y, _ in _OPTION_RE.findall(page_html)) if t]


def shown_term(page_html):
    """The semester a page shows (its menu's selected option)."""
    for letter, year, attrs in _OPTION_RE.findall(page_html):
        if "selected" in attrs.lower():
            return _term(letter, year)
    return None


def followed_terms(index_html):
    first = terms.key(config.EECS_FIRST_TERM)
    return [t for t in semesters(index_html) if terms.key(t) >= first]


def term_url(term):
    season, year = term.split()
    letter = next(k for k, v in SEASONS.items() if v == season)
    return "%s?semester=%s&year=%s" % (config.WTW_URL, letter, year)


def discover(sources, results):
    """One source per semester read, from the index page's menu."""
    idx = results.get(config.WTW_SOURCE.key)
    if not idx or not idx.ok:
        return []
    return [config.Source(KIND, terms.slug(t), term_url(t), normalize="html",
                          min_bytes=config.WTW_SOURCE.min_bytes, secondary=True)
            for t in followed_terms(idx.text())]


def parse_numbers(cell_html):
    """A subject-number cell -> its current numbers, or None when it doesn't read as numbers."""
    text = strip_tags(_OLD_RE.sub("", cell_html or ""))
    if not text or " " in text:
        return None
    numbers = expand_numbers(text)
    return numbers if all(NUMBER_RE.fullmatch(n) for n in numbers) else None


def _names(cell_html):
    return [n for n in (strip_tags(x) for x in re.split(r"<br\s*/?>", cell_html, flags=re.I)) if n]


def parse_page(page_html, term, page_key):
    """(rows, problems) for one semester's page."""
    rows, problems = [], []
    for tr in _ROW_RE.findall(page_html):
        cells = _CELL_RE.findall(tr)
        if not cells:
            continue   # the header row (<th> cells)
        if len(cells) == 3 and strip_tags(cells[2][1]).startswith("see "):
            continue   # cross-reference to the row that has the subject
        if len(cells) != 5:
            problems.append(("warn", "%s: a row with %d cells (%s); row skipped" %
                             (term, len(cells), strip_tags(tr)[:80])))
            continue
        area, number, title, lecturers, recitation = (c for _, c in cells)
        numbers = parse_numbers(number)
        if not numbers:
            problems.append(("warn", "%s: can't read the subject number '%s' (%s); row skipped" %
                             (term, strip_tags(number), strip_tags(title))))
            continue
        rows.append({"term": term, "numbers": numbers, "title": strip_tags(title),
                     "lecturers": _names(lecturers), "recitation_instructors": _names(recitation),
                     "area": strip_tags(area), "_page": page_key})
    return rows, problems


def extract(sources, results, last):
    """Parse every semester page. `last` is the last good extract, for the row-count check.
    "fail" problems make scrape.secondary keep the last good extract (with a warning)."""
    idx = results.get(config.WTW_SOURCE.key)
    if not idx or not idx.ok:
        return {"records": [], "terms": [],
                "problems": [("fail", "Who's Teaching What index not fetched")]}
    followed = followed_terms(idx.text())
    problems, records, semesters_read = [], [], []
    if not followed:
        problems.append(("fail", "no semesters in the Who's Teaching What menu"))
    before = {t["term"]: t["rows"] for t in (last or {}).get("terms", [])}
    by_page = {s.page: s for s in sources if s.kind == KIND}
    for term in followed:
        src = by_page.get(terms.slug(term))
        res = results.get(src.key) if src else None
        if not res or not res.ok:
            problems.append(("fail", "%s page not fetched" % term))
            continue
        shown = shown_term(res.text())
        if shown != term:
            problems.append(("fail", "%s: the page shows %s" % (term, shown)))
            continue
        rows, notes = parse_page(res.text(), term, src.key)
        problems += notes
        if not rows:
            problems.append(("fail", "%s: no subjects found" % term))
        elif term in before and len(rows) < before[term] * (1 - config.MAX_DROP):
            problems.append(("fail", "%s: rows dropped from %d to %d" %
                             (term, before[term], len(rows))))
        semesters_read.append({"term": term, "page": src.url, "rows": len(rows)})
        records += rows
    return {"records": records, "terms": semesters_read, "problems": problems}

"""Course identity.

Regular subjects: the number is the identity (renumberings link through aliases).
Special subjects (X.Sxxx): MIT reuses the number for a different topic each term, so the
identity is number + topic title, e.g. "15.S04~generative-ai-lab". Evaluations, design and
Action Learning designations attach to a special subject only when the title matches.
MIT's placeholder title ("Special Subject in Electrical Engineering and Computer Science") names
no topic: a special subject known only by it is number + term, "6.S898~spring-2027". When a
real title turns up for that number and term, the course takes the real title's identity and
keeps the old one as an alias (db.merge), so saved plans still find it.
Range rows ("15.840-15.843"): the range label is the identity.

Renumberings
  - explicit notes on EECS subject updates ("NEW 6.7980 ... (was 6.S890)") are accepted
    automatically;
  - lookalikes (a course disappears in the same run a new number appears with a near-identical
    title and description) are only flagged; Krish confirms them in aliases.json.
"""

import difflib
import json
import os
import re

from . import terms

SPECIAL_RE = re.compile(r"^[0-9A-Z]+\.S\d")
TITLE_MATCH_MIN = 0.90       # lookalike renumbering: title similarity
DESC_MATCH_MIN = 0.80        # ... and description similarity


def is_special(number):
    return bool(SPECIAL_RE.match(number or ""))


def is_range(number):
    return "-" in (number or "")


# MIT's placeholder titles: "Special Subject in Electrical Engineering and Computer Science",
# "Graduate Special Subject in Mechanical Engineering", "Special Seminar in Management",
# "Special Distance Learning Seminar in Management", "Special Studies: EECS". A topic after a
# colon ("Special Subject in EECS: Robotics") makes it a real title.
PLACEHOLDER_RE = re.compile(r"(?:Graduate )?Special (?:Subject|Seminar|Distance Learning Seminar)"
                            r" in [^:]+|Special Studies: [^:]+", re.I)


def is_placeholder(title):
    return bool(PLACEHOLDER_RE.fullmatch(clean_title(title)))


def clean_title(title):
    """Drop the catalog's joint-subject marker: '[J] Product Design' -> 'Product Design'."""
    return re.sub(r"^\[J\]\s*", "", title or "").strip()


def norm_title(title):
    t = clean_title(title).lower().replace("&", "and")
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def titles_match(a, b):
    """Same topic? Ignores case, punctuation, [J] and Sloan's "SSIM:" prefix (Special Seminar in
    Management), which the design list uses: "SSIM: Generative AI Lab" = "Generative AI Lab"."""
    key = lambda t: re.sub(r"^ssim ", "", norm_title(t))
    return bool(a) and bool(b) and key(a) == key(b)


def slug(title):
    return re.sub(r"\s+", "-", norm_title(title))[:60] or "untitled"


def course_id(number, topic_title=None, term=None):
    """The identity: the number; a special subject's number + topic, or + term when its only
    title is MIT's placeholder."""
    if is_special(number) and not is_range(number):
        if term and is_placeholder(topic_title):
            return "%s~%s" % (number, terms.slug(term))
        return "%s~%s" % (number, slug(topic_title))
    return number


def load_aliases(path):
    """aliases.json: {"aliases": [{"old": "15.335", "new": "15.703", "note": "..."}]}."""
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    return [a for a in data.get("aliases", []) if a.get("old") and a.get("new")]


def _ratio(a, b):
    return difflib.SequenceMatcher(None, norm_title(a), norm_title(b)).ratio()


def renumber_candidates(removed, added):
    """Pairs (old course, new course) that look like the same subject under a new number.

    removed/added: course records that left / appeared in this run (regular subjects only).
    """
    out = []
    for old in removed:
        if is_special(old["number"]) or is_range(old["number"]):
            continue
        for new in added:
            if is_special(new["number"]) or is_range(new["number"]):
                continue
            t = _ratio(old.get("title"), new.get("title"))
            if t < TITLE_MATCH_MIN:
                continue
            d = difflib.SequenceMatcher(None, old.get("description") or "",
                                        new.get("description") or "").ratio()
            if d >= DESC_MATCH_MIN:
                out.append({"old": old["id"], "new": new["id"], "title_similarity": round(t, 2),
                            "description_similarity": round(d, 2)})
    return out

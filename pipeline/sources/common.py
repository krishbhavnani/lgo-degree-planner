"""Small text helpers shared by the source parsers."""

import html
import re


def dedupe(seq):
    seen, out = set(), []
    for x in seq:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


# One subject number: "6.S985", "MAS.S60", "6.UAT", "21M.589".
NUMBER_RE = re.compile(r"[0-9A-Z]+\.[0-9A-Z]+")


def expand_numbers(token):
    """EECS's shorthand for several numbers: '6.3930/2' -> ['6.3930', '6.3932'],
    '6.S043/6.S983' -> both, '6.1000/A/B' -> 6.1000, 6.100A, 6.100B, '6.C01/C011' -> 6.C01, 6.C011.
    A part without a dot replaces the end of the first number's subject part (all of it when it
    is as long or longer). An empty part stays empty, so a caller's number check rejects it."""
    parts = token.split("/")
    dept, _, subj = parts[0].partition(".")
    out = [parts[0]]
    for p in parts[1:]:
        if "." in p or not p:
            out.append(p)
        else:
            out.append("%s.%s" % (dept, subj[:len(subj) - len(p)] + p if len(p) < len(subj) else p))
    return out


def strip_tags(s):
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"\s+", " ", s).strip()

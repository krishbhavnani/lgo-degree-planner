"""EECS AAGS approved-subject list (eecsis.mit.edu) -> AAGS extract.

The AAGS page is the only source of truth for AAGS status.
"""

import re


APPROVED = "Approved"


def parse(page):
    """{course_number: "Approved"} for EVERY subject on the AAGS page (any department, e.g. the
    6.C51 co-requisite modules like 15.C51). Every course link on the page is a list subject.

    The page colors its links (blue offered, grey not this year, black not in the catalog), but
    they don't change what counts toward AAGS, and they aren't reliable about offering (grey
    subjects were on MIT's schedule): offering comes from the catalog, so colors aren't read.
    """
    nums = re.findall(r'href="[^"]*search=([A-Za-z0-9]+\.[A-Za-z0-9]+)"', page)
    return {num: APPROVED for num in nums}


def extract(page):
    status = parse(page)
    return {"records": [{"number": n, "status": s} for n, s in sorted(status.items())],
            "problems": []}

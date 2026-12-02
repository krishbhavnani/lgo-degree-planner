"""EECS Who's Teaching What: number cells, rows, semesters and the secondary-source rules.

Every number cell below is copied from the real Fall 2026 / Spring 2027 pages (Dec 2026). The
page prints the pre-2022 number in a span after the current one, which reads run together as
text ("6.53506.847").
"""

import json
import os
import shutil
import tempfile
import unittest

import scrape
from pipeline import config
from pipeline.fetch import FetchResult
from pipeline.sources import whos_teaching_what as wtw
from pipeline.sources.common import expand_numbers


def ok(body, url="https://eecsis.mit.edu/who_is_teaching_what.pcgi"):
    return FetchResult(url, 200, body.encode("utf-8"))


class NumberCellTest(unittest.TestCase):
    def test_real_cells(self):
        cases = {
            '6.5350<span class="old">6.847</span>': ["6.5350"],
            "6.2320/6320": ["6.2320", "6.6320"],
            "6.S102/S180": ["6.S102", "6.S180"],
            "6.S891/6.S893/12.S992": ["6.S891", "6.S893", "12.S992"],
            "6.S985/MAS.S60": ["6.S985", "MAS.S60"],
            '6.3700/2<span class="old">6.041/431</span>': ["6.3700", "6.3702"],
            '6.1000/A/B<span class="old">6.0001+2</span>': ["6.1000", "6.100A", "6.100B"],
            '6.2220/1/2<span class="old">6.131/1311/330</span>': ["6.2220", "6.2221", "6.2222"],
            '6.9110/9130<span class="old">6.911/3</span>': ["6.9110", "6.9130"],
            "6.C01/C011/C51/C511": ["6.C01", "6.C011", "6.C51", "6.C511"],
            "6.C27/C67": ["6.C27", "6.C67"],
            "6.C06/18.C06": ["6.C06", "18.C06"],
            "21M.389/589": ["21M.389", "21M.589"],
            "6.S959": ["6.S959"],
            "6.UAT": ["6.UAT"],
        }
        for cell, numbers in cases.items():
            self.assertEqual(wtw.parse_numbers(cell), numbers, cell)

    def test_unreadable_cell_is_none_not_a_guess(self):
        for cell in ("", "TBD", "6.S9xx", "6.1000/", "see 6.9110", "6.0001+2"):
            self.assertIsNone(wtw.parse_numbers(cell), cell)

    def test_eecs_updates_share_the_expansion(self):
        self.assertEqual(expand_numbers("6.3930/2"), ["6.3930", "6.3932"])
        self.assertEqual(expand_numbers("6.S043/6.S983"), ["6.S043", "6.S983"])


def row(area, number, title, lecturers, recitation=""):
    return ('<tr id="x">\n<td>%s</td>\n<td>%s</td>\n<td>%s</td>\n<td>%s</td>\n<td>%s</td>\n</tr>'
            % (area, number, title, lecturers, recitation))


def page(rows, selected="S,2027", options=("S,2027", "F,2026", "S,2026")):
    opts = "".join('<option value="%s" %s>' % (o, "selected" if o == selected else "")
                   for o in options)
    return ("<html><select>%s</select><table><thead><tr><th>Area</th><th>Subject Number</th>"
            "</tr></thead><tbody>%s</tbody></table></html>" % (opts, "".join(rows)))


ROWS = [
    row("AID", "6.S985/MAS.S60", "Modeling: Multimodal Approaches",
        '<a href="mailto:x@mit.edu">Paul Liang</a><br>Randall Davis'),
    row("CS", "6.S959", "Advanced Compilers", '<a href="mailto:y@mit.edu">Rachit Nigam</a>'),
    row("", "6.UAT", "Oral Communication", "Tony L. Eng", "Hari Balakrishnan<br>Sangeeta Bhatia"),
    # A cross-reference row: no title or instructors of its own.
    '<tr>\n<td></td>\n<td>6.9130<span class="old">6.913</span></td>\n\n'
    '<td colspan="3">see <a href="#6.9110">6.9110/9130<span class="old">6.911/3</span></a></td>\n</tr>',
    row("CS", "6.S9xx", "Something New", "A. Person"),
]


class RowsTest(unittest.TestCase):
    def test_rows(self):
        rows, problems = wtw.parse_page(page(ROWS), "Spring 2027", "whos-teaching-what/spring-2027")
        by = {r["numbers"][0]: r for r in rows}
        self.assertEqual(sorted(by), ["6.S959", "6.S985", "6.UAT"])
        self.assertEqual(by["6.S985"], {
            "term": "Spring 2027", "numbers": ["6.S985", "MAS.S60"],
            "title": "Modeling: Multimodal Approaches", "lecturers": ["Paul Liang", "Randall Davis"],
            "recitation_instructors": [], "area": "AID", "_page": "whos-teaching-what/spring-2027"})
        self.assertEqual(by["6.UAT"]["recitation_instructors"], ["Hari Balakrishnan", "Sangeeta Bhatia"])
        self.assertEqual(by["6.UAT"]["area"], "")
        # The unreadable cell is named in a warning and its row skipped.
        self.assertEqual(problems, [("warn", "Spring 2027: can't read the subject number '6.S9xx' "
                                             "(Something New); row skipped")])


class SemestersTest(unittest.TestCase):
    def test_terms_from_the_semester_menu_from_the_first_eecs_term(self):
        self.assertEqual(config.EECS_FIRST_TERM, "Fall 2026")
        self.assertEqual(wtw.semesters(page([])), ["Spring 2027", "Fall 2026", "Spring 2026"])
        self.assertEqual(wtw.followed_terms(page([])), ["Spring 2027", "Fall 2026"])

    def test_discover_and_extract(self):
        results = {config.WTW_SOURCE.key: ok(page(ROWS))}
        found = wtw.discover([config.WTW_SOURCE], results)
        self.assertEqual([(s.key, s.url) for s in found], [
            ("whos-teaching-what/spring-2027", config.WTW_URL + "?semester=S&year=2027"),
            ("whos-teaching-what/fall-2026", config.WTW_URL + "?semester=F&year=2026")])
        results[found[0].key] = ok(page(ROWS))
        results[found[1].key] = ok(page(ROWS[:2], selected="F,2026"))
        ex = wtw.extract([config.WTW_SOURCE] + found, results, None)
        self.assertEqual([(t["term"], t["rows"]) for t in ex["terms"]],
                         [("Spring 2027", 3), ("Fall 2026", 2)])
        self.assertEqual(len(ex["records"]), 5)
        self.assertEqual([lvl for lvl, _ in ex["problems"]], ["warn"])

    def test_a_page_for_another_semester_is_not_read_as_this_one(self):
        results = {config.WTW_SOURCE.key: ok(page(ROWS))}
        found = wtw.discover([config.WTW_SOURCE], results)
        for s in found:
            results[s.key] = ok(page(ROWS))     # both answer with Spring 2027
        ex = wtw.extract([config.WTW_SOURCE] + found, results, None)
        self.assertIn(("fail", "Fall 2026: the page shows Spring 2027"), ex["problems"])

    def test_row_count_drop_against_the_last_extract(self):
        results = {config.WTW_SOURCE.key: ok(page(ROWS[:1], options=("S,2027",)))}
        found = wtw.discover([config.WTW_SOURCE], results)
        results[found[0].key] = ok(page(ROWS[:1], options=("S,2027",)))
        last = {"terms": [{"term": "Spring 2027", "rows": 90}]}
        ex = wtw.extract([config.WTW_SOURCE] + found, results, last)
        self.assertIn(("fail", "Spring 2027: rows dropped from 90 to 1"), ex["problems"])


class NeverBlocksTest(unittest.TestCase):
    """Who's Teaching What only corroborates: a problem is a warning even on the first run."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="lgo-dp-test-")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_wtw(self, results):
        sources = [config.WTW_SOURCE] + wtw.discover([config.WTW_SOURCE], results)
        return scrape.secondary("whos_teaching_what", "whos-teaching-what", sources, results,
                                lambda last: wtw.extract(sources, results, last), self.dir,
                                drop_check=False, blocking=False)

    def test_not_fetched_without_an_earlier_extract_is_a_warning(self):
        ex = self.run_wtw({config.WTW_SOURCE.key: FetchResult(config.WTW_URL, 503, b"")})
        self.assertEqual(ex["records"], [])
        self.assertEqual({lvl for lvl, _ in ex["problems"]}, {"warn"})

    def test_drop_keeps_the_last_extract_with_a_warning(self):
        os.makedirs(os.path.join(self.dir, "extracts"))
        last = {"run_id": "r0", "terms": [{"term": "Spring 2027", "rows": 90}],
                "records": [{"term": "Spring 2027", "numbers": ["6.S959"]}] * 90}
        with open(os.path.join(self.dir, "extracts", "whos_teaching_what.json"), "w") as f:
            json.dump(last, f)
        one = page(ROWS[:1], options=("S,2027",))
        results = {config.WTW_SOURCE.key: ok(one),
                   "whos-teaching-what/spring-2027": ok(one)}
        ex = self.run_wtw(results)
        self.assertTrue(ex["_fallback"])
        self.assertEqual(len(ex["records"]), 90)
        self.assertEqual(ex["problems"][0][0], "warn")


if __name__ == "__main__":
    unittest.main()

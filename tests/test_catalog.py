import json
import os
import shutil
import tempfile
import unittest

from pipeline import config, extracts
from pipeline.sources import aags, catalog


def block(num, title, *, anchors=None, grad=True, extra=""):
    """One catalog subject block, shaped like student.mit.edu/catalog pages."""
    anchors = anchors or [num.split("-")[0]]
    return ("".join('<a name="%s"></a>' % a for a in anchors) +
            "\n<p><h3>%s %s\n<br><img alt=\"______\" src=\"/icns/hr.gif\"></h3>" % (num, title) +
            ('<img alt="Graduate">' if grad else '<img alt="Undergraduate">') +
            ' (<img alt="Spring">)%s<br>Units: 3-0-9<br>' % extra +
            '<img alt="______" src="/icns/hr.gif"><br>About %s.<br><I>A. Teacher</I>'
            "</p><!--end-->\n" % title)


def page(blocks, term="Fall 2026", years=("2026-2027", "2027-2028")):
    icons = "".join('<img alt="Not offered academic year %s">' % y for y in years)
    body = "".join(blocks)
    return ("<html><head><title>%s Course 15: Management</title></head><body>"
            "<h2>Seminars</h2>%s<!--icons %s--></body></html>" % (term, body, icons))


def m15(blocks, **kw):
    return {"m15c": page(blocks, **kw)}


class YearsTest(unittest.TestCase):
    def test_years_from_icons_and_title(self):
        years, problems = catalog.detect_years(m15([]))
        self.assertEqual(years, {"term": "Fall 2026", "listed": ["Fall 2026"], "this": "2026-2027",
                                 "next": "2027-2028"})
        self.assertEqual(problems, [])

    def test_semester_flip_title_lists_two_terms(self):
        # After the flip (Nov 23, 2026) MIT titles every page "IAP/Spring 2027".
        pages = {p: h.replace("<title>Fall 2026", "<title>IAP/Spring\n2027")
                 for p, h in m15([]).items()}
        years, problems = catalog.detect_years(pages)
        self.assertEqual((years["term"], years["listed"], years["this"]),
                         ("IAP 2027", ["IAP 2027", "Spring 2027"], "2026-2027"))
        self.assertEqual(problems, [])
        self.assertEqual(catalog.page_terms("<title>Fall 2026 Course 6</title>"), ["Fall 2026"])

    def test_spring_term_same_academic_year(self):
        years, problems = catalog.detect_years(m15([], term="Spring 2027"))
        self.assertEqual(years["this"], "2026-2027")
        self.assertEqual(problems, [])

    def test_rollover_mismatch_is_a_warning(self):
        # Title still says Spring 2027 but the icons already name next year's pair.
        years, problems = catalog.detect_years(
            m15([], term="Spring 2027", years=("2027-2028", "2028-2029")))
        self.assertEqual(years["this"], "2027-2028")
        self.assertEqual([lvl for lvl, _ in problems], ["warn"])

    def test_three_years_fail(self):
        _, problems = catalog.detect_years(
            m15([], years=("2025-2026", "2026-2027", "2027-2028")))
        self.assertIn("fail", [lvl for lvl, _ in problems])

    def test_no_icons_falls_back_to_title_with_warning(self):
        years, problems = catalog.detect_years(m15([], years=()))
        self.assertEqual(years["this"], "2026-2027")
        self.assertEqual([lvl for lvl, _ in problems], ["warn"])

    def test_offering_status_uses_detected_years(self):
        years = {"term": "Fall 2027", "this": "2027-2028", "next": "2028-2029"}
        body = '<img alt="Not offered academic year 2027-2028">'
        self.assertEqual(catalog.offering_status(body, years)[0],
                         "Not offered this year (2027-2028)")


class IdentityTest(unittest.TestCase):
    def test_heading_not_anchor_decides_number(self):
        # The 15.S11 block sits under a 15.S10 anchor (bunched anchors on the real page).
        ex = catalog.extract(m15([
            block("15.S10", "Special Seminar in Management"),
            block("15.S11", "Special Seminar in Management", anchors=["15.S10"]),
            block("15.S10-15.S12", "Special Seminar in Management",
                  anchors=["15.S10", "15.S11", "15.S12"]),
        ]))
        nums = [r["number"] for r in ex["records"]]
        self.assertEqual(nums, ["15.S10", "15.S11", "15.S12"])
        self.assertEqual(ex["problems"], [])

    def test_range_is_one_row_labeled_with_range(self):
        ex = catalog.extract(m15([block("15.840-15.843", "Seminar in Marketing")]))
        (r,) = ex["records"]
        self.assertEqual(r["number"], "15.840-15.843")
        self.assertEqual(r["title"], "Seminar in Marketing")
        self.assertEqual(r["range_numbers"], ["15.840", "15.841", "15.842", "15.843"])
        self.assertEqual(r["url"], config.CATALOG_URL.format("m15c") + "#15.840")

    def test_numbers_with_own_block_leave_the_range(self):
        ex = catalog.extract(m15([
            block("15.579", "Topics in IT"),
            block("15.579-15.580", "Seminar in Information Technology", anchors=["15.580"]),
        ]))
        self.assertEqual([(r["number"], r["title"]) for r in ex["records"]],
                         [("15.579", "Topics in IT"),
                          ("15.580", "Seminar in Information Technology")])

    def test_numbers_listed_elsewhere_leave_the_range(self):
        ex = catalog.extract(m15([block("15.S20-15.S22", "Special Seminar")]),
                             own_numbers={"15.S21"})
        (r,) = ex["records"]
        self.assertEqual(r["range_numbers"], ["15.S20", "15.S22"])

    def test_fully_covered_range_makes_no_row(self):
        ex = catalog.extract(m15([block("15.S10", "A"), block("15.S11", "B"),
                                  block("15.S10-15.S11", "Range", anchors=["15.S10"])]))
        self.assertEqual([r["number"] for r in ex["records"]], ["15.S10", "15.S11"])

    def test_block_missing_end_marker_does_not_swallow_the_next(self):
        # On the live m15b page (Nov 2026) 15.401 has no "<!--end-->", so 15.402 was read as the
        # tail of 15.401 and never listed. An undergraduate block missing its marker must not
        # borrow the next block's Graduate icon either (2.674 / 2.675 on m2b).
        unterminated = lambda b: b.replace("</p><!--end-->", "")
        ex = catalog.extract(m15([
            unterminated(block("15.401", "Managerial Finance")),
            block("15.402", "Corporate Finance"),
            unterminated(block("15.674", "Undergrad Lab", grad=False)),
            block("15.675", "Grad Lab"),
        ]))
        self.assertEqual([(r["number"], r["title"]) for r in ex["records"]],
                         [("15.401", "Managerial Finance"), ("15.402", "Corporate Finance"),
                          ("15.675", "Grad Lab")])
        self.assertNotIn("Corporate Finance", ex["records"][0]["description"])
        self.assertEqual(ex["undergraduate"], ["15.674"])

    def test_undergraduate_skipped(self):
        ex = catalog.extract(m15([block("15.010", "Undergrad Econ", grad=False)]))
        self.assertEqual(ex["records"], [])
        self.assertEqual(ex["all_titles"]["15.010"], "Undergrad Econ")

    def test_m6e_sections_are_course_6_and_its_common_ground_is_read_once(self):
        html = page([block("6.9230", "Critical Conversations"),
                     '<h2>Special Subjects</h2>', block("6.S985", "Special Subject in EECS"),
                     '<h2>Common Ground for Computing Education</h2>',
                     block("6.C51", "Modeling with Machine Learning")])
        ex = catalog.extract({"m6e": html})
        by_num = {r["number"]: r for r in ex["records"]}
        self.assertEqual(sorted(by_num), ["6.9230", "6.C51", "6.S985"])
        self.assertEqual(by_num["6.S985"]["department"], "Course 6 — EECS")
        self.assertEqual(by_num["6.S985"]["category"], "Special Subjects")
        self.assertTrue(by_num["6.C51"].get("common_ground"))
        self.assertEqual(ex["counts"], {"departments": 2, "common_ground": 1})

    def test_duplicate_numbers_reported_as_failure(self):
        ex = catalog.extract(m15([block("15.S10", "A"), block("15.S10", "B")]))
        self.assertIn("fail", [lvl for lvl, _ in ex["problems"]])

    def test_expand_range(self):
        self.assertEqual(catalog.expand_range("6.S963", "6.S965"),
                         ["6.S963", "6.S964", "6.S965"])
        self.assertEqual(catalog.expand_range("2.S790", "2.S792"),
                         ["2.S790", "2.S791", "2.S792"])
        self.assertEqual(catalog.expand_range("15.5", "16.2"), ["15.5", "16.2"])


class ScheduleTest(unittest.TestCase):
    ROOM = '(<a href="http://whereis.mit.edu/map-jpg?mapterms=E62">%s</a>)'

    def lecture(self, *sections):
        """A Lecture segment as the catalog prints it: <i>code</i> (room) joined by "or"."""
        return "<b>Lecture:</b> " + " or ".join(
            "<i>%s</i> %s" % (code, self.ROOM % room if room else "") for code, room in sections)

    def test_every_section_of_a_component_with_its_room(self):
        seg = self.lecture(("TR10-11.30", "E62-233"), ("TR1-2.30", "E51-395"), ("MW10-11.30", "E52-164"),
                           ("MW1-2.30", "E52-164"), ("MW2.30-4", "E52-164"))
        [lec] = catalog.parse_schedule(seg)
        self.assertEqual(lec["kind"], "Lecture")
        self.assertEqual([(s["code"], s["room"]) for s in lec["sections"]],
                         [("TR10-11.30", "E62-233"), ("TR1-2.30", "E51-395"), ("MW10-11.30", "E52-164"),
                          ("MW1-2.30", "E52-164"), ("MW2.30-4", "E52-164")])
        self.assertEqual(lec["sections"][1]["meetings"], [{"days": ["Tue", "Thu"], "start": "13:00", "end": "14:30"}])
        self.assertEqual(catalog.schedule_summary([lec]), "Lecture: Tue/Thu 10:00–11:30 (+4 more sections)")

    def test_a_single_hour_is_a_one_hour_block(self):
        self.assertEqual(catalog.parse_meeting("F2"), {"days": ["Fri"], "start": "14:00", "end": "15:00"})
        self.assertEqual(catalog.parse_meeting("TRF11"), {"days": ["Tue", "Thu", "Fri"], "start": "11:00", "end": "12:00"})

    def test_evening_codes(self):
        self.assertEqual(catalog.parse_meeting("R EVE (7-9 PM)"), {"days": ["Thu"], "start": "19:00", "end": "21:00"})
        self.assertEqual(catalog.parse_meeting("W EVE (4.30-6 PM)"), {"days": ["Wed"], "start": "16:30", "end": "18:00"})
        [lec] = catalog.parse_schedule(self.lecture(("W EVE (5 PM)", "E51-145")) + " <b>+final</b>")
        self.assertEqual(lec["sections"], [{"code": "W EVE (5 PM)", "room": "E51-145", "date": None,
                                            "meetings": [{"days": ["Wed"], "start": "17:00", "end": "18:00"}]}])

    def test_tba_and_unparseable_codes_keep_the_code_without_times(self):
        [lec] = catalog.parse_schedule("<b>Lecture:</b> <i>TBA</i>")
        self.assertEqual(lec["sections"], [{"code": "TBA", "meetings": [], "room": None, "date": None}])
        self.assertEqual(catalog.schedule_summary([lec]), "Lecture: TBA")
        self.assertEqual(catalog.parse_section("tbd")["meetings"], [])

    def test_several_meeting_patterns_and_section_dates(self):
        s = catalog.parse_section("T1-3,F9-12.30 ( E62-262 )")
        self.assertEqual([(m["days"], m["start"], m["end"]) for m in s["meetings"]],
                         [(["Tue"], "13:00", "15:00"), (["Fri"], "09:00", "12:30")])
        comp = catalog.parse_component("Lecture", "TR10-11.30 (BEGINS MAR 29) ( E51-145 ) or "
                                       "TR10-11.30 (ENDS MAR 12) ( E51-145 ) or TR1-2.30 ( E62-223 ) or TR1-2.30 ( E51-325 )")
        # One course in both halves: same code, two sections. The same time in two rooms: one section.
        self.assertEqual([(s["code"], s["date"], s["room"]) for s in comp["sections"]],
                         [("TR10-11.30", "Begins Mar 29", "E51-145"), ("TR10-11.30", "Ends Mar 12", "E51-145"),
                          ("TR1-2.30", None, "E62-223 / E51-325")])

    def test_half_term_block(self):
        # 15.014 as MIT lists it: "first half of term" after the season, "Ends Mar 12." before
        # the schedule.
        body = ('<a name="15.014"></a><p><h3>15.014 Applied Macro- and International Economics II<br>'
                '<img alt="______" src="/icns/hr.gif"></h3><img alt="Graduate"> (<img alt="Spring">); '
                'first half of term<br>Prereq: None<br>Units: 4-0-2<br> Ends Mar 12. ' +
                self.lecture(("MW8.30-10", "E62-250"), ("MW10-11.30", "E62-250")) +
                '<!--s--><br><img alt="______" src="/icns/hr.gif"><br>About it.<br><I>A. Teacher</I>')
        rec = catalog.parse_block("15.014", body, "", "m15a", "Course 15", {"this": "2026-2027", "next": "2027-2028"})
        self.assertEqual((rec["half_term"], rec["date_note"]), ("H1", "Ends Mar 12"))
        self.assertEqual([s["code"] for s in rec["schedule"][0]["sections"]], ["MW8.30-10", "MW10-11.30"])
        self.assertEqual(rec["schedule_summary"], "Lecture: Mon/Wed 08:30–10:00 (+1 more section)")


class InstructorTest(unittest.TestCase):
    def test_instructors_by_season_and_description_without_labels(self):
        # 15.402 on m15b: "Fall: <I>J. Bai</I><br>Spring: <I>C. Palmer</I>". The description
        # used to keep the dangling "Fall:" and every term got J. Bai.
        b = block("15.402", "Corporate Finance").replace(
            "<br><I>A. Teacher</I>", "\n<br>Fall: <I>J. Bai</I><br>Spring: <I>C. Palmer</I>"
            "<br>No textbook information available\n")
        (r,) = catalog.extract(m15([b]))["records"]
        self.assertEqual(r["instructors"], {"Fall": "J. Bai", "Spring": "C. Palmer"})
        self.assertEqual(r["description"], "About Corporate Finance.")

    def test_unlabeled_name_covers_every_season(self):
        (r,) = catalog.extract(m15([block("15.401", "Managerial Finance")]))["records"]
        self.assertEqual(r["instructors"], {"": "A. Teacher"})
        self.assertEqual(r["description"], "About Managerial Finance.")


class AagsTest(unittest.TestCase):
    def test_every_listed_subject_is_approved_whatever_its_color(self):
        html = ('<a style="color:blue;" href="x?search=6.7900">a</a>'
                '<a href="x?search=6.5950" style="color:grey;">b</a>'
                '<a style="color:black;" href="x?search=15.C51">c</a>')
        ex = aags.extract(html)
        self.assertEqual(ex["records"], [{"number": "15.C51", "status": "Approved"},
                                         {"number": "6.5950", "status": "Approved"},
                                         {"number": "6.7900", "status": "Approved"}])


class ExtractFileTest(unittest.TestCase):
    def test_records_carry_provenance(self):
        tmp = tempfile.mkdtemp(prefix="lgo-dp-test-")
        try:
            ex = catalog.extract(m15([block("15.840-15.843", "Seminar in Marketing")]))
            src = config.catalog_source("m15c")
            entries = {src.key: {"stored": "snapshots/catalog/m15c/x.html.gz",
                                 "fetched_at": "2026-10-28T02:41:48Z"}}
            written = extracts.write_all(tmp, "run1", [src], entries, {"catalog": ex})
            self.assertEqual(written, ["extracts/catalog.json"])
            with open(os.path.join(tmp, "extracts", "catalog.json"), encoding="utf-8") as f:
                doc = json.load(f)
            rec = doc["records"][0]
            self.assertEqual(rec["_src"], {"page": "catalog/m15c",
                                           "snapshot": "snapshots/catalog/m15c/x.html.gz",
                                           "fetched_at": "2026-10-28T02:41:48Z"})
            self.assertNotIn("eval_hours_in", rec)
            self.assertEqual(doc["years"]["this"], "2026-2027")
        finally:
            shutil.rmtree(tmp)


if __name__ == "__main__":
    unittest.main()

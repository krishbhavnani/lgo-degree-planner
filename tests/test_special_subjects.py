"""Special subjects: one merge of WebSIS, the EECS subject updates, Who's Teaching What and the
Action Learning booklet per number and term (pipeline/special_subjects.py), and what the course
database makes of the merged rows.

The examples are the real Spring 2027 listings (Dec 2026): 6.S985 (WebSIS times, real title in
Who's Teaching What), 6.S898 (WebSIS times only, its URL line pointing to an older updates page),
6.S959 (no times, Who's Teaching What has it) and 6.S890 (a placeholder nothing confirms).
"""

import unittest

from pipeline import db as cdb
from pipeline import identity
from pipeline import special_subjects as ss
from pipeline.sources import catalog

YEARS = {"term": "IAP 2027", "listed": ["IAP 2027", "Spring 2027"], "this": "2026-2027",
         "next": "2027-2028"}
EECS = "Special Subject in Electrical Engineering and Computer Science"


def websis(number, title=EECS, terms=("Spring",), times=None, instructor="A. Teacher", **kw):
    """A WebSIS catalog row, shaped like catalog.parse_block's."""
    sched = [catalog.parse_component("Lecture", times)] if times else []
    r = {"number": number, "title": title, "department": "Course 6 — EECS",
         "category": "Special Subjects", "terms": list(terms), "offering_status": "Offered",
         "offering_notes": [], "meets_with": [], "same_as": [], "prereq_raw": "None",
         "prereq_numbers": [], "units_raw": "3-0-9", "units": {"lec": 3, "lab": 0, "prep": 9},
         "units_total": 12, "units_kind": "fixed", "half_term": None, "date_note": None,
         "schedule": sched, "schedule_summary": catalog.schedule_summary(sched),
         "description": "Covers subject matter not offered in the regular curriculum.",
         "instructors": {"": instructor} if instructor else {}, "home_url": None,
         "url": "https://student.mit.edu/catalog/m6e.html#" + number, "aags": "Not approved",
         "design_approved": None, "action_learning": None}
    r.update(kw)
    return r


def update(numbers, title, term="Spring 2027", **kw):
    r = {"numbers": list(numbers), "number": "/".join(numbers), "title": title, "term": term,
         "level": "Graduate", "units_raw": "3-0-9", "prereq_raw": "", "satisfies": "",
         "instructors": "Omar Khattab (EECS)", "schedule_raw": "W11-1, room 32-144",
         "description": "From the updates.", "was": [], "url": "https://eecs/updates#x"}
    r.update(kw)
    return r


def wtw(numbers, title, lecturers, term="Spring 2027"):
    return {"term": term, "numbers": list(numbers), "title": title, "lecturers": list(lecturers),
            "recitation_instructors": [], "area": "AID"}


def merged(catalog_rows=(), updates=(), wtw_rows=(), labs=None, all_titles=None):
    rows, notes = ss.rows(list(catalog_rows), list(updates), list(wtw_rows), labs or {}, YEARS,
                          [], ["Artificial Intelligence"], all_titles)
    return {(r["number"], r["term"]): r for r in rows}, notes


def observe(rows, special=(), design_rows=()):
    return cdb.observe({"rows": rows, "special": list(special), "eval_records": {},
                        "design_rows": list(design_rows), "years": YEARS})


class PlaceholderTest(unittest.TestCase):
    def test_mit_placeholders_across_departments(self):
        for t in (EECS, "Special Subject in Computer Science", "Special Subject in Engineering "
                  "Leadership", "Graduate Special Subject in Mechanical Engineering",
                  "Special Subject in Mechanical Engineering", "Graduate Special Subject in "
                  "Bioengineering", "Special Seminar in Management", "Special Distance Learning "
                  "Seminar in Management", "Special Studies: EECS",
                  "Special Studies: Electrical Engineering and Computer Science"):
            self.assertTrue(identity.is_placeholder(t), t)

    def test_real_titles(self):
        for t in ("Advanced Compilers", "Special Subject in EECS: Robotics",
                  "Special Topics in Operations Research", "Generative AI Lab"):
            self.assertFalse(identity.is_placeholder(t), t)


class InclusionTest(unittest.TestCase):
    def test_timed_and_in_whos_teaching_what(self):   # 6.S985
        rows, notes = merged([websis("6.S985", times="TR2.30-4 ( E14-633 )", instructor="P. Liang")],
                             wtw_rows=[wtw(["6.S985", "MAS.S60"], "Modeling: Multimodal Approaches",
                                           ["Paul Liang", "Randall Davis"])])
        r = rows[("6.S985", "Spring 2027")]
        self.assertEqual(r["title"], "Modeling: Multimodal Approaches")
        self.assertEqual(r["instructors"], {"": "P. Liang"})          # WebSIS first
        self.assertEqual(r["schedule_summary"], "Lecture: Tue/Thu 14:30–16:00")
        self.assertEqual(r["sources"], ["websis", "wtw"])
        self.assertEqual(r["term_status"], "listed")
        self.assertEqual(list(rows), [("6.S985", "Spring 2027")])     # no next-year guess

    def test_timed_only_keeps_placeholder_and_link(self):   # 6.S898
        link = "https://www.eecs.mit.edu/academics/subject-updates/subject-updates-spring-2026/#6_S898"
        rows, notes = merged([websis("6.S898", "Special Subject in Computer Science",
                                     times="TR11-12.30 ( 32-155 )", instructor="M. Ghaffari",
                                     units_raw=None, units_kind="arranged", units_total=None,
                                     home_url=link)])
        r = rows[("6.S898", "Spring 2027")]
        self.assertEqual(r["title"], "Special Subject in Computer Science")
        self.assertEqual(r["home_url"], link)
        self.assertEqual(r["units_kind"], "arranged")
        self.assertEqual(r["sources"], ["websis"])
        self.assertIn("WebSIS-timed special subjects missing from Who's Teaching What: "
                      "6.S898 (Spring 2027)", notes)

    def test_no_times_but_in_whos_teaching_what(self):   # 6.S959
        rows, _ = merged([websis("6.S959", instructor="R. Nigam")],
                         wtw_rows=[wtw(["6.S959"], "Advanced Compilers", ["Rachit Nigam"])])
        r = rows[("6.S959", "Spring 2027")]
        self.assertEqual((r["title"], r["instructors"][""]), ("Advanced Compilers", "R. Nigam"))
        self.assertEqual(r["schedule"], [])

    def test_placeholder_with_no_evidence_is_left_out(self):   # 6.S890, and 15.S / 2.S alike
        rows, notes = merged([websis("6.S890"), websis("2.S999", "Graduate Special Subject in "
                                                       "Mechanical Engineering")])
        self.assertEqual(rows, {})
        self.assertIn("special subjects left out, no times or source for any term (MIT "
                      "placeholders): 2: 6.S890, 2.S999", notes)

    def test_a_range_row_follows_the_same_rule(self):
        # "6.S963-6.S967 Special Studies: EECS": no times, and no source names any of its numbers.
        members = ["6.S963", "6.S965", "6.S966", "6.S967"]   # 6.S964 left for its own row
        rng = websis("6.S963-6.S967", "Special Studies: EECS", terms=("Fall",),
                     range_numbers=members)
        rows, notes = merged([rng])
        self.assertEqual(rows, {})
        self.assertIn("6.S963-6.S967", notes[0])
        # A source naming one of its numbers for a term is evidence for the row.
        rows, _ = merged([rng], wtw_rows=[wtw(["6.S966"], "Grid Control", ["A. B."],
                                              term="Fall 2027")])
        self.assertEqual(list(rows), [("6.S963-6.S967", "Fall 2027")])
        obs = observe(list(rows.values()))
        self.assertEqual((obs["6.S963-6.S967"]["kind"], list(obs["6.S963-6.S967"]["offerings"])),
                         ("range", ["Fall 2027"]))

    def test_a_real_catalog_title_needs_no_other_evidence(self):
        rows, _ = merged([websis("15.S99", "Topics in Supply Chains", terms=("Spring",))])
        self.assertEqual({t: r["term_status"] for (n, t), r in rows.items()},
                         {"Spring 2027": "listed", "Spring 2028": "unverified"})

    def test_only_in_the_updates_stays(self):   # 6.S978: not on WebSIS
        rows, _ = merged(updates=[update(["6.S978"], "Engineering AI Systems", term="Fall 2026")])
        r = rows[("6.S978", "Fall 2026")]
        self.assertEqual((r["term_status"], r["sources"]), ("listed", ["eecs_updates"]))
        self.assertEqual(r["schedule_summary"], "Lecture: Wed 11:00–13:00")
        self.assertEqual(r["instructors"], {"": "Omar Khattab"})
        self.assertEqual(r["department"], "Course 6 — EECS")
        self.assertEqual(r["units_total"], 12)

    def test_a_past_term_named_by_the_updates_and_no_borrowed_topic(self):   # 6.S950
        # WebSIS lists 6.S950 for Spring with no times; Fall 2026's updates give a topic. That
        # topic is Fall's only: Spring 2027 has no evidence.
        rows, _ = merged([websis("6.S950", terms=("Fall", "Spring"))],
                         updates=[update(["6.S950"], "Agency with AI", term="Fall 2026")])
        self.assertEqual(list(rows), [("6.S950", "Fall 2026")])
        r = rows[("6.S950", "Fall 2026")]
        self.assertEqual(r["sources"], ["websis", "eecs_updates"])
        self.assertEqual(r["schedule_summary"], "Lecture: Wed 11:00–13:00")   # WebSIS has none

    def test_a_number_only_whos_teaching_what_lists_does_not_exist(self):
        rows, notes = merged(wtw_rows=[wtw(["6.S777"], "Ghost Subject", ["A. B."])])
        self.assertEqual(rows, {})
        self.assertIn("Course 6 rows in Who's Teaching What with no WebSIS listing: "
                      "6.S777 Ghost Subject (Spring 2027)", notes)


class PrecedenceTest(unittest.TestCase):
    def test_fields(self):
        row = websis("6.S955", times="MW1-2.30 ( 4-270 )", instructor=None,
                     units_raw="2-0-10", units={"lec": 2, "lab": 0, "prep": 10})
        rows, _ = merged([row], [update(["6.S955"], "ML for Signal Processing (updates)")],
                         [wtw(["6.S955"], "ML for Signal Processing (WTW)", ["Paris Smaragdis"])])
        r = rows[("6.S955", "Spring 2027")]
        self.assertEqual(r["title"], "ML for Signal Processing (updates)")   # updates > WTW
        self.assertEqual(r["instructors"], {"": "Paris Smaragdis"})         # WTW > updates
        self.assertEqual(r["description"], "From the updates.")             # updates > WebSIS
        self.assertEqual(r["units_raw"], "2-0-10")                          # WebSIS > updates
        self.assertEqual(r["schedule_summary"], "Lecture: Mon/Wed 13:00–14:30")
        self.assertEqual(r["url"], row["url"])                              # WebSIS's entry
        self.assertEqual(r["sources"], ["websis", "eecs_updates", "wtw"])

    def test_websis_units_arranged_is_no_figure(self):
        row = websis("6.S891", times="TR1-2.30", units_raw=None, units_kind="arranged",
                     units_total=None, units={"lec": None, "lab": None, "prep": None})
        rows, _ = merged([row], [update(["6.S891"], "AI for Climate Action", units_raw="3-0-9")])
        self.assertEqual(rows[("6.S891", "Spring 2027")]["units_total"], 12)
        rows, _ = merged([row])
        self.assertEqual(rows[("6.S891", "Spring 2027")]["units_kind"], "arranged")

    def test_merge_needs_websis_or_the_updates(self):
        self.assertIsNone(ss.merge("6.S777", "Spring 2027", YEARS,
                                   wtw=wtw(["6.S777"], "Ghost", ["A"])))


class ListingsTest(unittest.TestCase):
    def test_several_graduate_numbers(self):
        # "6.S891/6.S893/12.S992": WebSIS lists 6.S891 and 6.S893, each its own row in the joint
        # group; 12.S992 (not scraped) only names the group.
        rec = update(["6.S891", "6.S893", "12.S992"], "AI for Climate Action")
        rows, _ = merged([websis("6.S891", times="TR1-2.30"), websis("6.S893", times="TR1-2.30")],
                         [rec])
        self.assertEqual(sorted(rows), [("6.S891", "Spring 2027"), ("6.S893", "Spring 2027")])
        self.assertEqual(rows[("6.S893", "Spring 2027")]["same_as"], ["6.S891", "12.S992"])
        # Not on WebSIS at all: kept under the first number, the others joint.
        rows, _ = merged(updates=[rec])
        self.assertEqual(list(rows), [("6.S891", "Spring 2027")])
        self.assertEqual(rows[("6.S891", "Spring 2027")]["same_as"], ["6.S893", "12.S992"])

    def test_paired_listing_keeps_only_the_graduate_number(self):
        rows, _ = merged(updates=[update(["14.C396", "14.C896"], "AI Policy",
                                         level="Undergraduate and Graduate")])
        self.assertEqual(list(rows), [("14.C896", "Spring 2027")])
        self.assertEqual(rows[("14.C896", "Spring 2027")]["same_as"], [])


class LabTest(unittest.TestCase):
    LAB = {"code": "GENAI-LAB", "name": "Generative AI Lab", "term": "SPRING", "status": "confirmed"}

    def test_the_booklet_places_a_lab_and_names_it(self):
        # 15.S04 is a Fall placeholder in the catalog; the booklet's Generative AI Lab is Spring.
        row = websis("15.S04", "Special Seminar in Management", terms=("Fall",),
                     department="Course 15 — Management")
        rows, _ = merged([row], labs={"15.S04": self.LAB})
        self.assertEqual(list(rows), [("15.S04", "Spring 2027")])
        r = rows[("15.S04", "Spring 2027")]
        self.assertEqual((r["title"], r["sources"]), ("Generative AI Lab", ["action_learning"]))
        # The database: one course, the lab's designation, and design when the list names it.
        r.update(action_learning="GENAI-LAB", al_name="Generative AI Lab", al_term="Spring",
                 design_approved="approved")
        obs = observe([r], design_rows=[{"numbers": ["15.S04"], "name": "SSIM: Generative AI Lab"}])
        self.assertEqual(list(obs), ["15.S04~generative-ai-lab"])
        d = obs["15.S04~generative-ai-lab"]["designations"]
        self.assertEqual((d["action_learning"]["code"], d["design"]["value"]),
                         ("GENAI-LAB", "approved"))

    def test_an_unconfirmed_lab_is_no_evidence(self):
        row = websis("15.S04", "Special Seminar in Management", terms=("Spring",))
        rows, _ = merged([row], labs={"15.S04": dict(self.LAB, status="unconfirmed")})
        self.assertEqual(rows, {})

    def test_the_lab_designation_stays_on_its_own_term(self):
        lab = dict(self.LAB, term="SPRING")
        row = websis("15.S04", "Special Seminar in Management", terms=("Fall", "Spring"),
                     times="R1-4 ( E62-233 )")   # Spring is listed: times there; Fall 2027 has none
        rows, _ = merged([row], updates=[update(["15.S04"], "Other Topic", term="Fall 2027")],
                         labs={"15.S04": lab})
        self.assertEqual(sorted(t for _, t in rows), ["Fall 2027", "Spring 2027"])
        for r in rows.values():
            r.update(action_learning="GENAI-LAB", al_name="Generative AI Lab", al_term="Spring")
        obs = observe(list(rows.values()))
        self.assertIn("action_learning", obs["15.S04~generative-ai-lab"]["designations"])
        self.assertNotIn("action_learning", obs["15.S04~other-topic"]["designations"])


class DatabaseTest(unittest.TestCase):
    def test_one_offering_per_merged_term_with_its_sources(self):
        rows, _ = merged([websis("6.S985", times="TR2.30-4 ( E14-633 )",
                                 home_url="https://example.mit.edu/6s985")],
                         wtw_rows=[wtw(["6.S985"], "Modeling: Multimodal Approaches", ["P. L."])])
        off = observe(list(rows.values()))["6.S985~modeling-multimodal-approaches"]["offerings"]
        self.assertEqual(list(off), ["Spring 2027"])
        self.assertEqual(off["Spring 2027"]["sources"], ["websis", "wtw"])
        self.assertEqual(off["Spring 2027"]["link"], "https://example.mit.edu/6s985")
        self.assertEqual(off["Spring 2027"]["schedule"][0]["sections"][0]["room"], "E14-633")

    def test_the_same_topic_in_two_terms_is_one_course(self):
        recs = [update(["6.S978"], "Engineering AI", term="Fall 2026",
                       satisfies="AUS, AAGS in Artificial Intelligence"),
                update(["6.S978"], "Engineering AI", term="Spring 2027", description="Newer.")]
        rows, _ = merged(updates=recs)
        obs = observe(list(rows.values()), special=recs)
        c = obs["6.S978~engineering-ai"]
        self.assertEqual(sorted(c["offerings"]), ["Fall 2026", "Spring 2027"])
        self.assertEqual(c["description"], "Newer.")   # the latest term's
        # AAGS from Fall 2026's own record (EECS subject updates), kept on the merged course.
        self.assertEqual(c["designations"]["aags"],
                         {"value": "Approved", "source": "EECS subject updates", "scope": "Fall 2026",
                          "text": "AUS, AAGS in Artificial Intelligence"})

    def test_another_terms_record_gives_no_aags_and_the_official_list_wins(self):
        recs = [update(["6.S950"], "Agency with AI", term="Fall 2026",
                       satisfies="AUS, AAGS in Artificial Intelligence")]
        rows, _ = merged([websis("6.S950", terms=("Spring",), times="F1-4")], recs)
        obs = observe(list(rows.values()), special=recs)
        self.assertIn("aags", obs["6.S950~agency-with-ai"]["designations"])
        [spring] = [c for c in obs.values() if "Spring 2027" in c["offerings"]]
        self.assertNotIn("aags", spring["designations"])
        r = rows[("6.S950", "Fall 2026")]
        r["aags"] = "Approved"
        d = observe([r], special=recs)["6.S950~agency-with-ai"]["designations"]
        self.assertEqual(d["aags"]["source"], "EECS AAGS list")

    def test_a_regular_subjects_was_note_is_an_alias(self):
        rec = update(["6.7980"], "Topics in Multiagent Learning", was=["6.S890"])
        obs = observe([websis("6.7980", "Topics in Multiagent Learning")], special=[rec])
        self.assertEqual(obs["6.7980"]["aliases"], ["6.S890"])


class IdentityTest(unittest.TestCase):
    def test_a_placeholder_is_no_topic(self):
        self.assertEqual(identity.course_id("6.S898", "Special Subject in Computer Science",
                                            "Spring 2027"), "6.S898~spring-2027")
        self.assertEqual(identity.course_id("6.S898", "Robot Learning", "Spring 2027"),
                         "6.S898~robot-learning")
        self.assertEqual(identity.course_id("6.9230", "Critical Conversations", "Spring 2027"),
                         "6.9230")

    def run_db(self, db, rows, date):
        changes = cdb.merge(db, observe(rows), "run-" + date, date, YEARS["term"])
        return changes

    def test_a_real_title_takes_over_the_placeholder_identity(self):
        db = cdb.empty()
        placeholder = websis("6.S898", "Special Subject in Computer Science", times="TR11-12.30")
        rows, _ = merged([placeholder])
        self.run_db(db, list(rows.values()), "2026-12-03")
        self.assertEqual(list(db["courses"]), ["6.S898~spring-2027"])
        rows, _ = merged([placeholder], wtw_rows=[wtw(["6.S898"], "Robot Learning", ["M. G."])])
        changes = self.run_db(db, list(rows.values()), "2026-12-10")
        self.assertEqual(list(db["courses"]), ["6.S898~robot-learning"])
        c = db["courses"]["6.S898~robot-learning"]
        self.assertEqual(c["aliases"], ["6.S898~spring-2027"])
        self.assertEqual((c["first_seen"], c["title"]), ("2026-12-03", "Robot Learning"))
        kinds = {(x["kind"], x.get("field")) for x in changes}
        self.assertIn(("changed", "id"), kinds)
        self.assertNotIn(("course_added", None), kinds)
        self.assertNotIn(("course_removed", None), kinds)

    def test_an_older_placeholder_identity_moves_to_number_and_term(self):
        # Before identities knew placeholders, 15.S05 was "15.S05~special-seminar-in-management".
        db = cdb.empty()
        row = websis("15.S05", "Special Seminar in Management", times="W1-4")
        cdb.merge(db, observe([dict(row, term=None)]), "r1", "2026-11-01", YEARS["term"])
        self.assertEqual(list(db["courses"]), ["15.S05~special-seminar-in-management"])
        rows, _ = merged([row])
        self.run_db(db, list(rows.values()), "2026-12-03")
        self.assertEqual(list(db["courses"]), ["15.S05~spring-2027"])
        self.assertEqual(db["courses"]["15.S05~spring-2027"]["aliases"],
                         ["15.S05~special-seminar-in-management"])

    def test_a_real_titled_course_or_another_term_is_left_alone(self):
        db = cdb.empty()
        rows, _ = merged(updates=[update(["6.S950"], "Agency with AI", term="Fall 2026")])
        self.run_db(db, list(rows.values()), "2026-12-03")
        rows, _ = merged([websis("6.S950", times="F1-4")],
                         updates=[update(["6.S950"], "Agency with AI", term="Fall 2026")])
        self.run_db(db, list(rows.values()), "2026-12-10")
        self.assertEqual(sorted(db["courses"]), ["6.S950~agency-with-ai", "6.S950~spring-2027"])
        self.assertEqual(db["courses"]["6.S950~spring-2027"]["aliases"], [])


class UpdateHelpersTest(unittest.TestCase):
    def test_units(self):
        self.assertEqual(ss.parse_units("3–0–9")[2], 12)
        self.assertEqual(ss.parse_units("3 - 0 - 9")[0], "3-0-9")
        self.assertEqual(ss.parse_units("12 units (3-1.5-7.5)")[1]["lab"], 1.5)
        self.assertEqual(ss.parse_units("12")[2], 12)
        self.assertEqual(ss.parse_units(None)[2], None)

    def test_instructors_and_area(self):
        self.assertEqual(ss.clean_instructors("Nir N. Shavit (EECS) Alex Matveev (Outside)"),
                         "Nir N. Shavit, Alex Matveev")
        self.assertEqual(ss.research_area("AUS, AAGS in Theoretical Computer Science",
                                          ["Machine Learning", "Theoretical Computer Science"]),
                         "Theoretical Computer Science")
        self.assertIsNone(ss.research_area("", ["Vision"]))


if __name__ == "__main__":
    unittest.main()

"""national_feed_build.py -- one bus database per BODS feed version, which every build points at.

What it must keep true (the module's docstring has the why):

1. EVERY TRIP WITH ITS FULL CHAIN, across any number of ATCO areas -- a trip is never cut at a
   county border, because there is no area list at all.
2. A TRIP CALLING ONLY AT NATIONAL (9xx) STOPS IS DROPPED, and nothing else is: the database is
   a superset of every trial sample's.
3. THE trips(trip_id) INDEX EXISTS. The trial wrote it into a recipe as a step to type and every
   later root copied a builder without it (a build went from seconds to over ten minutes).
4. ONE DATABASE PER FEED VERSION: <root>/<feed_version>/bus.sqlite, refused when it already
   exists, rebuilt only with --force; a feed with no feed_version is refused, not named.
5. COLUMNS ARE READ BY HEADER NAME, not by position.
"""
import io
import json
import os
import shutil
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import redirect_stderr, redirect_stdout

import _engine

nfb = _engine.load("national_feed_build")


def members(version="20261127_042338", reorder_stops=False):
    stops = ("stop_id,stop_name,stop_lat,stop_lon,stop_code\n" if not reorder_stops else
             "stop_lon,stop_lat,stop_name,stop_id,stop_code\n")
    rows = [("0500A", "Cambridge", "52.2", "0.12"), ("2500B", "Norwich", "52.6", "1.29"),
            ("9100X", "Rail", "52.0", "0.0"), ("9400Y", "Tram", "52.1", "0.1")]
    for sid, name, la, lo in rows:
        stops += (f"{sid},{name},{la},{lo},\n" if not reorder_stops else f"{lo},{la},{name},{sid},\n")
    return {
        "feed_info.txt": f"feed_publisher_name,feed_version\nBODS,{version}\n" if version is not None
        else "feed_publisher_name\nBODS\n",
        "agency.txt": "agency_id,agency_name,agency_noc\nA1,Stagecoach,SCCM\nA2,Rail Co,RAIL\n",
        "routes.txt": "route_id,agency_id,route_short_name,route_long_name,route_type\nR1,A1,X5,,3\nR2,A2,RL,,2\n",
        "trips.txt": "route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n"
                     "R1,S1,T1,Norwich,0,SH1\nR2,S2,T2,Rail,0,SH2\n",
        "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
                          "T1,08:00:00,08:00:00,0500A,1\nT1,09:00:00,09:00:00,2500B,2\nT1,09:30:00,09:30:00,9100X,3\n"
                          "T2,08:00:00,08:00:00,9100X,1\nT2,08:30:00,08:30:00,9400Y,2\n",
        "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                        "S1,1,1,1,1,1,0,0,20261127,20270331\nS2,1,1,1,1,1,1,1,20261127,20270331\n",
        "calendar_dates.txt": "service_id,date,exception_type\nS1,20261225,2\nS2,20261225,2\n",
        "stops.txt": stops,
        "shapes.txt": "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nSH1,52.2,0.12,1\nSH1,52.6,1.29,2\n"
                      "SH2,52.0,0.0,1\n",
    }


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.root = os.path.join(self.dir, "bods")

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def zip_of(self, m=None, name="all_gtfs.zip"):
        path = os.path.join(self.dir, name)
        with zipfile.ZipFile(path, "w") as zf:
            for k, v in (m or members()).items():
                zf.writestr(k, v)
        return path

    def build(self, m=None, force=False):
        return nfb.build(self.zip_of(m), self.root, force=force, log=lambda *_: None)

    def q(self, db, sql):
        con = sqlite3.connect(db)
        try:
            return con.execute(sql).fetchall()
        finally:
            con.close()


class TestWhatIsKept(Base):
    def test_a_trip_keeps_its_full_chain_across_areas(self):
        db = self.build()
        self.assertEqual(self.q(db, "SELECT stop_id FROM stop_times WHERE trip_id='T1' ORDER BY CAST(stop_sequence AS INT)"),
                         [("0500A",), ("2500B",), ("9100X",)])
        self.assertEqual({r[0] for r in self.q(db, "SELECT stop_id FROM stops")}, {"0500A", "2500B", "9100X"})

    def test_a_trip_calling_only_at_national_stops_is_dropped(self):
        db = self.build()
        self.assertEqual(self.q(db, "SELECT trip_id FROM trips"), [("T1",)])
        self.assertEqual(self.q(db, "SELECT route_id FROM routes"), [("R1",)])
        self.assertEqual(self.q(db, "SELECT agency_id FROM agency"), [("A1",)])
        self.assertEqual(self.q(db, "SELECT DISTINCT service_id FROM calendar_dates"), [("S1",)])
        self.assertEqual(self.q(db, "SELECT DISTINCT shape_id FROM shapes"), [("SH1",)])
        with open(os.path.join(self.root, "20261127_042338", "feed_info.json"), encoding="utf-8") as fh:
            info = json.load(fh)
        self.assertEqual(info["dropped_national_only_trips"], 1)
        self.assertEqual(info["counts"]["trips"], 1)
        self.assertEqual(info["feed_info"]["feed_version"], "20261127_042338")

    def test_the_trip_id_index_exists(self):
        db = self.build()
        idx = {r[0] for r in self.q(db, "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='trips'")}
        self.assertIn("ix_trips_id", idx)
        plan = " ".join(str(r) for r in self.q(db, "EXPLAIN QUERY PLAN SELECT * FROM trips WHERE trip_id='T1'"))
        self.assertIn("ix_trips_id", plan)

    def test_columns_are_read_by_header_name(self):
        db = self.build(members(reorder_stops=True))
        self.assertEqual(self.q(db, "SELECT stop_name, stop_lat FROM stops WHERE stop_id='2500B'"), [("Norwich", "52.6")])


class TestOnePerVersion(Base):
    def test_the_database_is_named_by_its_feed_version(self):
        db = self.build()
        self.assertEqual(db, os.path.join(self.root, "20261127_042338", "bus.sqlite"))
        self.assertFalse(os.path.exists(db + ".partial"))

    def test_a_version_already_built_is_refused_and_force_rebuilds(self):
        self.build()
        with self.assertRaises(FileExistsError):
            self.build()
        self.assertTrue(os.path.exists(self.build(force=True)))

    def test_a_second_version_is_a_second_folder(self):
        a = self.build()
        b = self.build(members(version="20261204_041500"))
        self.assertNotEqual(os.path.dirname(a), os.path.dirname(b))

    def test_a_feed_with_no_version_is_refused(self):
        with self.assertRaises(ValueError):
            self.build(members(version=None))

    def test_the_cli_exits_1_on_a_built_version(self):
        z = self.zip_of()
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            self.assertEqual(nfb.main(["--zip", z, "--root", self.root]), 0)
            self.assertEqual(nfb.main(["--zip", z, "--root", self.root]), 1)
        self.assertIn("already built", err.getvalue())


if __name__ == "__main__":
    unittest.main()

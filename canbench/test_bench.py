import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
import bench

def sample(name):
    return json.loads((Path(__file__).parent/"recordings"/(name+".json")).read_text(encoding="utf-8"))

class TestBench(unittest.TestCase):
    def test_wire_structs(self):
        for mode,length in [("Classic",16),("FD",72)]:
            wire=bench.frame(mode,201,7)
            self.assertEqual(len(wire),length)
            self.assertEqual(bench.valid_frame(wire,mode,201),7)
            self.assertIsNone(bench.valid_frame(wire,mode,200))
            self.assertIsNone(bench.valid_frame(wire[:-1],mode,201))
            self.assertIsNone(bench.valid_frame(b"\0"*length,mode,201))
    def test_control_traces(self):
        for name,flags in [("clean",[]),("delay",["latency"]),("loss",["delivery"])]:
            data=bench.validate(sample(name))
            result=bench.compare(data)
            self.assertEqual(result["Classic"]["flags"],[])
            self.assertEqual(result["FD"]["flags"],flags)
            self.assertEqual(result["FD"]["B"]["delivered"],285 if name=="loss" else 300)
    def test_handling_loss_and_lateness(self):
        s=bench.stats([dict(samples=[[0,1],[12,None],[990,10],[992,20]])])
        self.assertEqual([s[k] for k in ["rate","p50","p95","delivery"]],[1,10,20,75])
        self.assertEqual(bench.percentile(range(1,21),.95),19)
        self.assertIsNone(bench.percentile([],.95))
    def test_reject_incomplete_trials(self):
        d=sample("delay")
        d["runs"].pop()
        with self.assertRaises(ValueError):
            bench.validate(d)
    def test_label_and_metadata_checks_with_fixture_only(self):
        d=sample("clean")
        d.update(source="socketcan",scenario="none")
        a=dict(d,runs=[r for r in d["runs"] if r["side"]=="A"])
        b=dict(d,runs=[r for r in d["runs"] if r["side"]=="B"])
        self.assertEqual(len(bench.combine(a,b)["runs"]),12)
        with self.assertRaises(ValueError):
            bench.combine(a,dict(b,rig="wrong bench"))
        with self.assertRaises(ValueError):
            bench.combine(a,dict(b,source="python-loopback"))
    def test_bounds_on_lab_entry(self):
        with patch.object(bench.sys,'argv',['bench.py','capture','--side','A','--tx','can0','--rx','can0','--build','x','--rig','r','--setup','s','--output','x','--isolated-bench']),patch.object(bench.sys,'platform','linux'),patch('sys.stderr'),patch.object(bench,'lab_sockets') as sockets:
            with self.assertRaises(SystemExit):bench.main()
            sockets.assert_not_called()
    def test_save_and_load(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)
            d=sample("delay")
            self.assertTrue(bench.save(d,p))
            self.assertEqual(json.loads((p/"session.json").read_text()),d)
            self.assertEqual(len((p/"frames.csv").read_text().splitlines()),1201)

if __name__=="__main__":
    unittest.main()

"""Local fixtures test the data flow. The suite never opens a CAN device."""
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch
import bench
import pipeline as p

A, B = "v1.4.0", "v1.5.0"


def fixture(side, version, delay=1):
    # Construct only in memory. No hardware records are distributed.
    return dict(schema=bench.SCHEMA, source="socketcan", scenario="none", rate=100,
                created="2026-01-02T03:04:05Z", rig="UNIT TEST ONLY", setup="fixture",
                host="test", limits=bench.DEFAULTS, labels=[version, ""] if side=="A" else ["",version],
                runs=[dict(side=side, mode=m, trial=t, samples=[[i*10,delay if m=="FD" else 1]
                      for i in range(100)]) for m in bench.MODES for t in range(1,4)])


class Integration(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / "test-output"
        self.captures = self.root / "captures"
        self.captures.mkdir()
        env = patch.dict(p.os.environ, {"GITHUB_STEP_SUMMARY": str(self.root / "summary.md")})
        env.start()
        self.addCleanup(env.stop)

    def two(self):
        x, y = fixture("A", A), fixture("B", B, 5)
        for tag, d in ((A, x), (B, y)):
            bench.write_json(self.captures / (tag+".json"), d)
        return x, y

    def report(self, operation, a="", b=""):
        with redirect_stdout(io.StringIO()):
            p.report(operation, a, b, self.out, self.captures)
        html = (self.out / "CANbench.html").read_text("utf-8")
        embedded = re.search(r'<script id="reference" type="application/json">(.*?)</script>',html,re.S)
        self.assertIsNotNone(embedded)
        selected = json.loads(embedded[1])["selected"]
        self.assertEqual(selected,p.read_json(self.out / "session.json"))
        self.assertIn("switchData(recordings.selected,", html)
        self.assertEqual(len((self.out / "frames.csv").read_text().splitlines()),1201)
        return selected

    def test_software_replay(self):
        for op, name in p.DEMOS.items():
            data = self.report(op)
            self.assertEqual(data["scenario"],name)
            self.assertEqual(data["source"],"python-loopback")
        self.assertIn("No firmware", (self.root / "summary.md").read_text("utf-8"))
        with self.assertRaises(ValueError):
            self.report("demo-delay",A,B)

    def test_select_builds(self):
        self.assertEqual(p.selected(A,B,"B"),B)
        for pair in ((A,A),("main",B),("",B),("v0.0.1",B)):
            with self.assertRaises(ValueError):
                p.pair(*pair)

    def test_missing_wrong_or_software(self):
        with self.assertRaisesRegex(ValueError,"Missing"):
            self.report("compare",A,B)
        self.two()
        bench.write_json(self.captures/(B+".json"),fixture("B",A))
        with self.assertRaisesRegex(ValueError,"label"):
            self.report("compare",A,B)
        sample = p.read_json(p.HERE / "recordings/clean.json")
        bench.write_json(self.captures/(B+".json"),sample)
        with self.assertRaisesRegex(ValueError,"SocketCAN"):
            self.report("compare",A,B)
        self.assertFalse(self.out.exists())

    def test_changed_setup(self):
        _,y=self.two()
        for field in ("setup","host","rig"):
            bench.write_json(self.captures/(B+".json"),dict(y, **{field:"other"}))
            with self.assertRaisesRegex(ValueError,"must match"):
                self.report("compare", A, B)

    def test_compare_and_swap(self):
        self.two()
        data=self.report("compare",A,B)
        self.assertEqual(data["labels"],[A,B])
        self.assertEqual(bench.compare(data)["FD"]["flags"],["latency"])
        other=self.report("compare",B,A)
        self.assertEqual(other["labels"],[B,A])
        self.assertEqual(bench.compare(other)["FD"]["A"]["p95"],5)
        self.assertEqual(bench.compare(other)["FD"]["flags"],[])

    def test_package_and_identity(self):
        img=self.root/"build/zephyr"
        img.mkdir(parents=True)
        out=self.root/"firmware"
        out.mkdir()
        (out/"west-frozen.yml").write_text("test fixture")
        for name in (".config","zephyr.bin","zephyr.elf"):
            (img/name).write_bytes(b"unit-test")
        with patch.object(p,"ROOT",self.root), patch.object(p,"git_id",side_effect=[p.RELEASES[A],"a"*40]):
            with redirect_stdout(io.StringIO()):
                p.package(A)
        info=p.read_json(out/"build-info.json")
        self.assertEqual(p.verify_info(info,A)["release"],A)
        self.assertEqual(info["files"]["zephyr.bin"],p.digest(out/"zephyr.bin"))
        with self.assertRaises(ValueError):
            p.verify_info(info,B)
        with self.assertRaises(ValueError):
            p.verify_info(dict(info,commit="a"*40),A)

    def test_manual_and_manifest_capture_mix_rejected(self):
        x,_=self.two()
        x["firmware"]=dict(release=A,board=p.BOARD,commit=p.RELEASES[A],zephyr="a"*40,
             files={f:"1"*64 for f in ("zephyr.elf","zephyr.config","west-frozen.yml")})
        bench.write_json(self.captures/(A+".json"), x)
        with self.assertRaisesRegex(ValueError,"two captures"):
            self.report("compare",A,B)


if __name__ == "__main__":
    unittest.main()

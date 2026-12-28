"""Small GitHub Actions adapter for CANbench. Commands are also usable offline."""
import argparse
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

import bench

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BOARD = "canbardo/same70n20b"
RELEASES = {
    "v1.4.0": "f229e129aa0859b79f2997d1cdc0443e10d97eee",
    "v1.5.0": "fe5e83019ec5b256c9310ff3396b4a6fea1a027a",
}
DEMOS = {"demo-delay": "delay", "demo-loss": "loss", "demo-clean": "clean"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    require(path.is_file(), f"Missing {path.name}. Upload both measurements under captures/ before comparing.")
    require(path.stat().st_size <= 1_500_000, "Unexpectedly large CANbench file.")
    def reject_number(value):
        raise ValueError("Non-finite JSON number.")
    return json.loads(path.read_text(encoding="utf-8"), parse_constant=reject_number)


def git_id(folder):
    rev = subprocess.check_output(["git", "-C", str(folder), "rev-parse", "HEAD"], text=True).strip()
    require(re.fullmatch("[0-9a-f]{40}", rev), "Expected a full Git commit ID.")
    return rev


def pair(a, b):
    require(a in RELEASES and b in RELEASES,
            "Use two supported releases, for example v1.4.0 and v1.5.0. See RELEASES in pipeline.py.")
    require(a != b and RELEASES[a] != RELEASES[b], "Choose two different releases.")
    return a, b


def selected(a, b, side):
    items = pair(a, b)
    require(side in ("A", "B"), "Select A or B.")
    return items[0 if side == "A" else 1]


def emit(text):
    print(text.encode(sys.stdout.encoding or "utf-8", "replace").decode(sys.stdout.encoding or "utf-8"))
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write(text + "\n")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def package(version):
    """Archive a clean Actions build. This step does not install or time the firmware."""
    build, out = ROOT / "build/zephyr", ROOT / "firmware"
    commit = git_id(ROOT / "cannectivity")
    require(commit == RELEASES[version], "CANnectivity checkout differs from selected release.")
    require((out / "west-frozen.yml").stat().st_size > 0, "Missing frozen west manifest.")
    for name in ("zephyr.elf", "zephyr.bin", "zephyr.hex"):
        src = build / name
        if src.is_file():
            shutil.copyfile(src, out / name)
    require((out / "zephyr.elf").is_file(), "Missing application ELF.")
    shutil.copyfile(build / ".config", out / "zephyr.config")
    files = {p.name: digest(p) for p in sorted(out.iterdir()) if p.is_file() and p.name != "build-info.json"}
    info = dict(board=BOARD, release=version, commit=commit, zephyr=git_id(ROOT / "zephyr"),
                run_id=os.getenv("GITHUB_RUN_ID", ""), files=files)
    bench.write_json(out / "build-info.json", info)
    emit(f"## CANbardo application built · {version}\n\n"
         f"CANnectivity `{commit}`  \nZephyr `{info['zephyr']}`  \nBoard `{BOARD}`\n\n"
         "Download this build for the operator. No board has been programmed or measured.")


def verify_info(info, release):
    require(isinstance(info, dict) and release in RELEASES and info.get("release") == release
            and info.get("board") == BOARD and info.get("commit") == RELEASES[release],
            "Release, source commit or board mismatch.")
    require(re.fullmatch("[0-9a-f]{40}", info["zephyr"]), "Missing Zephyr revision.")
    files = info["files"]
    require(set(files) <= {"zephyr.elf", "zephyr.bin", "zephyr.hex", "zephyr.config", "west-frozen.yml"}
            and {"zephyr.elf", "zephyr.config", "west-frozen.yml"} <= set(files)
            and all(re.fullmatch("[0-9a-f]{64}", v) for v in files.values()), "Invalid build inventory.")
    return info


def capture(args):
    """Run only on a dedicated lab computer after the operator has installed the build."""
    require(sys.platform.startswith("linux"), "Physical capture requires Linux SocketCAN.")
    require(args.isolated_bench and args.tx != args.rx and
            all(re.fullmatch(r"can[0-9]{1,3}", n) for n in (args.tx, args.rx)),
            "Use two distinct configured canN channels on an isolated test bench.")
    require(0 < len(args.rig.strip()) <= 80 and 0 < len(args.setup.strip()) <= 240,
            "Describe the rig in 1–80 characters and settings in 1–240 characters.")
    release = args.installed
    info = verify_info(read_json(args.image / "build-info.json"), release)
    for name, expected in info["files"].items():
        require(digest(args.image / name) == expected, f"File mismatch in the extracted build for {name}.")
    destination = ROOT / "captures" / (release + ".json")
    destination.parent.mkdir(exist_ok=True)
    require(not destination.exists(), "Capture already exists. Preserve it elsewhere before a deliberate rerun.")
    labels = [release, ""] if args.side == "A" else ["", release]
    data = bench.campaign("none", (args.tx, args.rx), args.side, labels, args.rig,
                          f"{args.tx} to {args.rx} / {args.setup}")
    data["firmware"] = info
    validate_capture(data, release)
    with destination.open("x", encoding="utf-8") as f:
        json.dump(data, f, indent=1, allow_nan=False)
    print("Saved", destination)


def validate_capture(data, release):
    require(data["source"] == "socketcan" and data["scenario"] == "none",
            "A release comparison requires real SocketCAN captures. Recordings are for demo mode.")
    require(data["limits"] == bench.DEFAULTS, "Expected the agreed default capture limits.")
    require(isinstance(data["labels"], list) and len(data["labels"]) == 2, "Invalid capture labels.")
    side = data["runs"][0]["side"]
    require(side in ("A", "B"), "Unknown captured side.")
    expected = [release, ""] if side == "A" else ["", release]
    require(data["labels"] == expected, "The requested version must match the capture's build label.")
    for field, limit in (("rig",80), ("setup",300), ("host",150), ("created",50)):
        value = data[field]
        require(isinstance(value, str) and value.strip() and len(value) <= limit and
                not re.search(r"[\x00-\x1f\x7f]", value), f"Invalid {field}.")
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", data["created"]), "Invalid capture time.")
    datetime.strptime(data["created"], "%Y-%m-%dT%H:%M:%SZ")
    if "firmware" in data:
        verify_info(data["firmware"], release)
    for r in data["runs"]:
        require(type(r["trial"]) is int and all(type(t) in (int, float)
                and (l is None or type(l) in (int, float)) for t,l in r["samples"]),
                "Invalid trial records.")
    bench.validate(data, side)
    return side


def measured_pair(folder, a, b):
    """Assign comparison roles at query time. A prior candidate can become a future baseline."""
    captures, builds = [], []
    for role, release in zip(("A", "B"), pair(a, b)):
        data = read_json(folder / (release + ".json"))
        validate_capture(data, release)
        builds.append(data.pop("firmware", None))
        data["labels"] = [release, ""] if role == "A" else ["", release]
        for row in data["runs"]:
            row["side"] = role
        captures.append(data)
    require(bool(builds[0]) == bool(builds[1]), "Use two captures with build manifests or two manually labeled captures.")
    combined = bench.combine(*captures)
    if builds[0]:
        combined["builds"] = builds
    return combined


def dashboard(session, dest):
    """Bundle the selected result into CANbench so it opens without an import step."""
    def read(name):
        return (HERE / name).read_text(encoding="utf-8")
    html = read("app.html")
    for marker, names in (("/*CSS*/", ["style.css"]), ("/*METRICS*/", ["metrics.js"]),
                          ("/*UI*/", ["ui.js", "chart.js", "run.js"])):
        require(html.count(marker) == 1, "Missing dashboard template marker.")
        html = html.replace(marker, "\n".join(read(name) for name in names))
    recordings = {key: read_json(HERE / "recordings" / (key + ".json")) for key in DEMOS.values()}
    recordings["selected"] = session
    embedded = json.dumps(recordings, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    html = html.replace("__TRACE__", embedded.replace("<", "\\u003c"))
    dest.write_text(html, encoding="utf-8")


def summary(data):
    res = bench.compare(data)
    real = data["source"] == "socketcan"
    a, b = data["labels"]
    flagged = sum(len(r["flags"]) for r in res.values())
    title = "Review" if flagged else "Pass"
    if real:
        lines = [f"# {title} · {a} vs {b}", "", "SocketCAN measurements supplied by the lab operator.",
                 "", f"Capture A · {data['captured'][0]} &nbsp; / &nbsp; Capture B · {data['captured'][1]}"]
        if "builds" in data:
            for info in data["builds"]:
                lines.append(f"\n- {info['release']} · CANnectivity `{info['commit']}` · Zephyr `{info['zephyr']}`")
            lines.append("\nBuild files checked. The operator confirmed what ran on the board.")
        else:
            lines.append("\nBuild labels supplied by the operator. No image manifests attached.")
    else:
        note = {"delay":"Extra delay on one in five B FD replies.",
                "loss":"15 of 300 B FD replies were withheld.", "clean":"Both profiles received the same treatment."}
        lines = [f"# Software demo · {title}", "", "Recorded Python loopback. No firmware or board was tested.",
                 "", note[data["scenario"]], "", "The workflow succeeds when the expected demonstration is reproduced."]
    lines += ["", f"**{flagged} of 6 checks flagged.** 12 trials, 1,200 scheduled messages.",
              "", "| Mode | Profile | Matched | Frames/s | Median (ms) | P95 (ms) |",
              "|---|---|---:|---:|---:|---:|"]
    fmt = lambda n: "–" if n is None else f"{n:.2f}"
    for m, name in (("Classic", "Classic CAN"), ("FD", "CAN FD")):
        for side, label in zip("AB", (a, b)):
            x = res[m][side]
            lines.append(f"| {name} | {side} · {label} | {x['delivered']}/{x['sent']} | "
                         f"{x['rate']:.1f} | {fmt(x['p50'])} | {fmt(x['p95'])} |")
    lines += ["", "| Mode | P95 limit (ms) | Flagged checks |", "|---|---:|---|"]
    for m, r in res.items():
        lines.append(f"| {m} | {fmt(r['p95_limit_ms'])} | {', '.join(r['flags']) or 'None'} |")
    lines += ["", "Download the **CANbench-report** artifact, extract it and open **CANbench.html**.",
              "", "Each mode uses three trials per profile at 100 messages/s. Delivery includes a 100 ms grace period. "
              "The p95 allowance is the larger of 1 ms or 20%. Minimum delivery is 99%. Allowed rate drop is 5%."]
    return "\n".join(lines) + "\n"


def report(operation, a, b, out, folder):
    if operation in DEMOS:
        require(not a and not b, "Clear both version fields for a software demo.")
        key = DEMOS[operation]
        data = bench.validate(read_json(HERE / "recordings" / (key + ".json")))
        require(data["source"] == "python-loopback" and data["scenario"] == key, "Recording mismatch.")
        r = bench.compare(data)
        require(not r["Classic"]["flags"] and r["FD"]["flags"] ==
                {"clean": [], "loss": ["delivery"], "delay": ["latency"]}[key], "Unexpected demo result.")
    else:
        require(operation == "compare", "Choose a listed operation.")
        data = measured_pair(folder, a, b)
    bench.save(data, out)
    dashboard(data, out / "CANbench.html")
    md = summary(data)
    (out / "report.md").write_text(md, encoding="utf-8")
    emit(md)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cmd = cli.add_subparsers(dest="cmd", required=True)
    cmd.add_parser("select")
    cmd.add_parser("package")
    cmd.add_parser("check")
    r = cmd.add_parser("report")
    r.add_argument("--operation", default=os.getenv("OPERATION", "demo-delay"))
    r.add_argument("--baseline", default=os.getenv("BASELINE", ""))
    r.add_argument("--candidate", default=os.getenv("CANDIDATE", ""))
    c = cmd.add_parser("capture")
    c.add_argument("--isolated-bench", action="store_true", required=True)
    c.add_argument("--image", type=Path, required=True, help="Folder containing build-info.json and the images")
    c.add_argument("--installed", choices=sorted(RELEASES), required=True)
    c.add_argument("--side", choices=("A","B"), required=True)
    for i in ("tx", "rx", "rig", "setup"):
        c.add_argument("--"+i, required=True)
    args = cli.parse_args()
    if args.cmd == "capture":
        capture(args)
    elif args.cmd == "report":
        report(args.operation, args.baseline, args.candidate, ROOT / "results", ROOT / "captures")
    elif args.cmd == "check":
        data = bench.validate(read_json(ROOT / "results/session.json"))
        require(data["source"] == "socketcan" and data["scenario"] == "none", "Expected a bench result.")
        if any(r["flags"] for r in bench.compare(data).values()):
            print("One or more limits were exceeded. See the saved report.", file=sys.stderr)
            return 2
    else:
        v = selected(os.environ["BASELINE"], os.environ["CANDIDATE"], os.environ["SIDE"])
        if args.cmd == "select":
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as dst:
                dst.write(f"version={v}\ncommit={RELEASES[v]}\n")
        else:
            package(v)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyError, IndexError, TypeError, ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as err:
        sys.exit(f"CANbench stopped. {err}")

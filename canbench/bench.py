#!/usr/bin/env python3
"""CANbench. Portable measured loopback or a pair of dedicated Linux lab interfaces."""
import argparse
import csv
import json
import math
import os
import platform
import re
import select
import socket
import struct
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = "canbench/1"
MODES = ("Classic", "FD")
N, HZ, REPEATS = 100, 100, 3
ID = 0x321
DEFAULTS = {"latencyPct": 20, "floorMs": 1, "deliveryPct": 99, "ratePct": 5}
clock = time.perf_counter_ns

def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")

def frame(mode, run, seq):
    n = 64 if mode == "FD" else 8
    # Standard ID, length, flags and padding. No bitrate switching requested.
    data = struct.pack(">4sHH", b"CB01", run, seq) + bytes(range(n-8))
    return struct.pack("=IBBBB", ID,n,0,0,0) + data

def valid_frame(buf, mode, run):
    length = 64 if mode == "FD" else 8
    if len(buf)!=8+length or struct.unpack_from("=I",buf)[0]!=ID or buf[4]!=length:
        return None
    seq = int.from_bytes(buf[14:16],"big")
    if seq >= N or buf[8:] != frame(mode,run,seq)[8:]:
        return None
    return seq

def echo_loop(peer, mode, side, scenario):
    # This is a controlled software fixture, not a firmware emulator.
    size = 72 if mode=="FD" else 16
    with peer:
        while True:
            buf=b""
            while len(buf)<size:
                chunk=peer.recv(size-len(buf))
                if not chunk:
                    return
                buf+=chunk
            seq=int.from_bytes(buf[14:16],"big")
            inject = side=="B" and mode=="FD"
            if inject and scenario=="loss" and seq%20==19:
                continue
            delay=1.0
            if inject and scenario=="delay" and seq%5==2:
                delay+=3+2*math.sin(math.pi*seq/50)**2
            time.sleep(delay/1000)
            try:
                peer.sendall(buf)
            except OSError:
                return

def lab_sockets(tx,rx):
    # No link configuration, discovery, flashing or remote connection.
    listeners=[]
    try:
        for name in (tx,rx):
            s=socket.socket(socket.AF_CAN, socket.SOCK_RAW, socket.CAN_RAW)
            listeners.append(s)
            s.setsockopt(socket.SOL_CAN_RAW,socket.CAN_RAW_FD_FRAMES,1)
            s.bind((name,))
            s.setblocking(False)
        return listeners
    except BaseException:
        for s in listeners:
            s.close()
        raise

def trial(side,mode,rep,scenario,ports=None):
    run = (1 if side=="A" else 2)*100+MODES.index(mode)*10+rep
    worker=None
    if ports:
        tx,rx=lab_sockets(*ports)
    else:
        tx,peer=socket.socketpair()
        rx=tx
        worker=threading.Thread(target=echo_loop,args=(peer,mode,side,scenario),daemon=True)
        worker.start()
    size=72 if mode=="FD" else 16
    packet=[frame(mode,run,i) for i in range(N)]
    sent=[]
    elapsed=[None]*N
    stream=b""
    start=clock()
    step=10**9//HZ
    end=start+step*N
    deadline=end+100_000_000
    got=0
    try:
        while clock()<deadline:
            now=clock()
            if len(sent)<N:
                due=start+len(sent)*step
                if now>=due:
                    if now-due>100_000_000:
                        raise RuntimeError("Host scheduling delay exceeded 100 ms. Repeat the trial.")
                    item=packet[len(sent)]
                    sent.append(clock())
                    if ports:
                        if tx.send(item)!=size:
                            raise RuntimeError("Incomplete frame write")
                    else:
                        tx.sendall(item)
                    continue
            else:
                due=deadline if got<N else end
                if got==N and now>=end:
                    break
            if not select.select([rx],[],[],max(0,(due-clock())/1e9))[0]:
                continue
            if ports:
                buf=rx.recv(72)
            else:
                part=rx.recv(size-len(stream))
                if not part:
                    raise RuntimeError("Software fixture closed unexpectedly")
                stream+=part
                if len(stream)!=size:
                    continue
                buf,stream=stream,b""
            seen=clock()
            if seen>deadline:
                break
            seq=valid_frame(buf,mode,run)
            if seq is not None and seq<len(sent) and elapsed[seq] is None:
                elapsed[seq]=round((seen-sent[seq])/1e6,5)
                got+=1
    finally:
        tx.close()
        if rx is not tx:
            rx.close()
        if worker:
            worker.join(.5)
    if len(sent)!=N:
        raise RuntimeError("Incomplete scheduled send window")
    rows=[[round((v-start)/1e6,5),elapsed[i]] for i,v in enumerate(sent)]
    # Common 1 s observation window. Drain for 100 ms so late data can be distinguished.
    return dict(side=side,mode=mode,trial=rep,samples=rows)

def campaign(scenario, ports=None, only=None, labels=None, rig="Software socket pair", setup=""):
    runs=[]
    for mode in MODES:
        for rep in range(1, REPEATS+1):
            for side in ((only,) if only else ("A","B")):
                r=trial(side,mode,rep,scenario,ports)
                runs.append(r)
                print(f"{len(runs):2d}  {side} {mode:7s} {rep}/3   {stats([r])['delivered']}/100 received",flush=True)
    return dict(schema=SCHEMA,source="socketcan" if ports else "python-loopback",
                scenario=scenario,created=stamp(),rig=rig,labels=labels or ["Profile A","Profile B"],
                host=f"{platform.system()} {platform.release()} / Python {platform.python_version()}",
                setup=setup or "Socket pair / echo thread / 1 ms requested service delay",
                rate=HZ,limits=dict(DEFAULTS),runs=runs)

def percentile(xs,p):
    return sorted(xs)[math.ceil(p*len(xs))-1] if xs else None

def stats(runs):
    rows=[x for run in runs for x in run["samples"]]
    xs=[lat for _,lat in rows if lat is not None]
    timely=sum(1 for t,l in rows if l is not None and t+l<1000)
    return dict(sent=len(rows),delivered=len(xs),rate=timely/len(runs),
                delivery=100*len(xs)/len(rows),p50=percentile(xs,.50),p95=percentile(xs,.95))

def compare(data):
    results={}
    l=data["limits"]
    for mode in MODES:
        a,b=[stats([r for r in data["runs"] if r["side"]==s and r["mode"]==mode]) for s in "AB"]
        limit=None if a["p95"] is None else a["p95"]+max(l["floorMs"],a["p95"]*l["latencyPct"]/100)
        flags=[]
        if a["p95"] is None or b["p95"] is None or b["p95"]>limit:
            flags.append("latency")
        if a["rate"]<=0 or b["rate"]<a["rate"]*(1-l["ratePct"]/100)-1e-9:
            flags.append("rate")
        if b["delivery"]<l["deliveryPct"] or a["delivery"]<l["deliveryPct"]:
            flags.append("delivery")
        results[mode]=dict(A=a,B=b,p95_limit_ms=limit,flags=flags)
    return results

def validate(data,sides="AB"):
    if data["schema"]!=SCHEMA or data["rate"]!=HZ:
        raise ValueError("Wrong schema or offered rate")
    required={(s,m,t) for s in sides for m in MODES for t in range(1,4)}
    for r in data["runs"]:
        key=(r["side"],r["mode"],r["trial"])
        if key not in required or len(r["samples"])!=N:
            raise ValueError("Unexpected or duplicate trial")
        required.remove(key)
        prev=-1
        for t,l in r["samples"]:
            if not (0<=t<=1100 and t>=prev and (l is None or 0<=l<=1100-t+.001)):
                raise ValueError("Invalid frame timestamp")
            prev=t
    if required:
        raise ValueError("Missing trials")
    return data

def combine(x,y):
    validate(x,"A")
    validate(y,"B")
    if x["source"]!="socketcan" or y["source"]!="socketcan" or x["scenario"]!="none" or y["scenario"]!="none":
        raise ValueError("Use two SocketCAN captures only")
    if any(x[k]!=y[k] for k in ["rig","setup","host","limits","rate"]):
        raise ValueError("Rig, settings, host and limits must match")
    if x["labels"][0]==y["labels"][1]:
        raise ValueError("Use distinct firmware build labels")
    return validate(dict(x,created=stamp(),runs=x["runs"]+y["runs"],labels=[x["labels"][0],y["labels"][1]],
                         captured=[x["created"],y["created"]]))

def write_json(path,data):
    path.write_text(json.dumps(data,indent=1,allow_nan=False)+"\n",encoding="utf-8")

def save(data,out):
    validate(data)
    out.mkdir(parents=True,exist_ok=True)
    report=compare(data)
    write_json(out/"session.json",data)
    write_json(out/"summary.json",report)
    with (out/"frames.csv").open("w",encoding="utf-8",newline="") as file:
        wr=csv.writer(file)
        wr.writerow(["side","mode","trial","sequence","sent_ms","latency_ms","in_window"])
        for row in data["runs"]:
            for seq,(t,l) in enumerate(row["samples"]):
                wr.writerow([row["side"],row["mode"],row["trial"],seq,t,l,int(l is not None and t+l<1000)])
    for mode,r in report.items():
        print(mode,":","REVIEW "+",".join(r["flags"]) if r["flags"] else "PASS")
    print("Import",out/"session.json","in CANbench.")
    return any(r["flags"] for r in report.values())

def main():
    p=argparse.ArgumentParser(description=__doc__)
    cmds=p.add_subparsers(dest="command",required=True)
    demo=cmds.add_parser("demo",help="Local software timing, no CAN hardware")
    demo.add_argument("--scenario",choices=["delay","clean","loss"],default="delay")
    cap=cmds.add_parser("capture",help="Six bounded trials on a dedicated Linux lab bench")
    cap.add_argument("--isolated-bench",action="store_true",required=True,help="Confirm disconnected two-channel test hardware")
    for arg in ("tx","rx","build","rig","setup","output"):
        cap.add_argument("--"+arg,required=True)
    cap.add_argument("--side",choices=["A","B"],required=True)
    pair=cmds.add_parser("compare",help="Compare two labeled lab captures")
    pair.add_argument("a",type=Path)
    pair.add_argument("b",type=Path)
    for q in [demo,pair]:
        q.add_argument("--out",type=Path,default=Path("results"))
        q.add_argument("--fail-on-regression",action="store_true")
    args=p.parse_args()
    if args.command=="demo":
        data=campaign(args.scenario)
    elif args.command=="capture":
        if not sys.platform.startswith("linux"):
            p.error("Hardware capture needs Linux SocketCAN. Use demo on other platforms.")
        if args.tx==args.rx or any(not re.fullmatch(r"can[0-9]{1,3}",v) for v in (args.tx,args.rx)):
            p.error("Select two distinct dedicated canN lab channels.")
        if not (1<=len(args.build.strip())<=45 and 1<=len(args.rig.strip())<=80 and 1<=len(args.setup.strip())<=240):
            p.error("Supply short, nonempty build, rig and setup descriptions.")
        if Path(args.output).exists():
            p.error("Choose a new capture path.")
        pair=(args.tx,args.rx)
        labels=[args.build,""] if args.side=="A" else ["",args.build]
        data=campaign("none",pair,args.side,labels,args.rig,f"{args.tx} to {args.rx} / {args.setup}")
        write_json(Path(args.output),validate(data,args.side))
        return 0
    else:
        data=combine(*(json.loads(i.read_text(encoding="utf-8")) for i in (args.a,args.b)))
    failed=save(data,args.out)
    return 2 if args.fail_on_regression and failed else 0

if __name__=="__main__":
    try:
        sys.exit(main())
    except (ValueError,TypeError,KeyError,IndexError,RuntimeError,OSError) as exc:
        sys.exit(f"CANbench stopped: {exc}")


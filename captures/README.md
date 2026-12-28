# How a maintainer compares two releases

For the first demo, skip all hardware steps. Run **demo-delay** with both release fields empty. This folder ships without physical measurements. The **compare** job stops if a required capture is missing.

## 1. Build both releases on GitHub

Open **Actions → CANbench → Run workflow** on the default branch. Select **build**. Set A to **v1.4.0** and B to **v1.5.0**. Download both CANbardo artifacts from the completed run. This produces applications for the same board target. No program on GitHub can infer physical performance from their file contents.

| Role | Source release | CANnectivity commit | Zephyr branch in the release manifest |
|---|---|---|---|
| A | [v1.4.0](https://github.com/CANnectivity/cannectivity/releases/tag/v1.4.0) | [f229e129](https://github.com/CANnectivity/cannectivity/commit/f229e129aa0859b79f2997d1cdc0443e10d97eee) | [v4.4-branch](https://github.com/CANnectivity/cannectivity/blob/v1.4.0/west.yml) |
| B | [v1.5.0](https://github.com/CANnectivity/cannectivity/releases/tag/v1.5.0) | [fe5e8301](https://github.com/CANnectivity/cannectivity/commit/fe5e83019ec5b256c9310ff3396b4a6fea1a027a) | [v4.5-branch](https://github.com/CANnectivity/cannectivity/blob/v1.5.0/west.yml) |

Each release uses its own Zephyr workspace. The branches can move. Save both extracted folders, including build-info.json, the frozen dependency manifest, the build configuration and image files. Timing differences are attributable to the tested systems as a whole. They cannot identify a single responsible source change.

## 2. Collect measurements locally on the lab computer

**Physical hardware required.** This path has not been verified on a real CANbardo. Use a dedicated Linux host with Python 3.10 or newer, two configured SocketCAN channels on the same correctly terminated isolated test bus, and the operator's established board programming procedure. Keep both channels disconnected from vehicles, machinery and operational networks. The workflow assumes a CANbardo with two FD-capable channels. If both channels are on that adapter, both run the installed build. Timing includes the host, USB, both channels and the bus.

Extract the project on that host. Run commands from the **project** folder. Place the two complete downloaded build folders in **images/A** and **images/B** so each contains its own build-info.json. Keep the downloaded files out of the Git repository. Record the actual rig and settings instead of the examples below. Keep them identical for both captures.

1. Install A using the lab's approved method for this board and bootloader. Confirm the installed build independently.
2. Verify the correct channel mapping, FD support, nominal and data bit rates, termination and USB connection. Disable unrelated traffic. The capture script does not configure or discover devices.
3. Run the A command. It checks the files against their build manifest. The operator confirms that the matching firmware is installed.

~~~sh
python3 canbench/pipeline.py capture --isolated-bench --image images/A --installed v1.4.0 --side A --tx can0 --rx can1 --rig "CANbardo bench 01 rev A" --setup "500 kbit/s nominal, 2 Mbit/s data, FD on, BRS off, USB port 1"
~~~

4. Install B on the same board. Recheck the build, channel mapping and identical settings. Run the B command.

~~~sh
python3 canbench/pipeline.py capture --isolated-bench --image images/B --installed v1.5.0 --side B --tx can0 --rx can1 --rig "CANbardo bench 01 rev A" --setup "500 kbit/s nominal, 2 Mbit/s data, FD on, BRS off, USB port 1"
~~~

The commands create **v1.4.0.json** and **v1.5.0.json** under **captures/**. The measurements include host, rig, settings and build details. Review before sharing. The tool refuses to replace an existing capture. For a deliberate retest, preserve the previous file elsewhere first.

Each capture sends standard ID 0x321 from the specified transmitter to the second channel, 100 frames per second nominally, three one-second trials with 8 bytes and three with 64 bytes. It checks the sequence and payload, then records the time from application send to receipt. Bit rate switching is off. Treat this as a fixed-load benchmark. It does not measure maximum bus capacity.

## 3. Compare the two JSON files

Open the **captures** folder of the private GitHub repository. Choose **Add file → Upload files**. Upload just those two JSON files and commit them to the default branch. Return to **Actions → CANbench → Run workflow**. Choose **compare** and enter the same A and B versions. Open the run summary, then download the report artifact for the dashboard and raw details.

You may instead compare locally from the project folder. The second command returns status 2 on a flagged comparison.

~~~sh
python3 canbench/pipeline.py report --operation compare --baseline v1.4.0 --candidate v1.5.0
python3 canbench/pipeline.py check
~~~

## What is accepted

Both files must be from SocketCAN, each with exactly six trials and 600 scheduled frames. Host description, rig, channel setup, limits and offered rate must match. Release labels must match file names. A capture may serve as the baseline in a later comparison. The original samples are unchanged.

If you used the original CANbench kit, two original **bench.py capture** files with exact version labels are supported too. Name them as above. Both must use that format. The report discloses manual identification. Mixing a manifest-backed capture with a manual one is rejected. Neither source labels nor file hashes prove which firmware was on the physical device.

## How to read the result

The workflow checks p95 latency, in-window rate and delivery for each payload type. P95 is the nearest-rank 95th percentile of the matched replies pooled over three trials. A missing p95, a zero baseline rate or a candidate p95 increase beyond the greater of 20% or 1 ms calls for review. Both must deliver at least 99% including the 100 ms grace interval. B must retain 95% of A's in-window rate.

These are example thresholds. Confirm them and establish run-to-run variability on the actual rig before using this to block a production release. Review the per-trial spread in the printable report.

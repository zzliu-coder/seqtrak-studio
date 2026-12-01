#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["UnityPy==1.25.4"]
# ///
"""Prepare local WAV previews from an installed SEQTRAK App."""

import argparse
from collections import Counter
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

import UnityPy


def read_directory(content_info):
    entries = {}
    families = {"0": "Drum", "1": "Synth", "2": "DX", "3": "Sampler"}
    for path in sorted(content_info.glob("[0-3]-*.bin")):
        family = families[path.name[0]]
        kind = "sample" if family == "Sampler" else "sound"
        record_size = 230 if kind == "sample" else 228
        # A Yamaha MIDI packet can end in the middle of a record. Join its
        # directory bytes before taking the number and the packed 16-byte UUID.
        data = path.read_bytes()
        if not data.endswith(b"\xf7"):
            raise ValueError(f"Incomplete Yamaha directory packet: {path.name}")
        records = b"".join(frame[15:-1] for frame in data[:-1].split(b"\xf7"))
        if not records or len(records) % record_size:
            raise ValueError(f"Unsupported Yamaha directory format: {path.name}")
        for start in range(0, len(records), record_size):
            number = records[start] * 128 + records[start + 1]
            packed = records[start + 2 : start + 21]
            raw_uuid = bytes(
                packed[offset + byte] | ((packed[offset] << byte) & 128)
                for offset in range(0, len(packed), 8)
                for byte in range(1, min(8, len(packed) - offset))
            )
            entries[str(UUID(bytes=raw_uuid))] = (kind, number, family)
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=Path("/Applications/SEQTRAK.app"))
    parser.add_argument(
        "--output", type=Path,
        default=Path.home() / "Library/Caches/SEQTRAK Studio/factory-previews",
    )
    args = parser.parse_args()
    assets = args.app / "Contents/Resources/Data/StreamingAssets"
    bundles = list((assets / "aa/StandaloneOSX").glob("sounds_assets_all_*.bundle"))
    if len(bundles) != 1:
        parser.error("Install the Yamaha SEQTRAK App for Mac or specify its path with --app.")
    entries = read_directory(assets / "ContentInfo")
    env = UnityPy.load(str(bundles[0]))
    clips = {}
    for obj in env.objects:
        if obj.type.name == "AudioClip":
            clip = obj.read()
            clips[clip.m_Name] = clip
    if not entries or clips.keys() != entries.keys():
        parser.error("The Yamaha sound directory and preview bundle do not match.")

    counts = Counter()
    keys = []
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="seqtrak-preview-", dir=args.output.parent) as temporary:
        staging = Path(temporary)
        for kind in ("sound", "sample"):
            (staging / kind).mkdir()
        for clip_id, (kind, number, family) in sorted(entries.items(), key=lambda item: item[1]):
            wav, = clips[clip_id].samples.values()
            if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE" or len(wav) <= 44:
                raise ValueError(f"Unable to decode preview {kind}:{number}")
            (staging / kind / f"{number}.wav").write_bytes(wav)
            keys.append(f"{kind}:{number}")
            counts[family] += 1
        if len(set(keys)) != len(keys):
            raise ValueError("Duplicate Yamaha preview numbers")

        index = staging / "index.json"
        index.write_text(json.dumps({"entries": keys}, separators=(",", ":")) + "\n")
        for kind in ("sound", "sample"):
            destination = args.output / kind
            destination.mkdir(parents=True, exist_ok=True)
            for file in (staging / kind).iterdir():
                file.replace(destination / file.name)
        index.replace(args.output / index.name)

    print(json.dumps({"entries": len(keys), "families": counts}))


if __name__ == "__main__":
    main()

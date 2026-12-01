"""Rebuild the factory audition index from Studio's local WAV cache. Requires NumPy."""
import argparse
import json
import wave
from pathlib import Path

import numpy as np


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    entries = json.loads((args.cache / "index.json").read_text())["entries"]
    profiles = {}
    size = 2048
    window = np.hanning(size)
    for key in entries:
        kind, number = key.split(":")
        with wave.open(str(args.cache / kind / (number + ".wav")), "rb") as audio:
            if audio.getsampwidth() != 2:
                raise ValueError(f"{key}: expected a 16-bit PCM preview")
            rate = audio.getframerate()
            raw = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2")
            samples = raw.reshape(-1, audio.getnchannels()).astype(float)
        if len(samples) < size:
            samples = np.pad(samples, ((0, size - len(samples)), (0, 0)))
        frames = np.lib.stride_tricks.sliding_window_view(samples, size, axis=0)[::size // 2]
        power = np.sum(abs(np.fft.rfft(frames * window, axis=-1)) ** 2, axis=(0, 1))
        freq = np.fft.rfftfreq(size, 1 / rate)
        total = power[(freq >= 30) & (freq < 16000)].sum()
        if total:
            percentages = [round(float(100 * power[(freq >= lo) & (freq < hi)].sum() / total), 2)
                           for lo, hi in [(40, 150), (2000, 16000)]]
            energy = np.cumsum(np.sum(samples * samples, axis=1))
            left, right = np.searchsorted(energy, energy[-1] * np.array([0.1, 0.9]))
            profiles[key] = [*percentages, round(1000 * (right - left) / rate)]
    args.output.write_text(json.dumps(profiles, separators=(",", ":")) + "\n")
    print(f"{len(profiles)} measured previews / {len(entries)} catalog entries")


if __name__ == "__main__":
    main()

"""Fuse monophonic, polyphonic and harmonic evidence inside detected guitar solos.

All times here are clip-relative seconds. The full mix supplies time only. A weak
beat, short clip or missing solo region keeps the original transcription.
"""

from collections import Counter
import numpy as np


def pulse(y, sr, bpm):
    """Estimate local eighth-note period and phase from whitened spectral flux."""
    hop = max(1, round(0.005 * sr))
    frames = np.lib.stride_tricks.sliding_window_view(y, hop * 8)[::hop]
    flux = []
    for i in range(0, len(frames), 512):
        z = np.abs(np.fft.rfft(frames[max(0, i - 1) : i + 512] * np.hanning(hop * 8)))
        flux.extend(np.maximum(np.diff(np.log1p(z[:, :300]), axis=0), 0).mean(axis=1))
    t = (np.arange(len(flux)) + 4.5) * hop / sr
    w = np.maximum(0, np.array(flux) - np.median(flux))
    rates = np.linspace(0.87, 1.13, 139) * bpm / 30
    freqs = np.exp(2j * np.pi * (t[:, None] * rates)).T @ w
    j = np.argmax(abs(freqs))
    return (
        1 / rates[j],
        np.angle(freqs[j]) / (2 * np.pi * rates[j]),
        abs(freqs[j]) / max(w.sum(), 0.0001),
    )


PITCHES = np.arange(40, 89)
PARTIALS = np.arange(1, 19)
BANK = 440 * 2 ** ((PITCHES[:, None, None] + np.arange(-0.4, 0.45, 0.1)[None, :, None] - 69) / 12) * PARTIALS


def harmonic_scores(x, sr):
    """Allow detuning, compress loud partials and penalize missing low harmonics."""
    n = 16384
    y = abs(np.fft.rfft(x[:n] * np.hanning(min(n, len(x))), n))
    v = np.interp(BANK, np.arange(len(y)) * sr / n, y, right=0)
    v[BANK > 4800] = 0
    v = (v / (0.065 * y.max() + 0.02)) ** 0.64
    scores = (v * PARTIALS**-0.33).sum(axis=2)
    scores *= np.minimum(1, (v[:, :, :5].sum(axis=2) + 0.5) / 4)
    scores *= np.clip(PITCHES / 60, 0.8, 1.15)[:, None]
    return scores.max(axis=1)


def _cells(center, sr, times, step, raw, poly, scale):
    cells = []
    for t in times:
        clip = center[int((t + 0.1 * step) * sr) : int((t + 0.9 * step) * sr)]
        power = float(np.sqrt(np.mean(clip * clip)))
        score = harmonic_scores(clip, sr)
        score /= max(score.max(), 0.01)
        nearby = [
            n for n in raw if 40 <= n["midi"] <= 88 and -0.36 * step <= n["start_sec"] - t < 0.64 * step
        ]
        py = {n["midi"] for n in nearby}
        bp = {n["midi"] for n in poly if -0.25 * step <= n["start_sec"] - t < 0.75 * step}
        # A high pYIN peak may be a partial. Prefer a lower octave only when
        # a nearly equal stack and a second detector agree on the lower pitch.
        rank = score.copy()
        for j, m in enumerate(PITCHES):
            if m in py:
                rank[j] += 0.23
            if m in bp:
                rank[j] += 0.09
            if m % 12 in scale:
                rank[j] += 0.065
            if m in bp and any(m + d in py for d in (12, 24)) and score[j] >= 0.84:
                rank[j] += 0.37
        pitch = int(PITCHES[np.argmax(rank)])
        cells.append((float(t), pitch, power, score, nearby, bp))
    return cells


def _picking(cells):
    # Look for sustained picking, including the first few repeated notes at
    # the front of a run. A lone trill or an octave wobble is insufficient.
    dense = set()
    for i in range(len(cells) - 15):
        group = cells[i : i + 16]
        hits = [c for c in group if any(n["midi"] % 12 == c[1] % 12 for n in c[4])]
        if len(hits) >= 13 and len({c[1] % 12 for c in hits}) >= 4:
            if sum(len(c[4]) == 1 for c in hits) >= 12 and np.median([c[2] for c in hits]) > 0.004:
                dense.update(range(i, i + 16))
    return dense


def following_pitch(cells, i, midi):
    return i + 1 < len(cells) and any(n["midi"] == midi for n in cells[i + 1][4])


def _phrase(cells, step, scale):
    out = []
    dense = _picking(cells)
    for i, (t, pitch, power, scores, near, bp) in enumerate(cells):
        if power < 0.004:
            continue
        py = {n["midi"] for n in near}
        rapid = i in dense
        before = cells[i - 1][2] if i else 0
        after = cells[i + 1][1] if i + 1 < len(cells) else None
        prev = out[-1]["midi"] if out else None
        age = (t - out[-1]["start_sec"]) / step if out else 0
        if rapid:
            votes = Counter(c[1] for c in cells[max(0, i - 8) : i + 9] if c[1] % 12 == pitch % 12)
            common, count = votes.most_common(1)[0]
            if count >= 3 and scores[common - 40] > 0.8:
                pitch = common
            # Missing notes interleaved with a repeated pedal usually stay
            # in the same register as the other moving voices.
            if (
                prev
                and after
                and prev % 12 == after % 12
                and pitch < prev
                and (not py or pitch + 12 in {c[1] for c in cells[max(0, i - 12) : i + 13]})
            ):
                moving = [c[1] for c in cells[max(0, i - 7) : i + 8] if c[1] % 12 != prev % 12 and c[4]]
                if (
                    len(moving) >= 2
                    and np.median(moving) > prev
                    and pitch <= 76
                    and scores[pitch - 28] > 0.48
                ):
                    pitch += 12
        elif prev:
            if py and len(py) == 1:
                detected = next(iter(py))
                if abs(detected - prev) <= 5 and scores[detected - 40] >= 0.73 and detected % 12 in scale:
                    pitch = detected
            octaves = [int(j) for j in PITCHES if j % 12 == pitch % 12 and scores[j - 40] >= 0.78]
            if octaves and pitch >= prev + 8 and pitch < 85:
                pitch = min(octaves, key=lambda k: abs(k - prev))
            if (
                pitch >= 85
                and scores[pitch - 52] > 0.7
                and (pitch not in bp or pitch - 12 in bp or (after and after == pitch - 12))
            ):
                pitch -= 12
            if prev >= 72 and pitch <= min(76, prev - 10) and scores[pitch - 28] > 0.73:
                pitch += 12
            if len(py) == 1 and following_pitch(cells, i, near[0]["midi"]):
                target = near[0]["midi"]
                if (
                    target >= 52
                    and abs(target - 12 - prev) <= 2
                    and scores[target - 40] > 0.7
                    and target % 12 in scale
                ):
                    pitch = target - 12
            if abs(pitch - prev) == 1 and pitch % 12 not in scale and scores[prev - 40] > 0.5:
                pitch = prev
        supported = any(m % 12 == pitch % 12 for m in py)
        low = pitch < 48 and scores[pitch - 40] > 0.94 and pitch % 12 in scale
        energy = power > before * 1.5
        following = cells[i + 1 : i + 4]
        approach = (
            len(following) == 3
            and all(c[4] for c in following)
            and len({c[1] % 12 for c in following}) >= 2
            and all(abs(c[1] - pitch) <= 5 for c in following[:2])
        )
        recent = [c[1] for c in cells[max(0, i - 3) : i]]
        landing = len(out) >= 3 and all(
            0.5 < (t - n["start_sec"]) / step - j < 1.5 for j, n in enumerate(reversed(out[-3:]))
        )
        if (
            landing
            and not rapid
            and pitch >= 52
            and pitch > prev + 7
            and abs(pitch - 12 - prev) <= 3
            and pitch - 12 in bp
            and scores[pitch - 52] > 0.6
        ):
            pitch -= 12
        if landing and not rapid and not py:
            # Use continuity across a briefly masked landing pitch.
            if after and after % 12 == pitch % 12 and recent and prev > pitch:
                candidates = [
                    k
                    for k in range(max(40, prev - 3), min(89, prev + 4))
                    if k in recent
                    and k % 12 in scale
                    and any(scores[m - 40] > 0.82 for m in (k, k + 12) if m <= 88)
                ]
                if candidates:
                    pitch = candidates[-1]
        emerging = pitch in bp and all(pitch not in c[5] for c in cells[max(0, i - 3) : i])
        attack = (
            rapid
            or low
            or supported
            or (landing and all(c[4] for c in cells[i - 2 : i]))
            or (approach and pitch in bp)
            or (
                pitch in bp
                and pitch in recent
                and not any(c[4] for c in cells[max(0, i - 3) : i + 1])
                and all(c[1] == pitch and pitch not in c[5] for c in cells[i - 2 : i])
                and i >= 2
            )
            or (py and prev and after is not None and after % 12 == pitch % 12 and abs(pitch - prev) <= 3)
            or (emerging and scores[pitch - 40] >= 0.9 and (energy or pitch in recent and not py))
        )
        if pitch == prev:
            attack = (
                rapid
                or age > 2
                and (
                    energy
                    and supported
                    or (approach or supported and after != pitch)
                    and pitch in bp
                    and after is not None
                    and after != pitch
                    and abs(pitch - after) <= 3
                    and (not py or pitch in py)
                )
            )
        if (
            not rapid
            and prev
            and py
            and min(py) >= prev + 12
            and (scores[prev - 40] > 0.63 or prev in bp)
            and abs(pitch - prev) <= 2
            and not energy
            and not landing
            and pitch not in bp
            and len(near) > 1
        ):
            attack = False
        if (
            not rapid
            and prev
            and age > 2
            and abs(prev - pitch) >= 4
            and after == prev
            and not energy
            and pitch < prev
        ):
            attack = False
        if prev and not rapid and abs(prev - pitch) == 12 and scores[prev - 40] > 0.75:
            attack = False
        if (
            near
            and not rapid
            and i + 1 < len(cells)
            and cells[i + 1][4]
            and abs(near[-1]["start_sec"] - cells[i + 1][4][0]["start_sec"]) < 0.09
            and scores[near[-1]["midi"] - 40] < 0.85
        ):
            attack = False
        if not attack:
            if (
                out
                and t - out[-1]["start_sec"] - out[-1]["dur_sec"] < 0.6 * step
                and scores[prev - 40] > 0.54
            ):
                out[-1]["dur_sec"] = t + 0.94 * step - out[-1]["start_sec"]
            continue
        start = t
        match = next((n for n in near if n["midi"] == pitch), None)
        if not rapid and not match and len(near) == 1 and near[0]["midi"] % 12 == pitch % 12 and not landing:
            start = near[0]["start_sec"]
        if (
            len(near) == 2
            and not rapid
            and near[1]["midi"] % 12 == pitch % 12
            and near[0]["midi"] - near[1]["midi"] in (1, 2)
            and near[1]["start_sec"] - near[0]["start_sec"] >= 0.09
        ):
            passing = next((pitch + j for j in [1, 2] if (pitch + j) % 12 in scale), pitch + 1)
            if passing <= 88 and passing != prev and (passing in bp or passing + 12 in bp):
                out.append(dict(near[0], midi=passing, confidence=0.55))
                start = near[1]["start_sec"]
        if match and not rapid:
            start = match["start_sec"] if not landing else t
            for n in near:
                if (
                    0.075 < start - n["start_sec"] < 0.18
                    and 1 < abs(n["midi"] - pitch) <= 5
                    and n["midi"] != prev
                ):
                    out.append(dict(n, confidence=min(0.7, n["confidence"])))
                    break
        conf = 0.9 if pitch in py and pitch in bp else 0.77 if pitch in py else 0.62
        out.append(
            dict(
                start_sec=float(start),
                midi=pitch,
                dur_sec=float(step * 0.94),
                confidence=conf,
            )
        )
    return out


def _loses_articulation(original, phrase, raw, poly, lo, hi):
    """Prefer the unsnapped path when a pulse would erase agreed attacks.

    The direct decoder can already follow subdivisions finer than this grid.
    Only count onsets supported at the same pitch by both detectors.
    """
    if len(original) < 3 or len(phrase) >= 0.8 * len(original):
        return False

    def onsets(notes):
        result = {}
        for n in notes:
            if lo <= n["start_sec"] < hi:
                result.setdefault(n["midi"], []).append(n["start_sec"])
        return result

    def match(n, lookup):
        return any(abs(n["start_sec"] - u) <= 0.05 for u in lookup.get(n["midi"], ()))

    mono, polyphonic = onsets(raw), onsets(poly)
    supported = [n for n in original if match(n, mono) and match(n, polyphonic)]
    if len(supported) < max(3, 0.7 * len(original)) or len(phrase) >= 0.8 * len(supported):
        return False
    # A regularly picked subdivision is different from many irregular
    # crossings of an adjacent semitone or octave during a sustained bend.
    gaps = np.diff([n["start_sec"] for n in original])
    period = np.median(gaps)
    return bool(period > 0.05 and np.mean(np.abs(gaps - period) < 0.26 * period) >= 0.7)


def refine(center, mix, sr, bpm, raw, poly, scale, sections, fallback):
    """Rewrite confident local regions only, keeping off-grid material elsewhere."""
    notes = list(fallback)
    for region in sections:
        lo = max(0, region["startSec"])
        end = min(region["endSec"], min(len(center), len(mix)) / sr)
        # Bound phase drift and memory use for long solos.
        for hi in np.linspace(lo, end, max(1, int(np.ceil((end - lo) / 36))) + 1)[1:]:
            if hi - lo >= max(2, 240 / bpm):
                step, phase, strength = pulse(mix[int(lo * sr) : int(hi * sr)], sr, bpm)
                if strength >= 0.18:
                    # Negative phase within the attack window belongs to the first pick.
                    times = np.arange(lo + phase, hi - 0.5 * step, step)
                    times = np.maximum(lo, times[times >= lo - 0.28 * step])
                    cells = _cells(
                        center,
                        sr,
                        times,
                        step,
                        [n for n in raw if lo <= n["start_sec"] < hi],
                        [n for n in poly if lo <= n["start_sec"] < hi],
                        scale,
                    )
                    phrase = _phrase(cells, step, scale)
                    original = [n for n in notes if lo <= n["start_sec"] < hi]
                    if phrase and not _loses_articulation(original, phrase, raw, poly, lo, hi):
                        notes = [n for n in notes if not lo <= n["start_sec"] < hi] + phrase
            lo = hi
    notes.sort(key=lambda n: n["start_sec"])
    result = []
    for i, n in enumerate(notes):
        stop = notes[i + 1]["start_sec"] if i + 1 < len(notes) else len(center) / sr
        dur = min(stop - n["start_sec"], n["dur_sec"])
        if dur > 0.025:
            result.append(dict(n, dur_sec=dur))
    return result

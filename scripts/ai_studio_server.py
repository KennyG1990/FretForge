#!/usr/bin/env python3
"""
FretForge Local AI 6-Stem Separation & Polyphonic Audio-to-Tab Studio (127.0.0.1:4174).
100% local execution: Demucs v4 (htdemucs_6s) + Spotify Basic Pitch (nmp.onnx).
Zero cloud API calls; audio never leaves this PC.
"""
from __future__ import annotations

import argparse
from collections import deque
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
import pathlib
import random
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / ".models"
TORCH_HOME_DIR = MODELS_DIR / "torch"
BP_ONNX_PATH = MODELS_DIR / "basic_pitch" / "nmp.onnx"
YOURMT3_DIR = MODELS_DIR / "yourmt3"
YOURMT3_EXP_ID = "mc13_256_g4_all_v7_mt3f_sqr_rms_moe_wf4_n8k2_silu_rope_rp_b80_ps2@model.ckpt"
YOURMT3_CKPT = (
    YOURMT3_DIR
    / "amt"
    / "logs"
    / "2024"
    / "mc13_256_g4_all_v7_mt3f_sqr_rms_moe_wf4_n8k2_silu_rope_rp_b80_ps2"
    / "checkpoints"
    / "model.ckpt"
)
ROFORMER_DIR = MODELS_DIR / "bs_roformer_sw"
ROFORMER_CKPT = ROFORMER_DIR / "BS-Rofo-SW-Fixed.ckpt"
ROFORMER_CFG = ROFORMER_DIR / "BS-Rofo-SW-Fixed.yaml"
STEMS_ROOT = ROOT / ".tmp_stems"

os.environ.setdefault("TORCH_HOME", str(TORCH_HOME_DIR))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("WANDB_MODE", "disabled")

import librosa  # noqa: E402
import numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from scipy import signal  # noqa: E402
from scipy.ndimage import maximum_filter1d  # noqa: E402
from demucs.apply import apply_model  # noqa: E402
from demucs.pretrained import get_model  # noqa: E402

STANDARD_OPEN_MIDI = [40, 45, 50, 55, 59, 64]
VALID_INPUT_TYPES = ("full_mix", "guitar_stem", "hybrid")
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

BP_SR = 22050
BP_WIN_SAMPLES = 43844
BP_FRAMES_PER_WIN = 172
BP_FRAME_SAMPLES = 256
BP_HOP_FRAMES = 140
BP_HOP_SAMPLES = BP_HOP_FRAMES * BP_FRAME_SAMPLES
BP_TRIM = 16  # keep frames [16..156] per overlapping window


def midi_to_note_name(midi: int) -> str:
    names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    return f"{names[midi % 12]}{(midi // 12) - 1}"


def fold_to_range(midi: int, lo: int = 40, hi: int = 84) -> int:
    m = int(round(midi))
    while m < lo:
        m += 12
    while m > hi:
        m -= 12
    return m


def optimize_fingering(midis: list[int], *, extended: bool = False) -> list[tuple[int, int]]:
    if not midis:
        return []
    cands: list[list[tuple[int, int]]] = []
    for raw in midis:
        m = fold_to_range(raw, 40, 88 if extended else 84)
        opts = []
        for s_idx, open_m in enumerate(STANDARD_OPEN_MIDI):
            fret = m - open_m
            if 0 <= fret <= (24 if extended else 22):
                opts.append((s_idx, fret))
        if not opts:
            opts.append((5, 0))
        cands.append(opts)

    dp: list[list[float]] = [[math.inf] * len(o) for o in cands]
    back: list[list[int]] = [[0] * len(o) for o in cands]
    for j, (_, fret) in enumerate(cands[0]):
        dp[0][j] = 0.35 * fret

    for i in range(1, len(cands)):
        for j, (cur_s, cur_f) in enumerate(cands[i]):
            base = 0.35 * cur_f
            for k, (prev_s, prev_f) in enumerate(cands[i - 1]):
                cost = dp[i - 1][k] + base + 1.2 * abs(cur_f - prev_f) + 0.45 * abs(cur_s - prev_s)
                if cost < dp[i][j]:
                    dp[i][j] = cost
                    back[i][j] = k

    last = len(cands) - 1
    best_j = min(range(len(dp[last])), key=lambda j: dp[last][j])
    out: list[tuple[int, int]] = [(0, 0)] * len(cands)
    cur_j = best_j
    for i in range(last, -1, -1):
        out[i] = cands[i][cur_j]
        if i > 0:
            cur_j = back[i][cur_j]
    return out


def probe_torch_device() -> str:
    if not torch.cuda.is_available():
        return "cpu"
    try:
        x = torch.randn(1, 2, 1024, device="cuda")
        _ = torch.fft.rfft(x)
        _ = torch.nn.functional.conv1d(x, torch.randn(2, 2, 3, device="cuda"))
        return "cuda"
    except Exception:
        return "cpu"


class AiEngineHolder:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.device = probe_torch_device()
        self.gpu_name: str | None = torch.cuda.get_device_name(0) if self.device == "cuda" else None
        self.demucs_model: Any = None
        self.roformer_model: Any = None
        self.roformer_cfg: dict[str, Any] | None = None
        self.roformer_failed: bool = False
        self.bp_sess: ort.InferenceSession | None = None
        self.ymt3_model: Any = None
        self.ymt3_failed: bool = False
        self.recent_jobs: deque[str] = deque(maxlen=6)

    def has_yourmt3(self) -> bool:
        return self.ymt3_model is not None or (YOURMT3_CKPT.exists() and not self.ymt3_failed)

    def has_roformer(self) -> bool:
        return (
            self.device == "cuda"
            and (self.roformer_model is not None or (ROFORMER_CKPT.exists() and ROFORMER_CFG.exists() and not self.roformer_failed))
        )

    def splitter_label(self, splitter: str = "auto") -> str:
        req = (splitter or "auto").strip().lower()
        if req == "demucs":
            return "htdemucs_6s"
        if req == "roformer" and self.has_roformer():
            return "BS-RoFormer-SW"
        if req == "auto" and self.has_roformer():
            return "BS-RoFormer-SW"
        return "htdemucs_6s"

    def engine_label(self, splitter: str = "auto") -> str:
        sep = self.splitter_label(splitter)
        if self.has_yourmt3():
            return f"{sep} + YourMT3+ MoE ({self.device})"
        return f"{sep} + basic-pitch-onnx ({self.device})"

    def ensure_demucs(self) -> Any:
        with self.lock:
            if self.demucs_model is None:
                model = get_model("htdemucs_6s")
                model.to(self.device)
                model.eval()
                self.demucs_model = model
            return self.demucs_model

    def ensure_roformer(self) -> tuple[Any, dict[str, Any]] | None:
        with self.lock:
            if self.roformer_model is not None and self.roformer_cfg is not None:
                return self.roformer_model, self.roformer_cfg
            if self.roformer_failed or self.device != "cuda" or not ROFORMER_CKPT.exists() or not ROFORMER_CFG.exists():
                return None
            try:
                import yaml  # noqa: WPS433

                scripts_dir = str(pathlib.Path(__file__).resolve().parent)
                if scripts_dir not in sys.path:
                    sys.path.insert(0, scripts_dir)
                from bs_roformer_model import BSRoformer  # noqa: WPS433

                with open(ROFORMER_CFG, "r", encoding="utf-8") as f:
                    cfg = yaml.load(f, Loader=yaml.FullLoader)
                model = BSRoformer(**cfg["model"])
                ckpt = torch.load(str(ROFORMER_CKPT), map_location="cpu", weights_only=False)
                sd = ckpt.get("state_dict", ckpt.get("state", ckpt)) if isinstance(ckpt, dict) else ckpt
                if isinstance(sd, dict) and any(k.startswith("module.") for k in sd.keys()):
                    sd = {k.replace("module.", "", 1): v for k, v in sd.items()}
                model.load_state_dict(sd, strict=True)
                model = model.to(self.device).eval()
                self.roformer_model = model
                self.roformer_cfg = cfg
            except Exception as err:
                print(
                    f"[warn] BS-RoFormer-SW failed to load, falling back to htdemucs_6s: {err}",
                    file=sys.stderr,
                    flush=True,
                )
                self.roformer_failed = True
                self.roformer_model = None
                self.roformer_cfg = None
                return None
            return self.roformer_model, self.roformer_cfg

    def ensure_basic_pitch(self) -> ort.InferenceSession:
        with self.lock:
            if self.bp_sess is None:
                if not BP_ONNX_PATH.exists():
                    raise FileNotFoundError(f"Basic Pitch ONNX model missing at {BP_ONNX_PATH}")
                self.bp_sess = ort.InferenceSession(
                    str(BP_ONNX_PATH), providers=["CPUExecutionProvider"]
                )
            return self.bp_sess

    def ensure_yourmt3(self) -> Any | None:
        with self.lock:
            if self.ymt3_model is not None:
                return self.ymt3_model
            if self.ymt3_failed or not YOURMT3_CKPT.exists():
                return None

            src_dir = str(YOURMT3_DIR / "amt" / "src")
            root_dir = str(YOURMT3_DIR)
            if src_dir not in sys.path:
                sys.path.insert(0, src_dir)
            if root_dir not in sys.path:
                sys.path.insert(0, root_dir)

            orig_cwd = os.getcwd()
            try:
                os.chdir(root_dir)
                from model_helper import load_model_checkpoint

                args = [
                    YOURMT3_EXP_ID,
                    "-p",
                    "2024",
                    "-tk",
                    "mc13_full_plus_256",
                    "-dec",
                    "multi-t5",
                    "-nl",
                    "26",
                    "-enc",
                    "perceiver-tf",
                    "-sqr",
                    "1",
                    "-ff",
                    "moe",
                    "-wf",
                    "4",
                    "-nmoe",
                    "8",
                    "-kmoe",
                    "2",
                    "-act",
                    "silu",
                    "-epe",
                    "rope",
                    "-rp",
                    "1",
                    "-ac",
                    "spec",
                    "-hop",
                    "300",
                    "-atc",
                    "1",
                    "-pr",
                    "bf16-mixed" if self.device == "cuda" else "32",
                    "-w",
                    "False",
                ]
                m = load_model_checkpoint(args=args, device="cpu")
                m = m.to(self.device)
                m.eval()
                self.ymt3_model = m
            except Exception as err:
                print(
                    f"[warn] YourMT3+ failed to load, falling back to Basic Pitch ONNX: {err}",
                    file=sys.stderr,
                    flush=True,
                )
                self.ymt3_failed = True
                self.ymt3_model = None
            finally:
                os.chdir(orig_cwd)
            return self.ymt3_model

    def ensure_loaded(self) -> tuple[Any, Any | None, ort.InferenceSession | None]:
        demucs_m = self.ensure_demucs()
        if self.has_roformer():
            _ = self.ensure_roformer()
        ymt3_m = self.ensure_yourmt3()
        bp_m = self.ensure_basic_pitch() if BP_ONNX_PATH.exists() else None
        return demucs_m, ymt3_m, bp_m


ENGINE = AiEngineHolder()


def decode_audio_to_stereo_44k(raw_bytes: bytes, ext_hint: str) -> tuple[np.ndarray, int]:
    """Decodes MP3/WAV/M4A/FLAC/OGG to stereo float32 @ 44100 Hz via soundfile or ffmpeg."""
    if shutil.which("ffmpeg"):
        with tempfile.TemporaryDirectory() as td:
            in_path = pathlib.Path(td) / f"input{ext_hint or '.bin'}"
            out_path = pathlib.Path(td) / "decoded.wav"
            in_path.write_bytes(raw_bytes)
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "error",
                    "-i",
                    str(in_path),
                    "-ac",
                    "2",
                    "-ar",
                    "44100",
                    "-f",
                    "wav",
                    "-acodec",
                    "pcm_f32le",
                    str(out_path),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            audio, sr = sf.read(str(out_path), dtype="float32", always_2d=True)
            return audio.T, int(sr)  # (2, N)

    with tempfile.TemporaryDirectory() as td:
        in_path = pathlib.Path(td) / f"input{ext_hint or '.wav'}"
        in_path.write_bytes(raw_bytes)
        audio, sr = sf.read(str(in_path), dtype="float32", always_2d=True)
        if audio.shape[1] == 1:
            audio = np.repeat(audio, 2, axis=1)
        elif audio.shape[1] > 2:
            audio = audio[:, :2]
        if sr != 44100:
            audio = signal.resample_poly(audio, 44100, sr, axis=0).astype(np.float32)
            sr = 44100
        return audio.T, int(sr)


def estimate_bpm_from_mono(mono: np.ndarray, sr: int) -> float:
    hop = 512
    n_hops = len(mono) // hop
    if n_hops < 32:
        return 90.0
    blocks = mono[: n_hops * hop].reshape(n_hops, hop)
    rms = np.sqrt(np.mean(blocks * blocks, axis=1) + 1e-12)
    db = 20.0 * np.log10(rms)
    nov = np.maximum(0.0, np.diff(db, prepend=db[0]))
    nov[db < -46.0] = 0.0
    if float(nov.sum()) < 3.0:
        return 90.0
    hop_rate = sr / hop
    min_lag = max(2, int(round((60.0 / 180.0) * hop_rate)))
    max_lag = min(n_hops // 2, int(round(hop_rate)))
    if min_lag >= max_lag:
        return 90.0
    best_bpm = 90.0
    best_score = -1.0
    for lag in range(min_lag, max_lag + 1):
        sc = float(np.mean(nov[:-lag] * nov[lag:]))
        bpm_cand = 60.0 * hop_rate / lag
        prior = 1.0 + 0.08 * math.exp(-(((bpm_cand - 104.0) / 35.0) ** 2))
        if sc * prior > best_score:
            best_score = sc * prior
            best_bpm = bpm_cand
    return float(max(60, min(180, round(best_bpm))))


def infer_basic_pitch(
    sess: ort.InferenceSession,
    mono_audio: np.ndarray,
    sr: int,
    min_midi: int = 28,
    max_midi: int = 88,
    *,
    onset_thresh: float = 0.34,
    frame_thresh: float = 0.22,
    strong_onset_thresh: float = 0.45,
    strong_frame_thresh: float = 0.18,
    legato_thresh: float = 0.46,
    min_dur_sec: float = 0.06,
    local_chunk_norm: bool = False,
) -> list[dict[str, Any]]:
    if len(mono_audio) < int(sr * 0.2):
        return []
    rms = float(np.sqrt(np.mean(mono_audio * mono_audio)))
    if rms < 0.0025:
        return []

    if sr != BP_SR:
        g = math.gcd(BP_SR, sr)
        y22 = signal.resample_poly(mono_audio, BP_SR // g, sr // g).astype(np.float32)
    else:
        y22 = mono_audio.astype(np.float32, copy=False)

    # Peak-normalize modestly if stem is quiet so ONNX sensitivity stays uniform without boosting tiny noise
    peak = float(np.max(np.abs(y22)))
    if peak > 0.01:
        y22 = (y22 * min(2.2, 0.75 / peak)).astype(np.float32)

    pad_left = BP_TRIM * BP_FRAME_SAMPLES
    y_padded = np.pad(y22, (pad_left, BP_WIN_SAMPLES), mode="constant")
    n_chunks = max(1, math.ceil((len(y22)) / BP_HOP_SAMPLES))
    total_frames = n_chunks * BP_HOP_FRAMES + 32

    note_acc = np.zeros((total_frames, 88), dtype=np.float32)
    onset_acc = np.zeros((total_frames, 88), dtype=np.float32)
    counts = np.zeros((total_frames, 1), dtype=np.float32)

    in_name = sess.get_inputs()[0].name
    batch_inputs = []
    batch_starts = []

    for c_idx in range(n_chunks):
        s_pos = c_idx * BP_HOP_SAMPLES
        seg = y_padded[s_pos : s_pos + BP_WIN_SAMPLES]
        if len(seg) < BP_WIN_SAMPLES:
            seg = np.pad(seg, (0, BP_WIN_SAMPLES - len(seg)))
        else:
            seg = seg.copy()
        if local_chunk_norm:
            seg_peak = float(np.max(np.abs(seg)))
            if seg_peak > 0.015:
                seg = (seg * min(2.4, 0.72 / seg_peak)).astype(np.float32)
        batch_inputs.append(seg[:, None])
        batch_starts.append(c_idx * BP_HOP_FRAMES)

        if len(batch_inputs) == 8 or c_idx == n_chunks - 1:
            inp = np.stack(batch_inputs, axis=0)
            outs = {o.name: v for o, v in zip(sess.get_outputs(), sess.run(None, {in_name: inp}))}
            notes_b = outs["StatefulPartitionedCall:1"]
            onsets_b = outs["StatefulPartitionedCall:2"]
            for b_i, f_start in enumerate(batch_starts):
                end_trim = BP_FRAMES_PER_WIN - BP_TRIM
                span = end_trim - BP_TRIM
                dst_s = f_start
                dst_e = min(total_frames, dst_s + span)
                take = dst_e - dst_s
                if take > 0:
                    note_acc[dst_s:dst_e] += notes_b[b_i, BP_TRIM : BP_TRIM + take]
                    onset_acc[dst_s:dst_e] += onsets_b[b_i, BP_TRIM : BP_TRIM + take]
                    counts[dst_s:dst_e] += 1.0
            batch_inputs.clear()
            batch_starts.clear()

    valid = counts[:, 0] > 0
    note_acc[valid] /= counts[valid]
    onset_acc[valid] /= counts[valid]

    used_frames = min(total_frames, int(math.ceil(len(y22) / BP_FRAME_SAMPLES)) + 2)
    notes_p = note_acc[:used_frames]
    onsets_p = onset_acc[:used_frames]
    frame_sec = BP_FRAME_SAMPLES / BP_SR

    raw_events: list[dict[str, Any]] = []
    lo_idx = max(0, min_midi - 21)
    hi_idx = min(87, max_midi - 21)

    for m_idx in range(lo_idx, hi_idx + 1):
        midi = 21 + m_idx
        n_col = notes_p[:, m_idx]
        o_col = onsets_p[:, m_idx]
        # Find local onset peaks
        onset_peaks = []
        for t in range(1, used_frames - 1):
            if o_col[t] >= onset_thresh and o_col[t] >= o_col[t - 1] and o_col[t] >= o_col[t + 1]:
                if n_col[min(t + 1, used_frames - 1)] >= frame_thresh or o_col[t] >= strong_onset_thresh:
                    onset_peaks.append(t)

        occupied = np.zeros(used_frames, dtype=bool)
        for p_idx, t0 in enumerate(onset_peaks):
            next_on = onset_peaks[p_idx + 1] if p_idx + 1 < len(onset_peaks) else used_frames
            eff_frame_thresh = strong_frame_thresh if o_col[t0] >= strong_onset_thresh else frame_thresh
            t_end = t0 + 1
            while t_end < next_on:
                if n_col[t_end] >= eff_frame_thresh:
                    t_end += 1
                elif t_end + 1 < next_on and n_col[t_end + 1] >= max(eff_frame_thresh + 0.04, frame_thresh):
                    t_end += 2
                else:
                    break
            dur_s = (t_end - t0) * frame_sec
            if dur_s >= min_dur_sec:
                occupied[t0:t_end] = True
                conf = float(min(0.99, max(0.50, 0.55 * float(np.max(n_col[t0:t_end])) + 0.45 * float(o_col[t0]))))
                raw_events.append(
                    {"start_sec": t0 * frame_sec, "dur_sec": dur_s, "midi": midi, "confidence": conf}
                )

        # Pick up strong sustained legato notes that missed onset gate
        t = 0
        sustain_floor = max(strong_frame_thresh, frame_thresh)
        while t < used_frames:
            if occupied[t] or n_col[t] < legato_thresh:
                t += 1
                continue
            t0 = t
            while t < used_frames and not occupied[t] and n_col[t] >= sustain_floor:
                t += 1
            dur_s = (t - t0) * frame_sec
            if dur_s >= max(0.11, min_dur_sec):
                conf = float(min(0.95, 0.9 * float(np.mean(n_col[t0:t]))))
                raw_events.append(
                    {"start_sec": t0 * frame_sec, "dur_sec": dur_s, "midi": midi, "confidence": conf}
                )

    raw_events.sort(key=lambda e: (e["start_sec"], -e["confidence"]))
    return raw_events


MAJ_KEY_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], dtype=np.float64)
MIN_KEY_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], dtype=np.float64)


def detect_song_key(raw_notes: list[dict[str, Any]]) -> tuple[str | None, set[int]]:
    """Krumhansl-Schmuckler 24-key detector weighting pitch classes by duration * confidence."""
    pc = np.zeros(12, dtype=np.float64)
    for n in raw_notes:
        pc[int(n["midi"]) % 12] += max(0.05, float(n["dur_sec"])) * float(n["confidence"])
    if float(pc.sum()) < 1e-6 or float(np.std(pc)) < 1e-9:
        return None, set()

    best_corr = -1e9
    best_root = 0
    best_is_min = False
    for r in range(12):
        for is_min, prof in ((False, MAJ_KEY_PROFILE), (True, MIN_KEY_PROFILE)):
            rot = np.roll(prof, r)
            corr = float(np.corrcoef(pc, rot)[0, 1])
            if corr > best_corr:
                best_corr = corr
                best_root = r
                best_is_min = is_min

    intervals = (0, 2, 3, 5, 7, 8, 10) if best_is_min else (0, 2, 4, 5, 7, 9, 11)
    scale_pcs = {(best_root + iv) % 12 for iv in intervals}
    if best_is_min:
        rel_maj = NOTE_NAMES[(best_root + 3) % 12]
        label = f"{NOTE_NAMES[best_root]}m / {rel_maj}"
    else:
        rel_min = NOTE_NAMES[(best_root + 9) % 12]
        label = f"{NOTE_NAMES[best_root]} / {rel_min}m"
    return label, scale_pcs


def merge_vibrato_retriggers(raw_notes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merges rapid vibrato/sustain re-triggers of the same pitch within <= 80ms."""
    if not raw_notes:
        return []
    by_midi: dict[int, list[dict[str, Any]]] = {}
    for n in sorted(raw_notes, key=lambda x: x["start_sec"]):
        by_midi.setdefault(int(n["midi"]), []).append(dict(n))

    merged: list[dict[str, Any]] = []
    for lst in by_midi.values():
        cur = lst[0]
        for nxt in lst[1:]:
            prev_end = cur["start_sec"] + cur["dur_sec"]
            if nxt["start_sec"] - prev_end <= 0.08 and nxt["confidence"] < 0.86:
                cur["dur_sec"] = max(cur["dur_sec"], (nxt["start_sec"] + nxt["dur_sec"]) - cur["start_sec"])
                cur["confidence"] = max(cur["confidence"], nxt["confidence"])
            else:
                merged.append(cur)
                cur = nxt
        merged.append(cur)

    merged.sort(key=lambda x: (x["start_sec"], -x["confidence"]))
    return merged


def build_viterbi_lead_events(
    raw_notes: list[dict[str, Any]],
    scale_pcs: set[int],
    bpm: float,
    prefix: str,
    *,
    prune_overtones: bool = True,
    merge_vibrato: bool = True,
) -> list[dict[str, Any]]:
    """Prunes distortion harmonics (Basic Pitch only), runs cross-program Viterbi continuity + outlier guard, and quantizes to 1/8-beat grid."""
    merged = merge_vibrato_retriggers(raw_notes) if merge_vibrato else list(raw_notes)
    if scale_pcs:
        # Prune brief, lower-confidence out-of-key distortion/cymbal glitches while keeping bends and strong notes
        merged = [
            n
            for n in merged
            if not ((int(n["midi"]) % 12) not in scale_pcs and float(n["confidence"]) < 0.78 and float(n["dur_sec"]) < 0.14)
        ]
    if not merged:
        return []

    slots: list[list[dict[str, Any]]] = []
    for n in merged:
        if slots and (n["start_sec"] - slots[-1][0]["start_sec"]) <= 0.050:
            slots[-1].append(n)
        else:
            slots.append([n])

    if prune_overtones:
        overtone_intervals = {12, 19, 24}
        clean_slots: list[list[dict[str, Any]]] = []
        for sl in slots:
            kept = []
            for cand in sl:
                m = int(cand["midi"])
                is_ghost = False
                for low in sl:
                    low_m = int(low["midi"])
                    if low_m < m and (m - low_m) in overtone_intervals and low["confidence"] >= cand["confidence"] * 0.82:
                        if not (60 <= m <= 79 and low_m <= 54 and cand["confidence"] >= 0.65):
                            is_ghost = True
                            break
                if not is_ghost:
                    kept.append(cand)
            if kept:
                clean_slots.append(kept)
    else:
        clean_slots = [sl for sl in slots if sl]

    if not clean_slots:
        return []

    def emit_score(cand: dict[str, Any], slot_max_midi: int, slot_len: int) -> float:
        m = int(cand["midi"])
        sc = float(cand["confidence"]) + float(cand.get("prio_bonus", 0.0))
        if scale_pcs and (m % 12) in scale_pcs:
            sc += 0.14
        if not prune_overtones and slot_len > 1 and m == slot_max_midi and m <= 82 and (not scale_pcs or (m % 12) in scale_pcs):
            sc += 0.10
        if 60 <= m <= 79:
            sc += 0.14
        elif m >= 82:
            sc -= 0.18
        elif m < 52:
            sc -= 0.12
        else:
            sc += 0.04
        sc += min(0.10, float(cand["dur_sec"]) * 0.14)
        return sc

    slot_max = [max(int(c["midi"]) for c in sl) for sl in clean_slots]
    n_slots = len(clean_slots)
    dp: list[list[float]] = [[-1e9] * len(sl) for sl in clean_slots]
    back: list[list[int]] = [[0] * len(sl) for sl in clean_slots]
    for j, cand in enumerate(clean_slots[0]):
        dp[0][j] = emit_score(cand, slot_max[0], len(clean_slots[0]))

    for i in range(1, n_slots):
        dt = max(0.04, clean_slots[i][0]["start_sec"] - clean_slots[i - 1][0]["start_sec"])
        jump_w = 0.030 if dt < 0.35 else (0.012 if dt < 0.9 else 0.003)
        smax = slot_max[i]
        slen = len(clean_slots[i])
        for j, cur in enumerate(clean_slots[i]):
            em = emit_score(cur, smax, slen)
            best_v = -1e9
            best_k = 0
            cur_m = int(cur["midi"])
            for k, prev in enumerate(clean_slots[i - 1]):
                diff = abs(cur_m - int(prev["midi"]))
                pen = jump_w * max(0, diff - 4)
                if diff >= 11 and dt < 0.35:
                    pen += 0.32
                val = dp[i - 1][k] + em - pen
                if val > best_v:
                    best_v = val
                    best_k = k
            dp[i][j] = best_v
            back[i][j] = best_k

    idx = max(range(len(dp[-1])), key=lambda j: dp[-1][j])
    chosen: list[dict[str, Any]] = [{}] * n_slots
    for i in range(n_slots - 1, -1, -1):
        chosen[i] = clean_slots[i][idx]
        if i > 0:
            idx = back[i][idx]

    # Post-Viterbi 3-note ping-pong outlier guard for interleaved multi-program register collisions
    filtered_chosen: list[dict[str, Any]] = []
    for i, cur in enumerate(chosen):
        if 0 < i < len(chosen) - 1 and filtered_chosen:
            prev_n = filtered_chosen[-1]
            next_n = chosen[i + 1]
            dt1 = cur["start_sec"] - prev_n["start_sec"]
            dt2 = next_n["start_sec"] - cur["start_sec"]
            diff1 = abs(int(cur["midi"]) - int(prev_n["midi"]))
            diff2 = abs(int(next_n["midi"]) - int(cur["midi"]))
            diff_outer = abs(int(next_n["midi"]) - int(prev_n["midi"]))
            cross_prog_or_weak = (
                cur.get("program", -1) != prev_n.get("program", -1)
                or cur.get("program", -2) != next_n.get("program", -2)
                or float(cur["confidence"]) < min(float(prev_n["confidence"]), float(next_n["confidence"]))
            )
            if dt1 <= 0.32 and dt2 <= 0.32 and diff1 >= 11 and diff2 >= 11 and diff_outer <= 7 and cross_prog_or_weak:
                continue
        filtered_chosen.append(cur)

    beat_sec = 60.0 / max(40.0, bpm)
    lead_items: list[dict[str, Any]] = []
    for c in filtered_chosen:
        sb = round((c["start_sec"] / beat_sec) * 8.0) / 8.0
        db = max(0.125, min(8.0, round((c["dur_sec"] / beat_sec) * 8.0) / 8.0))
        midi = fold_to_range(c["midi"], 40, 84)
        conf = round(float(c["confidence"]), 2)
        item = {
            "startBeat": float(max(0.0, sb)),
            "durationBeats": float(db),
            "midi": midi,
            "confidence": conf,
        }
        if lead_items and abs(sb - lead_items[-1]["startBeat"]) < 0.05:
            prev_it = lead_items[-1]
            cur_rank = (1 if (scale_pcs and (midi % 12) in scale_pcs) else 0, conf)
            prev_rank = (1 if (scale_pcs and (prev_it["midi"] % 12) in scale_pcs) else 0, prev_it["confidence"])
            if cur_rank > prev_rank:
                lead_items[-1] = item
            continue
        lead_items.append(item)

    positions = optimize_fingering([it["midi"] for it in lead_items])
    out: list[dict[str, Any]] = []
    for i, (it, (s_idx, fret)) in enumerate(zip(lead_items, positions)):
        conf = it["confidence"]
        out.append(
            {
                "id": f"{prefix}-{i + 1}",
                "label": midi_to_note_name(it["midi"]),
                "kind": "note",
                "midiPitches": [it["midi"]],
                "stringIndex": s_idx,
                "fret": fret,
                "startBeat": it["startBeat"],
                "durationBeats": it["durationBeats"],
                "pitchToleranceCents": 50,
                "timingWindowMs": 260,
                "confidence": conf,
                "uncertain": conf < 0.72,
            }
        )
    return out


def local_rms(arr: np.ndarray, sr: int, t0: float, t1: float) -> float:
    n = len(arr)
    if n == 0:
        return 0.0
    i0 = max(0, int((t0 - 0.04) * sr))
    i1 = min(n, max(i0 + 1, int((t1 + 0.04) * sr)))
    return float(np.sqrt(np.mean(arr[i0:i1] ** 2)))


def compute_guitar_coverage_pct(
    guitar_mono: np.ndarray,
    other_mono: np.ndarray,
    sr: int,
    notes: list[dict[str, Any]],
) -> float:
    n_samples = len(guitar_mono)
    dur = n_samples / float(sr)
    if n_samples == 0 or dur < 0.25:
        return 100.0
    cov = np.zeros(int(math.ceil(dur * 10.0)) + 2, dtype=bool)
    for n in notes:
        a = max(0, int(n["start_sec"] * 10.0))
        b = min(len(cov), int((n["start_sec"] + n["dur_sec"]) * 10.0) + 1)
        cov[a:b] = True

    active_blocks = 0
    covered_blocks = 0
    step_samples = max(1, int(0.5 * sr))
    for blk_i, b_start in enumerate(range(0, n_samples, step_samples)):
        b_end = min(n_samples, b_start + step_samples)
        if b_end - b_start < step_samples // 2:
            continue
        g_b = float(np.sqrt(np.mean(guitar_mono[b_start:b_end] ** 2)))
        o_b = float(np.sqrt(np.mean(other_mono[b_start:b_end] ** 2))) if len(other_mono) >= b_end else 0.0
        if max(g_b, o_b) >= 0.015:
            active_blocks += 1
            c_idx0 = blk_i * 5
            c_idx1 = min(len(cov), c_idx0 + 5)
            if np.any(cov[c_idx0:c_idx1]):
                covered_blocks += 1
    return round((100.0 * covered_blocks / active_blocks), 1) if active_blocks > 0 else 100.0


def infer_yourmt3_full_mix(
    model: Any,
    mono_audio: np.ndarray,
    sr: int,
    device: str,
    passes: int = 1,
    bsz: int = 8,
) -> list[dict[str, Any]]:
    """
    Runs YourMT3+ YPTF.MoE+Multi on the FULL song mix (preserving pitch-class grounding and avoiding
    +1 semitone drift observed on isolated fuzz stems), with 0.25s leading pad and dual-offset consensus.
    """
    dur_total = len(mono_audio) / float(sr)
    if dur_total < 0.2 or float(np.sqrt(np.mean(mono_audio * mono_audio))) < 0.0025:
        return []

    from utils.audio import slice_padded_array
    from utils.note2event import mix_notes
    from utils.event2note import merge_zipped_note_events_and_ties_to_notes

    target_sr = int(model.audio_cfg["sample_rate"])
    inp_frames = int(model.audio_cfg["input_frames"])
    if sr != target_sr:
        g = math.gcd(target_sr, sr)
        y16 = signal.resample_poly(mono_audio, target_sr // g, sr // g).astype(np.float32)
    else:
        y16 = mono_audio.astype(np.float32, copy=False)

    def decode_pass(extra_shift_samples: int) -> list[dict[str, Any]]:
        lead_samples = int(round(0.25 * target_sr)) + extra_shift_samples
        offset_s = lead_samples / float(target_sr)
        y_in = np.pad(y16, (lead_samples, 0), mode="constant")
        if len(y_in) < inp_frames:
            y_in = np.pad(y_in, (0, inp_frames - len(y_in)), mode="constant")
        segs = slice_padded_array(y_in[None, :], inp_frames, inp_frames)
        seg_t = torch.from_numpy(segs.astype("float32")).unsqueeze(1)

        with torch.no_grad():
            if device == "cuda":
                with torch.amp.autocast("cuda", dtype=torch.bfloat16):
                    pred_token_arr, _ = model.inference_file(bsz=bsz, audio_segments=seg_t)
            else:
                pred_token_arr, _ = model.inference_file(bsz=bsz, audio_segments=seg_t)

        num_ch = model.task_manager.num_decoding_channels
        start_secs = [inp_frames * i / float(target_sr) for i in range(seg_t.shape[0])]
        notes_per_ch = []
        for ch in range(num_ch):
            ch_toks = [arr[:, ch, :] for arr in pred_token_arr]
            zipped, _, _ = model.task_manager.detokenize_list_batches(ch_toks, start_secs, return_events=True)
            notes_ch, _ = merge_zipped_note_events_and_ties_to_notes(zipped)
            notes_per_ch.append(notes_ch)
        mixed = mix_notes(notes_per_ch)

        parsed: list[dict[str, Any]] = []
        for n in mixed:
            if getattr(n, "is_drum", False):
                continue
            midi = int(n.pitch)
            if midi < 21 or midi > 108:
                continue
            st = float(n.onset) - offset_s
            ed = min(dur_total, float(n.offset) - offset_s)
            if ed <= 0.0:
                continue
            st = max(0.0, st)
            dur = ed - st
            if dur < 0.04:
                continue
            prog = int(n.program)
            base_conf = 0.88 if (24 <= prog <= 31 or prog in (100, 101)) else (0.86 if (64 <= prog <= 87 or 32 <= prog <= 39 or 0 <= prog <= 7) else 0.79)
            parsed.append(
                {
                    "start_sec": st,
                    "dur_sec": dur,
                    "midi": midi,
                    "program": prog,
                    "confidence": base_conf,
                }
            )
        parsed.sort(key=lambda e: (e["start_sec"], -e["midi"]))
        return parsed

    primary = decode_pass(0)
    if passes >= 2:
        secondary = decode_pass(inp_frames // 2)
        used_sec = [False] * len(secondary)
        fused: list[dict[str, Any]] = []
        for n1 in primary:
            best_idx = -1
            best_dt = 0.075
            fam1 = 100 if n1["program"] in (100, 101) else n1["program"] // 8
            for j, n2 in enumerate(secondary):
                if used_sec[j] or n2["midi"] != n1["midi"]:
                    continue
                fam2 = 100 if n2["program"] in (100, 101) else n2["program"] // 8
                if fam1 != fam2:
                    continue
                dt = abs(n2["start_sec"] - n1["start_sec"])
                if dt <= best_dt:
                    best_dt = dt
                    best_idx = j
            item = dict(n1)
            if best_idx >= 0:
                n2 = secondary[best_idx]
                used_sec[best_idx] = True
                item["start_sec"] = 0.5 * (n1["start_sec"] + n2["start_sec"])
                item["dur_sec"] = max(n1["dur_sec"], n2["dur_sec"])
                item["confidence"] = 0.94
            else:
                item["confidence"] = min(0.86, float(n1["confidence"]))
            fused.append(item)
        for j, n2 in enumerate(secondary):
            if not used_sec[j]:
                item = dict(n2)
                item["confidence"] = 0.80
                fused.append(item)
        result = sorted(fused, key=lambda e: (e["start_sec"], -e["confidence"]))
    else:
        result = primary

    if device == "cuda":
        torch.cuda.empty_cache()
    return result


def route_yourmt3_tracks(
    ymt3_notes: list[dict[str, Any]],
    guitar_mono: np.ndarray,
    other_mono: np.ndarray,
    vocals_mono: np.ndarray,
    piano_mono: np.ndarray,
    sr: int,
    guitar_rms: float,
    other_rms: float,
    piano_rms: float,
) -> dict[str, Any]:
    """
    Routes Mode-A FullMix YourMT3+ events into musical stems using Demucs stem RMS gates.
    Recovers expressive sustained solo phrases placed into prog 100/101 or Synth/Reed/Strings
    when local vocals RMS is silent (< 0.022), while keeping true vocals separate.
    """
    go_mono = guitar_mono + 0.85 * other_mono
    is_synth_guitar_in_piano = guitar_rms < 0.008 and other_rms < 0.008 and piano_rms >= 0.015

    # For >= 3-note Strings blocks, drop low chord pads (< C5) while preserving the highest <= 82 solo voice when >= C5
    str_notes = [n for n in ymt3_notes if 48 <= int(n["program"]) <= 55]
    str_pad_ids: set[int] = set()
    for n in str_notes:
        grp = [m for m in str_notes if abs(m["start_sec"] - n["start_sec"]) <= 0.04]
        if len(grp) >= 3:
            elig = [m for m in grp if int(m["midi"]) <= 82]
            top_m = max((int(m["midi"]) for m in elig), default=0)
            if top_m >= 72:
                if int(n["midi"]) != top_m:
                    str_pad_ids.add(id(n))
            else:
                str_pad_ids.add(id(n))

    lead_cands: list[dict[str, Any]] = []
    poly_guitar: list[dict[str, Any]] = []
    raw_bass: list[dict[str, Any]] = []
    raw_vox: list[dict[str, Any]] = []
    raw_piano: list[dict[str, Any]] = []

    for n in ymt3_notes:
        p = int(n["program"])
        m = int(n["midi"])
        st = float(n["start_sec"])
        ed = st + float(n["dur_sec"])

        if 32 <= p <= 39 and 28 <= m <= 60:
            raw_bass.append(dict(n))

        v_rms = local_rms(vocals_mono, sr, st, ed)
        go_rms = local_rms(go_mono, sr, st, ed)

        if p in (100, 101) and v_rms >= 0.022 and 45 <= m <= 84:
            raw_vox.append(dict(n))

        if 0 <= p <= 7 and not is_synth_guitar_in_piano and 36 <= m <= 88 and (piano_rms >= 0.008 or local_rms(piano_mono, sr, st, ed) >= 0.012):
            raw_piano.append(dict(n))

        if 24 <= p <= 31 and 40 <= m <= 88 and (go_rms >= 0.012 or is_synth_guitar_in_piano):
            poly_guitar.append(dict(n))
        elif 0 <= p <= 7 and is_synth_guitar_in_piano and 40 <= m <= 88:
            poly_guitar.append(dict(n))

        if 48 <= m <= 86:
            bonus: float | None = None
            conf = float(n["confidence"])
            if 28 <= p <= 31 and (go_rms >= 0.014 or is_synth_guitar_in_piano):
                bonus = 0.16 if m >= 52 else 0.04
                conf = max(conf, 0.88)
            elif 24 <= p <= 27 and (go_rms >= 0.014 or is_synth_guitar_in_piano):
                bonus = 0.10 if m >= 52 else 0.00
                conf = max(conf, 0.86)
            elif p in (100, 101) and v_rms < 0.022 and go_rms >= 0.018:
                bonus = 0.14
                conf = max(conf, 0.88)
            elif (80 <= p <= 87 or 64 <= p <= 79) and v_rms < 0.022 and go_rms >= 0.022:
                bonus = 0.10
                conf = max(conf, 0.86)
            elif 48 <= p <= 55 and m >= 64 and id(n) not in str_pad_ids and v_rms < 0.022 and go_rms >= 0.022:
                bonus = 0.02
                conf = min(conf, 0.82)
            elif 0 <= p <= 7 and is_synth_guitar_in_piano and m >= 52:
                bonus = 0.10
                conf = max(conf, 0.86)

            if bonus is not None:
                cand = dict(n)
                cand["confidence"] = conf
                cand["prio_bonus"] = bonus
                lead_cands.append(cand)

    return {
        "lead_cands": lead_cands,
        "poly_guitar": poly_guitar,
        "raw_bass": raw_bass,
        "raw_vox": raw_vox,
        "raw_piano": raw_piano,
        "is_synth_guitar_in_piano": is_synth_guitar_in_piano,
    }


def extract_hpf_lead_solo(
    bp_sess: ort.InferenceSession,
    guitar_st: np.ndarray,
    other_st: np.ndarray,
    sr: int,
    bpm: float,
    scale_pcs: set[int],
    passes: int,
) -> list[dict[str, Any]]:
    """Extracts upper-register Lead Guitar / Solo via 245Hz HPF Mid (guitar + 0.85*other) + Viterbi path."""
    other_mono = np.mean(other_st, axis=0)
    o_rms = float(np.sqrt(np.mean(other_mono * other_mono)))
    comb_st = guitar_st + (0.85 * other_st if o_rms > 0.010 else 0.0)
    mid = 0.5 * (comb_st[0] + comb_st[1])
    if len(mid) <= 32 or float(np.sqrt(np.mean(mid * mid))) < 0.004:
        return []

    sos = signal.butter(4, 245.0, btype="highpass", fs=sr, output="sos")
    mid_hp = signal.sosfiltfilt(sos, mid).astype(np.float32)

    raw = infer_basic_pitch(
        bp_sess,
        mid_hp,
        sr,
        min_midi=55,
        max_midi=84,
        onset_thresh=0.28 if passes >= 3 else 0.30,
        frame_thresh=0.18 if passes >= 3 else 0.20,
        strong_onset_thresh=0.45,
        strong_frame_thresh=0.18,
        legato_thresh=0.46,
        min_dur_sec=0.065,
        local_chunk_norm=True,
    )

    win_len = max(1, int(0.18 * sr))
    filtered = []
    for n in raw:
        i0 = max(0, int(n["start_sec"] * sr))
        i1 = min(len(mid), i0 + win_len)
        if i1 > i0 and float(np.sqrt(np.mean(mid[i0:i1] ** 2))) >= 0.015:
            filtered.append(n)

    return build_viterbi_lead_events(filtered, scale_pcs, bpm, "ai-glead")


def raw_notes_to_track_events(
    raw_notes: list[dict[str, Any]], bpm: float, prefix: str, mode: str
) -> list[dict[str, Any]]:
    merged = merge_vibrato_retriggers(raw_notes)
    if not merged:
        return []
    if mode == "lead":
        return build_viterbi_lead_events(merged, set(), bpm, prefix)

    beat_sec = 60.0 / max(40.0, bpm)

    # Quantize on 1/8-beat (32nd-note) grid so fast shred & arpeggios do not collapse
    quantized: list[dict[str, Any]] = []
    for n in merged:
        sb = round((n["start_sec"] / beat_sec) * 8.0) / 8.0
        db = max(0.125, min(8.0, round((n["dur_sec"] / beat_sec) * 8.0) / 8.0))
        quantized.append(
            {
                "startBeat": float(max(0.0, sb)),
                "durationBeats": float(db),
                "midi": fold_to_range(n["midi"], 40, 84),
                "confidence": round(float(n["confidence"]), 2),
            }
        )
    quantized.sort(key=lambda x: (x["startBeat"], -x["midi"]))

    # Polyphonic grouping (notes + multi-note chords within ~1/16 beat)
    groups: list[list[dict[str, Any]]] = []
    for item in quantized:
        if groups and abs(item["startBeat"] - groups[-1][0]["startBeat"]) <= 0.0625:
            if not any(x["midi"] == item["midi"] for x in groups[-1]):
                groups[-1].append(item)
        else:
            groups.append([item])

    prim_midis = [g[0]["midi"] for g in groups]
    positions = optimize_fingering(prim_midis)
    out = []
    for i, (grp, (s_idx, fret)) in enumerate(zip(groups, positions)):
        midis = sorted(x["midi"] for x in grp)
        conf = round(float(sum(x["confidence"] for x in grp) / len(grp)), 2)
        dur = max(x["durationBeats"] for x in grp)
        sb = grp[0]["startBeat"]
        if len(midis) == 1:
            out.append(
                {
                    "id": f"{prefix}-{i + 1}",
                    "label": midi_to_note_name(midis[0]),
                    "kind": "note",
                    "midiPitches": midis,
                    "stringIndex": s_idx,
                    "fret": fret,
                    "startBeat": sb,
                    "durationBeats": dur,
                    "pitchToleranceCents": 50,
                    "timingWindowMs": 260,
                    "confidence": conf,
                    "uncertain": conf < 0.72,
                }
            )
        else:
            mask = 0
            for m in midis:
                mask |= 1 << (m % 12)
            out.append(
                {
                    "id": f"{prefix}-{i + 1}",
                    "label": "+".join(midi_to_note_name(m) for m in midis[:3]),
                    "kind": "chord",
                    "chordName": midi_to_note_name(midis[0]),
                    "chordMask": mask,
                    "midiPitches": midis,
                    "stringIndex": s_idx,
                    "fret": fret,
                    "startBeat": sb,
                    "durationBeats": dur,
                    "pitchToleranceCents": 55,
                    "timingWindowMs": 320,
                    "confidence": conf,
                    "uncertain": conf < 0.72,
                }
            )
    return out


def extract_chords_from_harmonic_stem(mono: np.ndarray, sr: int, bpm: float) -> list[dict[str, Any]]:
    n_fft = 8192
    win_len = 4096
    if len(mono) < win_len:
        return []
    rms_all = float(np.sqrt(np.mean(mono * mono)))
    if rms_all < 0.0025:
        return []

    hann = np.hanning(win_len).astype(np.float32)
    step_beats = 2.0
    step_samples = max(512, int(round((60.0 / bpm) * step_beats * sr)))
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    valid_bins = (freqs >= 74.0) & (freqs <= 1250.0)
    v_freqs = freqs[valid_bins]
    midi_bins = 69.0 + 12.0 * np.log2(np.maximum(1.0, v_freqs) / 440.0)
    nearest_midi = np.round(midi_bins).astype(int)
    pc_map = nearest_midi % 12
    good_tune = np.abs(midi_bins - nearest_midi) <= 0.36
    band_w = np.where(v_freqs <= 420.0, 1.15, 0.68).astype(np.float32)

    raw_chords: list[tuple[float, int | None, float]] = []
    pos = 0
    beat = 0.0
    while pos + win_len <= len(mono):
        accum = np.zeros(12, dtype=np.float32)
        sub_cnt = 0
        for frac in (0.12, 0.42, 0.72):
            off = min(len(mono) - win_len, pos + int(step_samples * frac))
            seg = mono[off : off + win_len]
            if float(np.sqrt(np.mean(seg * seg))) < 0.004:
                continue
            spec = np.abs(np.fft.rfft(seg * hann, n=n_fft))[valid_bins]
            m_max = float(np.max(spec))
            if m_max < 1e-4:
                continue
            chroma = np.zeros(12, dtype=np.float32)
            weights = np.log1p(24.0 * (spec / m_max)) * band_w
            for pc in range(12):
                mask = good_tune & (pc_map == pc) & (spec >= m_max * 0.04)
                if np.any(mask):
                    chroma[pc] = float(np.sum(weights[mask]))
            # 3rd-harmonic bleed attenuation
            raw_c = chroma.copy()
            for pc in range(12):
                fifth = (pc + 7) % 12
                chroma[fifth] = max(0.0, chroma[fifth] - min(chroma[fifth] * 0.55, raw_c[pc] * 0.28))
            accum += chroma
            sub_cnt += 1

        best_cid = None
        best_conf = 0.0
        total = float(np.sum(accum))
        if sub_cnt > 0 and total > 1e-5:
            best_score = 0.0
            for cid in range(24):
                root = cid % 12
                is_min = cid >= 12
                third = (root + (3 if is_min else 4)) % 12
                fifth = (root + 7) % 12
                if min(accum[root], accum[third]) < total * 0.06:
                    continue
                in_e = accum[root] + accum[third] + accum[fifth]
                out_e = max(0.0, total - in_e)
                sc = (1.15 * accum[root] + 1.05 * accum[third] + 0.85 * accum[fifth]) / total - 0.30 * (out_e / total)
                if sc > best_score:
                    best_score = sc
                    best_cid = cid
            if best_score >= 0.34:
                best_conf = round(float(min(0.98, max(0.50, best_score))), 2)
            else:
                best_cid = None

        raw_chords.append((beat, best_cid, best_conf))
        pos += step_samples
        beat += step_beats

    merged: list[tuple[float, float, int, float]] = []
    for b, cid, conf in raw_chords:
        if cid is None:
            continue
        if merged and merged[-1][2] == cid and abs(merged[-1][0] + merged[-1][1] - b) < 0.15:
            sb, db, _, prev_c = merged[-1]
            merged[-1] = (sb, db + step_beats, cid, round(0.5 * (prev_c + conf), 2))
        else:
            merged.append((b, step_beats, cid, conf))

    events = []
    for i, (sb, db, cid, conf) in enumerate(merged):
        root = cid % 12
        is_min = cid >= 12
        third = (root + (3 if is_min else 4)) % 12
        fifth = (root + 7) % 12
        name = f"{NOTE_NAMES[root]}{'m' if is_min else ''}"
        mask = (1 << root) | (1 << third) | (1 << fifth)
        root_midi = 40 + ((root - 4 + 12) % 12)
        pitches = [root_midi, root_midi + 7, root_midi + 12, root_midi + (3 if is_min else 4) + 12]
        bass_str = 0 if 4 <= root <= 7 else (1 if (root >= 8 or root == 0) else 2)
        events.append(
            {
                "id": f"ai-ch-{i + 1}",
                "label": name,
                "kind": "chord",
                "chordName": name,
                "chordMask": mask,
                "midiPitches": pitches,
                "stringIndex": bass_str,
                "fret": 0,
                "startBeat": float(sb),
                "durationBeats": float(db),
                "pitchToleranceCents": 55,
                "timingWindowMs": 320,
                "confidence": conf,
                "uncertain": conf < 0.72,
            }
        )
    return events


def recover_gap_notes(
    bp_sess: ort.InferenceSession,
    guitar_mono: np.ndarray,
    other_mono: np.ndarray,
    sr: int,
    existing_notes: list[dict[str, Any]],
    passes: int,
) -> tuple[list[dict[str, Any]], float]:
    """Scans uncovered time gaps >= 0.45s and recovers missed guitar/lead notes from guitar & guitar+other (never piano)."""
    n_samples = len(guitar_mono)
    dur = n_samples / float(sr)
    if n_samples == 0 or dur < 0.25:
        return [], 0.0

    cov = np.zeros(int(math.ceil(dur * 10.0)) + 2, dtype=bool)
    for n in existing_notes:
        a = max(0, int(n["start_sec"] * 10.0))
        b = min(len(cov), int((n["start_sec"] + n["dur_sec"]) * 10.0) + 1)
        cov[a:b] = True

    recovered: list[dict[str, Any]] = []
    g_onset = 0.24 if passes >= 3 else 0.28
    g_frame = 0.16 if passes >= 3 else 0.19

    i = 0
    max_cov_i = int(dur * 10.0)
    while i < max_cov_i:
        if cov[i]:
            i += 1
            continue
        j = i
        while j < max_cov_i and not cov[j]:
            j += 1
        t0, t1 = i / 10.0, j / 10.0
        i = j
        if (t1 - t0) < 0.45:
            continue

        s0 = max(0, int(t0 * sr))
        s1 = min(n_samples, int(t1 * sr))
        if s1 <= s0:
            continue

        g_rms = float(np.sqrt(np.mean(guitar_mono[s0:s1] ** 2)))
        o_rms = float(np.sqrt(np.mean(other_mono[s0:s1] ** 2))) if len(other_mono) >= s1 else 0.0
        if max(g_rms, o_rms) < 0.014:
            continue

        pad0 = max(0, int((t0 - 0.35) * sr))
        pad1 = min(n_samples, int((t1 + 0.35) * sr))
        slice_t0 = pad0 / float(sr)
        gap_notes: list[dict[str, Any]] = []

        # Priority 1: isolated guitar stem at higher sensitivity + local chunk norm
        if g_rms >= 0.014:
            found_g = infer_basic_pitch(
                bp_sess,
                guitar_mono[pad0:pad1],
                sr,
                min_midi=40,
                max_midi=88,
                onset_thresh=g_onset,
                frame_thresh=g_frame,
                strong_onset_thresh=0.38,
                strong_frame_thresh=0.14,
                legato_thresh=0.38,
                min_dur_sec=0.055,
                local_chunk_norm=True,
            )
            for ev in found_g:
                abs_t = slice_t0 + ev["start_sec"]
                if t0 <= abs_t <= t1:
                    gap_notes.append(
                        {
                            "start_sec": abs_t,
                            "dur_sec": ev["dur_sec"],
                            "midi": ev["midi"],
                            "confidence": min(0.88, ev["confidence"]),
                        }
                    )

        # Priority 2: guitar + other combined when distorted/lead guitar bled into 'other'
        if o_rms >= 0.014 and (o_rms >= g_rms * 0.65 or len(gap_notes) == 0):
            combo = guitar_mono[pad0:pad1] + other_mono[pad0:pad1]
            found_o = infer_basic_pitch(
                bp_sess,
                combo,
                sr,
                min_midi=40,
                max_midi=88,
                onset_thresh=g_onset,
                frame_thresh=g_frame,
                strong_onset_thresh=0.38,
                strong_frame_thresh=0.14,
                legato_thresh=0.38,
                min_dur_sec=0.055,
                local_chunk_norm=True,
            )
            for ev in found_o:
                abs_t = slice_t0 + ev["start_sec"]
                if t0 <= abs_t <= t1:
                    if not any(abs(abs_t - x["start_sec"]) < 0.09 for x in gap_notes):
                        gap_notes.append(
                            {
                                "start_sec": abs_t,
                                "dur_sec": ev["dur_sec"],
                                "midi": ev["midi"],
                                "confidence": min(0.70, ev["confidence"]),
                            }
                        )

        recovered.extend(gap_notes)

    # Mark recovered notes into coverage mask and score active 0.5s block coverage
    for n in recovered:
        a = max(0, int(n["start_sec"] * 10.0))
        b = min(len(cov), int((n["start_sec"] + n["dur_sec"]) * 10.0) + 1)
        cov[a:b] = True

    active_blocks = 0
    covered_blocks = 0
    step_samples = max(1, int(0.5 * sr))
    for blk_i, b_start in enumerate(range(0, n_samples, step_samples)):
        b_end = min(n_samples, b_start + step_samples)
        if b_end - b_start < step_samples // 2:
            continue
        g_b = float(np.sqrt(np.mean(guitar_mono[b_start:b_end] ** 2)))
        o_b = float(np.sqrt(np.mean(other_mono[b_start:b_end] ** 2))) if len(other_mono) >= b_end else 0.0
        if max(g_b, o_b) >= 0.015:
            active_blocks += 1
            c_idx0 = blk_i * 5
            c_idx1 = min(len(cov), c_idx0 + 5)
            if np.any(cov[c_idx0:c_idx1]):
                covered_blocks += 1

    coverage_pct = round((100.0 * covered_blocks / active_blocks), 1) if active_blocks > 0 else 100.0
    return recovered, coverage_pct


def format_mmss(sec: float) -> str:
    s = max(0, int(round(sec)))
    return f"{s // 60}:{s % 60:02d}"


def extract_center_solo_stem(
    guitar_st: np.ndarray,
    other_st: np.ndarray,
    sr: int,
    beta: float = 1.05,
    hpf_hz: float = 210.0,
    other_weight: float = 0.0,
) -> np.ndarray:
    """
    Suppresses hard-panned stereo rhythm chords (Side) via a Wiener Mid/Side mask and high-passes
    below 210 Hz to isolate center-panned lead guitar solo audio cleanly.
    """
    combo = guitar_st + (other_weight * other_st if other_weight > 0.0 else 0.0)
    if combo.shape[1] < 2048:
        return combo.astype(np.float32, copy=False)
    L, R = combo[0], combo[1]
    M = 0.5 * (L + R)
    S = 0.5 * (L - R)
    nperseg = 2048
    noverlap = 1536
    _, _, ZM = signal.stft(M, fs=sr, nperseg=nperseg, noverlap=noverlap, window="hann")
    _, _, ZS = signal.stft(S, fs=sr, nperseg=nperseg, noverlap=noverlap, window="hann")
    magM = np.abs(ZM)
    magS = np.abs(ZS)
    mask = np.clip((magM**2 - (beta * magS)**2) / (magM**2 + 1e-9), 0.12, 1.0)
    _, center = signal.istft(ZM * mask, fs=sr, nperseg=nperseg, noverlap=noverlap, window="hann")
    if len(center) < len(M):
        center = np.pad(center, (0, len(M) - len(center)))
    else:
        center = center[: len(M)]
    if hpf_hz > 0.0 and len(center) > 64:
        sos = signal.butter(4, hpf_hz, btype="highpass", fs=sr, output="sos")
        center = signal.sosfiltfilt(sos, center)
    rms = float(np.sqrt(np.mean(center * center)))
    if rms >= 0.006:
        pk = max(1e-6, float(np.max(np.abs(center))))
        gain = min(2.5, 0.88 / pk)
        center = center * gain
    c32 = center.astype(np.float32, copy=False)
    return np.stack([c32, c32], axis=0)


def detect_solo_sections(
    guitar_mono: np.ndarray,
    other_mono: np.ndarray,
    vocals_mono: np.ndarray,
    sr: int,
    bpm: float,
    lead_events: list[dict[str, Any]],
    other_weight: float = 0.85,
) -> list[dict[str, Any]]:
    """
    Detects instrumental lead solo windows where vocal energy is near-silent and upper-register
    guitar energy peaks for >= 4s with >= 4 transcribed lead notes.
    """
    n_samples = len(guitar_mono)
    dur = n_samples / float(sr)
    total_sec = int(math.floor(dur))
    if total_sec < 4 or not lead_events:
        return []

    go_mono = guitar_mono + (other_weight * other_mono if len(other_mono) == n_samples and other_weight > 0.0 else 0.0)
    if len(go_mono) > 64:
        sos_hi = signal.butter(4, 320.0, btype="highpass", fs=sr, output="sos")
        go_hi_sig = signal.sosfiltfilt(sos_hi, go_mono)
    else:
        go_hi_sig = go_mono

    v_rms = np.zeros(total_sec, dtype=np.float32)
    go_hi = np.zeros(total_sec, dtype=np.float32)
    for sec in range(total_sec):
        a = sec * sr
        b = (sec + 1) * sr
        if len(vocals_mono) >= b:
            v_rms[sec] = float(np.sqrt(np.mean(vocals_mono[a:b] ** 2)))
        go_hi[sec] = float(np.sqrt(np.mean(go_hi_sig[a:b] ** 2)))

    hi_thresh = min(0.032, max(0.014, float(np.percentile(go_hi, 75)) * 0.72))
    raw_runs: list[tuple[int, int]] = []
    in_run = False
    run_start = 0
    for sec in range(total_sec):
        active = bool(v_rms[sec] < 0.028 and go_hi[sec] >= hi_thresh)
        if active and not in_run:
            in_run = True
            run_start = sec
        elif not active and in_run:
            in_run = False
            raw_runs.append((run_start, sec))
    if in_run:
        raw_runs.append((run_start, total_sec))

    merged: list[tuple[int, int]] = []
    for a, b in raw_runs:
        if merged and a - merged[-1][1] <= 2:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))

    beat_per_sec = max(40.0, float(bpm)) / 60.0
    out: list[dict[str, Any]] = []
    idx = 0
    for ra, rb in merged:
        if (rb - ra) < 4:
            continue
        pa = max(0.0, float(ra) - 0.5)
        pb = min(dur, float(rb) + 0.5)
        sb = round((pa * beat_per_sec) * 4.0) / 4.0
        eb = round((pb * beat_per_sec) * 4.0) / 4.0
        n_cnt = sum(1 for ev in lead_events if (sb - 0.25) <= float(ev["startBeat"]) <= (eb + 0.25))
        if n_cnt < 4:
            continue
        idx += 1
        out.append(
            {
                "id": f"solo-{idx}",
                "label": f"Solo {idx} ({format_mmss(pa)}–{format_mmss(pb)})",
                "startSec": round(pa, 2),
                "endSec": round(pb, 2),
                "startBeat": float(sb),
                "endBeat": float(eb),
                "noteCount": n_cnt,
            }
        )
    return out


def detect_stereo_side_presence(stereo: np.ndarray, sr: int) -> bool:
    """Returns True when a stereo guitar stem contains substantial wide L-R rhythm content >320 Hz."""
    if stereo.shape[0] < 2 or stereo.shape[1] == 0:
        return False
    side = 0.5 * (stereo[0] - stereo[1])
    if len(side) > 64:
        sos_hi = signal.butter(4, 320.0, btype="highpass", fs=sr, output="sos")
        s_hi_sig = signal.sosfiltfilt(sos_hi, side)
    else:
        s_hi_sig = side
    total_sec = len(s_hi_sig) // max(1, sr)
    if total_sec < 1:
        s_hi = np.array([float(np.sqrt(np.mean(s_hi_sig * s_hi_sig)))], dtype=np.float32)
    else:
        trimmed = s_hi_sig[: total_sec * sr].reshape(total_sec, sr)
        s_hi = np.sqrt(np.mean(trimmed * trimmed, axis=1)).astype(np.float32)
    return bool(float(np.percentile(s_hi, 75)) > 0.004)


def detect_solo_sections_guitar_stem(
    stereo: np.ndarray,
    sr: int,
    bpm: float,
    lead_events: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Detects instrumental lead solo windows inside an already-isolated guitar stem (vocals == 0)
    using >320 Hz Mid/Side center prominence when stereo rhythm sides exist, or >320 Hz RMS for mono.
    """
    n_samples = stereo.shape[1]
    dur = n_samples / float(sr)
    total_sec = int(math.floor(dur))
    if total_sec < 4 or not lead_events:
        return []

    m_sig = 0.5 * (stereo[0] + stereo[1]) if stereo.shape[0] >= 2 else stereo[0]
    s_sig = 0.5 * (stereo[0] - stereo[1]) if stereo.shape[0] >= 2 else np.zeros_like(m_sig)
    if n_samples > 64:
        sos_hi = signal.butter(4, 320.0, btype="highpass", fs=sr, output="sos")
        m_hi_sig = signal.sosfiltfilt(sos_hi, m_sig)
        s_hi_sig = signal.sosfiltfilt(sos_hi, s_sig)
    else:
        m_hi_sig = m_sig
        s_hi_sig = s_sig

    m_bins = m_hi_sig[: total_sec * sr].reshape(total_sec, sr)
    s_bins = s_hi_sig[: total_sec * sr].reshape(total_sec, sr)
    m_hi = np.sqrt(np.mean(m_bins * m_bins, axis=1)).astype(np.float32)
    s_hi = np.sqrt(np.mean(s_bins * s_bins, axis=1)).astype(np.float32)

    has_side = float(np.percentile(s_hi, 75)) > 0.004
    raw_runs: list[tuple[int, int]] = []
    in_run = False
    run_start = 0

    if has_side:
        ms_ratio = m_hi / (s_hi + 1e-6)
        excess = np.maximum(0.0, m_hi - 1.15 * s_hi)
        m_thresh = min(0.034, max(0.024, float(np.percentile(m_hi, 75)) * 0.90))
        ex_thresh = min(0.018, max(0.009, float(np.percentile(excess, 85)) * 0.60))
        for sec in range(total_sec):
            active = bool(m_hi[sec] >= m_thresh and ms_ratio[sec] >= 1.38 and excess[sec] >= ex_thresh)
            if active and not in_run:
                in_run = True
                run_start = sec
            elif not active and in_run:
                in_run = False
                raw_runs.append((run_start, sec))
    else:
        m_thresh = min(0.032, max(0.014, float(np.percentile(m_hi, 75)) * 0.72))
        for sec in range(total_sec):
            active = bool(m_hi[sec] >= m_thresh)
            if active and not in_run:
                in_run = True
                run_start = sec
            elif not active and in_run:
                in_run = False
                raw_runs.append((run_start, sec))

    if in_run:
        raw_runs.append((run_start, total_sec))

    merged: list[tuple[int, int]] = []
    for a, b in raw_runs:
        if merged and a - merged[-1][1] <= 3:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))

    beat_per_sec = max(40.0, float(bpm)) / 60.0
    out: list[dict[str, Any]] = []
    idx = 0
    for ra, rb in merged:
        if (rb - ra) < 4:
            continue
        pa = max(0.0, float(ra) - 0.5)
        pb = min(dur, float(rb) + 0.5)
        sb = round((pa * beat_per_sec) * 4.0) / 4.0
        eb = round((pb * beat_per_sec) * 4.0) / 4.0
        n_cnt = sum(1 for ev in lead_events if (sb - 0.25) <= float(ev["startBeat"]) <= (eb + 0.25))
        if n_cnt < 4:
            continue
        idx += 1
        out.append(
            {
                "id": f"solo-{idx}",
                "label": f"Solo {idx} ({format_mmss(pa)}–{format_mmss(pb)})",
                "startSec": round(pa, 2),
                "endSec": round(pb, 2),
                "startBeat": float(sb),
                "endBeat": float(eb),
                "noteCount": n_cnt,
            }
        )
    return out


def extract_pyin_lead_notes(
    audio_mono: np.ndarray,
    sr_in: int,
    scale_pcs: set[int],
    *,
    has_side: bool,
    rms_gate: float = 0.010,
    vp_gate: float = 0.07,
    min_dur: float = 0.055,
) -> list[dict[str, Any]]:
    """
    Runs probabilistic YIN (pYIN) F0 tracking with hysteresis stabilization, onset-aware note splitting,
    and bend-ramp cleanup over center-extracted or isolated guitar audio.
    """
    sr22 = 22050
    y = librosa.resample(audio_mono.astype(np.float32), orig_sr=sr_in, target_sr=sr22)
    if len(y) < 2048:
        return []

    hop = 384
    dt = hop / float(sr22)
    fmin = 130.0 if has_side else 82.4
    fmax = 1650.0

    f0, vflag, vprob = librosa.pyin(
        y,
        fmin=fmin,
        fmax=fmax,
        sr=sr22,
        frame_length=2048,
        hop_length=hop,
        resolution=0.25,
        fill_na=np.nan,
    )
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop)[0]
    oenv = librosa.onset.onset_strength(y=y, sr=sr22, hop_length=hop)
    win_frames = min(len(oenv), max(15, int(12.0 / dt)))
    local_peak = np.maximum(0.35, maximum_filter1d(oenv, size=win_frames, mode="nearest"))
    oenv_norm = oenv / local_peak
    onsets = set(
        librosa.onset.onset_detect(
            onset_envelope=oenv_norm,
            sr=sr22,
            hop_length=hop,
            backtrack=False,
            normalize=False,
            delta=0.14,
            wait=3,
        ).tolist()
    )
    times = librosa.frames_to_time(np.arange(len(f0)), sr=sr22, hop_length=hop)

    valid = np.isfinite(f0) & (rms >= rms_gate) & (vflag | (vprob >= vp_gate))
    midi_cont = np.full(len(f0), np.nan, dtype=np.float32)
    midi_cont[valid] = 69.0 + 12.0 * np.log2(f0[valid] / 440.0)

    # Bridge isolated 1-frame dropouts inside a sustained/vibrato note
    for i in range(1, len(midi_cont) - 1):
        if np.isnan(midi_cont[i]) and np.isfinite(midi_cont[i - 1]) and np.isfinite(midi_cont[i + 1]):
            if abs(midi_cont[i - 1] - midi_cont[i + 1]) <= 1.2 and rms[i] >= rms_gate * 0.85:
                midi_cont[i] = 0.5 * (midi_cont[i - 1] + midi_cont[i + 1])

    # 3-frame local median smoothing + 0.62-semitone hysteresis quantization
    quant = np.full(len(f0), -1, dtype=np.int32)
    prev_q = -1
    for i in range(len(midi_cont)):
        mc = midi_cont[i]
        if not np.isfinite(mc):
            prev_q = -1
            continue
        win = [midi_cont[j] for j in range(max(0, i - 1), min(len(midi_cont), i + 2)) if np.isfinite(midi_cont[j])]
        mval = float(np.median(win))
        if prev_q >= 0 and abs(mval - prev_q) < 0.62 and (i not in onsets):
            q = prev_q
        else:
            q = int(round(mval))
        quant[i] = q
        prev_q = q

    raw_notes: list[dict[str, Any]] = []
    cur_p = -1
    cur_i = 0
    for i in range(len(quant) + 1):
        p = int(quant[i]) if i < len(quant) else -1
        split = (i == len(quant)) or (p != cur_p) or (i in onsets and cur_p != -1 and (i - cur_i) * dt >= 0.085)
        if split:
            if cur_p != -1:
                s_t = float(times[cur_i])
                e_t = float(times[i - 1] + dt)
                dur_t = e_t - s_t
                if dur_t >= min_dur and 40 <= cur_p <= 88:
                    seg_m = [midi_cont[j] for j in range(cur_i, i) if np.isfinite(midi_cont[j])]
                    final_p = int(round(float(np.median(seg_m)))) if seg_m else cur_p
                    if 40 <= final_p <= 88:
                        vp_m = float(np.mean(vprob[cur_i:i]))
                        rm_m = float(np.mean(rms[cur_i:i]))
                        conf = float(min(0.98, max(0.35, 0.40 + 0.45 * vp_m + min(0.15, rm_m * 2.0))))
                        raw_notes.append(
                            {
                                "start_sec": s_t,
                                "dur_sec": max(0.05, dur_t),
                                "midi": final_p,
                                "confidence": conf,
                            }
                        )
            cur_p = p
            cur_i = i

    # Remove short <0.12s out-of-key bend-ramp blips adjacent to an in-key target note
    if scale_pcs and raw_notes:
        cleaned: list[dict[str, Any]] = []
        for idx, n in enumerate(raw_notes):
            dur_n = float(n["dur_sec"])
            end_n = float(n["start_sec"]) + dur_n
            in_k = (int(n["midi"]) % 12) in scale_pcs
            if (not in_k) and dur_n < 0.12:
                nxt = raw_notes[idx + 1] if idx + 1 < len(raw_notes) else None
                prv = cleaned[-1] if cleaned else None
                if (
                    nxt is not None
                    and (int(nxt["midi"]) % 12) in scale_pcs
                    and abs(int(nxt["midi"]) - int(n["midi"])) <= 2
                    and (float(nxt["start_sec"]) - end_n) <= 0.05
                ):
                    continue
                if prv is not None and (int(prv["midi"]) % 12) in scale_pcs and abs(int(prv["midi"]) - int(n["midi"])) <= 2:
                    prv_end = float(prv["start_sec"]) + float(prv["dur_sec"])
                    if (float(n["start_sec"]) - prv_end) <= 0.05:
                        prv["dur_sec"] = max(float(prv["dur_sec"]), end_n - float(prv["start_sec"]))
                        continue
            cleaned.append(n)
        return cleaned

    return raw_notes


def separate_stems_with_roformer(
    roformer_model: Any,
    cfg: dict[str, Any],
    stereo: np.ndarray,
    passes: int = 1,
) -> dict[str, np.ndarray]:
    """Runs BS-RoFormer-SW 6-stem separation with Hann overlap-add on CUDA (float16)."""
    chunk_size = int(cfg["audio"]["chunk_size"])
    instruments: list[str] = list(cfg["training"]["instruments"])
    num_overlap = 3 if passes >= 3 else 2
    step = chunk_size // num_overlap
    N = stereo.shape[1]
    pad_len = max(0, chunk_size - N)
    x = np.pad(stereo, ((0, 0), (0, pad_len))) if pad_len > 0 else stereo
    n_pad = x.shape[1]
    win = np.hanning(chunk_size + 2)[1:-1].astype(np.float32)

    starts = list(range(0, max(1, n_pad - chunk_size + 1), step))
    if starts[-1] + chunk_size < n_pad:
        starts.append(n_pad - chunk_size)

    out = np.zeros((len(instruments), 2, n_pad), dtype=np.float32)
    wsum = np.zeros(n_pad, dtype=np.float32)
    with torch.no_grad():
        for i in range(0, len(starts), 2):
            batch_sts = starts[i : i + 2]
            segs = torch.from_numpy(np.stack([x[:, st : st + chunk_size] for st in batch_sts])).to("cuda")
            with torch.amp.autocast("cuda", dtype=torch.float16):
                preds = roformer_model(segs).float().cpu().numpy()
            for bi, st in enumerate(batch_sts):
                out[:, :, st : st + chunk_size] += preds[bi] * win[None, None, :]
                wsum[st : st + chunk_size] += win
    out /= np.maximum(wsum, 1e-6)[None, None, :]
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return {name: out[idx, :, :N].copy() for idx, name in enumerate(instruments)}


def write_job_midi_file(
    out_path: pathlib.Path,
    bpm: float,
    tracks: list[dict[str, Any]],
    raw_ymt3_notes: list[dict[str, Any]] | None = None,
) -> bool:
    """Exports separated FretForge tracks (plus raw YourMT3+ GM tracks) into a Standard MIDI file."""
    import mido  # noqa: WPS433

    ppq = 480
    mid = mido.MidiFile(ticks_per_beat=ppq)

    tempo_trk = mido.MidiTrack()
    tempo_trk.append(mido.MetaMessage("track_name", name="FretForge Tempo", time=0))
    tempo_trk.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(max(40.0, min(220.0, float(bpm)))), time=0))
    tempo_trk.append(mido.MetaMessage("end_of_track", time=0))
    mid.tracks.append(tempo_trk)

    role_prog = {
        "lead": (0, 29),
        "solo_only": (1, 30),
        "poly_guitar": (2, 27),
        "chords": (3, 27),
        "bass": (4, 33),
        "vocals": (5, 52),
        "piano": (6, 0),
    }

    for tr in tracks:
        evs = tr.get("events") or []
        if not evs:
            continue
        ch, prog = role_prog.get(str(tr.get("role", "lead")), (7, 27))
        mt = mido.MidiTrack()
        mt.append(mido.MetaMessage("track_name", name=str(tr.get("name", tr.get("id", "Track")))[:48], time=0))
        mt.append(mido.Message("program_change", channel=ch, program=prog, time=0))

        msgs: list[tuple[int, int, str, int, int]] = []
        for ev in evs:
            t_on = max(0, int(round(float(ev.get("startBeat", 0.0)) * ppq)))
            t_off = max(t_on + 24, int(round((float(ev.get("startBeat", 0.0)) + max(0.125, float(ev.get("durationBeats", 0.5)))) * ppq)))
            pitches = [max(21, min(108, int(p))) for p in (ev.get("midiPitches") or [])]
            for p in pitches:
                msgs.append((t_on, 1, "note_on", p, 96))
                msgs.append((t_off, 0, "note_off", p, 0))
        msgs.sort(key=lambda x: (x[0], x[1], x[3]))
        prev_tick = 0
        for tick, _, kind, pitch, vel in msgs:
            dt = max(0, tick - prev_tick)
            prev_tick = tick
            mt.append(mido.Message(kind, channel=ch, note=pitch, velocity=vel, time=dt))
        mt.append(mido.MetaMessage("end_of_track", time=0))
        mid.tracks.append(mt)

    if raw_ymt3_notes:
        by_prog: dict[int, list[dict[str, Any]]] = {}
        for n in raw_ymt3_notes:
            p = max(0, min(127, int(n.get("program", 0))))
            by_prog.setdefault(p, []).append(n)
        ch_idx = 10  # skip ch 9 percussion
        for prog in sorted(by_prog.keys()):
            ch = ch_idx % 16
            if ch == 9:
                ch = 10
            ch_idx = ch + 1
            notes_p = by_prog[prog]
            mt = mido.MidiTrack()
            mt.append(mido.MetaMessage("track_name", name=f"Raw YourMT3+ Prog {prog} ({len(notes_p)})", time=0))
            mt.append(mido.Message("program_change", channel=ch, program=prog, time=0))
            beat_per_sec = max(40.0, float(bpm)) / 60.0
            msgs_r: list[tuple[int, int, str, int, int]] = []
            for n in notes_p:
                t_on = max(0, int(round(float(n["start_sec"]) * beat_per_sec * ppq)))
                t_off = max(t_on + 24, int(round((float(n["start_sec"]) + max(0.04, float(n["dur_sec"]))) * beat_per_sec * ppq)))
                pitch = max(21, min(108, int(n["midi"])))
                msgs_r.append((t_on, 1, "note_on", pitch, 88))
                msgs_r.append((t_off, 0, "note_off", pitch, 0))
            msgs_r.sort(key=lambda x: (x[0], x[1], x[3]))
            prev_tick = 0
            for tick, _, kind, pitch, vel in msgs_r:
                dt = max(0, tick - prev_tick)
                prev_tick = tick
                mt.append(mido.Message(kind, channel=ch, note=pitch, velocity=vel, time=dt))
            mt.append(mido.MetaMessage("end_of_track", time=0))
            mid.tracks.append(mt)

    mid.save(str(out_path))
    return True


def refine_hybrid_events(stereo, center, mix, sr, bpm, raw, poly, scale, lead):
    if __package__:
        from .hybrid import refine
    else:
        from hybrid import refine

    regions = detect_solo_sections_guitar_stem(stereo, sr, bpm, lead)
    if not regions:
        return lead
    bps = bpm / 60.0
    fallback = [
        dict(start_sec=e["startBeat"] / bps, dur_sec=e["durationBeats"] / bps,
             midi=e["midiPitches"][0], confidence=e["confidence"]) for e in lead
    ]
    notes = refine(center, mix, sr, bpm, raw, poly, scale, regions, fallback)
    midis = [fold_to_range(int(note["midi"]), 40, 88) for note in notes]
    events = []
    for i, (n, midi, (string, fret)) in enumerate(zip(notes, midis, optimize_fingering(midis, extended=True))):
        conf = float(n["confidence"]) if midi == n["midi"] else .55
        events.append({
            "id": f"hybrid-{i+1}", "label": midi_to_note_name(midi),
            "kind": "note", "midiPitches": [midi], "stringIndex": string, "fret": fret,
            "startBeat": round(float(n["start_sec"]) * bps, 6),
            "durationBeats": round(float(n["dur_sec"]) * bps, 6),
            "pitchToleranceCents": 50, "timingWindowMs": 260,
            "confidence": conf, "uncertain": conf < .72,
        })
    return events


def separate_and_transcribe(
    raw_bytes: bytes,
    filename: str,
    passes: int = 1,
    clip_start_sec: float | None = None,
    clip_end_sec: float | None = None,
    splitter: str = "auto",
    input_type: str = "full_mix",
) -> dict[str, Any]:
    req_input = (input_type or "full_mix").strip().lower()
    if req_input not in VALID_INPUT_TYPES:
        raise ValueError("Invalid X-Input-Type; expected 'full_mix', 'guitar_stem' or 'hybrid'.")

    passes = max(1, min(5, int(passes)))
    shifts = max(0, min(4, passes - 1))
    t_start = time.time()
    ext = pathlib.Path(filename).suffix.lower() or ".wav"
    title = pathlib.Path(filename).stem or "AI Separated Song"
    stereo, sr = decode_audio_to_stereo_44k(raw_bytes, ext)
    full_duration_sec = stereo.shape[1] / float(sr)

    c0_used: float | None = None
    c1_used: float | None = None
    if clip_start_sec is not None or clip_end_sec is not None:
        c0 = max(0.0, float(clip_start_sec or 0.0))
        c1 = full_duration_sec if clip_end_sec is None else min(full_duration_sec, float(clip_end_sec))
        if c0 >= full_duration_sec - 0.4 or (c1 - c0) < 0.5:
            raise ValueError("Invalid clip range: Clip End must be at least 0.5s after Clip Start and within song duration.")
        s0 = max(0, int(round(c0 * sr)))
        s1 = min(stereo.shape[1], int(round(c1 * sr)))
        stereo = stereo[:, s0:s1]
        c0_used = round(c0, 2)
        c1_used = round(c1, 2)
        title = f"{title} ({format_mmss(c0)}–{format_mmss(c1)})"

    duration_sec = stereo.shape[1] / float(sr)

    mono_full = np.mean(stereo, axis=0)
    rms_all = float(np.sqrt(np.mean(mono_full * mono_full)))
    is_direct_guitar = req_input == "guitar_stem"
    if rms_all < 0.002 or duration_sec < 0.25:
        return {
            "jobId": "",
            "title": title,
            "bpm": 90,
            "detectedKey": None,
            "durationSec": round(duration_sec, 2),
            "fullDurationSec": round(full_duration_sec, 2),
            "clipStartSec": c0_used,
            "clipEndSec": c1_used,
            "passes": passes,
            "inputType": req_input,
            "splitter": "Direct Guitar Stem (Bypass)" if is_direct_guitar else ENGINE.splitter_label(splitter),
            "recoveredGapNotes": 0,
            "guitarCoveragePct": 0.0,
            "engine": "Direct Guitar Stem (Mid/Side pYIN + BasicPitch)" if is_direct_guitar else ENGINE.engine_label(splitter),
            "gpuName": ENGINE.gpu_name,
            "device": ENGINE.device,
            "soloSections": [],
            "midiUrl": None,
            "stems": {},
            "tracks": [],
        }

    hybrid = req_input == "hybrid"
    if not is_direct_guitar:
        if not hybrid:
            model, ymt3_model, bp_sess = ENGINE.ensure_loaded()
        used_splitter = ENGINE.splitter_label(splitter)
        rf_pair = ENGINE.ensure_roformer() if used_splitter == "BS-RoFormer-SW" else None
        if rf_pair is not None:
            rf_model, rf_cfg = rf_pair
            stems_np = separate_stems_with_roformer(rf_model, rf_cfg, stereo, passes=passes)
        else:
            used_splitter = "htdemucs_6s"
            if hybrid:
                model = ENGINE.ensure_demucs()
            wav_tensor = torch.from_numpy(stereo).unsqueeze(0).to(ENGINE.device)  # (1, 2, N)
            random.seed(42)
            torch.manual_seed(42)
            if ENGINE.device == "cuda":
                torch.cuda.manual_seed_all(42)
            with torch.no_grad():
                sources = apply_model(model, wav_tensor, device=ENGINE.device, shifts=shifts, split=True, overlap=0.25)[0]
            source_names: list[str] = list(model.sources)  # ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano']
            stems_np = {name: sources[idx].cpu().numpy() for idx, name in enumerate(source_names)}
        if ENGINE.device == "cuda":
            torch.cuda.empty_cache()

    # Direct Guitar Stem branch (Suno / DAW isolated guitar): skip 6-stem splitting and YourMT3+ completely
    if is_direct_guitar or hybrid:
        if hybrid:
            mix_stereo, mix_mono = stereo, mono_full
            stereo = stems_np.get("guitar")
            if stereo is None or float(np.mean(stereo*stereo)) < .002**2:
                raise ValueError("No usable guitar stem detected. Try a different splitter or the browser engine.")
            mono_full = stereo.mean(axis=0)
        bp_sess = ENGINE.ensure_basic_pitch()
        job_id = uuid.uuid4().hex[:12]
        job_dir = STEMS_ROOT / job_id
        job_dir.mkdir(parents=True, exist_ok=True)
        if len(ENGINE.recent_jobs) >= (ENGINE.recent_jobs.maxlen or 6):
            old_id = ENGINE.recent_jobs.popleft()
            shutil.rmtree(STEMS_ROOT / old_id, ignore_errors=True)
        ENGINE.recent_jobs.append(job_id)

        has_side = detect_stereo_side_presence(stereo, sr)
        lead_solo_st = extract_center_solo_stem(
            stereo,
            np.zeros_like(stereo),
            sr,
            beta=1.05,
            hpf_hz=185.0 if has_side else 75.0,
            other_weight=0.0,
        )
        to_save_direct: dict[str, np.ndarray] = {"guitar": stereo}
        if hybrid:
            to_save_direct.update(full=mix_stereo, backing_no_guitar=mix_stereo - stereo)
        if float(np.sqrt(np.mean(lead_solo_st * lead_solo_st))) >= 0.004:
            to_save_direct["lead_solo"] = lead_solo_st
        stem_urls_direct: dict[str, str] = {}
        for s_key, arr in to_save_direct.items():
            p = job_dir / f"{s_key}.wav"
            sf.write(str(p), np.clip(arr.T, -0.99, 0.99), sr, subtype="PCM_16")
            stem_urls_direct[s_key] = f"/api/stems/{job_id}/{s_key}.wav"

        if hybrid:
            drums = stems_np.get("drums", mix_stereo).mean(axis=0)
            bpm = int(round(estimate_bpm_from_mono(drums if np.mean(drums*drums) > .005**2 else mix_mono, sr)))
        else:
            bpm = estimate_bpm_from_mono(mono_full, sr)
        base_guitar = infer_basic_pitch(
            bp_sess, mono_full, sr, min_midi=40, max_midi=88, local_chunk_norm=True
        )
        detected_key, scale_pcs = detect_song_key(base_guitar)
        pyin_raw = extract_pyin_lead_notes(lead_solo_st[0], sr, scale_pcs, has_side=has_side)
        guitar_lead_ev = build_viterbi_lead_events(
            pyin_raw, scale_pcs, bpm, "ai-glead", prune_overtones=False, merge_vibrato=False
        )
        if len(guitar_lead_ev) < 3 and len(base_guitar) >= 3:
            guitar_lead_ev = build_viterbi_lead_events(base_guitar, scale_pcs, bpm, "ai-glead")
        if hybrid:
            guitar_lead_ev = refine_hybrid_events(
                stereo, lead_solo_st[0], mix_mono, sr, bpm, pyin_raw, base_guitar, scale_pcs, guitar_lead_ev
            )
        guitar_poly_ev = raw_notes_to_track_events(base_guitar, bpm, "ai-gpoly", "poly")
        coverage_pct = compute_guitar_coverage_pct(
            mono_full, np.zeros_like(mono_full), sr, [*base_guitar, *pyin_raw]
        )

        tracks_direct: list[dict[str, Any]] = []
        solo_sections_direct: list[dict[str, Any]] = []
        if guitar_lead_ev:
            tracks_direct.append(
                {
                    "id": "lead",
                    "name": f"Guitar Lead / Solo ({len(guitar_lead_ev)})",
                    "role": "lead",
                    "stemKey": "lead_solo" if hybrid and "lead_solo" in stem_urls_direct else "guitar",
                    "uncertainCount": sum(1 for e in guitar_lead_ev if e["uncertain"]),
                    "events": guitar_lead_ev,
                }
            )
            solo_sections_direct = detect_solo_sections_guitar_stem(stereo, sr, bpm, guitar_lead_ev)
            if solo_sections_direct:
                # Solo-only export and the player's loop must cover the same onsets.
                if hybrid:
                    for section in solo_sections_direct:
                        section["noteCount"] = sum(
                            section["startBeat"] <= e["startBeat"] < section["endBeat"]
                            for e in guitar_lead_ev
                        )
                solo_ev_direct = [
                    {**ev, "id": f"ai-solo-{idx + 1}"}
                    for idx, ev in enumerate(
                        [
                            e
                            for e in guitar_lead_ev
                            if any(
                                (s["startBeat"] <= e["startBeat"] < s["endBeat"] if hybrid else
                                 (s["startBeat"] - 0.25) <= e["startBeat"] <= (s["endBeat"] + 0.25))
                                for s in solo_sections_direct
                            )
                        ]
                    )
                ]
                if solo_ev_direct and (hybrid or len(solo_ev_direct) < len(guitar_lead_ev)):
                    tracks_direct.append(
                        {
                            "id": "solos_only",
                            "name": f"Solos Only ({len(solo_ev_direct)} · {len(solo_sections_direct)} solos)",
                            "role": "solo_only",
                            "stemKey": "lead_solo" if "lead_solo" in stem_urls_direct else "guitar",
                            "uncertainCount": sum(1 for e in solo_ev_direct if e["uncertain"]),
                            "events": solo_ev_direct,
                        }
                    )
        if guitar_poly_ev:
            tracks_direct.append(
                {
                    "id": "poly_guitar",
                    "name": f"Guitar Full (Polyphonic · {len(guitar_poly_ev)})",
                    "role": "poly_guitar",
                    "stemKey": "guitar",
                    "uncertainCount": sum(1 for e in guitar_poly_ev if e["uncertain"]),
                    "events": guitar_poly_ev,
                }
            )
        chord_ev_direct = extract_chords_from_harmonic_stem(mix_mono if hybrid else mono_full, sr, bpm)
        if chord_ev_direct:
            tracks_direct.append(
                {
                    "id": "chords",
                    "name": f"Rhythm Chords ({len(chord_ev_direct)})",
                    "role": "chords",
                    "stemKey": "full" if hybrid else "guitar",
                    "uncertainCount": sum(1 for e in chord_ev_direct if e["uncertain"]),
                    "events": chord_ev_direct,
                }
            )

        midi_url_direct: str | None = None
        try:
            midi_path_direct = job_dir / "transcription.mid"
            if write_job_midi_file(midi_path_direct, bpm, tracks_direct, raw_ymt3_notes=None):
                midi_url_direct = f"/api/midi/{job_id}/transcription.mid"
        except Exception as midi_err:
            print(f"[warn] MIDI export failed: {midi_err}", file=sys.stderr, flush=True)

        elapsed_direct = round(time.time() - t_start, 2)
        return {
            "jobId": job_id,
            "title": title,
            "bpm": int(round(bpm)),
            "detectedKey": detected_key,
            "durationSec": round(duration_sec, 2),
            "fullDurationSec": round(full_duration_sec, 2),
            "clipStartSec": c0_used,
            "clipEndSec": c1_used,
            "elapsedSec": elapsed_direct,
            "passes": passes,
            "inputType": req_input,
            "splitter": used_splitter if hybrid else "Direct Guitar Stem (Bypass)",
            "recoveredGapNotes": 0,
            "guitarCoveragePct": coverage_pct,
            "engine": f"Hybrid ({used_splitter} + center pYIN + Basic Pitch + harmonics)" if hybrid else "Direct Guitar Stem (Mid/Side pYIN + BasicPitch)",
            "gpuName": ENGINE.gpu_name,
            "device": ENGINE.device,
            "soloSections": solo_sections_direct,
            "midiUrl": midi_url_direct,
            "stems": stem_urls_direct,
            "tracks": tracks_direct,
        }

    # Save playable WAV stems locally
    job_id = uuid.uuid4().hex[:12]
    job_dir = STEMS_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    if len(ENGINE.recent_jobs) >= (ENGINE.recent_jobs.maxlen or 6):
        old_id = ENGINE.recent_jobs.popleft()
        shutil.rmtree(STEMS_ROOT / old_id, ignore_errors=True)
    ENGINE.recent_jobs.append(job_id)

    guitar_st = stems_np.get("guitar", np.zeros_like(stereo))
    other_st = stems_np.get("other", np.zeros_like(stereo))
    piano_st = stems_np.get("piano", np.zeros_like(stereo))
    backing_no_guitar = stereo - guitar_st
    stem_urls: dict[str, str] = {}
    to_save = {
        "full": stereo,
        "guitar": guitar_st,
        "backing_no_guitar": backing_no_guitar,
        "bass": stems_np.get("bass", np.zeros_like(stereo)),
        "vocals": stems_np.get("vocals", np.zeros_like(stereo)),
    }
    other_mono = np.mean(other_st, axis=0)
    piano_mono = np.mean(piano_st, axis=0)
    guitar_mono = np.mean(guitar_st, axis=0)
    guitar_rms = float(np.sqrt(np.mean(guitar_mono * guitar_mono)))
    other_rms = float(np.sqrt(np.mean(other_mono * other_mono)))
    piano_rms = float(np.sqrt(np.mean(piano_mono * piano_mono)))

    other_solo_w = 0.0 if used_splitter == "BS-RoFormer-SW" else 0.85
    lead_solo_src_g = piano_st if (guitar_rms < 0.004 and other_rms < 0.004 and piano_rms >= 0.015) else guitar_st
    lead_solo_st = extract_center_solo_stem(
        lead_solo_src_g, other_st, sr, beta=1.05, hpf_hz=210.0, other_weight=other_solo_w
    )
    if max(guitar_rms, other_rms, piano_rms) >= 0.010 and float(np.sqrt(np.mean(lead_solo_st * lead_solo_st))) >= 0.004:
        to_save["lead_solo"] = lead_solo_st

    if other_rms > 0.012:
        to_save["guitar_plus_other"] = guitar_st + other_st
    if piano_rms >= 0.005:
        to_save["piano"] = piano_st
    for s_key, arr in to_save.items():
        p = job_dir / f"{s_key}.wav"
        sf.write(str(p), np.clip(arr.T, -0.99, 0.99), sr, subtype="PCM_16")
        stem_urls[s_key] = f"/api/stems/{job_id}/{s_key}.wav"

    drums_mono = np.mean(stems_np.get("drums", stereo), axis=0)
    bpm = estimate_bpm_from_mono(drums_mono if float(np.sqrt(np.mean(drums_mono * drums_mono))) > 0.005 else mono_full, sr)

    bass_mono = np.mean(stems_np.get("bass", np.zeros_like(stereo)), axis=0)
    vocals_mono = np.mean(stems_np.get("vocals", np.zeros_like(stereo)), axis=0)
    bass_rms = float(np.sqrt(np.mean(bass_mono * bass_mono)))
    vocals_rms = float(np.sqrt(np.mean(vocals_mono * vocals_mono)))

    tracks: list[dict[str, Any]] = []
    recovered: list[dict[str, Any]] = []
    piano_guitar_fallback = False
    used_yourmt3 = False
    detected_key: str | None = None
    scale_pcs: set[int] = set()
    coverage_pct = 100.0
    guitar_lead_ev: list[dict[str, Any]] = []
    guitar_poly_ev: list[dict[str, Any]] = []
    bass_ev: list[dict[str, Any]] = []
    vox_ev: list[dict[str, Any]] = []
    piano_ev: list[dict[str, Any]] = []
    ymt3_notes: list[dict[str, Any]] = []

    is_zero_guitar_piano_only = (
        guitar_rms < 0.004 and other_rms < 0.004 and piano_rms >= 0.015
    ) or (
        other_rms < 0.002 and bass_rms < 0.002 and vocals_rms < 0.002 and piano_rms >= 0.015
    )
    route_other_mono = other_mono * (0.30 if used_splitter == "BS-RoFormer-SW" else 1.0)
    if ymt3_model is not None and not (is_zero_guitar_piano_only and bp_sess is not None):
        ymt3_notes = infer_yourmt3_full_mix(ymt3_model, mono_full, sr, ENGINE.device, passes=passes, bsz=8)
        routed = route_yourmt3_tracks(
            ymt3_notes,
            guitar_mono,
            route_other_mono,
            vocals_mono,
            piano_mono,
            sr,
            guitar_rms,
            other_rms,
            piano_rms,
        )
        synth_in_piano = bool(routed["is_synth_guitar_in_piano"])
        key_seed = [*routed["poly_guitar"], *routed["raw_bass"], *routed["raw_piano"]]
        if not key_seed:
            key_seed = [n for n in ymt3_notes if not (0 <= n["program"] <= 7) or not synth_in_piano]
        detected_key, scale_pcs = detect_song_key(key_seed)
        lead_cands = routed["lead_cands"]
        guitar_lead_ev = build_viterbi_lead_events(
            lead_cands, scale_pcs, bpm, "ai-glead", prune_overtones=False
        )
        guitar_poly_ev = raw_notes_to_track_events(routed["poly_guitar"], bpm, "ai-gpoly", "poly")
        if len(guitar_lead_ev) > 0 or len(guitar_poly_ev) > 0:
            used_yourmt3 = True
            piano_guitar_fallback = synth_in_piano
            coverage_pct = compute_guitar_coverage_pct(guitar_mono, other_mono, sr, [*routed["poly_guitar"], *lead_cands])
            bass_ev = raw_notes_to_track_events(routed["raw_bass"], bpm, "ai-bass", "lead")
            vox_ev = raw_notes_to_track_events(routed["raw_vox"], bpm, "ai-vox", "lead")
            if routed["raw_piano"] and not piano_guitar_fallback:
                piano_ev = raw_notes_to_track_events(routed["raw_piano"], bpm, "ai-piano", "poly")

    if not used_yourmt3:
        if bp_sess is None:
            bp_sess = ENGINE.ensure_basic_pitch()
        base_guitar = infer_basic_pitch(
            bp_sess, guitar_mono, sr, min_midi=40, max_midi=88, local_chunk_norm=(passes >= 2)
        )
        recovered, coverage_pct = recover_gap_notes(
            bp_sess, guitar_mono, other_mono, sr, base_guitar, passes
        )
        raw_guitar = sorted([*base_guitar, *recovered], key=lambda e: (e["start_sec"], -e["confidence"]))
        detected_key, scale_pcs = detect_song_key(raw_guitar)

        guitar_lead_ev = extract_hpf_lead_solo(bp_sess, guitar_st, other_st, sr, bpm, scale_pcs, passes)
        if len(guitar_lead_ev) < 3 and len(raw_guitar) >= 3:
            guitar_lead_ev = build_viterbi_lead_events(raw_guitar, scale_pcs, bpm, "ai-glead")
        guitar_poly_ev = raw_notes_to_track_events(raw_guitar, bpm, "ai-gpoly", "poly")

        # Song-level fallback ONLY when Demucs routed an entire clean/acoustic guitar track into 'piano' with zero guitar elsewhere
        if len(guitar_lead_ev) == 0 and len(guitar_poly_ev) == 0 and piano_rms >= 0.015:
            raw_guitar = infer_basic_pitch(bp_sess, piano_mono, sr, min_midi=40, max_midi=88, local_chunk_norm=True)
            detected_key, scale_pcs = detect_song_key(raw_guitar)
            guitar_lead_ev = extract_hpf_lead_solo(
                bp_sess, piano_st, np.zeros_like(piano_st), sr, bpm, scale_pcs, passes
            )
            if len(guitar_lead_ev) < 3 and len(raw_guitar) >= 3:
                guitar_lead_ev = build_viterbi_lead_events(raw_guitar, scale_pcs, bpm, "ai-glead")
            guitar_poly_ev = raw_notes_to_track_events(raw_guitar, bpm, "ai-gpoly", "poly")
            piano_guitar_fallback = len(guitar_lead_ev) > 0 or len(guitar_poly_ev) > 0

        raw_bass = infer_basic_pitch(bp_sess, bass_mono, sr, min_midi=28, max_midi=60)
        bass_ev = raw_notes_to_track_events(raw_bass, bpm, "ai-bass", "lead")
        raw_vox = infer_basic_pitch(bp_sess, vocals_mono, sr, min_midi=45, max_midi=84)
        vox_ev = raw_notes_to_track_events(raw_vox, bpm, "ai-vox", "lead")
        if piano_rms >= 0.015 and not piano_guitar_fallback:
            raw_piano = infer_basic_pitch(bp_sess, piano_mono, sr, min_midi=36, max_midi=88, local_chunk_norm=True)
            piano_ev = raw_notes_to_track_events(raw_piano, bpm, "ai-piano", "poly")

    solo_sections: list[dict[str, Any]] = []
    if guitar_lead_ev:
        lead_stem_key = (
            "piano"
            if piano_guitar_fallback and "piano" in stem_urls
            else ("lead_solo" if "lead_solo" in stem_urls else ("guitar_plus_other" if "guitar_plus_other" in stem_urls else "guitar"))
        )
        tracks.append(
            {
                "id": "lead",
                "name": f"Guitar Lead / Solo ({len(guitar_lead_ev)})",
                "role": "lead",
                "stemKey": "piano" if piano_guitar_fallback and "piano" in stem_urls else ("guitar_plus_other" if ("guitar_plus_other" in stem_urls and used_splitter != "BS-RoFormer-SW") else "guitar"),
                "uncertainCount": sum(1 for e in guitar_lead_ev if e["uncertain"]),
                "events": guitar_lead_ev,
            }
        )
        solo_sections = detect_solo_sections(
            lead_solo_src_g.mean(axis=0),
            other_mono,
            vocals_mono,
            sr,
            bpm,
            guitar_lead_ev,
            other_weight=0.25 if used_splitter == "BS-RoFormer-SW" else 0.85,
        )
        if solo_sections:
            solo_ev = [
                {**ev, "id": f"ai-solo-{idx + 1}"}
                for idx, ev in enumerate(
                    [
                        e
                        for e in guitar_lead_ev
                        if any((s["startBeat"] - 0.25) <= float(e["startBeat"]) <= (s["endBeat"] + 0.25) for s in solo_sections)
                    ]
                )
            ]
            if 0 < len(solo_ev) < len(guitar_lead_ev):
                tracks.append(
                    {
                        "id": "solos_only",
                        "name": f"Solos Only ({len(solo_ev)} · {len(solo_sections)} solos)",
                        "role": "solo_only",
                        "stemKey": lead_stem_key,
                        "uncertainCount": sum(1 for e in solo_ev if e["uncertain"]),
                        "events": solo_ev,
                    }
                )
    if guitar_poly_ev:
        tracks.append(
            {
                "id": "poly_guitar",
                "name": f"Guitar Full (Polyphonic · {len(guitar_poly_ev)})",
                "role": "poly_guitar",
                "stemKey": "piano" if piano_guitar_fallback and "piano" in stem_urls else "guitar",
                "uncertainCount": sum(1 for e in guitar_poly_ev if e["uncertain"]),
                "events": guitar_poly_ev,
            }
        )

    harmonic_mix = guitar_mono + 0.75 * piano_mono + 0.55 * other_mono
    chord_ev = extract_chords_from_harmonic_stem(harmonic_mix, sr, bpm)
    if chord_ev:
        tracks.append(
            {
                "id": "chords",
                "name": f"Rhythm Chords ({len(chord_ev)})",
                "role": "chords",
                "stemKey": "backing_no_guitar",
                "uncertainCount": sum(1 for e in chord_ev if e["uncertain"]),
                "events": chord_ev,
            }
        )

    if bass_ev:
        tracks.append(
            {
                "id": "bass",
                "name": f"Bass Line ({len(bass_ev)})",
                "role": "bass",
                "stemKey": "bass",
                "uncertainCount": sum(1 for e in bass_ev if e["uncertain"]),
                "events": bass_ev,
            }
        )

    if vox_ev:
        tracks.append(
            {
                "id": "vocals",
                "name": f"Vocal Melody ({len(vox_ev)})",
                "role": "vocals",
                "stemKey": "vocals",
                "uncertainCount": sum(1 for e in vox_ev if e["uncertain"]),
                "events": vox_ev,
            }
        )

    if piano_ev:
        tracks.append(
            {
                "id": "piano",
                "name": f"Piano / Keys ({len(piano_ev)})",
                "role": "piano",
                "stemKey": "piano",
                "uncertainCount": sum(1 for e in piano_ev if e["uncertain"]),
                "events": piano_ev,
            }
        )

    midi_url: str | None = None
    try:
        midi_path = job_dir / "transcription.mid"
        if write_job_midi_file(midi_path, bpm, tracks, raw_ymt3_notes=ymt3_notes if used_yourmt3 else None):
            midi_url = f"/api/midi/{job_id}/transcription.mid"
    except Exception as midi_err:
        print(f"[warn] MIDI export failed: {midi_err}", file=sys.stderr, flush=True)

    elapsed = round(time.time() - t_start, 2)
    engine_str = (
        f"{used_splitter} + YourMT3+ MoE ({ENGINE.device})"
        if used_yourmt3
        else f"{used_splitter} + basic-pitch-onnx ({ENGINE.device})"
    )
    return {
        "jobId": job_id,
        "title": title,
        "bpm": int(round(bpm)),
        "detectedKey": detected_key,
        "durationSec": round(duration_sec, 2),
        "fullDurationSec": round(full_duration_sec, 2),
        "clipStartSec": c0_used,
        "clipEndSec": c1_used,
        "elapsedSec": elapsed,
        "passes": passes,
        "inputType": req_input,
        "splitter": used_splitter,
        "recoveredGapNotes": len(recovered),
        "guitarCoveragePct": coverage_pct,
        "engine": engine_str,
        "gpuName": ENGINE.gpu_name,
        "device": ENGINE.device,
        "soloSections": solo_sections,
        "midiUrl": midi_url,
        "stems": stem_urls,
        "tracks": tracks,
    }


def is_allowed_origin(origin: str) -> bool:
    if not origin:
        return False
    p = urllib.parse.urlparse(origin)
    return p.scheme in ("http", "https") and p.hostname in ("127.0.0.1", "localhost")


class AiStudioHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_cors(self) -> None:
        origin = self.headers.get("Origin", "")
        if is_allowed_origin(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header(
                "Access-Control-Allow-Headers",
                "Content-Type, X-Filename, X-Passes, X-Clip-Start, X-Clip-End, X-Splitter, X-Input-Type",
            )

    def _send_json(self, code: int, payload: Any) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._send_cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(HTTPStatus.NO_CONTENT)
        self._send_cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "engine": ENGINE.engine_label(),
                    "transcriber": "yourmt3+" if ENGINE.has_yourmt3() else "basic-pitch-onnx",
                    "splitter": ENGINE.splitter_label(),
                    "splitters": ["roformer", "demucs"] if ENGINE.has_roformer() else ["demucs"],
                    "roformerReady": ENGINE.has_roformer(),
                    "inputTypes": list(VALID_INPUT_TYPES),
                    "gpuName": ENGINE.gpu_name,
                    "device": ENGINE.device,
                    "stems": ["drums", "bass", "other", "vocals", "guitar", "piano", "lead_solo"],
                },
            )
            return

        if parsed.path.startswith("/api/midi/"):
            parts = [p for p in parsed.path[len("/api/midi/") :].split("/") if p]
            if len(parts) == 2:
                job_id, mid_name = parts
                if job_id.isalnum() and mid_name == "transcription.mid":
                    target = (STEMS_ROOT / job_id / mid_name).resolve()
                    if STEMS_ROOT.resolve() in target.parents and target.exists():
                        data = target.read_bytes()
                        self.send_response(HTTPStatus.OK)
                        self._send_cors()
                        self.send_header("Content-Type", "audio/midi")
                        self.send_header("Content-Disposition", 'attachment; filename="transcription.mid"')
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "MIDI file not found."})
            return

        if parsed.path.startswith("/api/stems/"):
            parts = [p for p in parsed.path[len("/api/stems/") :].split("/") if p]
            if len(parts) == 2:
                job_id, wav_name = parts
                if job_id.isalnum() and wav_name.endswith(".wav") and "/" not in wav_name and "\\" not in wav_name:
                    target = (STEMS_ROOT / job_id / wav_name).resolve()
                    if STEMS_ROOT.resolve() in target.parents and target.exists():
                        data = target.read_bytes()
                        self.send_response(HTTPStatus.OK)
                        self._send_cors()
                        self.send_header("Content-Type", "audio/wav")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Stem file not found."})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown route."})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/separate-and-transcribe":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown route."})
            return

        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 200 * 1024 * 1024:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid or oversized audio payload (max 200 MB)."})
            return

        filename = urllib.parse.unquote(self.headers.get("X-Filename", "song.wav"))
        qs = urllib.parse.parse_qs(parsed.query or "")
        raw_passes = self.headers.get("X-Passes") or (qs.get("passes", ["1"])[0])
        try:
            passes = max(1, min(5, int(raw_passes)))
        except ValueError:
            passes = 1
        raw_clip_start = self.headers.get("X-Clip-Start") or (qs.get("clipStart", [""])[0])
        raw_clip_end = self.headers.get("X-Clip-End") or (qs.get("clipEnd", [""])[0])
        splitter = self.headers.get("X-Splitter") or (qs.get("splitter", ["auto"])[0])
        input_type = self.headers.get("X-Input-Type") or (qs.get("inputType", ["full_mix"])[0])
        try:
            clip_start_sec = float(raw_clip_start) if str(raw_clip_start).strip() != "" else None
            clip_end_sec = float(raw_clip_end) if str(raw_clip_end).strip() != "" else None
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid X-Clip-Start / X-Clip-End header number."})
            return
        raw_bytes = self.rfile.read(length)
        try:
            result = separate_and_transcribe(
                raw_bytes,
                filename,
                passes=passes,
                clip_start_sec=clip_start_sec,
                clip_end_sec=clip_end_sec,
                splitter=splitter,
                input_type=input_type,
            )
            self._send_json(HTTPStatus.OK, result)
        except ValueError as verr:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(verr)})
        except Exception as err:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(err)})


def run_self_test() -> int:
    fb_wav = ROOT / "fixtures" / "v1" / "full_band_solo.wav"
    riff_wav = ROOT / "fixtures" / "v1" / "first_riff.wav"
    sil_wav = ROOT / "fixtures" / "v1" / "silence.wav"
    assert fb_wav.exists(), f"Missing {fb_wav}"
    assert riff_wav.exists(), f"Missing {riff_wav}"
    assert sil_wav.exists(), f"Missing {sil_wav}"

    res_fb = separate_and_transcribe(fb_wav.read_bytes(), "full_band_solo.wav", passes=2)
    expected_solo = [64, 67, 69, 71, 69, 67, 64, 62]
    lead_track = next((t for t in res_fb["tracks"] if t["role"] == "lead"), None)
    matched = 0
    if lead_track:
        cur = 0
        for ev in lead_track["events"]:
            m = ev["midiPitches"][0]
            if cur < len(expected_solo) and m == expected_solo[cur]:
                cur += 1
        matched = cur

    res_gs = separate_and_transcribe(riff_wav.read_bytes(), "first_riff.wav", passes=2, input_type="guitar_stem")
    expected_riff = [40, 45, 50, 55, 59, 64, 59, 50]
    gs_lead = next((t for t in res_gs["tracks"] if t["role"] == "lead"), None)
    gs_matched = 0
    if gs_lead:
        cur = 0
        for ev in gs_lead["events"]:
            m = ev["midiPitches"][0]
            if cur < len(expected_riff) and m == expected_riff[cur]:
                cur += 1
        gs_matched = cur

    ymt3_loaded = ENGINE.ymt3_model is not None
    ymt3_gpu_notes = 0
    if ymt3_loaded:
        st_fb, sr_fb = decode_audio_to_stereo_44k(fb_wav.read_bytes(), ".wav")
        ymt3_probe = infer_yourmt3_full_mix(
            ENGINE.ymt3_model, np.mean(st_fb, axis=0), sr_fb, ENGINE.device, passes=1, bsz=8
        )
        ymt3_gpu_notes = len(ymt3_probe)

    res_sil = separate_and_transcribe(sil_wav.read_bytes(), "silence.wav", passes=1)
    res_gs_sil = separate_and_transcribe(sil_wav.read_bytes(), "silence.wav", passes=1, input_type="guitar_stem")
    bad_clip_rejected = False
    try:
        separate_and_transcribe(fb_wav.read_bytes(), "full_band_solo.wav", passes=1, clip_start_sec=10.0, clip_end_sec=2.0)
    except ValueError:
        bad_clip_rejected = True

    bad_input_type_rejected = False
    try:
        separate_and_transcribe(riff_wav.read_bytes(), "first_riff.wav", passes=1, input_type="bogus")
    except ValueError:
        bad_input_type_rejected = True

    midi_ok = False
    if res_fb.get("midiUrl") and res_fb.get("jobId"):
        import mido  # noqa: WPS433

        mid_p = STEMS_ROOT / res_fb["jobId"] / "transcription.mid"
        if mid_p.exists():
            mf = mido.MidiFile(str(mid_p))
            midi_ok = len(mf.tracks) >= 2

    gs_midi_ok = False
    if res_gs.get("midiUrl") and res_gs.get("jobId"):
        import mido  # noqa: WPS433

        gs_mid_p = STEMS_ROOT / res_gs["jobId"] / "transcription.mid"
        if gs_mid_p.exists():
            gs_mf = mido.MidiFile(str(gs_mid_p))
            gs_midi_ok = len(gs_mf.tracks) >= 2

    summary = {
        "device": ENGINE.device,
        "gpuName": ENGINE.gpu_name,
        "engine": ENGINE.engine_label(),
        "roformerReady": ENGINE.has_roformer(),
        "fixture_engine_used": res_fb["engine"],
        "splitter": res_fb.get("splitter"),
        "yourmt3_loaded": ymt3_loaded,
        "yourmt3_gpu_notes": ymt3_gpu_notes,
        "passes": res_fb["passes"],
        "detectedKey": res_fb["detectedKey"],
        "recoveredGapNotes": res_fb["recoveredGapNotes"],
        "guitarCoveragePct": res_fb["guitarCoveragePct"],
        "full_band_bpm": res_fb["bpm"],
        "full_band_tracks": [t["name"] for t in res_fb["tracks"]],
        "full_band_stems": sorted(res_fb["stems"].keys()),
        "has_lead_solo_stem": "lead_solo" in res_fb["stems"],
        "midi_valid": midi_ok,
        "guitar_stem_inputType": res_gs.get("inputType"),
        "guitar_stem_engine": res_gs.get("engine"),
        "guitar_stem_stems": sorted(res_gs["stems"].keys()),
        "guitar_stem_riff_matched": gs_matched,
        "guitar_stem_riff_expected": len(expected_riff),
        "guitar_stem_midi_valid": gs_midi_ok,
        "guitar_stem_silence_tracks": len(res_gs_sil["tracks"]),
        "bad_clip_rejected": bad_clip_rejected,
        "bad_input_type_rejected": bad_input_type_rejected,
        "solo_notes_matched": matched,
        "solo_notes_expected": len(expected_solo),
        "silence_tracks": len(res_sil["tracks"]),
    }
    print(json.dumps(summary, indent=2))
    ymt3_ok = (not YOURMT3_CKPT.exists()) or (ymt3_loaded and ymt3_gpu_notes >= 15)
    gs_ok = (
        res_gs.get("inputType") == "guitar_stem"
        and "Direct Guitar Stem" in str(res_gs.get("engine", ""))
        and "guitar" in res_gs["stems"]
        and gs_matched >= len(expected_riff)
        and gs_midi_ok
        and len(res_gs_sil["tracks"]) == 0
    )
    return 0 if (ymt3_ok and gs_ok and matched >= 7 and len(res_fb["tracks"]) >= 2 and "lead_solo" in res_fb["stems"] and midi_ok and bad_clip_rejected and bad_input_type_rejected and len(res_sil["tracks"]) == 0) else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="FretForge Local AI 6-Stem Studio")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4174)
    parser.add_argument("--self-test", action="store_true", help="Verify Demucs+BasicPitch on fixtures and exit")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    # Initialize only the models required by the requested engine on first use.
    srv = ThreadingHTTPServer((args.host, args.port), AiStudioHandler)
    print(f"FretForge AI 6-Stem Studio listening on http://{args.host}:{args.port} (device={ENGINE.device})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

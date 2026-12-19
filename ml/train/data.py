"""Reads the "brainrot-v1" and "brainrot-v2" record files written by ml/src/lib/records.ts.

v1: policy weights are visit counts or 1 for the teacher's move; value = game result.
v2: policy "weights" are how much worse each move scored than the best (thousandths of a point),
    plus a search value (teacher score, tanh(score/3) x 10000). Both load into one array (UNIFIED)
    so old and new data can be mixed."""
from __future__ import annotations

import glob
import json
import os

import numpy as np

PLANES = 19
INPUT_BITS = PLANES * 64  # 1216
POLICY_SIZE = 64 * 64  # from * 64 + to, canonical (side to move plays "up")
MAX_POLICY = 32

RECORD = np.dtype([
    ("planes", "u1", (INPUT_BITS // 8,)),  # bit-packed, little bit order
    ("value", "i1"),                       # -1 / 0 / 1 for the side to move
    ("k", "u1"),                           # policy entries used
    ("policy", "<u2", (MAX_POLICY, 2)),    # (move index, weight)
])
assert RECORD.itemsize == 282
RECORD_V2 = np.dtype(RECORD.descr + [("search", "<i2")])
assert RECORD_V2.itemsize == 284
# in memory: v2 fields + soft (1 = policy holds score losses, 0 = plain weights)
UNIFIED = np.dtype(RECORD_V2.descr + [("soft", "u1")])


def _unify(raw: np.ndarray, v2: bool) -> np.ndarray:
    out = np.zeros(len(raw), dtype=UNIFIED)
    for f in RECORD.names:
        out[f] = raw[f]
    if v2:
        out["search"] = raw["search"]
        out["soft"] = 1
    else:
        out["search"] = raw["value"].astype(np.int16) * 10000  # no teacher score: fall back to the result
    return out


def load_records(dirs: list[str], max_records: int | None = None) -> np.ndarray:
    """All records from the given data directories. With max_records, keep the newest ones
    (later directories and later parts count as newer: a self-play replay window)."""
    parts: list[np.ndarray] = []
    for d in dirs:
        meta_path = os.path.join(d, "meta.json")
        fmt = json.load(open(meta_path))["format"] if os.path.exists(meta_path) else "brainrot-v1"
        assert fmt in ("brainrot-v1", "brainrot-v2"), f"{d}: unknown format {fmt}"
        v2 = fmt == "brainrot-v2"
        files = sorted(glob.glob(os.path.join(d, "part-*.bin")))
        assert files, f"no part-*.bin files in {d}"
        for f in files:
            raw = np.fromfile(f, dtype=np.uint8)
            size = RECORD_V2.itemsize if v2 else RECORD.itemsize
            raw = raw[: len(raw) // size * size]  # a run cut off mid-write: drop the partial record
            parts.append(_unify(raw.view(RECORD_V2 if v2 else RECORD), v2))
    records = np.concatenate(parts)
    if max_records and len(records) > max_records:
        records = records[-max_records:]
    return records


def to_tensors(batch: np.ndarray, temperature: float = 0.3, value_mix: float = 0.0):
    """Records -> (planes float32 [B,19,8,8], policy target [B,4096] summing to 1, value float32 [B]).

    Soft (v2) records: a move that scored L points below the best gets weight exp(-L / temperature).
    Value target: value_mix x teacher score + (1 - value_mix) x game result (v1 records: result only)."""
    planes = np.unpackbits(batch["planes"], axis=1, bitorder="little").reshape(-1, PLANES, 8, 8).astype(np.float32)
    n = len(batch)
    policy = np.zeros((n, POLICY_SIZE), dtype=np.float32)
    idx = batch["policy"][:, :, 0].astype(np.int64)
    w = batch["policy"][:, :, 1].astype(np.float32)
    used = np.arange(MAX_POLICY)[None, :] < batch["k"][:, None]
    soft = batch["soft"][:, None].astype(bool)
    w = np.where(soft, np.exp(-(w / 1000.0) / temperature), w)
    w = np.where(used, w, 0.0)
    rows = np.repeat(np.arange(n), MAX_POLICY)
    np.add.at(policy, (rows, idx.ravel()), w.ravel())
    policy /= np.maximum(policy.sum(axis=1, keepdims=True), 1e-8)
    value = (1 - value_mix) * batch["value"].astype(np.float32) + value_mix * batch["search"].astype(np.float32) / 10000.0
    return planes, policy, value.astype(np.float32)

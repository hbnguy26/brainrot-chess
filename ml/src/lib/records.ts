import fs from 'node:fs';
import path from 'node:path';
import { type GameState, INPUT_SIZE, encodeState, moveIndex, packBits } from '@brainrot/engine';

// ---------------------------------------------------------------------------
// Training file format "brainrot-v1": fixed-size little-endian records.
//
//   offset  size  field
//   0       152   input planes, 19x64 bits packed (encode.ts, canonical view)
//   152     1     value target: final result for the side to move (-1, 0, 1), int8
//   153     1     number of policy entries used (1..32), uint8
//   154     128   32 x (uint16 move index, uint16 weight); weights are visit counts
//                 (MCTS self-play) or 1 for the single move a teacher bot played
//
// The Python loader (ml/train/data.py) reads the same layout.
//
// Format "brainrot-v2" (records from a searching teacher, 284 bytes): the same first 282 bytes,
// except that each policy weight is how much worse than the best move that move scored, in
// thousandths of a point (0 = best; only moves within the search margin are listed), then
//   282     2     search value: the teacher's score for the side to move, tanh(score/3) x 10000, int16
// The trainer turns losses into a policy with a temperature, and can blend the search value with
// the game result.
// ---------------------------------------------------------------------------

export const PLANE_BYTES = INPUT_SIZE / 8; // 152
export const MAX_POLICY = 32;
export const RECORD_SIZE = PLANE_BYTES + 2 + MAX_POLICY * 4; // 282
export const FORMAT = 'brainrot-v1';
export const RECORD_SIZE_V2 = RECORD_SIZE + 2; // 284
export const FORMAT_V2 = 'brainrot-v2';

const planes = new Float32Array(INPUT_SIZE);

/** Append one record. `policy` is (moveIndex, weight) pairs; only the top 32 are kept. */
export function writeRecord(out: Uint8Array, offset: number, state: GameState, value: -1 | 0 | 1, policy: [number, number][]) {
  out.set(packBits(encodeState(state, planes)), offset);
  const view = new DataView(out.buffer, out.byteOffset + offset, RECORD_SIZE);
  view.setInt8(PLANE_BYTES, value);
  const top = [...policy].sort((a, b) => b[1] - a[1]).slice(0, MAX_POLICY);
  view.setUint8(PLANE_BYTES + 1, top.length);
  top.forEach(([idx, w], i) => {
    view.setUint16(PLANE_BYTES + 2 + i * 4, idx, true);
    view.setUint16(PLANE_BYTES + 4 + i * 4, Math.min(65535, Math.round(w)), true);
  });
}

/** Append one brainrot-v2 record: `losses` are (moveIndex, points worse than the best), `search` in [-1, 1]. */
export function writeRecordV2(out: Uint8Array, offset: number, state: GameState, result: -1 | 0 | 1, losses: [number, number][], search: number) {
  // keep the 32 best moves
  const top = [...losses].sort((a, b) => a[1] - b[1]).slice(0, MAX_POLICY);
  out.set(packBits(encodeState(state, planes)), offset);
  const view = new DataView(out.buffer, out.byteOffset + offset, RECORD_SIZE_V2);
  view.setInt8(PLANE_BYTES, result);
  view.setUint8(PLANE_BYTES + 1, top.length);
  top.forEach(([idx, loss], i) => {
    view.setUint16(PLANE_BYTES + 2 + i * 4, idx, true);
    view.setUint16(PLANE_BYTES + 4 + i * 4, Math.min(65535, Math.max(0, Math.round(loss * 1000))), true);
  });
  view.setInt16(RECORD_SIZE, Math.round(Math.max(-1, Math.min(1, search)) * 10000), true);
}

export const policyIndex = (state: GameState, move: { from: number; to: number }) => moveIndex(move, state.turn === 'b');

/** Appends records to numbered part files in a directory, with a meta.json alongside. */
export class RecordWriter {
  private part = 0;
  private inPart = 0;
  private fd: number | null = null;
  count = 0;
  constructor(private dir: string, private meta: Record<string, unknown>, private perPart = 200_000,
    private recordSize = RECORD_SIZE, private format = FORMAT) {
    fs.mkdirSync(dir, { recursive: true });
  }
  write(records: Uint8Array) {
    for (let off = 0; off < records.length; off += this.recordSize) {
      if (this.fd === null || this.inPart >= this.perPart) {
        if (this.fd !== null) fs.closeSync(this.fd);
        this.fd = fs.openSync(path.join(this.dir, `part-${String(this.part++).padStart(4, '0')}.bin`), 'w');
        this.inPart = 0;
      }
      fs.writeSync(this.fd, records, off, this.recordSize);
      this.inPart++;
      this.count++;
    }
  }
  /** Write meta.json for what is on disk so far: the data stays usable if the run is cut off. */
  checkpoint(extra: Record<string, unknown> = {}) {
    if (this.fd !== null) fs.fsyncSync(this.fd);
    const tmp = path.join(this.dir, 'meta.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(
      { format: this.format, recordSize: this.recordSize, records: this.count, ...this.meta, ...extra }, null, 2));
    fs.renameSync(tmp, path.join(this.dir, 'meta.json'));
  }
  close(extra: Record<string, unknown> = {}) {
    this.checkpoint(extra);
    if (this.fd !== null) fs.closeSync(this.fd);
    this.fd = null;
  }
}

// A deterministic nonogram solver: exact line solving by forward/backward DP,
// propagation to a fixed point, then depth-first search branching on the line
// with the fewest valid placements (a whole line fixed per branch). No clock,
// no randomness, no environment: the search is budgeted purely by work
// (line solves), so two runs on one set write the same bytes.
//
// Grid cells: 0 unknown, 1 filled, 2 empty. Clues: one array of block
// lengths per row (top to bottom) and per column (left to right); an empty
// line's clue is [].

export const UNKNOWN = 0;
export const FILLED = 1;
export const EMPTY = 2;

// ---------------------------------------------------------------- line DP
// solveLine(line, clue, out): every cell the line's arrangements agree on.
// Answers false when no arrangement of the blocks fits the known cells.
// `line` and `out` are Int8Array of the line's length; `clue` its blocks.
// out[c] is FILLED, EMPTY or UNKNOWN (unknown when arrangements disagree).

// Scratch buffers, sized once for the longest line this puzzle has. solveLine
// is never re-entered, so one shared scratch is safe.
let prefF = null;
let prefE = null;
let fwd = null;
let bwd = null;
let canEmptyScratch = null;
let fillMarkScratch = null;

function ensureScratch(L, k) {
  const need = (k + 1) * (L + 2) + 16;
  if (fwd && fwd.length >= need && prefF.length >= L + 2 && canEmptyScratch.length >= L) return;
  prefF = new Int32Array(L + 2);
  prefE = new Int32Array(L + 2);
  fwd = new Uint8Array(need);
  bwd = new Uint8Array(need);
  canEmptyScratch = new Uint8Array(L + 2);
  fillMarkScratch = new Int32Array(L + 2);
}

export function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  ensureScratch(L, k);
  const W1 = L + 1;
  const W2 = L + 2;
  // The tables' boundary cells (fwd[j][0] and bwd[j][L] for j < k) are
  // never written by the recurrences below, so the reused scratch must be
  // cleared first or stale values leak in as false placements.
  fwd.fill(0);
  bwd.fill(0);
  prefF[0] = 0;
  prefE[0] = 0;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;

  // fwd[j * W1 + i]: blocks 0..j-1 fit in [0, i).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          ok = j === 1 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  // bwd[j * W2 + i]: blocks j..k-1 fit in [i, L).
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          ok = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  // A cell may be empty when some split leaves it out; filled when some
  // block's placement covers it. Placements are checked against the same
  // forward/backward tables, so they agree with the known cells. A
  // difference array marks covered cells in O(1) per placement.
  const canEmpty = canEmptyScratch;
  const fillMark = fillMarkScratch;
  fillMark.fill(0, 0, L + 1);
  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ------------------------------------------------------- placement listing
// All placements of a line's blocks consistent with its known cells, as
// arrays of block start positions. Answers null when more than `cap`
// placements exist (the caller only needs "few" vs "many").

export function linePlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const starts = [];
  const out = [];
  let over = false;
  const rec = (j, pos) => {
    if (over) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(starts.slice());
      if (out.length > cap) over = true;
      return;
    }
    const len = clue[j];
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      let bad = false;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) { bad = true; break; }
      }
      if (bad) break; // a filled cell left uncovered stays uncovered for larger s
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) { bad = true; break; }
      }
      if (bad) continue;
      starts.push(s);
      rec(j + 1, s + len + 1);
      starts.pop();
      if (over) return;
    }
  };
  rec(0, 0);
  return over ? null : out;
}

// ------------------------------------------------------------ propagation
// Line solving to a fixed point on `grid` (changed in place), starting from
// the dirty lines given (all of them when null). Counts line solves in
// ctx.work and stops with 'stuck' past ctx.budget. Row/column scratch is
// shared: propagate is never re-entered.
let propRowBuf = null;
let propRowOut = null;
let propColBuf = null;
let propColOut = null;

export function propagate(puzzle, grid, ctx, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  if (!propRowBuf || propRowBuf.length < Math.max(W, H)) {
    propRowBuf = new Int8Array(Math.max(W, H));
    propRowOut = new Int8Array(Math.max(W, H));
    propColBuf = new Int8Array(Math.max(W, H));
    propColOut = new Int8Array(Math.max(W, H));
  }
  const rowBuf = propRowBuf.subarray(0, W);
  const rowOut = propRowOut.subarray(0, W);
  const colBuf = propColBuf.subarray(0, H);
  const colOut = propColOut.subarray(0, H);
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++ctx.work > ctx.budget) return { status: 'stuck' };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction' };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++ctx.work > ctx.budget) return { status: 'stuck' };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction' };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck' };
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction' };
}

/** Whether a grid with no unknown cell satisfies every clue. */
export function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) if (!same(lineClue(Array.from({ length: H }, (_, yy) => grid[yy * W + x])), cols[x])) return false;
  return true;
}

/** The clues of a line of cells (FILLED or not). */
export function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

// ------------------------------------------------------- line marginals
// lineMarginals(line, clue, out): for each cell, the fraction of the line's
// consistent placements that fill it, by counting placements with the same
// forward/backward DP solveLine uses (doubles: the counts stay far below
// 1e308). A cell at 0 or 1 is forced — solveLine would already have set it —
// so at a fixed point every marginal is strictly inside (0, 1). The most
// certain cell (marginal nearest 0 or 1) is the best cell to branch on:
// its likely value agrees with nearly every placement of its line.
let margFwd = null;
let margBwd = null;
let margPrefF = null;
let margPrefE = null;

export function lineMarginals(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const need = (k + 1) * (L + 2) + 16;
  if (!margFwd || margFwd.length < need) {
    margFwd = new Float64Array(need);
    margBwd = new Float64Array(need);
    margPrefF = new Int32Array(L + 2);
    margPrefE = new Int32Array(L + 2);
  }
  margFwd.fill(0);
  margBwd.fill(0);
  margPrefF[0] = 0;
  margPrefE[0] = 0;
  for (let i = 0; i < L; i++) {
    margPrefF[i + 1] = margPrefF[i] + (line[i] === FILLED ? 1 : 0);
    margPrefE[i + 1] = margPrefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => margPrefF[b] - margPrefF[a] === 0;
  const noEmpty = (a, b) => margPrefE[b] - margPrefE[a] === 0;
  for (let i = 0; i <= L; i++) margFwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let v = line[i - 1] !== FILLED ? margFwd[base + i - 1] : 0;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        v += j === 1 ? margFwd[s] : s >= 1 && line[s - 1] !== FILLED ? margFwd[prev + s - 1] : 0;
      }
      margFwd[base + i] = v;
    }
  }
  const total = margFwd[k * W1 + L];
  if (total <= 0) return false;
  for (let i = 0; i <= L; i++) margBwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let v = line[i] !== FILLED ? margBwd[base + i + 1] : 0;
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        v += j === k - 1 ? margBwd[k * W2 + e] : e < L && line[e] !== FILLED ? margBwd[next + e + 1] : 0;
      }
      margBwd[base + i] = v;
    }
  }
  for (let c = 0; c < L; c++) out[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? margFwd[s] : s >= 1 && line[s - 1] !== FILLED ? margFwd[j * W1 + s - 1] : 0;
      if (left === 0) continue;
      const e = s + len;
      const right = j === k - 1 ? margBwd[k * W2 + e] : e < L && line[e] !== FILLED ? margBwd[(j + 1) * W2 + e + 1] : 0;
      if (right === 0) continue;
      const w = (left * right) / total;
      for (let c = s; c < e; c++) out[c] += w;
    }
  }
  return true;
}

// The unknown cell whose line marginal is nearest 0 or 1, over the lines
// with the fewest unknowns: {cell, likely} with likely FILLED or EMPTY.
function branchCellMarginal(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: true, index: y, n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: false, index: x, n });
  }
  lines.sort((a, b) => a.n - b.n);
  const lineBuf = new Int8Array(Math.max(W, H));
  const marg = new Float64Array(Math.max(W, H));
  let best = null; // {cell, likely, certainty}
  for (let li = 0; li < Math.min(lines.length, 8); li++) {
    const cand = lines[li];
    const len = cand.isRow ? W : H;
    const clue = cand.isRow ? rows[cand.index] : cols[cand.index];
    for (let i = 0; i < len; i++) {
      lineBuf[i] = cand.isRow ? grid[cand.index * W + i] : grid[i * W + cand.index];
    }
    if (!lineMarginals(lineBuf.subarray(0, len), clue, marg)) continue;
    for (let i = 0; i < len; i++) {
      if (lineBuf[i] !== UNKNOWN) continue;
      const m = marg[i];
      const certainty = Math.abs(m - 0.5);
      if (!best || certainty > best.certainty) {
        best = {
          cell: cand.isRow ? cand.index * W + i : i * W + cand.index,
          likely: m > 0.5 ? FILLED : EMPTY,
          certainty,
        };
      }
    }
  }
  return best;
}

// ------------------------------------------------------------------ search
const PLACEMENT_CAP = 48;

// One trial: the grid with one cell set, propagated from that cell's row and
// column only. Answers the trial grid and its status.
function trial(puzzle, grid, cell, value, ctx) {
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(puzzle.height);
  const dc = new Uint8Array(puzzle.width);
  dr[(cell / puzzle.width) | 0] = 1;
  dc[cell % puzzle.width] = 1;
  const r = propagate(puzzle, g, ctx, dr, dc);
  return { grid: g, status: r.status };
}

/**
 * Targeted probing on `grid` (changed in place), which the caller has
 * already propagated to a fixed point: for each given unknown cell, try it
 * filled and empty; a value that contradicts is ruled out (the other is
 * set), and cells both trials agree on are set. Repeats until a pass moves
 * nothing. {status} is 'solved', 'stuck' or 'contradiction'. Probing is the
 * step that squeezes a grid line solving alone cannot move: a single cell's
 * trial often cascades through the crossing lines.
 *
 * A probe call with a separate work context (`pctx`) so probing never eats
 * the search budget: the caller sets pctx.budget to the probing allowance.
 * probeCapped runs a probe with a per-call work cap by lowering ctx.budget
 * for the call and restoring it after.
 */
export function probeCapped(puzzle, grid, ctx, cells, cap) {
  const saved = ctx.budget;
  ctx.budget = Math.min(ctx.budget, ctx.work + cap);
  const r = probeCells(puzzle, grid, ctx, cells);
  ctx.budget = saved;
  return r;
}

export function probeCells(puzzle, grid, ctx, cells) {
  const { width: W, height: H } = puzzle;
  for (let moved = true; moved; ) {
    moved = false;
    for (const cell of cells) {
      if (grid[cell] !== UNKNOWN || ctx.work > ctx.budget) continue;
      const a = trial(puzzle, grid, cell, FILLED, ctx);
      if (ctx.work > ctx.budget) return { status: 'stuck' };
      if (a.status === 'solved') { grid.set(a.grid); return { status: 'solved' }; }
      const b = trial(puzzle, grid, cell, EMPTY, ctx);
      if (ctx.work > ctx.budget) return { status: 'stuck' };
      if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return { status: 'solved' }; }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction' };
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            dr[(i / W) | 0] = 1;
            dc[i % W] = 1;
            changed = true;
          }
        }
        if (changed) {
          const r = propagate(puzzle, grid, ctx, dr, dc);
          if (r.status !== 'stuck') return r;
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck' };
}

// The unknown cells of the lines with the fewest unknowns (at most `max`
// cells): the most informative cells to probe.
export function probeTargets(puzzle, grid, max) {
  const { width: W, height: H } = puzzle;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: true, index: y, n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: false, index: x, n });
  }
  lines.sort((a, b) => a.n - b.n);
  const cells = [];
  for (const line of lines) {
    if (cells.length >= max) break;
    const len = line.isRow ? W : H;
    for (let i = 0; i < len && cells.length < max; i++) {
      const cell = line.isRow ? line.index * W + i : i * W + line.index;
      if (grid[cell] === UNKNOWN) cells.push(cell);
    }
  }
  return cells;
}

function chooseBranch(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const lineBuf = new Int8Array(Math.max(W, H));
  // Undecided lines, cheapest first: a line with few unknown cells is the
  // most likely to have few placements. Enumerate placements for them in
  // that order and take the first with 2..PLACEMENT_CAP placements; checking
  // every line at every node costs more than the branching is worth.
  const candidates = [];
  for (let y = 0; y < H; y++) {
    let unknown = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) unknown++;
    if (unknown > 0) candidates.push({ isRow: true, index: y, unknown });
  }
  for (let x = 0; x < W; x++) {
    let unknown = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) unknown++;
    if (unknown > 0) candidates.push({ isRow: false, index: x, unknown });
  }
  candidates.sort((a, b) => a.unknown - b.unknown);
  for (let c = 0; c < Math.min(candidates.length, 8); c++) {
    const cand = candidates[c];
    const len = cand.isRow ? W : H;
    const clue = cand.isRow ? rows[cand.index] : cols[cand.index];
    for (let i = 0; i < len; i++) {
      lineBuf[i] = cand.isRow ? grid[cand.index * W + i] : grid[i * W + cand.index];
    }
    const placements = linePlacements(lineBuf.subarray(0, len), clue, PLACEMENT_CAP);
    if (placements && placements.length >= 2) {
      return { isRow: cand.isRow, index: cand.index, placements };
    }
  }
  return null;
}

function applyPlacement(grid, puzzle, branch, placement) {
  const { width: W, height: H } = puzzle;
  const clue = branch.isRow ? puzzle.rows[branch.index] : puzzle.cols[branch.index];
  const len = branch.isRow ? W : H;
  const filled = new Uint8Array(len);
  placement.forEach((s, j) => {
    for (let i = s; i < s + clue[j]; i++) filled[i] = 1;
  });
  // The perpendicular lines whose one cell in this line changed.
  const changed = [];
  for (let i = 0; i < len; i++) {
    const cell = branch.isRow ? branch.index * W + i : i * W + branch.index;
    if (grid[cell] === UNKNOWN) {
      grid[cell] = filled[i] ? FILLED : EMPTY;
      changed.push(i);
    }
  }
  return changed;
}

// One placement-probe round on `g` (already propagated): take the branch
// line, trial every placement with propagation, drop the ones that
// contradict, and intersect the survivors — cells every surviving placement
// agrees on are forced without branching. Returns:
//   { status: 'solved' } (g is the solution) or { status: 'contradiction' },
//   { status: 'stuck', forced: true } when exactly one placement survived
//     (g now holds it; the caller loops instead of branching),
//   { status: 'stuck', branch, placements } with the surviving placements
//     to branch on (g updated with the intersected cells, re-propagated),
//   { status: 'stuck', branch: null } when no line can be probed.
function placementProbe(puzzle, g, ctx) {
  const { width: W, height: H } = puzzle;
  const branch = chooseBranch(puzzle, g);
  if (!branch) return { status: 'stuck', branch: null, placements: null };
  const survivors = []; // { placement }
  for (const placement of branch.placements) {
    const g2 = g.slice();
    const changed = applyPlacement(g2, puzzle, branch, placement);
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    for (const i of changed) {
      if (branch.isRow) dc[i] = 1; else dr[i] = 1;
    }
    const r = propagate(puzzle, g2, ctx, dr, dc);
    if (ctx.work > ctx.budget) return { status: 'stuck', branch, placements: null, overBudget: true };
    if (r.status === 'contradiction') continue;
    if (r.status === 'solved') { g.set(g2); return { status: 'solved' }; }
    survivors.push({ placement, grid: g2 });
  }
  if (survivors.length === 0) return { status: 'contradiction' };
  if (survivors.length === 1) {
    g.set(survivors[0].grid);
    return { status: 'stuck', branch, placements: null, forced: true };
  }
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  let changedAny = false;
  for (let i = 0; i < g.length; i++) {
    if (g[i] !== UNKNOWN) continue;
    const v = survivors[0].grid[i];
    if (v === UNKNOWN) continue;
    let all = true;
    for (let s = 1; s < survivors.length; s++) {
      if (survivors[s].grid[i] !== v) { all = false; break; }
    }
    if (all) {
      g[i] = v;
      dr[(i / W) | 0] = 1;
      dc[i % W] = 1;
      changedAny = true;
    }
  }
  if (changedAny) {
    const r = propagate(puzzle, g, ctx, dr, dc);
    if (r.status === 'solved') return { status: 'solved' };
    if (r.status === 'contradiction') return { status: 'contradiction' };
    if (ctx.work > ctx.budget) return { status: 'stuck', branch, placements: null, overBudget: true };
  }
  return { status: 'stuck', branch, placements: survivors.map((s) => s.placement), forced: false };
}

/**
 * Depth-first search for one solution. `ctx` carries {work, budget} in line
 * solves; the search stops when the budget is spent. `dirtyRows` /
 * `dirtyCols` are the lines the caller's last change touched (all of them
 * when null); the grid is already propagated up to those lines. Answers the
 * solved grid or null (contradiction, budget spent, or no solution under the
 * budget).
 */
export function search(puzzle, grid, ctx, dirtyRows = null, dirtyCols = null, depth = 0) {
  const g = grid.slice();
  ctx.nodes = (ctx.nodes ?? 0) + 1;
  const r = propagate(puzzle, g, ctx, dirtyRows, dirtyCols);
  if (ctx.work > ctx.budget) return null;
  if (r.status === 'contradiction') return null;
  if (r.status === 'solved') return g;
  for (;;) {
    // Near the top of the tree, probe the most constrained cells before
    // branching: a trial that contradicts settles its cell outright, and the
    // cells both trials agree on are free. When root probing proved
    // productive for this puzzle (ctx.probeWorks), probe every unknown cell
    // at shallow depth, work-capped per call; deeper nodes, and puzzles
    // where probing settles nothing, keep the cheap 24-cell probe.
    if (depth <= 2 && ctx.probeWorks) {
      const pr = probeCapped(puzzle, g, ctx, probeTargets(puzzle, g, 100000), 12000);
      if (ctx.work > ctx.budget) return null;
      if (pr.status === 'contradiction') return null;
      if (pr.status === 'solved') return g;
    } else if (depth <= 3) {
      const pr = probeCells(puzzle, g, ctx, probeTargets(puzzle, g, 24));
      if (ctx.work > ctx.budget) return null;
      if (pr.status === 'contradiction') return null;
      if (pr.status === 'solved') return g;
    }
    const pp = placementProbe(puzzle, g, ctx);
    if (ctx.work > ctx.budget) return null;
    if (pp.status === 'solved') return g;
    if (pp.status === 'contradiction') return null;
    if (pp.forced) continue; // one placement was forced; loop and probe again
    if (!pp.branch) {
      // No line has few enough placements to branch on: branch on the
      // unknown cell whose line marginal is most certain, likely value first.
      const pick = branchCellMarginal(puzzle, g);
      if (!pick) return null;
      for (const v of [pick.likely, pick.likely === FILLED ? EMPTY : FILLED]) {
        const g2 = g.slice();
        g2[pick.cell] = v;
        const dr = new Uint8Array(puzzle.height);
        const dc = new Uint8Array(puzzle.width);
        dr[(pick.cell / puzzle.width) | 0] = 1;
        dc[pick.cell % puzzle.width] = 1;
        const res = search(puzzle, g2, ctx, dr, dc, depth + 1);
        if (res) return res;
        if (ctx.work > ctx.budget) return null;
      }
      return null;
    }
    const { width: W, height: H } = puzzle;
    for (const placement of pp.placements) {
      const g2 = g.slice();
      const changed = applyPlacement(g2, puzzle, pp.branch, placement);
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      for (const i of changed) {
        if (pp.branch.isRow) dc[i] = 1; else dr[i] = 1;
      }
      const res = search(puzzle, g2, ctx, dr, dc, depth + 1);
      if (res) return res;
      if (ctx.work > ctx.budget) return null;
    }
    return null;
  }
}

// ------------------------------------------------------------- entry point
// Solve one puzzle: propagate first, then search. The returned grid is a
// solution when `solved` is true; otherwise the best partial grid reached
// (unknown cells are written as empty by the caller).

export function solvePuzzle(puzzle, budget, probeBudget = 0) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const ctx = { work: 0, budget, nodes: 0, probeWorks: false };
  const first = propagate(puzzle, grid, ctx);
  if (first.status === 'solved') return { grid, solved: true, work: ctx.work, nodes: ctx.nodes };
  if (first.status === 'contradiction' || ctx.work > ctx.budget) return { grid, solved: false, work: ctx.work, nodes: ctx.nodes };
  // Root probing. Two regimes, by size:
  // - Small and mid puzzles (<=2600 cells): run the full probe outright.
  //   The sample gate is unreliable here: a 150-cell sample can settle 0
  //   while the full probe settles nearly everything (gen1 i006: sample 0,
  //   full probe 1951 -> 22 unknowns, then DFS solves in 4 nodes). The
  //   full probe costs tens of thousands of line solves, but on its own
  //   work context it never eats the search budget.
  // - Large puzzles (>2600 cells): a full probe costs tens of thousands of
  //   line solves for one cell, so gate it on a cheap 150-cell sample and
  //   skip it when the sample settles nothing (the 60-70 tier).
  // When probing proved productive (ctx.probeWorks), the search also probes
  // every unknown cell at shallow depth, work-capped per call.
  const countUnknown = () => {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
    return n;
  };
  if (probeBudget > 0) {
    const pctx = { work: 0, budget: probeBudget };
    const cells = puzzle.width * puzzle.height;
    if (cells <= 2600) {
      const full = probeCells(puzzle, grid, pctx, probeTargets(puzzle, grid, 100000));
      if (full.status === 'solved') return { grid, solved: true, work: ctx.work, probeWork: pctx.work, nodes: ctx.nodes };
      if (full.status === 'contradiction') return { grid, solved: false, work: ctx.work, probeWork: pctx.work, nodes: ctx.nodes };
      ctx.probeWorks = true;
    } else {
      const before = countUnknown();
      const gate = probeCells(puzzle, grid, pctx, probeTargets(puzzle, grid, 150));
      if (gate.status === 'solved') return { grid, solved: true, work: ctx.work, probeWork: pctx.work, nodes: ctx.nodes };
      if (gate.status === 'contradiction') return { grid, solved: false, work: ctx.work, probeWork: pctx.work, nodes: ctx.nodes };
      const settled = before - countUnknown();
      if (settled >= 5) {
        ctx.probeWorks = true;
        const full = probeCells(puzzle, grid, pctx, probeTargets(puzzle, grid, 100000));
        if (full.status === 'solved') return { grid, solved: true, work: ctx.work, probeWork: pctx.work, nodes: ctx.nodes };
        if (full.status === 'contradiction') return { grid, solved: false, work: ctx.work, probeWork: pctx.work, nodes: ctx.nodes };
      }
    }
    ctx.probeWork = pctx.work;
  }
  // The grid is already propagated: the search starts with nothing dirty.
  const found = search(puzzle, grid, ctx, new Uint8Array(puzzle.height), new Uint8Array(puzzle.width));
  if (found) return { grid: found, solved: true, work: ctx.work, probeWork: ctx.probeWork ?? 0, nodes: ctx.nodes };
  return { grid, solved: false, work: ctx.work, probeWork: ctx.probeWork ?? 0, nodes: ctx.nodes };
}

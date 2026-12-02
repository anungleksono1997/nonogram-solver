// Nonogram solver: one program answers a set of 10 nonogram instances.
// Reads /input/<id>/puzzle.txt (MAKEFUN_INPUT_DIR outside a container) and
// writes /output/<id>/solution.txt (MAKEFUN_OUTPUT_DIR outside a container):
// one line per row, '#' filled, '.' empty, a newline after each line.
// Every instance gets a formatted answer even when unsolved, so the entry
// stays valid; the search is budgeted by work (line solves), never by the
// clock, so two runs write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FILLED, solvePuzzle } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budget per puzzle, in line solves: the whole set must fit a 60s wall
// on one CPU, and the budget is the same on every run, so the output is
// deterministic. Larger puzzles get more work. The caps are deliberately
// tight: a puzzle the search cannot crack burns its budget and moves on,
// instead of eating the whole set's wall. (Measured here: ~35us a line
// solve inside the search, so the worst case over a set is ~30s.)
// The second number is the probing allowance, on its own work context: the
// 40-50 tier needs a full root probe (tens of thousands of line solves) to
// settle, while the 60-70 tier's probe gate settles nothing and skips it.
const BUDGET = (cells) =>
  cells <= 900 ? [40000, 30000] : cells <= 2600 ? [80000, 150000] : [80000, 40000];

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const [searchBudget, probeBudget] = BUDGET(puzzle.width * puzzle.height);
  const { grid } = solvePuzzle(puzzle, searchBudget, probeBudget);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}

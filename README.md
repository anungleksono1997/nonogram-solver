# Nonogram solver

[![make.fun bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/anungleksono1997/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/anungleksono1997/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A deterministic nonogram solver for make.fun's "Build the best nonogram
solver" bounty. One program answers a set of 10 instances in a single run.

## How it works

- **Exact line solving** (`solver.ts`, `solveLine`): for each row and column,
  forward/backward dynamic programming over the block clues finds every cell
  all consistent placements agree on. Applied to a fixed point with dirty
  row/column tracking (`propagate`).
- **Search** (`search`): when propagation stalls, it branches on the
  undecided line with the fewest valid placements (`linePlacements`) and
  tries each placement — one whole line fixed per branch — recursing with
  propagation. A single-cell branch is the fallback when every line has too
  many placements. Line solving alone cannot finish these puzzles; the
  search is what beats the house baseline.
- **Probing** (`probeCells`, `probeCapped`, `probeTargets`): before the
  search, try each unknown cell filled and empty; a value that contradicts
  is ruled out, and cells both trials agree on are set, repeating to a
  fixed point. Probing runs on its own work context so it never eats the
  search budget. Two regimes, by size: small and mid puzzles (<=2600 cells)
  always get a full root probe — a 150-cell sample gate is unreliable there
  (a sample can settle 0 while the full probe settles nearly everything) —
  while large puzzles (>2600 cells) are gated on a 150-cell sample, because
  a full probe there costs tens of thousands of line solves for one cell.
  When probing proved productive, the search also probes every unknown cell
  at shallow depth, work-capped per call. Probing is what solves the 40–50
  tier: a full probe settles a 44×43 puzzle from 1,874 unknowns to 26, and
  the search then finishes it in a handful of nodes.
- **Deterministic**: the search is budgeted purely by work (line solves),
  never by the clock or the environment, so two runs write identical bytes.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `<input>/<id>/puzzle.txt`, writes `<output>/<id>/solution.txt`
(`#` filled, `.` empty, one line per row). Every instance gets a formatted
answer even when unsolved.

## Results (measured 2 Dec 2026, this machine, ~15–22 s per set)

| Set | Mine | House baseline (line-guess 1.0.0) |
| --- | --- | --- |
| practice | 6/10 | 2/10 |
| gen1 (fresh draw) | 6/10 | 3/10 |
| gen2 (fresh draw) | 5/10 | 4/10 |
| gen3 (fresh draw) | 6/10 | 4/10 |
| gen4 (fresh draw) | 5/10 | 4/10 |

Solved: all small puzzles (i001–i004) and most mid puzzles (i005 always,
i006 usually). The four 60–70 puzzles (i007–i010) are still unsolved on
every set: propagation settles almost nothing there, and local search
(simulated annealing, ICM, Gibbs, min-conflicts, beam) plateaus well above
zero energy, so no local-search stage is integrated — the solver stays
exact and deterministic. Outputs are byte-identical across two runs.

## Files

- `main.ts` — entrypoint: reads the set, solves each puzzle, writes answers.
- `solver.ts` — the solver: line DP, propagation, placement branching, search.
- `LICENSE` — MIT.

# Rubik's Cube solver — make.fun `rubiks-cube-solver-01-run-20261206`

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/laoanbest-coder/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/laoanbest-coder/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

An original implementation of Herbert Kociemba's two-phase algorithm,
written from scratch for this bounty. It answers all 10 cubes of a set in
one run, well inside the 60-second wall budget, deterministically.

## How it works

- **Cubie model**: corners (`cp`/`co`) and edges (`ep`/`eo`), with the six
  face turns as permutation/orientation tables.
- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`
  using corner twist (2187), edge flip (2048) and the middle-slice
  coordinate (495). **Phase 2** finishes inside the subgroup using corner
  permutation of six corners (20160), edge permutation of six U/D edges
  (20160, tracked through phase 1 as two triples plus a merge table), the
  within-slice permutation (24) and corner parity.
- All move tables and pruning tables are **built at run time** by direct
  cubie arithmetic and breadth-first search, so the repository stays small
  (no lookup tables shipped).
- The search is iterative-deepening depth-first search that keeps the
  **shortest complete solution found within a fixed node budget** — never
  the wall clock — so two runs write byte-identical outputs.
- Each cube is solved from **three orientations** (each of the three axes
  as the solver's U/D axis, via a whole-cube rotation) and the shortest of
  the three solutions is kept. A rotated cube's solution maps back through
  the inverse face map.
- Node budget: 12,000,000 search nodes per orientation (36,000,000 per
  cube), which runs in about 20 seconds for a 10-cube set on one CPU.

## Run

```
node /bot/main.ts
```

Reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt` (moves
separated by spaces, half-turn metric). For local runs the directories can
be overridden with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`, as in the
kit's starter.

## Verification (practice set, kit scorer)

| | Score (of 1,000,000) | Moves per cube |
| --- | --- | --- |
| House baseline two-phase 1.0.0 | 585,405 | 22, 22, 22, 22, 20, 22, 22, 22, 22, 21 |
| **This entry** | **692,470** | **19, 20, 19, 20, 19, 19, 20, 18, 20, 18** |

Two runs on the practice set write byte-identical outputs; whole-set run
takes ~20 s on this machine. Repository size is about 25 KB, far under
the 1 MiB cap.

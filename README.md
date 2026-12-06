# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/dineroqu/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/dineroqu/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver in a single file. One run answers all 10 cubes of a set
in the half-turn metric, as short as it can, inside one 60-second wall budget.

## How it works

The solver is Herbert Kociemba's two-phase algorithm, implemented from scratch
in `main.ts` (Node 22, standard library only, no network, no clock):

- **Phase 1** drives the cube into the subgroup G1 (corners twisted right,
  edges flipped right, UD-slice edges in their slice) using the coordinates
  twist (3^7), flip (2^11) and slice (C(12,4)).
- **Phase 2** solves inside G1 using corner permutation (8!), U/D-edge
  permutation (8!) and slice permutation (4!), with only U/D quarter turns
  and R/L/F/B half turns.
- **Pruning tables** for both phases are built at startup by breadth-first
  search (max depths 9 / 9 / 9 / 14 / 12), and both phases search by
  iterative-deepening DFS with same-face and opposite-face move ordering.
- **Three axes**: the same search runs with the UD, FB and LR axes as the
  phase-1 axis (whole-cube rotations + colour relabelling), and the shortest
  verified solution wins. The FB/LR axes alone are worth about +33,000 points
  on the practice set over the UD axis alone.
- **Determinism**: the search is budgeted by a fixed node count
  (150,000,000 nodes for the whole run), never by the clock, so two runs are
  byte-identical. Every solution is verified by replaying it on the scrambled
  cube before it is written out, and adjacent same-face moves are merged
  across the phase boundary.

## Practice score

| | |
|---|---|
| Practice set score | **697,332 / 1,000,000** |
| House baseline (two-phase 1.0.0) | 564,967 |
| Per-cube move counts | 19, 20, 19, 20, 19, 19, 20, 18, 19, 18 |
| All 10 cubes solved | yes |
| Wall time (this machine) | 15.6 s and 17.0 s on two runs, of the 60 s budget |
| Deterministic | yes — two runs byte-identical |

The scored set is drawn after entries close from fresh scrambles, so the
practice score is a guide, not a promise. On ten fresh random 16–18 move
scrambles the solver averaged 18.7 moves (17–20), all verified, in 16.2 s.

## How to run

```sh
# On the practice set, exactly as the kit grades it:
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

# Score the outputs with the kit's scorer:
MAKEFUN_OUTPUT_DIR=out \
MAKEFUN_REFERENCE_DIR=practice/reference \
MAKEFUN_SCORES_DIR=scores \
node program/scorer/score.ts
```

`main.ts` reads `/input/<id>/cube.txt` for `i001`–`i010` (54-letter facelet
strings, Kociemba order U,R,F,D,L,B) and writes
`/output/<id>/solution.txt` for each, creating the output directories itself.
It needs nothing but Node 22 and the files in this repository.

## Files

- `main.ts` — the whole solver (cube model, coordinates, move and pruning
  tables, three-axis two-phase search, driver).
- `LICENSE` — MIT.

## Licence

MIT. See `LICENSE`.

// Rubik's Cube solver — an original implementation of Herbert Kociemba's
// two-phase algorithm, written from scratch for the make.fun bounty
// rubiks-cube-solver-01-run-20261206. No code is copied from any existing
// solver; the algorithm itself (coordinates, move tables, pruning tables,
// two-phase search) is Kociemba's published method, re-derived here.
//
// How it works:
//   Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> using
//   the coordinates corner twist (2187), edge flip (2048) and the slice
//   (495: which positions hold the four middle-slice edges).
//   Phase 2 finishes inside that subgroup using corner permutation of six
//   corners (20160), edge permutation of six U/D edges (20160), the
//   within-slice permutation of the four slice edges (24) and corner parity.
//   All move and pruning tables are built at run time by direct cubie
//   arithmetic and breadth-first search, so the repository stays small.
//   The search is iterative-deepening depth-first search that keeps the
//   shortest complete solution found within a fixed NODE budget per cube
//   (never the wall clock), so two runs write byte-identical outputs.
//
// Run: node /bot/main.ts  (reads /input/<id>/cube.txt, writes
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories, as in the kit's starter, for local runs.)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cubies
// Corners 0..7: URF UFL ULB UBR DFR DLF DBL DRB
// Edges   0..11: UR UF UL UB DR DF DL DB FR FL BL BR
// A state is { cp, co, ep, eo }; cp[i] is the cubie at position i.

const FACES = 'URFDLB';

// The six quarter turns, as cubie permutations and orientation deltas.
// cp[to] = the cubie that moves into position `to` (and likewise ep);
// co[to] / eo[to] is added (mod 3 / mod 2) to that cubie's orientation.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const solvedState = () => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// Applies one quarter turn of face f (0..5) to state s, in place.
function turnFace(s, f) {
  const m = BASIC[f];
  const cp = s.cp, co = s.co, ep = s.ep, eo = s.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[m.cp[i]]; nco[i] = (co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[m.ep[i]]; neo[i] = (eo[m.ep[i]] + m.eo[i]) % 2; }
  s.cp = ncp; s.co = nco; s.ep = nep; s.eo = neo;
}

// Applies move number m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
function applyMove(s, m) {
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(s, (m / 3) | 0);
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------- facelet strings
// Facelet index = face*9 + position (row-major, face seen from outside).
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function stateToFacelets(s) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[CF[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[EF[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

function stateFromFacelets(text) {
  if (typeof text !== 'string' || !/^[URFDLB]{54}$/.test(text)) return null;
  for (let f = 0; f < 6; f++) if (text[9 * f + 4] !== FACES[f]) return null;
  const s = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && text[CF[i][ori]] !== 'U' && text[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const cols = text[CF[i][ori]] + text[CF[i][(ori + 1) % 3]] + text[CF[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(cols);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    s.cp[i] = j;
    s.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = text[EF[i][0]], b = text[EF[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j;
    s.eo[i] = o;
  }
  if (stateToFacelets(s) !== text) return null;
  return s;
}

// Parity (0 even, 1 odd) of the corner permutation.
function cornerParity(cp) {
  let inv = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[i] > cp[j]) inv++;
  return inv % 2;
}

// ------------------------------------------------------------ combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = Array.from({ length: 13 }, (_, n) =>
  Array.from({ length: 13 }, (_, k) => {
    if (k < 0 || k > n) return 0;
    let r = 1;
    for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
    return r;
  }));

// Index of a subset of cubies: combination part (which positions the subset
// occupies) times k! plus the Lehmer rank of the subset's order in those
// positions. The combination rank is 0 when the subset sits in its home
// positions: for a subset whose home is the FIRST k positions (fromEnd
// false) the rank is the colex rank of the positions; for one whose home is
// the LAST k positions (fromEnd true) it is the colex rank of the mirrored
// positions, so the solved state always indexes 0. `inSet` marks the subset.
function subsetIndex(perm, subset, inSet, n, fromEnd) {
  const k = subset.length;
  const pos = [];
  const order = [];
  for (let i = 0; i < n; i++) if (inSet[perm[i]]) { pos.push(i); order.push(perm[i]); }
  let comb = 0;
  if (fromEnd) {
    for (let i = 0; i < k; i++) comb += CNK[n - 1 - pos[k - 1 - i]][i + 1];
  } else {
    for (let i = 0; i < k; i++) comb += CNK[pos[i]][i + 1];
  }
  let rank = 0;
  const avail = subset.slice();
  for (let i = 0; i < k; i++) {
    const j = avail.indexOf(order[i]);
    rank += j * FACT[k - 1 - i];
    avail.splice(j, 1);
  }
  return comb * FACT[k] + rank;
}

function subsetUnindex(idx, subset, inSet, n, fromEnd) {
  const k = subset.length;
  const rank = idx % FACT[k];
  let comb = (idx / FACT[k]) | 0;
  const pos = new Array(k);
  // Unrank the combination (colex, largest position first).
  const unrank = (target) => {
    let p = n - 1;
    for (let i = k - 1; i >= 0; i--) {
      while (CNK[p][i + 1] > comb) p--;
      target[i] = p;
      comb -= CNK[p][i + 1];
      p--;
    }
  };
  if (fromEnd) {
    const mirrored = new Array(k);
    unrank(mirrored);
    for (let i = 0; i < k; i++) pos[k - 1 - i] = n - 1 - mirrored[i];
  } else {
    unrank(pos);
  }
  const order = new Array(k);
  const avail = subset.slice();
  let r = rank;
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const j = (r / f) | 0;
    r -= j * f;
    order[i] = avail[j];
    avail.splice(j, 1);
  }
  const perm = new Array(n).fill(-1);
  for (let i = 0; i < k; i++) perm[pos[i]] = order[i];
  let rest = 0;
  for (let i = 0; i < n; i++) {
    if (perm[i] !== -1) continue;
    while (inSet[rest]) rest++;
    perm[i] = rest++;
  }
  return perm;
}

// Coordinate get/set helpers. Twist/flip read the first 7 / 11 orientations
// (base 3 / base 2 digits); the last cubie's orientation follows from the
// orientation sum. Subset coordinates use subsetIndex above.
const twistGet = (s) => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + s.co[i];
  return v;
};
const twistSet = (s, v) => {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { s.co[i] = v % 3; sum += s.co[i]; v = (v / 3) | 0; }
  s.co[7] = (3 - (sum % 3)) % 3;
};
const flipGet = (s) => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + s.eo[i];
  return v;
};
const flipSet = (s, v) => {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { s.eo[i] = v % 2; sum += s.eo[i]; v = (v / 2) | 0; }
  s.eo[11] = (2 - (sum % 2)) % 2;
};

const SLICE_EDGES = [8, 9, 10, 11];
const SLICE_SET = new Array(12).fill(false);
for (const e of SLICE_EDGES) SLICE_SET[e] = true;
const UD_CORNERS = [0, 1, 2, 3, 4, 5];
const UD_CORNERS_SET = new Array(8).fill(false);
for (const c of UD_CORNERS) UD_CORNERS_SET[c] = true;
const UD_EDGES = [0, 1, 2, 3, 4, 5];
const UD_EDGES_SET = new Array(12).fill(false);
for (const e of UD_EDGES) UD_EDGES_SET[e] = true;
// The six U/D edges split into two triples so the pair can be tracked
// through phase 1 (each triple's index is valid for any cube) and merged
// into the six-edge index once the cube is in the subgroup, where both
// triples sit in positions 0..7 and each index is below 336.
const UL_EDGES = [0, 1, 2];
const UL_EDGES_SET = new Array(12).fill(false);
for (const e of UL_EDGES) UL_EDGES_SET[e] = true;
const DF_EDGES = [3, 4, 5];
const DF_EDGES_SET = new Array(12).fill(false);
for (const e of DF_EDGES) DF_EDGES_SET[e] = true;

const sliceEdgeGet = (s) => subsetIndex(s.ep, SLICE_EDGES, SLICE_SET, 12, true); // 11880
const sliceEdgeSet = (s, v) => { s.ep = subsetUnindex(v, SLICE_EDGES, SLICE_SET, 12, true); };
const corner6Get = (s) => subsetIndex(s.cp, UD_CORNERS, UD_CORNERS_SET, 8, false); // 20160
const corner6Set = (s, v) => { s.cp = subsetUnindex(v, UD_CORNERS, UD_CORNERS_SET, 8, false); };
const edge6Get = (s) => subsetIndex(s.ep, UD_EDGES, UD_EDGES_SET, 12, false); // 20160 in the subgroup
const edge6Set = (s, v) => { s.ep = subsetUnindex(v, UD_EDGES, UD_EDGES_SET, 12, false); };
const edge3aGet = (s) => subsetIndex(s.ep, UL_EDGES, UL_EDGES_SET, 12, false); // 1320
const edge3aSet = (s, v) => { s.ep = subsetUnindex(v, UL_EDGES, UL_EDGES_SET, 12, false); };
const edge3bGet = (s) => subsetIndex(s.ep, DF_EDGES, DF_EDGES_SET, 12, false); // 1320
const edge3bSet = (s, v) => { s.ep = subsetUnindex(v, DF_EDGES, DF_EDGES_SET, 12, false); };

// ------------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_SLICE_EDGE = 11880;
const N_C6 = 20160, N_E6 = 20160, N_SLICE2 = 24, N_E3 = 1320, N_MERGE = 336;

let twistM, flipM, sliceEdgeM, corner6M, edge6M, edge3aM, edge3bM, mergeE6;
let sliceFlipPrune, sliceTwistPrune, phase2EdgePrune, phase2CornerPrune;
let parityFlip; // parityFlip[m] = 1 when move m is an odd corner permutation

// Builds a move table: table[i*18 + m] = the coordinate after move m, found
// by putting a representative state at coordinate i and turning it.
function buildMoveTable(size, setFn, getFn) {
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const fresh = solvedState();
    setFn(fresh, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        turnFace(fresh, f);
        table[i * 18 + f * 3 + p] = getFn(fresh);
      }
      turnFace(fresh, f); // fourth quarter turn restores the representative
    }
  }
  return table;
}

// Breadth-first pruning table: table[i] = moves from i to the solved
// coordinate (0), following `moves`, with `next(i, m)` the transition.
function buildPrune(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  table[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (table[j] === 255) { table[j] = d; queue[tail++] = j; }
    }
  }
  return table;
}

function buildTables() {
  twistM = buildMoveTable(N_TWIST, twistSet, twistGet);
  flipM = buildMoveTable(N_FLIP, flipSet, flipGet);
  sliceEdgeM = buildMoveTable(N_SLICE_EDGE, sliceEdgeSet, sliceEdgeGet);
  corner6M = buildMoveTable(N_C6, corner6Set, corner6Get);
  edge6M = buildMoveTable(N_E6, edge6Set, edge6Get);
  edge3aM = buildMoveTable(N_E3, edge3aSet, edge3aGet);
  edge3bM = buildMoveTable(N_E3, edge3bSet, edge3bGet);

  // Merge the two triple coordinates into the six-edge coordinate. Only
  // pairs whose triples sit in disjoint positions inside 0..7 occur once
  // the cube is in the subgroup; the rest stay -1 and are never looked up.
  mergeE6 = new Int32Array(N_MERGE * N_MERGE).fill(-1);
  for (let x = 0; x < N_MERGE; x++) {
    const pa = subsetUnindex(x, UL_EDGES, UL_EDGES_SET, 12, false);
    for (let y = 0; y < N_MERGE; y++) {
      const pb = subsetUnindex(y, DF_EDGES, DF_EDGES_SET, 12, false);
      const ep = new Array(12).fill(-1);
      let clash = false;
      for (let i = 0; i < 12; i++) {
        const aIn = pa[i] >= 0 && pa[i] <= 2; // x puts an edge of 0,1,2 here
        const bIn = pb[i] >= 3 && pb[i] <= 5; // y puts an edge of 3,4,5 here
        if (aIn && bIn) { clash = true; break; }
        if (aIn) ep[i] = pa[i];
        else if (bIn) ep[i] = pb[i];
      }
      if (clash) continue;
      // Fill the still-empty positions with the remaining edges in order
      // (only the six edges' places matter to edge6Get).
      const used = new Array(12).fill(false);
      for (let i = 0; i < 12; i++) if (ep[i] !== -1) used[ep[i]] = true;
      let next = 0;
      for (let i = 0; i < 12; i++) {
        if (ep[i] !== -1) continue;
        while (used[next]) next++;
        ep[i] = next++;
      }
      const s = solvedState();
      s.ep = ep;
      mergeE6[x * N_MERGE + y] = edge6Get(s);
    }
  }

  // Whether each of the 18 moves flips corner parity (a quarter turn of any
  // face cycles four corners, an odd permutation; a half turn is even).
  parityFlip = new Uint8Array(18);
  for (let m = 0; m < 18; m++) {
    const s = solvedState();
    applyMove(s, m);
    parityFlip[m] = cornerParity(s.cp);
  }

  const allMoves = Array.from({ length: 18 }, (_, m) => m);
  // Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
  const phase2Moves = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

  sliceFlipPrune = buildPrune(N_FLIP * N_SLICE, allMoves, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return flipM[flip * 18 + m] * N_SLICE + ((sliceEdgeM[slice * N_SLICE2 * 18 + m] / N_SLICE2) | 0);
  });
  sliceTwistPrune = buildPrune(N_TWIST * N_SLICE, allMoves, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return twistM[twist * 18 + m] * N_SLICE + ((sliceEdgeM[slice * N_SLICE2 * 18 + m] / N_SLICE2) | 0);
  });
  // Phase 2 tables, indexed (coord * 24 + within-slice perm) * 2 + parity.
  phase2EdgePrune = buildPrune(N_E6 * N_SLICE2 * 2, phase2Moves, (i, m) => {
    const parity = i % 2;
    const slice2 = ((i / 2) | 0) % N_SLICE2;
    const e6 = (i / 2 / N_SLICE2) | 0;
    return (edge6M[e6 * 18 + m] * N_SLICE2 + (sliceEdgeM[slice2 * 18 + m] % N_SLICE2)) * 2 + (parity ^ parityFlip[m]);
  });
  phase2CornerPrune = buildPrune(N_C6 * N_SLICE2 * 2, phase2Moves, (i, m) => {
    const parity = i % 2;
    const slice2 = ((i / 2) | 0) % N_SLICE2;
    const c6 = (i / 2 / N_SLICE2) | 0;
    return (corner6M[c6 * 18 + m] * N_SLICE2 + (sliceEdgeM[slice2 * 18 + m] % N_SLICE2)) * 2 + (parity ^ parityFlip[m]);
  });
}

// ------------------------------------------------------------- move ordering
// After a move of face f, the next move may not repeat f, and opposite faces
// may only follow in the order U->D, R->L, F->B (the reverse order reaches
// the same states, so it is searched once). lastFace 6 means "no last move".
const AFTER1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return out;
});
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IS_PHASE2 = new Uint8Array(18);
for (const m of PHASE2_MOVES) IS_PHASE2[m] = 1;
const AFTER2 = Array.from({ length: 7 }, (_, last) =>
  PHASE2_MOVES.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

// ------------------------------------------------------------------- search
// Fixed node budget per cube (counted search calls, never the clock).
const NODES_PER_ORIENTATION = 12000000;
let nodeBudget = NODES_PER_ORIENTATION;
const MAX_LEN = 22;

let nodes = 0;
let stopSearch = false;
let bestLen = MAX_LEN + 1;
let bestMoves = null;
const path = new Int8Array(64);

const dist1 = (flip, twist, slice) =>
  Math.max(sliceFlipPrune[flip * N_SLICE + slice], sliceTwistPrune[twist * N_SLICE + slice]);
const dist2 = (e6, c6, slice2, parity) =>
  Math.max(
    phase2EdgePrune[(e6 * N_SLICE2 + slice2) * 2 + parity],
    phase2CornerPrune[(c6 * N_SLICE2 + slice2) * 2 + parity],
  );

function phase2(depth, togo, e6, c6, sliceEdge, parity, lastFace) {
  if (++nodes > nodeBudget) { stopSearch = true; return false; }
  const d = dist2(e6, c6, sliceEdge % N_SLICE2, parity);
  if (togo === 0) return d === 0;
  if (d > togo) return false;
  const next = AFTER2[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    if (phase2(depth + 1, togo - 1,
      edge6M[e6 * 18 + m], corner6M[c6 * 18 + m],
      sliceEdgeM[sliceEdge * 18 + m], parity ^ parityFlip[m], (m / 3) | 0)) return true;
    if (stopSearch) return false;
  }
  return false;
}

// Called for every phase-1 solution found (depth d1): merge the tracked
// triples into the six-edge coordinate, then try phase 2 with increasing
// length while the total can still beat the best so far.
function startPhase2(d1, c6, e3a, e3b, sliceEdge, parity) {
  const e6 = mergeE6[e3a * N_MERGE + e3b];
  if (e6 < 0) return; // cannot happen for a genuine phase-1 solution
  const lastFace = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
  const d2min = dist2(e6, c6, sliceEdge % N_SLICE2, parity);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, e6, c6, sliceEdge, parity, lastFace)) {
      bestMoves = Array.from(path.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (stopSearch) return;
  }
}

function phase1(depth, togo, flip, twist, sliceEdge, c6, e3a, e3b, parity, lastFace) {
  if (++nodes > nodeBudget) { stopSearch = true; return; }
  const slice = (sliceEdge / N_SLICE2) | 0;
  if (togo === 0) {
    if (flip === 0 && twist === 0 && slice === 0 &&
      (depth === 0 || !IS_PHASE2[path[depth - 1]])) startPhase2(depth, c6, e3a, e3b, sliceEdge, parity);
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = AFTER1[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    phase1(depth + 1, togo - 1,
      flipM[flip * 18 + m], twistM[twist * 18 + m], sliceEdgeM[sliceEdge * 18 + m],
      corner6M[c6 * 18 + m], edge3aM[e3a * 18 + m], edge3bM[e3b * 18 + m],
      parity ^ parityFlip[m], (m / 3) | 0);
    if (stopSearch) return;
  }
}

// The shortest solution found within the node budget (at most MAX_LEN moves).
function solveCube(state, budget) {
  nodeBudget = budget;
  const flip0 = flipGet(state);
  const twist0 = twistGet(state);
  const sliceEdge0 = sliceEdgeGet(state);
  const c60 = corner6Get(state);
  const e3a0 = edge3aGet(state);
  const e3b0 = edge3bGet(state);
  const parity0 = cornerParity(state.cp);
  nodes = 0;
  stopSearch = false;
  bestLen = MAX_LEN + 1;
  bestMoves = null;
  const d1min = dist1(flip0, twist0, (sliceEdge0 / N_SLICE2) | 0);
  for (let d1 = d1min; d1 < bestLen && !stopSearch; d1++) {
    phase1(0, d1, flip0, twist0, sliceEdge0, c60, e3a0, e3b0, parity0, 6);
  }
  return bestMoves ?? [];
}


// ------------------------------------------------------- other orientations
// Rotating the cube so another axis becomes the solver's U/D axis: a
// whole-cube rotation is a permutation of the 54 facelet positions plus a
// renaming of the face letters by the same face map. The rotated string
// parses with the ordinary parser (its centres come out right), and a
// solution of the rotated cube maps back through the inverse face map.
const ROTATIONS = [
  null, // identity
  {
    perm: [18,19,20,21,22,23,24,25,26,15,12,9,16,13,10,17,14,11,27,28,29,30,31,32,33,34,35,53,52,51,50,49,48,47,46,45,38,41,44,37,40,43,36,39,42,8,7,6,5,4,3,2,1,0],
    sigma: ['F','R','D','B','L','U'],
    inv: [5,1,0,2,4,3],
  },
  {
    perm: [42,39,36,43,40,37,44,41,38,6,3,0,7,4,1,8,5,2,24,21,18,25,22,19,26,23,20,15,12,9,16,13,10,17,14,11,33,30,27,34,31,28,35,32,29,47,50,53,46,49,52,45,48,51],
    sigma: ['L','U','F','R','D','B'],
    inv: [1,3,2,4,0,5],
  },
];
function rotateString(s, rot) {
  if (!rot) return s;
  const out = new Array(54);
  for (let p = 0; p < 54; p++) out[rot.perm[p]] = rot.sigma[FACES.indexOf(s[p])];
  return out.join('');
}

// ---------------------------------------------------------------------- main
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(INPUT).sort()) {
  const text = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
  let moves = [];
  if (stateFromFacelets(text) !== null) {
    for (const rot of ROTATIONS) {
      const rtext = rotateString(text, rot);
      const rstate = stateFromFacelets(rtext);
      if (rstate === null) continue;
      const rmoves = solveCube(rstate, NODES_PER_ORIENTATION);
      const back = rot ? rmoves.map((m) => rot.inv[(m / 3) | 0] * 3 + (m % 3)) : rmoves;
      if (moves.length === 0 || (back.length > 0 && back.length < moves.length)) moves = back;
    }
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

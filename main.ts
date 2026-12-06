// Rubik's Cube solver: Kociemba two-phase algorithm, written from scratch.
// Single file, stdlib only, deterministic (fixed node budget, no clock, no
// randomness). Reads /input/<id>/cube.txt (54-letter facelet strings, Kociemba
// order U,R,F,D,L,B) and writes /output/<id>/solution.txt for each id.
//
// Phase 1 reaches the subgroup G1 (all corners twisted right, all edges
// flipped right, UD-slice edges in their slice) using coordinates
// twist (3^7), flip (2^11) and slice (C(12,4)). Phase 2 solves inside G1
// using corner permutation (8!), U/D-edge permutation (8!) and slice
// permutation (4!), with only U/D quarter turns and R/L/F/B half turns.
// Pruning tables are built at startup by breadth-first search. Search is
// iterative-deepening DFS in both phases, budgeted by a fixed node count so
// two runs are byte-identical.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U,R,F,D,L,B = 0..5. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB = 0..7.
// Edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR = 0..11. Slice edges are 8..11.
// A move number is face*3 + power (0 quarter, 1 half, 2 counter-quarter).
// BASIC[f] is the clockwise quarter turn of face f as cubie permutations:
// new cubie at position `to` comes from position cp[to], twisted by co[to]
// (corners) / flipped by eo[to] (edges). This is the definition of a face
// turn on the cube; the same data defines every cube implementation.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// The ten moves allowed inside G1: U,U2,U',D,D2,D',R2,L2,F2,B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Facelet positions of each cubie, in Kociemba facelet order (U 0-8, R 9-17,
// F 18-26, D 27-35, L 36-44, B 45-53). Corner i lists the facelets of the
// corner at position i in the order of its colour name; edge i likewise.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A cube as four plain arrays.
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply move number m to cube c, in place.
function turnCube(c, m) {
  const f = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = f.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + f.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = f.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + f.eo[to]) % 2; }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
  return c;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
// The facelet string of a cubie cube (for tests and self-checks).
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
// Parse a 54-letter facelet string into a cubie cube, or null if invalid.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const P3 = [1, 3, 9, 27, 81, 243, 729];
// Binomial coefficients C(n,k) for n <= 12, with C(n,k) = 0 for k > n.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * P3[i]; return t; }
function setTwist(co, t) {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f |= eo[i] << i; return f; }
function setFlip(eo, f) {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; s += eo[i]; }
  eo[11] = s % 2;
}
// Rank of the 8-subset of edge positions holding non-slice edges, colex order.
// Solved (non-slice edges on positions 0..7) is 0; the opposite extreme is 494.
function sliceOf(ep) {
  let s = 0, j = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 8) { s += CNK[i][j + 1]; j++; }
  return s;
}
function setSlice(ep, s) {
  const isNonSlice = new Array(12).fill(false);
  let rem = s;
  for (let k = 8; k >= 1; k--) {
    let p = 11;
    while (CNK[p][k] > rem) p--;
    isNonSlice[p] = true;
    rem -= CNK[p][k];
  }
  let sliceEdge = 8, other = 0;
  for (let i = 0; i < 12; i++) {
    if (isNonSlice[i]) ep[i] = other++;
    else ep[i] = sliceEdge++;
  }
}
// Lehmer code of a permutation of 0..n-1.
function permOf(a, n) {
  let c = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) cnt++;
    c += cnt * FACT[n - 1 - i];
  }
  return c;
}
function setPerm(a, n, c) {
  const vals = [];
  for (let i = 0; i < n; i++) vals.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (c / f) | 0;
    a[i] = vals.splice(idx, 1)[0];
    c -= idx * f;
  }
}
const cpermOf = (cp) => permOf(cp, 8);
function setCPerm(cp, c) { setPerm(cp, 8, c); }
// In G1, edges 0..7 sit on positions 0..7 and slice edges on 8..11.
const epermOf = (ep) => permOf(ep.slice(0, 8), 8);
function setEPerm(ep, e) {
  setPerm(ep, 8, e);
  ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
}
const mpermOf = (ep) => permOf([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
function setMPerm(ep, m) {
  for (let i = 0; i < 8; i++) ep[i] = i;
  const p = [0, 1, 2, 3];
  setPerm(p, 4, m);
  for (let i = 0; i < 4; i++) ep[8 + i] = p[i] + 8;
}

// Scratch arrays for coordinate move-table construction.
const _co = new Array(8), _co2 = new Array(8);
const _eo = new Array(12), _eo2 = new Array(12);
const _cp = new Array(8), _cp2 = new Array(8);
const _ep = new Array(12), _ep2 = new Array(12);

// Apply move m to a corner-orientation array in place (via scratch).
function turnCoArr(co, m) {
  const f = BASIC[(m / 3) | 0], times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let to = 0; to < 8; to++) _co2[to] = (co[f.cp[to]] + f.co[to]) % 3;
    for (let to = 0; to < 8; to++) co[to] = _co2[to];
  }
}
function turnEoArr(eo, m) {
  const f = BASIC[(m / 3) | 0], times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let to = 0; to < 12; to++) _eo2[to] = (eo[f.ep[to]] + f.eo[to]) % 2;
    for (let to = 0; to < 12; to++) eo[to] = _eo2[to];
  }
}
function turnCpArr(cp, m) {
  const f = BASIC[(m / 3) | 0], times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let to = 0; to < 8; to++) _cp2[to] = cp[f.cp[to]];
    for (let to = 0; to < 8; to++) cp[to] = _cp2[to];
  }
}
function turnEpArr(ep, m) {
  const f = BASIC[(m / 3) | 0], times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let to = 0; to < 12; to++) _ep2[to] = ep[f.ep[to]];
    for (let to = 0; to < 12; to++) ep[to] = _ep2[to];
  }
}

// ------------------------------------------------------- move + pruning tables
// twistMove[t*18+m], flipMove[f*18+m], sliceMove[s*18+m] (all 18 moves).
// cpermMove[c*10+i], epermMove[e*10+i], mpermMove[mp*10+i] (the 10 G1 moves).
let twistMove, flipMove, sliceMove, cpermMove, epermMove, mpermMove;
let twistFlipPrun, sliceTwistPrun, sliceFlipPrun, mcPermPrun, mePermPrun;

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  cpermMove = new Uint16Array(40320 * 10);
  epermMove = new Uint16Array(40320 * 10);
  mpermMove = new Uint16Array(24 * 10);
  for (let t = 0; t < 2187; t++) {
    setTwist(_co, t);
    for (let m = 0; m < 18; m++) {
      const save = _co.slice();
      turnCoArr(_co, m);
      twistMove[t * 18 + m] = twistOf(_co);
      for (let i = 0; i < 8; i++) _co[i] = save[i];
    }
  }
  for (let f = 0; f < 2048; f++) {
    setFlip(_eo, f);
    for (let m = 0; m < 18; m++) {
      const save = _eo.slice();
      turnEoArr(_eo, m);
      flipMove[f * 18 + m] = flipOf(_eo);
      for (let i = 0; i < 12; i++) _eo[i] = save[i];
    }
  }
  for (let s = 0; s < 495; s++) {
    setSlice(_ep, s);
    for (let m = 0; m < 18; m++) {
      const save = _ep.slice();
      turnEpArr(_ep, m);
      sliceMove[s * 18 + m] = sliceOf(_ep);
      for (let i = 0; i < 12; i++) _ep[i] = save[i];
    }
  }
  for (let c = 0; c < 40320; c++) {
    setCPerm(_cp, c);
    for (let i = 0; i < 10; i++) {
      const save = _cp.slice();
      turnCpArr(_cp, P2MOVES[i]);
      cpermMove[c * 10 + i] = cpermOf(_cp);
      for (let j = 0; j < 8; j++) _cp[j] = save[j];
    }
  }
  for (let e = 0; e < 40320; e++) {
    setEPerm(_ep, e);
    for (let i = 0; i < 10; i++) {
      const save = _ep.slice();
      turnEpArr(_ep, P2MOVES[i]);
      epermMove[e * 10 + i] = epermOf(_ep);
      for (let j = 0; j < 12; j++) _ep[j] = save[j];
    }
  }
  for (let mp = 0; mp < 24; mp++) {
    setMPerm(_ep, mp);
    for (let i = 0; i < 10; i++) {
      const save = _ep.slice();
      turnEpArr(_ep, P2MOVES[i]);
      mpermMove[mp * 10 + i] = mpermOf(_ep);
      for (let j = 0; j < 12; j++) _ep[j] = save[j];
    }
  }
}

// Breadth-first search over a coordinate pair. The queue holds the two
// coordinates separately (no division to decode), and the move tables are
// read directly. The table holds the shortest distance from index 0; every
// index here is reachable, so no entry stays -1.
function buildPrun2(sizeA, sizeB, nMoves, moveA, moveB) {
  const size = sizeA * sizeB;
  const prun = new Int8Array(size);
  prun.fill(-1);
  const qA = new Uint16Array(size);
  const qB = new Uint16Array(size);
  prun[0] = 0;
  qA[0] = 0; qB[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const a = qA[head], b = qB[head];
    head++;
    const d = prun[a * sizeB + b] + 1;
    const aBase = a * nMoves, bBase = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const na = moveA[aBase + m], nb = moveB[bBase + m];
      const ni = na * sizeB + nb;
      if (prun[ni] < 0) { prun[ni] = d; qA[tail] = na; qB[tail] = nb; tail++; }
    }
  }
  return prun;
}

function buildPruningTables() {
  twistFlipPrun = buildPrun2(2187, 2048, 18, twistMove, flipMove);
  sliceTwistPrun = buildPrun2(495, 2187, 18, sliceMove, twistMove);
  sliceFlipPrun = buildPrun2(495, 2048, 18, sliceMove, flipMove);
  mcPermPrun = buildPrun2(24, 40320, 10, mpermMove, cpermMove);
  mePermPrun = buildPrun2(24, 40320, 10, mpermMove, epermMove);
}

function phase1Heuristic(twist, flip, slice) {
  const a = twistFlipPrun[twist * 2048 + flip];
  const b = sliceTwistPrun[slice * 2187 + twist];
  const c = sliceFlipPrun[slice * 2048 + flip];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function phase2Heuristic(cperm, eperm, mperm) {
  const a = mcPermPrun[mperm * 40320 + cperm];
  const b = mePermPrun[mperm * 40320 + eperm];
  return a > b ? a : b;
}

// ------------------------------------------------- whole-cube rotations
// A rigid rotation of the cube, as a linear map on 3D coordinates (x right,
// y up, z front). faceletCoord gives the point of a facelet; coordToFacelet
// inverts it within a face. A rotation permutes facelets and sends each face
// normal to another face's normal, which yields both the facelet permutation
// and the face relabelling. Solving the rotated+relabelled cube and mapping
// its moves back through the inverse relabelling gives a valid solution for
// the original cube (a group isomorphism; the solved state is fixed by it),
// and the two-phase optimum differs per axis, so other axes can be shorter.
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletCoord(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1]; // U: top row is the B edge, bottom the F edge
    case 1: return [1, 1 - r, 1 - c]; // R: left column is the F edge
    case 2: return [c - 1, 1 - r, 1]; // F
    case 3: return [c - 1, -1, 1 - r]; // D: top row is the F edge
    case 4: return [-1, 1 - r, c - 1]; // L: left column is the B edge
    default: return [1 - c, 1 - r, -1]; // B: left column is the R edge
  }
}
function faceFromNormal(n) {
  for (let f = 0; f < 6; f++) {
    if (FACE_NORMAL[f][0] === n[0] && FACE_NORMAL[f][1] === n[1] && FACE_NORMAL[f][2] === n[2]) return f;
  }
  return -1;
}
function coordInFace(face, p) {
  const [x, y, z] = p;
  switch (face) {
    case 0: return [z + 1, x + 1];
    case 1: return [1 - y, 1 - z];
    case 2: return [1 - y, x + 1];
    case 3: return [1 - z, x + 1];
    case 4: return [1 - y, z + 1];
    default: return [1 - y, 1 - x];
  }
}
// Build a rotation from its coordinate map. Returns { perm, faceMap, invFaceMap }:
// perm[i] is where facelet i moves to; faceMap[f'] is the original face whose
// stickers land on face f' (so a move on f' in the rotated frame is a move on
// faceMap[f'] in the original frame); invFaceMap[f] is where face f lands.
function makeRotation(rot) {
  const perm = new Array(54);
  const faceMap = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n2 = rot(FACE_NORMAL[f]);
    faceMap[faceFromNormal(n2)] = f;
  }
  const invFaceMap = new Array(6);
  for (let f2 = 0; f2 < 6; f2++) invFaceMap[faceMap[f2]] = f2;
  for (let face = 0; face < 6; face++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const p = faceletCoord(face, r, c);
        const p2 = rot(p);
        const f2 = faceFromNormal(rot(FACE_NORMAL[face]));
        const [r2, c2] = coordInFace(f2, p2);
        perm[face * 9 + r * 3 + c] = f2 * 9 + r2 * 3 + c2;
      }
    }
  }
  return { perm, faceMap, invFaceMap };
}
const ROT_X = (p) => [p[0], p[2], -p[1]]; // F -> U, U -> B, B -> D, D -> F
const ROT_Z = (p) => [-p[1], p[0], p[2]]; // R -> U, U -> L, L -> D, D -> R
const ROTATIONS = [
  { name: 'UD', rot: makeRotation((p) => [p[0], p[1], p[2]]) },
  { name: 'FB', rot: makeRotation(ROT_X) },
  { name: 'LR', rot: makeRotation(ROT_Z) },
];
// The rotated+relabelled facelet string of s under a rotation: facelets move
// by perm, then colours are renamed so face f' carries colour f'.
function rotateFacelets(s, rotation) {
  const { perm, invFaceMap } = rotation;
  const moved = new Array(54);
  for (let i = 0; i < 54; i++) moved[perm[i]] = s[i];
  let out = '';
  for (let j = 0; j < 54; j++) out += FACES[invFaceMap[FACES.indexOf(moved[j])]];
  return out;
}

// ------------------------------------------------------------------ the search
// Fixed work budget for the whole run, counted in search nodes. The budget
// (not the clock) decides when to stop, so two runs are byte-identical.
// 150M nodes is about 15 seconds of search on this machine, leaving the
// run well inside the 60-second wall even on a slower grader, and it still
// reaches the full three-axis two-phase optimum on the practice set.
const TOTAL_NODE_BUDGET = 150000000;
// Per-level attempt cap for each axis (UD, FB, LR). The UD axis is searched
// exhaustively; the other two are capped where the practice score stops
// improving (4000 is already the exhaustive optimum there).
const AXIS_ATTEMPTS = [30000, 4000, 4000];
let MAX_ATTEMPTS_PER_LEVEL = 30000;

let nodes = 0;          // nodes spent so far in this run
let cubeLimit = 0;      // node cap for the cube currently being solved
let levelLimit = 0;     // node cap for the current phase-1 depth level
let levelAttempts = 0;  // phase-2 attempts spent at the current level
let best = null;        // { len, moves } best solution for the current cube
let startCube = null;   // the cube being solved (cubie form)
const path1 = new Array(30); // phase-1 moves under construction
const path2 = new Array(30); // phase-2 moves under construction

// Merge adjacent same-face moves (sums of quarter turns mod 4); a merged
// sequence has the same net effect and is never longer.
function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0, q = (m % 3) + 1;
    const last = out.length - 1;
    if (last >= 0 && ((out[last] / 3) | 0) === f) {
      const sum = ((out[last] % 3) + 1 + q) % 4;
      if (sum === 0) out.pop();
      else out[last] = f * 3 + (sum - 1);
    } else {
      out.push(m);
    }
  }
  return out;
}

// Phase-2 search: iterative deepening from the lower bound up to maxD2.
// Returns the depth at which the cube was solved, -1 when no solution was
// found within maxD2, or -2 when the node budget ran out.
function searchPhase2(cperm, eperm, mperm, depth, maxDepth, lastFace) {
  nodes++;
  if (nodes > cubeLimit) return -2; // budget exhausted
  if (cperm === 0 && eperm === 0 && mperm === 0) return depth;
  if (depth === maxDepth) return -1;
  const rem = maxDepth - depth;
  if (phase2Heuristic(cperm, eperm, mperm) > rem) return -1;
  for (let i = 0; i < 10; i++) {
    const m = P2MOVES[i];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && lastFace > f) continue;
    path2[depth] = m;
    const r = searchPhase2(
      cpermMove[cperm * 10 + i], epermMove[eperm * 10 + i], mpermMove[mperm * 10 + i],
      depth + 1, maxDepth, f,
    );
    if (r >= 0) return r;
    if (r === -2) return -2;
  }
  return -1;
}

// Try to solve from a G1 state reached after d1 phase-1 moves (path1[0..d1)).
// On success, records the merged, verified solution in `best`.
function tryPhase2(d1) {
  levelAttempts++;
  const c = cloneCube(startCube);
  for (let i = 0; i < d1; i++) turnCube(c, path1[i]);
  const cp = cpermOf(c.cp), ep = epermOf(c.ep), mp = mpermOf(c.ep);
  const h2 = phase2Heuristic(cp, ep, mp);
  const maxD2 = Math.min(18, best.len - d1 - 1);
  if (h2 > maxD2) return;
  for (let d2 = h2; d2 <= maxD2; d2++) {
    const r = searchPhase2(cp, ep, mp, 0, d2, -1);
    if (r >= 0) {
      const moves = mergeMoves(path1.slice(0, d1).concat(path2.slice(0, r)));
      // Verify by replaying on the scrambled cube before trusting it.
      const check = cloneCube(startCube);
      for (const m of moves) turnCube(check, m);
      if (isSolved(check) && moves.length < best.len) {
        best.len = moves.length;
        best.moves = moves;
      }
      return;
    }
    if (r === -2) return;
    if (nodes > cubeLimit) return;
  }
}

// Phase-1 depth-first search to maxDepth. Returns true when the node budget
// for this level is exhausted (caller moves on to the next cube or level).
function searchPhase1(twist, flip, slice, depth, maxDepth, lastFace) {
  nodes++;
  if (nodes > levelLimit || nodes > cubeLimit) return true;
  if (twist === 0 && flip === 0 && slice === 0) {
    tryPhase2(depth);
    return false;
  }
  if (depth === maxDepth) return false;
  const rem = maxDepth - depth;
  const h = phase1Heuristic(twist, flip, slice);
  if (h > rem) return false;
  if (depth + h >= best.len) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && lastFace > f) continue;
    if (levelAttempts >= MAX_ATTEMPTS_PER_LEVEL) return false;
    path1[depth] = m;
    if (searchPhase1(
      twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m],
      depth + 1, maxDepth, f,
    )) return true;
    if (levelAttempts >= MAX_ATTEMPTS_PER_LEVEL) return false;
  }
  return false;
}

// Solve one cube trying the three axes (UD, FB, LR) as the phase-1 axis.
// `cubeLimit` (set by the caller) is the absolute node cap for this cube,
// shared across the axes; `axisAttempts[a]` is the per-level attempt cap for
// axis a. Each axis's solution is mapped back to the original frame and
// verified by replay on the original cube before it can replace the best; a
// failed verification (a rotation bug) can never lose the UD-axis solution.
function solveCubeAxes(cube, facelets, axisAttempts) {
  let bestMoves = null;
  let bestLen = Infinity;
  const cubeEnd = cubeLimit;
  for (let a = 0; a < ROTATIONS.length; a++) {
    const rotation = ROTATIONS[a];
    MAX_ATTEMPTS_PER_LEVEL = axisAttempts[a];
    // Share this cube's remaining budget across the axes still to try.
    cubeLimit = nodes + Math.max(1, Math.floor((cubeEnd - nodes) / (ROTATIONS.length - a)));
    let moves = null;
    if (a === 0) {
      moves = solveCube(cube);
    } else {
      const s2 = rotateFacelets(facelets, rotation.rot);
      const c2 = fromFacelets(s2);
      if (c2 !== null) {
        moves = solveCube(c2);
        if (moves !== null) {
          moves = moves.map((m) => rotation.rot.faceMap[(m / 3) | 0] * 3 + (m % 3));
          const check = cloneCube(cube);
          for (const m of moves) turnCube(check, m);
          if (!isSolved(check)) moves = null;
        }
      }
    }
    if (moves !== null && moves.length < bestLen) {
      bestLen = moves.length;
      bestMoves = moves;
    }
    if (nodes >= cubeEnd) break;
  }
  cubeLimit = cubeEnd;
  return bestMoves;
}

// Solve one cube. Returns the move list (numbers), or null when the budget
// ran out before any solution was found.
function solveCube(cube) {
  startCube = cube;
  best = { len: Infinity, moves: null };
  const twist = twistOf(cube.co), flip = flipOf(cube.eo), slice = sliceOf(cube.ep);
  const h1 = phase1Heuristic(twist, flip, slice);
  for (let maxD1 = h1; maxD1 <= 12; maxD1++) {
    if (maxD1 >= best.len) break;
    // Share the cube's remaining budget across the depth levels still to try.
    levelLimit = nodes + Math.max(1, Math.floor((cubeLimit - nodes) / (12 - maxD1 + 1)));
    levelAttempts = 0;
    searchPhase1(twist, flip, slice, 0, maxD1, -1);
    if (nodes > cubeLimit) break;
    if (best.len <= maxD1 + 1) break;
  }
  return best.moves;
}

// ---------------------------------------------------------------------- driver
function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruningTables();
  const ids = readdirSync(inputDir).sort();
  for (let k = 0; k < ids.length; k++) {
    const id = ids[k];
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8');
    const cube = fromFacelets(text.trim());
    // Share the run's remaining budget across the cubes still to solve, so
    // an easy early cube leaves its share for harder later ones.
    cubeLimit = nodes + Math.max(1, Math.floor((TOTAL_NODE_BUDGET - nodes) / (ids.length - k)));
    let moves = null;
    if (cube !== null) moves = solveCubeAxes(cube, text.trim(), AXIS_ATTEMPTS);
    if (moves === null) moves = [];
    const out = moves.map(moveName).join(' ');
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), out + '\n');
  }
}

main();

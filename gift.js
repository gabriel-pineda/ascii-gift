// ascii gift — a 3D gift box drawn in ASCII that unwraps into a QR code.
//
// The box, the bow and the QR code are all clouds of points in 3D. Each frame
// every point is rotated, lit and projected onto a grid of character cells.
// The nearest point in each cell wins (a tiny z-buffer), and the cell is drawn
// as one glyph, picked by how bright the point is. Tap, and every point flies
// along a curved path to its place on a voxel QR code.
(() => {
  'use strict';

  // ---------- palettes ----------
  // paper, pattern (on the paper), ribbon, bow, sparkle, and the paper pattern.
  const PALETTES = [
    { id: 'classic',  name: 'classic', tag: '#fbf3e4', ink: '#b4202f', ink2: '#7a4b00',  paper: '#e0303f', pattern: '#ffd38a', ribbon: '#f7c64f', bow: '#ffd76a', spark: '#fff0c2', kind: 'dots' },
    { id: 'blush',    name: 'blush', tag: '#fff3f5', ink: '#c23a64', ink2: '#7d2944',    paper: '#f49ab3', pattern: '#fff4f6', ribbon: '#fff1df', bow: '#fff6ea', spark: '#ffe3ec', kind: 'dots' },
    { id: 'midnight', name: 'midnight', tag: '#eef2ff', ink: '#2440b8', ink2: '#121d55', paper: '#4f6ff0', pattern: '#dfe6ff', ribbon: '#e9edf7', bow: '#f4f6ff', spark: '#c9d6ff', kind: 'stars' },
    { id: 'matcha',   name: 'matcha', tag: '#f4f7e6', ink: '#2f7a3c', ink2: '#23452a',   paper: '#8fcf8a', pattern: '#f3f7dc', ribbon: '#f6e7c8', bow: '#fff1d6', spark: '#e9ffd8', kind: 'stripes' },
    { id: 'kraft',    name: 'kraft', tag: '#f3e4c9', ink: '#b42a2a', ink2: '#5b3a1c',    paper: '#cf9a62', pattern: '#e9c290', ribbon: '#ef4a4a', bow: '#ff5b5b', spark: '#ffd9b0', kind: 'twine' },
    { id: 'aurora',   name: 'aurora', tag: '#f4efff', ink: '#6a3fd6', ink2: '#0f7d68',   paper: '#a77bff', pattern: '#d9c6ff', ribbon: '#53e6c4', bow: '#7af2d6', spark: '#c8fff2', kind: 'grid' },
  ];

  const RAMP = ' .,:-=+*#%@';
  const SNOW = '.·*+';
  const DEFAULT_TEXT = 'https://gabriel.id/whimsy/';

  // ---------- params ----------
  const qs = new URLSearchParams(location.search);
  const UI = qs.get('ui') !== '0';
  const AUTO = qs.get('auto') === '1';
  const START_OPEN = qs.get('open') === '1';
  const START_STYLE = qs.get('style') === 'top' ? 'top' : 'fly';
  // ?plate=0: keep the colourful ASCII code on black, with no cream tag or label.
  // It looks like the reel, but many phone cameras cannot read it (for video only).
  const PLATE = qs.get('plate') !== '0';
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let paletteIdx = Math.max(0, PALETTES.findIndex(p => p.id === qs.get('p')));
  let qrText = qs.get('q') || DEFAULT_TEXT;
  let pendingText = null;

  // ---------- small helpers ----------
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const hash2 = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

  // ---------- canvas ----------
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const glyphs = document.createElement('canvas');
  const gctx = glyphs.getContext('2d');
  const blurA = document.createElement('canvas');
  const blurB = document.createElement('canvas');
  const hintEl = document.getElementById('hint');

  let W = 0, H = 0, DPR = 1, fontPx = 10, cw = 6, ch = 10, cols = 0, rows = 0;
  let F = 1000, D = 9, CX = 0, CY = 0; // focal length, camera distance, screen centre
  let zbuf, cR, cG, cB, cL, cFill; // per-cell buffers

  // ---------- geometry ----------
  // Box sizes (world units, y up).
  const BODY = { w: 2.0, h: 1.5, y0: -1.0 };
  const LID = { w: 2.18, h: 0.38 };
  const RIB = 0.2; // half width of the ribbon band
  const bodyTop = BODY.y0 + BODY.h;
  const lidTop = bodyTop + LID.h - 0.02;

  let N = 0;
  let shapes = {};   // name -> { pos, nrm, col, rot() }
  let rank, jit;     // per-particle flight order and jitter
  let colCur;        // displayed colour, eased toward the target (palette fades)
  let qr = null;     // { n, m, size, dark: Uint8Array, cols: Float32Array }

  const EDGE = 0.05;
  function sampleRect(out, o, u, v, n, step, colorFn) {
    const lu = Math.hypot(...u), lv = Math.hypot(...v);
    const nu = Math.max(1, Math.round(lu / step)), nv = Math.max(1, Math.round(lv / step));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = (i + rnd()) / nu, b = (j + rnd()) / nv;
      const p = [o[0] + u[0] * a + v[0] * b, o[1] + u[1] * a + v[1] * b, o[2] + u[2] * a + v[2] * b];
      let c = colorFn(p, a * lu, b * lv);
      // dark seams along the edges give the box a crisp outline
      const e = Math.min(a * lu, (1 - a) * lu, b * lv, (1 - b) * lv);
      if (e < EDGE) { const k = 0.45 + 0.55 * (e / EDGE); c = [c[0] * k, c[1] * k, c[2] * k]; }
      out.push(p[0], p[1], p[2], n[0], n[1], n[2], ...c);
    }
  }

  function paperColor(pal, p, fu, fv) {
    const paper = hex(pal.paper), pat = hex(pal.pattern);
    let k = 0;
    if (pal.kind === 'dots') {
      const g = 0.32, x = (fu / g) % 1, y = (fv / g + (Math.floor(fu / g) % 2) * 0.5) % 1;
      k = Math.hypot(x - 0.5, y - 0.5) < 0.17 ? 1 : 0;
    } else if (pal.kind === 'stars') {
      const g = 0.42, ix = Math.floor(fu / g), iy = Math.floor(fv / g);
      const x = (fu / g) % 1 - 0.5, y = (fv / g) % 1 - 0.5;
      const r = Math.hypot(x, y), a = Math.atan2(y, x);
      const star = 0.1 + 0.06 * Math.cos(5 * a);
      k = hash2(ix, iy) > 0.35 && r < star ? 1 : 0;
    } else if (pal.kind === 'stripes') {
      k = ((fu + fv) / 0.22) % 2 < 0.55 ? 1 : 0;
    } else if (pal.kind === 'twine') {
      k = (fv / 0.1) % 2 < 0.25 ? 0.5 : 0; // faint kraft fibres
      k += hash2(Math.floor(fu * 30), Math.floor(fv * 30)) > 0.93 ? 0.4 : 0;
    } else if (pal.kind === 'grid') {
      const a = (fu / 0.36) % 1, b = (fv / 0.36) % 1;
      k = (a < 0.12 || b < 0.12) ? 0.85 : 0;
    }
    return [paper[0] + (pat[0] - paper[0]) * k, paper[1] + (pat[1] - paper[1]) * k, paper[2] + (pat[2] - paper[2]) * k];
  }

  function ribbonColor(pal, d) {
    const r = hex(pal.ribbon);
    // darker edge lines, and red/white twine stripes for kraft
    if (pal.kind === 'twine') {
      const s = Math.floor((d + 1) / 0.06) % 2 ? [1, 0.97, 0.93] : r;
      return s;
    }
    const edge = Math.abs(Math.abs(d) - RIB) < 0.03 ? 0.72 : 1;
    return [r[0] * edge, r[1] * edge, r[2] * edge];
  }

  function buildBox(step) {
    const pal = PALETTES[paletteIdx];
    const out = [];
    const bw = BODY.w / 2, lw = LID.w / 2;
    // colour by position: ribbon band where x or z is near the centre
    const bodyCol = axis => (p, fu, fv) => {
      const d = axis === 'x' ? p[2] : p[0]; // band across the face
      return Math.abs(d) < RIB ? ribbonColor(pal, d) : paperColor(pal, p, fu, fv);
    };
    // body sides
    sampleRect(out, [-bw, BODY.y0, bw], [2 * bw, 0, 0], [0, BODY.h, 0], [0, 0, 1], step, bodyCol('z'));
    sampleRect(out, [bw, BODY.y0, -bw], [-2 * bw, 0, 0], [0, BODY.h, 0], [0, 0, -1], step, bodyCol('z'));
    sampleRect(out, [bw, BODY.y0, bw], [0, 0, -2 * bw], [0, BODY.h, 0], [1, 0, 0], step, bodyCol('x'));
    sampleRect(out, [-bw, BODY.y0, -bw], [0, 0, 2 * bw], [0, BODY.h, 0], [-1, 0, 0], step, bodyCol('x'));
    // lid sides
    const ly = bodyTop - 0.02;
    sampleRect(out, [-lw, ly, lw], [2 * lw, 0, 0], [0, LID.h, 0], [0, 0, 1], step, bodyCol('z'));
    sampleRect(out, [lw, ly, -lw], [-2 * lw, 0, 0], [0, LID.h, 0], [0, 0, -1], step, bodyCol('z'));
    sampleRect(out, [lw, ly, lw], [0, 0, -2 * lw], [0, LID.h, 0], [1, 0, 0], step, bodyCol('x'));
    sampleRect(out, [-lw, ly, -lw], [0, 0, 2 * lw], [0, LID.h, 0], [-1, 0, 0], step, bodyCol('x'));
    // lid top: a cross of ribbon
    sampleRect(out, [-lw, lidTop, lw], [2 * lw, 0, 0], [0, 0, -2 * lw], [0, 1, 0], step, (p, fu, fv) => {
      if (Math.abs(p[0]) < RIB) return ribbonColor(pal, p[0]);
      if (Math.abs(p[2]) < RIB) return ribbonColor(pal, p[2]);
      return paperColor(pal, p, fu, fv);
    });
    // lid underside rim (seen when the box tilts) and the bottom are never visible: skipped.

    // bow
    const bow = hex(pal.bow);
    const knot = [0, lidTop + 0.1, 0];
    const yaw0 = 0.45;
    const loops = [[1, 0], [-1, 0]]; // two loops
    for (const [side, small] of loops) {
      const th = yaw0 + (small ? 0.9 : 0);
      const d = [Math.cos(th) * side, 0, Math.sin(th) * side];
      const phi = 0.62;
      const e1 = [d[0] * Math.cos(phi), Math.sin(phi), d[2] * Math.cos(phi)];
      const e2 = [-d[0] * Math.sin(phi), Math.cos(phi), -d[2] * Math.sin(phi)];
      const w = [-d[2], 0, d[0]]; // ribbon width, horizontal
      const A = 0.56, B = 0.3, Wd = 0.36;
      const len = Math.PI * (A + B) * 1.1;
      const nt = Math.ceil(len / step) * 1.3, ns = Math.ceil(Wd / step) + 1;
      for (let i = 0; i < nt; i++) for (let j = 0; j < ns; j++) {
        const t = (i + rnd()) / nt * Math.PI * 2;
        const pinch = 0.35 + 0.65 * Math.abs(Math.cos(t / 2));
        const s = ((j + rnd()) / ns - 0.5) * Wd * pinch;
        const P = [0, 1, 2].map(k => knot[k] + e1[k] * A * (1 + Math.cos(t)) + e2[k] * B * Math.sin(t) + w[k] * s);
        const T = [0, 1, 2].map(k => -e1[k] * A * Math.sin(t) + e2[k] * B * Math.cos(t));
        let n = [T[1] * w[2] - T[2] * w[1], T[2] * w[0] - T[0] * w[2], T[0] * w[1] - T[1] * w[0]];
        const L = Math.hypot(...n) || 1; n = n.map(x => x / L);
        // outward normal = away from the loop centre
        const C = [0, 1, 2].map(k => knot[k] + e1[k] * A);
        const out1 = (P[0] - C[0]) * n[0] + (P[1] - C[1]) * n[1] + (P[2] - C[2]) * n[2];
        if (out1 < 0) n = n.map(x => -x);
        const shade = Math.abs(s) > Wd * pinch * 0.4 ? 0.78 : 1; // ribbon edges
        const c = bow.map(x => x * shade);
        out.push(...P, ...n, ...c);
        out.push(...P, -n[0], -n[1], -n[2], ...c.map(x => x * 0.8)); // inner face
      }
    }
    // tails: two strips lying on the lid, with a notched end
    for (const side of [1, -1]) {
      const th = yaw0 + Math.PI / 2 + side * 0.42;
      const d = [Math.cos(th), 0, Math.sin(th)], w = [-d[2], 0, d[0]];
      const Lt = 0.95, Wd = 0.28;
      const nt = Math.ceil(Lt / step) * 1.2, ns = Math.ceil(Wd / step) + 1;
      for (let i = 0; i < nt; i++) for (let j = 0; j < ns; j++) {
        const a = (i + rnd()) / nt, s = ((j + rnd()) / ns - 0.5);
        if (a > 1 - 0.12 * (1 - Math.abs(s) * 2)) continue; // V notch
        const lift = 0.02 + 0.05 * Math.sin(a * Math.PI * 1.5) * (1 - a);
        const P = [d[0] * a * Lt + w[0] * s * Wd, lidTop + lift, d[2] * a * Lt + w[2] * s * Wd];
        const shade = Math.abs(s) > 0.4 ? 0.78 : 1;
        out.push(...P, 0, 1, 0, ...bow.map(x => x * shade * 0.95));
      }
    }
    // knot
    const nk = Math.ceil(4 * Math.PI * 0.15 * 0.15 / (step * step)) * 2;
    for (let i = 0; i < nk; i++) {
      const y = 1 - 2 * (i + 0.5) / nk, r = Math.sqrt(1 - y * y), a = i * 2.39996;
      const n = [Math.cos(a) * r, y, Math.sin(a) * r];
      out.push(knot[0] + n[0] * 0.17, knot[1] + n[1] * 0.12, knot[2] + n[2] * 0.17, ...n, ...bow);
    }
    return out;
  }

  // Split a flat [x,y,z,nx,ny,nz,r,g,b, ...] array into typed arrays.
  function toShape(flat, rot) {
    const n = flat.length / 9;
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
      pos[i * 3 + k] = flat[i * 9 + k]; nrm[i * 3 + k] = flat[i * 9 + 3 + k]; col[i * 3 + k] = flat[i * 9 + 6 + k];
    }
    return { pos, nrm, col, rot, n };
  }

  // ---------- QR ----------
  // Longer texts make codes too dense to scan on a phone screen, so the code
  // holds at most MAX_BYTES of UTF-8. fitText() cuts a longer text at a
  // character boundary.
  const MAX_BYTES = 300;
  const utf8Len = t => new TextEncoder().encode(t).length;
  function fitText(t) {
    if (utf8Len(t) <= MAX_BYTES) return t;
    const chars = Array.from(t);
    while (chars.length && utf8Len(chars.join('')) > MAX_BYTES) chars.pop();
    return chars.join('');
  }
  function makeQR(text) {
    qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    let q;
    try { q = qrcode(0, 'M'); q.addData(text || ' '); q.make(); }
    catch (e) { q = qrcode(0, 'L'); q.addData(' '); q.make(); }
    const n = q.getModuleCount();
    const dark = new Uint8Array(n * n);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) dark[r * n + c] = q.isDark(r, c) ? 1 : 0;
    // the tag (code + quiet zone) is always 3.7 units wide, so dense codes get bigger
    const size = 3.7 * n / (n + 8.4), m = size / n;
    return { n, m, size, dark };
  }

  function isFinder(r, c, n) {
    return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  }

  function qrModuleColor(pal, r, c, n) {
    if (isFinder(r, c, n)) return hex(pal.ribbon);
    const h = hash2(r * 3.1, c * 7.7);
    if (h > 0.9) return hex(pal.ribbon);
    if (h > 0.78) return hex(pal.pattern);
    return hex(pal.paper);
  }

  // Sample the voxel QR so that it has exactly `count` points.
  function buildQR(q, count) {
    const pal = PALETTES[paletteIdx];
    const { n, m, dark } = q;
    let darkCount = 0;
    for (let i = 0; i < n * n; i++) darkCount += dark[i];
    const depth = m * 0.9;
    // pick samples per module edge so that the tops use ~80% of the points
    const sample = (k) => {
    const out = [];
    const tops = [];
    const half = (n - 1) / 2;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!dark[r * n + c]) continue;
      const x0 = (c - half - 0.5) * m, y0 = -(r - half + 0.5) * m; // top-left corner
      const col = qrModuleColor(pal, r, c, n);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        const p = [x0 + (i + rnd()) / k * m, y0 + (j + rnd()) / k * m, depth / 2];
        tops.push(out.length);
        out.push(...p, 0, 0, 1, ...col);
      }
      // sides where the neighbour is empty, so the code looks extruded when it turns
      const sides = [[0, -1, [-1, 0, 0]], [0, 1, [1, 0, 0]], [-1, 0, [0, 1, 0]], [1, 0, [0, -1, 0]]];
      for (const [dr, dc, nn] of sides) {
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr < n && cc >= 0 && cc < n && dark[rr * n + cc]) continue;
        const ks = Math.max(1, Math.ceil(k * 0.5));
        for (let i = 0; i < k; i++) for (let j = 0; j < ks; j++) {
          const a = (i + rnd()) / k, z = depth / 2 - (j + rnd()) / ks * depth;
          let x, y;
          if (dc !== 0) { x = dc < 0 ? x0 : x0 + m; y = y0 + a * m; }
          else { y = dr < 0 ? y0 + m : y0; x = x0 + a * m; }
          out.push(x, y, z, ...nn, ...col.map(v => v * 0.8));
        }
      }
    }
    return { out, tops, k };
    };
    let k = Math.max(1, Math.floor(Math.sqrt(count * 0.8 / darkCount)));
    let built = sample(k);
    while (built.out.length / 9 > count && k > 1) built = sample(--k);
    const { out, tops } = built;
    // still too many (tiny screens): drop random points, not the last rows
    if (out.length / 9 > count) {
      const n9 = out.length / 9;
      for (let i = n9 - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); for (let t = 0; t < 9; t++) { const a = out[i * 9 + t]; out[i * 9 + t] = out[j * 9 + t]; out[j * 9 + t] = a; } }
      tops.length = 0;
      for (let i = 0; i < count; i++) if (out[i * 9 + 5] === 1) tops.push(i * 9);
    }
    // fit to exactly `count` points
    let pts = out.length / 9;
    while (pts > count) { out.length -= 9; pts--; }
    while (pts < count) {
      const t = tops[Math.floor(rnd() * tops.length)];
      for (let i = 0; i < 9; i++) out.push(out[t + i]);
      out[out.length - 9] += (rnd() - 0.5) * m * 0.8 / k;
      out[out.length - 8] += (rnd() - 0.5) * m * 0.8 / k;
      pts++;
    }
    return out;
  }

  // Start point for the intro: a cloud above the screen that falls into the box.
  function buildScatter(count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push((rnd() - 0.5) * 9, 5.5 + rnd() * 7, (rnd() - 0.5) * 6, 0, -1, 0, 1, 1, 1);
    }
    return out;
  }

  // Reorder `flat` (same length as the box) so that the i-th box point and the
  // i-th QR point are near the same height: the top of the box flies to the top
  // of the code, so the flight looks like it pours rather than scrambles.
  function pairWithBox(flat, box) {
    const n = box.n;
    const byY = (getY) => Array.from({ length: n }, (_, i) => i).map(i => [i, getY(i) + (hash2(i, 1.7) - 0.5) * 0.6]).sort((a, b) => b[1] - a[1]).map(a => a[0]);
    const boxOrder = byY(i => box.pos[i * 3 + 1]);
    const qOrder = byY(i => flat[i * 9 + 1] / 1.5);
    const res = new Array(flat.length);
    for (let j = 0; j < n; j++) {
      const bi = boxOrder[j], qi = qOrder[j];
      for (let k = 0; k < 9; k++) res[bi * 9 + k] = flat[qi * 9 + k];
    }
    return { res, boxOrder };
  }

  // Top view: the code lies on the plane of the lid. Map QR coordinates
  // (x right, y up, z out of the code) to box coordinates (x, up, z): the code
  // faces up, and its top row is at the far side of the box.
  // The code lies a little below the middle of the box and a little smaller
  // than the standing tag, so the lid with its paper frame fits the screen.
  const TOP_S = 0.84, TOP_Y = -0.6;
  function qrToTop(flat) {
    const out = flat.slice();
    for (let i = 0; i < out.length; i += 9) {
      const y = flat[i + 1], z = flat[i + 2], ny = flat[i + 4], nz = flat[i + 5];
      out[i] = flat[i] * TOP_S; out[i + 1] = z + TOP_Y; out[i + 2] = -y * TOP_S;
      out[i + 4] = nz; out[i + 5] = -ny;
    }
    return out;
  }

  // Pair box points with top-view QR points by where they sit seen from above:
  // both clouds are cut into rows of equal size (by z), then each row is sorted
  // by x. Each point lands near the spot right under it, so the box looks like
  // it flattens in place.
  function pairFromAbove(flat, box) {
    const n = box.n;
    const ROWS = Math.max(8, Math.round(Math.sqrt(n) / 2));
    const order = (getX, getZ) => {
      const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => getZ(a) - getZ(b));
      const out = [];
      for (let r = 0; r < ROWS; r++) {
        const row = idx.slice(Math.floor(r * n / ROWS), Math.floor((r + 1) * n / ROWS));
        row.sort((a, b) => getX(a) - getX(b));
        out.push(...row);
      }
      return out;
    };
    const bo = order(i => box.pos[i * 3], i => box.pos[i * 3 + 2]);
    const qo = order(i => flat[i * 9], i => flat[i * 9 + 2]);
    const res = new Array(flat.length);
    for (let j = 0; j < n; j++) for (let k = 0; k < 9; k++) res[bo[j] * 9 + k] = flat[qo[j] * 9 + k];
    return res;
  }

  // ---------- state ----------
  const state = {
    mode: 'box',          // 'box' | 'qr'
    tr: null,             // { from, to, t0, dur }
    yaw: 0.6, yawVel: 0, autoYaw: REDUCED ? 0 : 0.35,
    pitch: 0.36,
    qrYaw: 0, qrPitch: 0, settle: 0,
    style: START_STYLE,   // 'fly': points fly to a standing code · 'top': the box tilts and flattens into the code
    tilt: false,          // top view: the box follows topYaw/topPitch
    topYaw: 0, topPitch: 0, topBackYaw: 0.6,
    dragging: false,
    sparks: [],
    flakes: [],
    lastToggle: 0,
  };

  function boxRot() { return state.tilt ? [state.topYaw, state.topPitch] : [state.yaw, state.pitch + Math.sin(performance.now() / 1700) * 0.025]; }
  function topRot() { return [state.topYaw, state.topPitch]; }
  const qrName = () => state.style === 'top' ? 'qrTop' : 'qr';
  const shapeName = mode => mode === 'qr' ? qrName() : mode;
  function qrRot() { return [state.qrYaw, state.qrPitch]; }
  function scatterRot() { return [0, 0]; }

  function rebuild(keepMode) {
    seed = 1234567;
    const k = F / D; // px per world unit at the origin
    const step = (cw * 0.72) / k;
    const box = toShape(buildBox(step), boxRot);
    N = box.n;
    shapes.box = box;
    qr = makeQR(qrText);
    seed = 7654321;
    const qflat = buildQR(qr, N);
    const { res, boxOrder } = pairWithBox(qflat, box);
    shapes.qr = toShape(res, qrRot);
    shapes.qrTop = toShape(pairFromAbove(qrToTop(qflat), box), topRot);
    shapes.scatter = toShape(buildScatter(N), scatterRot);
    rank = new Float32Array(N);
    boxOrder.forEach((bi, j) => { rank[bi] = j / N; });
    jit = new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i++) jit[i] = rnd();
    // a flight in progress refers to the old arrays (old point count): land it
    state.tr = null;
    delete shapes.qrOld;
    const target = shapes[keepMode ? shapeName(state.mode) : 'scatter'];
    colCur = new Float32Array(target.col);
  }

  function rebuildQROnly() {
    seed = 7654321;
    const old = shapes[qrName()];
    qr = makeQR(qrText);
    const qflat = buildQR(qr, N);
    const { res } = pairWithBox(qflat, shapes.box);
    shapes.qr = toShape(res, qrRot);
    shapes.qrTop = toShape(pairFromAbove(qrToTop(qflat), shapes.box), topRot);
    if (state.mode === 'qr') {
      shapes.qrOld = old;
      state.settle = 0;
      state.tr = { from: 'qrOld', to: qrName(), t0: performance.now(), dur: 1300 };
    }
  }

  function recolor() {
    const keep = state.mode;
    seed = 1234567;
    const k = F / D, step = (cw * 0.72) / k;
    const box = toShape(buildBox(step), boxRot);
    if (box.n !== N) { rebuild(true); return; }
    shapes.box.col = box.col;
    seed = 7654321;
    const qflat = buildQR(qr, N);
    const { res } = pairWithBox(qflat, shapes.box);
    shapes.qr.col = toShape(res, qrRot).col;
    shapes.qrTop.col = toShape(pairFromAbove(qrToTop(qflat), shapes.box), topRot).col;
    state.mode = keep;
  }

  // ---------- transitions ----------
  function toggle() {
    const now = performance.now();
    if (now - state.lastToggle < 350) return;
    state.lastToggle = now;
    if (state.tr) return; // let the current flight land first
    const top = state.style === 'top';
    if (state.mode === 'box') {
      state.mode = 'qr';
      state.settle = 0;
      if (top) {
        // start the tilt from the box's current pose, the short way round
        let y = state.yaw % (Math.PI * 2);
        if (y > Math.PI) y -= Math.PI * 2;
        if (y < -Math.PI) y += Math.PI * 2;
        state.topYaw = y; state.topPitch = state.pitch; state.tilt = true;
        state.tr = { from: 'box', to: 'qrTop', t0: now, dur: REDUCED ? 900 : 2000, soft: true };
      } else {
        state.qrYaw = -0.95; state.qrPitch = 0.55;
        state.tr = { from: 'box', to: 'qr', t0: now, dur: REDUCED ? 900 : 2300 };
        burst();
      }
    } else {
      state.mode = 'box';
      state.settle = 0;
      const from = qrName();
      state.tr = { from, to: 'box', t0: now, dur: REDUCED ? 900 : (top ? 1900 : 2100), soft: top };
    }
    updateHint();
    document.dispatchEvent(new CustomEvent('gift:mode', { detail: state.mode }));
  }

  function burst() {
    const [px, py] = project(0, lidTop + 0.2, 0, boxRot());
    const pal = PALETTES[paletteIdx];
    for (let i = 0; i < 90; i++) {
      const a = rnd() * Math.PI * 2, s = 120 + rnd() * 420;
      state.sparks.push({
        x: px, y: py, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 260, life: 0, max: 0.8 + rnd() * 0.9,
        c: hex(rnd() < 0.5 ? pal.spark : rnd() < 0.5 ? pal.ribbon : pal.paper), ch: '*+x·'[Math.floor(rnd() * 4)],
      });
    }
  }

  // ---------- projection ----------
  function project(x, y, z, rot) {
    const [yaw, pitch] = rot;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    const dz = D - z2;
    return [CX + F * x1 / dz, CY - F * y2 / dz, dz];
  }

  // ---------- resize ----------
  function resize() {
    W = canvas.clientWidth; H = canvas.clientHeight;
    DPR = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [canvas, glyphs]) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
    const minDim = Math.min(W * 1.15, H);
    fontPx = clamp(Math.round(minDim / 78), 6, 12);
    cw = fontPx * 0.62; ch = fontPx * 1.02;
    cols = Math.ceil(W / cw); rows = Math.ceil(H / ch);
    const n = cols * rows;
    zbuf = new Float32Array(n); cR = new Float32Array(n); cG = new Float32Array(n); cB = new Float32Array(n);
    cL = new Float32Array(n); cFill = new Uint8Array(n);
    D = 9;
    F = minDim * 0.64 * D / 3.3;
    CX = W / 2; CY = H * 0.53;
    blurA.width = Math.max(1, Math.round(W / 3)); blurA.height = Math.max(1, Math.round(H / 3));
    blurB.width = Math.max(1, Math.round(W / 9)); blurB.height = Math.max(1, Math.round(H / 9));
    if (!state.flakes.length) {
      for (let i = 0; i < 140; i++) state.flakes.push({ x: Math.random(), y: Math.random(), s: 0.01 + Math.random() * 0.03, d: Math.random(), ch: SNOW[Math.floor(Math.random() * SNOW.length)] });
    }
  }

  // ---------- frame ----------
  const L = (() => { const v = [-0.72, 0.62, 0.42]; const l = Math.hypot(...v); return v.map(x => x / l); })();
  const Hh = (() => { const v = [L[0], L[1], L[2] + 1]; const l = Math.hypot(...v); return v.map(x => x / l); })();
  let last = performance.now();
  let autoTimer = 0;

  function frame(now) {
    requestAnimationFrame(frame); // first, so one bad frame cannot stop the loop
    const dt = Math.min(0.05, (now - last) / 1000); last = now;

    // rotation
    if (!state.dragging && !state.tilt) {
      state.yawVel *= Math.pow(0.04, dt);
      state.yaw += (state.autoYaw + state.yawVel) * dt;
    }
    if (state.tilt && !state.dragging) {
      // top view: tilt until we look straight down, or tilt back up
      const goal = state.mode === 'qr' ? [0, Math.PI / 2] : [state.topBackYaw, state.pitch];
      const k = 1 - Math.pow(0.07, dt);
      state.topYaw += (goal[0] - state.topYaw) * k;
      state.topPitch += (goal[1] - state.topPitch) * k;
      if (Math.abs(goal[0] - state.topYaw) < 0.0015 && Math.abs(goal[1] - state.topPitch) < 0.0015) {
        state.topYaw = goal[0]; state.topPitch = goal[1];
        if (state.mode === 'box' && !state.tr) { state.tilt = false; state.yaw = state.topYaw; state.yawVel = 0; }
      }
    }
    if (state.mode === 'qr' && state.style === 'fly' && !state.dragging) {
      const k = 1 - Math.pow(0.02, dt);
      state.qrYaw += (0 - state.qrYaw) * k;
      state.qrPitch += (0 - state.qrPitch) * k;
      if (Math.abs(state.qrYaw) < 0.0015 && Math.abs(state.qrPitch) < 0.0015) { state.qrYaw = 0; state.qrPitch = 0; }
    }
    const flat = PLATE && state.mode === 'qr' && !state.tr && (state.style === 'top'
      ? state.topYaw === 0 && state.topPitch === Math.PI / 2
      : state.qrYaw === 0 && state.qrPitch === 0);
    state.settle += ((flat ? 1 : 0) - state.settle) * (1 - Math.pow(flat ? 0.05 : 0.0001, dt));
    if (state.settle < 0.002) state.settle = 0;

    if (AUTO && !state.tr) {
      autoTimer += dt;
      if (autoTimer > (state.mode === 'qr' ? 4.5 : 5.5)) { autoTimer = 0; toggle(); }
    }

    // transition progress
    let A, B, p = 1;
    const tr = state.tr;
    if (tr) {
      p = (now - tr.t0) / tr.dur;
      if (p >= 1) { state.tr = null; p = 1; if (pendingText !== null) { const t = pendingText; pendingText = null; setTimeout(() => setText(t), 0); } }
      A = shapes[tr.from]; B = shapes[tr.to];
    } else {
      A = B = shapes[shapeName(state.mode)];
    }
    const rA = A.rot(), rB = B.rot();
    const cyA = Math.cos(rA[0]), syA = Math.sin(rA[0]), cpA = Math.cos(rA[1]), spA = Math.sin(rA[1]);
    const cyB = Math.cos(rB[0]), syB = Math.sin(rB[0]), cpB = Math.cos(rB[1]), spB = Math.sin(rB[1]);

    zbuf.fill(1e9); cFill.fill(0);
    const pa = A.pos, pb = B.pos, na = A.nrm, nb = B.nrm, ca = A.col, cb = B.col;
    const colK = 1 - Math.pow(0.002, dt);
    const intro = tr && tr.from === 'scatter';
    const soft = !!(tr && tr.soft);

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      // local progress: points near the top leave first
      let e = 1;
      if (tr) {
        const delay = intro ? (1 - rank[i]) * 0.3 + jit[i * 4] * 0.22 : soft ? rank[i] * 0.3 + jit[i * 4] * 0.22 : rank[i] * 0.42 + jit[i * 4] * 0.1;
        e = clamp((p - delay) / (1 - 0.52), 0, 1);
        e = ease(e);
      }
      // world position of A and B
      let ax = pa[i3], ay = pa[i3 + 1], az = pa[i3 + 2];
      let x1 = ax * cyA + az * syA, z1 = -ax * syA + az * cyA;
      const AX = x1, AY = ay * cpA - z1 * spA, AZ = ay * spA + z1 * cpA;
      let wx, wy, wz, nx, ny, nz;
      if (e >= 1 || A === B) {
        const bx = pb[i3], by = pb[i3 + 1], bz = pb[i3 + 2];
        x1 = bx * cyB + bz * syB; z1 = -bx * syB + bz * cyB;
        wx = x1; wy = by * cpB - z1 * spB; wz = by * spB + z1 * cpB;
        const mx = nb[i3], my = nb[i3 + 1], mz = nb[i3 + 2];
        x1 = mx * cyB + mz * syB; z1 = -mx * syB + mz * cyB;
        nx = x1; ny = my * cpB - z1 * spB; nz = my * spB + z1 * cpB;
      } else if (e <= 0) {
        wx = AX; wy = AY; wz = AZ;
        const mx = na[i3], my = na[i3 + 1], mz = na[i3 + 2];
        x1 = mx * cyA + mz * syA; z1 = -mx * syA + mz * cyA;
        nx = x1; ny = my * cpA - z1 * spA; nz = my * spA + z1 * cpA;
      } else {
        const bx = pb[i3], by = pb[i3 + 1], bz = pb[i3 + 2];
        x1 = bx * cyB + bz * syB; z1 = -bx * syB + bz * cyB;
        const BX = x1, BY = by * cpB - z1 * spB, BZ = by * spB + z1 * cpB;
        // normals
        let mx = na[i3], my = na[i3 + 1], mz = na[i3 + 2];
        x1 = mx * cyA + mz * syA; z1 = -mx * syA + mz * cyA;
        const NAx = x1, NAy = my * cpA - z1 * spA, NAz = my * spA + z1 * cpA;
        mx = nb[i3]; my = nb[i3 + 1]; mz = nb[i3 + 2];
        x1 = mx * cyB + mz * syB; z1 = -mx * syB + mz * cyB;
        const NBx = x1, NBy = my * cpB - z1 * spB, NBz = my * spB + z1 * cpB;
        // cubic bezier: out along A's normal and up, in from the camera side
        const j1 = 0.4 + jit[i * 4 + 1], j2 = jit[i * 4 + 2], j3 = 0.5 + jit[i * 4 + 3];
        let c1x, c1y, c1z, c2x, c2y, c2z;
        if (soft) {
          // top view: a short hop off the surface and down onto the code
          c1x = AX + NAx * 0.35 * j1; c1y = AY + NAy * 0.35 * j1; c1z = AZ + NAz * 0.35 * j1;
          c2x = BX + NBx * 0.6 * j3; c2y = BY + NBy * 0.6 * j3; c2z = BZ + NBz * 0.6 * j3;
        } else {
          c1x = AX + NAx * 1.5 * j1 + (j2 - 0.5) * 1.4; c1y = AY + NAy * 1.5 * j1 + 1.3 * j2; c1z = AZ + NAz * 1.5 * j1;
          c2x = BX + (j2 - 0.5) * 0.6; c2y = BY + 0.3 * j1; c2z = BZ + 1.6 * j3;
        }
        const u = 1 - e, uu = u * u, ee = e * e;
        const b0 = uu * u, b1 = 3 * uu * e, b2 = 3 * u * ee, b3 = ee * e;
        wx = AX * b0 + c1x * b1 + c2x * b2 + BX * b3;
        wy = AY * b0 + c1y * b1 + c2y * b2 + BY * b3;
        wz = AZ * b0 + c1z * b1 + c2z * b2 + BZ * b3;
        nx = NAx + (NBx - NAx) * e; ny = NAy + (NBy - NAy) * e; nz = NAz + (NBz - NAz) * e;
        const ln = Math.hypot(nx, ny, nz) || 1; nx /= ln; ny /= ln; nz /= ln;
      }
      // colour (eased so palette changes fade)
      const tr0 = ca[i3] + (cb[i3] - ca[i3]) * e, tg0 = ca[i3 + 1] + (cb[i3 + 1] - ca[i3 + 1]) * e, tb0 = ca[i3 + 2] + (cb[i3 + 2] - ca[i3 + 2]) * e;
      colCur[i3] += (tr0 - colCur[i3]) * colK; colCur[i3 + 1] += (tg0 - colCur[i3 + 1]) * colK; colCur[i3 + 2] += (tb0 - colCur[i3 + 2]) * colK;

      const moving = e > 0 && e < 1;
      if (!moving && nz < -0.08 && !intro) continue; // back face
      const dz = D - wz;
      if (dz < 0.5) continue;
      const sx = CX + F * wx / dz, sy = CY - F * wy / dz;
      const cx = (sx / cw) | 0, cy = (sy / ch) | 0;
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      const ci = cy * cols + cx;
      if (dz >= zbuf[ci]) continue;
      zbuf[ci] = dz;
      // light
      const diff = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      const nh = Math.max(0, nx * Hh[0] + ny * Hh[1] + nz * Hh[2]);
      const fill = Math.max(0, nx * 0.55 - ny * 0.1 + nz * 0.83);
      let lum = 0.46 + 0.5 * diff + 0.12 * fill + 0.45 * Math.pow(nh, 22) + (hash2(i, 0.3) - 0.5) * 0.14;
      if (moving) lum = Math.max(lum, (soft ? 0.7 : 0.95) * Math.sin(Math.PI * e));
      if (intro && moving) lum *= 0.5 + 0.5 * e;
      cL[ci] = clamp(lum, 0, 1);
      cR[ci] = colCur[i3]; cG[ci] = colCur[i3 + 1]; cB[ci] = colCur[i3 + 2];
      cFill[ci] = 1;
    }

    // floor shadow (only under the box)
    const boxVis = state.mode === 'box' ? (tr ? clamp(p * 1.4 - 0.2, 0, 1) : 1) : (tr ? clamp(1 - p * 2, 0, 1) : 0);
    const pal = PALETTES[paletteIdx];
    if (boxVis > 0.01) {
      const [fx, fy] = project(0, BODY.y0, 0, [0, state.pitch]);
      const rx = F * 1.9 / D, ry = rx * 0.22;
      const rc = hex(pal.ribbon);
      const x0 = Math.max(0, ((fx - rx) / cw) | 0), x1c = Math.min(cols - 1, ((fx + rx) / cw) | 0);
      const y0 = Math.max(0, ((fy - ry) / ch) | 0), y1c = Math.min(rows - 1, ((fy + ry) / ch) | 0);
      for (let y = y0; y <= y1c; y++) for (let x = x0; x <= x1c; x++) {
        const ci = y * cols + x;
        if (cFill[ci]) continue;
        const dx = ((x + 0.5) * cw - fx) / rx, dy = ((y + 0.5) * ch - fy) / ry;
        const r = dx * dx + dy * dy;
        if (r > 1) continue;
        cFill[ci] = 2;
        cL[ci] = (1 - r) * 0.28 * boxVis * (0.7 + 0.3 * hash2(x, y));
        cR[ci] = rc[0]; cG[ci] = rc[1]; cB[ci] = rc[2];
      }
    }

    // sparks
    for (let s = state.sparks.length - 1; s >= 0; s--) {
      const k = state.sparks[s];
      k.life += dt;
      if (k.life > k.max) { state.sparks.splice(s, 1); continue; }
      k.vy += 520 * dt; k.vx *= Math.pow(0.3, dt); k.vy *= Math.pow(0.5, dt);
      k.x += k.vx * dt; k.y += k.vy * dt;
      const cx = (k.x / cw) | 0, cy = (k.y / ch) | 0;
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      const ci = cy * cols + cx;
      cFill[ci] = 3; cL[ci] = 1 - k.life / k.max; cR[ci] = k.c[0]; cG[ci] = k.c[1]; cB[ci] = k.c[2];
      zbuf[ci] = -k.ch.charCodeAt(0); // carry the glyph
    }

    draw(now, dt);
  }

  function draw(now, dt) {
    const s = state.settle;
    // 1. glyphs to an offscreen canvas
    gctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    gctx.clearRect(0, 0, W, H);
    gctx.font = `500 ${fontPx}px "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace`;
    gctx.textBaseline = 'top';
    let lastStyle = '';
    for (let cy = 0; cy < rows; cy++) {
      const row = cy * cols;
      for (let cx = 0; cx < cols; cx++) {
        const ci = row + cx;
        const f = cFill[ci];
        if (!f) continue;
        const l = cL[ci];
        let g;
        if (f === 3) g = String.fromCharCode(-zbuf[ci]);
        else {
          const idx = Math.min(RAMP.length - 1, Math.floor(l * RAMP.length));
          g = RAMP[idx];
          if (g === ' ') continue;
        }
        const k = f === 2 ? 0.35 + l : (0.18 + 0.95 * l);
        const r = Math.min(255, cR[ci] * k * 255) | 0, gg = Math.min(255, cG[ci] * k * 255) | 0, b = Math.min(255, cB[ci] * k * 255) | 0;
        const style = f === 3 ? `rgba(${r},${gg},${b},${l.toFixed(2)})` : `rgb(${r},${gg},${b})`;
        if (style !== lastStyle) { gctx.fillStyle = style; lastStyle = style; }
        gctx.fillText(g, cx * cw, cy * ch);
      }
    }

    // 2. compose: glow, glyphs, and when the code is flat, solid modules
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const bctx = blurA.getContext('2d'), b2 = blurB.getContext('2d');
    bctx.clearRect(0, 0, blurA.width, blurA.height);
    bctx.drawImage(glyphs, 0, 0, blurA.width, blurA.height);
    b2.clearRect(0, 0, blurB.width, blurB.height);
    b2.drawImage(blurA, 0, 0, blurB.width, blurB.height);
    ctx.imageSmoothingEnabled = true;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.85 * (1 - s);
    ctx.drawImage(blurB, 0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 0.35 * (1 - s);
    ctx.drawImage(blurA, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1 - s;
    ctx.drawImage(glyphs, 0, 0);
    ctx.globalAlpha = 1;

    if (s > 0) drawPlate(s);

    // 3. snow, in the empty cells only
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.font = gctx.font; ctx.textBaseline = 'top';
    const qrBox = s > 0.02 ? tagRect() : null;
    for (const fl of state.flakes) {
      fl.y += fl.s * dt * (REDUCED ? 0.3 : 1);
      fl.x += Math.sin(now / 1500 + fl.d * 6) * 0.0006;
      if (fl.y > 1.02) { fl.y = -0.02; fl.x = Math.random(); }
      const x = fl.x * W, y = fl.y * H;
      const cx = (x / cw) | 0, cy = (y / ch) | 0;
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      if (cFill[cy * cols + cx]) continue;
      if (qrBox && x > qrBox[0] && x < qrBox[2] && y > qrBox[1] && y < qrBox[3]) continue;
      ctx.fillStyle = `rgba(230,236,255,${(0.25 + fl.d * 0.55).toFixed(2)})`;
      ctx.fillText(fl.ch, cx * cw, cy * ch);
    }
  }

  // The settled code becomes a gift tag: a cream card with the modules in dark
  // ink, so any phone camera can read it (light-on-dark codes and mixed bright
  // colours confuse many scanners). The glyphs are cut into the modules, so it
  // still reads as ASCII.
  // Project a point given in QR coordinates, for whichever style is showing.
  function projectQR(x, y, z) {
    return state.style === 'top' ? project(x * TOP_S, z + TOP_Y, -y * TOP_S, topRot()) : project(x, y, z, qrRot());
  }

  // Screen rectangle around the code, `top` / `side` / `bottom` modules out.
  function codeRect(top, side, bottom) {
    const { size, m } = qr;
    const h = size / 2, z = m * 0.45;
    const [x0, y0] = projectQR(-h - m * side, h + m * top, z);
    const [x1, y1] = projectQR(h + m * side, -h - m * bottom, z);
    return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
  }

  // At least 4 empty modules (the QR quiet zone) on every side. The tag has
  // more on top for the punched hole and more below for the caption. The lid
  // (top view) has a frame of wrapping paper around its label.
  const LABEL = 4.2, FRAME = 5.4;
  function tagRect() {
    return state.style === 'top' ? codeRect(FRAME, FRAME, FRAME) : codeRect(6.6, 4.2, 6.8);
  }

  function inkFor(pal, r, c, n) {
    if (isFinder(r, c, n)) return hex(pal.ink2);
    return hash2(r * 3.1, c * 7.7) > 0.9 ? hex(pal.ink2) : hex(pal.ink);
  }

  function drawPlate(s) {
    const pal = PALETTES[paletteIdx];
    const { n, m, dark } = qr;
    const half = (n - 1) / 2, z = m * 0.45;
    const top = state.style === 'top';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.save();
    const [cx0, , cx1] = codeRect(0, 0, 0);
    const mpx = (cx1 - cx0) / n; // module size in px
    const lift = top ? 0 : (1 - s) * 18;
    ctx.globalAlpha = s;
    const rr = (r, rad) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(r[0], r[1] + lift, r[2] - r[0], r[3] - r[1], rad); else ctx.rect(r[0], r[1] + lift, r[2] - r[0], r[3] - r[1]); };

    if (top) {
      // the lid seen from above: a frame of wrapping paper around a cream label
      const outer = codeRect(FRAME, FRAME, FRAME), inner = codeRect(LABEL, LABEL, LABEL);
      ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 10;
      const pc = hex(pal.paper).map(v => (v * 0.9 * 255) | 0);
      ctx.fillStyle = `rgb(${pc.join(',')})`;
      rr(outer, mpx * 0.6); ctx.fill();
      ctx.shadowColor = 'transparent';
      // ribbon stubs that run under the label, from the middle of each side
      const rc = pal.ribbon, w = mpx * 1.8, mx = (outer[0] + outer[2]) / 2, my = (outer[1] + outer[3]) / 2;
      ctx.fillStyle = rc;
      ctx.fillRect(mx - w / 2, outer[1], w, inner[1] - outer[1]);
      ctx.fillRect(mx - w / 2, inner[3], w, outer[3] - inner[3]);
      ctx.fillRect(outer[0], my - w / 2, inner[0] - outer[0], w);
      ctx.fillRect(inner[2], my - w / 2, outer[2] - inner[2], w);
      ctx.fillStyle = pal.tag;
      rr(inner, mpx * 0.8); ctx.fill();
    } else {
    // the tag
    const [tx0, ty0, tx1, ty1] = tagRect();
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 18;
    ctx.fillStyle = pal.tag;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(tx0, ty0 + lift, tx1 - tx0, ty1 - ty0, mpx * 1.4);
    else ctx.rect(tx0, ty0 + lift, tx1 - tx0, ty1 - ty0);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    // punched hole with a loop of ribbon
    const hx = (tx0 + tx1) / 2, hy = ty0 + lift + mpx * 1.6;
    ctx.fillStyle = '#07060b';
    ctx.beginPath(); ctx.arc(hx, hy, mpx * 0.55, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = pal.ribbon; ctx.lineWidth = Math.max(2, mpx * 0.35); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.bezierCurveTo(hx - mpx * 2, hy - mpx * 5, hx + mpx * 3, hy - mpx * 7, hx + mpx * 1.5, hy - mpx * 10); ctx.stroke();
    // caption
    ctx.fillStyle = pal.ink2;
    ctx.font = `500 ${Math.max(10, mpx * 1.15).toFixed(1)}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('— for you —', hx, ty1 + lift - mpx * 3);
    ctx.textAlign = 'start';
    }

    // the modules
    const path = new Path2D();
    const byColor = new Map();
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!dark[r * n + c]) continue;
      const x0 = (c - half - 0.5) * m, y0 = -(r - half - 0.5) * m;
      const [ax, ay] = projectQR(x0, y0, z);
      const [bx, by] = projectQR(x0 + m, y0 - m, z);
      // snap the edges to device pixels: neighbours share an edge exactly, so
      // there are no seams and no module grows into the light space next to it
      const sx0 = Math.round(ax * DPR) / DPR, sx1 = Math.round(bx * DPR) / DPR;
      const sy0 = Math.round((ay + lift) * DPR) / DPR, sy1 = Math.round((by + lift) * DPR) / DPR;
      const rect = [sx0, sy0, sx1 - sx0, sy1 - sy0];
      path.rect(...rect);
      const col = inkFor(pal, r, c, n);
      const key = col.join(',');
      if (!byColor.has(key)) byColor.set(key, { col, rects: [] });
      byColor.get(key).rects.push(rect);
    }
    for (const { col, rects } of byColor.values()) {
      ctx.fillStyle = `rgb(${col.map(v => (v * 255) | 0).join(',')})`;
      ctx.beginPath();
      for (const rc of rects) ctx.rect(...rc);
      ctx.fill();
    }
    // cut the glyphs into the modules: the letters show as darker ink
    ctx.clip(path);
    ctx.setTransform(1, 0, 0, 1, 0, lift * DPR);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 0.2 * s * clamp((mpx - 5) / 6, 0, 1); // no texture on tiny modules
    ctx.drawImage(glyphs, 0, 0);
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // ---------- hint + input ----------
  function updateHint() {
    if (!hintEl) return;
    hintEl.textContent = state.mode === 'box' ? 'tap the gift to unwrap it' : 'scan me · tap to wrap it back up';
  }

  let down = null;
  canvas.addEventListener('pointerdown', e => {
    if (down || e.button !== 0) return; // one pointer at a time, main button only
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, ly: e.clientY, lt: performance.now() };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!down || e.pointerId !== down.id) return;
    const dx = e.clientX - down.lx, dy = e.clientY - down.ly;
    if (!state.dragging && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) state.dragging = true;
    if (state.dragging) {
      const t = performance.now(), ddt = Math.max(1, t - down.lt) / 1000;
      if (state.mode === 'box') {
        state.yaw += dx * 0.008;
        state.yawVel = clamp(dx * 0.008 / ddt, -12, 12);
      } else if (state.style === 'top') {
        state.topYaw = clamp(state.topYaw + dx * 0.006, -1.2, 1.2);
        state.topPitch = clamp(state.topPitch - dy * 0.006, 0.6, Math.PI / 2 + 0.6);
      } else {
        state.qrYaw = clamp(state.qrYaw + dx * 0.006, -1.2, 1.2);
        state.qrPitch = clamp(state.qrPitch + dy * 0.006, -0.9, 0.9);
      }
      down.lx = e.clientX; down.ly = e.clientY; down.lt = t;
    }
  });
  const end = e => {
    if (!down || e.pointerId !== down.id) return;
    const wasDrag = state.dragging;
    state.dragging = false;
    if (!wasDrag && performance.now() - down.t < 450) toggle();
    down = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', e => { if (down && e.pointerId === down.id) { down = null; state.dragging = false; } });

  window.addEventListener('keydown', e => {
    const tg = e.target;
    if (tg && (tg.closest && tg.closest('input, textarea, button, a, select, [contenteditable]'))) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); }
    else if (e.key === 'p' || e.key === 'P') setPalette((paletteIdx + 1) % PALETTES.length);
    else if (e.key === 't' || e.key === 'T') setStyle(state.style === 'top' ? 'fly' : 'top');
    else if (e.key === 'ArrowLeft') state.yawVel -= 2.5;
    else if (e.key === 'ArrowRight') state.yawVel += 2.5;
  });

  // Switch between the two styles. When the code is showing, it moves to the
  // other style's place: it lies down (top view) or stands up (fly).
  function setStyle(st) {
    st = st === 'top' ? 'top' : 'fly';
    if (st === state.style || state.tr) return false;
    const from = qrName();
    state.style = st;
    if (state.mode === 'qr') {
      state.settle = 0;
      if (st === 'top') { state.tilt = true; state.topYaw = 0; state.topPitch = 0; }
      else { state.tilt = false; state.qrYaw = 0; state.qrPitch = 1.1; }
      state.tr = { from, to: qrName(), t0: performance.now(), dur: 1400, soft: true };
    }
    document.dispatchEvent(new CustomEvent('gift:style', { detail: st }));
    return true;
  }

  // ---------- public API for the panel ----------
  function setPalette(i) {
    paletteIdx = i;
    recolor();
    document.dispatchEvent(new CustomEvent('gift:palette', { detail: PALETTES[i] }));
  }
  function setText(t) {
    const full = t || DEFAULT_TEXT;
    const next = fitText(full);
    document.dispatchEvent(new CustomEvent('gift:text', { detail: { cut: next !== full } }));
    if (state.tr) { pendingText = next; return; } // land the current flight first
    if (next === qrText) return;
    qrText = next;
    rebuildQROnly();
  }
  window.gift = {
    palettes: PALETTES,
    get palette() { return PALETTES[paletteIdx]; },
    get text() { return qrText; },
    get mode() { return state.mode; },
    setPalette, setText, toggle, setStyle, get style() { return state.style; }, maxBytes: MAX_BYTES,
    defaultText: DEFAULT_TEXT,
  };

  // ---------- start ----------
  let resizeT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { resize(); rebuild(true); }, 150);
  });

  qrText = fitText(qrText);
  resize();
  rebuild(false);
  if (START_OPEN) {
    state.mode = 'qr'; state.qrYaw = 0; state.qrPitch = 0; state.settle = PLATE ? 1 : 0;
    if (state.style === 'top') { state.tilt = true; state.topYaw = 0; state.topPitch = Math.PI / 2; }
    colCur = new Float32Array(shapes[qrName()].col);
  } else {
    state.tr = { from: 'scatter', to: 'box', t0: performance.now(), dur: REDUCED ? 600 : 2400 };
  }
  updateHint();
  if (!UI) document.documentElement.classList.add('no-ui');
  requestAnimationFrame(frame);
})();

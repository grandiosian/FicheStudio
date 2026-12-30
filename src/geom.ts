import type { ArrowHead, Mat, ShapeNode, Stroke, SubPath, Vec } from "./model";

export const fmt = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toString();
  return s === "-0" ? "0" : s;
};

/** Tirets d'un contour, en unités de la page. Affinity les équilibre : sur une ligne droite, un nombre entier de motifs,
 *  avec un demi-tiret à chaque bout. */
export function dashOf(stroke: Stroke, subpaths?: SubPath[]): { array: number[]; offset: number } | null {
  if (!stroke.dash?.length) return null;
  const array = stroke.dash.map((d) => Math.max(d, 0.01) * stroke.width);
  const sp = subpaths?.length === 1 ? subpaths[0] : null, [a, b] = sp?.points ?? [];
  if (!sp || sp.closed || sp.points.length !== 2) return { array, offset: 0 };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  // une ligne importée garde des poignées, posées sur elle-même : seule une vraie courbe est laissée telle quelle
  const bends = (h?: Vec) => !!h && Math.abs((h.x - a.x) * (b.y - a.y) - (h.y - a.y) * (b.x - a.x)) > 0.5 * len;
  if (!len || bends(a.out) || bends(b.in)) return { array, offset: 0 };
  const period = array.reduce((x, y) => x + y, 0) * (array.length % 2 ? 2 : 1);
  const k = len / period / Math.max(1, Math.round(len / period));
  return { array: array.map((d) => d * k), offset: (array[0] * k) / 2 };
}

export function mul(m: Mat, n: Mat): Mat {
  // m ∘ n : applique n puis m
  const [a, b, c, d, e, f] = m;
  const [A, B, C, D, E, F] = n;
  return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

export function inv(m: Mat): Mat {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1e-12;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export const apply = (m: Mat, p: Vec): Vec => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const scaleAt = (sx: number, sy: number, o: Vec): Mat => [sx, 0, 0, sy, o.x - sx * o.x, o.y - sy * o.y];
export function rotateAt(rad: number, o: Vec): Mat {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [c, s, -s, c, o.x - c * o.x + s * o.y, o.y - s * o.x - c * o.y];
}
export const isIdentity = (m: Mat) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
export const svgMatrix = (m: Mat) => `matrix(${m.map(fmt).join(" ")})`;
export const scaleOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
export const rotationOf = (m: Mat) => Math.atan2(m[1], m[0]);

export interface Box { x: number; y: number; w: number; h: number }
export function boxOfPoints(pts: Vec[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const unionBox = (a: Box | null, b: Box): Box =>
  !a ? b : boxOfPoints([{ x: a.x, y: a.y }, { x: a.x + a.w, y: a.y + a.h }, { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]);
export const transformBox = (m: Mat, b: Box): Box =>
  boxOfPoints([{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }].map((p) => apply(m, p)));

// ------------------------------------------------------------------ tracés

export function subpathsToD(sps: SubPath[]): string {
  const out: string[] = [];
  for (const sp of sps) {
    const pts = sp.points;
    if (!pts.length) continue;
    out.push(`M${fmt(pts[0].x)},${fmt(pts[0].y)}`);
    const n = sp.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (a.out || b.in) {
        const c1 = a.out ?? a, c2 = b.in ?? b;
        out.push(`C${fmt(c1.x)},${fmt(c1.y)} ${fmt(c2.x)},${fmt(c2.y)} ${fmt(b.x)},${fmt(b.y)}`);
      } else out.push(`L${fmt(b.x)},${fmt(b.y)}`);
    }
    if (sp.closed) out.push("Z");
  }
  return out.join(" ");
}

export function subpathsBox(sps: SubPath[]): Box {
  const pts: Vec[] = [];
  for (const sp of sps) for (const p of sp.points) { pts.push(p); if (p.in) pts.push(p.in); if (p.out) pts.push(p.out); }
  return pts.length ? boxOfPoints(pts) : { x: 0, y: 0, w: 0, h: 0 };
}

const K = 0.5522847498; // poignées d'un quart de cercle

/** Forme paramétrique -> sous-chemins éditables (utilisé aussi pour « convertir en courbes »). */
export function shapeToSubpaths(s: ShapeNode): SubPath[] {
  const { x, y, w, h } = s;
  const x1 = x + w, y1 = y + h, cx = x + w / 2, cy = y + h / 2;
  switch (s.kind) {
    case "ellipse": {
      const rx = w / 2, ry = h / 2;
      return [{ closed: true, points: [
        { x: cx, y, in: { x: cx - rx * K, y }, out: { x: cx + rx * K, y } },
        { x: x1, y: cy, in: { x: x1, y: cy - ry * K }, out: { x: x1, y: cy + ry * K } },
        { x: cx, y: y1, in: { x: cx + rx * K, y: y1 }, out: { x: cx - rx * K, y: y1 } },
        { x, y: cy, in: { x, y: cy + ry * K }, out: { x, y: cy - ry * K } },
      ] }];
    }
    case "triangle":
      return [{ closed: true, points: [{ x: x + s.param * w, y }, { x: x1, y: y1 }, { x, y: y1 }] }];
    case "diamond":
      return [{ closed: true, points: [{ x: cx, y }, { x: x1, y: y + s.param * h }, { x: cx, y: y1 }, { x, y: y + s.param * h }] }];
    case "arrow": {
      const t = (s.param * h) / 2;
      // pointe : longueur et décalage de la base au ras du corps (proportionnels à la hauteur, comme Affinity)
      const head = s.head ? Math.min(w, s.head[0] * h) : Math.min(h, w / 2);
      const rx = x1 - head, ix = s.head ? Math.min(x1, Math.max(x, x1 - head - s.head[1] * h)) : rx;
      const right = s.head || !s.headLeft
        ? [{ x: ix, y: cy - t }, { x: rx, y }, { x: x1, y: cy }, { x: rx, y: y1 }, { x: ix, y: cy + t }]
        : [{ x: x1, y: cy - t }, { x: x1, y: cy + t }];
      let left = [{ x, y: cy + t }, { x, y: cy - t }];
      if (s.headLeft) {
        const lx = x + Math.min(w, s.headLeft[0] * h), jx = Math.max(x, Math.min(x1, lx + s.headLeft[1] * h));
        left = [{ x: jx, y: cy + t }, { x: lx, y: y1 }, { x, y: cy }, { x: lx, y }, { x: jx, y: cy - t }];
      }
      return [{ closed: true, points: [...right, ...left] }];
    }
    default: {
      const lim = Math.min(w, h) / 2;
      const [tl, tr, br, bl] = s.radius.map((r) => Math.max(0, Math.min(r, lim)));
      const pts: SubPath["points"] = [];
      const corner = (px: number, py: number, r: number, ax: number, ay: number, bx: number, by: number) => {
        // ax,ay : direction vers le point d'entrée ; bx,by : vers la sortie
        if (r <= 0) { pts.push({ x: px, y: py }); return; }
        const p1 = { x: px + ax * r, y: py + ay * r }, p2 = { x: px + bx * r, y: py + by * r };
        if (s.corner === "chamfer") { pts.push(p1, p2); return; }
        pts.push({ ...p1, out: { x: p1.x - ax * r * K, y: p1.y - ay * r * K } });
        pts.push({ ...p2, in: { x: p2.x - bx * r * K, y: p2.y - by * r * K } });
      };
      corner(x, y, tl, 0, 1, 1, 0);
      corner(x1, y, tr, -1, 0, 0, 1);
      corner(x1, y1, br, 0, -1, -1, 0);
      corner(x, y1, bl, 1, 0, 0, -1);
      return [{ closed: true, points: pts }];
    }
  }
}

export function shapeToD(s: ShapeNode): string {
  if (s.kind === "ellipse") {
    const rx = s.w / 2, ry = s.h / 2, cx = s.x + rx, cy = s.y + ry;
    return `M${fmt(cx - rx)},${fmt(cy)} A${fmt(rx)},${fmt(ry)} 0 1 0 ${fmt(cx + rx)},${fmt(cy)} A${fmt(rx)},${fmt(ry)} 0 1 0 ${fmt(cx - rx)},${fmt(cy)} Z`;
  }
  return subpathsToD(shapeToSubpaths(s));
}

// ---------------------------------------------------------------- pointes de flèche
// Mesurées dans Affinity (25 styles tracés avec un trait de 20 px) : une pointe pleine mesure 3 épaisseurs de
// trait de long et de large, à l'échelle sx / sy près. Repère de travail : pointe en (0 ; 0), u vers l'arrière.
const ARROW_UNIT = 3;

/** Contour de la pointe (u en arrière de l'extrémité, v en travers) et longueur de trait à retirer dessous. */
function headShape(ah: ArrowHead, w: number): { pts: [number, number][]; cut: number } {
  const L = ARROW_UNIT * w * ah.sx, H = (ARROW_UNIT * w * ah.sy) / 2;
  switch (ah.style) {
    case "barbed": return { pts: [[L, -H], [0, 0], [L, H], [L / 2, 0]], cut: L / 2 };
    case "curved": {
      const back = Array.from({ length: 9 }, (_, i) => { const t = 1 - i / 4; return [L * (1 - 0.2 * (1 - t * t)), H * t] as [number, number]; });
      return { pts: [[0, 0], ...back], cut: 0.8 * L };
    }
    case "chevron": {
      // deux branches de l'épaisseur du trait : l'axe s'arrête avant la pointe pour laisser la place à l'onglet
      const a = L / 2, len = Math.hypot(a, H) || 1, ex = (w / 2) * (H / len), ey = (w / 2) * (a / len);
      const tip = (w / 2) * (len / H);
      return { pts: [[0, 0], [tip + a - ex, H + ey], [tip + a + ex, H - ey], [2 * tip, 0], [tip + a + ex, ey - H], [tip + a - ex, -H - ey]], cut: tip };
    }
    case "disc": return { pts: Array.from({ length: 32 }, (_, i) => { const t = (i * Math.PI) / 16; return [(L / 2) * (1 - Math.cos(t)), H * Math.sin(t)] as [number, number]; }), cut: L / 2 };
    case "square": return { pts: [[0, -H], [0, H], [L, H], [L, -H]], cut: L / 2 };
    case "bar": return { pts: [[0, -2 * w * ah.sy], [0, 2 * w * ah.sy], [w, 2 * w * ah.sy], [w, -2 * w * ah.sy]], cut: w / 2 };
    default: return { pts: [[L, -H], [0, 0], [L, H]], cut: 0.8 * L };
  }
}

/** Extrémité d'un chemin ouvert, coupée à la distance `k` de son bout : bout `p`, point de coupe `q`, direction de
 *  la pointe `d` (de la coupe vers le bout : sur une courbe, Affinity pose la pointe sur la corde, pas sur la
 *  tangente) et poignées du morceau qui reste. */
function cutEnd(sp: SubPath, atEnd: boolean, k: number): { p: Vec; q: Vec; d: Vec; near?: Vec; far?: Vec } | null {
  const pts = sp.points;
  if (sp.closed || pts.length < 2) return null;
  const a = atEnd ? pts[pts.length - 1] : pts[0];
  const b = atEnd ? pts[pts.length - 2] : pts[1];
  const near = atEnd ? a.in : a.out, far = atEnd ? b.out : b.in;
  const p = { x: a.x, y: a.y };
  const dir = (q: Vec) => { const l = Math.hypot(p.x - q.x, p.y - q.y); return l > 1e-9 ? { x: (p.x - q.x) / l, y: (p.y - q.y) / l } : null; };
  const mix = (u: Vec, v: Vec, t: number) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  if ((near || far) && k > 0) {
    const c1 = near ?? p, c2 = far ?? b;
    const split = (t: number) => {
      const p01 = mix(p, c1, t), p12 = mix(c1, c2, t), p23 = mix(c2, b, t), l = mix(p01, p12, t), r = mix(p12, p23, t);
      return { q: mix(l, r, t), near: r, far: p23 };
    };
    const away = (t: number) => { const { q } = split(t); return Math.hypot(q.x - p.x, q.y - p.y); };
    let hi = 0;
    while (hi < 1 && away(hi) < k) hi += 1 / 64;
    if (hi <= 1 && away(hi) >= k) {
      let lo = Math.max(0, hi - 1 / 64);
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (away(m) < k) lo = m; else hi = m; }
      const c = split(hi), d = dir(c.q);
      if (d) return { p, d, ...c };
    }
  }
  const d = (near && dir(near)) || (far && dir(far)) || dir(b);
  return d && { p, d, q: { x: p.x - d.x * k, y: p.y - d.y * k } };
}

/** Chemins des pointes de flèche (à remplir avec la couleur du trait). */
export function arrowHeadsD(sps: SubPath[], s: Stroke): string {
  const out: string[] = [];
  for (const sp of sps) {
    for (const [ah, atEnd] of [[s.arrowStart, false], [s.arrowEnd, true]] as const) {
      if (!ah) continue;
      const f = headShape(ah, s.width), e = cutEnd(sp, atEnd, f.cut);
      if (!e) continue;
      const nrm = { x: -e.d.y, y: e.d.x };
      const pts = f.pts.map(([u, v]) => ({ x: e.p.x - e.d.x * u + nrm.x * v, y: e.p.y - e.d.y * u + nrm.y * v }));
      out.push(`M${pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(" L")} Z`);
    }
  }
  return out.join(" ");
}

/** Chemin raccourci sous les pointes : le trait s'arrête dans la flèche au lieu de dépasser la pointe. */
export function trimForArrows(sps: SubPath[], s: Stroke): SubPath[] {
  if (!s.arrowStart && !s.arrowEnd) return sps;
  return sps.map((sp) => {
    if (sp.closed || sp.points.length < 2) return sp;
    const pts = sp.points.map((p) => ({ ...p, in: p.in && { ...p.in }, out: p.out && { ...p.out } }));
    for (const [ah, atEnd] of [[s.arrowStart, false], [s.arrowEnd, true]] as const) {
      if (!ah) continue;
      const e = cutEnd({ ...sp, points: pts }, atEnd, headShape(ah, s.width).cut);
      if (!e) continue;
      const a = pts[atEnd ? pts.length - 1 : 0], b = pts[atEnd ? pts.length - 2 : 1], dx = e.q.x - a.x, dy = e.q.y - a.y;
      a.x = e.q.x; a.y = e.q.y;
      const h = atEnd ? a.in : a.out;
      if (e.near) {
        if (atEnd) { a.in = e.near; b.out = e.far; } else { a.out = e.near; b.in = e.far; }
      } else if (h) { h.x += dx; h.y += dy; }
    }
    return { ...sp, points: pts };
  });
}

/** Points qui bornent des chemins : sommets et points des courbes (échantillonnées), pour leur boîte englobante. */
export function subpathPoints(sps: SubPath[]): Vec[] {
  const out: Vec[] = [];
  for (const sp of sps) {
    const n = sp.closed ? sp.points.length : sp.points.length - 1;
    out.push(...sp.points.map((p) => ({ x: p.x, y: p.y })));
    for (let i = 0; i < n; i++) {
      const a = sp.points[i], b = sp.points[(i + 1) % sp.points.length];
      if (!a.out && !b.in) continue;
      const c = a.out ?? a, d = b.in ?? b;
      for (let k = 1; k < 16; k++) {
        const t = k / 16, u = 1 - t;
        out.push({ x: u * u * u * a.x + 3 * u * u * t * c.x + 3 * u * t * t * d.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c.y + 3 * u * t * t * d.y + t * t * t * b.y });
      }
    }
  }
  return out;
}

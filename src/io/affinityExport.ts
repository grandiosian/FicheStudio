// Export « script Affinity » : un fichier .js autonome qui reconstruit le document
// en .af natif quand on l'exécute dans Affinity (panneau Scripts ou passerelle MCP).
// Chaque appel du SDK utilisé ici a été validé dans Affinity 3.3.
import type { ArrowHead, Doc, Mat, Paint, Paragraph, SceneNode, Stroke, TextNode } from "../model";
import { BLEND_MODES, masterAreas } from "../model";
import { apply, mul, shapeToSubpaths, subpathsBox } from "../geom";
import { boundColor, computeNumbering, prepareText, varsFor } from "../templates";
import { cutLines, masterLayerMatrix } from "../render";
import { CUT } from "../charte";
import { assetBytes } from "../assets";
import { layoutText, measure } from "../textlayout";

interface Ctx { vars: Record<string, string>; numbers: Map<Paragraph, string> }

type Color = [number, number, number, number]; // RVBA 0-255
/** Dégradé : arrêts et matrice qui porte le repère du dégradé (axe de 0 à 1, ou cercle de rayon 1) sur la page. */
interface Grad { g: "linear" | "radial"; stops: { p: number; c: Color }[]; m: number[] }
type Fill = Color | Grad | null;
interface XArrow { s: ArrowHead["style"]; x: number; y: number }
interface XStroke { color: Fill; width: number; dash: number[] | null; cap: number; join: number; a0?: XArrow; a1?: XArrow }
interface XRun { t: string; font: string; size: number; sup: number; weight: number; italic: boolean; color: Color; u?: 1; cs?: number; sx?: number; ld?: number }
interface XPara { align: number; lh: number; lt: number; la: number; li: number; ri: number; fi: number; sb: number; sa: number; tab: number; runs: XRun[] }
type Item = (
  | { k: "path"; name: string; sub: { closed: boolean; pts: number[][] }[]; fill: Fill; stroke: XStroke; opacity: number; hidden: boolean; children?: Item[] }
  | { k: "rect" | "ellipse"; name: string; box: number[]; fill: Fill; stroke: XStroke; opacity: number; hidden: boolean; children?: Item[] }
  | { k: "text"; name: string; frame: number[] | null; clip?: boolean; lean?: number[]; origin: number[]; paras: XPara[]; opacity: number; hidden: boolean }
  | { k: "image"; name: string; w: number; h: number; px: string; m: number[]; opacity: number; hidden: boolean }
  | { k: "group"; name: string; children: Item[]; opacity: number; hidden: boolean; tag?: Color | null }
) & { bm?: string; lock?: boolean }; // mode de fusion (nom du BlendMode d'Affinity), calque verrouillé

const hex = (c: string, o = 1): Color => {
  const v = parseInt(c.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255, Math.round(o * 255)];
};
const paintColor = (p: Paint, bound: string | null = null): Color | null =>
  bound ? hex(bound, p.type === "solid" ? p.opacity : 1) : p.type === "solid" ? hex(p.color, p.opacity) : null;

/** Remplissage ; un dégradé est placé sur la boîte de l'objet, comme dans FicheStudio (`M` : repère de l'objet -> page). */
function fillOf(p: Paint, bound: string | null, n: SceneNode, M: Mat): Fill {
  if (bound || (p.type !== "linear" && p.type !== "radial")) return paintColor(p, bound);
  const b = n.type === "path" ? subpathsBox(n.subpaths) : n.type === "shape" ? { x: n.x, y: n.y, w: n.w, h: n.h } : null;
  if (!b || !p.stops.length) return null;
  const { x, y, w, h } = b, r = p.type === "linear" ? (p.angle * Math.PI) / 180 : 0, c = Math.cos(r), s = Math.sin(r);
  const T: Mat = p.type === "linear"
    ? [c * w, s * h, -s * w, c * h, x + (0.5 - c / 2) * w, y + (0.5 - s / 2) * h]
    : [w / 2, 0, 0, h / 2, x + w / 2, y + h / 2];
  return { g: p.type, stops: p.stops.map((st) => ({ p: st.offset, c: hex(st.color, st.opacity) })), m: mul(M, T).map((v) => +v.toFixed(4)) };
}
const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4; // corps et largeurs de texte : au centième près, une ligne pleine se couperait ailleurs

const xarrow = (a: ArrowHead): XArrow => ({ s: a.style, x: a.sx, y: a.sy });
function xstroke(s: Stroke, scale: number, color: Fill): XStroke {
  return {
    color: s.width > 0 ? color : null, width: r2(s.width * scale), dash: s.dash,
    cap: { butt: 0, round: 1, square: 2 }[s.cap], join: { miter: 0, round: 1, bevel: 2 }[s.join],
    ...(s.arrowStart ? { a0: xarrow(s.arrowStart) } : {}), ...(s.arrowEnd ? { a1: xarrow(s.arrowEnd) } : {}),
  };
}

/** Largeur (px) de chaque tabulation d'un paragraphe à taquets explicites : le SDK ne sait pas poser de taquets. */
function tabWidths(t: TextNode, p: Paragraph): number[] | null {
  if (!p.tabs?.length || !p.runs.some((r) => r.text.includes("\t"))) return null;
  return layoutText({ ...t, paragraphs: [p], valign: undefined, hideOverflow: false }, true).flatMap((l) => l.spans.filter((s) => s.text === "\t").map((s) => s.width));
}

/** Fragments d'un paragraphe. Une tabulation à taquet explicite devient une espace élargie, de la largeur voulue. */
function xruns(t: TextNode, p: Paragraph, g: number, sx: number): XRun[] {
  const tabs = tabWidths(t, p);
  let i = 0;
  // paragraphe vide : son fragment sans texte garde la hauteur de la ligne
  const runs = p.runs.some((r) => r.text) ? p.runs.filter((r) => r.text) : p.runs.slice(0, 1);
  return runs.flatMap((r) => {
    const base: Omit<XRun, "t"> = {
      font: r.font, size: +((r.rise ? r.size / 0.583 : r.size) * g).toFixed(4), sup: r.rise ? (r.rise > 0 ? 1 : 2) : 0, weight: r.weight, italic: r.italic, color: hex(r.color, r.opacity),
      ...(r.underline ? { u: 1 as const } : {}), ...(r.tracking ? { cs: r.tracking } : {}), ...(r.leading ? { ld: r4(r.leading * g) } : {}), ...(Math.abs(sx - 1) > 0.005 ? { sx: +sx.toFixed(4) } : {}),
    };
    const text = r.text.replace(/\n/g, "\u2028");
    if (!tabs) return [{ t: text, ...base }];
    return text.split(/(\t)/).filter(Boolean).map((part) => (part !== "\t" ? { t: part, ...base } : { t: " ", ...base, cs: +(((tabs[i++] ?? 0) - measure({ ...r, tracking: 0 }, " ")) / r.size).toFixed(4) }));
  });
}

/** Pixels RVBA, chaque ligne en écarts avec le pixel de gauche, puis compressés (deflate) et codés en base 64. */
async function pack(rgba: Uint8ClampedArray<ArrayBuffer>, w: number): Promise<string> {
  const d = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i++) d[i] = i % (w * 4) < 4 ? rgba[i] : rgba[i] - rgba[i - 4];
  const z = new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  let bin = "";
  for (let i = 0; i < z.length; i += 0x8000) bin += String.fromCharCode(...z.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function pixels(doc: Doc, asset: string, w: number, h: number): Promise<{ w: number; h: number; px: string }> {
  const { data, mime } = await assetBytes(doc, asset); // intégrée ou liée
  const url = URL.createObjectURL(new Blob([data], { type: mime || "image/png" }));
  const img = new Image();
  img.src = url;
  await img.decode();
  URL.revokeObjectURL(url);
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, w, h);
  return { w, h, px: await pack(g.getImageData(0, 0, w, h).data, w) };
}

async function flatten(doc: Doc, n: SceneNode, parent: Mat, cx: Ctx): Promise<Item | null> {
  const M = mul(parent, n.transform);
  const sc = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;
  const common = { name: n.name, opacity: n.opacity, hidden: !n.visible, ...(n.locked ? { lock: true } : {}), ...(n.blend && n.blend !== "normal" ? { bm: BLEND_MODES.find((b) => b.id === n.blend)?.af } : {}) };
  const axis = Math.abs(M[1]) < 1e-6 && Math.abs(M[2]) < 1e-6 && M[0] > 0 && M[3] > 0;
  switch (n.type) {
    case "group": {
      const kids: Item[] = [];
      for (const c of n.children) { const it = await flatten(doc, c, M, cx); if (it) kids.push(it); }
      if (n.mask) {
        const m = await flatten(doc, n.mask, M, cx);
        if (m && (m.k === "path" || m.k === "rect" || m.k === "ellipse")) {
          m.children = kids;
          // masque invisible : il découpe seulement (masqué dans Affinity, il emporterait son contenu)
          if (!n.mask.visible) { m.hidden = false; m.fill = null; m.stroke = { ...m.stroke, color: null, a0: undefined, a1: undefined }; }
          return { k: "group", ...common, tag: n.tag ? hex(n.tag) : null, children: [m] };
        }
      }
      return { k: "group", ...common, tag: n.tag ? hex(n.tag) : null, children: kids };
    }
    case "shape": {
      const plain = n.kind === "rect" && n.radius.every((r) => r === 0);
      if ((plain || n.kind === "ellipse") && axis) {
        const p = apply(M, { x: n.x, y: n.y }), q = apply(M, { x: n.x + n.w, y: n.y + n.h });
        return { k: n.kind === "ellipse" ? "ellipse" : "rect", ...common, box: [p.x, p.y, q.x - p.x, q.y - p.y].map(r2), fill: fillOf(n.fill, boundColor(n.bind?.fill, cx.vars), n, M), stroke: xstroke(n.stroke, sc, fillOf(n.stroke.paint, boundColor(n.bind?.stroke, cx.vars), n, M)) };
      }
      // rectangles arrondis et formes tournées : en courbes (le SDK ignore les rayons de coins)
      return flatten(doc, { ...n, type: "path", subpaths: shapeToSubpaths(n) } as unknown as SceneNode, parent, cx);
    }
    case "path": {
      const sub = n.subpaths.map((sp) => {
        const pts: number[][] = [];
        sp.points.forEach((a, i) => {
          const A = apply(M, a);
          if (i === 0) { pts.push([0, A.x, A.y]); return; }
          const prev = sp.points[i - 1];
          if (prev.out || a.in) {
            const c1 = apply(M, prev.out ?? prev), c2 = apply(M, a.in ?? a);
            pts.push([1, c1.x, c1.y, c2.x, c2.y, A.x, A.y]);
          } else pts.push([0, A.x, A.y]);
        });
        if (sp.closed && sp.points.length > 1) {
          const a = sp.points[0], prev = sp.points[sp.points.length - 1];
          if (prev.out || a.in) {
            const c1 = apply(M, prev.out ?? prev), c2 = apply(M, a.in ?? a), A = apply(M, a);
            pts.push([1, c1.x, c1.y, c2.x, c2.y, A.x, A.y]);
          }
        }
        return { closed: sp.closed, pts: pts.map((p) => p.map(r2)) };
      });
      return { k: "path", ...common, sub, fill: fillOf(n.fill, boundColor(n.bind?.fill, cx.vars), n, M), stroke: xstroke(n.stroke, sc, fillOf(n.stroke.paint, boundColor(n.bind?.stroke, cx.vars), n, M)) };
    }
    case "text": {
      const t = prepareText(n, cx.numbers, doc.numbering, cx.vars);
      // texte étiré : corps à la hauteur, caractères élargis ; la rotation est appliquée au bloc (`lean` : rotation et inclinaison d'un texte penché)
      const kx = Math.hypot(M[0], M[1]), g = Math.abs(M[0] * M[3] - M[1] * M[2]) / (kx || 1), sx = kx / (g || 1);
      const lean = [M[0] / kx, M[1] / kx, M[2] / g, M[3] / g].map((v) => +v.toFixed(6));
      const lines = layoutText({ ...t, hideOverflow: false });
      // le SDK ne règle pas l'alignement vertical d'un cadre : son haut descend jusqu'au texte (milieu, bas)
      const dy = t.frame && t.valign && t.valign !== "top" ? (lines[0]?.y ?? 0) - (layoutText({ ...t, valign: undefined, hideOverflow: false })[0]?.y ?? 0) : 0;
      // texte artistique (jamais coupé) : posé par la ligne de base de sa première ligne, à gauche, au milieu ou à droite
      const art = !t.frame || t.noWrap, al = t.paragraphs[0]?.align;
      const o = apply(M, t.frame ? { x: t.frame.x + (t.noWrap ? (al === "center" ? t.frame.w / 2 : al === "right" ? t.frame.w : 0) : 0), y: t.noWrap ? (lines[0]?.y ?? t.frame.y) : t.frame.y + dy } : { x: 0, y: 0 });
      // signe affiché dans la colonne vide : le cadre s'élargit pour le garder sur la ligne
      const w = t.frame ? t.frame.w + (t.overCol && t.hideOverflow && lines.length > 1 && lines.at(-1)!.spans[0]?.text.trim().length === 1 ? t.overCol - t.frame.w + lines.at(-1)!.width : 0) : 0;
      const frame = art || !t.frame ? null : [0, 0, w * kx, Math.max(1, (t.frame.h - dy) * g)];
      return {
        k: "text", ...common, frame: frame?.map(r4) ?? null, ...(frame && t.hideOverflow ? { clip: true } : {}), ...(lean.some((v, i) => Math.abs(v - [1, 0, 0, 1][i]) > 1e-4) ? { lean } : {}), origin: [r2(o.x), r2(o.y)],
        paras: t.paragraphs.map((p) => ({
          align: { left: 0, center: 1, right: 2, justify: 3 }[p.align],
          // retrait de 1re ligne : compté depuis le bord du cadre dans Affinity, depuis le retrait gauche ici
          lh: p.lineHeight || 1, lt: p.leadingOf === "size" ? 1 : 0, la: r4((p.leading ?? 0) * g), li: r4((p.leftIndent ?? 0) * kx), ri: r4((p.rightIndent ?? 0) * kx), fi: r4(((p.leftIndent ?? 0) + (p.firstIndent ?? 0)) * kx),
          sb: r4(p.spaceBefore * g), sa: r4(p.spaceAfter * g), tab: r4((p.tabStop || 50) * kx),
          runs: xruns(t, p, g, sx),
        })),
      };
    }
    case "image": {
      const sx = Math.hypot(M[0], M[1]);
      // résolution de la taille affichée : l'image n'est ni plus floue ni plus lourde que nécessaire
      const w = Math.max(1, Math.round(Math.min(n.w, n.w * sx, (4000 * n.w) / Math.max(n.w, n.h))));
      const h = Math.max(1, Math.round((n.h * w) / n.w));
      let px: string;
      try { ({ px } = await pixels(doc, n.asset, w, h)); } catch {
        // image liée introuvable : un aplat gris garde sa place, le reste du document s'exporte quand même
        return { k: "image", ...common, name: `Image manquante : ${doc.assets[n.asset]?.name ?? n.name}`, w: 1, h: 1, px: await pack(new Uint8ClampedArray([214, 219, 230, 255]), 1), m: mul(M, [n.w, 0, 0, n.h, 0, 0]).map((v) => +v.toFixed(6)) };
      }
      // matrice : pixels (0..w) -> page
      const m = mul(M, [n.w / w, 0, 0, n.h / h, 0, 0]);
      return { k: "image", ...common, w, h, px, m: m.map((v) => +v.toFixed(6)) };
    }
  }
}

export async function buildAffinityScript(doc: Doc, row: Record<string, string> | null = null): Promise<string> {
  const pages = [];
  const numbers = computeNumbering(doc);
  for (const [pi, p] of doc.pages.entries()) {
    const layers: Item[] = [];
    if (p.background && !/^#f{6}$/i.test(p.background)) layers.push({ k: "rect", name: "Fond", box: [0, 0, p.width, p.height], fill: hex(p.background), stroke: { color: null, width: 0, dash: null, cap: 0, join: 0 }, opacity: 1, hidden: false, lock: true });
    // gabarit : une fois sur la feuille, ou recopié dans chaque partie
    const master = doc.masters.find((m) => m.id === p.master);
    if (master) {
      const rects = masterAreas(p);
      for (const { rect: r, section: si } of rects) {
        const kids: Item[] = [];
        for (const l of master.layers) {
          const it = await flatten(doc, l, masterLayerMatrix(master, l.anchor, r), { vars: varsFor(doc, pi, si, row), numbers });
          if (it) kids.push(it);
        }
        layers.push({ k: "group", name: rects.length > 1 ? `Gabarit ${master.name} – partie ${si + 1}` : `Gabarit ${master.name}`, opacity: 1, hidden: false, children: kids });
      }
    }
    for (const l of p.layers) {
      const it = await flatten(doc, l, [1, 0, 0, 1, 0, 0], { vars: varsFor(doc, pi, -1, row), numbers });
      if (it) layers.push(it);
    }
    const cuts = cutLines(p);
    if (cuts.length) {
      const w = CUT.width * p.width / 2480;
      layers.push({ k: "group", name: "Découpe", opacity: 1, hidden: false, children: cuts.map(([x1, y1, x2, y2]) => ({
        k: "path" as const, name: "Ligne de découpe", opacity: 1, hidden: false, fill: null,
        sub: [{ closed: false, pts: [[0, x1, y1], [0, x2, y2]] }],
        stroke: { color: [47, 87, 161, 255] as Color, width: w, dash: CUT.dash, cap: 1, join: 1 },
      })) });
    }
    pages.push({ name: p.name, w: p.width, h: p.height, layers });
  }
  const data = { name: doc.name, dpi: doc.dpi, pages };
  return `// ${doc.name} — script généré par FicheStudio le ${new Date().toLocaleString("fr-FR")}
// Exécuter dans Affinity (panneau Scripts, ou via la passerelle) : crée un nouveau document .af natif.
// Ensuite : Fichier > Enregistrer sous…
'use strict';
const DATA = ${JSON.stringify(data)};
${RUNTIME}`;
}

// Partie exécutée dans Affinity (JavaScript du SDK, pas de TypeScript).
const RUNTIME = String.raw`
const { Document, NewDocumentOptions, SpatialAnchor, UnitType } = require('/document.js');
const N = require('/nodes.js');
const G = require('/geometry.js');
const F = require('/fills.js');
const C = require('/colours.js');
const LS = require('/linestyle.js');
const S = require('/shapes.js');
const RO = require('/rasterobject.js');
const { StoryBuilder } = require('/storybuilder.js');
const { Font, FontWeight, FontWidth } = require('/fonts.js');
const { ParagraphAlignXType, ParagraphLeadingType } = require('/paragraphatts.js');
const { SuperSubType, TypographicLineType, LeadingOverrideType } = require('/glyphatts.js');
const { AddChildNodesCommandBuilder, DocumentCommand } = require('/commands.js');
const { Selection } = require('/selections.js');
const { BlendMode } = require('affinity:common');

const opts = NewDocumentOptions.createDefault();
opts.units = UnitType.Pixel;
opts.dpi = DATA.dpi;
opts.width = DATA.pages[0].w;
opts.height = DATA.pages[0].h;
opts.pageCount = DATA.pages.length;
opts.isMultiPage = DATA.pages.length > 1;
opts.createMaster = false;
const doc = Document.create(opts);

const col = (c) => C.RGBA8(c[0], c[1], c[2], c[3]);
const T = (m) => { const t = G.Transform.createIdentity(); [m[0], m[2], m[4], m[1], m[3], m[5]].forEach((v, i) => { t.data[i] = v; }); return t; };
const fillOf = (c) => {
  if (!c) return F.FillDescriptor.createNone();
  if (!c.g) return F.FillDescriptor.createSolid(col(c));
  const grad = C.Gradient.create(c.stops.map((s) => new C.ColourStop(col(s.c), s.p)));
  return F.FillDescriptor.create(F.GradientFill.create(grad, c.g === 'radial' ? F.GradientFillType.Elliptical : F.GradientFillType.Linear), true, T(c.m), F.BlendMode.Normal, false);
};
const HEADS = { triangle: 'Triangle', curved: 'Curved', barbed: 'Barbed', chevron: 'Simple', disc: 'CircleSolid', square: 'SquareSolid', bar: 'Bar' };
const headOf = (a) => (a ? LS.ArrowHead.create(LS.ArrowHeadStyle[HEADS[a.s]], { scaleX: a.x, scaleY: a.y }) : null);
function lineOf(s) {
  const ls = LS.LineStyle.create({ weight: s.color ? s.width : 0, miterLimit: 4 });
  if (s.dash && s.dash.length) { ls.type = LS.LineType.Dash; ls.dashPattern = s.dash; }
  try { ls.cap = [LS.LineCap.Butt, LS.LineCap.Round, LS.LineCap.Square][s.cap]; ls.join = [LS.LineJoin.Miter, LS.LineJoin.Round, LS.LineJoin.Bevel][s.join]; } catch (e) {}
  return LS.LineStyleDescriptor.create(ls, { frontArrow: headOf(s.a0), backArrow: headOf(s.a1) });
}
const ALIGN = [ParagraphAlignXType.Left, ParagraphAlignXType.Centre, ParagraphAlignXType.Right, ParagraphAlignXType.JustifyLeft];
const WEIGHTS = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Normal', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };

function b64(s) {
  const T = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const map = new Uint8Array(128); for (let i = 0; i < 64; i++) map[T.charCodeAt(i)] = i;
  const n = s.length, pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((n * 3) / 4 - pad);
  for (let i = 0, j = 0; i < n; i += 4) {
    const v = (map[s.charCodeAt(i)] << 18) | (map[s.charCodeAt(i + 1)] << 12) | (map[s.charCodeAt(i + 2)] << 6) | map[s.charCodeAt(i + 3)];
    if (j < out.length) out[j++] = (v >> 16) & 255;
    if (j < out.length) out[j++] = (v >> 8) & 255;
    if (j < out.length) out[j++] = v & 255;
  }
  return out;
}

const LOCKS = [];

// décompression « deflate » (les images sont compressées pour garder un script léger)
function inflate(src, size) {
  const out = new Uint8Array(size);
  let ip = 0, op = 0, bb = 0, bn = 0;
  const bits = (n) => { while (bn < n) { bb |= src[ip++] << bn; bn += 8; } const v = bb & ((1 << n) - 1); bb >>>= n; bn -= n; return v; };
  const table = (len) => {
    const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(len.length);
    for (const l of len) count[l]++;
    count[0] = 0;
    for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    len.forEach((l, i) => { if (l) sym[offs[l]++] = i; });
    return { count, sym };
  };
  const read = (t) => {
    let code = 0, first = 0, index = 0;
    for (let l = 1; l < 16; l++) {
      if (!bn) { bb = src[ip++]; bn = 8; }
      code |= bb & 1; bb >>>= 1; bn--;
      const c = t.count[l];
      if (code - c < first) return t.sym[index + code - first];
      index += c; first = (first + c) << 1; code <<= 1;
    }
    throw new Error('image abîmée');
  };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  for (let end = 0; !end;) {
    end = bits(1);
    const type = bits(2);
    if (type === 0) {
      bb = 0; bn = 0;
      const n = src[ip] | (src[ip + 1] << 8); ip += 4;
      out.set(src.subarray(ip, ip + n), op); ip += n; op += n;
      continue;
    }
    let lt, dt;
    if (type === 1) {
      lt = table(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)));
      dt = table(new Array(30).fill(5));
    } else {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Array(19).fill(0);
      [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15].slice(0, nc).forEach((k) => { cl[k] = bits(3); });
      const ct = table(cl), len = [];
      while (len.length < nl + nd) {
        const s = read(ct);
        if (s < 16) { len.push(s); continue; }
        const v = s === 16 ? len[len.length - 1] : 0;
        for (let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); k > 0; k--) len.push(v);
      }
      lt = table(len.slice(0, nl)); dt = table(len.slice(nl));
    }
    for (;;) {
      const s = read(lt);
      if (s === 256) break;
      if (s < 256) { out[op++] = s; continue; }
      let n = LB[s - 257] + bits(LX[s - 257]);
      const d = read(dt), back = DB[d] + bits(d < 4 ? 0 : (d >> 1) - 1);
      for (; n > 0; n--, op++) out[op] = out[op - back];
    }
  }
  return out;
}

// Les objets d'un même calque sont ajoutés en une seule commande : cent fois moins d'étapes d'annulation, donc bien plus rapide.
const some = (nodes, f) => { if (nodes.length) { try { doc.executeCommand(f(Selection.create(doc, nodes))); } catch (e) {} } };
let HIDDEN = [], CLIPPED = [];
const SKIPPED = [];

function defOf(it) {
  if (it.k === 'group') return N.ContainerNodeDefinition.create(it.name);
  if (it.k === 'rect' || it.k === 'ellipse') {
    const shape = it.k === 'ellipse' ? S.ShapeEllipse.create() : S.ShapeRectangle.create();
    const b = it.box;
    return N.ShapeNodeDefinition.create(shape, new G.Rectangle(b[0], b[1], Math.max(b[2], 0.01), Math.max(b[3], 0.01)), fillOf(it.fill), fillOf(it.stroke.color), lineOf(it.stroke));
  }
  if (it.k === 'path') {
    const pc = G.PolyCurve.create();
    for (const sp of it.sub) {
      if (!sp.pts.length) continue;
      const cb = G.CurveBuilder.create();
      cb.beginXY(sp.pts[0][1], sp.pts[0][2]);
      for (let i = 1; i < sp.pts.length; i++) {
        const p = sp.pts[i];
        if (p[0] === 1) cb.addBezierXY(p[1], p[2], p[3], p[4], p[5], p[6]); else cb.lineToXY(p[1], p[2]);
      }
      if (sp.closed) cb.close();
      pc.addCurve(cb.createCurve(), true);
    }
    return N.PolyCurveNodeDefinition.create(pc, fillOf(it.fill), fillOf(it.stroke.color), lineOf(it.stroke), F.FillDescriptor.createNone());
  }
  if (it.k === 'text') {
    const sb = StoryBuilder.create();
    sb.setToFrameTextDefaultStyle(doc.dpi, doc.format);
    it.paras.forEach((p, i) => {
      if (i) sb.addText(' ');
      const pa = sb.paragraphAtts; pa.alignXType = ALIGN[p.align] || ParagraphAlignXType.Left;
      pa.relativeLeading = p.lh;
      if (p.la) { pa.leadingType = ParagraphLeadingType.ExactlyAbsolute; pa.absoluteLeading = p.la; }
      else pa.leadingType = p.lt ? ParagraphLeadingType.RelativeToHeight : ParagraphLeadingType.RelativeToIdeal;
      pa.leftIndent = p.li; pa.rightIndent = p.ri; pa.firstLineIndent = p.fi;
      pa.spaceBefore = p.sb; pa.spaceAfter = p.sa; pa.defaultTabStops = p.tab;
      sb.setParagraphAtts(pa);
      for (const r of p.runs) {
        const g = sb.glyphAtts;
        let w = FontWeight[WEIGHTS[Math.round(r.weight / 100) * 100] || 'Normal'];
        if (w === undefined) w = r.weight >= 600 ? FontWeight.Bold : FontWeight.Normal;
        g.font = Font.create(r.font, w, r.italic, FontWidth.Normal);
        g.height = r.size;
        g.superSubType = r.sup === 1 ? SuperSubType.Superscript : r.sup === 2 ? SuperSubType.Subscript : SuperSubType.None;
        g.brushFill = F.FillDescriptor.createSolid(col(r.color));
        g.underlineType = r.u ? TypographicLineType.Single : TypographicLineType.None;
        g.characterSpacing = r.cs || 0;
        g.scaleX = r.sx || 1;
        g.leadingOverrideType = r.ld ? LeadingOverrideType.AtLeast : LeadingOverrideType.None;
        if (r.ld) g.absoluteLeading = r.ld;
        sb.setGlyphAtts(g);
        if (r.t) sb.addText(r.t);
      }
    });
    const turned = !!it.lean, x = turned ? 0 : it.origin[0], y = turned ? 0 : it.origin[1];
    const def = it.frame ? N.FrameTextNodeDefinition.createFromStoryBuilder(new G.Rectangle(x, y, it.frame[2], it.frame[3]), sb) : N.ArtTextNodeDefinition.createFromStoryBuilder(new G.Point(x, y), sb);
    if (turned) def.transform = T([...it.lean, it.origin[0], it.origin[1]]).multiply(def.transform);
    return def;
  }
    const pb = RO.PixelBuffer.create(it.w, it.h, RO.RasterFormat.RGBA8);
    const px = inflate(b64(it.px), it.w * it.h * 4), row = it.w * 4;
    for (let i = 0; i < px.length; i++) if (i % row >= 4) px[i] += px[i - 4];
    new Uint8Array(pb.buffer).set(px);
    const bm = pb.createCompatibleBitmap(true);
    const def = N.ImageNodeDefinition.create(RO.RasterFormat.RGBA8);
    def.bitmap = bm;
  def.transform = T(it.m).multiply(def.transform);
  return def;
}

function finish(node, it) {
  if (it.opacity < 1) doc.setOpacity(it.opacity, [node]);
  if (it.bm) { try { doc.setBlendMode(BlendMode[it.bm], false, node); } catch (e) {} }
  if (it.tag) { try { doc.setTagColour(col(it.tag), [node]); } catch (e) {} }
  if (it.hidden) HIDDEN.push(node);
  if (it.clip) CLIPPED.push(node);
  if (it.lock) LOCKS.push(node); // à la fin : un calque verrouillé n'accepte plus rien
}

function add(items, parent) {
  for (let i = 0; i < items.length;) {
    const cb = AddChildNodesCommandBuilder.create(), added = [];
    cb.setInsertionTarget(parent);
    // les images passent par petits lots, pour ne pas garder tous leurs pixels en mémoire
    for (let px = 0; i < items.length && px < 2e7; i++) {
      const it = items[i];
      if (it.k === 'image') px += it.w * it.h;
      // un objet qu'Affinity refuse (tracé réduit à un point…) est sauté : il ne doit pas arrêter tout l'export
      try {
        const def = defOf(it);
        if (it.name) def.userDescription = it.name;
        cb.addNode(def);
        added.push(it);
      } catch (e) { SKIPPED.push(it.name || it.k); }
    }
    if (!added.length) continue;
    doc.executeCommand(cb.createCommand(false, N.NodeChildType.Main));
    const nodes = [];
    for (let n = parent.lastChild; n && nodes.length < added.length; n = n.previousSibling) nodes.unshift(n);
    nodes.forEach((n, k) => {
      const it = added[k];
      if (it.children && it.children.length) add(it.children, n); // enfants d'une forme : découpés par elle
      finish(n, it);
    });
  }
}

const spreads = [...doc.spreads];
DATA.pages.forEach((page, i) => {
  const sp = spreads[i];
  if (!sp) return;
  if (i) doc.executeCommand(DocumentCommand.createSetCurrentSpread(sp));
  if (page.w !== DATA.pages[0].w || page.h !== DATA.pages[0].h) doc.setSpreadSizeWithAnchor(sp, page.w, page.h, SpatialAnchor.TopLeft);
  add(page.layers, sp);
  some(CLIPPED, (q) => DocumentCommand.createSetTextFrameHideOverflow(q, true));
  some(HIDDEN, (q) => DocumentCommand.createSetVisibility(q, false));
  HIDDEN = []; CLIPPED = [];
});
for (const n of LOCKS) { try { n.lock(); } catch (e) {} }
console.log('FicheStudio : document « ' + DATA.name + ' » reconstruit (' + DATA.pages.length + ' page(s)).' + (SKIPPED.length ? ' Objets vides ignorés : ' + SKIPPED.join(', ') + '.' : ''));
`;

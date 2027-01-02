// Modèle -> SVG (affichage dans l'éditeur et exports).
import { CUT } from "./charte";
import type { Doc, Master, Page, Paint, Paragraph, SceneNode, Stroke, SubPath, TextNode } from "./model";
import { masterAreas, sectionRects } from "./model";
import { dashOf, arrowHeadsD, fmt, isIdentity, shapeToD, subpathsToD, svgMatrix, trimForArrows } from "./geom";
import { fontFamily, layoutText } from "./textlayout";
import { boundColor, computeNumbering, prepareText, varsFor } from "./templates";
import { assetUrl } from "./assets";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface RenderOpts {
  row?: Record<string, string> | null;  // ligne de données (publipostage)
  editor?: boolean;                     // ajoute data-id pour la sélection
  showHidden?: boolean;
  cutMarks?: boolean;                   // lignes de découpe entre les parties (défaut : oui)
  isolate?: Set<string> | null;         // éditeur : seuls ces nœuds sont nets, le reste est estompé
}

class Ctx {
  defs: string[] = [];
  n = 0;
  vars: Record<string, string> = {};
  numbers: Map<Paragraph, string>;
  constructor(public doc: Doc, public opts: RenderOpts) { this.numbers = computeNumbering(doc); }
  id(p: string) { return `${p}${++this.n}`; }
}

function paint(c: Ctx, p: Paint, bound?: string | null): { v: string; o: number } {
  if (bound) return { v: bound, o: p.type === "solid" ? p.opacity : 1 };
  if (p.type === "none") return { v: "none", o: 1 };
  if (p.type === "solid") return { v: p.color, o: p.opacity };
  const id = c.id("grad");
  const stops = p.stops.map((s) => `<stop offset="${fmt(s.offset)}" stop-color="${s.color}" stop-opacity="${fmt(s.opacity)}"/>`).join("");
  if (p.type === "linear") {
    const r = (p.angle * Math.PI) / 180, dx = Math.cos(r) / 2, dy = Math.sin(r) / 2;
    c.defs.push(`<linearGradient id="${id}" x1="${fmt(0.5 - dx)}" y1="${fmt(0.5 - dy)}" x2="${fmt(0.5 + dx)}" y2="${fmt(0.5 + dy)}">${stops}</linearGradient>`);
  } else c.defs.push(`<radialGradient id="${id}">${stops}</radialGradient>`);
  return { v: `url(#${id})`, o: 1 };
}

function styleOf(c: Ctx, n: { fill: Paint; stroke: Stroke; bind?: { fill?: string; stroke?: string }; subpaths?: SubPath[] }): string {
  const f = paint(c, n.fill, boundColor(n.bind?.fill, c.vars));
  const parts = [`fill:${f.v}`];
  if (f.o < 1) parts.push(`fill-opacity:${fmt(f.o)}`);
  const stroke = n.stroke;
  const s = paint(c, stroke.paint, boundColor(n.bind?.stroke, c.vars));
  if (stroke.width > 0 && s.v !== "none") {
    parts.push(`stroke:${s.v}`, `stroke-width:${fmt(stroke.width)}`, `stroke-linecap:${stroke.cap}`, `stroke-linejoin:${stroke.join}`);
    if (s.o < 1) parts.push(`stroke-opacity:${fmt(s.o)}`);
    const dash = dashOf(stroke, n.subpaths);
    if (dash) parts.push(`stroke-dasharray:${dash.array.map(fmt).join(",")}`, ...(dash.offset ? [`stroke-dashoffset:${fmt(dash.offset)}`] : []));
  } else parts.push("stroke:none");
  return parts.join(";");
}

function attrs(c: Ctx, n: SceneNode, editable: boolean): string {
  const a: string[] = [];
  if (c.opts.editor && editable) a.push(`data-id="${n.id}"`);
  if (!isIdentity(n.transform)) a.push(`transform="${svgMatrix(n.transform)}"`);
  // attribut (et non style) : un chemin a déjà son propre attribut style, deux « style » rendent le SVG invalide
  if (n.opacity < 1) a.push(`opacity="${fmt(n.opacity)}"`);
  if (!c.opts.editor && n.name) a.push(`inkscape:label="${esc(n.name)}"`);
  return a.join(" ");
}

function geometry(n: SceneNode): string | null {
  if (n.type === "shape") return shapeToD(n);
  if (n.type === "path") return subpathsToD(n.subpaths);
  return null;
}

function text(c: Ctx, n: TextNode, editable: boolean): string {
  const t = prepareText(n, c.numbers, c.doc.numbering, c.vars);
  const lines = layoutText(t);
  const out: string[] = [];
  for (const l of lines) {
    if (!l.spans.length) continue;
    const raised = l.spans.some((s) => s.run.rise); // exposant ou indice : chaque fragment porte sa ligne de base
    const spans = l.spans.map((s) => {
      const r = s.run;
      const st = [`font-family:${fontFamily(r.font, "'", r.glyphFont)}`, `font-size:${fmt(r.size)}px`, `font-weight:${r.weight}`, `fill:${r.color}`];
      if (r.italic) st.push("font-style:italic");
      if (r.underline) st.push("text-decoration:underline");
      if (r.tracking) st.push(`letter-spacing:${fmt(r.tracking * r.size)}px`);
      if (r.opacity < 1) st.push(`fill-opacity:${fmt(r.opacity)}`);
      return `<tspan x="${fmt(s.x)}"${raised ? ` y="${fmt(l.y - (r.rise ?? 0))}"` : ""} style="${st.join(";")}">${esc(s.text)}</tspan>`;
    }).join("");
    out.push(`<text xml:space="preserve" y="${fmt(l.y)}"${l.wordSpacing ? ` word-spacing="${fmt(l.wordSpacing)}"` : ""}>${spans}</text>`);
  }
  let hit = "";
  if (c.opts.editor && editable) {
    // zone cliquable : cadre, ou boîte approximative du texte artistique
    const f = n.frame ?? { x: Math.min(0, ...lines.map((l) => l.spans[0]?.x ?? 0)), y: -60, w: Math.max(40, ...lines.map((l) => l.width)), h: Math.max(80, lines.length * 60) };
    hit = `<rect class="hit" x="${fmt(f.x)}" y="${fmt(f.y)}" width="${fmt(f.w)}" height="${fmt(f.h)}" fill="transparent"/>`;
  }
  return `<g ${attrs(c, n, editable)}>${hit}${out.join("")}</g>`;
}

/** Mode de fusion : l'élément est enveloppé dans un groupe CSS mix-blend-mode (un chemin a déjà son style). */
function renderNode(c: Ctx, n: SceneNode, editable = true): string {
  const out = renderBare(c, n, editable);
  return n.blend && n.blend !== "normal" && out ? `<g style="mix-blend-mode:${n.blend}">${out}</g>` : out;
}

function renderBare(c: Ctx, n: SceneNode, editable = true): string {
  const iso = c.opts.isolate;
  // compétence isolée : seuls les calques qui la contiennent sont rendus, même s'ils sont masqués
  if (iso && !iso.has(n.id)) return "";
  if (!n.visible && !c.opts.showHidden && !(iso && n.type === "group" && n.isLayer)) return "";
  switch (n.type) {
    case "path":
      if (n.stroke.width > 0 && (n.stroke.arrowStart || n.stroke.arrowEnd)) {
        // pointes de flèche remplies de la couleur du trait ; le trait s'arrête à l'intérieur
        const s = paint(c, n.stroke.paint, boundColor(n.bind?.stroke, c.vars));
        const head = s.v === "none" ? "" : `<path d="${arrowHeadsD(n.subpaths, n.stroke)}" style="fill:${s.v};${s.o < 1 ? `fill-opacity:${fmt(s.o)};` : ""}stroke:none"/>`;
        return `<g ${attrs(c, n, editable)}><path d="${subpathsToD(trimForArrows(n.subpaths, n.stroke))}" style="${styleOf(c, n)}"/>${head}</g>`;
      }
      return `<path d="${geometry(n)}" style="${styleOf(c, n)}" ${attrs(c, n, editable)}/>`;
    case "shape":
      return `<path d="${geometry(n)}" style="${styleOf(c, n)}" ${attrs(c, n, editable)}/>`;
    case "text":
      return text(c, n, editable);
    case "image": {
      const a = c.doc.assets[n.asset];
      const href = assetUrl(n.asset, a);
      if (!href) {
        // image liée introuvable : cadre de remplacement
        return `<g ${attrs(c, n, editable)}><rect width="${fmt(n.w)}" height="${fmt(n.h)}" fill="#eef1f7" stroke="#c0392b" stroke-width="${fmt(Math.max(n.w, n.h) / 150)}" stroke-dasharray="12 8"/><text x="${fmt(n.w / 2)}" y="${fmt(n.h / 2)}" text-anchor="middle" style="font:${fmt(Math.max(n.w, n.h) / 18)}px Arial;fill:#c0392b">Lien manquant : ${esc(a?.name ?? "")}</text></g>`;
      }
      return `<image width="${fmt(n.w)}" height="${fmt(n.h)}" preserveAspectRatio="none" href="${esc(href)}" ${attrs(c, n, editable)}/>`;
    }
    case "group": {
      const kids = n.children.map((k) => renderNode(c, k, editable)).join("");
      const layer = n.isLayer && !c.opts.editor ? ' inkscape:groupmode="layer"' : "";
      if (n.mask) {
        const d = geometry(n.mask);
        const cid = c.id("clip");
        const mt = isIdentity(n.mask.transform) ? "" : ` transform="${svgMatrix(n.mask.transform)}"`;
        if (d) c.defs.push(`<clipPath id="${cid}"><path d="${d}"${mt}/></clipPath>`);
        return `<g${layer} ${attrs(c, n, editable)}>${renderNode(c, n.mask, editable)}${d ? `<g clip-path="url(#${cid})">${kids}</g>` : kids}</g>`;
      }
      return `<g${layer} ${attrs(c, n, editable)}>${kids}</g>`;
    }
  }
}

/** Placement d'un calque de gabarit dans une partie de feuille. */
export function masterLayerMatrix(m: Master, anchor: string | undefined, r: { x: number; y: number; w: number; h: number }): [number, number, number, number, number, number] {
  const s = r.w / m.width;
  const ty = anchor === "bottom" ? r.y + r.h - m.height * s : r.y;
  return [s, 0, 0, s, r.x, ty];
}

/** Lignes de découpe entre les parties (repère de la page). */
export function cutLines(p: Page): [number, number, number, number][] {
  const rects = sectionRects(p);
  return rects.slice(1).map((r) => (p.split === "v" ? [r.x, 0, r.x, p.height] : [0, r.y, p.width, r.y]));
}

export function renderPage(doc: Doc, page: Page, opts: RenderOpts = {}): { defs: string; body: string } {
  const c = new Ctx(doc, opts);
  const pi = Math.max(0, doc.pages.indexOf(page));
  const bg = page.background ? `<rect class="page-bg" x="0" y="0" width="${page.width}" height="${page.height}" fill="${page.background}"/>` : "";
  const parts: string[] = [bg];
  // gabarit dans chaque partie de la feuille
  const master = doc.masters.find((m) => m.id === page.master);
  if (master && doc.pages.includes(page)) {
    masterAreas(page).forEach(({ rect: r, section: si }) => {
      c.vars = varsFor(doc, pi, si, opts.row ?? null);
      const iso = c.opts.isolate;
      c.opts.isolate = null; // l'isolement ne concerne que les calques de la feuille, pas le gabarit
      for (const l of master.layers) {
        if (!l.visible) continue;
        const m = masterLayerMatrix(master, l.anchor, r);
        parts.push(`<g class="master" transform="${svgMatrix(m)}">${renderNode(c, l, false)}</g>`);
      }
      c.opts.isolate = iso;
    });
  }
  c.vars = varsFor(doc, pi, -1, opts.row ?? null);
  parts.push(...page.layers.map((l) => renderNode(c, l)));
  if (opts.cutMarks !== false)
    for (const [x1, y1, x2, y2] of cutLines(page)) {
      // charte : trait bleu de 12 px (pour 2480 px de large), tirets arrondis
      const w = CUT.width * page.width / 2480;
      parts.push(`<g class="cut"><line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${CUT.color}" stroke-width="${fmt(w)}" stroke-linecap="round" stroke-dasharray="${CUT.dash.map((d) => fmt(d * w)).join(",")}"/></g>`);
    }
  return { defs: c.defs.join(""), body: parts.join("") };
}

/** Plusieurs feuilles dans la même page web : dégradés et découpes sont numérotés par feuille, leurs noms se répéteraient. */
export function idsUniques(r: { defs: string; body: string }, prefixe: string): { defs: string; body: string } {
  const f = (s: string) => s.replace(/(id="|url\(#)((?:grad|clip)\d+)/g, `$1${prefixe}-$2`);
  return { defs: f(r.defs), body: f(r.body) };
}

/** SVG autonome d'une page (dimensions physiques en mm). */
export function pageToSvg(doc: Doc, page: Page, row: Record<string, string> | null = null): string {
  const { defs, body } = renderPage(doc, page, { row });
  const mm = (px: number) => fmt((px / doc.dpi) * 25.4);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${mm(page.width)}mm" height="${mm(page.height)}mm" viewBox="0 0 ${page.width} ${page.height}">
<defs>${defs}</defs>${body}</svg>`;
}

// Étapes de correction d'une feuille : lesquelles, dans quel ordre, et lesquelles sont montrées. Même calcul dans la
// présentation et dans l'éditeur (`deroule.ts`) : l'avancement des classes est enregistré par rang d'étape.
import { findNode, IDENTITY, isCorrection, walk, type Doc, type GroupNode, type Mat, type Page, type SceneNode, type Vec } from "./model";
import { apply, boxOfPoints, mul, shapeToSubpaths, subpathsBox, transformBox } from "./geom";
import { renderPage, type RenderOpts } from "./render";

interface Rect { x: number; y: number; w: number; h: number }

/** Le nœud contient-il du texte visible (non vide) ? */
export const hasText = (node: SceneNode | undefined) => {
  let ok = false;
  if (node) walk([node], (n) => { if (!ok && n.type === "text" && n.visible !== false && n.paragraphs.some((p) => p.runs.some((r) => r.text.trim()))) ok = true; });
  return ok;
};

/** Retrait suspendu (≤ 0) d'un texte dont la 1re ligne reste dans le cadre. */
const hangingOut = (n: SceneNode | undefined) => n?.type !== "text" ? 0
  : Math.min(0, ...n.paragraphs.map((p) => ((p.leftIndent ?? 0) + (p.firstIndent ?? 0) >= -0.01 ? p.firstIndent ?? 0 : 0)));

/** Flèche à large pointe : l'ancien import la dessinait plus étroite (0,37 fois). Sa boîte est ramenée à cette largeur pour le tri. */
function narrowHead(n: SceneNode | undefined, b: Vec & { w: number; h: number }) {
  if (n?.type !== "path" || ![n.stroke.arrowStart, n.stroke.arrowEnd].some((a) => a?.style === "triangle" && a.sy > a.sx * 1.2 && a.sy < a.sx * 1.6)) return b;
  const pts = n.subpaths.flatMap((q) => q.points.map((v) => apply(n.transform, v))), span = (v: number[]) => Math.max(...v) - Math.min(...v);
  const kx = span(pts.map((v) => v.x)) < 1 ? 0.373 : 1, ky = span(pts.map((v) => v.y)) < 1 ? 0.373 : 1;   // droite : la pointe seule fait la largeur
  return { x: b.x + (b.w * (1 - kx)) / 2, y: b.y + (b.h * (1 - ky)) / 2, w: b.w * kx, h: b.h * ky };
}

/** Boîte d'un fond : une forme pleine, ou un groupe « Fond … » (la forme avec le titre et les questions du bloc). */
function backBox(n: SceneNode, m: Mat = IDENTITY): Rect | null {
  if (n.type === "group") {
    if (m === IDENTITY && !/^fond(?=\s|_|$)/i.test(n.name)) return null;
    const c = mul(m, n.transform);
    for (const k of n.children) { const b = k.type === "shape" || k.type === "path" ? backBox(k, c) : null; if (b) return b; }
    return null;
  }
  if ((n.type !== "shape" && n.type !== "path") || n.fill.type === "none") return null;
  return transformBox(mul(m, n.transform), subpathsBox(n.type === "shape" ? shapeToSubpaths(n) : n.subpaths));
}

/** Fonds d'un corrigé (« Masque pointilles », « Fond correction »…) : une forme pleine posée sous une réponse, pour
 *  cacher les pointillés ou l'énoncé. Révélée seule, elle effacerait l'énoncé sans rien montrer : elle apparaît donc en
 *  même temps que le premier texte (ordre de lecture) posé dessus. Renvoie fond → texte.
 *  Un fond garde son rang et compte dans le total : l'avancement des classes est enregistré par rang. */
function correctionBacks(children: SceneNode[]): Map<string, string> {
  const boxes = children.map((n) => {
    const pts: Vec[] = [];
    const visit = (k: SceneNode, m: Mat) => {
      const c = mul(m, k.transform);
      if (k.type === "group") k.children.forEach((q) => visit(q, c));
      else if (k.type === "text" && hasText(k)) {
        const f = k.frame ?? { x: 0, y: 0, w: 0, h: 0 };
        for (const [x, y] of [[f.x, f.y], [f.x + f.w, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h]]) pts.push(apply(c, { x, y }));
      }
    };
    visit(n, IDENTITY);
    return pts.length ? boxOfPoints(pts) : null;
  });
  const out = new Map<string, string>();
  children.forEach((n, i) => {
    const b = backBox(n);
    if (!b) return;
    let best = -1;
    for (let k = i + 1; k < children.length; k++) {
      const t = boxes[k];
      if (!t) continue;
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
      if (cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h) continue;
      const o = best < 0 ? null : boxes[best]!;
      if (!o || t.y < o.y - 20 || (t.y < o.y + 20 && t.x < o.x)) best = k;
    }
    if (best >= 0) out.set(n.id, children[best].id);
  });
  return out;
}

/** Dessine la feuille avec tous ses corrigés (calques « _Corr », objets « étape »), même masqués dans le document, qui
 *  n'est pas modifié. `ids` : les étapes, à ordonner puis à montrer une à une ; `backs` : fond → texte qu'il accompagne. */
export function rendreCorrige(doc: Doc, page: Page, opts: RenderOpts) {
  const montres: SceneNode[] = [], ids: string[] = [], backs = new Map<string, string>();
  const montrer = (n: SceneNode) => { if (!n.visible) { n.visible = true; montres.push(n); } };
  const visit = (nodes: SceneNode[]) => {
    for (const n of nodes) {
      // un calque « _Corr » est souvent masqué dans le document : il faut le prendre quand même
      if (!n.visible && !isCorrection(n)) continue;
      if (isCorrection(n)) {
        montrer(n);
        for (const [k, v] of correctionBacks((n as GroupNode).children)) backs.set(k, v);
        for (const c of (n as GroupNode).children) { montrer(c); ids.push(c.id); }
        continue;
      }
      if (n.step) ids.push(n.id);
      if (n.type === "group") visit(n.children);
    }
  };
  try {
    visit(page.layers);
    return { ...renderPage(doc, page, opts), ids, backs };
  } finally { for (const n of montres) n.visible = false; }
}

/** Étapes dans l'ordre de révélation, d'après leur place sur la feuille dessinée. */
export function ordonner(page: Page, ids: string[], backs: Map<string, string>, boxOf: (id: string) => Rect | null): string[] {
  // ordre de lecture : de haut en bas, puis de gauche à droite
  const boxes = new Map(ids.map((id) => [id, boxOf(id)]));
  // Rangs stables : l'ancien import décalait à gauche les listes à retrait suspendu, qui passaient donc avant le
  // cadre dessiné autour d'elles. On garde cet ordre, sinon l'avancement enregistré montrerait le cadre sans la réponse.
  for (const id of ids) {
    const b = boxes.get(id), node = findNode(page, id)?.node, out = b ? hangingOut(node) : 0;
    if (b) boxes.set(id, narrowHead(node, b));
    if (b && out && ids.some((k) => { const c = boxes.get(k); return k !== id && c && !hasText(findNode(page, k)?.node) && c.x <= b.x && c.x + c.w >= b.x + b.w && Math.abs(c.y - b.y) <= 20; })) boxes.set(id, { ...b, x: b.x + out });
  }
  const steps = ids.filter((id) => boxes.get(id)).sort((a, b) => {
    const A = boxes.get(a)!, B = boxes.get(b)!;
    return Math.abs(A.y - B.y) > 20 ? A.y - B.y : A.x - B.x;
  });
  for (const [b, t] of backs) if (!steps.includes(t)) backs.delete(b);
  return steps;
}

/** Où l'on en est : étapes ordonnées, fonds, nombre d'étapes révélées. */
export interface Avance { steps: string[]; backs: Map<string, string>; shown: number }

/** Éléments à révéler : [id, rang de l'étape qui les montre] ; un fond suit sa réponse. */
export function parties({ steps, backs }: Avance): [string, number][] {
  const rank = new Map(steps.map((id, i) => [id, i]));
  return steps.map((id, i) => [id, rank.get(backs.get(id) ?? "") ?? i]);
}
/** Rang de la prochaine étape à révéler (fonds sautés), ou -1. */
export const rangSuivant = (a: Avance) => a.steps.findIndex((id, i) => i >= a.shown && !a.backs.has(id));
/** Rang de la dernière étape révélée avant « end » (fonds sautés), ou -1. */
export function dernierRang(a: Avance, end = a.shown): number {
  let i = Math.min(end, a.steps.length) - 1;
  while (i >= 0 && a.backs.has(a.steps[i])) i--;
  return i;
}
/** Révèle l'étape suivante ; faux s'il n'y en a plus. Après la dernière, le total est atteint même s'il finit par un fond. */
export function reveler(a: Avance): boolean {
  const r = rangSuivant(a);
  a.shown = r < 0 ? a.steps.length : r + 1;
  if (r >= 0 && rangSuivant(a) < 0) a.shown = a.steps.length;
  return r >= 0;
}

/** Étapes de correction d'une feuille (sans la présenter) : contenu des « _Corr » et objets marqués « étape »,
 *  comme au chargement d'une feuille en présentation. `m` : repère du parent. */
export function etapesCorrection(page: Page): { node: SceneNode; m: Mat }[] {
  const out: { node: SceneNode; m: Mat }[] = [];
  const visit = (nodes: SceneNode[], m: Mat) => {
    for (const c of nodes) {
      if (!c.visible && !isCorrection(c)) continue;
      if (isCorrection(c)) { const k = mul(m, c.transform); out.push(...(c as GroupNode).children.map((node) => ({ node, m: k }))); continue; }
      if (c.step) out.push({ node: c, m });
      if (c.type === "group") visit(c.children, mul(m, c.transform));
    }
  };
  visit(page.layers, IDENTITY);
  return out;
}
export const countSteps = (page: Page): number => etapesCorrection(page).length;

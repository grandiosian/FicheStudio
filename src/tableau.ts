// Tableaux de la charte : un groupe par rangée, un groupe par case (rectangle + texte).
// Cases fusionnées : la première case porte `span` et prend toute la place ; les cases couvertes sont masquées et
// gardent leur propre taille, ce qui permet de séparer à l'identique et de retrouver la grille.
import { store } from "./store";
import { uid, type GroupNode, type SceneNode, type ShapeNode, type TextNode } from "./model";

export interface Cell { group: GroupNode; rect: ShapeNode; text: TextNode }
export interface Range { r0: number; c0: number; r1: number; c1: number }

/** Cases d'un tableau (rangées de cases, rectangle + texte), ou null si l'élément n'en est pas un. */
export function tableCells(n: SceneNode): Cell[][] | null {
  if (n.type !== "group" || n.isLayer || n.mask || !n.children.length) return null;
  const rows: Cell[][] = [];
  for (const r of n.children) {
    if (r.type !== "group" || !r.children.length) return null;
    const cells: Cell[] = [];
    for (const c of r.children) {
      if (c.type !== "group" || c.children.length !== 2) return null;
      const [rect, text] = c.children;
      if (rect.type !== "shape" || rect.kind !== "rect" || text.type !== "text" || !text.frame) return null;
      cells.push({ group: c, rect, text });
    }
    if (rows.length && cells.length !== rows[0].length) return null;
    rows.push(cells);
  }
  return rows;
}

/** Tableau qui contient l'élément (rangée, case, texte d'une case), ou l'élément lui-même. */
export function tableOf(id: string): SceneNode | null {
  for (let f = store.find(id); f; f = store.find(f.parent.id)) {
    if (tableCells(f.node)) return f.node;
    if (store.page.layers.includes(f.parent)) break;
  }
  return null;
}

const spanOf = (c: Cell): [number, number] => c.group.span ?? [1, 1]; // [colonnes, rangées]

/** Largeurs des colonnes et hauteurs des rangées, cases fusionnées défalquées de ce qu'elles couvrent. */
export function tableSizes(rows: Cell[][]): { widths: number[]; heights: number[] } {
  const w = (i: number, j: number) => rows[i][j].rect.w - rows[i].slice(j + 1, j + spanOf(rows[i][j])[0]).reduce((s, c) => s + c.rect.w, 0);
  const h = (i: number, j: number) => rows[i][j].rect.h - rows.slice(i + 1, i + spanOf(rows[i][j])[1]).reduce((s, r) => s + r[j].rect.h, 0);
  return { widths: rows[0].map((_, j) => w(0, j)), heights: rows.map((_, i) => h(i, 0)) };
}

/** Pose la grille : largeurs, hauteurs (px) et coin du tableau ; chaque texte suit sa case en gardant ses marges. */
export function layoutTable(n: SceneNode, widths: number[], heights: number[], at?: { x: number; y: number }) {
  const rows = tableCells(n);
  if (!rows) return;
  const o = at ?? { x: rows[0][0].rect.x, y: rows[0][0].rect.y };
  const sum = (v: number[], a: number, b: number) => v.slice(a, b).reduce((s, x) => s + x, 0);
  rows.forEach((cells, i) => cells.forEach((c, j) => {
    const { rect, text } = c, f = text.frame!, [cs, rs] = spanOf(c);
    const x = o.x + sum(widths, 0, j), y = o.y + sum(heights, 0, i), w = sum(widths, j, j + cs), h = sum(heights, i, i + rs);
    const full = Math.abs(f.h - rect.h) < 1; // cadre de toute la case ; anciens tableaux : une ligne
    f.x = x + (f.x - rect.x); f.y = y + (f.y - rect.y); f.w = Math.max(1, f.w + w - rect.w); if (full) f.h = h;
    Object.assign(rect, { x, y, w, h });
  }));
}

/** Étend une plage jusqu'à contenir en entier les cases fusionnées qu'elle touche. */
export function wholeRange(rows: Cell[][], g: Range): Range {
  let { r0, c0, r1, c1 } = g;
  for (let again = true; again;) {
    again = false;
    rows.forEach((cells, i) => cells.forEach((c, j) => {
      const [cs, rs] = spanOf(c), i1 = i + rs - 1, j1 = j + cs - 1;
      if (cs * rs === 1 || i > r1 || i1 < r0 || j > c1 || j1 < c0) return;
      if (i < r0 || i1 > r1 || j < c0 || j1 > c1) {
        r0 = Math.min(r0, i); r1 = Math.max(r1, i1); c0 = Math.min(c0, j); c1 = Math.max(c1, j1);
        again = true;
      }
    }));
  }
  return { r0, c0, r1, c1 };
}

/** Réunit la plage en une case (`merge`), ou lui rend ses cases d'origine. */
export function mergeCells(n: SceneNode, g: Range, merge: boolean) {
  const rows = tableCells(n);
  if (!rows) return;
  const { widths, heights } = tableSizes(rows), { r0, c0, r1, c1 } = wholeRange(rows, g);
  const empty = (t: TextNode) => t.paragraphs.every((p) => p.runs.every((r) => !r.text.trim()));
  const first = rows[r0][c0];
  for (let i = r0; i <= r1; i++) for (let j = c0; j <= c1; j++) {
    const c = rows[i][j];
    delete c.group.span;
    c.group.visible = !merge || c === first;
    if (!merge || c === first || empty(c.text)) continue;
    // le texte des cases réunies n'est pas perdu : il passe à la suite, dans la première
    first.text.paragraphs = [...(empty(first.text) ? [] : first.text.paragraphs), ...c.text.paragraphs];
    c.text.paragraphs = [blank(c.text)];
  }
  if (merge && (r1 > r0 || c1 > c0)) first.group.span = [c1 - c0 + 1, r1 - r0 + 1];
  layoutTable(n, widths, heights);
}

const blank = (t: TextNode) => ({ ...t.paragraphs[0], runs: [{ ...t.paragraphs[0].runs[0], text: "" }] });

/** Ajoute (copie vide de la dernière) ou retire la dernière rangée ou colonne. */
export function growTable(n: SceneNode, what: "row" | "col", add: boolean) {
  const rows = tableCells(n);
  if (!rows || n.type !== "group") return;
  const { widths, heights } = tableSizes(rows), sizes = what === "row" ? heights : widths;
  if (!add && sizes.length < 2) return;
  const copy = <T extends SceneNode>(g: T): T => {
    const c = structuredClone(g);
    const visit = (x: SceneNode) => {
      x.id = uid();
      x.visible = true;
      if (x.type === "group") { delete x.span; x.children.forEach(visit); }
      if (x.type === "text") x.paragraphs = [blank(x)];
    };
    visit(c);
    return c;
  };
  if (add) {
    if (what === "row") n.children.push(copy(n.children[rows.length - 1]));
    else for (const r of n.children) if (r.type === "group") r.children.push(copy(r.children[r.children.length - 1]));
    sizes.push(sizes[sizes.length - 1]);
  } else {
    // une case fusionnée qui atteint la partie retirée se raccourcit
    const k = what === "row" ? 1 : 0, end = sizes.length;
    rows.forEach((cells, i) => cells.forEach((c, j) => {
      if (!c.group.span || (k ? i : j) + c.group.span[k] < end) return;
      c.group.span[k]--;
      if (c.group.span[0] * c.group.span[1] <= 1) delete c.group.span;
    }));
    if (what === "row") n.children.pop(); else for (const r of n.children) if (r.type === "group") r.children.pop();
    sizes.pop();
  }
  // la copie a la taille d'une case fusionnée, ou son texte : la grille remet tout en place
  n.children.forEach((r, i) => { if (r.type === "group") r.children.forEach((c, j) => (c.name = `Case ${i + 1}.${j + 1}`)); });
  layoutTable(n, widths, heights);
}

// Ressource à côté de la feuille : quelles ressources une feuille cite, et leur dessin dans le panneau de droite (`exopanneau.ts`).
// Travaille sur les fiches (`feuilles`), pas sur les pages : dans un fichier Affinity, elles sont les calques d'une même page.
import { store } from "./store";
import { isCorrection, type Doc, type GroupNode, type SceneNode } from "./model";
import { ressourcesDans, type Feuille } from "./etapes";
import { feuilles, texteFeuille } from "./exos";
import { idsUniques, renderPage } from "./render";
import { blocVisuel, cibleDe, findRefs, poserRenvois, resourceIndex, type RefMatch, type Renvois } from "./reflinks";

export type Ref = Pick<RefMatch, "key" | "kind">;
export const cleRef = (r: Ref) => `${r.kind}:${r.key}`;
export interface Cible { ref: Ref; feuille: Feuille; node: string | null; titre: string }

interface Lecture { l: Feuille[]; idx: Renvois; sheets: Map<string, number> }
const lectures = new WeakMap<Feuille[], Lecture>();   // `feuilles` rend une nouvelle liste quand le document change
function lire(doc: Doc): Lecture {
  const l = feuilles(doc), deja = lectures.get(l);
  if (deja) return deja;
  const idx = resourceIndex({ ...doc, pages: l.map((f) => ({ ...f.vue, name: f.nom, kind: f.kind })) });
  const r = { l, idx, sheets: new Map(l.map((f, i) => [f.nom, i])) };
  lectures.set(l, r);
  return r;
}

export function trouver(ref: Ref): Cible | null {
  const { l, idx, sheets } = lire(store.doc), c = cibleDe(ref, idx, sheets);
  return c ? { ref, feuille: l[c.page], node: c.node, titre: ref.kind === "sheet" ? ref.key : c.label.split(" · ")[0] } : null;
}

/** Ressources citées sur la feuille, dans l'ordre : « 6 à 8 » compte aussi la 7. */
export function ressourcesDe(f: Feuille | null): Cible[] {
  if (!f) return [];
  const { idx, sheets } = lire(store.doc), noms = new Set(sheets.keys()), out = new Map<string, Cible>();
  for (const t of texteFeuille(f)) {
    const refs: Ref[] = [...ressourcesDans(t).map((key) => ({ key, kind: "res" as const })), ...findRefs(t, noms, idx.noms)];
    for (const r of refs) {
      const c = trouver(r);
      if (c && c.feuille.id !== f.id && (r.kind === "res" || /^(ressource|evalres)$/.test(c.feuille.kind))) out.set(cleRef(r), c);
    }
  }
  return [...out.values()];
}

/** Renvois cliquables de la feuille affichée dans l'éditeur. */
export function renvoisEditeur(calque: SVGGElement, dessin: Element, f: Feuille | null): Ref[] {
  const { l, idx, sheets } = lire(store.doc);
  return poserRenvois(calque, dessin, store.page.layers, idx, sheets, f ? l.indexOf(f) : -1,
    (c) => `Ouvrir à côté : ${c.label}\n(glisser, double-clic ou Maj + clic : modifier le texte)`).map((p) => p.ref);
}

/** La feuille de la ressource sans ses corrigés : les réponses ne se montrent qu'en présentation, étape par étape. */
const sansCorrige = <T extends SceneNode>(nodes: T[]): T[] => nodes.filter((n) => !isCorrection(n) && !n.step)
  .map((n) => (n.type === "group" ? { ...n, children: sansCorrige((n as GroupNode).children) } : n) as T);

const NS = "http://www.w3.org/2000/svg";
/** Dessine la feuille dans `hote` ; renvoie ses renvois cliquables et l'encadré de la ressource (null : toute la feuille). */
export function dessiner(hote: HTMLElement, c: Cible): { refs: Ref[]; cadre: { x: number; y: number; w: number; h: number } | null } {
  const doc = store.doc, page = doc.pages[c.feuille.page];
  const vue = { ...c.feuille.vue, layers: sansCorrige(c.feuille.vue.layers) };
  const row = store.previewRow !== null ? doc.data.rows[store.previewRow] ?? null : null;
  // la feuille garde sa place dans le document : son gabarit et ses numéros sont dessinés
  const { defs, body } = idsUniques(renderPage({ ...doc, pages: doc.pages.map((p) => (p === page ? vue : p)) }, vue, { editor: true, row, cutMarks: false }), "res");
  hote.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${vue.width} ${vue.height}"><defs>${defs}</defs><g class="dessin">${body}</g><g class="liens"></g></svg>`;
  const dessin = hote.querySelector(".dessin")!, liens = hote.querySelector<SVGGElement>(".liens")!;
  const { l, idx, sheets } = lire(doc);
  const refs = poserRenvois(liens, dessin, vue.layers, idx, sheets, l.indexOf(c.feuille), (t) => `Ouvrir : ${t.label}`).map((p) => p.ref);
  const inv = liens.getCTM()?.inverse();
  const boite = (id: string) => {
    const el = dessin.querySelector<SVGGraphicsElement>(`[data-id="${id}"]`), m = el && inv?.multiply(el.getCTM()!);
    if (!el || !m) return null;
    const b = el.getBBox(), pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
    const x = Math.min(...pts.map((p) => p.x)), y = Math.min(...pts.map((p) => p.y));
    return { x, y, w: Math.max(...pts.map((p) => p.x)) - x, h: Math.max(...pts.map((p) => p.y)) - y };
  };
  const t = c.node ? boite(c.node) : null;
  if (!t) return { refs, cadre: null };
  const boites = vue.layers.filter((g) => g.visible).flatMap((g) => g.children).filter((n) => n.visible).map((n) => boite(n.id)).filter((b): b is NonNullable<typeof b> => !!b && b.w * b.h > 0);
  const bloc = blocVisuel(boites, t.x + t.w / 2, t.y + t.h / 2, { w: vue.width, h: vue.height });
  // titre isolé : on se place dessus, sur toute la largeur de la feuille
  return { refs, cadre: bloc && bloc.w * bloc.h > t.w * t.h * 4 ? bloc : { x: 0, y: t.y, w: vue.width, h: t.h } };
}

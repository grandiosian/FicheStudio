// Déroulé de l'atelier dans l'éditeur : << et >> changent de feuille (feuilles de travail, synthèse, évaluations), < et >
// montrent ou retirent la correction étape par étape, comme en présentation. Rien n'est modifié dans le document : les
// corrigés sont seulement montrés ou cachés à l'écran, jusqu'à « vue normale » (✕, Échap, ou une feuille choisie à la main).
import { render } from "./canvas";
import { countSteps, dernierRang, ordonner, parties, rendreCorrige, reveler, type Avance } from "./corrige";
import { fleche, ICONES_FLECHES } from "./fleches";
import { feuilleVoisine } from "./layerpages";
import { walk, type Page } from "./model";
import type { RenderOpts } from "./render";
import type { Box } from "./geom";
import { store } from "./store";

/** Correction pas à pas de la feuille affichée ; null : vue normale (calques visibles du document). */
let pas: (Avance & { page: string; contenu: string }) | null = null;
let barre: HTMLElement;

/** Objets de la feuille et leur visibilité : si l'un change (ajout, œil du calque), on revient à la vue normale,
 *  pour que l'enseignant voie ce qu'il vient de faire. */
function contenu(page: Page): string {
  const out: string[] = [];
  walk(page.layers, (n) => { out.push(n.id + (n.step ? "e" : "") + (n.visible ? "v" : "")); });
  return out.join();
}

/** Appelé par le canevas : la feuille avec ses corrigés, et de quoi cacher les étapes à venir ; null en vue normale. */
export function rendrePas(page: Page, opts: RenderOpts) {
  if (!pas) return null;
  const c = contenu(page);
  if (pas.page !== page.id || (pas.contenu && pas.contenu !== c)) { pas = null; return null; }
  pas.contenu = c;
  const p = pas, r = rendreCorrige(store.doc, page, opts);
  return { ...r, poser: (racine: Element, boite: (id: string) => Box | null) => {
    p.backs = r.backs;
    p.steps = ordonner(page, r.ids, r.backs, (id) => { const b = boite(id); return b && (b.w || b.h) ? b : null; });
    p.shown = Math.min(p.shown, p.steps.length);
    for (const [id, rang] of parties(p)) if (rang >= p.shown) racine.querySelector<SVGElement>(`[data-id="${id}"]`)?.style.setProperty("display", "none");
  } };
}

const commencer = (page: Page, shown: number) => { pas = { page: page.id, contenu: "", steps: [], backs: new Map(), shown }; };
const redessiner = () => { render(); dessiner(); };
const dire = (detail: string) => document.dispatchEvent(new CustomEvent("status", { detail }));

/** Feuille voisine du déroulé ; `shown` : étapes montrées à l'arrivée, null pour rester en vue normale. */
function allerFeuille(sens: 1 | -1, shown: number | null): boolean {
  const i = feuilleVoisine(store.doc.pages, store.pageIndex, sens);
  if (i === null) { dire(sens > 0 ? "Dernière feuille du déroulé." : "Première feuille du déroulé."); return false; }
  if (shown === null) pas = null; else commencer(store.doc.pages[i], shown);
  store.allerPage(i);
  return true;
}
export const changerFeuille = (sens: 1 | -1) => { if (!store.editingMaster) allerFeuille(sens, pas ? 0 : null); };

/** Une étape de correction en avant ou en arrière ; au bout de la feuille, la feuille voisine. */
export function changerPas(sens: 1 | -1) {
  if (store.editingMaster) return;
  if (sens > 0) {
    if (!pas) { commencer(store.page, 0); render(); }
    if (pas && reveler(pas)) { oublierCachee(); redessiner(); return; }
    if (!allerFeuille(1, 0)) redessiner();
    return;
  }
  const dernier = pas ? dernierRang(pas) : -1;
  if (pas && dernier >= 0) { pas.shown = dernierRang(pas, dernier) + 1; oublierCachee(); redessiner(); return; }
  allerFeuille(-1, Infinity);   // on revient sur une feuille déjà corrigée
}

/** Un objet qui vient d'être caché ne reste pas sélectionné : Suppr ou les flèches agiraient sur lui sans qu'on le voie. */
function oublierCachee() {
  if (!pas || !store.selection.length) return;
  const caches = new Set(parties(pas).filter(([, r]) => r >= pas!.shown).map(([id]) => id));
  const reste = store.selection.filter((id) => { for (let f = store.find(id); f; f = store.find(f.parent.id)) if (caches.has(f.node.id)) return false; return true; });
  if (reste.length !== store.selection.length) store.select(reste);
}

export const pasAPas = () => !!pas;
export function vueNormale() { pas = null; redessiner(); }

/** Flèches du clavier (sans objet sélectionné). `actif` : vrai si l'éditeur est toujours au premier plan. */
export function flecheDeroule(sens: 1 | -1, maintenue: boolean, actif: () => boolean) {
  fleche(sens, maintenue, () => { if (actif()) changerPas(sens); }, () => { if (actif()) changerFeuille(sens); });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function dessiner() {
  barre.hidden = !!store.editingMaster;
  if (barre.hidden) return;
  const page = store.page, actif = pas?.page === page.id ? pas : null, n = actif ? actif.steps.length : countSteps(page);
  const b = (k: string, d: string, t: string, off = false) => `<button type="button" data-d="${k}" title="${t}" aria-label="${t}" ${off ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></button>`;
  const avant = feuilleVoisine(store.doc.pages, store.pageIndex, -1) === null, apres = feuilleVoisine(store.doc.pages, store.pageIndex, 1) === null;
  barre.innerHTML = b("f-", ICONES_FLECHES.feuillePrec, "Feuille précédente (← trois fois)", avant)
    + b("p-", ICONES_FLECHES.pasPrec, "Étape de correction précédente (←)", avant && !(actif && dernierRang(actif) >= 0))
    + `<span><b>${esc(page.name)}</b><small>${actif ? `${actif.shown} / ${n}` : n ? `${n} étape${n > 1 ? "s" : ""}` : "sans correction"}</small></span>`
    + b("p+", ICONES_FLECHES.pasSuiv, "Étape de correction suivante (→)", apres && !(actif ? actif.shown < n : n))
    + b("f+", ICONES_FLECHES.feuilleSuiv, "Feuille suivante (→ trois fois)", apres)
    + (actif ? b("x", "M6 6l12 12 M18 6 6 18", "Revenir à la vue normale (Échap)") : "");
}

export function initDeroule(stage: HTMLElement) {
  barre = document.createElement("div");
  barre.id = "deroule";
  barre.setAttribute("role", "toolbar");
  barre.setAttribute("aria-label", "Déroulé : feuilles et étapes de correction");
  stage.appendChild(barre);
  barre.onmousedown = (e) => e.preventDefault();   // le clavier reste à la feuille (Espace, Entrée)
  barre.onclick = (e) => {
    const k = (e.target as Element).closest<HTMLElement>("[data-d]")?.dataset.d;
    if (k === "x") vueNormale();
    else if (k) (k[0] === "f" ? changerFeuille : changerPas)(k[1] === "+" ? 1 : -1);
  };
  store.on((why) => { if (why !== "live" && why !== "selection") dessiner(); });
  dessiner();
}

// Empreinte de chaque fiche (calque d'un fichier d'atelier) au moment de l'import : elle dit ensuite de quel côté une fiche a
// changé, dans Affinity ou dans FicheStudio, pour qu'une synchronisation n'écrase pas une retouche.
import type { Doc, GroupNode, Page } from "./model";

/** À augmenter quand la lecture des fichiers Affinity progresse (`io/afimport.ts`) : à la synchronisation suivante, les ateliers lus
 *  par une version plus ancienne sont comparés de nouveau, même si leur fichier n'a pas changé. */
export const LECTEUR_AF = 4;   // 4 : fiches empilées séparées en feuilles

/** Ce que FicheStudio ajoute à une fiche sans la retoucher (reporté à chaque réimport), et ce qui change à chaque lecture. */
const IGNORES = new Set(["id", "visible", "locked", "comp", "step", "tag", "isLayer", "anchor"]);

/** `noms` faux : sans les noms des calques et des éléments, pour reconnaître une fiche renommée dans Affinity. */
export function empreinteFiche(l: GroupNode, assets: Doc["assets"], noms = true): string {
  const s = JSON.stringify(l, (k, v) => (IGNORES.has(k) || (!noms && k === "name") ? undefined : k === "asset" ? assets[v]?.name : v));
  let a = 5381, b = 52711;   // deux hachages de 32 bits : assez pour comparer une fiche à elle-même
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a, 33) ^ c; b = Math.imul(b, 31) ^ c; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Clé de chaque calque : son nom, avec un rang pour les suivants du même nom (« P01#2 »). */
export function clesDesFiches(pages: Page[]): Map<GroupNode, string> {
  const out = new Map<GroupNode, string>(), rangs = new Map<string, number>();
  for (const l of pages.flatMap((p) => p.layers)) {
    const n = (rangs.get(l.name) ?? 0) + 1;
    rangs.set(l.name, n);
    out.set(l, n > 1 ? `${l.name}#${n}` : l.name);
  }
  return out;
}
/** Clé de la fiche → empreinte. */
export const empreintes = (doc: Pick<Doc, "pages" | "assets">): Record<string, string> =>
  Object.fromEntries([...clesDesFiches(doc.pages)].map(([l, k]) => [k, empreinteFiche(l, doc.assets)]));

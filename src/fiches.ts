// Empreinte de chaque fiche (calque d'un fichier d'atelier) au moment de l'import : elle dit ensuite de quel côté une fiche a
// changé, dans Affinity ou dans FicheStudio, pour qu'une synchronisation n'écrase pas une retouche.
import type { Doc, GroupNode } from "./model";

/** À augmenter quand la lecture des fichiers Affinity progresse (`io/afimport.ts`) : à la synchronisation suivante, les ateliers lus
 *  par une version plus ancienne sont comparés de nouveau, même si leur fichier n'a pas changé. */
export const LECTEUR_AF = 1;

/** Ce que FicheStudio ajoute à une fiche sans la retoucher (reporté à chaque réimport), et ce qui change à chaque lecture. */
const IGNORES = new Set(["id", "visible", "locked", "comp", "step", "tag", "isLayer", "anchor"]);

export function empreinteFiche(l: GroupNode, assets: Doc["assets"]): string {
  const s = JSON.stringify(l, (k, v) => (IGNORES.has(k) ? undefined : k === "asset" ? assets[v]?.name : v));
  let a = 5381, b = 52711;   // deux hachages de 32 bits : assez pour comparer une fiche à elle-même
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a, 33) ^ c; b = Math.imul(b, 31) ^ c; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Nom de la fiche → empreinte. Deux calques du même nom : les suivants portent un rang (« P01#2 »). */
export function empreintes(doc: Pick<Doc, "pages" | "assets">): Record<string, string> {
  const out: Record<string, string> = {}, rangs = new Map<string, number>();
  for (const l of doc.pages.flatMap((p) => p.layers)) {
    const n = (rangs.get(l.name) ?? 0) + 1;
    rangs.set(l.name, n);
    out[n > 1 ? `${l.name}#${n}` : l.name] = empreinteFiche(l, doc.assets);
  }
  return out;
}

// « Mettre à jour les ateliers modifiés » : les ateliers de la Centrale dont le fichier Affinity (ou une image) a changé depuis
// l'envoi sont réimportés, comme « Réimporter depuis Affinity ». L'avancement des classes n'est jamais écrit ici : il est repéré
// par rang d'étape, on signale donc les feuilles commencées dont les étapes de correction changent.
import { carteCentrale, imagesDesDossiers, ouvrirDoc, pairesCentrale, type Paire, type Progres } from "./ateliers";
import { linkedPath, rangerImages, trouverImage } from "./assets";
import { chargerCentrale, chargerDocument, enregistrerResume, mettreAJourDocument, nomDocumentCentrale, type CentraleDonnees } from "./centrale";
import { integrer } from "./envoi";
import { boxOfPoints, mul, shapeToSubpaths, subpathsBox, transformBox, unionBox, type Box } from "./geom";
import { IDENTITY, type Doc, type Mat, type Page, type SceneNode } from "./model";
import { etapesCorrection } from "./present";
import { appliquer, mergeReimport, type Fusion } from "./reimport";
import { store } from "./store";

export interface Decalage { classe: string; feuille: string; fait: number; total: number; nouveau: number | null }   // nouveau null : feuille retirée
export interface MiseAJour {
  paire: Paire; images: string[];        // images changées
  feuilles: string[];                    // feuilles dont le contenu change
  fusion: Pick<Fusion, "kept" | "retirees" | "nouvelles" | "sansFeuille">;
  decalages: Decalage[];
  ouvert: boolean;                       // dans un onglet dont le contenu n'est pas celui de la Centrale
  erreur?: string;
}
export interface Examen { modifies: MiseAJour[]; autres: Paire[]; sansFichier: Paire[] }

/** Le fichier Affinity a été enregistré après la version de la Centrale (sans l'ouvrir : il a pu l'être sans changement). */
export const fichierChange = (p: Paire) => !!p.af && p.af.modifie > p.depuis;

const texte = (n: SceneNode): string => n.type === "text" ? n.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n")
  : n.type === "group" ? n.children.map(texte).join("|") : "";
function boite(n: SceneNode, m: Mat = IDENTITY): Box | null {
  const c = mul(m, n.transform);
  if (n.type === "group") return n.children.reduce<Box | null>((b, k) => { const x = boite(k, c); return x ? unionBox(b, x) : b; }, null);
  if (n.type === "text") return n.frame ? transformBox(c, n.frame) : boxOfPoints([{ x: c[4], y: c[5] }]);
  return transformBox(c, n.type === "image" ? { x: 0, y: 0, w: n.w, h: n.h } : subpathsBox(n.type === "shape" ? shapeToSubpaths(n) : n.subpaths));
}
/** Étapes de correction d'une feuille, dans l'ordre où elles apparaissent en présentation (haut en bas, gauche à droite). */
const suite = (p: Page) => etapesCorrection(p).map(({ node, m }) => ({ t: texte(node), b: boite(node, m) ?? { x: 0, y: 0, w: 0, h: 0 } }))
  .sort((a, b) => (Math.abs(a.b.y - b.b.y) > 20 ? a.b.y - b.b.y : a.b.x - b.b.x));
/** Mêmes étapes au même rang : chacune a le même texte, ou la même place (faute corrigée dans une réponse). */
function memeSuite(a: Page, b: Page): boolean {
  const x = suite(a), y = suite(b);
  return x.length === y.length && x.every((e, i) => (e.t && e.t === y[i].t) || (Math.abs(e.b.x - y[i].b.x) < 60 && Math.abs(e.b.y - y[i].b.y) < 60));
}

type Avancement = { pages?: Record<string, { shown?: number; total?: number }>; mark?: { page?: string } };
/** Feuilles commencées par une classe (pas encore finies) dont les étapes changent. */
function decalagesDe(avant: Page[], apres: Page[], nom: string, c: CentraleDonnees): Decalage[] {
  const out: Decalage[] = [], libelles = new Map(c.classes.flatMap((k) => [[k.id, k.court || k.nom] as const, ...k.groupes.map((g) => [g.id, `${k.court || k.nom} ${g.nom}`] as const)]));
  for (const [cible, docs] of Object.entries(c.avancement)) for (const [d, v] of Object.entries(docs)) {
    if (nomDocumentCentrale(d) !== nom) continue;
    const av = v as Avancement;
    for (const [i, p] of avant.entries()) {
      const cle = p.name || `#${i + 1}`, x = av.pages?.[cle], fait = x?.shown ?? 0, total = x?.total ?? 0;
      if (!(fait > 0 && fait < total) && av.mark?.page !== cle) continue;
      const q = apres.find((y, j) => (y.name || `#${j + 1}`) === cle);
      if (!q || !memeSuite(p, q)) out.push({ classe: libelles.get(cible) ?? cible, feuille: cle, fait, total, nouveau: q ? etapesCorrection(q).length : null });
    }
  }
  return out;
}

/** Contenu d'une feuille sans ce qui change à chaque import (identifiants, clés d'images). */
const empreinte = (p: Page, d: Doc) => JSON.stringify(p.layers, (k, v) => (k === "id" ? undefined : k === "asset" ? d.assets[v]?.name : v));
const contenu = (d: Doc) => JSON.stringify([d.pages, d.masters, d.fields, d.atelier]);
/** Onglets où ce document est ouvert. */
const onglets = (nom: string) => store.allDocs().docs.flatMap((d, i) => (nomDocumentCentrale(d.name) === nom ? [{ i, d }] : []));

async function fusionner(p: Paire) {
  const doc = await ouvrirDoc(await chargerDocument(p.doc.nom)), neuf = await ouvrirDoc(await p.af!.lire());
  return { doc, neuf, fusion: mergeReimport(doc, neuf) };
}

/** Ce qui a changé dans les dossiers reliés depuis l'envoi. Rien n'est modifié. */
export async function examiner(progres: Progres): Promise<Examen> {
  const paires = pairesCentrale(), out: Examen = { modifies: [], autres: paires.filter((p) => p.autre), sansFichier: paires.filter((p) => !p.af) };
  progres("Recherche des images…");
  const images = rangerImages(await imagesDesDossiers()), avecFichier = paires.filter((p) => p.af);
  let centrale: CentraleDonnees | null = null;
  for (const [i, p] of avecFichier.entries()) {
    progres(`Comparaison ${i + 1} / ${avecFichier.length} : ${p.titre}`);
    try {
      const af = await ouvrirDoc(await p.af!.lire()), changees: string[] = [];
      for (const k of Object.keys(af.assets)) {
        const f = af.assets[k].data ? null : trouverImage(af, k, images);
        if (f && (await f.lire()).lastModified > p.depuis) changees.push(f.nom);
      }
      if (!fichierChange(p) && !changees.length) continue;
      const { doc, neuf, fusion } = await fusionner(p);
      const noms = { ...doc, assets: { ...doc.assets, ...neuf.assets } }, avant = new Map(doc.pages.map((x) => [x.id, empreinte(x, doc)]));
      const feuilles = fusion.pages.filter((x) => avant.has(x.id) && avant.get(x.id) !== empreinte(x, noms)).map((x) => x.name);
      // enregistré de nouveau sans changement (zoom, calque actif…)
      if (!feuilles.length && !changees.length && !fusion.nouvelles.length && !fusion.retirees.length) continue;
      centrale ??= await chargerCentrale();
      const la = contenu(doc);
      out.modifies.push({ paire: p, images: [...new Set(changees)], feuilles, fusion, decalages: decalagesDe(doc.pages, fusion.pages, p.doc.nom, centrale), ouvert: onglets(p.doc.nom).some(({ d }) => contenu(d) !== la) });
    } catch (e) {
      out.modifies.push({ paire: p, images: [], feuilles: [], fusion: { kept: 0, retirees: [], nouvelles: [], sansFeuille: [] }, decalages: [], ouvert: false, erreur: (e as Error).message });
    }
  }
  return out;
}

export interface BilanMaj { faits: string[]; images: { titre: string; noms: string[] }[]; echecs: { titre: string; erreur: string }[] }
export async function mettreAJour(l: MiseAJour[], progres: Progres): Promise<BilanMaj> {
  const bilan: BilanMaj = { faits: [], images: [], echecs: [] };
  progres("Recherche des images…");
  const images = rangerImages(await imagesDesDossiers());
  for (const [i, { paire: p }] of l.entries()) {
    const titre = `${p.titre} (${p.niveau}e)`;
    progres(`Mise à jour ${i + 1} / ${l.length} : ${p.titre}`);
    try {
      const { doc, neuf, fusion } = await fusionner(p), la = contenu(doc), ouverts = onglets(p.doc.nom);
      if (ouverts.some(({ d }) => contenu(d) !== la)) throw new Error("ouvert dans un onglet avec un autre contenu ; fermez l'onglet puis recommencez");
      const retirees: Doc["assets"] = {}, avant = { ...doc.assets };
      appliquer(doc, neuf, fusion.pages, retirees);
      const manque = await integrer(doc, images);
      // image absente des dossiers : la copie déjà sur la Centrale sert encore, si son nom ne prête pas à confusion
      const nom = (s: string) => s.split("/").pop()!.normalize("NFC").toLowerCase(), noms: string[] = [];
      for (const [k, a] of Object.entries(doc.assets)) if (!a.data) {
        const n = nom(linkedPath(a) ?? a.name), l1 = Object.values(avant).filter((x) => x.data && nom(x.name) === n);
        if (l1.length === 1 && Object.values(doc.assets).filter((x) => nom(linkedPath(x) ?? x.name) === n).length === 1) doc.assets[k] = l1[0]; else noms.push(n);
      }
      if (manque.length && noms.length) bilan.images.push({ titre, noms: [...new Set(noms)] });
      await mettreAJourDocument(p.doc, JSON.stringify(doc));
      for (const { i: k } of ouverts) store.remplacer(k, structuredClone(doc));
      await enregistrerResume(p.doc.nom, await carteCentrale(p.af!, doc)).catch(() => {});   // sinon FicheStudio relira le document
      bilan.faits.push(titre);
    } catch (e) {
      bilan.echecs.push({ titre, erreur: (e as Error).message });
      if (/Connectez-vous/.test((e as Error).message)) break;
    }
  }
  return bilan;
}

// « Synchroniser », ateliers nouveaux : copie chaque atelier de « Mes ateliers » sur le serveur de l'enseignant, images comprises,
// pour les retrouver sur tout ordinateur. Rien n'est remplacé : un document déjà présent est gardé, avec l'avancement des classes.
import { carteCentrale, imagesDesDossiers, nomPiece, nomsCentrale, ouvrirDoc, type Atelier, type Progres } from "./ateliers";
import { linkedPath, rangerImages, trouverImage } from "./assets";
import { ajouterDocument, ajouterPiece, enregistrerResume, listerDocuments, listerPieces, nomDocumentCentrale } from "./centrale";
import { separerFiches } from "./layerpages";
import type { Doc } from "./model";

export interface Bilan { envoyes: string[]; gardes: string[]; images: { titre: string; noms: string[] }[]; echecs: { titre: string; erreur: string }[]; octets: number }

/** Version à envoyer : la première du poste, si l'atelier n'est pas déjà sur la Centrale. */
export function aEnvoyer(l: Atelier[]): Atelier[] {
  return l.filter((a) => a.versions.length && !a.versions.some((v) => v.centrale)
    && !nomsCentrale.has(a.ancien ? nomPiece(a.versions[0].fichier) : nomDocumentCentrale(a.versions[0].fichier.replace(/\.[^.]+$/, ""))));
}

const LIMITE = 600 * 1024, COTE = 1800;   // au-delà : image réduite, encore nette sur une demi-page A4 imprimée
const enDataUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

/** Les navigateurs (sauf Safari) n'affichent pas les TIFF : convertis en PNG. */
async function tiffEnPng(b: Blob): Promise<Blob> {
  const { default: UTIF } = await import("utif2");
  const buf = await b.arrayBuffer(), page = UTIF.decode(buf)[0];
  UTIF.decodeImage(buf, page);
  const c = document.createElement("canvas");
  c.width = page.width; c.height = page.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(UTIF.toRGBA8(page)), page.width, page.height), 0, 0);
  return new Promise((res, rej) => c.toBlob((p) => (p ? res(p) : rej(new Error("TIFF illisible"))), "image/png"));
}

/** Image prête à copier dans le document : photos lourdes réduites, TIFF convertis. */
async function preparer(b: Blob, nom: string): Promise<{ mime: string; data: string }> {
  const svg = /svg/.test(b.type) || /\.svg$/i.test(nom);
  if (svg) return { mime: "image/svg+xml", data: await enDataUrl(new Blob([b], { type: "image/svg+xml" })) };
  if (/\.tiff?$/i.test(nom)) b = await tiffEnPng(b);
  const u = URL.createObjectURL(b), img = new Image();
  try {
    img.src = u;
    await img.decode();   // illisible (PSD) : signalée comme manquante
    if (b.size <= LIMITE && /png|jpeg|gif|webp/.test(b.type)) return { mime: b.type, data: await enDataUrl(b) };
    const k = Math.min(1, COTE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext("2d")!;
    x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let transparente = false;
    for (let i = 3; i < d.length && !transparente; i += 4) transparente = d[i] < 255;
    const mime = transparente ? "image/png" : "image/jpeg";
    const petit = await new Promise<Blob | null>((res) => c.toBlob(res, mime, 0.88));
    const final = petit && (petit.size < b.size || !/png|jpeg|gif|webp/.test(b.type)) ? petit : b;
    return { mime: final.type || mime, data: await enDataUrl(final) };
  } finally { URL.revokeObjectURL(u); }
}

/** Copie les images dans le document ; renvoie les noms de celles qui manquent. */
export async function integrer(doc: Doc, images: ReturnType<typeof rangerImages>): Promise<string[]> {
  const manquantes: string[] = [];
  // les fichiers sont cherchés avant toute copie : le choix entre homonymes compare les chemins de toutes les images liées
  const choix = Object.keys(doc.assets).filter((k) => !doc.assets[k].data).map((k) => ({ k, f: trouverImage(doc, k, images) }));
  for (const [k, a] of Object.entries(doc.assets)) if (a.data && a.data.length > LIMITE * 1.4) {
    try { doc.assets[k] = { ...a, ...(await preparer(await (await fetch(a.data)).blob(), a.name)) }; } catch { /* gardée telle quelle */ }
  }
  for (const { k, f } of choix) {
    const a = doc.assets[k];
    try {
      if (!f) throw new Error("introuvable");
      doc.assets[k] = { name: a.name, w: a.w, h: a.h, ...(await preparer(await f.lire(), f.nom)) };
    } catch { manquantes.push((linkedPath(a) ?? a.name).split("/").pop()!); }
  }
  return [...new Set(manquantes)];
}

export async function envoyerSurCentrale(liste: Atelier[], progres: Progres): Promise<Bilan> {
  const bilan: Bilan = { envoyes: [], gardes: [], images: [], echecs: [], octets: 0 };
  progres("Recherche des images…");
  const images = rangerImages(await imagesDesDossiers());
  const presents = new Set((await listerDocuments()).map((d) => d.nom)), pieces = new Set((await listerPieces()).map((p) => p.nom));
  for (const [i, a] of liste.entries()) {
    const v = a.versions[0], titre = `${a.titre} (${a.niveau}e)`;
    progres(`Envoi ${i + 1} / ${liste.length} : ${a.titre}`);
    try {
      let nouveau: boolean;
      if (a.ancien) {
        const f = await v.lire(), nom = nomPiece(v.fichier);
        nouveau = !pieces.has(nom) && await ajouterPiece(nom, f);
        if (nouveau) bilan.octets += f.size;
      } else {
        const nom = nomDocumentCentrale(v.fichier.replace(/\.[^.]+$/, ""));
        nouveau = false;
        if (!presents.has(nom)) {
          const doc = await ouvrirDoc(await v.lire()), manquantes = await integrer(doc, images);
          doc.pages = separerFiches(doc.pages).pages;
          const json = JSON.stringify(doc);
          nouveau = await ajouterDocument(nom, json);
          if (nouveau) {
            bilan.octets += json.length;
            if (manquantes.length) bilan.images.push({ titre, noms: manquantes });
            // la carte n'est qu'un raccourci : sans elle, FicheStudio relira le document
            await enregistrerResume(nom, await carteCentrale(v, doc)).catch(() => {});
          }
        }
      }
      (nouveau ? bilan.envoyes : bilan.gardes).push(titre);
    } catch (e) {
      bilan.echecs.push({ titre, erreur: (e as Error).message });
      if (/Connectez-vous/.test((e as Error).message)) break;   // session expirée : les suivants échoueraient aussi
    }
  }
  return bilan;
}

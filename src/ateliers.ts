// Répertoire des ateliers : retrouve les fichiers d'atelier dans les dossiers de l'enseignant (et sur la Centrale), en garde
// un résumé (niveau, séquence, séances, étapes par support) et les range. Les fichiers ne quittent pas le navigateur.
import { importAffinity } from "./io/afimport";
import { parseNative } from "./io/export";
import { pageToSvg } from "./render";
import { fines, lireAtelier, type Support } from "./etapes";
import { afThumbnail, kvGet, kvSet, scanDir, type DirHandle, type DocEntry } from "./docbrowser";
import { centraleApi, chargerDocument, chargerPiece, chargerResumes, enregistrerResume, listerDocuments, listerPieces, nomDocumentCentrale, type CalendrierLigne, type CentraleDocument } from "./centrale";
import { linkedPath, type FichierImage } from "./assets";
import type { Doc } from "./model";
import base from "./ateliers-base.json";
import anciens from "./ateliers-anciens.json";

export type Compte = Partial<Record<Support, number>>;
export interface Resume {
  titre: string; niveau: string; sequence: number | null; objectif: string;
  fichier: string;                       // nom du fichier, sans dossier
  seances: number;
  parties: { titre: string; segpa: boolean; n: Compte }[];
  segpa: boolean; evaluation: boolean;
  outils: string[];
  /** Premiers ateliers (2025-2026), avant la charte : PDF, diaporama ou dessin, dont les étapes ne sont pas lisibles. */
  ancien?: boolean;
  suite?: string;                        // atelier actuel sur le même sujet
  importe?: number;                      // document FicheStudio : date de lecture du fichier Affinity dont il vient
  source?: string;                       // nom de ce fichier (il a pu être renommé après l'envoi)
  lecteur?: number;                      // et version du lecteur (LECTEUR_AF)
}
export interface Version { fichier: string; chemin: string; modifie: number; etapes: number; resume: Resume; lire: () => Promise<File>; centrale: boolean }
export interface Atelier extends Resume { cle: string; versions: Version[] }   // versions vides : fichier pas encore relié

const sansAccent = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const cleDe = (r: { niveau: string; titre: string }) => `${r.niveau}|${sansAccent(r.titre).replace(/[^a-z0-9]+/g, " ").trim()}`;
export const etapesDe = (r: Resume) => r.parties.reduce((t, p) => t + Object.values(p.n).reduce((a, b) => a + (b ?? 0), 0), 0);
/** Étapes par support, sans la version SEGPA (les mêmes activités, adaptées). */
export function compteDe(r: Resume): Compte {
  const n: Compte = {};
  for (const p of r.parties) if (!p.segpa) for (const [k, v] of Object.entries(p.n)) n[k as Support] = (n[k as Support] ?? 0) + (v ?? 0);
  return n;
}

// ------------------------------------------------------------------ lecture d'un fichier

/** Valeur la plus fréquente. */
const majorite = <T>(l: T[]): T | undefined => [...new Set(l)].sort((a, b) => l.filter((x) => x === b).length - l.filter((x) => x === a).length)[0];

export const ouvrirDoc = async (f: File) => (/\.fstudio$/i.test(f.name) ? parseNative(await f.text()) : (await importAffinity(await f.arrayBuffer(), f.name, {})).doc);

/** Résumé d'un fichier, ou null s'il ne contient pas de feuille d'atelier (diaporama, évaluation seule, modèle, brouillon). */
const resumer = async (f: File, chemin: string) => resumerDoc(await ouvrirDoc(f), f.name, chemin);
function resumerDoc(doc: Doc, fichier: string, chemin: string): Resume | null {
  const { seances } = lireAtelier(doc);
  const feuilles = seances.flatMap((s) => s.feuilles);
  const eleve = feuilles.filter((x) => x.kind === "fiche" && !x.segpa);
  const nEtapes = fines(eleve.flatMap((x) => x.etapes)).length;
  if (!eleve.length || nEtapes < 3) return null;
  const nom = fichier.replace(/\.[^.]+$/, "");
  const niveau = majorite(eleve.map((x) => x.niveau).filter(Boolean)) ?? nom.match(/(?:^|[^0-9])([3-6])e(?![a-z])/i)?.[1] ?? chemin.match(/([3-6])\s*[eè]me/i)?.[1] ?? "";
  const titre = (eleve.find((x) => x.atelier)?.atelier ?? nom.replace(/^AT[-_ ]/i, "").replace(/[-_]+/g, " ")).replace(/\s*·\s*AT SEQ.*$/i, "").replace(/\s*\([3-6]e\)$/, "").trim();
  const outils = new Set<string>();
  const visite = (l: { outils: string[]; sous: typeof l }[]) => { for (const e of l) { e.outils.forEach((o) => outils.add(o)); visite(e.sous); } };
  visite(eleve.flatMap((x) => x.etapes));
  return {
    titre, niveau, sequence: majorite(eleve.map((x) => x.sequence).filter((x): x is number => x !== null)) ?? null,
    objectif: feuilles.find((x) => x.resume)?.resume ?? "", fichier,
    seances: Math.max(...feuilles.filter((x) => !x.segpa).map((x) => x.seanceFin ?? 0)),
    parties: seances.map((s) => {
      const n: Compte = {};
      for (const e of fines(s.feuilles.flatMap((x) => x.etapes))) n[e.support] = (n[e.support] ?? 0) + 1;
      return { titre: s.titre, segpa: s.feuilles.some((x) => x.segpa), n };
    }),
    segpa: feuilles.some((x) => x.segpa), evaluation: feuilles.some((x) => x.kind === "eval"), outils: [...outils], ...(/\.fstudio$/i.test(fichier) && doc.source ? { importe: doc.source.importedAt, source: doc.source.name, lecteur: doc.source.lecteur } : {}),
  };
}

// ------------------------------------------------------------------ dossiers

/** Dossiers et fichiers reliés (Chrome, Edge) : relus à chaque visite, tant que l'enseignant en garde l'accès. */
type Source = DirHandle | (FileSystemFileHandle & Pick<DirHandle, "queryPermission" | "requestPermission">);
let sources: Source[] = [];
const K_SOURCES = "ateliers.sources", K_RESUMES = "ateliers.resumes";
/** Augmenté quand la lecture des feuilles change : les résumés gardés sont refaits. */
const LECTURE = 2;
interface Garde { lecture: number; modifie: number; taille: number; chemin: string; resume: Resume | null }
let gardes: Record<string, Garde> = {};
const versions = new Map<string, Version>();

/** Fichiers d'atelier (« AT_… » de la charte, ou document FicheStudio), hors anciennes versions et travaux d'élèves. */
const estAtelier = (e: DocEntry) => (/^AT[-_ ].*\.af$/i.test(e.name) || (/\.fstudio$/i.test(e.name) && !/(^|\/)V\d+\/$/.test(e.path)))   // V1, V2… : copies de la Centrale (versmac.ts)
  && !/(^|[\/_ -])(OLD|SAUVEGARDES?|ARCHIVES?|[ÉE]L[ÈE]VES?)[\/_ -]/i.test(e.path.normalize("NFC"));

/** Premiers ateliers : reconnus par leur dossier et leur nom (répertoire `ateliers-anciens.json`), dossier OLD compris. */
const fin2 = (s: string) => s.split("/").slice(-2).join("/");
const PREMIERS: Resume[] = anciens.map((a) => ({ ...a, sequence: null, fichier: a.chemin.split("/").pop()!, parties: [], segpa: false, evaluation: true, outils: [], ancien: true }));
const parFichier = new Map(anciens.map((a, i) => [fin2(a.chemin), PREMIERS[i]]));
const estAncien = (chemin: string) => parFichier.has(fin2(chemin));
const fichiersAnciens = new Map<string, Version>();   // clé de l'atelier → fichier relié
function relierAnciens(l: DocEntry[], prefixe: string) {
  for (const e of l) {
    const r = parFichier.get(fin2(prefixe + e.path + e.name));
    if (r) fichiersAnciens.set(cleDe(r), { fichier: e.name, chemin: prefixe + e.path, modifie: e.modified, etapes: 0, resume: r, lire: e.get, centrale: false });
  }
}

/** Dossiers reliés, pour y écrire (versmac.ts). */
export const dossiersRelies = () => sources.filter((s): s is DirHandle => s.kind === "directory");
/** Dossier d'atelier, tel qu'écrit dans les liens d'images : « 4eme/03-reseau ». */
export const cleLien = (niveau: string, dossier: string) => `${niveau}/${dossier}`.normalize("NFC").toLowerCase();
const liens = new Map<string, string[]>();   // par fichier, tant qu'il n'a pas changé
/** Dossiers où des fichiers Affinity cherchent leurs images : renommés, Affinity ne les trouverait plus. */
export async function dossiersLies(progres: Progres): Promise<Set<string>> {
  const out = new Set<string>();
  for (const v of versions.values()) if (!v.centrale && /\.af$/i.test(v.fichier)) {
    const id = `${v.chemin}${v.fichier}:${v.modifie}`;
    if (!liens.has(id)) {
      progres(`Liens d'images de ${v.fichier}…`);
      const doc = await ouvrirDoc(await v.lire());
      liens.set(id, Object.values(doc.assets).flatMap((a) => {
        const p = linkedPath(a)?.split(/[\\/]/) ?? [], i = p.findIndex((x) => /^[3-6]\s*[eè]me/i.test(x.normalize("NFC")));
        return i >= 0 && p[i + 2] ? [cleLien(p[i], p[i + 1])] : [];
      }));
    }
    liens.get(id)!.forEach((x) => out.add(x));
  }
  return out;
}
/** Document de la Centrale affiché par une version d'atelier. */
export const documentDe = (v: Version) => (v.centrale ? docsCentrale.find((d) => `${d.nom}.fstudio` === v.fichier) ?? null : null);
/** Dossiers à relire avant une synchronisation : reliés et gardés (Chrome, Edge). */
export const aDesSources = () => sources.length > 0;
export type Progres = (m: string) => void;
const souffle = () => new Promise((r) => setTimeout(r, 0));   // laisse l'écran se redessiner entre deux fichiers

async function lireListe(l: DocEntry[], prefixe: string, centrale: boolean, progres: Progres) {
  const ids = new Set(l.map((e) => prefixe + e.path + e.name));
  for (const [i, e] of l.entries()) {
    const id = prefixe + e.path + e.name;
    // fichier déplacé (dossier renommé par « Synchroniser ») : son résumé le suit, sans le relire
    let g: Garde | undefined = gardes[id] ?? Object.entries(gardes).find(([k, x]) => k.endsWith(`/${e.name}`) && x.modifie === e.modified && x.taille === e.size)?.[1];
    if (g && !gardes[id]) g = gardes[id] = { ...g, chemin: prefixe + e.path };
    if (!g || g.lecture !== LECTURE || g.modifie !== e.modified || g.taille !== e.size) {
      progres(`Lecture ${i + 1} / ${l.length} : ${e.name}`);
      await souffle();
      let resume: Resume | null = null;
      try { resume = await resumer(await e.get(), prefixe + e.path); } catch (err) { console.warn(e.name, err); }
      g = gardes[id] = { lecture: LECTURE, modifie: e.modified, taille: e.size, chemin: prefixe + e.path, resume };
    }
    if (g.resume) versions.set(id, { fichier: e.name, chemin: g.chemin, modifie: e.modified, etapes: etapesDe(g.resume), resume: g.resume, lire: e.get, centrale });
  }
  // fichiers retirés ou renommés depuis
  for (const id of [...versions.keys()]) if (id.startsWith(prefixe) && !ids.has(id)) versions.delete(id);
  for (const id of Object.keys(gardes)) if (id.startsWith(prefixe) && !ids.has(id)) delete gardes[id];
  await kvSet(K_RESUMES, gardes);
}

async function lireSource(s: Source, progres: Progres) {
  if (s.kind === "directory") {
    // le nom du dossier choisi compte aussi : on peut relier directement « 07_AT_JEUDECARTE »
    const l = await scanDir(s as DirHandle, "", 0, [], (c) => /\.(af|fstudio)$/i.test(c) || estAncien(`${s.name}/${c}`));
    relierAnciens(l, `${s.name}/`);
    return lireListe(l.filter(estAtelier), `${s.name}/`, false, progres);
  }
  const f = await (s as FileSystemFileHandle).getFile();
  return lireListe([{ name: f.name, path: "", size: f.size, modified: f.lastModified, get: () => (s as FileSystemFileHandle).getFile() }], `= ${f.name}/`, false, progres);
}

/** Ce qui est connu tout de suite : résumés gardés, puis dossiers dont l'accès est encore accordé. Renvoie ceux à réautoriser. */
export async function chargerSources(progres: Progres): Promise<number> {
  gardes = (await kvGet<typeof gardes>(K_RESUMES)) ?? {};
  minis = { ...(await kvGet<typeof minis>(K_MINIS)), ...minis };
  sources = (await kvGet<Source[]>(K_SOURCES)) ?? [];
  let fermees = 0;
  for (const s of sources) {
    const p = await s.queryPermission({ mode: "read" }).catch(() => "denied" as PermissionState);
    if (p === "granted") await lireSource(s, progres).catch(() => { fermees++; }); else fermees++;
  }
  return fermees;
}
/** Chrome n'affiche plus sa demande quand elle a été ignorée plusieurs fois, et ne répond jamais : sans accord rapide, `secours`
 *  (écran) propose de choisir le dossier, ce qui vaut autorisation. */
type Mode = "read" | "readwrite";
export interface Secours { choisi: Promise<boolean>; fermer: () => void }
export async function rouvrirSources(progres: Progres, secours: (nom: string, choisir: () => Promise<void>) => Secours, mode: Mode = "read") {
  for (const s of [...sources]) {
    if ((await s.queryPermission({ mode }).catch(() => "prompt")) !== "granted") {
      progres(`Autorisation ${mode === "read" ? "de lire" : "de modifier"} « ${s.name} »…`);
      // écriture refusée : la lecture suffit pour le sens du Mac vers FicheStudio
      const accord = s.requestPermission({ mode }).then(async (p) => p === "granted" || (await s.queryPermission({ mode: "read" })) === "granted", () => false);
      const ok = await Promise.race([accord, new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
      if (!ok) {
        const w = secours(s.name, () => (s.kind === "directory" ? ajouterDossier(progres, mode) : ajouterFichiers(progres)));
        const r = await Promise.race([accord.then((a) => (a ? "accord" : new Promise<never>(() => {}))), w.choisi]);
        w.fermer();
        if (!r) throw new DOMException("Synchronisation annulée", "AbortError");
        if (r !== "accord") continue;   // le dossier choisi vient d'être lu
      }
    }
    await lireSource(s, progres);
  }
}
async function ajouterSource(s: Source, progres: Progres) {
  for (const x of sources) if (await x.isSameEntry(s)) return lireSource(s, progres);
  sources.push(s);
  await kvSet(K_SOURCES, sources);
  await lireSource(s, progres);
}
type Choix = { showDirectoryPicker(o: object): Promise<DirHandle>; showOpenFilePicker(o: object): Promise<Source[]> };
export const ajouterDossier = async (progres: Progres, mode: Mode = "read") => ajouterSource(await (window as unknown as Choix).showDirectoryPicker({ id: "fichestudio-ateliers", mode }), progres);
export async function ajouterFichiers(progres: Progres) {
  const l = await (window as unknown as Choix).showOpenFilePicker({ id: "fichestudio-ateliers", multiple: true, types: [{ description: "Ateliers", accept: { "application/octet-stream": [".af", ".fstudio"] } }] });
  for (const s of l) await ajouterSource(s, progres);
}
/** Navigateurs sans dossier mémorisé (Safari, Firefox) : à refaire à chaque visite, les résumés restent. */
export async function ajouterListe(files: File[], progres: Progres) {
  const l = files.map((f): DocEntry => {
    const parts = (f.webkitRelativePath || f.name).split("/");
    return { name: f.name, path: parts.slice(1, -1).map((p) => `${p}/`).join(""), size: f.size, modified: f.lastModified, get: async () => f };
  });
  const prefixe = `${files[0]?.webkitRelativePath.split("/")[0] || "Fichiers"}/`;
  // plusieurs dossiers peuvent être choisis l'un après l'autre (4EME et 5EME, puis le Bureau)
  const racine = (f: File) => f.webkitRelativePath.split("/")[0], ici = new Set(files.map(racine));
  fichiersChoisis = [...fichiersChoisis.filter((f) => !ici.has(racine(f))), ...files];
  relierAnciens(l, prefixe);
  await lireListe(l.filter(estAtelier), prefixe, false, progres);
}

/** Nom d'un ancien atelier sur la Centrale (extension en minuscules, comme le serveur). */
export const nomPiece = (f: string) => `${nomDocumentCentrale(f.replace(/\.[^.]+$/, ""))}.${f.split(".").pop()!.toLowerCase()}`;
/** Noms des documents et des pièces (« nom.pdf ») déjà sur la Centrale, y compris ceux qui ne sont pas des ateliers. */
export let nomsCentrale = new Set<string>();
let docsCentrale: CentraleDocument[] = [];
export const versionGardee = (a: Atelier) => a.versions.flatMap((v) => (v.centrale && docsCentrale.find((d) => d.avant && `${d.nom}.fstudio` === v.fichier)) || [])[0] ?? null;
/** Documents de l'enseignant rangés sur la Centrale. */
export async function chargerDocumentsCentrale(progres: Progres) {
  if (!centraleApi) return;
  // une Centrale plus ancienne ne connaît ni les résumés ni les pièces : elle répond autre chose, on lit alors les documents
  const [docs, resumes, pieces] = await Promise.all([listerDocuments(), chargerResumes().catch(() => ({}) as Awaited<ReturnType<typeof chargerResumes>>), listerPieces().catch(() => [])]);
  docsCentrale = docs;
  nomsCentrale = new Set([...docs.map((d) => d.nom), ...pieces.map((p) => p.nom)]);
  const idDe = (nom: string) => `Centrale/${nom}.fstudio`, connus = new Set<string>();
  for (const d of docs) {
    const r = resumes[d.nom];
    if (!r || r.lecture !== LECTURE || r.taille !== d.taille || r.maj !== d.maj) continue;
    const resume = r.resume as Resume | null;
    connus.add(d.nom);
    gardes[idDe(d.nom)] = { lecture: LECTURE, modifie: d.maj * 1000, taille: d.taille, chemin: "Centrale/", resume: resume && { ...resume, fichier: `${d.nom}.fstudio` } };
    if (resume && r.mini) minisCentrale.set(`${idDe(d.nom)}:${d.maj * 1000}`, r.mini);
  }
  for (const p of pieces) {
    const r = PREMIERS.find((x) => nomPiece(x.fichier) === p.nom);
    if (r && !fichiersAnciens.has(cleDe(r))) fichiersAnciens.set(cleDe(r), { fichier: p.nom, chemin: "Centrale/", modifie: p.maj * 1000, etapes: 0, resume: r, lire: () => chargerPiece(p.nom), centrale: true });
  }
  await lireListe(docs.map((d) => ({ name: `${d.nom}.fstudio`, path: "", size: d.taille, modified: d.maj * 1000, get: () => chargerDocument(d.nom) })), "Centrale/", true, progres);
  // documents enregistrés un par un : leur carte est gardée pour les autres ordinateurs
  for (const d of docs) {
    if (connus.has(d.nom)) continue;
    const v = versions.get(idDe(d.nom));
    if (!v && gardes[idDe(d.nom)]?.resume !== null) continue;
    progres(`Miniature de ${d.nom}…`);
    await enregistrerResume(d.nom, v ? await carteCentrale(v) : { lecture: LECTURE, resume: null, mini: null }).catch(() => {});
  }
}

/** Miniatures gardées sur ce poste (petites images) : elles restent quand le dossier n'est pas rouvert. Clé de l'atelier → image. */
const K_MINIS = "ateliers.minis";
let minis: Record<string, { id: string; url: string }> = {};
const minisCentrale = new Map<string, string>();   // gardées sur la Centrale avec chaque document
const enTrain = new Map<string, Promise<string | null>>();

/** Réduit une image à la taille d'une carte ; null si elle est toute blanche (fichier enregistré calques masqués). */
async function reduire(src: string): Promise<string | null> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = 186, c = document.createElement("canvas");   // trois fois la largeur affichée, pour les écrans fins
  c.width = w; c.height = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  if (d.every((v) => v > 250)) return null;
  return c.toDataURL("image/jpeg", 0.82);
}
async function reduireBlob(b: Blob): Promise<string | null> {
  const u = URL.createObjectURL(b);
  try { return await reduire(u); } finally { URL.revokeObjectURL(u); }
}
/** Miniature d'un fichier : celle qu'Affinity y a enregistrée, sinon sa première feuille dessinée ici. */
async function dessinerMini(v: Pick<Version, "lire">): Promise<string | null> {
  const f = await v.lire(), t = /\.fstudio$/i.test(f.name) ? null : await afThumbnail(f);
  const url = t && (await reduireBlob(t).catch(() => null));
  if (url) return url;
  return miniatureOuvert(await ouvrirDoc(f));
}
/** Première feuille d'un document déjà lu. */
export async function miniatureOuvert(doc: Doc): Promise<string | null> {
  const feuille = lireAtelier(doc).seances[0]?.feuilles[0];
  return feuille ? reduireBlob(new Blob([pageToSvg(doc, feuille.vue)], { type: "image/svg+xml" })) : null;
}
/** Miniature d'un document de la Centrale qui n'en a pas encore (enregistré depuis la dernière visite de « Mes ateliers »). */
export const miniatureDocument = (nom: string) => dessinerMini({ lire: () => chargerDocument(nom) });
/** Miniature d'un atelier. Fichier pas relié (ou illisible) : celle de la dernière lecture sur ce poste. */
export async function miniatureDe(a: Atelier): Promise<string | null> {
  const v = a.versions[0], connue = minis[a.cle];
  if (!v || /\.(pdf|pptx)$/i.test(v.fichier)) return connue?.url ?? null;
  const id = `${v.chemin}${v.fichier}:${v.modifie}`;
  if (connue?.id === id) return connue.url;
  if (minisCentrale.has(id)) return minisCentrale.get(id)!;
  if (a.ancien && v.centrale) return connue?.url ?? null;   // dessin de dizaines de Mo : pas téléchargé pour une vignette
  // l'écran peut être redessiné pendant la lecture : une seule lecture par fichier
  if (!enTrain.has(id)) enTrain.set(id, dessinerMini(v).catch((e) => { console.warn(v.fichier, e); return null; }).then(async (url) => {
    if (url) { minis[a.cle] = { id, url }; await kvSet(K_MINIS, minis).catch(() => {}); }
    return url;
  }));
  return (await enTrain.get(id)!) ?? connue?.url ?? null;
}

/** Images des dossiers reliés, pour les copier dans les documents envoyés à la Centrale. */
let fichiersChoisis: File[] = [];   // Safari, Firefox : la liste du dossier choisi, le temps de la visite
export async function imagesDesDossiers(): Promise<FichierImage[]> {
  const image = (c: string) => /\.(png|jpe?g|gif|webp|svg|tiff?|psd)$/i.test(c);
  const out = fichiersChoisis.filter((f) => image(f.name)).map((f): FichierImage => ({ nom: f.name, chemin: f.webkitRelativePath || f.name, lire: async () => f }));
  for (const s of sources) {
    if (s.kind !== "directory" || (await s.queryPermission({ mode: "read" }).catch(() => "denied")) !== "granted") continue;
    for (const e of await scanDir(s as DirHandle, `${s.name}/`, 0, [], image)) out.push({ nom: e.name, chemin: e.path + e.name, lire: e.get });
  }
  return out;
}
/** Résumé et miniature envoyés avec le document (`doc` : tout juste lu du fichier Affinity `v`). */
export const carteCentrale = async (v: Version, doc?: Doc) => ({
  lecture: LECTURE, mini: await dessinerMini(v).catch(() => null),
  resume: { ...(doc ? resumerDoc(doc, v.fichier, v.chemin) ?? v.resume : v.resume), ...(doc?.source ? { importe: doc.source.importedAt, source: doc.source.name, lecteur: doc.source.lecteur } : {}) },
});

/** Un document de la Centrale et son fichier Affinity dans les dossiers reliés : même nom, ou `renomme` = même atelier sous un
 *  autre nom, l'ancien fichier n'étant plus là (le document garde son nom, qui repère l'avancement). `autre` : fichier plus récent
 *  du même atelier alors que le premier existe toujours (jamais mis à la place du document). `depuis` : date de la version de la Centrale. */
export interface Paire { doc: CentraleDocument; resume: Resume; titre: string; niveau: string; depuis: number; af: Version | null; renomme: boolean; autre: Version | null }
export function pairesCentrale(): Paire[] {
  const nomDe = (v: Version) => nomDocumentCentrale(v.fichier.replace(/\.[^.]+$/, ""));
  const af = [...versions.values()].filter((v) => !v.centrale && /\.af$/i.test(v.fichier)).sort((a, b) => b.modifie - a.modifie);
  // même titre, ou mêmes séances et mêmes étapes (atelier dont le titre aussi a changé)
  const memeAtelier = (a: Resume, b: Resume) => cleDe(a) === cleDe(b) || (a.niveau === b.niveau && JSON.stringify(a.parties) === JSON.stringify(b.parties));
  return docsCentrale.flatMap((doc): Paire[] => {
    const v = versions.get(`Centrale/${doc.nom}.fstudio`);
    if (!v) return [];
    const depuis = v.resume.importe ?? doc.maj * 1000, relie = af.find((x) => nomDe(x) === doc.nom) ?? af.find((x) => x.fichier === v.resume.source) ?? null;
    const autre = af.find((x) => nomDe(x) !== doc.nom && !docsCentrale.some((d) => d.nom === nomDe(x)) && memeAtelier(x.resume, v.resume)
      && (!relie || (x !== relie && x.modifie > depuis && x.modifie > relie.modifie)) && x.etapes * 2 >= v.etapes) ?? null;
    return [{ doc, resume: v.resume, titre: v.resume.titre, niveau: v.resume.niveau, depuis, af: relie ?? autre, renomme: !relie && !!autre, autre: relie ? autre : null }];
  });
}

/** Le modèle de la charte (« AT_Exemple_… ») n'est pas un atelier de l'année : il décalerait les séquences. */
const estExemple = (fichier: string) => /^AT[-_ ]Exemple/i.test(fichier);
/** Un atelier par titre et niveau : la version la plus récente d'abord, sauf un extrait (moitié moins d'étapes que la plus complète). */
export function listerAteliers(): Atelier[] {
  const parCle = new Map<string, Version[]>();
  for (const v of versions.values()) {
    if (estExemple(v.fichier)) continue;
    const c = cleDe(v.resume);
    parCle.set(c, [...(parCle.get(c) ?? []), v]);
  }
  const out = [...parCle].map(([cle, l]): Atelier => {
    const max = Math.max(...l.map((v) => v.etapes));
    l.sort((a, b) => +(b.etapes * 2 >= max) - +(a.etapes * 2 >= max) || b.modifie - a.modifie);
    return { ...l[0].resume, cle, versions: l };
  });
  // résumés sans fichier accessible : lus à une visite précédente, puis le répertoire de départ
  const sans = [...Object.values(gardes).sort((a, b) => b.modifie - a.modifie).flatMap((g) => (g.resume && !estExemple(g.resume.fichier) ? [g.resume] : [])), ...(base as Resume[])];
  for (const r of sans) { const cle = cleDe(r); if (!out.some((a) => a.cle === cle)) out.push({ ...r, cle, versions: [] }); }
  for (const r of PREMIERS) { const cle = cleDe(r), v = fichiersAnciens.get(cle); out.push({ ...r, cle, versions: v ? [v] : [] }); }
  return out;
}

// ------------------------------------------------------------------ ordre de l'année

const VIDES = new Set(["les", "des", "une", "pour", "avec", "dans", "atelier", "son", "mon", "sur", "aux", "quel", "que"]);
const mots = (s: string) => new Set(sansAccent(s).split(/[^a-z0-9]+/).filter((m) => m.length > 2 && !VIDES.has(m)).map((m) => m.replace(/[sx]$/, "")));
/** Ressemblance de deux titres, de 0 à 1 ; 0 au-dessous de deux mots communs ou des trois quarts du titre le plus court. */
export function ressemblance(a: string, b: string): number {
  const x = mots(a), y = mots(b), n = [...x].filter((m) => y.has(m)).length;
  const s = n / Math.min(x.size, y.size);
  return n >= 2 && s >= 0.75 ? s * 0.9 + 0.1 * (n / Math.max(x.size, y.size)) : 0;
}

export interface Etape { cle: string; sequence: number | null; ligne: CalendrierLigne | null; ateliers: Atelier[]; aConfirmer?: boolean }

/** Ordre du calendrier de la classe : une étape par ligne ; les ateliers qui n'y sont pas sont rendus à part. */
export function selonCalendrier(l: Atelier[], cal: CalendrierLigne[]): { etapes: Etape[]; reste: Atelier[] } {
  const libres = new Set(l);
  const nomDoc = (s: string) => sansAccent(s.replace(/\.(af|fstudio)$/i, "")).replace(/[^a-z0-9]+/g, "");
  const etapes = cal.map((ligne): Etape => {
    let pris = ligne.doc ? [...libres].filter((a) => [a.fichier, ...a.versions.map((v) => v.fichier)].some((f) => nomDoc(f) === nomDoc(ligne.doc))) : [];
    if (!pris.length) for (const t of [ligne.titre, ...ligne.contenus]) {
      const m = [...libres].filter((a) => !pris.includes(a)).map((a) => ({ a, s: ressemblance(a.titre, t) })).sort((u, v) => v.s - u.s)[0];
      if (m?.s) pris = [...pris, m.a];
    }
    pris.forEach((a) => libres.delete(a));
    return { cle: `${ligne.app}|${ligne.atelier}`, sequence: null, ligne, ateliers: pris };
  });
  return { etapes, reste: [...libres] };
}

/** Ordre de l'année, un seul atelier par séquence. Gardé sur ce poste dès qu'une carte est déplacée : `liste` par niveau, `dehors` = à placer. */
interface Annee { liste: Record<string, string[]>; dehors: string[] }
const K_ANNEE = "fichestudio.ateliers.annee";
/** `essai` : nom d'une classe simulée, qui a son propre ordre ; tant qu'il n'a pas été changé, il part de celui de l'enseignant. */
export const cleAnnee = (essai: string) => (essai ? `${K_ANNEE}.${essai}` : K_ANNEE);
function annee(essai = ""): Annee {
  try { return { liste: {}, dehors: [], ...JSON.parse(localStorage.getItem(cleAnnee(essai)) ?? localStorage.getItem(K_ANNEE) ?? "{}") }; } catch { return { liste: {}, dehors: [] }; }
}
/** Recopie un ordre (celui des vraies classes) dans l'essai d'une classe simulée, pour un niveau : ce qui n'y est pas est à placer.
 *  Rend de quoi annuler. */
export function recopierOrdre(essai: string, niveau: string, range: { etapes: Etape[]; reste: Atelier[] }): () => void {
  const k = cleAnnee(essai), avant = localStorage.getItem(k), p = annee(essai);
  const places = range.etapes.flatMap((e) => e.ateliers.map((a) => a.cle)), reste = range.reste.filter((a) => !a.ancien).map((a) => a.cle);
  const vus = new Set([...places, ...reste]);
  p.liste[niveau] = places;
  p.dehors = [...p.dehors.filter((c) => !vus.has(c)), ...reste];
  try { localStorage.setItem(k, JSON.stringify(p)); } catch { /* stockage indisponible */ }
  return () => { if (avant === null) localStorage.removeItem(k); else localStorage.setItem(k, avant); };
}
/** Ordre proposé : numéro écrit sur les feuilles (ou `place` dans `ateliers-base.json`, quand l'enseignant a fixé un autre
 *  rang : 1.5 = juste après la séquence 1), puis, à numéro égal, ordre des lignes de ce fichier. */
const RANG = new Map((base as Resume[]).map((r, i) => [cleDe(r), i]));
const rang = (a: Atelier) => RANG.get(a.cle) ?? 1e6;
const PLACES = new Map((base as (Resume & { place?: number })[]).flatMap((r) => (r.place ? [[cleDe(r), r.place] as const] : [])));
const numero = (a: Atelier) => PLACES.get(a.cle) ?? a.sequence;
const propose = (l: Atelier[]) => l.filter((a) => a.sequence && !a.ancien)
  .sort((a, b) => numero(a)! - numero(b)! || rang(a) - rang(b) || a.titre.localeCompare(b.titre, "fr"));

/** Clés de l'année d'un niveau : la liste gardée, où un nouvel atelier entre à la suite de celui qui le précède dans l'ordre proposé.
 *  Elle peut contenir des ateliers absents de l'écran (dossier pas encore rouvert), pour ne pas perdre leur place. */
function clesAnnee(l: Atelier[], niveau: string, essai: string): string[] {
  const p = annee(essai), cles = [...(p.liste[niveau] ?? [])];
  let avant = -1;
  for (const a of propose(l)) {
    if (p.dehors.includes(a.cle)) continue;
    if (!cles.includes(a.cle)) cles.splice(avant + 1, 0, a.cle);
    avant = cles.indexOf(a.cle);
  }
  return cles;
}

/** Ordre de la vue de l'année : celui de l'enseignant s'il a déjà rangé ce niveau ; sinon le calendrier de la classe, complété par l'ordre proposé. */
export function ordreAnnee(l: Atelier[], cal: CalendrierLigne[], essai = ""): Atelier[] {
  const niveau = l[0]?.niveau ?? "", parCle = new Map(l.map((a) => [a.cle, a]));
  const suite = clesAnnee(l, niveau, essai).flatMap((c) => parCle.get(c) ?? []);
  if (annee(essai).liste[niveau]) return suite;
  // un atelier absent du calendrier reste derrière celui qui le précède dans l'ordre proposé : le premier de l'année passe devant
  const out = selonCalendrier(l, cal).etapes.flatMap((e) => e.ateliers);
  let avant = -1;
  for (const a of suite) { if (!out.includes(a)) out.splice(avant + 1, 0, a); avant = out.indexOf(a); }
  return out;
}

/** Met un atelier à la séquence `seq` (0 = à placer) ; les autres se décalent. `l` : tous les ateliers du niveau.
 *  `affiche` : ordre montré à l'écran, gardé tel quel au premier déplacement (vue de l'année). */
export function placer(a: Atelier, seq: number, l: Atelier[], essai = "", affiche?: Atelier[]) {
  const p = annee(essai), presents = new Set(l.map((x) => x.cle));
  const base = affiche && !p.liste[a.niveau] ? affiche.map((x) => x.cle) : clesAnnee(l, a.niveau, essai);
  const cles = base.filter((c) => c !== a.cle);
  p.dehors = p.dehors.filter((c) => c !== a.cle);
  if (seq) {
    const suivant = cles.filter((c) => presents.has(c))[seq - 1];
    cles.splice(suivant ? cles.indexOf(suivant) : cles.length, 0, a.cle);
  } else p.dehors.push(a.cle);
  p.liste[a.niveau] = cles;
  try { localStorage.setItem(cleAnnee(essai), JSON.stringify(p)); } catch { /* stockage indisponible */ }
}

/** Un atelier par séquence, à la suite. `aConfirmer` : place choisie par FicheStudio parce que des feuilles ont le même numéro. */
export function selonSequences(l: Atelier[], essai = ""): { etapes: Etape[]; reste: Atelier[] } {
  const niveau = l[0]?.niveau ?? "", parCle = new Map(l.map((a) => [a.cle, a]));
  const rangee = clesAnnee(l, niveau, essai).flatMap((c) => parCle.get(c) ?? []), parMain = !!annee(essai).liste[niveau];
  const partagee = (a: Atelier) => l.some((b) => b !== a && !b.ancien && numero(b) === numero(a));
  return {
    etapes: rangee.map((a, i) => ({ cle: `s${i + 1}`, sequence: i + 1, ligne: null, ateliers: [a], aConfirmer: !parMain && partagee(a) })),
    reste: l.filter((a) => !rangee.includes(a)),
  };
}

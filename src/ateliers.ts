// Répertoire des ateliers : retrouve les fichiers d'atelier dans les dossiers de l'enseignant (et sur la Centrale), en garde
// un résumé (niveau, séquence, séances, étapes par support) et les range. Les fichiers ne quittent pas le navigateur.
import { importAffinity } from "./io/afimport";
import { parseNative } from "./io/export";
import { fines, lireAtelier, type Support } from "./etapes";
import { afThumbnail, kvGet, kvSet, scanDir, type DirHandle, type DocEntry } from "./docbrowser";
import { centraleApi, chargerDocument, listerDocuments, type CalendrierLigne } from "./centrale";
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

/** Résumé d'un fichier, ou null s'il ne contient pas de feuille d'atelier (diaporama, évaluation seule, modèle, brouillon). */
async function resumer(f: File, chemin: string): Promise<Resume | null> {
  const doc = /\.fstudio$/i.test(f.name) ? parseNative(await f.text()) : (await importAffinity(await f.arrayBuffer(), f.name, {})).doc;
  const { seances } = lireAtelier(doc);
  const feuilles = seances.flatMap((s) => s.feuilles);
  const eleve = feuilles.filter((x) => x.kind === "fiche" && !x.segpa);
  const nEtapes = fines(eleve.flatMap((x) => x.etapes)).length;
  if (!eleve.length || nEtapes < 3) return null;
  const nom = f.name.replace(/\.[^.]+$/, "");
  const niveau = majorite(eleve.map((x) => x.niveau).filter(Boolean)) ?? nom.match(/(?:^|[^0-9])([3-6])e(?![a-z])/i)?.[1] ?? chemin.match(/([3-6])\s*[eè]me/i)?.[1] ?? "";
  const titre = (eleve.find((x) => x.atelier)?.atelier ?? nom.replace(/^AT[-_ ]/i, "").replace(/[-_]+/g, " ")).replace(/\s*·\s*AT SEQ.*$/i, "").replace(/\s*\([3-6]e\)$/, "").trim();
  const outils = new Set<string>();
  const visite = (l: { outils: string[]; sous: typeof l }[]) => { for (const e of l) { e.outils.forEach((o) => outils.add(o)); visite(e.sous); } };
  visite(eleve.flatMap((x) => x.etapes));
  return {
    titre, niveau, sequence: majorite(eleve.map((x) => x.sequence).filter((x): x is number => x !== null)) ?? null,
    objectif: feuilles.find((x) => x.resume)?.resume ?? "", fichier: f.name,
    seances: Math.max(...feuilles.filter((x) => !x.segpa).map((x) => x.seanceFin ?? 0)),
    parties: seances.map((s) => {
      const n: Compte = {};
      for (const e of fines(s.feuilles.flatMap((x) => x.etapes))) n[e.support] = (n[e.support] ?? 0) + 1;
      return { titre: s.titre, segpa: s.feuilles.some((x) => x.segpa), n };
    }),
    segpa: feuilles.some((x) => x.segpa), evaluation: feuilles.some((x) => x.kind === "eval"), outils: [...outils],
  };
}

// ------------------------------------------------------------------ dossiers

/** Dossiers et fichiers reliés (Chrome, Edge) : relus à chaque visite, tant que l'enseignant en garde l'accès. */
type Source = DirHandle | (FileSystemFileHandle & Pick<DirHandle, "queryPermission" | "requestPermission">);
let sources: Source[] = [];
const K_SOURCES = "ateliers.sources", K_RESUMES = "ateliers.resumes";
/** Augmenté quand la lecture des feuilles change : les résumés gardés sont refaits. */
const LECTURE = 1;
interface Garde { lecture: number; modifie: number; taille: number; chemin: string; resume: Resume | null }
let gardes: Record<string, Garde> = {};
const versions = new Map<string, Version>();

/** Fichiers d'atelier (« AT_… » de la charte, ou document FicheStudio), hors anciennes versions et travaux d'élèves. */
const estAtelier = (e: DocEntry) => (/^AT[-_ ].*\.af$/i.test(e.name) || /\.fstudio$/i.test(e.name))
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

export type Progres = (m: string) => void;
const souffle = () => new Promise((r) => setTimeout(r, 0));   // laisse l'écran se redessiner entre deux fichiers

async function lireListe(l: DocEntry[], prefixe: string, centrale: boolean, progres: Progres) {
  const ids = new Set(l.map((e) => prefixe + e.path + e.name));
  for (const [i, e] of l.entries()) {
    const id = prefixe + e.path + e.name;
    let g: Garde | undefined = gardes[id];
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
  sources = (await kvGet<Source[]>(K_SOURCES)) ?? [];
  let fermees = 0;
  for (const s of sources) {
    const p = await s.queryPermission({ mode: "read" }).catch(() => "denied" as PermissionState);
    if (p === "granted") await lireSource(s, progres).catch(() => { fermees++; }); else fermees++;
  }
  return fermees;
}
export async function rouvrirSources(progres: Progres) {
  for (const s of sources) if ((await s.requestPermission({ mode: "read" }).catch(() => "denied")) === "granted") await lireSource(s, progres);
}
async function ajouterSource(s: Source, progres: Progres) {
  for (const x of sources) if (await x.isSameEntry(s)) return lireSource(s, progres);
  sources.push(s);
  await kvSet(K_SOURCES, sources);
  await lireSource(s, progres);
}
type Choix = { showDirectoryPicker(o: object): Promise<DirHandle>; showOpenFilePicker(o: object): Promise<Source[]> };
export const ajouterDossier = async (progres: Progres) => ajouterSource(await (window as unknown as Choix).showDirectoryPicker({ id: "fichestudio-ateliers", mode: "read" }), progres);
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
  relierAnciens(l, prefixe);
  await lireListe(l.filter(estAtelier), prefixe, false, progres);
}

/** Documents de l'enseignant rangés sur la Centrale. */
export async function chargerDocumentsCentrale(progres: Progres) {
  if (!centraleApi) return;
  const docs = await listerDocuments();
  await lireListe(docs.map((d) => ({ name: `${d.nom}.fstudio`, path: "", size: d.taille, modified: d.maj * 1000, get: () => chargerDocument(d.nom) })), "Centrale/", true, progres);
}

const minis = new Map<string, string>();
/** Miniature enregistrée par Affinity dans le fichier. */
export async function miniatureDe(a: Atelier): Promise<string | null> {
  const v = a.versions.find((x) => /\.af(design)?$/i.test(x.fichier));
  if (!v) return null;
  const id = `${v.chemin}${v.fichier}:${v.modifie}`;
  if (!minis.has(id)) {
    const b = await v.lire().then(afThumbnail).catch(() => null);
    if (!b) return null;
    minis.set(id, URL.createObjectURL(b));
  }
  return minis.get(id)!;
}

/** Un atelier par titre et niveau : la version la plus récente d'abord, sauf un extrait (moitié moins d'étapes que la plus complète). */
export function listerAteliers(): Atelier[] {
  const parCle = new Map<string, Version[]>();
  for (const v of versions.values()) {
    const c = cleDe(v.resume);
    parCle.set(c, [...(parCle.get(c) ?? []), v]);
  }
  const out = [...parCle].map(([cle, l]): Atelier => {
    const max = Math.max(...l.map((v) => v.etapes));
    l.sort((a, b) => +(b.etapes * 2 >= max) - +(a.etapes * 2 >= max) || b.modifie - a.modifie);
    return { ...l[0].resume, cle, versions: l };
  });
  // résumés sans fichier accessible : lus à une visite précédente, puis le répertoire de départ
  const sans = [...Object.values(gardes).sort((a, b) => b.modifie - a.modifie).flatMap((g) => (g.resume ? [g.resume] : [])), ...(base as Resume[])];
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
function annee(): Annee { try { return { liste: {}, dehors: [], ...JSON.parse(localStorage.getItem(K_ANNEE) ?? "{}") }; } catch { return { liste: {}, dehors: [] }; } }
/** Ordre proposé : numéro écrit sur les feuilles, puis, quand plusieurs feuilles ont le même, ordre de `ateliers-base.json`. */
const RANG = new Map((base as Resume[]).map((r, i) => [cleDe(r), i]));
const rang = (a: Atelier) => RANG.get(a.cle) ?? 1e6;
const propose = (l: Atelier[]) => l.filter((a) => a.sequence && !a.ancien)
  .sort((a, b) => a.sequence! - b.sequence! || rang(a) - rang(b) || a.titre.localeCompare(b.titre, "fr"));

/** Clés de l'année d'un niveau : la liste gardée, où un nouvel atelier entre à la suite de celui qui le précède dans l'ordre proposé.
 *  Elle peut contenir des ateliers absents de l'écran (dossier pas encore rouvert), pour ne pas perdre leur place. */
function clesAnnee(l: Atelier[], niveau: string): string[] {
  const p = annee(), cles = [...(p.liste[niveau] ?? [])];
  let avant = -1;
  for (const a of propose(l)) {
    if (p.dehors.includes(a.cle)) continue;
    if (!cles.includes(a.cle)) cles.splice(avant + 1, 0, a.cle);
    avant = cles.indexOf(a.cle);
  }
  return cles;
}

/** Met un atelier à la séquence `seq` (0 = à placer) ; les autres se décalent. `l` : tous les ateliers du niveau. */
export function placer(a: Atelier, seq: number, l: Atelier[]) {
  const p = annee(), presents = new Set(l.map((x) => x.cle));
  const cles = clesAnnee(l, a.niveau).filter((c) => c !== a.cle);
  p.dehors = p.dehors.filter((c) => c !== a.cle);
  if (seq) {
    const suivant = cles.filter((c) => presents.has(c))[seq - 1];
    cles.splice(suivant ? cles.indexOf(suivant) : cles.length, 0, a.cle);
  } else p.dehors.push(a.cle);
  p.liste[a.niveau] = cles;
  try { localStorage.setItem(K_ANNEE, JSON.stringify(p)); } catch { /* stockage indisponible */ }
}

/** Un atelier par séquence, à la suite. `aConfirmer` : place choisie par FicheStudio parce que des feuilles ont le même numéro. */
export function selonSequences(l: Atelier[]): { etapes: Etape[]; reste: Atelier[] } {
  const niveau = l[0]?.niveau ?? "", parCle = new Map(l.map((a) => [a.cle, a]));
  const rangee = clesAnnee(l, niveau).flatMap((c) => parCle.get(c) ?? []), parMain = !!annee().liste[niveau];
  const partagee = (a: Atelier) => l.some((b) => b !== a && !b.ancien && b.sequence === a.sequence);
  return {
    etapes: rangee.map((a, i) => ({ cle: `s${i + 1}`, sequence: i + 1, ligne: null, ateliers: [a], aConfirmer: !parMain && partagee(a) })),
    reste: l.filter((a) => !rangee.includes(a)),
  };
}

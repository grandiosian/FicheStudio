// « Synchroniser », sens de FicheStudio vers le Mac : les numéros des dossiers d'ateliers suivent l'ordre de l'année et chaque
// version de la Centrale y est copiée. Dans un dossier : VO = fichiers Affinity d'origine, V1, V2… = document et PDF de chaque
// synchronisation où il a changé. Rien n'est écrasé ni supprimé ; un dossier qui ne peut pas être renommé en entier garde son nom.
import { documentDe, cleLien, dossiersLies, dossiersRelies, type Atelier, type Etape, type Progres, type Version } from "./ateliers";
import { chargerDocument, nomDocumentCentrale, type CentraleDocument } from "./centrale";
import type { DirHandle } from "./docbrowser";
import { parseNative } from "./io/export";
import { docVersion } from "./model";

type Fichier = FileSystemFileHandle & { move(d: FileSystemDirectoryHandle, nom: string): Promise<void> };
export interface Ordre { niveau: string; etapes: Etape[]; reste: Atelier[] }
/** Ce qui changerait pour un atelier. */
export interface Ligne {
  id: string; titre: string; niveau: string;
  de: string | null; vers: string;      // dossier actuel (null : à créer) et nom voulu
  lie: boolean;                         // numéro gardé : des fichiers Affinity cherchent leurs images par le nom du dossier
  af: { dossier: string; chemin: string; nom: string }[];   // fichiers Affinity à ranger dans VO
  docs: CentraleDocument[]; version: number;                // documents changés, et version qui les recevra
}
export interface Plan { lignes: Ligne[]; aJour: number; niveaux: string[]; ecriture: boolean }
export interface BilanMac { faits: string[]; refus: { titre: string; erreur: string }[]; alertes: string[] }

// ------------------------------------------------------------------ dossiers

const ETAT = "fichestudio.json", EN_COURS = "fichestudio-en-cours.json";
/** Dans chaque dossier d'atelier : ce qui y est déjà copié. `encours` : version commencée, à refaire si l'onglet a été fermé. */
interface Etat { docs: Record<string, { maj: number; taille: number; sha: string; version: number }>; version: number; encours?: number }
interface EnCours { de: string; vers: string }

const meme = (a: string, b: string) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();   // le disque du Mac ignore la casse
const niveauDe = (nom: string) => nom.normalize("NFC").match(/^([3-6])\s*[eè]me/i)?.[1] ?? null;
const IGNORES = /^(\.|OLD|SAUVEGARDES?|ARCHIVES?|node_modules)/i;
async function lister(d: FileSystemDirectoryHandle) { const l: FileSystemHandle[] = []; for await (const h of (d as DirHandle).values()) l.push(h); return l; }   // lu en entier avant tout déplacement
const estDossier = (h: FileSystemHandle): h is DirHandle => h.kind === "directory";
const trouver = (d: FileSystemDirectoryHandle, nom: string) => d.getDirectoryHandle(nom).catch(() => null);

/** Dossiers 4EME, 5EME… : reliés eux-mêmes, ou dans un dossier relié. */
async function dossiersNiveaux(): Promise<Map<string, DirHandle>> {
  const out = new Map<string, DirHandle>();
  const voir = async (d: DirHandle, prof: number) => {
    const n = niveauDe(d.name);
    if (n) { if (!out.has(n)) out.set(n, d); return; }
    if (prof < 3) for (const h of await lister(d)) if (estDossier(h) && !IGNORES.test(h.name)) await voir(h, prof + 1);
  };
  for (const s of dossiersRelies()) if ((await s.queryPermission({ mode: "read" }).catch(() => "denied")) === "granted") await voir(s, 0).catch(() => {});
  return out;
}
async function lireJson<T>(d: FileSystemDirectoryHandle, nom: string): Promise<T | null> {
  try { return JSON.parse(await (await (await d.getFileHandle(nom)).getFile()).text()) as T; } catch { return null; }
}
async function ecrire(d: FileSystemDirectoryHandle, nom: string, contenu: string | Uint8Array) {
  const w = await (await d.getFileHandle(nom, { create: true })).createWritable();   // remplacé d'un coup à la fermeture
  try { await w.write(contenu as FileSystemWriteChunkType); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
}

// ------------------------------------------------------------------ noms

const numeroDe = (n: string) => { const m = n.match(/^(\d+)[-_ ]/); return m ? +m[1] : null; };
/** Nom d'un dossier à créer, d'après le fichier : « AT_MatriceLED_Binaire_4e-02 » → « MatriceLED_Binaire ». */
const nomNeuf = (fichier: string) => fichier.replace(/\.[^.]+$/, "").replace(/^AT[-_ ]+/i, "").replace(/([-_ ]+([3-6]e|\d+))+$/i, "").replace(/[-_. ]+$/, "").slice(0, 60) || "Atelier";

/** Où est un fichier sous son dossier de niveau : dossier de l'atelier, puis sous-dossiers. */
function situer(v: Version, niveau: string): { dossier: string; chemin: string; nom: string } | null {
  const p = v.chemin.split("/").filter(Boolean), i = p.findIndex((x) => niveauDe(x) === niveau);
  return i < 0 || !p[i + 1] || IGNORES.test(p[i + 1]) ? null : { dossier: p[i + 1], chemin: p.slice(i + 2).join("/"), nom: v.fichier };
}

// ------------------------------------------------------------------ comparaison

/** Compare les dossiers du Mac avec l'ordre de l'année et la Centrale. Rien n'est modifié, aucun document n'est téléchargé. */
export async function planifier(ordres: Ordre[], progres: Progres): Promise<Plan> {
  const niveaux = await dossiersNiveaux(), plan: Plan = { lignes: [], aJour: 0, niveaux: [...niveaux.keys()], ecriture: true };
  for (const { niveau, etapes, reste } of ordres) {
    const racine = niveaux.get(niveau);
    if (!racine) continue;
    if ((await racine.queryPermission({ mode: "readwrite" }).catch(() => "denied")) !== "granted") plan.ecriture = false;
    const enCours = await lireJson<EnCours>(racine, EN_COURS);
    const dossiers = new Map(await Promise.all((await lister(racine)).filter(estDossier).filter((h) => !IGNORES.test(h.name)).map(async (h) => {
      const versions = (await lister(h)).flatMap((x) => (x.kind === "directory" && /^V\d+$/.test(x.name) ? [+x.name.slice(1)] : []));
      return [h.name, { etat: await lireJson<Etat>(h, ETAT), max: Math.max(0, ...versions) }] as const;
    })));
    const placees = etapes.filter((e) => e.ateliers.some((a) => !a.ancien));
    const tous = [...placees.flatMap((e, i) => e.ateliers.map((a) => ({ a, n: i + 1 }))), ...reste.map((a) => ({ a, n: 0 }))].filter(({ a }) => !a.ancien).map(({ a, n }) => {
      const docs = a.versions.flatMap((v) => documentDe(v) ?? []);
      const af = a.versions.filter((v) => !v.centrale && /\.af$/i.test(v.fichier)).flatMap((v) => situer(v, niveau) ?? []);
      const connu = [...dossiers].find(([, d]) => d.etat && docs.some((x) => d.etat!.docs[x.nom]))?.[0];
      return { a, n, docs, af, connu, dossier: (connu ?? af[0]?.dossier ?? null) as string | null };
    });
    // Les numéros des dossiers sont ceux de l'enseignant : ils ne changent que si les ateliers de l'ordre de l'année ne s'y suivent pas,
    // et ces ateliers échangent alors leurs numéros entre eux. Le reste du nom ne change jamais ; plusieurs ateliers peuvent partager un dossier.
    const ranges = [...new Set(tous.flatMap((t) => (t.n && t.dossier && numeroDe(t.dossier) !== null ? [t.dossier] : [])))];
    const echanger = (l: string[]) => {
      const numeros = l.map((d) => d.match(/^\d+/)![0]).sort((a, b) => +a - +b);
      const m = new Map(l.map((d, k) => [d, +numeros[k] === numeroDe(d) ? d : d.replace(/^\d+/, numeros[k])] as const));
      for (const [d, v] of m) if (d !== v && [...dossiers.keys()].some((x) => meme(x, v))) m.set(d, d);   // nom déjà pris
      return m;
    };
    let noms = echanger(ranges);
    const changes = [...noms].flatMap(([d, v]) => (d === v ? [] : [d])), lies = changes.length ? await dossiersLies(progres) : new Set<string>();
    const estLie = (d: string) => lies.has(cleLien(racine.name, d));
    if (changes.some(estLie)) noms = echanger(ranges.filter((d) => !estLie(d)));
    let suivant = Math.max(0, ...[...dossiers.keys()].map((d) => numeroDe(d) ?? 0));
    for (const t of tous) {
      if (!t.docs.length && !t.dossier && !t.af.length) continue;
      let de = t.dossier, vers: string;
      if (enCours && de && (meme(de, enCours.de) || meme(de, enCours.vers))) ({ de, vers } = enCours);   // onglet fermé pendant ce renommage : à finir d'abord
      else vers = de ? noms.get(de) ?? de : `${String(++suivant).padStart(2, "0")}-AT-${nomNeuf(t.af[0]?.nom ?? `${t.docs[0]?.nom ?? t.a.titre}.fstudio`)}`;
      const d = de ? dossiers.get(de) : undefined, etat = d?.etat;
      const docs = t.docs.filter((x) => { const e = etat?.docs[x.nom]; return !e || e.maj !== x.maj || e.taille !== x.taille; });
      const l: Ligne = { id: t.docs[0]?.nom ?? nomDocumentCentrale(t.a.versions[0].fichier.replace(/\.[^.]+$/, "")), titre: t.a.titre, niveau, de, vers, lie: !!de && de === vers && changes.includes(de) && estLie(de),
        af: t.af.filter((x) => !/^VO(\/|$)/.test(x.chemin)), docs, version: etat?.encours ?? (d?.max ?? 0) + 1 };
      if (de === vers && !l.af.length && !docs.length) plan.aJour++; else plan.lignes.push(l);
    }
  }
  return plan;
}

// ------------------------------------------------------------------ renommage

/** Ni renommé ni remis en place : le repère reste, la prochaine synchronisation finit le travail. */
class Inacheve extends Error {}
/** Aucun fichier, même dans ses sous-dossiers (reste d'un essai remis en place). */
const vide = async (d: FileSystemDirectoryHandle): Promise<boolean> => { for (const h of await lister(d)) if (!estDossier(h) || !(await vide(h))) return false; return true; };
const RISQUE = /\.(py|sh|jar|pkg|command|exe|scpt|pl|rb|app|dmg|js|html?|zip)$/i;   // vérifiés un par un par Chrome, qui peut refuser
/** Chrome ne sait pas renommer un dossier : ses fichiers sont déplacés un à un (sans copie, leur date reste). Il ne montre ni les
 *  verrous d'Affinity (« …~lock~ ») ni les liens : s'il en reste, l'ancien dossier ne se vide pas, et tout est remis en place. */
async function renommer(racine: DirHandle, de: string, vers: string, reprise: boolean) {
  const source = await racine.getDirectoryHandle(de);
  const dejaLa = reprise ? null : await trouver(racine, vers);
  if (dejaLa && !(await vide(dejaLa))) throw new Error(`un dossier « ${vers} » existe déjà`);
  interface Dossier { chemin: string; parent: FileSystemDirectoryHandle; s: FileSystemDirectoryHandle; nom: string }
  const dossiers: Dossier[] = [], fichiers: { h: Fichier; i: number }[] = [];
  const voir = async (s: FileSystemDirectoryHandle, parent: FileSystemDirectoryHandle, nom: string, chemin: string) => {
    const i = dossiers.push({ chemin, parent, s, nom }) - 1;
    for (const h of await lister(s)) {
      if (h.name === "pyvenv.cfg") throw new Error(`« ${chemin || de} » est un environnement Python, que le navigateur ne peut pas déplacer`);
      if (estDossier(h)) await voir(h, s, h.name, `${chemin}${h.name}/`); else fichiers.push({ h: h as Fichier, i });
    }
  };
  await voir(source, racine, de, "");
  const cibles: FileSystemDirectoryHandle[] = [], faits: typeof fichiers = [];
  let enlevesDepuis = dossiers.length;   // dossiers de ce rang et au-delà : déjà retirés
  const ouvrirCible = async (chemin: string) => { let d: FileSystemDirectoryHandle = await racine.getDirectoryHandle(vers, { create: true }); for (const x of chemin.split("/").filter(Boolean)) d = await d.getDirectoryHandle(x, { create: true }); return d; };
  const bouger = async (f: (typeof fichiers)[number]) => {
    const m = f.h.move(cibles[f.i], f.h.name);
    let tard = false, minuteur = 0;
    const delai = new Promise<never>((_, non) => { minuteur = window.setTimeout(() => { tard = true; non(new Error(`« ${f.h.name} » : le navigateur ne répond pas`)); }, 20000); });
    void m.then(() => { if (tard) void f.h.move(dossiers[f.i].s, f.h.name).catch(() => {}); }, () => {});
    try { await Promise.race([m, delai]); faits.push(f); } catch (e) { throw tard ? e : new Error(`« ${dossiers[f.i].chemin}${f.h.name} » refusé par le navigateur`); } finally { clearTimeout(minuteur); }
  };
  try {
    for (const d of dossiers) cibles.push(await ouvrirCible(d.chemin));
    for (const f of fichiers.filter((x) => RISQUE.test(x.h.name))) await bouger(f);
    const file = fichiers.filter((x) => !RISQUE.test(x.h.name));
    const r = await Promise.allSettled(Array.from({ length: 12 }, async () => { for (let f = file.pop(); f; f = file.pop()) await bouger(f); }));
    const rate = r.find((x) => x.status === "rejected");
    if (rate) throw (rate as PromiseRejectedResult).reason;
    for (let i = dossiers.length - 1; i >= 0; i--) {   // les sous-dossiers viennent après leur parent
      const d = dossiers[i];
      try { await d.parent.removeEntry(d.nom); } catch {
        await d.s.removeEntry(".DS_Store").catch(() => {});   // recréé par le Finder entre-temps
        await d.parent.removeEntry(d.nom).catch(() => { throw new Error(`un fichier est ouvert dans Affinity, ou « ${d.chemin || de} » contient des fichiers que le navigateur ne voit pas. Fermez Affinity, puis recommencez`); });
      }
      enlevesDepuis = i;
    }
  } catch (e) {
    try { await remettre(); } catch { throw new Inacheve(`${(e as Error).message}. Une partie des fichiers est dans « ${vers} » : rien n'est perdu, synchronisez de nouveau pour finir`); }
    throw e;
  }
  async function remettre() {
    for (let i = enlevesDepuis; i < dossiers.length; i++) {
      const d = dossiers[i], p = i ? dossiers.find((x) => x.chemin === d.chemin.slice(0, -d.nom.length - 1))!.s : racine;
      d.s = await p.getDirectoryHandle(d.nom, { create: true });
    }
    for (const f of faits) await f.h.move(dossiers[f.i].s, f.h.name);
    for (let i = dossiers.length - 1; i >= 0; i--) {
      const ch = dossiers[i].chemin.split("/").filter(Boolean);
      await (ch.length ? ouvrirCible(ch.slice(0, -1).join("/")) : Promise.resolve(racine)).then((p) => p.removeEntry(ch[ch.length - 1] ?? vers)).catch(() => {});
    }
  }
}

// ------------------------------------------------------------------ application

const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Applique les lignes retenues. Un échec ne concerne que son atelier. */
export async function appliquerMac(lignes: Ligne[], progres: Progres): Promise<BilanMac> {
  const bilan: BilanMac = { faits: [], refus: [], alertes: [] }, niveaux = await dossiersNiveaux();
  const pdf = await import("./io/pdfexport"), noms = new Map<string, string>(), refuses = new Set<string>();   // noms : ancien dossier → nouveau
  const cle = (l: Pick<Ligne, "niveau">, d: string) => `${l.niveau}/${d}`;
  const rester = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener("beforeunload", rester);
  try {
    for (const l of lignes) {
      if (!l.de || l.de === l.vers || noms.has(cle(l, l.de)) || refuses.has(cle(l, l.de))) continue;   // dossier partagé : une seule fois
      const racine = niveaux.get(l.niveau)!;
      progres(`Dossier ${l.vers}…`);
      try {
        const repris = await lireJson<EnCours>(racine, EN_COURS);
        await ecrire(racine, EN_COURS, JSON.stringify({ de: l.de, vers: l.vers }));
        let fini = true;
        try { await renommer(racine, l.de, l.vers, repris?.de === l.de && repris.vers === l.vers); }
        catch (e) { fini = !(e instanceof Inacheve); throw e; } finally { if (fini) await racine.removeEntry(EN_COURS).catch(() => {}); }
        noms.set(cle(l, l.de), l.vers);
      } catch (e) {
        refuses.add(cle(l, l.de));
        bilan.refus.push({ titre: `${l.titre} (${l.niveau}e), dossier non renommé`, erreur: (e as Error).message });
      }
    }
    for (const [i, l] of lignes.entries()) {
      const racine = niveaux.get(l.niveau)!, titre = `${l.titre} (${l.niveau}e)`;
      progres(`Copie sur le Mac ${i + 1} / ${lignes.length} : ${l.titre}`);
      try {
        let fait = noms.has(cle(l, l.de ?? "")) || l.docs.length > 0;
        const dossier = await racine.getDirectoryHandle(l.de && refuses.has(cle(l, l.de)) ? l.de : l.vers, { create: true });
        for (const f of l.af) {
          if (refuses.has(cle(l, f.dossier))) continue;   // sans doute ouvert dans Affinity
          let d: FileSystemDirectoryHandle = await racine.getDirectoryHandle(noms.get(cle(l, f.dossier)) ?? f.dossier);
          const parents: [FileSystemDirectoryHandle, string][] = [];
          for (const x of f.chemin.split("/").filter(Boolean)) { parents.push([d, x]); d = await d.getDirectoryHandle(x); }
          const vo = await dossier.getDirectoryHandle("VO", { create: true });
          if (await vo.getFileHandle(f.nom).catch(() => null)) { bilan.alertes.push(`${titre} : VO contient déjà ${f.nom}, l'autre est resté à sa place`); continue; }
          await ((await d.getFileHandle(f.nom)) as Fichier).move(vo, f.nom);
          fait = true;
          for (const [p, x] of parents.reverse()) await p.removeEntry(x).catch(() => {});   // « AI » resté vide ; un dossier non vide n'est pas retiré
        }
        if (l.docs.length) await copierVersion(dossier, l, pdf, bilan, titre);
        if (fait) bilan.faits.push(titre);
      } catch (e) { bilan.refus.push({ titre, erreur: (e as Error).message }); }
    }
  } finally { window.removeEventListener("beforeunload", rester); }
  return bilan;
}

async function copierVersion(dossier: FileSystemDirectoryHandle, l: Ligne, pdf: typeof import("./io/pdfexport"), bilan: BilanMac, titre: string) {
  const etat: Etat = (await lireJson<Etat>(dossier, ETAT)) ?? { docs: {}, version: 0 };
  let v: FileSystemDirectoryHandle | null = null;
  for (const d of l.docs) {
    const texte = await (await chargerDocument(d.nom)).text(), empreinte = await sha(texte), avant = etat.docs[d.nom];
    if (avant?.sha !== empreinte) {   // enregistré de nouveau sans changement : pas de nouvelle version
      if (!v) {
        etat.encours = l.version;
        await ecrire(dossier, ETAT, JSON.stringify(etat, null, 1));
        v = await dossier.getDirectoryHandle(`V${l.version}`, { create: true });
      }
      await ecrire(v, `${d.nom}.fstudio`, texte);
      const doc = parseNative(texte), alertes = new Set<string>();
      for (const [version, nom] of [["eleve", "élève"], ["corrige", "corrigé"]] as const) {
        const r = await pdf.pdfDuDocument(docVersion(doc, version));
        await ecrire(v, `${d.nom} - ${nom}.pdf`, r.pdf);
        r.alertes.forEach((a) => alertes.add(a));
      }
      // « image inaccessible : x » revient pour chaque image : une seule ligne par atelier
      const images = [...alertes].filter((a) => a.startsWith("image inaccessible")).length, autres = [...alertes].filter((a) => !a.startsWith("image inaccessible"));
      if (alertes.size) bilan.alertes.push(`PDF de ${titre} : ${[images ? `${images} image${images > 1 ? "s" : ""} absente${images > 1 ? "s" : ""} du document` : "", ...autres].filter(Boolean).join(" ; ")}`);
    }
    etat.docs[d.nom] = { maj: d.maj, taille: d.taille, sha: empreinte, version: avant?.sha === empreinte ? avant.version : l.version };
  }
  if (v) etat.version = l.version;
  delete etat.encours;
  await ecrire(dossier, ETAT, JSON.stringify(etat, null, 1));
}

// Exercices sur ordinateur d'une feuille : quel exercice de NetSim, TechnoStudio ou Établi 3D ouvrir à côté de la fiche.
// Lu sur la feuille (« NetSim, « Brancher la salle » », « NetSim · e4-14 et e4-15 »), sinon d'après l'atelier TechnoStudio
// relié, sinon choisi par l'enseignant et gardé dans `doc.atelier.exercices`.
import { store } from "./store";
import { walk, type Doc, type ExerciceOrdi } from "./model";
import { feuillesDe, type Etape, type Feuille } from "./etapes";
import { codeFeuille } from "./numerique";
import { apiPublique, centraleApi, chargerAteliers, nomDocumentCentrale } from "./centrale";

export interface AtelierAppli { app: string; nom_app: string; id: string; titre: string; niveau: string; adresse: string; activites: { id: string; titre: string }[] }

// ------------------------------------------------------------------ catalogue de la Centrale

let catalogue: AtelierAppli[] = [], lecture: Promise<void> | null = null;
/** Ateliers des applications dont la fiche papier est un document de la Centrale : document → « app|atelier ». */
let relies = new Map<string, string[]>();
export const catalogueExos = () => catalogue;
/** Lit le catalogue une fois ; l'évènement « exos » dit qu'il est arrivé. Un échec sera retenté à la demande suivante. */
export function chargerExos(): Promise<void> {
  return (lecture ??= (async () => {
    const r = await fetch(apiPublique("catalogue.php"), { credentials: "omit" }).catch(() => null);
    const d = await r?.json().catch(() => null) as { ateliers?: AtelierAppli[] } | null;
    if (!r?.ok || !d?.ateliers) throw new Error("La liste des exercices n'a pas pu être lue sur la Centrale");
    // une adresse qui ne serait pas une page web (« javascript: ») n'entre jamais dans le panneau
    catalogue = d.ateliers.filter((a) => /^https?:\/\//.test(a.adresse));
    document.dispatchEvent(new CustomEvent("exos"));
    if (!centraleApi) return;
    const l = await chargerAteliers().catch(() => null);
    const m = new Map<string, Set<string>>();
    for (const a of Object.values(l?.ateliers ?? {}).flat()) if (a.fichier && a.cle) m.set(a.fichier, (m.get(a.fichier) ?? new Set()).add(a.cle));
    relies = new Map([...m].map(([k, v]) => [k, [...v]]));
    if (relies.size) document.dispatchEvent(new CustomEvent("exos"));
  })().catch((e) => { lecture = null; throw e; }));
}

// ------------------------------------------------------------------ feuilles du document, gardées tant qu'il ne change pas

let lues = new WeakMap<Doc, Feuille[]>();
store.on((why) => { if (why !== "selection" && why !== "live" && why !== "page") lues = new WeakMap(); });
export const feuilles = (doc: Doc) => { if (!lues.has(doc)) lues.set(doc, feuillesDe(doc)); return lues.get(doc)!; };
/** Fiche montrée par une page ; fichier Affinity (une page, une fiche par calque) : celle du calque affiché. */
export function feuilleDePage(i: number): Feuille | null {
  const doc = store.doc, l = feuilles(doc).filter((f) => f.page === i);
  if (l.length < 2) return l[0] ?? null;
  const visibles = new Set(doc.pages[i].layers.filter((c) => c.visible).map((c) => c.id));
  return l.find((f) => f.id === store.activeLayer && visibles.has(f.id)) ?? l.find((f) => visibles.has(f.id)) ?? l[0];
}

// ------------------------------------------------------------------ exercices cités

const simple = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, " ").trim();
const textes = new WeakMap<Feuille, string[]>();
export const texteFeuille = (f: Feuille): string[] => {
  const deja = textes.get(f);
  if (deja) return deja;
  const out: string[] = [];
  textes.set(f, out);
  walk(f.vue.layers, (n) => { if (n.type === "text") for (const p of n.paragraphs) out.push(p.runs.map((r) => r.text).join("")); });
  return out;
};
export const NOMS: Record<string, string> = { netsim: "NetSim", technostudio: "TechnoStudio", etabli3d: "Établi 3D" };
const citees = (t: string) => [/\bnetsim\b/i.test(t) && "netsim", /\btechnostudio\b/i.test(t) && "technostudio", /(?:^|[^\p{L}])[ée]tabli\s*3d\b/iu.test(t) && "etabli3d"].filter(Boolean) as string[];
export const appsCitees = (f: Feuille) => citees(texteFeuille(f).join("\n"));

const exo = (a: AtelierAppli, act?: { id: string; titre: string }): ExerciceOrdi =>
  ({ app: a.app, atelier: a.id, activite: act && act.id !== a.id ? act.id : "", titre: act && a.activites.length > 1 ? act.titre : a.titre });
const cle = (e: ExerciceOrdi) => `${e.app}|${e.activite || e.atelier}`;
export const memeExo = (a: ExerciceOrdi | null, b: ExerciceOrdi | null) => !!a && !!b && cle(a) === cle(b);
const sansDoublon = (l: ExerciceOrdi[]) => l.filter((e, i) => l.findIndex((x) => memeExo(x, e)) === i);

/** Exercices nommés dans un texte ; `apps` : applications citées sur la feuille, préférées quand deux exercices ont le même titre. */
function cites(t: string, apps: string[]): ExerciceOrdi[] {
  const out: { i: number; e: ExerciceOrdi }[] = [];
  // code NetSim : « e4-14 » ; le « e » peut manquer juste après « NetSim · »
  for (const m of t.matchAll(/(?<![\p{L}\d-])(NetSim\s*·\s*)?(e?)(\d)-(\d{1,2}[ab]?)(?![\d\p{L}])/giu)) {
    const a = (m[1] || m[2]) && catalogue.find((x) => x.app === "netsim" && x.id === `e${m[3]}-${m[4].toLowerCase()}`);
    if (a) out.push({ i: m.index, e: exo(a) });
  }
  for (const m of t.matchAll(/«\s*([^«»]{3,80}?)\s*»|“\s*([^“”]{3,80}?)\s*”/gu)) {
    const q = simple(m[1] ?? m[2]), trouves: ExerciceOrdi[] = [];
    if (!q) continue;
    for (const a of catalogue) {
      if (simple(a.titre) === q) trouves.push(exo(a));
      else if (a.activites.length > 1) for (const x of a.activites) if (simple(x.titre.replace(/^\S+ · /, "")) === q) trouves.push(exo(a, x));
    }
    // un mot entre guillemets peut être un titre par hasard : il faut que l'application soit citée sur la feuille
    const e = trouves.filter((x) => apps.includes(x.app)).sort((x, y) => +!!x.activite - +!!y.activite)[0];
    if (e) out.push({ i: m.index, e });
  }
  return out.sort((a, b) => a.i - b.i).map((x) => x.e);
}

/** Feuille de même numéro dans l'atelier TechnoStudio (P03 → « radar/P3 », SEGPA_P01 → « radar/S-P1 »). */
function feuilleTechno(id: string, f: Feuille): ExerciceOrdi[] {
  const code = codeFeuille(f), a = catalogue.find((x) => x.app === "technostudio" && x.id === id);
  const act = code && a?.activites.find((x) => x.id === `${id}/${code.replace("·", "-")}`);
  return a && act ? [exo(a, act)] : [];
}

/** Exercices de la feuille, du plus sûr au moins sûr : choisis à la main, nommés sur la feuille, atelier relié. */
export function exosDe(f: Feuille | null): ExerciceOrdi[] {
  if (!f) return [];
  const doc = store.doc, lignes = texteFeuille(f), apps = appsCitees(f);
  const l = [...(doc.atelier?.exercices?.[f.nom] ?? []), ...lignes.flatMap((t) => cites(t, apps))];
  const techno = new Set<string>(), autres: ExerciceOrdi[] = [];
  if (doc.atelier?.numerique) techno.add(doc.atelier.numerique.id);
  for (const c of relies.get(nomDocumentCentrale(doc.name)) ?? []) {
    const [app, id] = c.split("|");
    const a = catalogue.find((x) => x.app === app && x.id === id);
    if (app === "technostudio") techno.add(id);
    else if (a && apps.includes(app) && !l.some((e) => e.app === app)) autres.push(exo(a));
  }
  return sansDoublon([...l, ...[...techno].flatMap((id) => feuilleTechno(id, f)), ...autres]);
}
/** Exercice d'une étape : celui qu'elle nomme, sinon, pour une étape sur PC, le premier de la feuille. */
export function exoEtape(e: Etape, f: Feuille, deFeuille: ExerciceOrdi[]): ExerciceOrdi | null {
  return cites(`${e.titre}\n${e.etiquette}`, appsCitees(f))[0] ?? (e.support === "ordi" || e.support === "deux" ? deFeuille[0] ?? null : null);
}
/** Exercice d'un atelier du catalogue (« netsim|e5-1 »). */
export function exoDeCle(c: string): ExerciceOrdi | null {
  const a = catalogue.find((x) => `${x.app}|${x.id}` === c);
  return a ? exo(a) : null;
}
export const estChoisi = (f: Feuille, e: ExerciceOrdi) => !!store.doc.atelier?.exercices?.[f.nom]?.some((x) => memeExo(x, e));
/** Garde l'exercice avec la feuille dans le document, ou l'en retire. */
export function choisirPour(f: Feuille, e: ExerciceOrdi, garder: boolean) {
  store.commit(() => {
    const at = (store.doc.atelier ??= {}), tous = (at.exercices ??= {});
    const l = (tous[f.nom] ?? []).filter((x) => !memeExo(x, e));
    if (garder) l.push(e);
    if (l.length) tous[f.nom] = l; else delete tous[f.nom];
    if (!Object.keys(tous).length) delete at.exercices;
  });
}

// ------------------------------------------------------------------ adresse

/** Adresse de l'exercice. Par la Centrale : avec un élève de test (jamais le travail d'un vrai élève) et l'interrupteur
 *  Élève | Enseignant ; ailleurs, ou avec une Centrale plus ancienne : en visiteur. */
export async function adresseExo(e: ExerciceOrdi): Promise<string> {
  if (centraleApi) {
    const r = await fetch(`${centraleApi}?exercice`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ app: e.app, atelier: e.atelier, activite: e.activite }) }).catch(() => null);
    if (!r) throw new Error("Centrale injoignable");
    if (r.status === 401) throw new Error("Session enseignant expirée : reconnectez-vous à la Centrale, puis rechargez l'exercice");
    const d = await r.json().catch(() => null) as { adresse?: string } | null;
    if (r.ok && d?.adresse) return d.adresse;
  }
  const a = catalogue.find((x) => x.app === e.app && x.id === e.atelier);
  if (!a) throw new Error("Cet exercice n'est plus au catalogue de la Centrale");
  return e.activite ? `${a.adresse.replace(/[?#].*$/, "")}#activite=${encodeURIComponent(e.activite)}` : a.adresse;
}

// ------------------------------------------------------------------ élève de test

export interface EleveEssai { id: number; classe: string; nom: string }
/** Élèves de test de la Centrale et celui retenu ; liste vide hors Centrale, ou avec une Centrale plus ancienne. */
export async function lireEleves(): Promise<{ eleves: EleveEssai[]; choisi: number }> {
  const r = centraleApi ? await fetch(`${centraleApi}?eleve_essai`, { cache: "no-store", credentials: "same-origin" }).catch(() => null) : null;
  const d = r?.ok ? await r.json().catch(() => null) as { eleves?: EleveEssai[]; choisi?: number } | null : null;
  return { eleves: d?.eleves ?? [], choisi: d?.choisi ?? 0 };
}
/** Retient l'élève sur la Centrale : les exercices suivants s'ouvrent avec lui, sur tous les ordinateurs. */
export async function choisirEleve(eleve: number): Promise<void> {
  const r = await fetch(`${centraleApi}?eleve_essai`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eleve }) }).catch(() => null);
  if (!r) throw new Error("Centrale injoignable");
  if (r.status === 401) throw new Error("Session enseignant expirée : reconnectez-vous à la Centrale, puis choisissez de nouveau l'élève");
  if (!r.ok) throw new Error((await r.json().catch(() => null) as { erreur?: string } | null)?.erreur ?? "L'élève n'a pas pu être changé");
}

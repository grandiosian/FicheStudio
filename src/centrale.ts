// FicheStudio ouvert depuis la Centrale (…/admin/appli.php/fichestudio/, réservé à l'enseignant connecté) :
// les classes et l'avancement de la correction viennent de la Centrale et y sont enregistrés, pour les retrouver
// sur n'importe quel ordinateur. Ouvert ailleurs (GitHub Pages, local), rien ne change : stockage du navigateur.

export interface CentraleClasse {
  id: string; nom: string; court: string; niveau: string; etablissement: string; simule: boolean;
  groupes: { id: string; nom: string }[];
}
/** Cours en cours (ou terminé depuis moins de 10 min), sinon le prochain du jour. */
export interface CentraleCours { cible: string; libelle: string; intitule: string; debut: string; fin: string; maintenant: boolean }
export interface CentraleDonnees { classes: CentraleClasse[]; cours: CentraleCours | null; avancement: Record<string, Record<string, unknown>>;
  simulation?: boolean }   // accueil de la Centrale sur « Simulées »

const m = location.pathname.match(/^(.*)\/admin\/appli\.php\//);
/** Adresse de l'API, ou null quand FicheStudio n'est pas servi par une Centrale. */
export const centraleApi: string | null = m ? `${m[1]}/api/fichestudio.php` : null;
/** API publique de la Centrale (lecture seule, sans connexion) : celle qui sert FicheStudio, sinon celle du collège. */
export const apiPublique = (nom: string) => (centraleApi ? centraleApi.replace(/fichestudio\.php$/, nom) : `https://technoversailles.alwaysdata.net/api/${nom}`);
/** Espace enseignant de la Centrale (retour à la feuille d'appel), ou null hors Centrale. */
export const centraleAdmin: string | null = m ? `${m[1]}/admin/` : null;

/** Accueil de la Centrale qui a ouvert FicheStudio dans un cadre (Correction) : « Feuille d'appel » le lui rend sans
 *  recharger de page. null hors de ce cadre (FicheStudio ouvert seul, ou Centrale plus ancienne). */
export function accueilCentrale(): { retour(adresse: string): void } | null {
  if (!centraleApi || window.parent === window) return null;
  try { return (window.parent as unknown as { centraleFicheStudio?: { retour(adresse: string): void } }).centraleFicheStudio ?? null; }
  catch { return null; }
}

export async function chargerCentrale(): Promise<CentraleDonnees> {
  const r = await fetch(centraleApi!, { cache: "no-store", credentials: "same-origin" });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.erreur ?? `Centrale injoignable (${r.status})`);
  return d as CentraleDonnees;
}

/** Calendrier des ateliers d'une classe (page Calendrier de la Centrale), dans l'ordre où elle les fait. */
export interface CalendrierLigne {
  app: string; atelier: string; titre: string; seances: number;
  ouvre_le: string; jusqu_au: string;   // AAAA-MM-JJ, vide sans date
  doc: string;                          // version papier choisie dans la Centrale
  contenus: string[];                   // parcours : titres des ateliers de ses étapes
}
/** Par classe (« c5 »). Une Centrale plus ancienne ne connaît pas la demande : aucun calendrier. */
export async function chargerCalendriers(): Promise<Record<string, CalendrierLigne[]>> {
  const r = await fetch(`${centraleApi}?calendriers`, { cache: "no-store", credentials: "same-origin" });
  return (await lireJson(r)).calendriers ?? {};
}
/** Jours de cours de chaque classe sur l'année et vacances (`fin` : jour de reprise). null : Centrale plus ancienne. */
export interface AnneeCentrale { aujourdhui: string; fin: string; seances: Record<string, string[]>; vacances: Record<string, { libelle: string; debut: string; fin: string }[]> }
export async function chargerAnnee(): Promise<AnneeCentrale | null> {
  const r = await fetch(`${centraleApi}?annee`, { cache: "no-store", credentials: "same-origin" });
  const d = await lireJson(r);
  return d.seances && d.aujourdhui ? { ...d, vacances: d.vacances ?? {} } : null;
}

// --- Envoi regroupé : une seule requête par (classe, document) toutes les 1,5 s au plus, nouvel essai si échec ---
// Tant que la Centrale n'a pas confirmé, l'avancement est AUSSI gardé dans ce navigateur (localStorage) : un onglet
// fermé, une session expirée ou une coupure réseau ne perdent plus les repères de fin de cours ; ils repartent à la
// prochaine ouverture de FicheStudio sur ce poste. (Le 9/12/2026, la session avait expiré à 8 h 32 : tout ce qui a
// suivi était refusé, gardé seulement en mémoire, et perdu à la fermeture de l'onglet.)
export type EtatEnvoi = "ok" | "attente" | "erreur" | "session";
interface Envoi { cible: string; doc: string; avancement: unknown; t: number }
const K_ATTENTE = "fichestudio.centrale.enAttente";
const enAttente = new Map<string, Envoi>();
let minuteur: number | undefined;
let etat: EtatEnvoi = "ok";
let surEtat: (e: EtatEnvoi) => void = () => {};
export const etatEnvoi = () => etat;
export function suivreEnvoi(f: (e: EtatEnvoi) => void) { surEtat = f; }
const changer = (e: EtatEnvoi) => { if (e !== etat) { etat = e; surEtat(e); alerte(); } };

function garder() {
  try {
    if (enAttente.size) localStorage.setItem(K_ATTENTE, JSON.stringify([...enAttente.values()]));
    else localStorage.removeItem(K_ATTENTE);
  } catch { /* stockage indisponible : il reste la mémoire */ }
}
if (centraleApi) {
  try {
    for (const e of JSON.parse(localStorage.getItem(K_ATTENTE) ?? "[]") as Envoi[]) {
      if (e && typeof e.cible === "string" && typeof e.doc === "string") enAttente.set(`${e.cible}\n${e.doc}`, { ...e, t: e.t || Date.now() });
    }
  } catch { /* illisible : ignoré */ }
}

/** Avancement chargé depuis la Centrale + ce qui attend encore d'y être envoyé depuis ce poste (plus récent), puis
 *  nouvel essai d'envoi. À appeler sur les données de chargerCentrale(). */
export function avecEnAttente(avancement: Record<string, Record<string, unknown>>) {
  for (const e of enAttente.values()) {
    const c = (avancement[e.cible] ??= {});
    if (e.avancement == null) delete c[e.doc]; else c[e.doc] = JSON.parse(JSON.stringify(e.avancement));
  }
  if (enAttente.size) { changer("attente"); clearTimeout(minuteur); minuteur = window.setTimeout(vider, 500); }
  return avancement;
}

export function envoyerAvancement(cible: string, doc: string, avancement: unknown) {
  // copie : l'objet continue d'évoluer pendant la présentation
  enAttente.set(`${cible}\n${doc}`, { cible, doc, avancement: avancement == null ? null : JSON.parse(JSON.stringify(avancement)), t: Date.now() });
  garder();
  changer(etat === "erreur" || etat === "session" ? etat : "attente");
  clearTimeout(minuteur);
  minuteur = window.setTimeout(vider, 1500);
}

let enCours = false;
async function vider(keepalive = false) {
  clearTimeout(minuteur);
  if (enCours && !keepalive) return;
  enCours = true;
  try {
    for (const [k, corps] of [...enAttente]) {
      let r: Response;
      try {
        r = await fetch(centraleApi!, {
          method: "POST", credentials: "same-origin", keepalive,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cible: corps.cible, doc: corps.doc, avancement: corps.avancement, age: Date.now() - corps.t }),
        });
      } catch {
        changer("erreur");
        minuteur = window.setTimeout(vider, 10000);
        return;
      }
      if (r.status === 401) {   // session enseignant expirée : rien ne passera avant une nouvelle connexion
        changer("session");
        minuteur = window.setTimeout(vider, 15000);
        return;
      }
      // 409 : la Centrale a déjà une version plus récente (enregistrée depuis un autre poste) : on la garde
      if (!r.ok && r.status !== 409) {
        changer("erreur");
        minuteur = window.setTimeout(vider, 10000);
        return;
      }
      // une version plus récente a pu arriver pendant l'envoi : on ne retire que celle envoyée
      if (enAttente.get(k) === corps) { enAttente.delete(k); garder(); }
    }
    changer(enAttente.size ? "attente" : "ok");
    if (enAttente.size) minuteur = window.setTimeout(vider, 1500);
  } finally {
    enCours = false;
  }
}

/** Envoie tout de suite l'avancement en attente (avant de quitter FicheStudio pour la Centrale). */
export async function toutEnvoyer() { if (enAttente.size) await vider(); }

// --- Alerte visible même en présentation plein écran : avancement non enregistré sur la Centrale ---
function alerte() {
  if (!centraleApi) return;
  let el = document.getElementById("fs-alerte-centrale");
  if (etat !== "session" && etat !== "erreur") { el?.remove(); return; }
  if (!el) {
    el = document.createElement("div");
    el.id = "fs-alerte-centrale";
    el.setAttribute("role", "alert");
    el.style.cssText = "position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;gap:10px;align-items:center;"
      + "padding:8px 12px;border-radius:10px;background:#b3261e;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.35)";
  }
  const n = enAttente.size;
  const quoi = `${n > 1 ? `${n} avancements gardés` : "Avancement gardé"} sur ce poste`;
  el.innerHTML = etat === "session"
    ? `<span>⚠ Session enseignant expirée : repères NON enregistrés sur la Centrale (${quoi}).</span>`
      + `<button type="button" style="font:inherit;padding:4px 10px;border-radius:7px;border:0;background:#fff;color:#b3261e;cursor:pointer">Se reconnecter</button>`
    : `<span>⚠ Centrale injoignable : repères pas encore enregistrés (${quoi}, nouvel essai toutes les 10 s).</span>`;
  el.querySelector("button")?.addEventListener("click", () => { window.open(centraleAdmin!, "_blank"); });
  const plein = document.fullscreenElement;   // la présentation met toute la page en plein écran
  (plein && plein !== document.documentElement ? plein : document.body).appendChild(el);
}
if (centraleApi) {
  document.addEventListener("fullscreenchange", alerte);   // l'alerte suit l'élément plein écran
  // retour sur l'onglet (après s'être reconnecté dans un autre) : nouvel essai tout de suite
  window.addEventListener("focus", () => { if (enAttente.size && (etat === "session" || etat === "erreur")) void vider(); });
  // fermeture de l'onglet : dernier envoi (keepalive survit à la page) ; le reste est de toute façon gardé sur le poste
  window.addEventListener("pagehide", () => { if (enAttente.size) void vider(true); });
  if (enAttente.size) window.setTimeout(vider, 2000);
}

// --- Documents de l'enseignant rangés sur la Centrale (.fstudio, images intégrées), ouverts depuis tout poste ---
/** avant : date de la version gardée lors de la dernière mise à jour (« Synchroniser »), s'il y en a une. */
export interface CentraleDocument { nom: string; taille: number; maj: number; avant?: number | null }
const urlDoc = (nom: string, extra = "") => `${centraleApi}?document=${encodeURIComponent(nom)}${extra}`;
async function lireJson(r: Response) {
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.ok) throw new Error(d?.erreur ?? `Centrale : erreur ${r.status}`);
  return d;
}
/** La Centrale sait garder la version remplacée (sinon, pas de mise à jour groupée). */
export let centraleGarde = false;
export async function listerDocuments(): Promise<CentraleDocument[]> {
  const d = await lireJson(await fetch(`${centraleApi}?documents`, { cache: "no-store", credentials: "same-origin" }));
  centraleGarde = d.garde === true;
  return d.documents;
}
/** Documents ouverts depuis la Centrale ou déjà enregistrés dessus depuis ce navigateur : « Enregistrer » les
 *  remplace sans demander (un autre document du même nom, lui, demande confirmation). */
const K_CONNUS = "fichestudio.surCentrale";
function connus(): string[] { try { return JSON.parse(localStorage.getItem(K_CONNUS) ?? "[]"); } catch { return []; } }
export const estConnuSurCentrale = (nom: string) => connus().includes(nom);
export function marquerSurCentrale(nom: string) {
  const l = connus().filter((x) => x !== nom);
  l.push(nom);
  try { localStorage.setItem(K_CONNUS, JSON.stringify(l.slice(-200))); } catch { /* stockage indisponible */ }
}

/** Le document, sous forme de fichier .fstudio (à passer à l'ouverture habituelle). */
export async function chargerDocument(nom: string, ouvrir = true): Promise<File> {
  // « no-cache » : le navigateur garde le document (plusieurs Mo) et demande seulement à la Centrale s'il a changé
  const r = await fetch(urlDoc(nom), { cache: "no-cache", credentials: "same-origin" });
  if (!r.ok) await lireJson(r);
  if (ouvrir) marquerSurCentrale(nom);   // lu seulement pour sa miniature : « Enregistrer » demandera toujours avant de remplacer
  return new File([await r.blob()], `${nom}.fstudio`, { type: "application/json" });
}
export async function enregistrerDocument(nom: string, json: string): Promise<void> {
  await lireJson(await fetch(urlDoc(nom), { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: json }));
  marquerSurCentrale(nom);
}
/** Envoi groupé : rend faux, sans rien toucher, si un document de ce nom est déjà sur la Centrale. */
export async function ajouterDocument(nom: string, json: string): Promise<boolean> {
  const r = await fetch(urlDoc(nom, "&nouveau"), { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: json });
  if (r.status === 409) return false;
  await lireJson(r);
  marquerSurCentrale(nom);
  return true;
}
/** Mise à jour groupée : la version remplacée est gardée sur la Centrale. Refusée si le document a changé depuis `lu`. */
export async function mettreAJourDocument(lu: CentraleDocument, json: string): Promise<void> {
  await lireJson(await fetch(urlDoc(lu.nom, `&garder&lu=${lu.maj}-${lu.taille}`), { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: json }));
  marquerSurCentrale(lu.nom);
}
/** Échange le document et la version gardée : un second appel revient à la mise à jour. */
export async function revenirDocument(nom: string): Promise<void> {
  await lireJson(await fetch(urlDoc(nom, "&revenir"), { method: "POST", credentials: "same-origin" }));
}
/** Résumé et miniature gardés avec chaque document : « Mes ateliers » s'affiche sans télécharger les documents. */
export interface ResumeCentrale { taille: number; maj: number; lecture: number; resume: unknown; mini: string | null }
export async function chargerResumes(): Promise<Record<string, ResumeCentrale>> {
  return (await lireJson(await fetch(`${centraleApi}?resumes`, { cache: "no-store", credentials: "same-origin" }))).resumes ?? {};
}
export async function enregistrerResume(nom: string, r: Pick<ResumeCentrale, "lecture" | "resume" | "mini">): Promise<void> {
  await lireJson(await fetch(`${centraleApi}?resume=${encodeURIComponent(nom)}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r) }));
}
/** Anciens ateliers gardés tels quels (PDF, diaporama, dessin Affinity). */
const urlPiece = (nom: string) => `${centraleApi}?piece=${encodeURIComponent(nom)}`;
export async function listerPieces(): Promise<CentraleDocument[]> {
  return (await lireJson(await fetch(`${centraleApi}?pieces`, { cache: "no-store", credentials: "same-origin" }))).pieces ?? [];
}
export async function chargerPiece(nom: string): Promise<File> {
  const r = await fetch(urlPiece(nom), { cache: "no-store", credentials: "same-origin" });
  if (!r.ok) await lireJson(r);
  return new File([await r.blob()], nom, { type: /\.pdf$/i.test(nom) ? "application/pdf" : "application/octet-stream" });
}
export async function ajouterPiece(nom: string, f: Blob): Promise<boolean> {
  const r = await fetch(urlPiece(nom), { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/octet-stream" }, body: f });
  if (r.status === 409) return false;
  await lireJson(r);
  return true;
}
export async function retirerDocument(nom: string): Promise<void> {
  await lireJson(await fetch(urlDoc(nom, "&supprimer"), { method: "POST", credentials: "same-origin" }));
}
/** Nom accepté par la Centrale : lettres, chiffres, espace, _ - . ( ) ' */
export const nomDocumentCentrale = (n: string) => n.replace(/\.fstudio$/i, "").replace(/[^\p{L}\p{N} _.()'-]+/gu, "_").replace(/^[.\s]+/, "").slice(0, 120) || "Document";

// --- Ateliers de chaque classe et cours du moment (espace Présentation) : lecture seule ---
/** groupe : au calendrier de la classe, autre atelier de son niveau, ou fiche papier seule. fichier : document de la
 *  Centrale (vide sans fiche papier) ; devine : trouvé par son nom, pas choisi par l'enseignant ; present : rangé sur la Centrale. */
/** Élèves d'une classe ou d'un groupe : commencé, fini, avancement moyen (0 à 100). Déclaré par les applications. */
export interface SuiviAtelier { eleves: number; commences: number; finis: number; taux: number }
/** suivi : par cible (« c5 », « c5g2 ») ; absent sans avancement connu, ou si la Centrale est plus ancienne. */
export interface CentraleAtelier {
  cle: string; titre: string; groupe: "calendrier" | "niveau" | "fiche"; etat: "encours" | "passe" | "avenir" | "";
  ouvre_le: string; jusqu_au: string; fichier: string; devine: boolean; present: boolean;
  suivi?: Record<string, SuiviAtelier>;
}
export interface CoursDuMoment { cible: string; intitule: string; debut: string; fin: string; moment: "encours" | "fini" | "prochain" }
export interface AteliersClasses { cours: CoursDuMoment | null; ateliers: Record<string, CentraleAtelier[]>; applications: Record<string, string> }
/** null : Centrale plus ancienne, qui ne connaît pas cette demande. */
export async function chargerAteliers(): Promise<AteliersClasses | null> {
  const d = await lireJson(await fetch(`${centraleApi}?ateliers`, { cache: "no-store", credentials: "same-origin" }));
  return d.ateliers ? { cours: d.cours ?? null, ateliers: d.ateliers, applications: d.applications ?? {} } : null;
}

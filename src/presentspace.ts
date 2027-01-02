// Espace Présentation : choix du document et des feuilles, gestion des classes, et avancement
// de la correction pour chaque classe (on reprend là où la classe s'était arrêtée).
import { store } from "./store";
import { SHEET_KINDS, uid, type Doc, type Page } from "./model";
import { countSteps, startPresentation, pinDefaultLabel, type PresPin } from "./present";
import { DEFAULT_LEVEL_COLORS } from "./model";
import { centraleApi, centraleAdmin, toutEnvoyer, chargerCentrale, envoyerAvancement, avecEnAttente, etatEnvoi, suivreEnvoi, type CentraleCours,
  chargerAteliers, type AteliersClasses, type CentraleAtelier, listerDocuments, chargerDocument, chargerResumes, enregistrerDocument, retirerDocument, nomDocumentCentrale, versionDe } from "./centrale";
import { assetBytes } from "./assets";
import { miniatureDocument, miniatureOuvert } from "./ateliers";
import { atelierVide, niveauAtelier, titreAtelier } from "./etapes";
import { actualiserOnglet, empreinteDoc } from "./recent";
import { feuillesDe, lireFeuilles, tauxDe, vueClassesHtml } from "./vueclasses";
import { brancherExercices, estExercice, exercicesHtml, iconeHtml, suiviTexte, visuelHtml } from "./exercices";
import { partiesFeuilles } from "./layerpages";
import { aller, brancherEntete, enteteHtml, entrer, quitter, sortir } from "./navigation";

/** sub : groupe (demi-classe) d'une classe de la Centrale ; etab : établissement (Centrale) ; simule : classe fictive. */
export interface Classe { id: string; name: string; level: string; sub?: boolean; etab?: string; simule?: boolean }
/** shown : étape la plus loin atteinte ; vu : étape affichée en dernier (reprise des calques de correction). */
interface PageProg { shown: number; vu?: number; total: number; at: number }
interface Pos { page: string; shown: number; total?: number; pt?: { x: number; y: number; t?: string }; at?: number; session?: number }
/** Repère de fin de cours (épingle datée) ; at : date de pose, session : présentation où il a été posé. */
interface Repere { page: string; x: number; y: number; t?: string; at: number; shown: number; total: number; session?: number }
/** Une séance : de la position de départ jusqu'au marqueur « fin de cours ». */
interface Session { at: number; from: Pos | null; to: Pos }
/** mark : le dernier repère (compatibilité, lu par la Centrale) ; reperes : tous les repères, du plus ancien au plus récent. */
export interface DocProg { last?: Pos; mark?: Pos & { at: number }; reperes?: Repere[]; sessions?: Session[]; pages: Record<string, PageProg> }
export type Progress = Record<string, Record<string, DocProg>>; // classe -> document -> avancement

const K_CLASSES = "fichestudio.classes", K_PROG = "fichestudio.progress", K_SEL = "fichestudio.presentSel", K_CUR = "fichestudio.presentClass";
const load = <T>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };

// Servi par la Centrale : classes et avancement de la Centrale (chargés à l'ouverture), sinon ceux du navigateur
const viaCentrale = !!centraleApi;
const K_CUR_ = viaCentrale ? "fichestudio.presentClass.centrale" : K_CUR;
let classes: Classe[] = viaCentrale ? [] : load(K_CLASSES, []);
let progress: Progress = viaCentrale ? {} : load(K_PROG, {});
const excluded: Record<string, string[]> = load(K_SEL, {}); // feuilles décochées, par document
let current: string = load(K_CUR_, "");
let centrale: { etat: "chargement" | "ok" | "erreur"; erreur?: string; cours?: CentraleCours | null } = { etat: "chargement" };
/** Classe demandée par un lien de la Centrale (feuille de séance) : elle passe avant le cours en cours. */
let classeImposee = "";
/** Cours pendant lequel l'enseignant a choisi lui-même la classe (« » : hors cours) ; null : pas de choix. */
let choixPendant: string | null = null;
function choisirClasse(id: string) {
  const c = centrale.cours;
  choixPendant = c?.maintenant ? `${c.cible} ${c.debut}` : "";
  current = id; save(K_CUR_, current);
}
/** Lancement demandé par le lien : « presentation » (feuille en cours, corrigé masqué) ou « correction » (reprise à l'étape). */
let lancerDemande: "" | "presentation" | "correction" = "";
/** Séance de la feuille d'appel d'où vient le lien (pour y revenir). */
let seanceRetour = "";
export function demandeCentrale(o: { classe?: string; seance?: string; lancer?: string }) {
  if (o.classe) { classeImposee = o.classe; choixPendant = null; current = o.classe; save(K_CUR_, current); }
  seanceRetour = o.seance ?? "";
  lancerDemande = o.lancer === "presentation" || o.lancer === "correction" ? o.lancer : "";
}
/** Retour à la feuille d'appel (feuille de séance) de la classe choisie, sur la Centrale, après l'envoi de l'avancement. */
async function retourFeuille() {
  try { await toutEnvoyer(); } catch { /* le keepalive de la fermeture prendra le relais */ }
  const seance = seanceRetour && current === classeImposee ? `&seance=${encodeURIComponent(seanceRetour)}` : "";
  const adresse = current ? `#feuille=${encodeURIComponent(current)}${seance}` : "";
  quitter(adresse);
}

/** Enregistre l'avancement d'une classe pour le document ouvert (Centrale ou navigateur). */
function persist(classId: string) {
  if (viaCentrale) envoyerAvancement(classId, docKey(), progress[classId]?.[docKey()] ?? null);
  else save(K_PROG, progress);
}

async function chargerDepuisCentrale() {
  centrale = { etat: "chargement" };
  try {
    const d = await chargerCentrale();
    classes = d.classes.flatMap((c) => [
      { id: c.id, name: c.court || c.nom, level: c.niveau, etab: c.etablissement || "Sans établissement", simule: c.simule },
      ...c.groupes.map((g) => ({ id: g.id, name: `${c.court || c.nom} · ${g.nom}`, level: c.niveau, sub: true, etab: c.etablissement || "Sans établissement", simule: c.simule })),
    ]);
    progress = avecEnAttente(d.avancement) as Progress;   // + ce qui n'a pas encore été reçu par la Centrale
    centrale = { etat: "ok", cours: d.cours };
    // le cours en cours est choisi d'office (on peut en changer)
    const cours = d.cours?.maintenant ? `${d.cours.cible} ${d.cours.debut}` : "";
    if (choixPendant === cours) { /* choisie à la main depuis : elle reste en passant d'une partie à l'autre, jusqu'au cours suivant */ }
    else if (classeImposee && classes.some((c) => c.id === classeImposee)) { current = classeImposee; save(K_CUR_, current); }
    else if (d.cours?.maintenant && classes.some((c) => c.id === d.cours!.cible)) { current = d.cours.cible; save(K_CUR_, current); }
  } catch (e) {
    centrale = { etat: "erreur", erreur: (e as Error).message };
  }
}

/** Ateliers de chaque classe et cours du moment (Centrale). null : pas encore reçus, ou Centrale plus ancienne. */
let ateliers: AteliersClasses | null = null;
/** Fiche demandée (en cours d'ouverture), et message si elle n'a pas pu s'ouvrir. */
let ouverture = "", ouvertureErreur = "";
/** Relit les ateliers et le cours du moment (jamais l'avancement) ; vrai si quelque chose a changé. */
async function actualiserAteliers(): Promise<boolean> {
  const avant = JSON.stringify(ateliers);
  try { ateliers = await chargerAteliers(); } catch { /* Centrale injoignable : on garde ce qu'on a, la pastille le signale */ }
  return JSON.stringify(ateliers) !== avant;
}
/** Miniatures des fiches (nom du document → image, null : pas de miniature), les mêmes que dans « Mes ateliers ». */
let minis: Record<string, string | null> = {};
let minisLues = false;
/** Titres lus sur les feuilles : une fiche papier seule n'est connue de la Centrale que par son nom de fichier. */
let titres: Record<string, string> = {};
/** Niveau lu sur les feuilles, et documents qui ne sont pas des ateliers (vue « Toutes les classes »). */
let niveaux: Record<string, string> = {}, horsAtelier = new Set<string>();
/** Vue affichée : l'atelier choisi, ou tous les ateliers avec toutes les classes. */
let globale = false;
/** Documents rangés sur la Centrale (nom → date) ; null : pas encore reçus. */
let ranges: Map<string, number> | null = null;
async function relireRanges() {
  try { ranges = new Map((await listerDocuments()).map((d) => [d.nom, d.maj])); } catch { /* état inconnu : rien n'est affiché */ }
}
/** Miniature de l'atelier ouvert, dessinée une fois par document. */
const miniOuvert = new WeakMap<Doc, string | null>();
async function dessinerOuvert(root: HTMLElement) {
  const doc = store.doc;
  if (miniOuvert.has(doc) || atelierVide(doc)) return;
  miniOuvert.set(doc, null);
  const url = await miniatureOuvert(doc).catch(() => null);
  miniOuvert.set(doc, url);
  const el = root.querySelector<HTMLElement>("[data-mini-ouvert]");
  if (url && el && store.doc === doc) el.innerHTML = `<img src="${esc(url)}" alt="">`;
}
const poserMini = (root: HTMLElement, fichier: string) => {
  const url = minis[fichier];
  if (url) root.querySelectorAll<HTMLElement>(`[data-mini="${CSS.escape(fichier)}"]`).forEach((el) => { el.innerHTML = `<img src="${esc(url)}" alt="">`; });
};
async function actualiserMinis(root: HTMLElement) {
  try {
    const r = await chargerResumes();
    titres = Object.fromEntries(Object.entries(r).flatMap(([nom, x]) => { const t = (x.resume as { titre?: string } | null)?.titre; return t ? [[nom, t]] : []; }));
    niveaux = Object.fromEntries(Object.entries(r).flatMap(([nom, x]) => { const n = (x.resume as { niveau?: string } | null)?.niveau; return n ? [[nom, n]] : []; }));
    horsAtelier = new Set(Object.entries(r).flatMap(([nom, x]) => (x.resume === null ? [nom] : [])));
    minis = Object.fromEntries(Object.entries(r).map(([nom, x]) => [nom, x.mini]));
  } catch { /* les cartes restent lisibles sans image */ }
  minisLues = true;
  Object.keys(minis).forEach((f) => poserMini(root, f));
  void completerMinis(root);
}
/** Fiches affichées sans miniature gardée : dessinées ici, l'une après l'autre, jamais pendant une présentation. */
let dessine = false;
async function completerMinis(root: HTMLElement) {
  if (dessine || !minisLues) return;
  dessine = true;
  try {
    for (;;) {
      const f = [...root.querySelectorAll<HTMLElement>("[data-mini]")].map((el) => el.dataset.mini!).find((x) => !(x in minis));
      if (!f || !root.isConnected || root.style.display === "none") return;
      const url = await miniatureDocument(f).catch(() => null);
      minis[f] = url;
      poserMini(root, f);
    }
  } finally { dessine = false; }
}
/** Classe entière d'une cible : « c5g2 » → « c5 » (le calendrier est celui de la classe). */
const classeDe = (cible: string) => cible.replace(/g\d+$/, "");
const atelierEnCours = (cible: string): CentraleAtelier | undefined => ateliers?.ateliers[classeDe(cible)]?.find((a) => a.etat === "encours");
/** Position de reprise : le dernier repère 📍 s'il est du dernier cours, sinon la dernière position vue. */
const repriseDe = (d?: DocProg): Pos | undefined => (d?.mark && (!d.last?.session || d.mark.session === d.last.session) ? d.mark : d?.last ?? d?.mark);
/** Avancement d'une cible pour une fiche de la Centrale (repéré par le nom du document). */
const progFichier = (cible: string, fichier: string): DocProg | undefined =>
  Object.entries(progress[cible] ?? {}).find(([doc, d]) => nomDocumentCentrale(doc) === fichier && (d.last || d.mark || Object.keys(d.pages ?? {}).length))?.[1];

/** Affiche la fiche d'un atelier : son onglet s'il est déjà ouvert, sinon depuis la Centrale. L'avancement n'est pas touché. */
async function ouvrirFiche(fichier: string, redraw: () => void, corriger: boolean) {
  const nomOnglet = (i: number) => nomDocumentCentrale((i === store.activeTab ? store.doc : store.tabs[i].doc).name);
  const classe = current;
  ouvertureErreur = "";
  if (nomDocumentCentrale(store.doc.name) !== fichier) {
    const i = store.tabs.findIndex((_, k) => nomOnglet(k) === fichier);
    if (i >= 0) { store.switchTab(i); await actualiserOnglet(); }
    else {
      ouverture = fichier; redraw();
      try {
        await openFileFn(await chargerDocument(fichier));
        if (nomDocumentCentrale(store.doc.name) !== fichier) throw new Error("fichier illisible");
      } catch (e) { ouvertureErreur = `« ${fichier} » ne s'est pas ouvert : ${(e as Error).message}`; }
      // une autre fiche a été demandée pendant l'ouverture : c'est elle qui compte
      if (ouverture !== fichier) return;
      ouverture = "";
    }
  }
  if (corriger && !ouvertureErreur && current === classe) lancerDemande = "correction";
  redraw();
  if (!corriger) document.querySelector("#pspace .ps-choisi")?.scrollIntoView({ block: "nearest" });
}
let dual: boolean = load("fichestudio.dualView", false);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
/** Le document est repéré par son nom (celui du fichier) : il garde son avancement d'une ouverture à l'autre. */
const docKey = () => store.doc.name;
/** Une feuille est repérée par son nom (P01, R02…), stable quand on rouvre le fichier .af. */
const pageKey = (p: Page, i: number) => p.name || `#${i + 1}`;
const levelColor = (l: string) => DEFAULT_LEVEL_COLORS[l] ?? "#8a93a6";

function docProg(classId: string): DocProg {
  const c = (progress[classId] ??= {});
  return (c[docKey()] ??= { pages: {} });
}

type Status = "none" | "todo" | "doing" | "done";
function statusOf(classId: string, p: Page, i: number): { st: Status; shown: number; total: number } {
  const total = countSteps(p);
  const pg = progress[classId]?.[docKey()]?.pages[pageKey(p, i)];
  if (!pg) return { st: total ? "todo" : "none", shown: 0, total };
  const t = pg.total || total;
  if (!t) return { st: "done", shown: 0, total: 0 };
  return { st: pg.shown >= t ? "done" : pg.shown > 0 ? "doing" : "todo", shown: pg.shown, total: t };
}

const STATUS_LABEL: Record<Status, string> = { none: "Sans correction", todo: "À faire", doing: "En cours", done: "Corrigée" };

let openFileFn: (f: File) => Promise<void> = async () => {};
export function initPresentSpace(openFile: (f: File) => Promise<void>) { openFileFn = openFile; }

export function openPresentSpace() {
  const root = document.createElement("div");
  root.id = "pspace";
  document.body.appendChild(root);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || document.querySelector("#present") || document.querySelector(".modal")) return;
    close();
  };
  const off = store.on((why) => { if (why === "doc") draw(); });   // onglet mis à jour depuis la Centrale
  const close = () => { off(); root.remove(); window.removeEventListener("keydown", onKey); sortir(); };
  entrer("presentation", close);
  window.addEventListener("keydown", onKey);
  const draw = () => {
    if (!root.isConnected) return;
    const haut = [".ps-classes", ".ps-main"].map((q) => root.querySelector(q)?.scrollTop ?? 0);   // la liste ne remonte pas à chaque clic
    render(root, draw);
    [".ps-classes", ".ps-main"].forEach((q, i) => { const el = root.querySelector(q); if (el) el.scrollTop = haut[i]; });
    void completerMinis(root);
    void dessinerOuvert(root);
    if (globale) void lireFeuilles(root, ranges, () => globale && root.isConnected && root.style.display !== "none", draw);
  };
  if (viaCentrale) {
    // à chaque ouverture : classes, cours du moment et avancement à jour (un autre ordinateur a pu avancer)
    centrale = { etat: "chargement" };
    void Promise.all([chargerDepuisCentrale(), actualiserAteliers()]).then(() => { draw(); return Promise.all([relireRanges(), actualiserMinis(root)]); }).then(draw);
    // changement d'heure : le cours en cours se met à jour tout seul (pas pendant une présentation ; l'avancement n'est pas relu)
    const minute = window.setInterval(() => {
      if (!root.isConnected) return clearInterval(minute);
      if (document.hidden || root.style.display === "none") return;
      void actualiserAteliers().then((change) => { if (change && root.style.display !== "none") draw(); });
    }, 60000);
    suivreEnvoi(() => { const el = root.querySelector(".ps-sync"); if (el) el.outerHTML = syncBadge(); });
  }
  draw();
}

function syncBadge(): string {
  if (!viaCentrale) return "";
  if (centrale.etat === "chargement") return `<span class="ps-sync wait">☁ Centrale · chargement…</span>`;
  if (centrale.etat === "erreur") return `<span class="ps-sync err" title="${esc(centrale.erreur ?? "")}">⚠ Centrale injoignable</span>`;
  const e = etatEnvoi();
  return e === "ok" ? `<span class="ps-sync ok" title="Classes et avancement de la Centrale">☁ Centrale · enregistré</span>`
    : e === "attente" ? `<span class="ps-sync wait">☁ Centrale · envoi…</span>`
    : e === "session" ? `<span class="ps-sync err" title="Gardé sur ce poste ; reconnectez-vous à l'espace enseignant, l'envoi reprendra seul">⚠ Session expirée · non enregistré</span>`
    : `<span class="ps-sync err" title="Gardé sur ce poste ; nouvel essai toutes les 10 s">⚠ Avancement non enregistré</span>`;
}

/** Choix de la vue, sous la barre des parties. */
const vuesHtml = () => `<div class="barre-partie ps-vues" role="group" aria-label="Vue">${[["atelier", "Atelier choisi"], ["classes", "Toutes les classes"]].map(([v, t]) =>
  `<button data-vue="${v}" aria-pressed="${globale === (v === "classes")}" class="${globale === (v === "classes") ? "on" : ""}">${t}</button>`).join("")}</div>`;
const brancherVues = (root: HTMLElement, redraw: () => void) => root.querySelectorAll<HTMLElement>("[data-vue]").forEach((b) => (b.onclick = () => {
  globale = b.dataset.vue === "classes"; redraw();
  root.querySelector(".ps-main")!.scrollTop = 0;
}));

/** Tous les ateliers et le pourcentage de chaque classe ; une case ouvre l'atelier avec cette classe. */
function renderClasses(root: HTMLElement, redraw: () => void) {
  root.innerHTML = `${enteteHtml("presentation", syncBadge())}${vuesHtml()}<main class="ps-main vc">
    ${viaCentrale && centrale.etat === "erreur" ? `<p class="ps-err">${esc(centrale.erreur ?? "")}<button data-k="retry">Réessayer</button></p>`
      : viaCentrale && centrale.etat === "chargement" ? `<p class="hint">Chargement des classes…</p>`
      : vueClassesHtml({ classes, progress, ateliers, current, titres, niveaux, horsAtelier, excluded, ranges, viaCentrale })}</main>`;
  brancherEntete(root, { accueil: () => void retourFeuille() });
  brancherVues(root, redraw);
  root.querySelector<HTMLElement>('[data-k="retry"]')?.addEventListener("click", () => void Promise.all([chargerDepuisCentrale(), actualiserAteliers()]).then(redraw));
  root.querySelectorAll<HTMLElement>("[data-vc]").forEach((b) => (b.onclick = () => {
    choisirClasse(b.dataset.vc!); ouvertureErreur = ""; globale = false;
    if (b.dataset.vf) void ouvrirFiche(b.dataset.vf, redraw, false); else redraw();
    root.querySelector(".ps-main")!.scrollTop = 0;
  }));
}

function render(root: HTMLElement, redraw: () => void) {
  if (lancerDemande) globale = false;   // lien de la feuille de séance : on présente l'atelier
  if (globale) return renderClasses(root, redraw);
  const doc = store.doc;
  // (pendant le chargement depuis la Centrale, la liste est vide : on garde la classe retenue)
  if (current && centrale.etat !== "chargement" && !classes.some((c) => c.id === current)) current = "";
  const cls = classes.find((c) => c.id === current) ?? null;
  const ex = new Set(excluded[docKey()] ?? []);
  // dans l'ordre de la correction (P01 d'abord), quel que soit l'ordre des calques ; i : rang dans le document
  // `partie` : feuilles de la classe, chaque évaluation, version SEGPA… présentées à part, jamais à la suite l'une de l'autre
  const parties = partiesFeuilles(doc.pages), deux = parties.length > 1;
  const pages = parties.flatMap((x, partie) => x.feuilles.map((i) => ({ p: doc.pages[i], i, key: pageKey(doc.pages[i], i), segpa: x.segpa, partie })));
  const chosen = pages.filter((x) => !ex.has(x.key));
  const aPresenter = (partie: number) => chosen.filter((x) => x.partie === partie);
  const choisies = new Set(chosen.map((x) => x.key)), feuilles = feuillesDe(doc).filter(([k]) => choisies.has(k));
  const pct = (classId: string) => tauxDe(feuilles, progress[classId]?.[docKey()]);
  const dp = cls ? progress[cls.id]?.[docKey()] : undefined;
  // reprise : au dernier repère 📍 s'il a été posé au dernier cours ; sinon là où la classe en était (dernière position vue),
  // pour ne pas revenir en arrière quand la classe a avancé sans repère
  const markIdx = dp?.mark ? pages.findIndex((x) => x.key === dp.mark!.page) : -1;
  const lastIdx = dp?.last ? pages.findIndex((x) => x.key === dp.last!.page) : -1;
  const markFirst = markIdx >= 0 && (lastIdx < 0 || !dp!.last!.session || dp!.mark!.session === dp!.last!.session);
  const resume = cls && markFirst ? { i: pages[markIdx].i, shown: dp!.mark!.shown, mark: true }
    : cls && lastIdx >= 0 ? { i: pages[lastIdx].i, shown: dp!.last!.shown, mark: false } : null;
  const day = (t: number) => new Date(t).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" });
  const coursTag = (id: string) => {
    // même cours que l'accès rapide (relu chaque minute) ; sinon celui reçu à l'ouverture
    const co = ateliers ? ateliers.cours && { ...ateliers.cours, maintenant: ateliers.cours.moment === "encours" } : centrale.cours;
    if (!viaCentrale || !co || co.cible !== id) return "";
    if (ateliers?.cours?.moment === "fini") return ` <small class="next">vient de finir</small>`;
    return co.maintenant ? ` <small class="now" title="${esc(co.intitule)} · ${co.debut}–${co.fin}">● en cours</small>`
      : ` <small class="next" title="${esc(co.intitule)}">prochain ${co.debut}</small>`;
  };
  // tableau « toutes les classes » : via la Centrale, seulement celles qui ont commencé ce document (et la classe choisie)
  const matrixClasses = viaCentrale ? classes.filter((c) => c.id === current || progress[c.id]?.[docKey()]) : classes;
  // colonnes SEGPA : seulement celles qu'une classe a commencées
  const colonnes = chosen.filter((x) => !x.segpa || !parties.some((y) => !y.segpa) || matrixClasses.some((c) => progress[c.id]?.[docKey()]?.pages[x.key]));
  const posLabel = (p: Pos | null) => (p ? `${esc(p.page)}, étape ${p.shown}${p.total ? ` / ${p.total}` : ""}${p.pt ? " 📍" : ""}` : "début");

  // --- accès rapide : la classe du cours du moment et son atelier
  const co = ateliers?.cours, coClasse = co ? classes.find((c) => c.id === co.cible) : undefined, coAtelier = co ? atelierEnCours(co.cible) : undefined;
  const ouvert = nomDocumentCentrale(doc.name);
  const jour = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
  const ouvrable = (a?: CentraleAtelier) => !!a?.fichier && a.present;
  const position = (cible: string, a: CentraleAtelier) => {
    if (estExercice(a) && a.suivi?.[cible]) return suiviTexte(a.suivi[cible]);
    if (!a.fichier) return "Pas de fiche papier";
    if (!a.present) return "Fiche pas encore rangée sur la Centrale";
    const p = repriseDe(progFichier(cible, a.fichier));
    if (p) return `Arrêtée à ${p.page}, étape ${p.shown}${p.total ? ` / ${p.total}` : ""}`;
    const groupes = Object.keys(progress).filter((k) => k.startsWith(`${cible}g`) && progFichier(k, a.fichier)).map((k) => classes.find((c) => c.id === k)?.name.split(" · ")[1]).filter(Boolean);
    return groupes.length ? `Commencée avec ${groupes.join(", ")}` : "Correction pas commencée";
  };
  const rapide = !viaCentrale || !ateliers ? "" : !co || !coClasse ? `<section class="ps-now vide"><h3>En cours</h3><p class="hint">Plus de cours aujourd'hui.</p></section>`
    : `<section class="ps-now ${co.moment}">
        <h3>${co.moment === "encours" ? "● En cours" : co.moment === "fini" ? "Vient de finir" : "Prochain cours"} <small>${co.debut}–${co.fin}</small></h3>
        <button class="ps-now-c" data-now title="Choisir cette classe et afficher la fiche de son atelier">
          <i style="background:${levelColor(coClasse.level)}">${esc(coClasse.level)}</i><span><b>${esc(coClasse.name)}</b>
          <span>${coAtelier ? esc(coAtelier.titre) : "Aucun atelier en cours au calendrier"}</span>
          ${coAtelier ? `<small>${esc(position(coClasse.id, coAtelier))}</small>` : ""}</span></button>
        ${ouvrable(coAtelier) ? `<button class="primary-inline" data-now="corriger" ${ouverture ? "disabled" : ""}>▶ ${progFichier(coClasse.id, coAtelier!.fichier) ? "Reprendre" : "Commencer"} la correction</button>` : ""}
      </section>`;

  // --- tous les ateliers de la classe choisie
  const liste = (cls && ateliers?.ateliers[classeDe(cls.id)]) || [];
  const carte = (a: CentraleAtelier) => {
    const ok = ouvrable(a), ici = ok && a.fichier === ouvert;
    const quandA = a.etat === "encours" ? "● En cours" : a.etat === "passe" ? "Déjà vu" : a.etat === "avenir" ? (a.ouvre_le ? `À partir du ${jour(a.ouvre_le)}` : "Pas encore daté") : "";
    return `<li class="${a.etat} ${ici ? "on" : ""} ${ok ? "" : "sans"}">
      <button class="at-o" ${ok ? `data-at="${esc(a.fichier)}"` : estExercice(a) ? `data-exocle="${esc(a.cle)}"` : "disabled"} title="${!ok && estExercice(a) ? "Ouvrir l'exercice à côté" : ok ? `Afficher la fiche « ${esc(a.fichier)} »${a.devine ? " (trouvée par son nom : à confirmer dans la page Ateliers de la Centrale, Détail)" : ""}` : esc(position(cls!.id, a))}">
        ${ok ? `<span class="at-m" data-mini="${esc(a.fichier)}">${minis[a.fichier] ? `<img src="${esc(minis[a.fichier]!)}" alt="">` : ""}</span>` : estExercice(a) ? `<span class="ex-v">${visuelHtml(a)}${iconeHtml(a, cls!.id)}</span>` : ""}<span class="at-t">${quandA || ici ? `<small class="et">${[quandA, ici ? "choisi" : ""].filter(Boolean).join(" · ")}</small>` : ""}<b>${esc((a.groupe === "fiche" && titres[a.fichier]) || a.titre)}</b>
        <small>${ouverture && ouverture === a.fichier ? "Ouverture…" : esc(position(cls!.id, a))}</small></span></button>
      ${ok ? `<button class="at-p" data-atp="${esc(a.fichier)}" title="Lancer la correction de cet atelier avec ${esc(cls!.name)}" aria-label="Lancer la correction : ${esc(a.titre)}" ${ouverture ? "disabled" : ""}>▶</button>` : ""}</li>`;
  };
  // les exercices des applications ont leur propre rangement (exercices.ts), sauf ceux du calendrier, à leur place dans l'année
  const exercices = liste.filter((a) => a.groupe === "niveau" && estExercice(a));
  const groupe = (g: CentraleAtelier["groupe"], titre: string) => {
    const l = liste.filter((a) => a.groupe === g && !exercices.includes(a));
    return l.length ? `<h4>${titre}</h4><ul>${l.map(carte).join("")}</ul>` : "";
  };
  const blocAteliers = !cls || !ateliers ? "" : `<section class="ps-ateliers"><h3 class="ps-sub">Ateliers de ${esc(cls.name)}</h3>
      ${groupe("calendrier", "Au calendrier de la classe") || `<p class="hint">Aucun atelier au calendrier de cette classe (page Calendrier de la Centrale).</p>`}
      ${groupe("niveau", "Autres ateliers du niveau")}${groupe("fiche", "Autres fiches papier")}
      ${exercicesHtml(exercices, cls.id, ateliers.applications)}</section>`;

  // --- l'atelier choisi (ici, dans Mes ateliers ou dans l'éditeur) : toujours en haut, même hors de la liste de la classe
  const vide = atelierVide(doc), niveau = vide ? "" : niveauAtelier(doc);
  const autreNiveau = !vide && !!niveau && cls?.level !== niveau;
  const duNiveau = autreNiveau ? classes.filter((c) => c.level === niveau && !c.sub) : [];
  const range = ranges?.get(ouvert);
  const etatCentrale = !viaCentrale || !ranges ? "" : range === undefined
    ? `<span class="ch-non">Ouvert ici, mais pas encore enregistré sur la Centrale</span> <button data-k="ranger">Enregistrer sur la Centrale</button>`
    : `<span class="ch-oui">✓ Sur la Centrale</span>, enregistré le ${new Date(range * 1000).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}${store.isDirty(store.activeTab) ? " ; modifié depuis" : ""}`;
  const choisi = `<section class="ps-choisi ${vide ? "vide" : ""}"><span class="at-m" data-mini-ouvert>${miniOuvert.get(doc) ? `<img src="${esc(miniOuvert.get(doc)!)}" alt="">` : ""}</span>
      <div class="ch-t"><small>Atelier choisi</small><h2>${vide ? "Aucun atelier sélectionné" : esc(titreAtelier(doc))}${niveau ? ` <span class="va-niv" style="background:${levelColor(niveau)}">${esc(niveau)}e</span>` : ""}</h2>
        ${vide ? `<p><button class="primary-inline" data-k="choisir">Choisir dans Mes ateliers</button></p>` : `<p title="${esc(doc.name)}">${etatCentrale}</p>`}
        ${duNiveau.length ? `<p class="ch-classes">${cls ? `C'est un atelier de ${esc(niveau)}e et la classe choisie est ${esc(cls.name)}. Passer à` : "Le présenter à"} ${duNiveau.map((c) => `<button data-classe="${esc(c.id)}">${esc(c.name)}</button>`).join(" ")}</p>` : ""}
        ${ouvertureErreur ? `<p class="ps-err">${esc(ouvertureErreur)}</p>` : ""}</div></section>`;

  root.innerHTML = `
    ${enteteHtml("presentation", syncBadge())}
    ${vuesHtml()}
    <div class="ps-body">
      <aside class="ps-classes">
        ${rapide}
        <h3>Classes${viaCentrale ? ` <small>de la Centrale</small>` : ""}</h3>
        ${viaCentrale && centrale.etat === "erreur" ? `<p class="ps-err">${esc(centrale.erreur ?? "")}<button data-k="retry">Réessayer</button></p>` : ""}
        ${viaCentrale && centrale.etat === "chargement" ? `<p class="hint">Chargement des classes…</p>` : ""}
        <ul>${classes.map((c, k) => `${c.etab && c.etab !== classes[k - 1]?.etab ? `<li class="etab">${esc(c.etab)}</li>` : ""}<li class="${c.id === current ? "on" : ""} ${c.sub ? "sub" : ""}" data-c="${c.id}">
            <i style="background:${levelColor(c.level)}">${esc(c.level)}</i><span class="nm">${esc(c.name)}${coursTag(c.id)}</span>
            <span class="pc" title="Feuilles corrigées dans ce document">${pct(c.id)} %</span>
            ${viaCentrale ? "" : `<button data-ren="${c.id}" title="Renommer">✎</button><button data-del="${c.id}" title="Supprimer la classe et son avancement">✕</button>`}</li>`).join("")}
          <li class="${current ? "" : "on"}" data-c=""><i class="none">–</i><span class="nm">Sans classe <small>(pas de suivi)</small></span></li></ul>
        ${viaCentrale ? `<p class="hint">Les classes et les groupes viennent de la Centrale (emploi du temps : le cours en cours est choisi d'office). L'avancement de la correction y est enregistré pour chaque classe et chaque document : il suit d'un ordinateur à l'autre, et la présentation reprend là où la classe s'était arrêtée.</p>`
          : `<form class="ps-add"><input name="n" placeholder="Nouvelle classe (ex. 5eA)" required>
          <select name="l">${["5", "4", "3"].map((l) => `<option value="${l}">${l}e</option>`).join("")}</select><button>＋</button></form>
        <p class="hint">L'avancement de la correction est gardé pour chaque classe et chaque document : la présentation reprend là où la classe s'était arrêtée.</p>`}
      </aside>
      <main class="ps-main">
        ${choisi}
        <div class="ps-actions" ${vide ? `style="display:none"` : ""}>
          ${resume ? `<button class="primary-inline big" data-k="resume">▶ Reprendre ${esc(cls!.name)}${resume.mark ? ` au 📍 du ${day(dp!.mark!.at)}` : ""} — ${esc(doc.pages[resume.i].name)}, étape ${resume.shown}${(() => { const t = statusOf(cls!.id, doc.pages[resume.i], resume.i).total; return t ? ` / ${t}` : ""; })()}</button>` : ""}
          <button class="${resume ? "" : "primary-inline big"}" data-k="start" ${aPresenter(0).length ? "" : "disabled"}>▶ ${resume ? "Depuis le début" : `Présenter${cls ? ` à ${esc(cls.name)}` : ""}`} (${aPresenter(0).length} feuille(s))</button>
          ${cls ? `<button data-k="reset" title="Effacer l'avancement de cette classe pour ce document">↺ Remettre à zéro</button>` : ""}
          <label class="ps-dual" title="Interface sur cet écran, projection plein écran dans une seconde fenêtre (sur le vidéoprojecteur)"><input type="checkbox" data-k="dual" ${dual ? "checked" : ""}> 🖥 Double vue (vidéoprojecteur)</label>
        </div>
        ${blocAteliers}
        ${vide ? "" : `<h3 class="ps-sub">Feuilles de l'atelier choisi</h3>`}
        <table class="ps-sheets" ${vide ? `style="display:none"` : ""}>
          <thead><tr><th><input type="checkbox" data-all ${chosen.length === pages.length ? "checked" : ""} title="Toutes / aucune"></th><th>Feuille</th><th>${cls ? `Avancement · ${esc(cls.name)}` : "Corrections"}</th><th></th></tr></thead>
          <tbody>${pages.map(({ p, i, key, segpa, partie }, n) => {
            const s = cls ? statusOf(cls.id, p, i) : { st: "todo" as Status, shown: 0, total: countSteps(p) };
            const w = s.total ? Math.round((100 * Math.min(s.shown, s.total)) / s.total) : s.st === "done" ? 100 : 0;
            const reps = (dp?.reperes ?? []).filter((r) => r.page === key);
            const flag = reps.map((r) => `<span class="ps-flag" title="Repère de fin de cours de ${esc(cls!.name)}, posé le ${day(r.at)} à l'étape ${r.shown}${r.total ? ` / ${r.total}` : ""}">📍 ${esc(r.t || pinDefaultLabel(r.at))}</span>`).join(" ")
              || (dp?.mark && dp.mark.page === key ? `<span class="ps-flag" title="Fin du dernier cours de ${esc(cls!.name)}">🏁 fin du cours du ${day(dp.mark.at)} · étape ${dp.mark.shown}</span>` : "");
            const part = pages.filter((x) => x.partie === partie), titre = deux && (n === 0 || pages[n - 1].partie !== partie) ? `<tr class="ps-part ${segpa ? "segpa" : parties[partie].evaluation ? "eval" : ""}">
              <td><input type="checkbox" data-part="${partie}" ${part.every((x) => !ex.has(x.key)) ? "checked" : ""} title="Toutes / aucune"></td>
              <td colspan="2">${esc(parties[partie].titre)} <small>${part.length} feuille(s)</small></td>
              <td>${partie ? `<button data-start-part="${partie}" ${aPresenter(partie).length ? "" : "disabled"} title="Présenter seulement ces feuilles">▶ Présenter ${parties[partie].evaluation ? "cette évaluation" : parties[partie].hors ? "ces ressources" : "la version SEGPA"}</button>` : ""}</td></tr>` : "";
            return `${titre}<tr class="${ex.has(key) ? "off" : ""} ${resume?.i === i ? "last" : ""}">
              <td><input type="checkbox" data-sel="${esc(key)}" ${ex.has(key) ? "" : "checked"}></td>
              <td><span class="kind-tag k-${p.kind ?? "fiche"}">${SHEET_KINDS[p.kind ?? "fiche"].prefix}</span> ${esc(p.name)} ${flag}</td>
              <td>${cls ? `<div class="ps-prog st-${s.st}"><div class="bar"><i style="width:${w}%"></i></div><span>${s.total ? `${s.shown} / ${s.total}` : ""} ${STATUS_LABEL[s.st]}</span></div>` : `<span class="muted">${s.total ? `${s.total} étape(s)` : "—"}</span>`}</td>
              <td><button data-from="${i}" title="Présenter à partir de cette feuille">▶</button></td></tr>`;
          }).join("")}</tbody></table>
        ${cls ? `<h3 class="ps-sub">Séances de ${esc(cls.name)} · ${esc(doc.name)}</h3>
        ${dp?.sessions?.length ? `<ol class="ps-sessions">${dp.sessions.map((se, k) => `<li><b>Séance ${k + 1}</b><span class="d">${day(se.at)} ${new Date(se.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span><span class="r">${posLabel(se.from)} → <b>🏁 ${posLabel(se.to)}</b></span><button data-sdel="${k}" title="Supprimer cette séance">✕</button></li>`).join("")}</ol>`
          : `<p class="hint">Pendant la présentation, l'outil <b>📍 Repère</b> (touche J) marque la fin du cours : cliquez là où la classe s'arrête. Chaque cours garde son repère daté, la prochaine séance reprend au dernier, et la séance s'ajoute ici.</p>`}` : ""}
        ${matrixClasses.length ? `<h3 class="ps-sub">${viaCentrale ? "Classes qui ont commencé" : "Toutes les classes"} · ${esc(doc.name)}</h3>
        <div class="ps-matrix" style="grid-template-columns: 120px repeat(${colonnes.length}, minmax(26px, 1fr)) 52px">
          <span></span>${colonnes.map((x) => `<span class="mh" title="${esc(x.p.name)}">${esc(x.p.name)}</span>`).join("")}<span class="mh">Total</span>
          ${matrixClasses.map((c) => `<span class="mr" data-c="${c.id}"><i style="background:${levelColor(c.level)}"></i>${esc(c.name)}</span>${colonnes.map((x) => {
            const s = statusOf(c.id, x.p, x.i);
            const mk = progress[c.id]?.[docKey()]?.mark;
            const here = mk && mk.page === x.key;
            return `<span class="cell st-${s.st} ${here ? "flag" : ""}" title="${esc(c.name)} · ${esc(x.p.name)} : ${STATUS_LABEL[s.st]}${s.total ? ` (${s.shown} / ${s.total})` : ""}${here ? ` · 🏁 fin du cours du ${day(mk!.at)}` : ""}">${here ? "🏁" : ""}</span>`;
          }).join("")}<span class="mt">${pct(c.id)} %</span>`).join("")}
        </div>` : ""}
      </main>
    </div>`;

  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s);
  brancherEntete(root, { accueil: () => void retourFeuille() });
  brancherVues(root, redraw);
  brancherExercices(root);
  root.querySelectorAll<HTMLElement>(".ps-classes li[data-c], .ps-matrix .mr").forEach((li) => (li.onclick = (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    choisirClasse(li.dataset.c!); ouvertureErreur = ""; redraw();
    $(".ps-main")!.scrollTop = 0;   // les ateliers de la classe, en haut
  }));
  $<HTMLElement>('[data-k="choisir"]')?.addEventListener("click", () => aller("ateliers"));
  root.querySelectorAll<HTMLElement>("[data-classe]").forEach((b) => (b.onclick = () => { choisirClasse(b.dataset.classe!); redraw(); }));
  $<HTMLButtonElement>('[data-k="ranger"]')?.addEventListener("click", async (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    ouvertureErreur = "";
    try { if (await enregistrerSurCentrale(() => { b.textContent = "Enregistrement…"; }) && store.doc === doc) store.markSaved(); }
    catch (err) { ouvertureErreur = `Enregistrement impossible : ${(err as Error).message}`; }
    await relireRanges();
    redraw();
  });
  root.querySelectorAll<HTMLElement>("[data-now]").forEach((b) => (b.onclick = () => {
    choisirClasse(coClasse!.id);
    if (ouvrable(coAtelier)) void ouvrirFiche(coAtelier!.fichier, redraw, b.dataset.now === "corriger");
    else redraw();
  }));
  root.querySelectorAll<HTMLElement>("[data-at]").forEach((b) => (b.onclick = () => void ouvrirFiche(b.dataset.at!, redraw, false)));
  root.querySelectorAll<HTMLElement>("[data-atp]").forEach((b) => (b.onclick = () => void ouvrirFiche(b.dataset.atp!, redraw, true)));
  $<HTMLElement>('[data-k="retry"]')?.addEventListener("click", () => void Promise.all([chargerDepuisCentrale(), actualiserAteliers()]).then(redraw));
  root.querySelectorAll<HTMLElement>("[data-ren]").forEach((b) => (b.onclick = () => {
    const c = classes.find((x) => x.id === b.dataset.ren)!;
    const n = prompt("Nom de la classe", c.name);
    if (n?.trim()) { c.name = n.trim(); save(K_CLASSES, classes); redraw(); }
  }));
  root.querySelectorAll<HTMLElement>("[data-del]").forEach((b) => (b.onclick = () => {
    const c = classes.find((x) => x.id === b.dataset.del)!;
    if (!confirm(`Supprimer la classe « ${c.name} » et tout son avancement ?`)) return;
    classes = classes.filter((x) => x.id !== c.id); delete progress[c.id];
    save(K_CLASSES, classes); save(K_PROG, progress); redraw();
  }));
  const addForm = $<HTMLFormElement>(".ps-add");
  if (addForm) addForm.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const name = (f.elements.namedItem("n") as HTMLInputElement).value.trim();
    const level = (f.elements.namedItem("l") as HTMLSelectElement).value;
    if (!name) return;
    const c = { id: uid("c"), name, level };
    classes.push(c); current = c.id;
    save(K_CLASSES, classes); save(K_CUR_, current); redraw();
  };
  const setSel = (keys: string[], on: boolean) => {
    const s = new Set(excluded[docKey()] ?? []);
    keys.forEach((k) => (on ? s.delete(k) : s.add(k)));
    excluded[docKey()] = [...s]; save(K_SEL, excluded); redraw();
  };
  root.querySelectorAll<HTMLInputElement>("[data-sel]").forEach((c) => (c.onchange = () => setSel([c.dataset.sel!], c.checked)));
  $<HTMLInputElement>("[data-all]")!.onchange = (e) => setSel(pages.map((x) => x.key), (e.target as HTMLInputElement).checked);
  root.querySelectorAll<HTMLInputElement>("[data-part]").forEach((c) => (c.onchange = () => setSel(pages.filter((x) => x.partie === +c.dataset.part!).map((x) => x.key), c.checked)));
  $<HTMLElement>('[data-k="reset"]')?.addEventListener("click", () => {
    if (!cls || !confirm(`Remettre à zéro l'avancement de ${cls.name} pour « ${doc.name} » ?`)) return;
    delete progress[cls.id]?.[docKey()];
    persist(cls.id); redraw();
  });

  const launch = (start?: number, shown?: number, focusPin?: number) => {
    const partie = pages.find((x) => x.i === start)?.partie ?? 0;
    const order = pages.filter((x) => (choisies.has(x.key) || x.i === start) && x.partie === partie).map((x) => x.i);
    if (!order.length) return;
    const c = cls;
    // point de départ de la séance (pour l'historique « de … à … »)
    const startPos: Pos | null = start !== undefined ? { page: pageKey(store.doc.pages[start], start), shown: shown ?? 0 } : null;
    let sessionIndex = -1;
    const session = Date.now();   // cette présentation : la reprise sait si le dernier repère est du dernier cours
    const idx = new Map(store.doc.pages.map((p, i) => [pageKey(p, i), i]));
    // repères de la classe (les anciens fichiers n'ont que le marqueur 🏁 avec son point 📍)
    const dc = c ? progress[c.id]?.[docKey()] : undefined;
    const reperes: Repere[] = dc?.reperes ?? (dc?.mark?.pt ? [{ page: dc.mark.page, x: dc.mark.pt.x, y: dc.mark.pt.y, t: dc.mark.pt.t, at: dc.mark.at,
      shown: dc.mark.shown, total: dc.mark.total ?? 0, session: dc.mark.session }] : []);
    const pins: PresPin[] = reperes.filter((r) => idx.has(r.page)).map((r) => ({ id: r.at, page: idx.get(r.page)!, x: r.x, y: r.y,
      label: r.t || pinDefaultLabel(r.at), custom: !!r.t, shown: r.shown, total: r.total, session: r.session }));
    root.style.display = "none";
    startPresentation(order, {
      start, shown, label: c?.name, dual, retour: centraleAdmin ? () => void retourFeuille() : undefined,
      onProgress: (pi, sh, total) => {
        if (!c) return;
        const d = docProg(c.id), key = pageKey(store.doc.pages[pi], pi);
        const prev = d.pages[key];
        // l'avancement retient l'étape la plus loin atteinte ; la reprise, la position exacte
        d.pages[key] = { shown: Math.max(prev?.shown ?? 0, sh), vu: sh, total, at: Date.now() };
        d.last = { page: key, shown: sh, total, at: Date.now(), session };
        persist(c.id);
      },
      // calques de correction déjà affichés à cette classe sur la feuille
      savedShown: c ? (pi) => { const pg = progress[c.id]?.[docKey()]?.pages[pageKey(store.doc.pages[pi], pi)]; return pg ? pg.vu ?? pg.shown : undefined; } : undefined,
      pins, focusPin,
      onPins: c ? (list, changed) => {
        const d = docProg(c.id);
        const keep = new Map((d.reperes ?? []).map((r) => [r.at, r]));   // repères des feuilles hors de cette présentation
        const own = new Set(list.map((p) => p.id));
        d.reperes = [...(d.reperes ?? []).filter((r) => !own.has(r.at) && !idx.has(r.page)),
          ...list.map((p): Repere => ({ page: pageKey(store.doc.pages[p.page], p.page), x: Math.round(p.x), y: Math.round(p.y),
            ...(p.custom ? { t: p.label } : {}), at: p.id, shown: p.shown ?? 0, total: p.total ?? 0,
            ...(p.mine ? { session } : p.session ?? keep.get(p.id)?.session ? { session: p.session ?? keep.get(p.id)?.session } : {}) }))]
          .sort((a, b) => a.at - b.at);
        // le dernier repère est la fin de cours (reprise, Centrale)
        const lastR = d.reperes[d.reperes.length - 1];
        if (lastR) d.mark = { page: lastR.page, shown: lastR.shown, total: lastR.total, pt: { x: lastR.x, y: lastR.y, ...(lastR.t ? { t: lastR.t } : {}) }, at: lastR.at, ...(lastR.session ? { session: lastR.session } : {}) };
        else delete d.mark;
        // séance : le repère de ce cours en est la fin (un second repère du même cours corrige la séance)
        if (changed?.mine) {
          const to: Pos = { page: pageKey(store.doc.pages[changed.page], changed.page), shown: changed.shown ?? 0, total: changed.total, pt: { x: Math.round(changed.x), y: Math.round(changed.y) } };
          d.sessions ??= [];
          if (sessionIndex >= 0 && d.sessions[sessionIndex]) d.sessions[sessionIndex] = { ...d.sessions[sessionIndex], to, at: Date.now() };
          else { d.sessions.push({ at: Date.now(), from: startPos, to }); sessionIndex = d.sessions.length - 1; }
        }
        persist(c.id);
        if (!changed) return `Repère supprimé pour ${c.name}.`;
        return `📍 « ${changed.label} » enregistré pour ${c.name} : ${store.doc.pages[changed.page].name}, étape ${changed.shown ?? 0}${changed.total ? ` / ${changed.total}` : ""}. La prochaine séance reprendra au dernier repère.`;
      } : undefined,
      onClose: () => { root.style.display = ""; redraw(); },
    });
  };
  $<HTMLInputElement>('[data-k="dual"]')!.onchange = (e) => { dual = (e.target as HTMLInputElement).checked; save("fichestudio.dualView", dual); };
  $<HTMLElement>('[data-k="start"]')!.onclick = () => launch(aPresenter(0)[0]?.i, 0);
  root.querySelectorAll<HTMLElement>("[data-start-part]").forEach((b) => (b.onclick = () => launch(aPresenter(+b.dataset.startPart!)[0]?.i, 0)));
  root.querySelectorAll<HTMLElement>("[data-sdel]").forEach((b) => (b.onclick = () => {
    if (!cls || !dp?.sessions || !confirm("Supprimer cette séance de l'historique ?")) return;
    dp.sessions.splice(+b.dataset.sdel!, 1);
    // sans repères (anciens fichiers), le marqueur suit la dernière séance restante
    if (!dp.reperes) {
      const lastS = dp.sessions[dp.sessions.length - 1];
      if (lastS) dp.mark = { ...lastS.to, at: lastS.at }; else delete dp.mark;
    }
    persist(cls.id); redraw();
  }));
  // reprise : au dernier repère 📍 (cadré), ou là où la classe en était ; tous les repères restent affichés sur leurs feuilles
  $<HTMLElement>('[data-k="resume"]')?.addEventListener("click", () => {
    if (!resume) return;
    launch(resume.i, resume.shown, resume.mark && dp?.mark?.pt ? dp.mark.at : undefined);
  });
  root.querySelectorAll<HTMLElement>("[data-from]").forEach((b) => (b.onclick = () => launch(+b.dataset.from!)));
  // lien de la feuille de séance : on lance dès que la classe et son avancement sont chargés
  if (lancerDemande && (!viaCentrale || centrale.etat !== "chargement")) {
    const mode = lancerDemande;
    lancerDemande = "";
    if (mode === "correction" && resume) $<HTMLElement>('[data-k="resume"]')?.click();   // reprise à l'étape (et au repère 📍)
    else launch(resume ? resume.i : chosen[0]?.i, 0);   // présentation : la feuille en cours, corrigé masqué
  }
}

// ---------------------------------------------------------------- documents rangés sur la Centrale

const taille = (o: number) => (o > 1048576 ? `${(o / 1048576).toFixed(1)} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`);
const quand = (t: number) => new Date(t * 1000).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Liste des documents de la Centrale : ouvrir ou retirer. */
export function centraleDocs(onOpen: (f: File) => Promise<void>) {
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="modal-card wide cdocs"><h3>☁ Documents de la Centrale</h3>
    <p class="cd-msg"><small>Chargement…</small></p><ul class="cd-list"></ul>
    <p><small>Pour ajouter un document : ouvrez-le (fichier .af ou .fstudio), puis « Enregistrer » (⌘S).
    Les images sont intégrées ; seul l'enseignant connecté peut voir ces documents.</small></p>
    <div class="cd-foot"><button data-k="close">Fermer</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box) close(); };
  box.querySelector<HTMLElement>('[data-k="close"]')!.onclick = close;
  const msg = box.querySelector<HTMLElement>(".cd-msg")!, list = box.querySelector<HTMLElement>(".cd-list")!;
  const fill = async () => {
    try {
      const docs = await listerDocuments();
      msg.innerHTML = docs.length ? "" : "<small>Aucun document sur la Centrale pour l'instant.</small>";
      list.innerHTML = docs.map((d) => `<li><b>${esc(d.nom)}</b><small>${taille(d.taille)} · ${quand(d.maj)}</small>
        <button class="primary-inline" data-open="${esc(d.nom)}">Ouvrir</button><button data-rm="${esc(d.nom)}" title="Retirer de la Centrale">✕</button></li>`).join("");
      list.querySelectorAll<HTMLElement>("[data-open]").forEach((b) => (b.onclick = async () => {
        msg.innerHTML = `<small>Ouverture de ${esc(b.dataset.open!)}…</small>`;
        try { await onOpen(await chargerDocument(b.dataset.open!)); close(); } catch (e) { msg.innerHTML = `<small class="err">${esc((e as Error).message)}</small>`; }
      }));
      list.querySelectorAll<HTMLElement>("[data-rm]").forEach((b) => (b.onclick = async () => {
        if (!confirm(`Retirer « ${b.dataset.rm} » de la Centrale ? L'avancement des classes est gardé.`)) return;
        try { await retirerDocument(b.dataset.rm!); await fill(); } catch (e) { msg.innerHTML = `<small class="err">${esc((e as Error).message)}</small>`; }
      }));
    } catch (e) { msg.innerHTML = `<small class="err">${esc((e as Error).message)}</small>`; }
  };
  void fill();
}

/** Enregistre le document ouvert sur la Centrale, images liées intégrées (le document ouvert n'est pas modifié).
 *  Remplace sans demander un document venu de la Centrale ; sinon, demande avant d'écraser un homonyme.
 *  Renvoie null si l'enseignant a renoncé ; lève une erreur si l'envoi échoue. */
export async function enregistrerSurCentrale(debut?: () => void): Promise<{ nom: string; manquantes: string[] } | null> {
  const doc = store.doc;
  const nom = nomDocumentCentrale(doc.name);
  const onglet = store.tabs[store.activeTab], lien = onglet.lien === "inconnu" ? null : onglet.lien;
  const d = (await listerDocuments()).find((x) => x.nom === nom);
  if (d && !(lien?.nom === nom && lien.version === versionDe(d)) && !confirm(lien?.nom === nom
    ? `La version de la Centrale est plus récente que cet onglet (${quand(d.maj)}).\n\nLa remplacer quand même par cet onglet ? Ce qui a été ajouté depuis sera perdu.`
    : `« ${nom} » est déjà sur la Centrale (${quand(d.maj)}). Le remplacer par la version ouverte ?`)) return null;
  debut?.();
  const copie = JSON.parse(JSON.stringify(doc)) as typeof doc;
  const manquantes: string[] = [];
  for (const [key, a] of Object.entries(copie.assets)) {
    if (a.data) continue;
    try {
      const b = await assetBytes(doc, key);
      const data = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.readAsDataURL(new Blob([b.data], { type: b.mime || a.mime })); });
      copie.assets[key] = { mime: b.mime || a.mime, name: a.name, data, w: a.w, h: a.h };
    } catch { manquantes.push(a.name); }
  }
  // l'avancement des classes est repéré par le nom du document : il doit rester le même
  copie.name = doc.name;
  const json = JSON.stringify(copie), empreinte = empreinteDoc(copie);
  await enregistrerDocument(nom, json);
  // la date exacte est celle du serveur ; sans elle, le prochain enregistrement demandera
  const e = (await listerDocuments().catch(() => [])).find((x) => x.nom === nom), taille = new Blob([json]).size;
  onglet.lien = { nom, version: e?.taille === taille ? versionDe(e) : "", empreinte };
  store.emit("change");   // gardé avec l'onglet
  return { nom, manquantes };
}

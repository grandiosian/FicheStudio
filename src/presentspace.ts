// Espace Présentation : choix du document et des feuilles, gestion des classes, et avancement
// de la correction pour chaque classe (on reprend là où la classe s'était arrêtée).
import { store } from "./store";
import { SHEET_KINDS, uid, type Page } from "./model";
import { countSteps, startPresentation, pinDefaultLabel, type PresPin } from "./present";
import { docBrowser } from "./docbrowser";
import { DEFAULT_LEVEL_COLORS } from "./model";
import { centraleApi, centraleAdmin, accueilCentrale, toutEnvoyer, chargerCentrale, envoyerAvancement, avecEnAttente, etatEnvoi, suivreEnvoi, type CentraleCours,
  chargerAteliers, type AteliersClasses, type CentraleAtelier, listerDocuments, chargerDocument, enregistrerDocument, retirerDocument, nomDocumentCentrale, estConnuSurCentrale } from "./centrale";
import { assetBytes } from "./assets";

/** sub : groupe (demi-classe) d'une classe de la Centrale ; etab : établissement (Centrale). */
export interface Classe { id: string; name: string; level: string; sub?: boolean; etab?: string }
/** shown : étape la plus loin atteinte ; vu : étape affichée en dernier (reprise des calques de correction). */
interface PageProg { shown: number; vu?: number; total: number; at: number }
interface Pos { page: string; shown: number; total?: number; pt?: { x: number; y: number; t?: string }; at?: number; session?: number }
/** Repère de fin de cours (épingle datée) ; at : date de pose, session : présentation où il a été posé. */
interface Repere { page: string; x: number; y: number; t?: string; at: number; shown: number; total: number; session?: number }
/** Une séance : de la position de départ jusqu'au marqueur « fin de cours ». */
interface Session { at: number; from: Pos | null; to: Pos }
/** mark : le dernier repère (compatibilité, lu par la Centrale) ; reperes : tous les repères, du plus ancien au plus récent. */
interface DocProg { last?: Pos; mark?: Pos & { at: number }; reperes?: Repere[]; sessions?: Session[]; pages: Record<string, PageProg> }
type Progress = Record<string, Record<string, DocProg>>; // classe -> document -> avancement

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
/** Lancement demandé par le lien : « presentation » (feuille en cours, corrigé masqué) ou « correction » (reprise à l'étape). */
let lancerDemande: "" | "presentation" | "correction" = "";
/** Séance de la feuille d'appel d'où vient le lien (pour y revenir). */
let seanceRetour = "";
export function demandeCentrale(o: { classe?: string; seance?: string; lancer?: string }) {
  if (o.classe) { classeImposee = o.classe; current = o.classe; save(K_CUR_, current); }
  seanceRetour = o.seance ?? "";
  lancerDemande = o.lancer === "presentation" || o.lancer === "correction" ? o.lancer : "";
}
/** Retour à la feuille d'appel (feuille de séance) de la classe choisie, sur la Centrale, après l'envoi de l'avancement. */
async function retourFeuille() {
  try { await toutEnvoyer(); } catch { /* le keepalive de la fermeture prendra le relais */ }
  const seance = seanceRetour && current === classeImposee ? `&seance=${encodeURIComponent(seanceRetour)}` : "";
  const adresse = current ? `#feuille=${encodeURIComponent(current)}${seance}` : "";
  const accueil = accueilCentrale();
  if (accueil) { accueil.retour(adresse); return; }   // ouvert par-dessus l'accueil : rien à recharger
  location.href = `${centraleAdmin}${adresse}`;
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
      { id: c.id, name: c.court || c.nom, level: c.niveau, etab: c.etablissement || "Sans établissement" },
      ...c.groupes.map((g) => ({ id: g.id, name: `${c.court || c.nom} · ${g.nom}`, level: c.niveau, sub: true, etab: c.etablissement || "Sans établissement" })),
    ]);
    progress = avecEnAttente(d.avancement) as Progress;   // + ce qui n'a pas encore été reçu par la Centrale
    centrale = { etat: "ok", cours: d.cours };
    // le cours en cours est choisi d'office (on peut en changer)
    if (classeImposee && classes.some((c) => c.id === classeImposee)) { current = classeImposee; save(K_CUR_, current); }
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
    if (i >= 0) store.switchTab(i);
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
  if (!corriger) document.querySelector("#pspace .ps-actions")?.scrollIntoView({ block: "nearest" });
}
let dual: boolean = load("fichestudio.dualView", false);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
/** Icônes au trait de la barre du haut (même dessin que la barre de présentation). */
const PI = {
  play: "M8 5.5v13l10.5-6.5z",
  cloudOpen: "M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 11.2 3.7 3.7 0 0 0 7 18.5z M12 10.5v5.5 M9.6 13.8 12 16.2l2.4-2.4",
  cloudSave: "M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 11.2 3.7 3.7 0 0 0 7 18.5z M12 16.2v-5.5 M9.6 12.9 12 10.5l2.4 2.4",
  folder: "M3.5 6.5h6l2 2h9v10h-17z",
  accueil: "M4 11 12 4l8 7 M6 9.5V20h12V9.5 M10 20v-5.5h4V20",
  appel: "M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  edit: "M4 20l4-1L19 8l-3-3L5 16z M14 7l3 3",
};
const pic = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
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
  document.querySelector("#pspace")?.remove();
  const root = document.createElement("div");
  root.id = "pspace";
  document.body.appendChild(root);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || document.querySelector("#present") || document.querySelector(".modal")) return;
    const menu = root.querySelector<HTMLDetailsElement>(".ps-widget[open]");
    if (menu) menu.open = false; else close();
  };
  const close = () => { root.remove(); window.removeEventListener("keydown", onKey); };
  window.addEventListener("keydown", onKey);
  const draw = () => {
    if (!root.isConnected) return;
    const haut = [".ps-classes", ".ps-main"].map((q) => root.querySelector(q)?.scrollTop ?? 0);   // la liste ne remonte pas à chaque clic
    render(root, close, draw);
    [".ps-classes", ".ps-main"].forEach((q, i) => { const el = root.querySelector(q); if (el) el.scrollTop = haut[i]; });
  };
  if (viaCentrale) {
    // à chaque ouverture : classes, cours du moment et avancement à jour (un autre ordinateur a pu avancer)
    centrale = { etat: "chargement" };
    void Promise.all([chargerDepuisCentrale(), actualiserAteliers()]).then(draw);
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

function render(root: HTMLElement, close: () => void, redraw: () => void) {
  const doc = store.doc;
  // (pendant le chargement depuis la Centrale, la liste est vide : on garde la classe retenue)
  if (current && centrale.etat !== "chargement" && !classes.some((c) => c.id === current)) current = "";
  const cls = classes.find((c) => c.id === current) ?? null;
  const ex = new Set(excluded[docKey()] ?? []);
  const pages = doc.pages.map((p, i) => ({ p, i, key: pageKey(p, i) }));
  const chosen = pages.filter((x) => !ex.has(x.key));
  const pct = (classId: string) => {
    const list = chosen.filter((x) => countSteps(x.p) > 0 || progress[classId]?.[docKey()]?.pages[x.key]);
    if (!list.length) return 0;
    return Math.round((100 * list.filter((x) => statusOf(classId, x.p, x.i).st === "done").length) / list.length);
  };
  const dp = cls ? progress[cls.id]?.[docKey()] : undefined;
  // reprise : au dernier repère 📍 s'il a été posé au dernier cours ; sinon là où la classe en était (dernière position vue),
  // pour ne pas revenir en arrière quand la classe a avancé sans repère
  const markIdx = dp?.mark ? pages.findIndex((x) => x.key === dp.mark!.page) : -1;
  const lastIdx = dp?.last ? pages.findIndex((x) => x.key === dp.last!.page) : -1;
  const markFirst = markIdx >= 0 && (lastIdx < 0 || !dp!.last!.session || dp!.mark!.session === dp!.last!.session);
  const resume = cls && markFirst ? { i: markIdx, shown: dp!.mark!.shown, mark: true }
    : cls && lastIdx >= 0 ? { i: lastIdx, shown: dp!.last!.shown, mark: false } : null;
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
  const posLabel = (p: Pos | null) => (p ? `${esc(p.page)}, étape ${p.shown}${p.total ? ` / ${p.total}` : ""}${p.pt ? " 📍" : ""}` : "début");

  // --- accès rapide : la classe du cours du moment et son atelier
  const co = ateliers?.cours, coClasse = co ? classes.find((c) => c.id === co.cible) : undefined, coAtelier = co ? atelierEnCours(co.cible) : undefined;
  const ouvert = nomDocumentCentrale(doc.name);
  const jour = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
  const ouvrable = (a?: CentraleAtelier) => !!a?.fichier && a.present;
  const position = (cible: string, a: CentraleAtelier) => {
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
      <button class="at-o" ${ok ? `data-at="${esc(a.fichier)}"` : "disabled"} title="${ok ? `Afficher la fiche « ${esc(a.fichier)} »${a.devine ? " (trouvée par son nom : à confirmer avec ✎ sur l'accueil de la Centrale)" : ""}` : esc(position(cls!.id, a))}">
        ${quandA || ici ? `<small class="et">${[quandA, ici ? "affiché" : ""].filter(Boolean).join(" · ")}</small>` : ""}<b>${esc(a.titre)}</b>
        <small>${ouverture && ouverture === a.fichier ? "Ouverture…" : esc(position(cls!.id, a))}</small></button>
      ${ok ? `<button class="at-p" data-atp="${esc(a.fichier)}" title="Lancer la correction de cet atelier avec ${esc(cls!.name)}" aria-label="Lancer la correction : ${esc(a.titre)}" ${ouverture ? "disabled" : ""}>▶</button>` : ""}</li>`;
  };
  const groupe = (g: CentraleAtelier["groupe"], titre: string) => {
    const l = liste.filter((a) => a.groupe === g);
    return l.length ? `<h4>${titre}</h4><ul>${l.map(carte).join("")}</ul>` : "";
  };
  const blocAteliers = !cls || !ateliers ? "" : `<section class="ps-ateliers"><h3 class="ps-sub">Ateliers de ${esc(cls.name)}</h3>
      ${ouvertureErreur ? `<p class="ps-err">${esc(ouvertureErreur)}</p>` : ""}
      ${groupe("calendrier", "Au calendrier de la classe") || `<p class="hint">Aucun atelier au calendrier de cette classe (page Calendrier de la Centrale).</p>`}
      ${groupe("niveau", "Autres ateliers du niveau")}${groupe("fiche", "Autres fiches papier")}</section>
      <h3 class="ps-sub">Fiche affichée · ${esc(doc.name)}</h3>`;

  root.innerHTML = `
    <header class="ps-head">
      <div class="ps-g">
      ${centraleAdmin ? `<button data-k="accueil" class="ps-accueil" title="Revenir à l'accueil de la Centrale (comme « Feuille d'appel »)">${pic(PI.accueil)}<span>Accueil</span></button>` : ""}
      <span class="ps-doc">${esc(doc.name)} · ${doc.pages.length} feuille(s)</span>
      ${syncBadge()}
      </div>
      <details class="ps-widget"><summary class="ps-title" title="Changer d'espace">${pic(PI.play)}Présentation <span class="caret">▾</span></summary>
        <div class="menu-body"><button data-k="versfs"><b>FicheStudio</b><small>Revenir à la mise en page de la fiche</small></button></div></details>
      <div class="ps-d">
      <select class="ps-tabs" title="Documents ouverts">${store.tabs.map((t, i) => `<option value="${i}" ${i === store.activeTab ? "selected" : ""}>${esc((i === store.activeTab ? store.doc : t.doc).name)}</option>`).join("")}</select>
      ${viaCentrale ? `<button data-k="cdocs" title="Documents rangés sur la Centrale : ouverts depuis n'importe quel poste">${pic(PI.cloudOpen)}<span>Ouvrir…</span></button>
      <button data-k="csave" title="Range ce document sur la Centrale (images intégrées) pour le présenter depuis n'importe quel poste">${pic(PI.cloudSave)}<span>Enregistrer</span></button>` : ""}
      <button data-k="browse" title="Documents de cet ordinateur">${pic(PI.folder)}<span>Documents…</span></button>
      ${centraleAdmin ? `<button data-k="retour" class="ps-appel" title="Revenir à la feuille d'appel de la classe choisie, sur la Centrale">${pic(PI.appel)}<span>Feuille d'appel</span></button>` : ""}
      <button data-k="close" title="Revenir à l'édition (Échap)">${pic(PI.edit)}<span>Édition</span></button>
      </div>
    </header>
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
        ${blocAteliers}
        <div class="ps-actions">
          ${resume ? `<button class="primary-inline big" data-k="resume">▶ Reprendre ${esc(cls!.name)}${resume.mark ? ` au 📍 du ${day(dp!.mark!.at)}` : ""} — ${esc(pages[resume.i].p.name)}, étape ${resume.shown}${(() => { const t = statusOf(cls!.id, pages[resume.i].p, resume.i).total; return t ? ` / ${t}` : ""; })()}</button>` : ""}
          <button class="${resume ? "" : "primary-inline big"}" data-k="start" ${chosen.length ? "" : "disabled"}>▶ ${resume ? "Depuis le début" : `Présenter${cls ? ` à ${esc(cls.name)}` : ""}`} (${chosen.length} feuille(s))</button>
          ${cls ? `<button data-k="reset" title="Effacer l'avancement de cette classe pour ce document">↺ Remettre à zéro</button>` : ""}
          <label class="ps-dual" title="Interface sur cet écran, projection plein écran dans une seconde fenêtre (sur le vidéoprojecteur)"><input type="checkbox" data-k="dual" ${dual ? "checked" : ""}> 🖥 Double vue (vidéoprojecteur)</label>
        </div>
        <table class="ps-sheets">
          <thead><tr><th><input type="checkbox" data-all ${chosen.length === pages.length ? "checked" : ""} title="Toutes / aucune"></th><th>Feuille</th><th>${cls ? `Avancement · ${esc(cls.name)}` : "Corrections"}</th><th></th></tr></thead>
          <tbody>${pages.map(({ p, i, key }) => {
            const s = cls ? statusOf(cls.id, p, i) : { st: "todo" as Status, shown: 0, total: countSteps(p) };
            const w = s.total ? Math.round((100 * Math.min(s.shown, s.total)) / s.total) : s.st === "done" ? 100 : 0;
            const reps = (dp?.reperes ?? []).filter((r) => r.page === key);
            const flag = reps.map((r) => `<span class="ps-flag" title="Repère de fin de cours de ${esc(cls!.name)}, posé le ${day(r.at)} à l'étape ${r.shown}${r.total ? ` / ${r.total}` : ""}">📍 ${esc(r.t || pinDefaultLabel(r.at))}</span>`).join(" ")
              || (dp?.mark && dp.mark.page === key ? `<span class="ps-flag" title="Fin du dernier cours de ${esc(cls!.name)}">🏁 fin du cours du ${day(dp.mark.at)} · étape ${dp.mark.shown}</span>` : "");
            return `<tr class="${ex.has(key) ? "off" : ""} ${resume?.i === i ? "last" : ""}">
              <td><input type="checkbox" data-sel="${esc(key)}" ${ex.has(key) ? "" : "checked"}></td>
              <td><span class="kind-tag k-${p.kind ?? "fiche"}">${SHEET_KINDS[p.kind ?? "fiche"].prefix}</span> ${esc(p.name)} ${flag}</td>
              <td>${cls ? `<div class="ps-prog st-${s.st}"><div class="bar"><i style="width:${w}%"></i></div><span>${s.total ? `${s.shown} / ${s.total}` : ""} ${STATUS_LABEL[s.st]}</span></div>` : `<span class="muted">${s.total ? `${s.total} étape(s)` : "—"}</span>`}</td>
              <td><button data-from="${i}" title="Présenter à partir de cette feuille">▶</button></td></tr>`;
          }).join("")}</tbody></table>
        ${cls ? `<h3 class="ps-sub">Séances de ${esc(cls.name)} · ${esc(doc.name)}</h3>
        ${dp?.sessions?.length ? `<ol class="ps-sessions">${dp.sessions.map((se, k) => `<li><b>Séance ${k + 1}</b><span class="d">${day(se.at)} ${new Date(se.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span><span class="r">${posLabel(se.from)} → <b>🏁 ${posLabel(se.to)}</b></span><button data-sdel="${k}" title="Supprimer cette séance">✕</button></li>`).join("")}</ol>`
          : `<p class="hint">Pendant la présentation, l'outil <b>📍 Repère</b> (touche J) marque la fin du cours : cliquez là où la classe s'arrête. Chaque cours garde son repère daté, la prochaine séance reprend au dernier, et la séance s'ajoute ici.</p>`}` : ""}
        ${matrixClasses.length ? `<h3 class="ps-sub">${viaCentrale ? "Classes qui ont commencé" : "Toutes les classes"} · ${esc(doc.name)}</h3>
        <div class="ps-matrix" style="grid-template-columns: 120px repeat(${chosen.length}, minmax(26px, 1fr)) 52px">
          <span></span>${chosen.map((x) => `<span class="mh" title="${esc(x.p.name)}">${esc(x.p.name)}</span>`).join("")}<span class="mh">Total</span>
          ${matrixClasses.map((c) => `<span class="mr" data-c="${c.id}"><i style="background:${levelColor(c.level)}"></i>${esc(c.name)}</span>${chosen.map((x) => {
            const s = statusOf(c.id, x.p, x.i);
            const mk = progress[c.id]?.[docKey()]?.mark;
            const here = mk && mk.page === x.key;
            return `<span class="cell st-${s.st} ${here ? "flag" : ""}" title="${esc(c.name)} · ${esc(x.p.name)} : ${STATUS_LABEL[s.st]}${s.total ? ` (${s.shown} / ${s.total})` : ""}${here ? ` · 🏁 fin du cours du ${day(mk!.at)}` : ""}">${here ? "🏁" : ""}</span>`;
          }).join("")}<span class="mt">${pct(c.id)} %</span>`).join("")}
        </div>` : ""}
      </main>
    </div>`;

  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s);
  $<HTMLElement>('[data-k="close"]')!.onclick = close;
  $<HTMLElement>('[data-k="versfs"]')!.onclick = close;
  root.onclick = (e) => { const w = $<HTMLDetailsElement>(".ps-widget"); if (w?.open && !w.contains(e.target as Node)) w.open = false; };
  $<HTMLSelectElement>(".ps-tabs")!.onchange = (e) => { store.switchTab(+(e.target as HTMLSelectElement).value); redraw(); };
  $<HTMLElement>('[data-k="browse"]')!.onclick = () => docBrowser(async (f) => { await openFileFn(f); redraw(); }, "Choisir le document à présenter");
  root.querySelectorAll<HTMLElement>(".ps-classes li[data-c], .ps-matrix .mr").forEach((li) => (li.onclick = (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    current = li.dataset.c!; save(K_CUR_, current); ouvertureErreur = ""; redraw();
    $(".ps-main")!.scrollTop = 0;   // les ateliers de la classe, en haut
  }));
  root.querySelectorAll<HTMLElement>("[data-now]").forEach((b) => (b.onclick = () => {
    current = coClasse!.id; save(K_CUR_, current);
    if (ouvrable(coAtelier)) void ouvrirFiche(coAtelier!.fichier, redraw, b.dataset.now === "corriger");
    else redraw();
  }));
  root.querySelectorAll<HTMLElement>("[data-at]").forEach((b) => (b.onclick = () => void ouvrirFiche(b.dataset.at!, redraw, false)));
  root.querySelectorAll<HTMLElement>("[data-atp]").forEach((b) => (b.onclick = () => void ouvrirFiche(b.dataset.atp!, redraw, true)));
  $<HTMLElement>('[data-k="cdocs"]')?.addEventListener("click", () => centraleDocs(async (f) => { await openFileFn(f); redraw(); }));
  $<HTMLElement>('[data-k="csave"]')?.addEventListener("click", () => void saveToCentrale(redraw));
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
  $<HTMLElement>('[data-k="reset"]')?.addEventListener("click", () => {
    if (!cls || !confirm(`Remettre à zéro l'avancement de ${cls.name} pour « ${doc.name} » ?`)) return;
    delete progress[cls.id]?.[docKey()];
    persist(cls.id); redraw();
  });

  const launch = (start?: number, shown?: number, focusPin?: number) => {
    const order = chosen.map((x) => x.i);
    if (start !== undefined && !order.includes(start)) order.push(start), order.sort((a, b) => a - b);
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
  $<HTMLElement>('[data-k="start"]')!.onclick = () => launch(chosen[0]?.i, 0);
  root.querySelectorAll<HTMLElement>('[data-k="retour"], [data-k="accueil"]').forEach((b) => b.addEventListener("click", () => void retourFeuille()));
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
function centraleDocs(onOpen: (f: File) => Promise<void>) {
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="modal-card wide cdocs"><h3>☁ Documents de la Centrale</h3>
    <p class="cd-msg"><small>Chargement…</small></p><ul class="cd-list"></ul>
    <p><small>Pour ajouter un document : ouvrez-le (fichier .af ou .fstudio), puis « ☁ Enregistrer » dans l'espace Présentation.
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

/** Range le document ouvert sur la Centrale, images liées intégrées (le document ouvert n'est pas modifié). */
async function saveToCentrale(redraw: () => void) {
  const btn = document.querySelector<HTMLButtonElement>('[data-k="csave"]');
  const label = btn?.querySelector("span")?.textContent ?? btn?.textContent ?? "";
  try {
    const r = await enregistrerSurCentrale(() => { if (btn) { btn.disabled = true; const sp = btn.querySelector("span"); if (sp) sp.textContent = "Envoi…"; else btn.textContent = "☁ Envoi…"; } });
    if (!r) return;
    alert(`« ${r.nom} » est enregistré sur la Centrale.${r.manquantes.length ? `\n\nImages liées introuvables, non intégrées : ${r.manquantes.join(", ")}` : ""}`);
  } catch (e) {
    alert(`Enregistrement sur la Centrale impossible : ${(e as Error).message}`);
  } finally {
    if (btn) { btn.disabled = false; const sp = btn.querySelector("span"); if (sp) sp.textContent = label; else btn.textContent = label; }
    redraw();
  }
}

/** Enregistre le document ouvert sur la Centrale, images liées intégrées (le document ouvert n'est pas modifié).
 *  Remplace sans demander un document venu de la Centrale ; sinon, demande avant d'écraser un homonyme.
 *  Renvoie null si l'enseignant a renoncé ; lève une erreur si l'envoi échoue. */
export async function enregistrerSurCentrale(debut?: () => void): Promise<{ nom: string; manquantes: string[] } | null> {
  const doc = store.doc;
  const nom = nomDocumentCentrale(doc.name);
  if (!estConnuSurCentrale(nom)) {
    const existants = await listerDocuments();
    if (existants.some((d) => d.nom === nom) && !confirm(`« ${nom} » est déjà sur la Centrale. Le remplacer par la version ouverte ?`)) return null;
  }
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
  await enregistrerDocument(nom, JSON.stringify(copie));
  return { nom, manquantes };
}

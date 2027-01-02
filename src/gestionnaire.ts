// « Mes ateliers » : tous les ateliers de 5e et de 4e sur un écran, dans l'ordre de l'année (calendrier de la classe dans la
// Centrale, sinon un atelier par séquence). Un clic ouvre la vue de l'atelier.
import { actualiserOnglet } from "./recent";
import { store } from "./store";
import {
  aDesSources, ajouterDossier, ajouterFichiers, ajouterListe, chargerDocumentsCentrale, chargerSources, compteDe, listerAteliers, miniatureDe, placer, recopierOrdre,
  ressemblance, rouvrirSources, type Secours, selonCalendrier, selonSequences, versionGardee, type Atelier, type Etape, type Version,
} from "./ateliers";
import { examiner, mettreAJour, relierRenommes, type Effet, type Examen, type MiseAJour } from "./miseajour";
import { appliquerMac, planifier, type BilanMac, type Ligne, type Ordre, type Plan } from "./versmac";
import { aEnvoyer, envoyerSurCentrale, type Bilan } from "./envoi";
import { canPickDir } from "./docbrowser";
import { avecEnAttente, centraleAdmin, centraleApi, centraleGarde, revenirDocument, chargerCalendriers, chargerAnnee, chargerCentrale, nomDocumentCentrale, type AnneeCentrale, type CalendrierLigne, type CentraleClasse } from "./centrale";
import { listerNumeriques, type NumeriqueListe } from "./numerique";
import type { Support } from "./etapes";
import { anneeHtml, brancherAnnee, dernierRepere, oublierDefilement, type Sens } from "./vueannee";
import { feuillesDocuments, type Feuilles } from "./vueclasses";
import { bande, esc, legende, nb, total } from "./vueatelier";
import { aller, brancherEntete, enteteHtml, entrer, sortir } from "./navigation";

type Numerique = NumeriqueListe;
const K_VUE = "fichestudio.ateliers.vue";
/** Choix gardés sur ce poste : niveau affiché, et ordre suivi par niveau (« feuilles », une classe, ou « essai:5SIM » : les
 *  séquences d'une classe simulée). `ordreSim` : le choix fait pendant la simulation, à part.
 *  `mode` et `sens` : l'année d'un coup d'œil (en ligne ou en colonne) ou les cartes ; `dates` : classe qui donne les dates de l'année, par niveau. */
const vue: { niveau: string; ordre: Record<string, string>; ordreSim: Record<string, string>; mode: "annee" | "cartes"; sens: Sens; dates: Record<string, string> } =
  { niveau: "", ordre: {}, ordreSim: {}, mode: "annee", sens: "h", dates: {} };
try { Object.assign(vue, JSON.parse(localStorage.getItem(K_VUE) ?? "{}")); } catch { /* choix illisibles */ }
const garderVue = () => { try { localStorage.setItem(K_VUE, JSON.stringify(vue)); } catch { /* stockage indisponible */ } };

let ouvrirFichier: (f: File) => Promise<void> = async () => {};
export function initGestionnaire(ouvrir: (f: File) => Promise<void>) { ouvrirFichier = ouvrir; }

let classes: CentraleClasse[] = [];
let calendriers: Record<string, CalendrierLigne[]> = {};
let avancement: Record<string, Record<string, unknown>> = {};   // correction de chaque classe (repères 📍), lecture seule
let feuilles = new Map<string, Feuilles | null>();   // feuilles des documents où une classe a un repère
let jours: AnneeCentrale | null = null;
let simulation = false;   // accueil de la Centrale sur « Simulées »
let numeriques: Numerique[] = [];

const chiffre = (s: string) => s.match(/[3-6]/)?.[0] ?? "";
const jour = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const pleins = (n: ReturnType<typeof compteDe>) => n as Record<Support, number>;

export function openGestionnaire() {
  const root = document.createElement("div");
  root.id = "ateliers";
  document.body.appendChild(root);
  let message = "", fermees = 0;
  oublierDefilement();
  const close = () => { root.remove(); window.removeEventListener("keydown", onKey, true); sortir(); };
  entrer("ateliers", close);
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector(".modal")) return;
    if (e.key === "Escape") { close(); return; }
    if (!(e.target as HTMLElement).closest?.("#ateliers")) e.stopImmediatePropagation();   // l'éditeur, caché dessous, ne réagit pas
  };
  window.addEventListener("keydown", onKey, true);
  const dire = (m: string) => { message = m; const el = root.querySelector(".ga-etat"); if (el) el.textContent = m; };
  const draw = () => { if (root.isConnected) rendre(root, { close, draw, message, fermees, agir }); };
  /** Lecture demandée par un bouton : l'état s'affiche, puis l'écran est redessiné. */
  async function agir(f: () => Promise<unknown>) {
    try { await f(); dire(""); fermees = 0; } catch (e) { dire((e as Error).name === "AbortError" ? "" : `Lecture impossible : ${(e as Error).message}`); }
    draw();
  }
  draw();
  void (async () => {
    fermees = await chargerSources(dire).catch(() => 0);
    dire(""); draw();
    void chercherVersion().then((v) => { if (v) { nouvelleVersion = true; draw(); } }).catch(() => {});
    // la Centrale et TechnoStudio complètent l'écran sans le retarder ; sans réponse, il reste utilisable
    void listerNumeriques().then((l) => { numeriques = l; draw(); }).catch(() => {});
    if (!centraleApi) return;
    try { [{ classes, simulation = false, avancement }, calendriers] = await Promise.all([chargerCentrale(), chargerCalendriers()]); avancement = avecEnAttente(avancement); draw(); }
    catch (e) { dire(`Calendrier de la Centrale : ${(e as Error).message}`); }
    void chargerAnnee().then((j) => { jours = j; draw(); }).catch(() => {});   // sans elle : une séance par semaine
    await agir(() => chargerDocumentsCentrale(dire));
    // place exacte des repères : feuilles des documents concernés (gardées sur ce poste, relues si le document change)
    const noms = new Set(Object.values(avancement).flatMap((a) => dernierRepere("", "", a, [], feuilles)?.fichier ?? []));
    await feuillesDocuments([...noms], (nom, f) => { feuilles.set(nom, f); }).then(draw).catch(() => {});
  })();
}

interface Contexte { close: () => void; draw: () => void; message: string; fermees: number; agir: (f: () => Promise<unknown>) => Promise<void> }

/** Classes du niveau qui ont un calendrier, la plus remplie d'abord (classes réelles avant les simulées). */
const classesDe = (niv: string) => classes.filter((c) => chiffre(c.niveau || c.nom) === niv && calendriers[c.id]?.length)
  .sort((a, b) => +a.simule - +b.simule || calendriers[b.id].length - calendriers[a.id].length);

/** Pendant la simulation : classes simulées dont on peut réorganiser les séquences. */
const simulees = (niv?: string) => (simulation ? classes.filter((c) => c.simule && (!niv || chiffre(c.niveau || c.nom) === niv))
  .sort((a, b) => chiffre(b.niveau || b.nom).localeCompare(chiffre(a.niveau || a.nom))) : []);   // 5e puis 4e, comme les colonnes
/** Une classe simulée de 5e et une de 4e, côte à côte : celles déjà choisies, sinon les premières. */
const paireSim = () => ["5", "4"].flatMap((n) => essaiDe(n) ?? simulees(n)[0] ?? []);
const ordres = () => (simulation ? vue.ordreSim : vue.ordre);
const nomSim = (c: CentraleClasse) => esc(c.court || c.nom);
/** Classe simulée dont les séquences sont affichées pour ce niveau ; la première d'office pendant la simulation. */
const essaiDe = (niv: string) => { const l = simulees(niv), v = ordres()[niv]; return v ? l.find((c) => `essai:${c.nom}` === v) : l[0]; };
/** Vraie classe dont le calendrier donne l'ordre du niveau hors simulation ; undefined : un atelier par séquence. */
const vraieClasse = (niv: string) => {
  const l = classesDe(niv).filter((c) => !c.simule), v = vue.ordre[niv];
  return v === "feuilles" ? undefined : l.find((c) => c.id === v) ?? l[0];
};
let nouvelleVersion = false;
/** L'accueil de la Centrale garde FicheStudio ouvert, caché : la page peut dater d'avant la dernière mise en ligne. */
async function chercherVersion(): Promise<boolean> {
  const moi = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/"]')?.getAttribute("src");
  if (!moi) return false;   // serveur de développement
  const r = await fetch(location.pathname, { cache: "no-cache", credentials: "same-origin" });
  const t = r.ok && !r.redirected ? await r.text() : "";
  return t.includes("assets/") && t.includes('id="topbar"') && !t.includes(moi);
}
/** Annule la dernière recopie, tant que rien d'autre n'a été déplacé. */
let annulerCopie: (() => void) | null = null;

function rendre(root: HTMLElement, cx: Contexte) {
  const tous = listerAteliers();
  const parCle = new Map(tous.map((a) => [a.cle, a]));
  const niveaux = ["5", "4", ...["6", "3"].filter((n) => tous.some((a) => a.niveau === n))];
  if (!niveaux.includes(vue.niveau)) vue.niveau = "";
  const montres = vue.niveau ? [vue.niveau] : ["5", "4"];
  const couleur = (n: string) => esc(store.doc.levelColors[n] ?? "#8a93a6");
  const pris = new Set<string>();   // ateliers TechnoStudio déjà en face d'un atelier papier

  const numeriqueDe = (a: Atelier) => {
    if (a.ancien) return null;
    const m = numeriques.filter((x) => !x.niveau || chiffre(x.niveau) === a.niveau).map((x) => ({ x, s: ressemblance(a.titre, x.titre) })).sort((u, v) => v.s - u.s)[0];
    if (!m?.s) return null;
    pris.add(m.x.id);
    return m.x;
  };
  /** `max` : nombre de séquences proposées dans le menu ; `seq` : la sienne (0 = à placer). */
  const carte = (a: Atelier, triable: boolean, max: number, seq = 0) => {
    const n = pleins(compteDe(a)), num = numeriqueDe(a);
    // premiers ateliers : pas d'étapes lues, on montre le format et l'atelier actuel sur le même sujet
    const format = a.fichier.split(".").pop()!.toUpperCase().replace("AFDESIGN", "Affinity").replace("PPTX", "Diaporama");
    return `<article class="ga-carte ${a.ancien ? "ancien" : ""} ${a.versions.length ? "" : "sans"}" data-cle="${esc(a.cle)}" ${triable ? `draggable="true"` : ""}>
      <button class="ga-ouvrir" data-ouvrir title="${esc(a.versions.length ? `Ouvrir la vue de l'atelier (${a.versions[0].chemin}${a.versions[0].fichier})` : "Voir le résumé : le fichier n'est pas encore relié")}">
        <span class="ga-mini" data-mini="${esc(a.cle)}">${a.ancien ? esc(format) : ""}</span>
        <span class="ga-corps"><b>${esc(a.titre)}</b>
          <small>${a.ancien ? `2025-2026 · ${a.seances ? nb(a.seances, "séance") : "durée non indiquée"}` : `${nb(a.seances, "séance")} · ${nb(total(n), "étape")}`}</small>
          ${bande(n)}
          ${a.suite ? `<small style="display:block">Nouvelle version : ${esc(a.suite)}</small>` : ""}<span class="ga-tags">${num ? `<span class="ga-tag num" title="${esc(num.titre)}">TechnoStudio</span>` : ""}${a.outils.filter((o) => !num || o !== "TechnoStudio").map((o) => `<span class="ga-tag outil">${esc(o)}</span>`).join("")}${a.segpa ? `<span class="ga-tag">SEGPA</span>` : ""}${a.evaluation ? "" : `<span class="ga-tag alerte">Sans évaluation</span>`}</span></span>
      </button>
      <span class="ga-pied">${triable ? `<select data-seq aria-label="Séquence de « ${esc(a.titre)} »">${Array.from({ length: max + 1 }, (_, i) => `<option value="${i}" ${i === seq ? "selected" : ""}>${i ? `Séquence ${i}` : "À placer"}</option>`).join("")}</select>` : ""}${a.sequence && a.sequence !== seq ? `<small title="Numéro écrit sur les feuilles">feuilles : SEQ ${a.sequence}</small>` : ""}
        <span class="spacer"></span>${a.versions.length > 1 || versionGardee(a) ? `<button data-detail>${nb(a.versions.length, "version")}</button>` : a.versions.length ? "" : `<small>fichier à relier</small>`}</span></article>`;
  };
  const etape = (e: Etape, max: number) => {
    const l = e.ligne;
    const titre = l ? (l.ouvre_le ? `${jour(l.ouvre_le)}${l.jusqu_au && l.jusqu_au !== l.ouvre_le ? ` → ${jour(l.jusqu_au)}` : ""}` : "Sans date") : `Séquence ${e.sequence}`;
    const sous = l ? `${l.app === "*parcours" ? "Parcours · " : ""}${l.titre}${l.seances ? ` · ${nb(l.seances, "séance")}` : ""}` : e.aConfirmer ? "ordre à confirmer" : "";
    return `<li class="ga-etape ${e.ateliers.length ? "" : "vide"}" ${l ? "" : `data-depot="${e.sequence}"`}><header><h4>${esc(titre)}</h4>${sous ? `<small>${esc(sous)}</small>` : ""}</header>
      <div class="ga-cartes">${e.ateliers.map((a) => carte(a, !l, max, e.sequence ?? 0)).join("") || `<p class="hint">${l ? "Pas de feuille papier trouvée pour cette ligne du calendrier." : "Rien de prévu."}</p>`}</div></li>`;
  };
  const niveau = (n: string) => {
    const l = tous.filter((a) => a.niveau === n), cl = classesDe(n);
    const essai = essaiDe(n), voulu = ordres()[n], classe = essai || voulu === "feuilles" ? undefined : cl.find((c) => c.id === voulu) ?? cl[0];
    const range = classe ? selonCalendrier(l, calendriers[classe.id]) : selonSequences(l, essai?.nom), etapes = range.etapes;
    const reste = range.reste.filter((a) => !a.ancien), premiers = range.reste.filter((a) => a.ancien);
    const prevus = l.filter((a) => !premiers.includes(a));   // un premier atelier compte une fois placé dans l'année
    const corps = etapes.map((e) => etape(e, etapes.length)).join("");
    const aPlacer = reste.map((a) => carte(a, !classe, etapes.length + 1)).join("");
    const seuls = numeriques.filter((x) => chiffre(x.niveau ?? "") === n && /^[3-6]e/.test(x.niveau ?? "") && !pris.has(x.id));
    return `<section class="ga-niveau" data-niveau="${n}"><header><span class="va-niv" style="background:${couleur(n)}">${n}e</span>
        <span class="muted">${nb(prevus.length, "atelier")} · ${nb(prevus.reduce((t, a) => t + a.seances, 0), "séance")}</span><span class="spacer"></span>
        <label>Ordre <select data-ordre>${simulees(n).map((c) => `<option value="essai:${esc(c.nom)}" ${c === essai ? "selected" : ""}>Séquences de ${nomSim(c)} (essai)</option>`).join("")}${cl.map((c) => `<option value="${esc(c.id)}" ${c === classe ? "selected" : ""}>Calendrier ${esc(c.court || c.nom)}</option>`).join("")}<option value="feuilles" ${classe || essai ? "" : "selected"}>Un atelier par séquence</option></select></label></header>
      ${classe && centraleAdmin ? `<p class="hint">L'ordre et les dates se changent dans <a href="${esc(centraleAdmin)}?p=calendrier" target="_blank" rel="noopener">le calendrier de la Centrale</a>.</p>` : ""}
      ${essai ? `<p class="hint">Essai avec ${nomSim(essai)} : glissez les cartes pour réorganiser ses séquences. L'ordre de vos vraies classes et le calendrier de la Centrale ne changent pas.</p>` : ""}
      ${l.length || etapes.length ? `<ol class="ga-frise">${corps}</ol>` : `<p class="hint">Aucun atelier de ce niveau pour l'instant.</p>`}
      ${reste.length || (!classe && l.length) ? `<div class="ga-reste" ${classe ? "" : `data-depot="0"`}><h4>${classe ? "Pas dans ce calendrier" : "À placer"}</h4><div class="ga-cartes">${aPlacer || `<p class="hint">Glissez ici un atelier pas encore placé dans l'année.</p>`}</div></div>` : ""}
      ${premiers.length ? `<div class="ga-reste" ${classe ? "" : `data-depot="0"`}><h4>Premiers ateliers (2025-2026)</h4>${classe ? "" : `<p class="hint">Pour en refaire un cette année, glissez-le sur une séquence : les suivantes se décalent.</p>`}<div class="ga-cartes">${premiers.map((a) => carte(a, !classe, etapes.length + 1)).join("")}</div></div>` : ""}
      ${seuls.length ? `<p class="hint">Seulement dans TechnoStudio : ${seuls.map((x) => esc(x.titre)).join(", ")}.</p>` : ""}</section>`;
  };

  /** Année d'un niveau : ordre de l'enseignant (ou d'essai), dates d'après les cours d'une de ses classes. */
  const annee = (n: string) => {
    const essai = essaiDe(n), vraies = classes.filter((c) => !c.simule && chiffre(c.niveau || c.nom) === n);
    const vraie = vraies.find((c) => c.id === vue.dates[n]) ?? classesDe(n).find((c) => !c.simule) ?? vraies[0];
    // une classe simulée sans calendrier ni emploi du temps suit une vraie classe de son niveau
    const cal = (essai && calendriers[essai.id]?.length ? essai : vraie)?.id ?? "", cours = (essai && jours?.seances[essai.id]?.length ? essai : vraie)?.id ?? "";
    const ici = tous.filter((a) => a.niveau === n);
    // deux collèges peuvent avoir une 4F : le début de l'établissement les distingue
    const nomDe = (c: CentraleClasse) => { const k = c.court || c.nom; return vraies.some((x) => x !== c && (x.court || x.nom) === k) ? `${k} ${c.etablissement.replace(/^coll[èe]ge\s+(les?\s+|la\s+)?/i, "").slice(0, 3).replace(/^./, (x) => x.toUpperCase())}` : k; };
    const reperes = (essai ? [essai] : vraies).flatMap((c) => [{ id: c.id, nom: nomDe(c) }, ...c.groupes.map((g) => ({ id: g.id, nom: `${nomDe(c)} ${g.nom}` }))]
      .flatMap((x) => dernierRepere(c.nom, x.nom, avancement[x.id], ici, feuilles) ?? []));
    return anneeHtml({
      reperes, reference: (essai ?? vraie)?.nom ?? "",
      niveau: n, couleur: couleur(n), sens: vue.sens, ateliers: ici, essai: essai?.nom ?? "", classe: cal, calendrier: calendriers[cal] ?? [],
      seances: jours?.seances[cours] ?? [], vacances: jours?.vacances[cours] ?? [], aujourdhui: jours?.aujourdhui, fin: jours?.fin,
      choix: essai ? `<label>Essai <select data-ordre>${simulees(n).map((c) => `<option value="essai:${esc(c.nom)}" ${c === essai ? "selected" : ""}>${nomSim(c)}</option>`).join("")}</select></label>`
        : vraies.length ? `<label>Dates de <select data-dates>${vraies.map((c) => `<option value="${esc(c.id)}" ${c === vraie ? "selected" : ""}>${esc(c.court || c.nom)}</option>`).join("")}</select></label>` : "",
      avertissement: essai ? `Essai avec ${nomSim(essai)} : l'ordre de vos vraies classes ne change pas.` : "",
    });
  };
  const enAnnee = vue.mode === "annee";
  const sections = montres.map(enAnnee ? annee : niveau).join("");
  const affiches = tous.filter((a) => montres.includes(a.niveau));
  const sommes = affiches.reduce((t, a) => { for (const [k, v] of Object.entries(compteDe(a))) t[k as Support] = (t[k as Support] ?? 0) + (v ?? 0); return t; }, {} as Record<Support, number>);
  const sansNiveau = tous.filter((a) => !/^[3-6]$/.test(a.niveau)), aRelier = affiches.filter((a) => !a.versions.length).length;
  // une Centrale plus ancienne ne sait pas garder la version remplacée : seul l'envoi des nouveaux ateliers est proposé
  const synchro = !!centraleApi && centraleGarde, nEnvoi = centraleApi && !synchro ? aEnvoyer(tous).length : 0;
  const simsVues = montres.flatMap((n) => essaiDe(n) ?? []);
  const simsEnsemble = !vue.niveau && !!essaiDe("5") && !!essaiDe("4");
  const haut = root.querySelector(".va-main")?.scrollTop ?? 0;
  const choisir = canPickDir();
  root.innerHTML = `
    ${enteteHtml("ateliers")}
    <div class="barre-partie">
      <span class="va-filtre" role="group" aria-label="Niveau affiché">${["", ...niveaux].map((n) => `<button data-niv="${n}" class="${vue.niveau === n ? "on" : ""}" aria-pressed="${vue.niveau === n}">${n ? `${n}e` : "5e et 4e"}</button>`).join("")}</span>
      <span class="va-filtre" role="group" aria-label="Présentation de l'année">${([["h", "⇆ Année", "Toute l'année en ligne, de gauche à droite"], ["v", "⇅ Année", "Toute l'année en colonne, de haut en bas"], ["", "Cartes", "Cartes détaillées, séquence par séquence"]] as const)
        .map(([s, nom, aide]) => { const ici = s ? enAnnee && vue.sens === s : !enAnnee; return `<button data-sens="${s}" class="${ici ? "on" : ""}" aria-pressed="${ici}" title="${aide}" aria-label="${aide}">${nom}</button>`; }).join("")}</span>
      ${simulees().length ? `<span class="va-filtre ga-sim" role="group" aria-label="Classes simulées"><small>Simulées</small>${paireSim().length > 1 ? `<button data-sims class="${simsEnsemble ? "on" : ""}" aria-pressed="${simsEnsemble}" title="Réorganiser les deux classes côte à côte">${paireSim().map(nomSim).join(" et ")}</button>` : ""}${simulees().map((c) => { const n = chiffre(c.niveau || c.nom), ici = vue.niveau === n && essaiDe(n) === c; return `<button data-sim="${esc(c.nom)}" class="${ici ? "on" : ""}" aria-pressed="${ici}" title="Réorganiser les séquences de ${nomSim(c)}">${nomSim(c)}</button>`; }).join("")}</span>` : ""}
      ${simsVues.length ? `<button data-recopier title="${esc(simsVues.map((c) => c.court || c.nom).join(" et "))} : remplace l'ordre d'essai par celui de vos vraies classes, qui ne change pas">Recopier l'ordre ${simsVues.map((c) => `${chiffre(c.niveau || c.nom)}e`).join(" et ")}</button>${annulerCopie ? `<button data-annuler-copie title="Revenir à l'ordre d'essai d'avant la recopie">Annuler la recopie</button>` : ""}` : ""}
      ${cx.fermees ? `<button data-k="rouvrir" class="primary-inline">Rouvrir mes dossiers</button>` : ""}
      ${synchro ? `<button data-k="synchro" class="primary-inline" title="Dans les deux sens : compare vos fichiers Affinity, FicheStudio et les dossiers du Mac, puis montre la liste. Rien ne change avant votre accord.">⇅ Synchroniser</button><button data-k="versmac" title="Plus rapide, sans relire les fichiers Affinity : numéros de dossiers d'après l'ordre de l'année, et copie de ce qui a changé dans FicheStudio">↓ Vers le Mac</button>` : ""}
      ${synchro && choisir ? "" : choisir ? `<button data-k="dossier" title="Tous les ateliers AT_… du dossier et de ses sous-dossiers">Ajouter un dossier…</button><button data-k="fichiers">Ajouter des fichiers…</button>`
        : `<label class="ga-fichier" ${synchro ? "hidden" : ""}>Choisir un dossier…<input type="file" webkitdirectory multiple hidden></label>`}
      ${nEnvoi ? `<button data-k="envoyer" class="primary-inline" title="Copie sur votre Centrale, visible de vous seul, les ateliers qui n'y sont pas encore. Rien n'y est remplacé.">☁ Tout envoyer sur la Centrale (${nEnvoi})</button>` : ""}
      ${nouvelleVersion ? `<button data-k="recharger" class="primary-inline" title="FicheStudio a été mis à jour depuis l'ouverture de cette page">↻ Nouvelle version : recharger</button>` : ""}
      <span class="ps-doc ga-etat" role="status">${esc(cx.message)}</span></div>
    <main class="va-main">
      <div class="ga-tete"><span class="va-legende">${legende(sommes)}</span>
        ${aRelier ? `<span class="muted">${aRelier === 1 ? "1 fichier à relier" : `${aRelier} fichiers à relier`} : « ${synchro ? "Synchroniser" : choisir ? "Ajouter un dossier" : "Choisir un dossier"} », puis le dossier qui contient 4EME et 5EME, pour voir les miniatures et ouvrir les feuilles.</span>` : ""}</div>
      ${enAnnee ? `<p class="an-note">Glissez un atelier pour le déplacer, et le curseur <b>On en est là</b> sur l'atelier en cours : les dates suivent. Les étiquettes roses montrent à quelle feuille distribuée (P1, P2…) chaque classe s'est arrêtée. C'est votre prévision, gardée sur cet ordinateur : elle ne change pas ${centraleAdmin ? `<a href="${esc(centraleAdmin)}?p=calendrier" target="_blank" rel="noopener">le calendrier de la Centrale</a>` : "le calendrier de la Centrale"}, que voient les élèves.</p>` : ""}
      <div class="ga-niveaux ${montres.length > 1 && !(enAnnee && vue.sens === "h") ? "deux" : ""}">${sections}</div>
      ${sansNiveau.length ? `<section class="ga-niveau"><header><h4>Niveau non lu sur les feuilles</h4></header><div class="ga-cartes">${sansNiveau.map((a) => carte(a, false, 0)).join("")}</div></section>` : ""}
    </main>`;
  root.querySelector<HTMLElement>(".va-main")!.scrollTop = haut;

  const clic = (sel: string, f: (el: HTMLElement) => void) => root.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.onclick = () => f(el)));
  const atelierDe = (el: HTMLElement) => parCle.get(el.closest<HTMLElement>("[data-cle]")!.dataset.cle!)!;
  const dire = (m: string) => { root.querySelector(".ga-etat")!.textContent = m; };
  const ouvrir = async (v: Version) => {
    dire(`Ouverture de ${v.fichier}…`);
    if (/\.(pdf|pptx)$/i.test(v.fichier)) {   // FicheStudio ne les lit pas : le PDF s'affiche dans un onglet, le diaporama est téléchargé
      const lien = document.createElement("a");
      try { lien.href = URL.createObjectURL(await v.lire()); } catch (e) { dire(`${v.fichier} : ${(e as Error).message}`); return; }
      if (/\.pdf$/i.test(v.fichier)) lien.target = "_blank"; else lien.download = v.fichier;
      lien.click();
      setTimeout(() => URL.revokeObjectURL(lien.href), 60000);
      dire("");
      return;
    }
    const nom = v.fichier.replace(/\.[^.]+$/, "");
    const i = store.tabs.findIndex((t, k) => (k === store.activeTab ? store.doc : t.doc).name === nom);
    if (i >= 0) { store.switchTab(i); await actualiserOnglet(); }
    else {
      const avant = store.doc;
      try { await ouvrirFichier(await v.lire()); } catch (e) { dire(`${v.fichier} : ${(e as Error).message}`); return; }
      if (store.doc === avant) { dire(`Impossible d'ouvrir ${v.fichier}.`); return; }
    }
    if (!root.isConnected) return;   // une autre partie a été choisie pendant l'ouverture
    aller(v.resume.ancien ? "fichestudio" : "atelier");   // un ancien dessin s'ouvre dans l'éditeur
  };
  brancherEntete(root);
  clic('[data-k="recharger"]', () => location.reload());   // les onglets sont gardés par la sauvegarde automatique
  clic('[data-k="dossier"]', () => void cx.agir(() => ajouterDossier(dire)));
  clic('[data-k="fichiers"]', () => void cx.agir(() => ajouterFichiers(dire)));
  clic('[data-k="envoyer"]', (el) => {
    (el as HTMLButtonElement).disabled = true;
    void cx.agir(async () => {
      const b = await envoyerSurCentrale(aEnvoyer(tous), dire);
      await chargerDocumentsCentrale(dire);
      montrerBilan(b);
    });
  });
  /** Compare après avoir relu les dossiers, montre la liste, puis applique ce que l'enseignant a coché. */
  const comparer = async (relire: () => Promise<unknown>, versMac = false) => {
    await relire();
    await chargerDocumentsCentrale(dire);
    const rien: Examen = { nouveaux: [], modifies: [], renommes: [], autres: [], absents: [], crees: [], aJour: 0 };
    const x = versMac ? rien : await examiner(listerAteliers(), dire);
    dire("Comparaison des dossiers du Mac…");
    montrerSynchro(x, choisir ? await planifier(ordresReels(), dire) : null, versMac, {
      dossier: () => choisirDossier(versMac),
      fichiers: choisir && !versMac ? () => void cx.agir(() => comparer(() => ajouterFichiers(dire))) : null,
      valider: (nouveaux, modifies, renommes, vus, retenus) => {
        // dès le clic : plus tard, Chrome n'afficherait pas sa demande
        const polices = retenus.length ? Promise.race([import("./io/pdfexport").then((m) => m.demanderPolices()), new Promise((r) => setTimeout(r, 30000))]) : null;
        void cx.agir(async () => {
          if (polices) { dire("Polices de l'ordinateur pour les PDF : autorisez-les si Chrome le demande…"); await polices; }
          const b = await envoyerSurCentrale(nouveaux, dire);
          const m = await mettreAJour(modifies, dire);
          await relierRenommes(renommes);
          if (!versMac) await chargerDocumentsCentrale(dire);
          let mac: BilanMac | undefined;
          if (retenus.length) {
            // les documents viennent peut-être de changer ; seuls les dossiers montrés et cochés sont renommés
            const choisis = new Map(retenus.map((l) => [l.id, l])), connus = new Set(vus.map((l) => l.id));
            const lignes = (await planifier(ordresReels(), dire)).lignes.filter((l) => { const v = choisis.get(l.id); return v ? v.de === l.de && v.vers === l.vers : !connus.has(l.id) && l.de === l.vers; });
            mac = await appliquerMac(lignes, dire);
            await chargerSources(dire);
          }
          montrerBilan({ ...b, images: [...b.images, ...m.images], echecs: [...b.echecs, ...m.echecs] }, { maj: m.faits, renommes: renommes.map((p) => p.titre), mac });
        });
      },
    });
  };
  /** Ordre de l'année des vraies classes, même quand l'écran montre l'essai d'une classe simulée. */
  const ordresReels = (): Ordre[] => {
    const l = listerAteliers();
    return ["6", "5", "4", "3"].map((niveau) => {
      const ici = l.filter((a) => a.niveau === niveau), v = vraieClasse(niveau);
      return { niveau, ...(v ? selonCalendrier(ici, calendriers[v.id]) : selonSequences(ici)) };
    });
  };
  const champ = root.querySelector<HTMLInputElement>(".ga-fichier input");
  const choisirDossier = (versMac = false) => { if (champ) champ.click(); else void cx.agir(() => comparer(() => ajouterDossier(dire, "readwrite"), versMac)); };
  clic('[data-k="versmac"]', () => { if (!choisir) fenetre(`<h3>À ouvrir dans Chrome</h3><p>Ce navigateur ne peut pas écrire dans vos dossiers du Mac. Ouvrez la Centrale dans Chrome ou Edge, puis « Mes ateliers » et « ↓ Vers le Mac ».</p><div class="btnrow end"><button data-k="fermer">Fermer</button></div>`); else if (!aDesSources()) choisirDossier(true); else void cx.agir(() => comparer(() => rouvrirSources(dire, autoriser, "readwrite"), true)); });
  clic('[data-k="synchro"]', () => { if (champ || !aDesSources()) choisirDossier(); else void cx.agir(() => comparer(() => rouvrirSources(dire, autoriser, choisir ? "readwrite" : "read"))); });
  /** Remet la version gardée lors de la dernière mise à jour. */
  const revenir = (nom: string) => void cx.agir(async () => { await revenirDocument(nom); await chargerDocumentsCentrale(dire); });
  clic('[data-k="rouvrir"]', () => void cx.agir(() => rouvrirSources(dire, autoriser)));
  if (champ) champ.onchange = () => { const l = [...(champ.files ?? [])], lire = () => ajouterListe(l, dire); if (l.length) void cx.agir(() => (synchro ? comparer(lire) : lire())); };
  clic("[data-niv]", (el) => { vue.niveau = el.dataset.niv!; garderVue(); cx.draw(); });
  clic("[data-sens]", (el) => { const s = el.dataset.sens as Sens | ""; vue.mode = s ? "annee" : "cartes"; if (s) vue.sens = s; garderVue(); cx.draw(); });
  root.querySelectorAll<HTMLSelectElement>("[data-dates]").forEach((s) => (s.onchange = () => { vue.dates[s.closest<HTMLElement>("[data-niveau]")!.dataset.niveau!] = s.value; garderVue(); cx.draw(); }));
  if (enAnnee) brancherAnnee(root, () => { annulerCopie = null; cx.draw(); });
  clic("[data-sims]", () => {
    for (const c of paireSim()) ordres()[chiffre(c.niveau || c.nom)] = `essai:${c.nom}`;
    vue.niveau = ""; garderVue(); cx.draw();
  });
  clic("[data-sim]", (el) => {
    const c = simulees().find((x) => x.nom === el.dataset.sim)!;
    vue.niveau = chiffre(c.niveau || c.nom); ordres()[vue.niveau] = `essai:${c.nom}`; garderVue(); cx.draw();
  });
  clic("[data-recopier]", () => {
    const defaire = simsVues.map((c) => {
      const n = chiffre(c.niveau || c.nom), l = tous.filter((a) => a.niveau === n), v = vraieClasse(n);
      return recopierOrdre(c.nom, n, v ? selonCalendrier(l, calendriers[v.id]) : selonSequences(l));
    });
    annulerCopie = () => { defaire.forEach((f) => f()); annulerCopie = null; cx.draw(); };
    const bilan = simsVues.map((c) => { const v = vraieClasse(chiffre(c.niveau || c.nom)); return `${c.court || c.nom} a repris ${v ? `le calendrier ${v.court || v.nom}` : `l'ordre ${chiffre(c.niveau || c.nom)}e`}`; }).join(" ; ");
    cx.draw(); dire(`Ordre recopié : ${bilan}.`);
  });
  clic("[data-annuler-copie]", () => annulerCopie?.());
  clic("[data-ouvrir]", (el) => { const a = atelierDe(el); if (a.versions.length) void ouvrir(a.versions[0]); else detail(a, ouvrir, revenir); });
  clic("[data-detail]", (el) => detail(atelierDe(el), ouvrir, revenir));
  root.querySelectorAll<HTMLSelectElement>("[data-ordre]").forEach((s) => (s.onchange = () => { ordres()[s.closest<HTMLElement>("[data-niveau]")!.dataset.niveau!] = s.value; garderVue(); cx.draw(); }));

  // ranger : menu « Séquence », ou glisser la carte sur une autre séquence ; les autres ateliers se décalent
  const ranger = (el: HTMLElement, seq: number) => { const a = atelierDe(el); annulerCopie = null; placer(a, seq, tous.filter((x) => x.niveau === a.niveau), essaiDe(a.niveau)?.nom); cx.draw(); };
  root.querySelectorAll<HTMLSelectElement>("select[data-seq]").forEach((s) => (s.onchange = () => ranger(s, +s.value)));
  let glisse: HTMLElement | null = null;
  root.querySelectorAll<HTMLElement>(".ga-carte[draggable]").forEach((c) => {
    c.ondragstart = (e) => { glisse = c; c.classList.add("dragging"); e.dataTransfer!.effectAllowed = "move"; e.dataTransfer!.setData("text/plain", c.dataset.cle!); };
    c.ondragend = () => { glisse = null; c.classList.remove("dragging"); };
  });
  root.querySelectorAll<HTMLElement>("[data-depot]").forEach((z) => {
    const ici = () => glisse && glisse.closest("[data-niveau]") === z.closest("[data-niveau]");
    z.ondragover = (e) => { if (ici()) { e.preventDefault(); z.classList.add("depot"); } };
    z.ondragleave = (e) => { if (!z.contains(e.relatedTarget as Node)) z.classList.remove("depot"); };
    z.ondrop = (e) => {
      if (!ici()) return;
      e.preventDefault();
      ranger(glisse!, +z.dataset.depot!);
    };
  });
  // miniatures, l'une après l'autre
  void (async () => {
    for (const el of root.querySelectorAll<HTMLElement>("[data-mini]")) {
      const url = await miniatureDe(parCle.get(el.dataset.mini!)!);
      if (!el.isConnected) return;
      if (url) el.innerHTML = `<img src="${url}" alt="">`;
    }
  })();
}

/** Fenêtre au-dessus de l'écran ; Échap la ferme. */
function fenetre(html: string): HTMLElement {
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="modal-card ga-detail">${html}</div>`;
  document.body.appendChild(box);
  box.onkeydown = (e) => { if (e.key === "Escape") box.remove(); };
  const fermer = box.querySelector<HTMLElement>('[data-k="fermer"]')!;
  fermer.onclick = () => box.remove();
  fermer.focus();
  return box;
}
const s1 = (n: number) => (n > 1 ? "s" : "");
const liste = (l: string[], n = 6) => `${l.slice(0, n).map(esc).join(", ")}${l.length > n ? ` et ${l.length - n} autre${s1(l.length - n)}` : ""}`;

/** Compte rendu : ce qui est parti, ce qui a été mis à jour, ce qui manque. */
function montrerBilan(b: Bilan, s?: { maj: string[]; renommes: string[]; mac?: BilanMac }) {
  const bloc = (titre: string, l: string[]) => (l.length ? `<h4>${titre}</h4><ul class="ga-bilan">${l.map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
  const mac = s?.mac, faits = new Set([...b.envoyes, ...(s?.maj ?? []), ...(s?.renommes ?? []), ...(mac?.faits ?? [])]).size;
  fenetre(`<h3>${faits ? `${nb(faits, "atelier")} ${s ? `synchronisé${s1(faits)}` : "sur la Centrale"}${b.octets ? ` <small>${Math.max(1, Math.round(b.octets / 1048576))} Mo envoyés</small>` : ""}` : s ? "Aucun atelier synchronisé" : "Aucun nouvel atelier envoyé"}</h3>
    ${bloc("Échecs, rien n'a changé pour ces ateliers", b.echecs.map((e) => `${esc(e.titre)} : ${esc(e.erreur)}`))}
    ${bloc("Sur le Mac, à refaire", (mac?.refus ?? []).map((e) => `${esc(e.titre)} : ${esc(e.erreur)}`))}
    ${bloc("À savoir", (mac?.alertes ?? []).map(esc))}
    ${bloc("Images introuvables dans vos dossiers", b.images.map((i) => `${esc(i.titre)} : ${liste(i.noms, 5)}`))}
    ${b.images.length ? `<p class="hint">Pour les ajouter : ouvrez l'atelier, bouton « Images… », puis « Enregistrer ».</p>` : ""}
    ${bloc("Déjà sur la Centrale, gardés tels quels", b.gardes.map(esc))}
    ${bloc("Envoyés", b.envoyes.map(esc))}${s ? bloc(mac ? "Mis à jour dans FicheStudio" : "Mis à jour", s.maj.map(esc)) + bloc("Rangés sur le Mac", (mac?.faits ?? []).map(esc)) + bloc("Nouveau nom de fichier retenu", s.renommes.map(esc)) : ""}
    <div class="btnrow end"><button data-k="fermer">Fermer</button></div>`);
}

/** Accès au dossier pas encore accordé : la demande de Chrome est peut-être affichée, sinon on choisit le dossier. */
function autoriser(nom: string, choisir: () => Promise<void>): Secours {
  const box = fenetre(`<h3>Lire « ${esc(nom)} »</h3>
    <p>Chrome demande l'accès une fois par visite. Si sa demande est affichée, cliquez sur « Autoriser ». Sinon, choisissez « ${esc(nom)} » ici.</p><p class="ga-err" hidden></p>
    <div class="btnrow end"><button data-k="fermer">Annuler</button><button data-k="choisir" class="primary-inline">Choisir « ${esc(nom)} »…</button></div>`);
  let finir: (ok: boolean) => void = () => {};
  const choisi = new Promise<boolean>((r) => { finir = r; });
  box.querySelector<HTMLElement>('[data-k="fermer"]')!.onclick = () => finir(false);
  box.onkeydown = (e) => { if (e.key === "Escape") finir(false); };
  const b = box.querySelector<HTMLButtonElement>('[data-k="choisir"]')!;
  b.focus();
  b.onclick = async () => {
    b.disabled = true;
    try { await choisir(); finir(true); } catch (e) {
      b.disabled = false;   // choix annulé : la fenêtre reste
      if ((e as Error).name !== "AbortError") { const p = box.querySelector<HTMLElement>(".ga-err")!; p.hidden = false; p.textContent = (e as Error).message; }
    }
  };
  return { choisi, fermer: () => box.remove() };
}

interface Actions { dossier: () => void; fichiers: (() => void) | null; valider: (n: Atelier[], m: MiseAJour[], r: Examen["renommes"], vus: Ligne[], retenus: Ligne[]) => void }
/** Tout ce qui diffère entre les dossiers et FicheStudio, avec une seule confirmation. */
function montrerSynchro(x: Examen, mac: Plan | null, versMac: boolean, act: Actions) {
  const quand = (t: number) => new Date(t).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const titre = (t: string, n: number) => `<h4>${t} <small>${n}</small></h4>`;
  const effet = (m: MiseAJour, e: Effet) => {
    const dec = e.decalages.map((d) => `${esc(d.classe)}, ${esc(d.feuille)}, étape ${d.fait} / ${d.total} : ${d.nouveau === null ? "la feuille n'existe plus" : d.nouveau === d.total ? "les étapes changent" : `${nb(d.nouveau, "étape")} maintenant`}`);
    return [
      e.separees ? `Fiches empilées en calques : ${nb(e.separees, "feuille")} séparées, pour les montrer toutes en présentation` : "",
      e.renommees.length ? `${nb(e.renommees.length, "feuille")} à renommer comme dans Affinity : ${esc(e.renommees.slice(0, 3).join(", "))}${e.renommees.length > 3 ? "…" : ""}` : "",
      e.feuilles.length ? `Feuilles changées : ${liste(e.feuilles)}` : "", m.images.length ? `Images changées : ${liste(m.images)}` : "", e.nouvelles.length ? `Nouvelles feuilles : ${liste(e.nouvelles)}` : "",
      e.absentes.length ? `Plus dans le fichier Affinity, gardées ici : ${liste(e.absentes)}` : "", e.sansFeuille.length ? `Dans le fichier Affinity, sans feuille ici : ${liste(e.sansFeuille)}` : "",
      e.kept ? `${nb(e.kept, "ajout")} fait${s1(e.kept)} dans FicheStudio : gardé${s1(e.kept)}` : "",
    ].filter(Boolean).map((q) => `<small class="ligne">${q}</small>`).join("")
      + (dec.length ? `<small class="ligne alerte">Correction commencée : la reprise se décalerait (${dec.slice(0, 4).join(" ; ")}${dec.length > 4 ? ` ; et ${dec.length - 4} autre${s1(dec.length - 4)}` : ""}).</small>` : "");
  };
  const modifie = (m: MiseAJour, i: number) => {
    const non = m.erreur ? `Illisible : ${m.erreur}` : m.ouvert ? "Ouvert dans un onglet, avec un autre contenu que sur la Centrale : enregistrez-le ou fermez-le, puis recommencez." : "";
    return `<li data-m="${i}"><label><input type="checkbox" ${non ? "disabled" : m.effets.fichestudio.decalages.length ? "" : "checked"}><b>${esc(m.paire.titre)}</b> <small>${esc(m.paire.niveau)}e · ${esc(m.paire.af!.fichier)}, enregistré le ${quand(m.paire.af!.modifie)}</small></label>
      ${m.paire.renomme ? `<small class="ligne">Fichier renommé : le document garde le nom ${esc(m.paire.doc.nom)}</small>` : ""}${non ? `<small class="ligne alerte">${esc(non)}</small>` : ""}
      ${m.conflits.length ? `<small class="ligne alerte">Retouché dans FicheStudio, et différent dans Affinity : ${liste(m.conflits)}</small>
        <label class="ligne">Pour ${m.conflits.length > 1 ? "ces fiches" : "cette fiche"} <select><option value="fichestudio">garder celle${s1(m.conflits.length)} de FicheStudio</option><option value="affinity">prendre celle${s1(m.conflits.length)} d'Affinity</option></select></label>` : ""}
      <div data-effet>${effet(m, m.effets.fichestudio)}</div></li>`;
  };
  const lignes = mac?.ecriture ? mac.lignes : [];
  const ligneMac = (l: Ligne, i: number) => `<li data-l="${i}"><label><input type="checkbox" checked><b>${esc(l.titre)}</b> <small>${esc(l.niveau)}e</small></label>${[
    !l.de ? `Nouveau dossier : ${esc(l.vers)}` : l.de !== l.vers ? `${esc(l.de)} → <b>${esc(l.vers)}</b>` : `Dossier ${esc(l.de)}${l.lie ? " : numéro gardé, des fichiers Affinity y cherchent leurs images" : ""}`,
    l.af.length ? `Dans VO : ${liste(l.af.map((f) => f.nom))}` : "",
    l.docs.length ? `Dans V${l.version} : ${liste(l.docs.map((d) => d.nom))}, avec les PDF élève et corrigé` : "",
  ].filter(Boolean).map((q) => `<small class="ligne">${q}</small>`).join("")}</li>`;
  const sectionMac = !mac ? "" : !mac.niveaux.length ? `<p class="hint">Dossiers du Mac : reliez celui qui contient 4EME et 5EME pour qu'ils soient rangés aussi.</p>`
    : !mac.ecriture ? `<p class="hint">Dossiers du Mac : Chrome n'a que le droit de les lire. Recommencez et choisissez « Autoriser les modifications » pour les ranger.</p>`
    : lignes.length ? titre("De FicheStudio vers le Mac", lignes.length) + `<p class="hint">Vos numéros de dossiers sont gardés ; ils ne changent que si l'ordre de l'année a changé. VO garde vos fichiers Affinity d'origine ; chaque changement dans FicheStudio ajoute une version (V1, V2…), la plus haute est l'actuelle. Rien n'est écrasé ni supprimé. Fermez d'abord Affinity.</p><ul class="ga-maj">${lignes.map(ligneMac).join("")}</ul>`
    : `<p class="hint">Dossiers du Mac à jour.</p>`;
  const n = x.nouveaux.length + x.modifies.length + x.renommes.length + lignes.length;
  const box = fenetre(`<h3>${n ? "Synchroniser" : "Tout est à jour"}</h3>
    ${versMac ? "" : `<p class="hint">Du Mac vers FicheStudio : le contenu de vos fichiers Affinity n'est jamais modifié.${n ? " Rien n'est supprimé, l'avancement des classes n'est pas touché, et la version remplacée reste sur la Centrale." : ""}</p>`}
    ${x.modifies.length ? titre("Modifiés", x.modifies.length) + `<ul class="ga-maj">${x.modifies.map(modifie).join("")}</ul>` : ""}
    ${x.nouveaux.length ? titre("Nouveaux", x.nouveaux.length) + `<ul class="ga-maj">${x.nouveaux.map((a, i) => `<li data-n="${i}"><label><input type="checkbox" checked><b>${esc(a.titre)}</b> <small>${esc(a.niveau)}e · ${esc(a.versions[0].fichier)}</small></label></li>`).join("")}</ul>` : ""}
    ${x.renommes.length ? titre("Fichiers renommés, contenu identique", x.renommes.length) + `<ul class="ga-maj">${x.renommes.map((p, i) => `<li data-r="${i}"><label><input type="checkbox" checked><b>${esc(p.titre)}</b> <small>${esc(p.doc.nom)} s'appelle maintenant ${esc(p.af!.fichier)}</small></label></li>`).join("")}</ul>` : ""}
    ${x.autres.length ? titre("Fichier plus récent sous un autre nom", x.autres.length) + `<ul class="ga-bilan">${x.autres.map((p) => `<li>${esc(p.titre)} : ${esc(p.autre!.fichier)} est plus récent que ${esc(p.af!.fichier)}, qui est suivi. Pour changer, retirez l'ancien du dossier.</li>`).join("")}</ul>` : ""}
    ${x.absents.length ? titre("Sans fichier dans les dossiers reliés, gardés tels quels", x.absents.length) + `<ul class="ga-bilan">${x.absents.map((p) => `<li>${esc(p.titre)} <small>${esc(p.niveau)}e · ${esc(p.doc.nom)}</small></li>`).join("")}</ul>` : ""}
    ${x.crees.length ? titre("Créés dans FicheStudio, gardés tels quels", x.crees.length) + `<ul class="ga-bilan">${x.crees.map((p) => `<li>${esc(p.titre)} <small>${esc(p.niveau)}e</small></li>`).join("")}</ul>` : ""}
    ${sectionMac}
    <p>${versMac ? (mac?.aJour ? `${nb(mac.aJour, "atelier")} à jour sur le Mac.` : "") : x.aJour ? `${nb(x.aJour, "atelier")} à jour.` : ""} <span class="muted">Un atelier manque ? Reliez son dossier${act.fichiers ? ", ou ses fichiers (le navigateur refuse le Bureau entier)" : ""}.</span></p>
    <div class="btnrow end"><button data-k="dossier">Ajouter un dossier…</button>${act.fichiers ? `<button data-k="fichiers">Ajouter des fichiers…</button>` : ""}<span class="spacer"></span><button data-k="fermer">${n ? "Annuler" : "Fermer"}</button>${n ? `<button data-k="valider" class="primary-inline"></button>` : ""}</div>`);
  const coches = (cle: string) => [...box.querySelectorAll<HTMLElement>(`[data-${cle}]`)].filter((li) => li.querySelector("input")!.checked).map((li) => +li.dataset[cle]!);
  const ok = box.querySelector<HTMLButtonElement>('[data-k="valider"]');
  const compter = () => { if (ok) { const t = box.querySelectorAll("li input:checked").length; ok.textContent = `Synchroniser (${t})`; ok.disabled = !t; } };
  box.querySelectorAll<HTMLInputElement>("li input").forEach((c) => (c.onchange = compter));
  box.querySelectorAll<HTMLSelectElement>("li select").forEach((s) => (s.onchange = () => {
    const li = s.closest<HTMLElement>("li")!, m = x.modifies[+li.dataset.m!], e = m.effets[m.choix = s.value as MiseAJour["choix"]], c = li.querySelector("input")!;
    li.querySelector("[data-effet]")!.innerHTML = effet(m, e);
    if (e.decalages.length && c.checked) { c.checked = false; compter(); }   // à cocher en connaissance de cause
  }));
  compter();
  const bouton = (k: string, f: () => void) => { const b = box.querySelector<HTMLElement>(`[data-k="${k}"]`); if (b) b.onclick = () => { box.remove(); f(); }; };
  bouton("dossier", act.dossier);
  if (act.fichiers) bouton("fichiers", act.fichiers);
  if (ok) ok.onclick = () => { const v = [coches("n").map((i) => x.nouveaux[i]), coches("m").map((i) => x.modifies[i]), coches("r").map((i) => x.renommes[i]), lignes, coches("l").map((i) => lignes[i])] as const; box.remove(); act.valider(...v); };
}

/** Résumé d'un atelier : objectif, parties, et ses versions à ouvrir. */
function detail(a: Atelier, ouvrir: (v: Version) => Promise<void>, revenir: (nom: string) => void) {
  const gardee = versionGardee(a);
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="modal-card ga-detail"><h3>${esc(a.titre)} <small>${esc(a.niveau)}e</small></h3>
    ${a.objectif ? `<p>${esc(a.objectif)}</p>` : ""}
    ${a.suite ? `<p>Nouvelle version : ${esc(a.suite)}.</p>` : ""}<ul>${a.parties.map((p) => `<li><b>${esc(p.titre)}</b>${bande(pleins(p.n))}</li>`).join("")}</ul>
    ${a.versions.length ? `<h4>Fichiers</h4><ul class="va-liste">${a.versions.map((v, i) => `<li><button data-v="${i}">${esc(v.fichier)}<small>${esc(v.chemin)} · ${new Date(v.modifie).toLocaleDateString("fr-FR")}${v.resume.ancien ? "" : ` · ${nb(v.etapes, "étape")}`}</small></button></li>`).join("")}</ul>`
      : `<p class="hint">Fichier : ${esc(a.fichier)}. Pour l'ouvrir d'ici, ajoutez son dossier dans « Mes ateliers ».</p>`}
    ${gardee ? `<p class="hint">La version d'avant la dernière mise à jour est gardée sur la Centrale. Les deux versions sont échangées : vous pourrez revenir en arrière.</p>` : ""}
    <div class="btnrow end">${gardee ? `<button data-k="revenir">Remettre la version d'avant</button>` : ""}<button data-k="fermer">Fermer</button></div></div>`;
  document.body.appendChild(box);
  const rv = box.querySelector<HTMLElement>('[data-k="revenir"]');
  if (rv) rv.onclick = () => {
    if (store.allDocs().docs.some((d) => nomDocumentCentrale(d.name) === gardee!.nom)) { rv.closest(".modal-card")!.querySelector(".hint:last-of-type")!.textContent = "Cet atelier est ouvert dans un onglet : fermez-le d'abord, sinon un enregistrement remettrait l'autre version."; return; }
    box.remove(); revenir(gardee!.nom);
  };
  box.onclick = (e) => { if (e.target === box) box.remove(); };
  box.onkeydown = (e) => { if (e.key === "Escape") box.remove(); };
  const fermer = box.querySelector<HTMLElement>('[data-k="fermer"]')!;
  fermer.onclick = () => box.remove();
  fermer.focus();
  box.querySelectorAll<HTMLElement>("[data-v]").forEach((b) => (b.onclick = () => { box.remove(); void ouvrir(a.versions[+b.dataset.v!]); }));
}

// Panneau « Exercice » : l'exercice sur ordinateur de la feuille (NetSim, TechnoStudio, Établi 3D) ouvert à droite de la
// fiche, dans les quatre parties et pendant la présentation. L'écran est partagé en deux, la séparation se déplace.
import { store } from "./store";
import type { ExerciceOrdi } from "./model";
import type { Feuille } from "./etapes";
import { adresseExo, appsCitees, catalogueExos, chargerExos, choisirEleve, choisirPour, estChoisi, exoDeCle, exosDe, feuilleDePage, lireEleves, memeExo, NOMS, type EleveEssai } from "./exos";
import { LOGOS } from "./exercices";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
export const ICONE_EXO = "M3.5 5h17v14h-17z M12 5v14 M14.8 10l2.2 2-2.2 2";

const K_PART = "fichestudio.exoPart";
let part = 0.5;   // part de l'écran donnée à l'exercice
try { part = Number(localStorage.getItem(K_PART)) || 0.5; } catch { /* stockage indisponible */ }

let root: HTMLElement | null = null;
let montre: ExerciceOrdi | null = null;
let pour = "";                  // feuille pour laquelle il a été ouvert
let choix = false;              // liste de tous les exercices affichée
let erreur = "";
let eleves: EleveEssai[] = [], eleve = 0;   // élèves de test, et celui avec qui les exercices s'ouvrent
let presentee: number | null = null;
let imposee: Feuille | null = null;   // feuille demandée depuis la vue de l'atelier
/** Exercices déjà ouverts : on y revient sans perdre ce qui est fait dedans. Trois au plus (mémoire). */
const cadres = new Map<string, HTMLIFrameElement>();
const cleDe = (e: ExerciceOrdi) => `${e.app}|${e.activite || e.atelier}`;

const feuille = () => imposee ?? feuilleDePage(presentee ?? store.pageIndex);
export const exoOuvert = () => !!root;

// ------------------------------------------------------------------ partage de l'écran

function largeur() {
  const html = document.documentElement, w = root ? Math.round(Math.max(320, Math.min(innerWidth - 340, innerWidth * part))) : 0;
  html.style.setProperty("--exo-w", `${w}px`);
  html.classList.toggle("exo-ouvert", !!root);
  // à gauche, il ne reste plus assez de place pour les panneaux de l'éditeur et la barre entière
  html.classList.toggle("exo-etroit", !!root && innerWidth - w < 1000);
}
window.addEventListener("resize", largeur);
/** La fiche se recadre dans la place qui lui reste (éditeur et présentation écoutent « resize »). */
function recadrer() {
  largeur();
  window.dispatchEvent(new Event("resize"));
  document.dispatchEvent(new CustomEvent("cadrer"));
}

// Les raccourcis de l'éditeur et de la présentation (espace, flèches, Suppr) ne doivent rien faire quand on tape dans le
// panneau : écouteur posé au chargement, donc avant les leurs.
for (const t of ["keydown", "keyup"] as const) window.addEventListener(t, (e) => {
  if (!root?.contains(e.target as Node)) return;
  e.stopImmediatePropagation();
  if (t === "keydown" && e.key === "Escape" && choix && montre) { choix = false; dessiner(); }
}, true);

// ------------------------------------------------------------------ ouverture

export function fermerExo() {
  if (!root) return;
  root.remove(); root = null;
  cadres.clear(); montre = null; choix = false; erreur = ""; imposee = null;
  recadrer(); marquer();
}
/** Ouvre le panneau, sur l'exercice donné ou sur le premier de la feuille. */
export function ouvrirExo(e?: ExerciceOrdi | null, f?: Feuille) {
  imposee = f ?? null;
  if (!root) {
    root = document.createElement("aside");
    root.id = "exo";
    root.setAttribute("aria-label", "Exercice sur ordinateur");
    root.innerHTML = `<div class="exo-sep" title="Glisser pour partager l'écran autrement · double-clic : moitié-moitié"></div><header></header><div class="exo-corps"><div class="exo-info"></div></div>`;
    document.body.appendChild(root);
    brancherSeparation(root.querySelector(".exo-sep")!);
    recadrer(); marquer();
    void lireEleves().then((d) => { eleves = d.eleves; eleve = d.choisi; dessiner(); });
  }
  choix = false;
  if (e) montrer(e); else suivre();
  chargerExos().then(() => { if (erreur) { erreur = ""; suivre(); } }, (x: Error) => { erreur = `${x.message}.`; dessiner(); });
}
export const basculerExo = () => (root ? fermerExo() : ouvrirExo());

const reperer = () => `${store.doc.name}/${feuille()?.nom ?? ""}`;
/** La feuille affichée a changé, ou le catalogue est arrivé : l'exercice suit, sauf si celui qui est ouvert va encore.
 *  Sur la même feuille, un exercice choisi à la main reste. */
function suivre() {
  if (!root) return;
  const l = exosDe(feuille());
  if (l.length && !(montre && pour === reperer()) && !l.some((x) => memeExo(x, montre)) && !choix) montrer(l[0]); else dessiner();
}
/** Présentation : la feuille projetée (null : présentation quittée). */
export function suivrePage(i: number | null) { presentee = i; imposee = null; suivre(); }

function montrer(e: ExerciceOrdi) {
  montre = e; pour = reperer(); choix = false; erreur = "";
  if (!cadres.has(cleDe(e))) void charger(e);
  dessiner();
}
/** Change l'élève de test : tous les exercices ouverts l'étaient avec l'autre, ils repartent avec celui-ci. */
async function changerEleve(id: number) {
  try { await choisirEleve(id); } catch (x) { erreur = `${(x as Error).message}.`; dessiner(); return; }
  eleve = id; erreur = "";
  if (!root) return;
  cadres.forEach((c) => c.remove()); cadres.clear();
  if (montre) void charger(montre);
  dessiner();
}
async function charger(e: ExerciceOrdi) {
  const k = cleDe(e), cadre = document.createElement("iframe");
  cadre.title = `${NOMS[e.app] ?? e.app} : ${e.titre}`;
  cadre.allow = "fullscreen; serial; usb; hid; bluetooth; clipboard-read; clipboard-write";   // cartes et robots de TechnoStudio
  cadres.get(k)?.remove();
  cadres.delete(k);
  cadres.set(k, cadre);
  const trop = [...cadres.keys()].filter((x) => x !== k);
  for (const x of trop.slice(0, Math.max(0, trop.length - 2))) { cadres.get(x)!.remove(); cadres.delete(x); }
  root!.querySelector(".exo-corps")!.append(cadre);
  try {
    const url = await adresseExo(e);
    if (cadres.get(k) === cadre) cadre.src = url;
  } catch (x) {
    if (cadres.get(k) !== cadre) return;
    cadre.remove(); cadres.delete(k);
    if (memeExo(montre, e)) { erreur = `${(x as Error).message}.`; dessiner(); }
  }
}

// ------------------------------------------------------------------ rendu

const logo = (app: string) => `<span class="exo-logo">${LOGOS[app] ?? svg("M4 5h16v11H4z M9.5 20h5 M12 16v4")}</span>`;

function dessiner() {
  if (!root) return;
  const f = feuille(), deFeuille = exosDe(f), horsFeuille = montre && !deFeuille.some((x) => memeExo(x, montre));
  const onglets = horsFeuille ? [...deFeuille, montre!] : deFeuille;
  const garde = !!(f && montre && estChoisi(f, montre)), liste = choix || (!montre && !erreur);
  root.querySelector("header")!.innerHTML = `<div class="exo-onglets">${onglets.map((e, i) =>
    `<button data-i="${i}" class="${!liste && memeExo(e, montre) ? "on" : ""}" title="${esc(`${NOMS[e.app] ?? e.app} : ${e.titre}`)}">${logo(e.app)}<span>${esc(e.titre)}</span></button>`).join("")}
      <button data-k="choix" class="${liste ? "on" : ""}" title="Tous les exercices de NetSim, TechnoStudio et Établi 3D">${svg("M5 7h14 M5 12h14 M5 17h14")}<span>${onglets.length ? "Autre…" : "Choisir…"}</span></button></div>
    <div class="exo-outils">
      ${eleves.length ? `<label class="exo-eleve" title="Élève de test avec qui les exercices s'ouvrent ; votre choix est retenu">${svg("M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M5 20c.6-4 3.4-6 7-6s6.4 2 7 6")}<select aria-label="Élève de test">${[...new Set(eleves.map((x) => x.classe))].map((c) =>
        `<optgroup label="${esc(c)}">${eleves.filter((x) => x.classe === c).map((x) => `<option value="${x.id}" ${x.id === eleve ? "selected" : ""}>${esc(x.nom)}</option>`).join("")}</optgroup>`).join("")}</select></label>` : ""}
      ${montre && f && (garde || horsFeuille) ? `<button data-k="garder" class="${garde ? "on" : ""}" aria-pressed="${garde}" title="${garde ? `Gardé avec la feuille ${esc(f.nom)} : cliquer pour le retirer` : `Garder cet exercice avec la feuille ${esc(f.nom)} : il sera proposé à chaque fois`}">${svg("M8 4h8l-1 6 3 3H6l3-3z M12 13v7")}</button>` : ""}
      ${montre ? `<button data-k="recharger" title="Recommencer l'exercice (recharger)">${svg("M19 12a7 7 0 1 1-2.2-5.1 M19 4v4h-4")}</button>
      <button data-k="onglet" title="Ouvrir dans un nouvel onglet">${svg("M13 5h6v6 M19 5l-9 9 M10 6H5v13h13v-5")}</button>` : ""}
      <button data-k="fermer" title="Fermer le panneau">${svg("M6 6l12 12 M18 6 6 18")}</button></div>`;
  for (const [k, c] of cadres) c.hidden = liste || !!erreur || !montre || k !== cleDe(montre);
  const info = root.querySelector<HTMLElement>(".exo-info")!;
  info.hidden = !liste && !erreur;
  info.innerHTML = erreur ? `<p class="exo-err" role="alert">${esc(erreur)}</p><p><button data-k="reessayer">Réessayer</button></p>` : liste ? listeHtml(f, deFeuille.length) : "";
  const on = (sel: string, g: (el: HTMLElement) => void) => root!.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.onclick = () => g(el)));
  on("[data-i]", (el) => montrer(onglets[+el.dataset.i!]));
  on('[data-k="choix"]', () => { choix = !liste || !montre; erreur = ""; dessiner(); root?.querySelector<HTMLElement>(".exo-cherche")?.focus(); });
  on('[data-k="garder"]', () => { choisirPour(f!, montre!, !garde); dessiner(); });
  on('[data-k="recharger"]', () => { void charger(montre!); dessiner(); });
  on('[data-k="onglet"]', () => {
    const w = window.open("", "_blank");   // ouvert pendant le clic, sinon le navigateur le bloque
    adresseExo(montre!).then((u) => { if (w) w.location.href = u; }, (x: Error) => { w?.close(); erreur = `${x.message}.`; dessiner(); });
  });
  const sel = root.querySelector<HTMLSelectElement>(".exo-eleve select");
  if (sel) sel.onchange = () => void changerEleve(+sel.value);
  on('[data-k="fermer"]', fermerExo);
  on('[data-k="reessayer"]', () => { const e = montre; erreur = ""; if (e) montrer(e); else ouvrirExo(null, imposee ?? undefined); });
  if (liste && !erreur) brancherListe();
}

/** Tous les exercices, par application : celle citée sur la feuille d'abord. */
function listeHtml(f: Feuille | null, trouves: number): string {
  const l = catalogueExos();
  if (!l.length) return `<p class="exo-vide">Lecture des exercices…</p>`;
  const citees = f ? appsCitees(f) : [], rang = (a: string) => (citees.includes(a) ? 0 : 1);
  const apps = [...new Set(l.map((a) => a.app))].filter((a) => NOMS[a]).sort((a, b) => rang(a) - rang(b));
  const ligne = (app: string, atelier: string, activite: string, titre: string, niveau = "") =>
    `<li data-t="${esc(titre.toLowerCase())}"><button data-exo="${esc(JSON.stringify({ app, atelier, activite, titre }))}">${esc(titre)}${niveau ? ` <small>${esc(niveau)}</small>` : ""}</button></li>`;
  return `${trouves ? "" : `<p class="exo-vide">${f ? `Aucun exercice sur ordinateur n'est nommé sur la feuille <b>${esc(f.nom)}</b>.` : ""} Choisissez-en un ; l'épingle le garde ensuite avec la feuille.</p>`}
    <input class="exo-cherche" type="search" placeholder="Chercher un exercice" aria-label="Chercher un exercice">
    ${apps.map((app) => `<section><h4>${logo(app)}${esc(NOMS[app])}</h4><ul>${l.filter((a) => a.app === app).map((a) =>
      // un atelier TechnoStudio s'ouvre à la feuille voulue ; les exercices de NetSim sont déjà dans la liste un par un
      ligne(app, a.id, "", a.titre, a.niveau) + (app === "technostudio" && a.activites.length > 1 ? a.activites.map((x) => ligne(app, a.id, x.id, x.titre).replace("<li ", `<li class="sous" data-de="${esc(a.titre.toLowerCase())}" `)).join("") : "")).join("")}</ul></section>`).join("")}`;
}
function brancherListe() {
  root!.querySelectorAll<HTMLElement>("[data-exo]").forEach((b) => (b.onclick = () => montrer(JSON.parse(b.dataset.exo!) as ExerciceOrdi)));
  const q = root!.querySelector<HTMLInputElement>(".exo-cherche");
  if (q) q.oninput = () => {
    const t = q.value.trim().toLowerCase();
    root!.querySelectorAll<HTMLElement>(".exo-info section").forEach((s) => {
      s.querySelectorAll<HTMLElement>("li").forEach((li) => (li.hidden = !`${li.dataset.t} ${li.dataset.de ?? ""}`.includes(t)));
      s.hidden = !s.querySelector("li:not([hidden])");
    });
  };
}

function brancherSeparation(sep: HTMLElement) {
  const regler = (p: number) => { part = Math.max(0.2, Math.min(0.8, p)); largeur(); };
  const fin = () => { try { localStorage.setItem(K_PART, String(part)); } catch { /* stockage indisponible */ } recadrer(); };
  sep.onpointerdown = (e) => {
    e.preventDefault();
    sep.setPointerCapture(e.pointerId);
    document.documentElement.classList.add("exo-glisse");   // l'exercice ne prend plus la souris pendant le geste
    sep.onpointermove = (ev) => regler(1 - ev.clientX / innerWidth);
    sep.onpointerup = sep.onpointercancel = () => { sep.onpointermove = null; document.documentElement.classList.remove("exo-glisse"); fin(); };
  };
  sep.ondblclick = () => { regler(0.5); fin(); };
}

// ------------------------------------------------------------------ bouton des barres

export const boutonExoHtml = () => `<button class="exo-b ${root ? "on" : ""}" data-k="exo" aria-pressed="${!!root}" title="Ouvrir l'exercice sur ordinateur de la feuille à côté de la fiche (NetSim, TechnoStudio, Établi 3D)">${svg(ICONE_EXO)}<span>Exercice</span></button>`;
/** La page a un exercice : point sur le bouton. */
export const aExo = (page: number) => exosDe(feuilleDePage(page)).length > 0;
function marquer() {
  document.querySelectorAll<HTMLElement>('[data-k="exo"]').forEach((b) => { b.classList.toggle("on", !!root); b.setAttribute("aria-pressed", String(!!root)); });
  document.dispatchEvent(new CustomEvent("exo-panneau"));   // barre de la présentation
}
/** Point sur le bouton de l'éditeur quand la feuille affichée a un exercice. */
function pointer() {
  const b = document.querySelector<HTMLElement>('#topbar [data-k="exo"]');
  if (b && catalogueExos().length) b.classList.toggle("a-exo", aExo(store.pageIndex));
}

export function initExo() {
  const surClic = (cible: Element): boolean => {
    if (cible.closest('[data-k="exo"]')) { basculerExo(); return true; }
    const c = cible.closest<HTMLElement>("[data-exocle]")?.dataset.exocle;   // carte d'un exercice, dans Présentation
    if (c) chargerExos().catch(() => {}).then(() => ouvrirExo(exoDeCle(c)));
    return !!c;
  };
  document.addEventListener("click", (e) => { if (e.target instanceof Element) surClic(e.target); });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.matches('li[data-exocle]')) { e.preventDefault(); surClic(e.target); }
  });
  document.addEventListener("exos", () => { pointer(); suivre(); });
  let attente = 0;
  store.on((why) => {
    if (why === "selection" || why === "live" || why === "tabs") return;
    if (why === "doc") imposee = null;
    clearTimeout(attente);
    attente = window.setTimeout(() => { if (presentee !== null) return; if (imposee && why === "page") imposee = null; pointer(); suivre(); }, 400);
  });
}

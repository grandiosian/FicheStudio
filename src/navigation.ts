// Navigation entre les quatre parties : une seule barre, au centre et à la même place partout. « Mes ateliers » sert à
// choisir ; Atelier, FicheStudio et Présentation montrent le document ouvert. L'éditeur est toujours dessous : les autres
// parties sont des écrans posés dessus, un seul à la fois.
import { saveLocal, store } from "./store";
import { accueilCentrale, centraleAdmin } from "./centrale";

export type Partie = "ateliers" | "atelier" | "fichestudio" | "presentation";

const PARTIES: { id: Partie; nom: string; aide: string; icone: string }[] = [
  { id: "ateliers", nom: "Mes ateliers", aide: "Tous les ateliers de 5e et de 4e, dans l'ordre de l'année : choisir celui à ouvrir", icone: "M4 5h4v4H4z M4 15h4v4H4z M11 7h9 M11 17h9" },
  { id: "atelier", nom: "Atelier", aide: "L'atelier ouvert d'un coup d'œil : séances, étapes papier et PC, version numérique", icone: "M4 5h7v6H4z M13 5h7v6h-7z M4 13h7v6H4z M13 13h7v6h-7z" },
  { id: "fichestudio", nom: "FicheStudio", aide: "Créer et modifier les fiches de l'atelier ouvert (Échap)", icone: "M4 20l4-1L19 8l-3-3L5 16z M14 7l3 3" },
  { id: "presentation", nom: "Présentation", aide: "Présenter et corriger l'atelier ouvert en classe (F5 : présenter tout de suite)", icone: "M8 5.5v13l10.5-6.5z" },
];
const dessin = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ------------------------------------------------------------------ partie affichée

let ici: Partie = "fichestudio";
let fermer: (() => void) | null = null;
export const partie = () => ici;

let ouvreurs: Partial<Record<Partie, () => void>> = {}, avantDePartir = () => {};
/** `avant` : à faire avant de changer de partie (terminer la saisie d'un texte). */
export function initNavigation(o: typeof ouvreurs, avant: () => void) { ouvreurs = o; avantDePartir = avant; }

export function aller(p: Partie) {
  if (p === ici) return;
  avantDePartir();
  if (p === "fichestudio") fermer?.(); else ouvreurs[p]?.();
}
/** Une partie s'affiche : celle d'avant est fermée. `close` doit appeler `sortir`. */
export function entrer(p: Partie, close: () => void) {
  fermer?.();
  ici = p; fermer = close;
}
export function sortir() { ici = "fichestudio"; fermer = null; }

// ------------------------------------------------------------------ barre du haut

export const partiesHtml = (p: Partie) => `<nav class="parties" aria-label="Parties">${PARTIES.map((x) =>
  `<button data-partie="${x.id}" title="${x.aide}" aria-label="${x.nom}" ${x.id === p ? `class="ici" aria-current="page"` : ""}>${dessin(x.icone)}<span>${x.nom}</span></button>`).join(`<i aria-hidden="true"></i>`)}</nav>`;

export const accueilHtml = () => (centraleAdmin
  ? `<button data-k="accueil" class="ps-accueil" title="Revenir à l'accueil de la Centrale">${dessin("M4 11 12 4l8 7 M6 9.5V20h12V9.5 M10 20v-5.5h4V20")}<span>Accueil</span></button>` : "");

/** Atelier ouvert ; la liste passe à un autre document ouvert. */
export const documentsHtml = () => `<select class="ps-docs" title="Atelier ouvert (la liste montre tous les documents ouverts)" aria-label="Atelier ouvert">${store.tabs.map((t, i) =>
  `<option value="${i}" ${i === store.activeTab ? "selected" : ""}>${esc((i === store.activeTab ? store.doc : t.doc).name)}</option>`).join("")}</select>`;

/** Barre du haut d'une partie, la même que dans l'éditeur : Accueil et document à gauche, parties au centre, état à droite. */
export const enteteHtml = (p: Partie, gauche: string, droite = "") =>
  `<header class="ps-head"><div class="ps-g">${accueilHtml()}${gauche}</div>${partiesHtml(p)}<div class="ps-g ps-d">${droite}</div></header>`;

/** Branche la barre contenue dans `root` ; `accueil` et `document` remplacent l'action par défaut. */
export function brancherEntete(root: HTMLElement, o: { accueil?: () => void; document?: () => void } = {}) {
  root.querySelectorAll<HTMLElement>("[data-partie]").forEach((b) => (b.onclick = (e) => {
    aller(b.dataset.partie as Partie);
    // au clavier, on reste sur la barre d'une partie à l'autre
    if (!e.detail) [...document.querySelectorAll<HTMLElement>(`[data-partie="${ici}"]`)].pop()?.focus();
  }));
  const a = root.querySelector<HTMLElement>('[data-k="accueil"]');
  if (a) a.onclick = o.accueil ?? (() => quitter(""));
  const d = root.querySelector<HTMLSelectElement>(".ps-docs");
  if (d) d.onchange = () => { store.switchTab(+d.value); o.document?.(); };
}

/** Accueil de la Centrale (adresse : « #feuille=… » pour une feuille d'appel). */
export function quitter(adresse: string) {
  const accueil = accueilCentrale();
  if (accueil) { accueil.retour(adresse); return; }   // ouvert par-dessus l'accueil : rien à recharger
  const { docs, active } = store.allDocs();   // la sauvegarde automatique attend un peu : la faire avant de quitter la page
  void saveLocal(docs, active).catch(() => {}).finally(() => { location.href = `${centraleAdmin}${adresse}`; });
}

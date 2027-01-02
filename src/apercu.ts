// Aperçu avant impression : toutes les feuilles de l'atelier comme elles sortiront d'une imprimante noir et blanc.
// Affichage seulement : rien n'est changé dans le document.
import { store } from "./store";
import { docVersion, type Doc, type DocVersion, type Page } from "./model";
import { idsUniques, renderPage } from "./render";
import { lireAtelier, titreAtelier, type Feuille } from "./etapes";
import { printPages, type AImprimer } from "./io/export";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
export const ICONE_IMPRESSION = "M7 9V4h10v5 M5 9h14v7h-3 M8 16H5V9 M8 13h8v7H8z";

type Version = Exclude<DocVersion, "ecran">;
const LARGEURS = [320, 460, 620, 820, 1100];
let taille = 2;   // gardée d'un aperçu à l'autre

/** La feuille à imprimer, dans son document : le gabarit et la numérotation en dépendent. Fichier Affinity : le calque de la
 *  fiche seul, et son corrigé quand il est dans un calque à côté (« P01_Corr »). */
function aImprimer(doc: Doc, f: Feuille): AImprimer {
  let page: Page = doc.pages[f.page];
  if (f.layer) {
    const nom = page.layers.find((l) => l.id === f.layer)!.name.toLowerCase();
    page = { ...page, layers: page.layers.flatMap((l) => (l.id === f.layer ? [{ ...l, visible: true }] : l.name.toLowerCase().startsWith(`${nom}_corr`) ? [l] : [])) };
    doc = { ...doc, pages: doc.pages.map((p, i) => (i === f.page ? page : p)) };
  }
  const row = store.previewRow !== null ? store.doc.data.rows[store.previewRow] ?? null : null;
  return { doc, page, row };
}

/** `surPlace` : l'aperçu s'ouvre sur la feuille affichée dans l'éditeur. */
export function openApercu(surPlace = false) {
  document.querySelector("#apercu")?.remove();
  const source = store.doc, retour = document.activeElement as HTMLElement | null;
  const { seances, annexes } = lireAtelier(source);
  const feuilles = [...seances.flatMap((s) => s.feuilles), ...annexes];
  let gris = true, version: Version = "eleve", tour = 0;

  const root = document.createElement("div");
  root.id = "apercu";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Aperçu avant impression");
  const choix = (k: string, l: [string, string][]) => `<span class="ap-choix" role="group">${l.map(([v, nom]) => `<button data-${k}="${v}">${nom}</button>`).join("")}</span>`;
  root.innerHTML = `<div class="barre-partie"><h2 title="${esc(source.name)}">Aperçu avant impression · ${esc(titreAtelier(source))}</h2>
      ${choix("rendu", [["gris", "Noir et blanc"], ["couleurs", "Couleurs"]])}
      ${choix("version", [["eleve", "Élève"], ["corrige", "Corrigé"]])}
      <span class="ap-choix" role="group"><button data-zoom="-1" title="Feuilles plus petites" aria-label="Feuilles plus petites">−</button><button data-zoom="1" title="Feuilles plus grandes" aria-label="Feuilles plus grandes">+</button></span>
      <button data-k="tout">${svg(ICONE_IMPRESSION)}<span>Tout imprimer</span></button>
      <button data-k="fermer" title="Fermer l'aperçu (Échap)">Fermer</button></div>
    <div class="ap-feuilles" tabindex="-1">${feuilles.map((f, i) => `<figure data-i="${i}"><figcaption><b>${esc(f.nom)}</b><button data-une="${i}" title="Imprimer seulement cette feuille">Imprimer</button></figcaption>
      <div class="ap-page" style="aspect-ratio:${f.vue.width}/${f.vue.height}"></div></figure>`).join("")}</div>`;
  document.body.appendChild(root);

  const pages = [...root.querySelectorAll<HTMLElement>(".ap-page")];
  const liste = root.querySelector<HTMLElement>(".ap-feuilles")!;
  const marquer = () => {
    root.classList.toggle("gris", gris);
    root.style.setProperty("--ap-l", `${LARGEURS[taille]}px`);
    root.querySelectorAll<HTMLElement>("[data-rendu], [data-version]").forEach((b) => {
      const on = b.dataset.rendu ? (b.dataset.rendu === "gris") === gris : b.dataset.version === version;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    root.querySelector<HTMLButtonElement>('[data-zoom="-1"]')!.disabled = taille === 0;
    root.querySelector<HTMLButtonElement>('[data-zoom="1"]')!.disabled = taille === LARGEURS.length - 1;
  };
  const debut = surPlace ? Math.max(0, feuilles.findIndex((f) => f.page === store.pageIndex && (!f.layer || f.layer === store.activeLayer))) : 0;
  // feuilles l'une après l'autre, celle qu'on regarde d'abord : l'aperçu s'affiche tout de suite, même avec trente feuilles
  const dessiner = () => {
    const ce = ++tour, doc = docVersion(source, version);
    const ordre = [...feuilles.keys()].sort((a, b) => +(a < debut) - +(b < debut) || a - b);
    const suite = () => {
      const i = ordre.shift();
      if (i === undefined || ce !== tour || !root.isConnected) return;
      const x = aImprimer(doc, feuilles[i]);
      const { defs, body } = idsUniques(renderPage(x.doc, x.page, { row: x.row }), `ap${i}`);
      pages[i].innerHTML = `<svg viewBox="0 0 ${x.page.width} ${x.page.height}"><defs>${defs}</defs>${body}</svg>`;
      setTimeout(suite, 0);
    };
    suite();
  };
  const imprimer = (l: Feuille[]) => {
    const doc = docVersion(source, version);
    if (l.length) printPages(source, l.map((f) => aImprimer(doc, f)), gris);
  };

  const fermer = () => { root.remove(); window.removeEventListener("keydown", onKey, true); retour?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    // aucun raccourci ne doit agir sur ce qui est caché dessous ; ⌘ + et ⌘ − restent ceux du navigateur
    e.stopImmediatePropagation();
    if (e.key === "Escape") { e.preventDefault(); fermer(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") { e.preventDefault(); imprimer(feuilles); }
  };
  window.addEventListener("keydown", onKey, true);
  root.onclick = (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.k === "fermer") fermer();
    else if (d.k === "tout") imprimer(feuilles);
    else if (d.une) imprimer([feuilles[+d.une]]);
    else if (d.rendu) { gris = d.rendu === "gris"; marquer(); }
    else if (d.zoom) { taille += +d.zoom; marquer(); }
    else if (d.version && d.version !== version) { version = d.version as Version; marquer(); dessiner(); }
  };
  marquer();
  dessiner();
  if (debut) root.querySelector(`[data-i="${debut}"]`)?.scrollIntoView({ block: "start" });
  liste.focus({ preventScroll: true });
}

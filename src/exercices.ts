// Exercices faits sur une application (NetSim, Établi 3D, TechnoStudio…), sans fiche papier : rangés par application, avec
// un visuel et la progression de la classe en icône. Lecture seule : la progression vient des applications, par la Centrale.
import type { CentraleAtelier, SuiviAtelier } from "./centrale";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** Logos des chartes : mêmes dessins que LOGOS_APPS de la Centrale (lib/commun.php), à modifier ensemble. */
export const LOGOS: Record<string, string> = {
  netsim: `<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M7 20L14 7l7 13z" fill="none" stroke="#6c7a99" stroke-width="2"/><circle cx="14" cy="7" r="4" fill="#5f7fd6"/><circle cx="7" cy="20" r="4" fill="#2fa866"/><circle cx="21" cy="20" r="4" fill="#e39a14"/></svg>`,
  etabli3d: `<svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="#2f9a72" stroke-width="2.4" stroke-linejoin="round"><path d="M16 3 28 9.5v13L16 29 4 22.5v-13z"/><path d="M4 9.5 16 16l12-6.5M16 16v13"/></svg>`,
  technostudio: `<svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#2F57A1"/><path d="M120 176h272M256 176v208" stroke="#fff" stroke-width="28" stroke-linecap="round"/><circle cx="120" cy="176" r="30" fill="#F5C400"/><circle cx="392" cy="176" r="30" fill="#fff"/><circle cx="256" cy="384" r="34" fill="#fff"/></svg>`,
};
const logo = (app: string) => LOGOS[app] ?? `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>`;

const parts = (cle: string) => { const i = cle.indexOf("|"); return { app: cle.slice(0, i), id: cle.slice(i + 1) }; };
/** Exercice d'une application : ni une fiche papier, ni un parcours de la Centrale. */
export const estExercice = (a: CentraleAtelier) => !a.fichier && /^[a-z0-9]/i.test(a.cle) && a.cle.includes("|");

/** Visuel d'un exercice (public/exercices/<app>/<id>.webp) ; sans image, le logo de l'application placé dessous reste visible. */
export function visuelHtml(a: CentraleAtelier): string {
  const { app, id } = parts(a.cle);
  return `${logo(app)}${LOGOS[app] ? `<img src="./exercices/${encodeURIComponent(app)}/${encodeURIComponent(id)}.webp" alt="" loading="lazy" data-visuel>` : ""}`;
}
/** Exercice plus récent que les images : son logo à la place d'une image cassée. */
export const brancherVisuels = (root: HTMLElement) =>
  root.querySelectorAll<HTMLImageElement>("[data-visuel]").forEach((i) => { i.onerror = () => i.remove(); });

type Etat = "vide" | "encours" | "fini";
const etatDe = (s: SuiviAtelier): Etat => (s.eleves > 0 && s.finis >= s.eleves ? "fini" : s.commences > 0 ? "encours" : "vide");
export const suiviTexte = (s: SuiviAtelier) =>
  s.commences === 0 ? "Pas commencé" : s.finis >= s.eleves ? `Terminé par ${s.eleves > 1 ? `les ${s.eleves} élèves` : "l'élève"}`
    : !s.finis ? `${s.commences} / ${s.eleves} ${s.commences > 1 ? "ont" : "a"} commencé`
    : `${s.finis} / ${s.eleves} ${s.finis > 1 ? "ont" : "a"} terminé`;
const icone = (e: Etat, taux: number) => `<span class="ex-ic ${e}" style="--t:${taux}" aria-hidden="true">${e === "fini" ? "✓" : ""}</span>`;
/** Icône de progression posée sur la miniature ; rien si la Centrale n'a pas d'avancement pour cet exercice. */
export function iconeHtml(a: CentraleAtelier, cible: string): string {
  const s = a.suivi?.[cible];
  return s ? icone(etatDe(s), s.taux) : "";
}
const detail = (s?: SuiviAtelier) => (s ? `${suiviTexte(s)}${s.commences ? ` · ${s.commences} sur ${s.eleves} ont commencé · avancement moyen ${s.taux} %` : ""}` : "Pas de suivi de progression pour cette activité");

// Applications repliées par l'enseignant : gardé sur ce poste
const K_REPLIEES = "fichestudio.exercicesReplies";
const lireRepliees = (): string[] => { try { return JSON.parse(localStorage.getItem(K_REPLIEES) ?? "[]"); } catch { return []; } };

/** Les exercices, une section par application, dans l'ordre de la Centrale. */
export function exercicesHtml(liste: CentraleAtelier[], cible: string, noms: Record<string, string>): string {
  const groupes = new Map<string, CentraleAtelier[]>();
  for (const a of liste) { const { app } = parts(a.cle); groupes.set(app, [...(groupes.get(app) ?? []), a]); }
  if (!groupes.size) return "";
  const repliees = lireRepliees(), suivi = liste.some((a) => a.suivi?.[cible]);
  return `<h4>Exercices sur les applications</h4>
    ${suivi ? `<p class="ex-leg">${icone("vide", 0)} pas commencé ${icone("encours", 40)} en cours (avancement moyen de la classe) ${icone("fini", 100)} terminé par tous</p>` : ""}
    ${[...groupes].map(([app, l]) => {
      const vus = l.filter((a) => a.suivi?.[cible]?.commences).length;
      return `<details class="ex-app" data-exapp="${esc(app)}" ${repliees.includes(app) ? "" : "open"}>
        <summary><span class="ex-logo">${logo(app)}</span><b>${esc(noms[app] ?? app)}</b> <small>${l.length} exercice${l.length > 1 ? "s" : ""}${suivi ? ` · ${vus || "aucun"} commencé${vus > 1 ? "s" : ""}` : ""}</small></summary>
        <ul class="ex-grille">${l.map((a) => {
          const s = a.suivi?.[cible];
          return `<li data-exocle="${esc(a.cle)}" role="button" tabindex="0" title="${esc(`${a.titre} · ${detail(s)}\nOuvrir à côté`)}"><span class="ex-v">${visuelHtml(a)}${iconeHtml(a, cible)}</span><b>${esc(a.titre)}</b>${s ? `<small>${suiviTexte(s)}</small>` : ""}</li>`;
        }).join("")}</ul></details>`;
    }).join("")}`;
}
export function brancherExercices(root: HTMLElement) {
  brancherVisuels(root);
  root.querySelectorAll<HTMLDetailsElement>("[data-exapp]").forEach((d) => d.addEventListener("toggle", () => {
    const app = d.dataset.exapp!, l = lireRepliees().filter((x) => x !== app);
    try { localStorage.setItem(K_REPLIEES, JSON.stringify(d.open ? l : [...l, app])); } catch { /* stockage indisponible */ }
  }));
}

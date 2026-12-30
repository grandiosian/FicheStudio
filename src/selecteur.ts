// Sélecteur au centre de la barre du haut : passer de la présentation (correction en classe) à FicheStudio (création et
// édition des fiches), et retour. Le même dans les deux espaces ; les documents ouverts restent ouverts.
export type Espace = "presentation" | "edition";

const ESPACES: { id: Espace; nom: string; aide: string; icone: string }[] = [
  { id: "presentation", nom: "Présentation", aide: "Présenter et corriger en classe", icone: "M8 5.5v13l10.5-6.5z" },
  { id: "edition", nom: "FicheStudio", aide: "Créer et modifier les fiches", icone: "M4 20l4-1L19 8l-3-3L5 16z M14 7l3 3" },
];
const dessin = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

export function selecteurHtml(ici: Espace): string {
  const e = ESPACES.find((x) => x.id === ici)!;
  return `<details class="ps-widget"><summary class="ps-title" title="Passer de la présentation à FicheStudio">${dessin(e.icone)}${e.nom} <span class="caret">▾</span></summary>
    <div class="menu-body">${ESPACES.map((x) => `<button data-espace="${x.id}" ${x.id === ici ? `class="ici" aria-current="true"` : ""}>${dessin(x.icone)}<span><b>${x.nom}</b><small>${x.aide}</small></span>${x.id === ici ? "<i>✓</i>" : ""}</button>`).join("")}</div></details>`;
}

/** Branche le sélecteur contenu dans `root` ; `aller` est appelé si l'on choisit l'autre espace. */
export function brancherSelecteur(root: HTMLElement, aller: (e: Espace) => void) {
  const w = root.querySelector<HTMLDetailsElement>(".ps-widget")!;
  w.querySelectorAll<HTMLElement>("[data-espace]").forEach((b) => (b.onclick = () => {
    w.open = false;
    if (!b.classList.contains("ici")) aller(b.dataset.espace as Espace);
  }));
}
/** Clic ailleurs : le menu se referme. */
document.addEventListener("click", (e) => {
  document.querySelectorAll<HTMLDetailsElement>(".ps-widget[open]").forEach((w) => { if (!w.contains(e.target as Node)) w.open = false; });
});

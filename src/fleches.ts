// Flèches ← / → du clavier : un appui fait le pas simple (étape), deux appuis rapides le double (feuille). Le pas simple
// attend ce délai : sinon la correction suivante apparaîtrait un instant avant le changement de feuille.
const DELAI = 260;   // ms entre les deux appuis

let attente: { sens: 1 | -1; minuteur: number; simple: () => void } | null = null;

export function fleche(sens: 1 | -1, maintenue: boolean, simple: () => void, double: () => void) {
  if (maintenue) return;   // touche gardée enfoncée : ni pas, ni double appui
  const a = attente;
  if (a) { clearTimeout(a.minuteur); attente = null; }
  if (a?.sens === sens) { double(); return; }
  a?.simple();   // ← puis → : le premier pas est fait avant d'attendre le second
  attente = { sens, simple, minuteur: window.setTimeout(() => { attente = null; simple(); }, DELAI) };
}

/** Tracés (24 px) des quatre boutons : doubles chevrons pour les feuilles, simples pour les étapes. */
export const ICONES_FLECHES = {
  feuillePrec: "M12 5 5 12l7 7 M19 5l-7 7 7 7", pasPrec: "M15 5 8 12l7 7",
  pasSuiv: "M9 5l7 7-7 7", feuilleSuiv: "M5 5l7 7-7 7 M12 5l7 7-7 7",
};

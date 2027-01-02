// Flèches ← / → du clavier : chaque appui fait un pas simple (étape), trois appuis rapides le grand pas (feuille). Les pas
// simples attendent ce délai : sinon des corrections apparaîtraient un instant avant le changement de feuille.
const DELAI = 260;   // ms entre deux appuis
const APPUIS = 3;    // appuis rapides pour changer de feuille

let attente: { sens: 1 | -1; appuis: number; minuteur: number; finir: () => void } | null = null;

export function fleche(sens: 1 | -1, maintenue: boolean, simple: () => void, grand: () => void) {
  if (maintenue) return;   // touche gardée enfoncée : ni pas, ni appuis rapides
  const a = attente;
  attente = null;
  if (a) clearTimeout(a.minuteur);
  if (a && a.sens !== sens) a.finir();   // ← puis → : les premiers pas sont faits avant d'attendre la suite
  const appuis = a?.sens === sens ? a.appuis + 1 : 1;
  if (appuis >= APPUIS) { grand(); return; }
  const finir = () => { for (let i = 0; i < appuis; i++) simple(); };
  attente = { sens, appuis, finir, minuteur: window.setTimeout(() => { attente = null; finir(); }, DELAI) };
}

/** Tracés (24 px) des quatre boutons : doubles chevrons pour les feuilles, simples pour les étapes. */
export const ICONES_FLECHES = {
  feuillePrec: "M12 5 5 12l7 7 M19 5l-7 7 7 7", pasPrec: "M15 5 8 12l7 7",
  pasSuiv: "M9 5l7 7-7 7", feuilleSuiv: "M5 5l7 7-7 7 M12 5l7 7-7 7",
};

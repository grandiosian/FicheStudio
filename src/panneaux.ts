// Panneaux de gauche (feuilles, calques) et de droite (exporter, propriétés) : largeur réglable, masqués ou agrandis
// chacun de son côté. Quand l'exercice ouvert à côté prend la place (`exo-etroit`), les deux sont rangés sans toucher
// au choix de l'enseignant ; un seul à la fois peut alors être rouvert.
import { changerPlace, zoomToFit } from "./canvas";

export type Cote = "left" | "right";
const COTES: Cote[] = ["left", "right"];
const LIMITS = { left: [170, 520, 230], right: [240, 600, 300] } as const;   // minimum, maximum, par défaut
const NOM = { left: "le panneau de gauche (feuilles, calques)", right: "le panneau de droite (exporter, propriétés)" };
const TOUCHE = { left: "G", right: "D" };

const lire = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const garder = (k: string, v: string | null) => {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* stockage indisponible */ }
};

const largeur = { left: 230, right: 300 } as Record<Cote, number>;
/** Largeur à retrouver quand on réduit un panneau agrandi. */
const avant: Record<Cote, number | null> = { left: null, right: null };
const masque: Record<Cote, boolean> = { left: false, right: false };
let rouvert: Cote | null = null;   // panneau rouvert malgré le manque de place

const etroit = () => document.documentElement.classList.contains("exo-etroit");
const cache = (c: Cote) => (etroit() ? rouvert !== c : masque[c]);

const poignees = {} as Record<Cote, HTMLElement>;
const languettes = {} as Record<Cote, HTMLElement>;
const panneau = (c: Cote) => document.getElementById(c)!;
const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const GAUCHE = "M15 5l-7 7 7 7", DROITE = "M9 5l7 7-7 7", AGRANDIR = "M8 7l-5 5 5 5 M16 7l5 5-5 5 M3 12h18", REDUIRE = "M3 12h7 M6 8l4 4-4 4 M21 12h-7 M18 8l-4 4 4 4";

function regler(c: Cote, w: number) {
  const [min, max] = LIMITS[c];
  largeur[c] = Math.round(Math.max(min, Math.min(max, w)));
  document.body.style.setProperty(`--${c}-w`, `${largeur[c]}px`);
  garder(`fs-${c}-w`, String(largeur[c]));
}

/** Largeur d'avant l'agrandissement, retenue aussi d'une visite à l'autre. */
function retenir(c: Cote, w: number | null) {
  avant[c] = w;
  garder(`fs-${c}-avant`, w === null ? null : String(w));
}

/** Met l'écran en accord avec l'état : panneaux, languettes, poignées (hors des panneaux, posées sur leur bordure). */
function appliquer() {
  if (!etroit()) rouvert = null;
  for (const c of COTES) document.body.classList.toggle(`sans-${c}`, cache(c));
  for (const c of COTES) {
    const off = cache(c), [voir, taille] = languettes[c].querySelectorAll("button");
    const dire = (b: HTMLElement, t: string, d: string) => { if (b.title !== t) { b.title = t; b.setAttribute("aria-label", t); b.innerHTML = svg(d); } };
    dire(voir, `${off ? "Afficher" : "Masquer"} ${NOM[c]} — touche ${TOUCHE[c]}`, (c === "left") === off ? DROITE : GAUCHE);
    voir.setAttribute("aria-expanded", String(!off));
    dire(taille, avant[c] === null ? `Agrandir ${NOM[c]}` : `Rendre sa largeur au ${NOM[c].slice(3)}`, avant[c] === null ? AGRANDIR : REDUIRE);
    taille.hidden = off;
    poignees[c].hidden = off;
    if (off) continue;
    const r = panneau(c).getBoundingClientRect();
    Object.assign(poignees[c].style, { top: `${r.top}px`, height: `${r.height}px`, left: `${(c === "left" ? r.right : r.left) - 4}px` });
  }
}

/** Masque le panneau, ou le réaffiche. */
export function basculerPanneau(c: Cote) {
  changerPlace(() => {
    if (etroit()) rouvert = rouvert === c ? null : c;
    else { masque[c] = !masque[c]; garder(`fs-${c}-masque`, masque[c] ? "1" : null); }
    appliquer();
  });
}

/** Les deux parties du panneau de gauche, réduites à leur titre chacune de son côté ; l'autre prend la place. */
export type PartieGauche = "feuilles" | "calques";
export function basculerPartie(p: PartieGauche, reduite = !panneau("left").classList.contains(`sans-${p}`)) {
  panneau("left").classList.toggle(`sans-${p}`, reduite);
  garder(`fs-reduit-${p}`, reduite ? "1" : null);
  majPlier();
}
/** Boutons « réduire » (celui des feuilles est redessiné avec la liste). */
export function majPlier() {
  panneau("left").querySelectorAll<HTMLElement>("[data-plier]").forEach((b) => {
    const p = b.dataset.plier as PartieGauche, off = panneau("left").classList.contains(`sans-${p}`);
    b.title = `${off ? "Agrandir" : "Réduire"} la partie ${p === "feuilles" ? "Feuilles" : "Calques et Compétences"}`;
    b.setAttribute("aria-label", b.title);
    b.setAttribute("aria-expanded", String(!off));
    b.innerHTML = svg(off ? "M5 9l7 7 7-7" : "M5 15l7-7 7 7");
    b.onclick = () => { basculerPartie(p); if (p === "feuilles") document.dispatchEvent(new Event("feuilles-vues")); };
  });
}

/** Agrandit le panneau au maximum, ou lui rend sa largeur. */
function agrandir(c: Cote) {
  changerPlace(() => {
    const w = avant[c];
    retenir(c, w === null ? largeur[c] : null);
    regler(c, w ?? LIMITS[c][1]);
    appliquer();
  });
}

export function initPanneaux() {
  for (const p of ["feuilles", "calques"] as const) basculerPartie(p, lire(`fs-reduit-${p}`) === "1");
  for (const c of COTES) {
    const w = Number(lire(`fs-${c}-w`)), a = Number(lire(`fs-${c}-avant`));
    if (w) regler(c, w);
    avant[c] = a || null;
    masque[c] = lire(`fs-${c}-masque`) === "1";

    const l = languettes[c] = document.createElement("div");
    l.className = `pan-b ${c}`;
    l.innerHTML = `<button type="button"></button><button type="button"></button>`;
    const [voir, taille] = l.querySelectorAll("button");
    voir.onclick = () => basculerPanneau(c);
    taille.onclick = () => agrandir(c);
    document.getElementById("stage")!.appendChild(l);

    const h = poignees[c] = document.createElement("div");
    h.className = "resizer";
    h.title = "Glisser pour élargir · double-clic : largeur par défaut";
    document.body.appendChild(h);
    const fini = () => { window.dispatchEvent(new Event("resize")); zoomToFit(); };   // la page reste entièrement visible
    h.onpointerdown = (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      h.classList.add("drag");
      document.body.classList.add("resizing");
      const x0 = e.clientX, w0 = panneau(c).getBoundingClientRect().width;
      h.onpointermove = (ev) => {
        if (ev.clientX === x0) return;
        retenir(c, null);
        regler(c, c === "left" ? w0 + ev.clientX - x0 : w0 - (ev.clientX - x0));
        appliquer();
      };
      h.onpointerup = () => {
        h.onpointermove = null;
        h.classList.remove("drag");
        document.body.classList.remove("resizing");
        fini();
      };
    };
    h.ondblclick = () => { retenir(c, null); regler(c, LIMITS[c][2]); fini(); };
  }
  // aussi émis à l'ouverture et à la fermeture de l'exercice à côté
  window.addEventListener("resize", appliquer);
  appliquer();
  requestAnimationFrame(appliquer);
}

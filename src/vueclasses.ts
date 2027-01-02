// Présentation, vue « Toutes les classes » : tous les ateliers d'un niveau (lignes) et le pourcentage corrigé avec chaque
// classe (colonnes). Lecture seule : l'avancement n'est jamais modifié ici.
import { store } from "./store";
import { DEFAULT_LEVEL_COLORS, type Doc } from "./model";
import { countSteps } from "./present";
import { kvGet, kvSet } from "./docbrowser";
import { ouvrirDoc } from "./ateliers";
import { chargerDocument, listerDocuments, nomDocumentCentrale, type AteliersClasses, type CentraleAtelier } from "./centrale";
import type { Classe, DocProg, Progress } from "./presentspace";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** Feuilles d'un document : clé de la feuille et nombre d'étapes de correction. */
export type Feuilles = [cle: string, total: number][];
export const feuillesDe = (doc: Doc): Feuilles => doc.pages.map((p, i) => [p.name || `#${i + 1}`, countSteps(p)]);
/** Part des feuilles à corriger qui le sont entièrement (même calcul partout dans Présentation). */
export function tauxDe(feuilles: Feuilles, prog?: DocProg): number {
  // la version SEGPA ne compte que pour les feuilles commencées : une classe qui ne la fait pas peut arriver à 100 %
  const sansSegpa = feuilles.some(([k, t]) => t > 0 && !/segpa/i.test(k));
  const l = feuilles.filter(([k, t]) => prog?.pages[k] || (t > 0 && !(sansSegpa && /segpa/i.test(k))));
  const finies = l.filter(([k, t]) => { const pg = prog?.pages[k]; return !!pg && pg.shown >= (pg.total || t); });
  return l.length ? Math.round((100 * finies.length) / l.length) : 0;
}

// ------------------------------------------------------------------ feuilles des documents qui ne sont pas ouverts

/** Gardées sur ce poste : un document n'est relu que s'il a changé sur la Centrale. `n` : null si le document est illisible. */
const K_FEUILLES = "present.feuilles", LECTURE = 1;   // LECTURE : à augmenter quand countSteps compte autrement
let gardees: Record<string, { lecture: number; maj: number; f: Feuilles | null }> | null = null;
/** undefined : pas encore lues ; null : document absent ou illisible. */
type Lire = (fichier: string) => Feuilles | null | undefined;
function lecteur(ranges: Map<string, number> | null, viaCentrale: boolean): Lire {
  const ouverts = new Map(store.tabs.map((t, i) => (i === store.activeTab ? store.doc : t.doc)).map((d) => [nomDocumentCentrale(d.name), d]));
  const lues = new Map<string, Feuilles>();
  return (fichier) => {
    const doc = ouverts.get(fichier);
    if (doc) { if (!lues.has(fichier)) lues.set(fichier, feuillesDe(doc)); return lues.get(fichier)!; }
    if (!viaCentrale || (ranges && !ranges.has(fichier))) return null;
    const g = gardees?.[fichier];
    return g && ranges && g.lecture === LECTURE && g.maj === ranges.get(fichier) ? g.f : undefined;
  };
}
/** Lit les feuilles d'un document de la Centrale et les garde ; l'erreur d'un document illisible est gardée aussi (null). */
async function lireUn(nom: string, maj: number) {
  let f: Feuilles | null = null, lu = true;
  try {
    const fichier = await chargerDocument(nom).catch((e) => { lu = false; throw e; });
    f = feuillesDe(await ouvrirDoc(fichier));
  } catch (e) { console.warn(nom, e); }
  gardees![nom] = { lecture: LECTURE, maj, f };
  if (lu) await kvSet(K_FEUILLES, gardees).catch(() => {});   // coupure réseau : on réessaiera à la prochaine visite
}
/** Feuilles de quelques documents (vue de l'année) ; `suite` est appelée après chaque document connu. */
export async function feuillesDocuments(noms: string[], suite: (nom: string, f: Feuilles | null) => void) {
  const ranges = new Map((await listerDocuments()).map((d) => [d.nom, d.maj]));
  gardees ??= (await kvGet<NonNullable<typeof gardees>>(K_FEUILLES)) ?? {};
  for (const nom of noms) {
    const maj = ranges.get(nom), g = gardees[nom];
    if (maj === undefined) continue;
    if (g?.lecture !== LECTURE || g.maj !== maj) await lireUn(nom, maj);
    suite(nom, gardees[nom].f);
  }
}
let enLecture = false;
/** Lit l'un après l'autre les documents affichés « … » ; `encore` : la vue est toujours à l'écran. */
export async function lireFeuilles(root: HTMLElement, ranges: Map<string, number> | null, encore: () => boolean, redraw: () => void) {
  if (enLecture || !ranges) return;
  enLecture = true;
  try {
    if (!gardees) { gardees = (await kvGet<NonNullable<typeof gardees>>(K_FEUILLES)) ?? {}; if (encore()) redraw(); }
    for (;;) {
      const nom = encore() ? root.querySelector<HTMLElement>("[data-alire]")?.dataset.alire : undefined;
      const maj = nom === undefined ? undefined : ranges.get(nom);
      if (nom === undefined || maj === undefined) return;
      await lireUn(nom, maj);
      if (encore()) redraw();
    }
  } finally { enLecture = false; }
}

// ------------------------------------------------------------------ tableau

export interface VueClasses {
  classes: Classe[]; progress: Progress; ateliers: AteliersClasses | null; current: string;
  titres: Record<string, string>;        // titre lu sur les feuilles
  niveaux: Record<string, string>;       // niveau lu sur les feuilles
  horsAtelier: Set<string>;              // documents sans feuille d'atelier (diaporama, modèle…)
  excluded: Record<string, string[]>;    // feuilles décochées, par document
  ranges: Map<string, number> | null; viaCentrale: boolean;
}
interface Ligne { fichier: string; titre: string; groupe: CentraleAtelier["groupe"]; date: string; rang: number; present: boolean; encours: Set<string> }

const commence = (d: DocProg) => !!(d.last || d.mark || Object.keys(d.pages ?? {}).length);

export function vueClassesHtml(v: VueClasses): string {
  const lire = lecteur(v.ranges, v.viaCentrale);
  const trouver = (cible: string, fichier: string) => Object.entries(v.progress[cible] ?? {}).find(([doc, d]) => nomDocumentCentrale(doc) === fichier && commence(d));
  // jamais les classes simulées avec les vraies : elles ne s'affichent que si l'une d'elles est choisie
  const simule = !!v.classes.find((c) => c.id === v.current)?.simule;
  const classes = v.classes.filter((c) => !c.sub && !!c.simule === simule);
  const groupesDe = (c: Classe) => v.classes.filter((g) => g.sub && g.id.replace(/g\d+$/, "") === c.id);
  const niveaux = [...new Set(classes.map((c) => c.level))].sort((a, b) => b.localeCompare(a));

  const lignesDe = (cl: Classe[], niveau: string) => {
    const lignes = new Map<string, Ligne>();
    let sansFiche = 0;
    const vus = new Set<string>();
    for (const c of cl) (v.ateliers?.ateliers[c.id] ?? []).forEach((a, rang) => {
      if (!a.fichier && a.groupe !== "calendrier") { if (!vus.has(a.cle)) { vus.add(a.cle); sansFiche++; } return; }
      const cle = a.fichier || a.cle, l = lignes.get(cle);
      const date = a.groupe === "calendrier" ? a.ouvre_le || "9998" : "9999";
      if (!l) lignes.set(cle, { fichier: a.fichier, titre: (a.groupe === "fiche" && v.titres[a.fichier]) || a.titre, groupe: a.groupe, date, rang, present: a.present, encours: new Set(a.etat === "encours" ? [c.id] : []) });
      else {
        if (a.etat === "encours") l.encours.add(c.id);
        if (date < l.date) Object.assign(l, { date, rang, groupe: a.groupe, titre: a.titre });
      }
    });
    const suivis = new Set<string>();
    for (const c of cl) for (const x of [c, ...groupesDe(c)]) for (const [doc, d] of Object.entries(v.progress[x.id] ?? {})) if (commence(d)) suivis.add(nomDocumentCentrale(doc));
    for (const f of suivis) if (!lignes.has(f)) lignes.set(f, { fichier: f, titre: v.titres[f] ?? f, groupe: "fiche", date: "9999", rang: 0, present: !v.viaCentrale || !!v.ranges?.has(f), encours: new Set() });
    const garder = (l: Ligne) => suivis.has(l.fichier) || (!!niveau && (l.groupe !== "fiche"
      || (!v.horsAtelier.has(l.fichier) && (!v.niveaux[l.fichier] || v.niveaux[l.fichier] === niveau))));
    const ordre = { calendrier: 0, niveau: 1, fiche: 2 };
    return { sansFiche, lignes: [...lignes.values()].filter(garder).sort((a, b) => ordre[a.groupe] - ordre[b.groupe] || a.date.localeCompare(b.date) || a.rang - b.rang || a.titre.localeCompare(b.titre, "fr")) };
  };

  const part = (c: Classe, l: Ligne, seul: boolean): string => {
    const nom = c.sub ? c.name.split(" · ")[1] ?? c.name : "", t = trouver(c.id, l.fichier);
    const ouvre = l.present ? `data-vc="${esc(c.id)}" data-vf="${esc(l.fichier)}"` : "disabled";
    if (!t) return seul ? `<button class="vc-p" ${ouvre} title="${esc(`${c.name} · ${l.titre} : pas commencé`)}"><b>–</b></button>` : "";
    const [doc, d] = t, f = lire(l.fichier), ex = new Set(v.excluded[doc] ?? []), pos = d.last ?? d.mark;
    const taux = f ? tauxDe(f.filter(([k]) => !ex.has(k)), d) : 0;
    const ou = pos ? ` ; arrêtée à ${pos.page}, étape ${pos.shown}${pos.total ? ` / ${pos.total}` : ""}` : "";
    const texte = f ? `${taux} %` : f === null ? "commencé" : "…";
    return `<button class="vc-p ${f && taux >= 100 ? "fini" : "commence"} ${f === null ? "mot" : ""}" ${ouvre} ${f === undefined ? `data-alire="${esc(l.fichier)}"` : ""} style="--t:${taux}%"
      title="${esc(`${c.name} · ${l.titre} : ${f ? `${taux} % des feuilles corrigées` : f === null ? "commencé, fiche introuvable pour calculer le pourcentage" : "calcul en cours"}${ou}`)}">${nom ? `<small>${esc(nom)}</small>` : ""}<b>${texte}</b></button>`;
  };
  const cellule = (c: Classe, l: Ligne) => {
    const encours = l.encours.has(c.id);
    if (!l.fichier) return `<td class="${encours ? "encours" : ""}"></td>`;
    const groupes = groupesDe(c).map((g) => part(g, l, false)).join("");
    return `<td class="${encours ? "encours" : ""}">${part(c, l, !groupes)}${groupes}</td>`;
  };
  const cours = v.ateliers?.cours?.moment === "encours" ? v.ateliers.cours.cible.replace(/g\d+$/, "") : "";
  const NOMS = { calendrier: "Au calendrier", niveau: "Autres ateliers du niveau", fiche: "Autres fiches papier" };

  const tables = niveaux.map((niveau) => {
    const cl = classes.filter((c) => c.level === niveau), { lignes, sansFiche } = lignesDe(cl, niveau);
    if (!lignes.length) return "";
    const plusieurs = new Set(cl.map((c) => c.etab)).size > 1;
    return `<section class="vc-niv"><h2><i style="background:${DEFAULT_LEVEL_COLORS[niveau] ?? "#8a93a6"}">${esc(niveau) || "–"}</i>${niveau ? `Classes de ${esc(niveau)}e` : "Autres classes"}</h2>
      <div class="vc-cadre"><table><thead><tr><th>Atelier</th>${cl.map((c) => `<th><button data-vc="${esc(c.id)}" title="Choisir ${esc(c.name)}${c.etab ? ` (${esc(c.etab)})` : ""}">${esc(c.name)}${plusieurs && c.etab ? `<small>${esc(c.etab)}</small>` : ""}${c.id === cours ? `<small class="now">● en cours</small>` : ""}</button></th>`).join("")}</tr></thead>
      <tbody>${lignes.map((l, i) => `${v.ateliers && l.groupe !== lignes[i - 1]?.groupe ? `<tr class="vc-g"><th colspan="${cl.length + 1}"><span>${NOMS[l.groupe]}</span></th></tr>` : ""}<tr><th scope="row" title="${esc(l.fichier)}">${esc(l.titre)}${l.fichier ? "" : `<small>Pas de fiche papier</small>`}</th>${cl.map((c) => cellule(c, l)).join("")}</tr>`).join("")}</tbody></table></div>
      ${sansFiche ? `<p class="hint">${sansFiche} atelier(s) du niveau sans fiche papier, hors calendrier, ne sont pas affichés.</p>` : ""}</section>`;
  }).join("");
  return `<p class="vc-legende"><span><i class="fini"></i>Terminé</span><span><i class="commence"></i>Commencé : part des feuilles entièrement corrigées</span><span><i></i>– Pas commencé</span>${v.ateliers ? `<span><i class="encours"></i>Atelier en cours de la classe</span>` : ""}<span class="muted">Cliquez sur une case pour ouvrir l'atelier avec cette classe.</span></p>
    ${tables || `<p class="hint">Aucun atelier à afficher pour l'instant.</p>`}`;
}

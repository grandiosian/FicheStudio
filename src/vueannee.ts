// « Mes ateliers », vue de l'année : tous les ateliers d'un niveau à la suite, en ligne ou en colonne, avec le curseur
// « On en est là ». Déplacer un atelier ou le curseur recalcule les dates prévues, d'après les cours de la classe.
// C'est une prévision gardée sur ce poste : le calendrier de la Centrale, que voient les élèves, n'est jamais modifié ici.
import { cleAnnee, compteDe, ordreAnnee, placer, selonCalendrier, type Atelier } from "./ateliers";
import { nomDocumentCentrale, type AnneeCentrale, type CalendrierLigne } from "./centrale";
import type { DocProg } from "./presentspace";
import type { Feuilles } from "./vueclasses";
import type { Support } from "./etapes";
import { bande, esc, nb } from "./vueatelier";

export type Sens = "h" | "v";
type Vacances = AnneeCentrale["vacances"][string];
export interface DonneesAnnee {
  niveau: string; couleur: string; sens: Sens; ateliers: Atelier[];
  essai: string;                 // classe simulée dont on essaie l'ordre, sinon vide
  classe: string;                // classe qui donne le calendrier (« c5 »), vide hors de la Centrale
  calendrier: CalendrierLigne[]; seances: string[]; vacances: Vacances;
  aujourdhui?: string; fin?: string;
  reperes: Dernier[];            // dernier repère de correction de chaque classe du niveau
  reference: string;             // celle dont on suit les dates (nom), pour placer le curseur
  choix: string; avertissement: string;   // HTML
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const date = (d: string) => new Date(`${d}T12:00:00`);
const plus = (d: string, n: number) => { const x = date(d); x.setDate(x.getDate() + n); return iso(x); };
const jour = (d: string) => date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const mois = (d: string) => date(d).toLocaleDateString("fr-FR", { month: "long" });

// ------------------------------------------------------------------ repères 📍 posés pendant la correction

/** Dernier repère d'une classe (ou d'un groupe) : `texte` = commentaire écrit à la main ; `depuis` : premier repère sur ce document. */
export interface Dernier { classe: string; nom: string; cle: string; titre: string; feuille: string; etape: string; texte: string; at: number; depuis: number; fichier: string; part: number; p: string; feuilles: number[] }
/** Numéros des feuilles distribuées aux élèves (P1, P2…) ; la synthèse, l'évaluation, les ressources et la version SEGPA n'y comptent pas. */
const numP = (k: string) => +(k.match(/^P\s?0*(\d+)/i)?.[1] ?? 0);
const distribuees = (l: string[]) => [...new Set(l.filter((k) => !/segpa/i.test(k)).map(numP).filter(Boolean))].sort((a, b) => a - b);
/** Où en est la classe dans les feuilles distribuées : `part` de 0 à 1 (rang de la feuille, et étape dans la feuille).
 *  Repère sur une autre feuille : synthèse ou évaluation = toutes les P sont faites ; sinon la dernière P ouverte avec la classe.
 *  `f` : feuilles du document ; pas encore lues, le nombre de séances donne une estimation. */
function avancee(page: string, etape: number, total: number, d: DocProg, f: Feuilles | null | undefined, seances: number): { part: number; p: string; feuilles: number[] } {
  let n = numP(page);
  if (!n && !/^[SE]\s?\d/i.test(page)) {
    const [k, v] = Object.entries(d.pages ?? {}).filter(([x]) => numP(x)).sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0))[0] ?? [];
    if (k && v) { n = numP(k); etape = v.shown; total = v.total; }
  }
  const lues = distribuees((f ?? []).map(([k]) => k));
  const feuilles = lues.length ? lues : Array.from({ length: Math.max(n, seances) }, (_, i) => i + 1);
  if (!n) return /^[SE]/i.test(page) ? { part: 1, p: page.match(/^[SE]\s?\d+/i)![0].replace(/\s?0*(\d+)/, "$1").toUpperCase(), feuilles } : { part: 0, p: page, feuilles };
  const i = feuilles.indexOf(n), dans = total ? Math.min(1, etape / total) : 0.5;
  return { part: i < 0 ? 1 : (i + dans) / feuilles.length, p: `P${n}`, feuilles };
}
/** `classe` : nom commun à la classe et à ses groupes. undefined : aucun repère posé. */
export function dernierRepere(classe: string, nom: string, avancement: Record<string, unknown> | undefined, ateliers: Atelier[], feuilles: Map<string, Feuilles | null>): Dernier | undefined {
  const tous = Object.entries(avancement ?? {}).flatMap(([doc, v]) => {
    const d = v as DocProg | null, l = d?.reperes ?? (d?.mark ? [{ ...d.mark, t: d.mark.pt?.t }] : []);   // anciens fichiers : le marqueur seul
    return l.map((r) => ({ doc, d: d!, r, depuis: Math.min(...l.map((x) => x.at)) }));
  });
  const x = tous.sort((a, b) => b.r.at - a.r.at)[0];
  if (!x) return undefined;
  const fichier = nomDocumentCentrale(x.doc), base = (f: string) => nomDocumentCentrale(f.replace(/\.[^.]+$/, ""));
  const a = ateliers.find((y) => [y.fichier, ...y.versions.flatMap((v) => [v.fichier, v.resume.source ?? ""])].some((f) => f && base(f) === fichier));
  return { classe, nom, cle: a?.cle ?? "", titre: a?.titre ?? x.doc, feuille: x.r.page, etape: x.r.shown ? `étape ${x.r.shown}${x.r.total ? `/${x.r.total}` : ""}` : "",
    texte: /^fin de cours( \d+\/\d+)?$/i.test(x.r.t?.trim() ?? "") ? "" : x.r.t?.trim() ?? "", at: x.r.at, depuis: x.depuis,
    fichier, ...avancee(x.r.page, x.r.shown, x.r.total ?? 0, x.d, feuilles.get(fichier), a?.seances ?? 1) };
}
const aide = (r: Dernier) => `${r.nom} : ${[r.feuille, r.etape, jour(iso(new Date(r.at)))].filter(Boolean).join(" · ")}${r.texte ? ` · « ${r.texte} »` : ""}`;
/** Repères réunis par feuille, dans l'ordre d'avancement : [« P3 », classes]. */
function parFeuille(l: Dernier[]): [string, Dernier[]][] {
  const m = new Map<string, Dernier[]>();
  for (const r of [...l].sort((a, b) => a.part - b.part || a.nom.localeCompare(b.nom, "fr"))) m.set(r.p, [...(m.get(r.p) ?? []), r]);
  return [...m];
}
/** Classes d'une même feuille en peu de place : « 4B C D » (le niveau n'est écrit qu'une fois). */
const courts = (l: Dernier[]) => l.map((r, i) => (i && r.nom[0] === l[0].nom[0] && /^\d[A-Z]+$/i.test(r.nom) ? r.nom.slice(1) : r.nom));
/** Étiquettes des classes sur la ligne, une par feuille ; celles qui se toucheraient n'en font plus qu'une, une feuille par rangée.
 *  Une tige tombe à l'endroit exact de chaque classe. `marge` : place prise à côté de la ligne, en pixels. */
function epingles(l: Dernier[], sens: Sens, longueur: number): { html: string; marge: number } {
  const moyenne = (x: Dernier[]) => x.reduce((t, r) => t + r.part, 0) / x.length;
  const taille = (x: Dernier[]) => {
    const f = parFeuille(x);
    return { large: 14 + Math.max(...f.map(([p, c]) => 8 * (p.length + 1) + courts(c).reduce((t, n, i) => t + 8 * n.length + 5 + (c[i].texte ? 17 : 0), 0))), haut: 5 + 17 * f.length };
  };
  const cote = (x: Dernier[]) => (sens === "h" ? taille(x).large : taille(x).haut);
  let groupes = parFeuille(l).map(([, c]) => c);
  for (let i = 1; i < groupes.length;) {
    const [a, b] = [groupes[i - 1], groupes[i]], debut = (x: Dernier[]) => moyenne(x) * (longueur - cote(x));
    if (debut(b) >= debut(a) + cote(a) + 4) { i++; continue; }
    groupes = [...groupes.slice(0, i - 1), [...a, ...b], ...groupes.slice(i + 1)];
    i = Math.max(1, i - 1);   // l'étiquette réunie est plus grande : elle touche peut-être la précédente
  }
  const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
  const html = groupes.map((g) => {
    const m = moyenne(g), parts = g.map((r) => r.part);
    return `<span class="an-fourche" style="--p:${pc(Math.min(m, ...parts))};--l:${pc(Math.max(m, ...parts) - Math.min(m, ...parts))}"></span>${[...new Set(parts)].map((x) => `<i class="an-tige" style="--p:${pc(x)}"></i>`).join("")}
      <span class="an-epingle" style="--p:${pc(m)}" title="${esc(g.map(aide).join("\n"))}">${parFeuille(g).map(([p, c]) => { const n = courts(c); return `<span><b>${esc(p)}</b>${c.map((r, i) => ` ${esc(n[i])}${r.texte ? "💬" : ""}`).join("")}</span>`; }).join("")}</span>`;
  }).join("");
  return { html, marge: groupes.length ? Math.max(...groupes.map((g) => (sens === "h" ? taille(g).haut : taille(g).large))) + 8 : 0 };
}
/** Graduations P1, P2… de l'atelier, quand une classe y a un repère. */
const graduations = (f: number[]) => (f.length > 1 && f.length <= 12 ? f.map((n, i) => `<small class="an-grad" style="--a:${((i / f.length) * 100).toFixed(1)}%;--b:${(100 / f.length).toFixed(1)}%">P${n}</small>`).join("") : "");
/** Détail des repères sous l'atelier, réunis par feuille ; son nom est écrit quand la classe en est à un autre, absent de l'année. */
function reperesHtml(l: Dernier[], cle: string): string {
  if (!l.length) return "";
  const ligne = (r: Dernier) => `<span class="an-classe" title="${esc(aide(r))}"><strong>${esc(r.nom)}</strong> ${esc([numP(r.feuille) ? "" : r.feuille, r.etape.replace("étape ", ""), jour(iso(new Date(r.at)))].filter(Boolean).join(" · "))}${r.cle === cle ? "" : `<em>${esc(r.titre)}</em>`}${r.texte ? `<q>${esc(r.texte)}</q>` : ""}</span>`;
  return `<ul class="an-reperes" aria-label="Dernier repère de correction de chaque classe">${parFeuille(l).map(([p, c]) => `<li><b>${esc(p)}</b><div>${c.map(ligne).join("")}</div></li>`).join("")}</ul>`;
}

// ------------------------------------------------------------------ repère « On en est là »

/** Atelier en cours choisi à la main, par classe : `le` = jour du choix. Un atelier ouvert depuis au calendrier le remplace. */
const K_REPERE = "fichestudio.ateliers.repere";
type Reperes = Record<string, { cle: string; le: string }>;
const reperes = (): Reperes => { try { return JSON.parse(localStorage.getItem(K_REPERE) ?? "{}"); } catch { return {}; } };
const cleRepere = (d: DonneesAnnee) => (d.essai ? `essai:${d.essai}` : d.classe || `niveau:${d.niveau}`);

// ------------------------------------------------------------------ dates

export interface Place { a: Atelier; etat: "avant" | "cours" | "venir"; du: string; au: string; n: number; faites: number; calendrier: boolean; trop: boolean }

/** Une séance par semaine hors vacances, quand l'emploi du temps n'est pas connu. */
function hebdo(aujourdhui: string, fin: string, vacances: Vacances): string[] {
  const an = +aujourdhui.slice(0, 4) - (+aujourdhui.slice(5, 7) < 8 ? 1 : 0), l: string[] = [];
  for (let d = `${an}-09-03`; d <= fin; d = plus(d, 7)) if (!vacances.some((v) => d >= v.debut && d < v.fin)) l.push(d);
  return l;
}

/** Dates de chaque atelier. Avant le repère et pour l'atelier en cours : celles du calendrier. Ensuite, les ateliers s'enchaînent
 *  à partir de la prochaine séance ; une date déjà au calendrier est gardée si elle n'arrive pas trop tôt. */
export function dater(l: Atelier[], lignes: Map<string, CalendrierLigne>, ici: number, depuis: string, seances: string[], aujourdhui: string): Place[] {
  const rang = (d: string) => { const i = seances.findIndex((s) => s >= d); return i < 0 ? seances.length : i; };
  let pos = rang(aujourdhui);
  return l.map((a, i): Place => {
    const c = lignes.get(a.cle), n = c?.seances || a.seances || 1;
    if (i < ici) return { a, etat: "avant", du: c?.ouvre_le ?? "", au: c?.jusqu_au ?? "", n, faites: n, calendrier: !!c, trop: false };
    if (i === ici) {
      const auCal = !!c?.ouvre_le && c.ouvre_le <= aujourdhui, r = rang(auCal ? c!.ouvre_le : depuis), du = auCal ? c!.ouvre_le : seances[r] ?? "";
      const au = seances[r + n - 1] ?? "";
      pos = Math.max(pos, r + n);
      return { a, etat: "cours", du, au, n, faites: Math.min(n, seances.filter((s) => s >= du && s <= aujourdhui).length), calendrier: auCal, trop: !au };
    }
    if (c?.ouvre_le && c.ouvre_le >= aujourdhui) pos = Math.max(pos, rang(c.ouvre_le));
    const du = seances[pos] ?? "", au = seances[pos + n - 1] ?? "";
    pos += n;
    return { a, etat: "venir", du, au, n, faites: 0, calendrier: !!du && du === c?.ouvre_le, trop: !au };
  });
}

// ------------------------------------------------------------------ écran

interface Etat { d: DonneesAnnee; rangee: Atelier[]; ici: number; aujourdhui: string }
const etats = new Map<string, Etat>();            // par niveau, pour les gestes
/** Du plus ancien au plus récent, tous niveaux confondus (ils partagent le même stockage) : le bouton est sur le niveau du dernier. */
const annulations: { niveau: string; defaire: () => void }[] = [];
const defilement = new Map<string, number>();     // place gardée quand l'écran est redessiné
let ouverts = new Set<string>();                  // « Premiers ateliers » dépliés
/** À l'ouverture de l'écran : la ligne se place de nouveau sur le repère. */
export function oublierDefilement() { defilement.clear(); ouverts = new Set(); annulations.length = 0; }

const mini = (a: Atelier) => `<span class="ga-mini" data-mini="${esc(a.cle)}"></span>`;
const ouvrir = (a: Atelier, corps: string) => `<button class="an-ouvrir" data-ouvrir title="${esc(`${a.titre} : ${a.versions.length ? "ouvrir la vue de l'atelier" : "voir le résumé, le fichier n'est pas encore relié"}`)}">${corps}</button>`;

export function anneeHtml(d: DonneesAnnee): string {
  const aujourdhui = d.aujourdhui ?? iso(new Date()), an = +aujourdhui.slice(0, 4) + (+aujourdhui.slice(5, 7) < 8 ? 0 : 1), fin = d.fin ?? `${an}-07-07`;
  const rangee = ordreAnnee(d.ateliers, d.calendrier, d.essai), cal = selonCalendrier(d.ateliers, d.calendrier);
  const lignes = new Map(cal.etapes.flatMap((e) => e.ateliers.map((a) => [a.cle, e.ligne!] as const)));
  // en cours : le dernier ouvert au calendrier, sauf si l'enseignant a déplacé le curseur depuis
  const ouvertes = rangee.filter((a) => { const o = lignes.get(a.cle)?.ouvre_le; return !!o && o <= aujourdhui; })
    .sort((a, b) => lignes.get(a.cle)!.ouvre_le.localeCompare(lignes.get(b.cle)!.ouvre_le));
  const dernier = ouvertes[ouvertes.length - 1], main = reperes()[cleRepere(d)];
  const parMain = !!main && rangee.some((a) => a.cle === main.cle) && !(dernier && lignes.get(dernier.cle)!.ouvre_le > main.le);
  let ici = rangee.findIndex((a) => a.cle === (parMain ? main.cle : dernier?.cle)), depuis = parMain ? main.le : aujourdhui;
  // la correction a avancé plus loin que le calendrier (ou que le curseur, depuis qu'on l'a posé) : c'est elle qui dit où on en est
  for (const r of d.reperes) {
    const i = r.classe === d.reference ? rangee.findIndex((a) => a.cle === r.cle) : -1;
    if (i > ici && (!parMain || iso(new Date(r.at)) > main.le)) { ici = i; depuis = iso(new Date(r.depuis)); }
  }
  const seances = d.seances.length ? d.seances : hebdo(aujourdhui, fin, d.vacances);
  const places = dater(rangee, lignes, ici, depuis, seances, aujourdhui);
  etats.set(d.niveau, { d, rangee, ici, aujourdhui });

  // vacances : entre deux ateliers, ou pendant un atelier
  const entre = new Map<number, string[]>(), pendant = new Map<number, string[]>();
  const ajouter = (m: Map<number, string[]>, i: number, t: string) => m.set(i, [...(m.get(i) ?? []), t]);
  for (const v of d.vacances) {
    if (v.debut > fin || (+date(v.fin) - +date(v.debut)) / 864e5 < 5) continue;   // pas les ponts ni l'été
    const dedans = places.findIndex((p) => p.du && p.du < v.debut && p.au >= v.fin), apres = places.findIndex((p) => p.du >= v.fin);
    if (dedans >= 0) ajouter(pendant, dedans, v.libelle); else if (apres > 0) ajouter(entre, apres, v.libelle);
  }
  const fleches = d.sens === "h" ? ["←", "→"] : ["↑", "↓"];
  const curseur = `<button class="an-curseur" draggable="true" data-curseur title="Aujourd'hui, ${esc(jour(aujourdhui))}. Glissez ce curseur sur l'atelier en cours (ou flèches du clavier) : les dates suivantes se recalculent.">On en est là</button>`;
  const quand = (p: Place) => p.etat === "avant" ? (p.du ? `${jour(p.du)}${p.au && p.au !== p.du ? ` → ${jour(p.au)}` : ""}` : "avant, sans date")
    : !p.du ? "après l'année" : `${jour(p.du)} → ${p.au ? jour(p.au) : "non terminé"}`;
  const detail = (p: Place) => p.etat === "cours" ? (p.au && p.au < aujourdhui ? `${nb(p.n, "séance")}, toutes passées` : `séance ${Math.max(1, p.faites)} sur ${p.n}`) : nb(p.n, "séance");
  // chaque classe sous l'atelier où elle s'est arrêtée ; un atelier absent de l'année : sous celui en cours
  const ou = (r: Dernier) => { const i = rangee.findIndex((a) => a.cle === r.cle); return i < 0 ? ici : i; };
  const parCase = places.map((_, i) => d.reperes.filter((r) => ou(r) === i));
  const largeur = (l: Dernier[]) => Math.min(520, 190 + 60 * parFeuille(l).length);   // en ligne : assez large pour séparer les feuilles
  const surLigne = parCase.map((l, i) => {
    return epingles(l.filter((r) => r.cle === rangee[i].cle), d.sens, d.sens === "h" ? largeur(l) : 90 + 24 * l.length);
  });
  const marge = Math.ceil(Math.max(0, ...surLigne.map((x) => x.marge)));
  // le curseur : là où la classe suivie s'est arrêtée, sinon d'après les séances passées
  const suivie = ici < 0 ? undefined : parCase[ici].filter((r) => r.classe === d.reference && r.cle === rangee[ici].cle).sort((a, b) => b.at - a.at)[0];
  const partIci = ici < 0 ? 0 : suivie?.part ?? places[ici].faites / places[ici].n;
  let vu = "", finVue = false;
  const cases = places.map((p, i) => {
    const m = p.du && mois(p.du) !== vu ? (vu = mois(p.du)) : "", a = p.a;
    const avant = (entre.get(i) ?? []).map((t) => `<li class="an-sep" aria-label="${esc(t)}"><span>${esc(t)}</span></li>`).join("")
      + (p.trop && !finVue ? ((finVue = true), `<li class="an-sep fin"><span>Fin de l'année</span></li>`) : "");
    return `${avant}<li class="an-case ${p.etat} ${p.trop ? "trop" : ""} ${parCase[i].length ? "suivi" : ""}" data-rang="${i}" ${parCase[i].length ? `style="--large:${largeur(parCase[i])}px"` : ""} ${p.etat === "cours" ? `aria-current="step"` : ""}>
      <span class="an-mois">${esc(m)}</span><span class="an-voies">${surLigne[i].html}</span><span class="an-place" ${i === ici ? `style="--p:${(partIci * 100).toFixed(1)}%"` : ""}>${graduations(parCase[i].find((r) => r.cle === a.cle)?.feuilles ?? [])}${i === ici ? curseur : ""}</span>
      <article class="an-carte" data-cle="${esc(a.cle)}" data-glisser draggable="true">
        ${ouvrir(a, `${mini(a)}<span class="an-corps"><b>${esc(a.titre)}</b><small class="an-dates" title="${p.calendrier ? "Date du calendrier de la Centrale" : p.etat === "avant" ? "Placé avant l'atelier en cours, mais pas au calendrier de la classe" : "Date prévue, pas encore au calendrier de la Centrale"}">${esc(quand(p))}</small><small>${esc(detail(p))}${pendant.has(i) ? ` · ${esc(pendant.get(i)!.join(", "))}` : ""}</small>${bande(compteDe(a) as Record<Support, number>)}</span>`)}${reperesHtml(parCase[i], a.cle)}
        <span class="an-gestes"><button data-vers="-1" ${i ? "" : "disabled"} aria-label="Avancer « ${esc(a.titre)} » dans l'année" title="Plus tôt">${fleches[0]}</button><button data-vers="1" ${i < places.length - 1 ? "" : "disabled"} aria-label="Reculer « ${esc(a.titre)} » dans l'année" title="Plus tard">${fleches[1]}</button><span class="spacer"></span><button data-retirer aria-label="Retirer « ${esc(a.titre)} » de l'année" title="Retirer de l'année : il va dans « À placer »">×</button></span>
      </article></li>`;
  }).join("");

  const suite = places.filter((p) => p.etat === "venir"), trop = places.filter((p) => p.trop).length;
  const restantes = seances.filter((s) => s >= aujourdhui).length;
  const bilan = suite.length ? `${nb(suite.length, "atelier")} à venir, ${nb(suite.reduce((t, p) => t + p.n, 0), "séance")} pour ${restantes} d'ici juillet` : "";
  const reste = d.ateliers.filter((a) => !rangee.includes(a)), neufs = reste.filter((a) => !a.ancien), anciens = reste.filter((a) => a.ancien);
  const aPlacer = (a: Atelier) => `<article class="an-carte" data-cle="${esc(a.cle)}" data-glisser draggable="true">${ouvrir(a, `<span class="an-corps"><b>${esc(a.titre)}</b><small>${a.seances ? nb(a.seances, "séance") : "durée non indiquée"}</small></span>`)}<span class="an-gestes"><button data-placer title="Le mettre à la fin de l'année">Placer à la fin</button></span></article>`;
  const sansFiche = cal.etapes.filter((e) => !e.ateliers.length).map((e) => `${esc(e.ligne!.titre)}${e.ligne!.ouvre_le ? ` (${jour(e.ligne!.ouvre_le)})` : ""}`);
  return `<section class="ga-niveau an-niveau" data-niveau="${d.niveau}"><header><span class="va-niv" style="background:${d.couleur}">${d.niveau}e</span>
      <span class="muted">${esc(bilan)}</span>${trop ? `<span class="ga-tag alerte">${trop > 1 ? `${trop} ateliers ne tiennent pas` : "1 atelier ne tient pas"} dans l'année</span>` : ""}<span class="spacer"></span>
      ${annulations[annulations.length - 1]?.niveau === d.niveau ? `<button data-annuler title="Revenir à l'ordre et au repère d'avant">↶ Annuler</button>` : ""}${d.choix}</header>
    ${d.avertissement ? `<p class="hint">${d.avertissement}</p>` : ""}${d.seances.length ? "" : `<p class="hint">Emploi du temps non connu : dates comptées à une séance par semaine.</p>`}
    ${ici < 0 && places.length ? `<p class="an-depart">${curseur} <span class="muted">Aucun atelier en cours : glissez ce curseur sur celui que vous faites.</span></p>${reperesHtml(d.reperes.filter((r) => ou(r) < 0), "")}` : ""}
    ${places.length ? `<ol class="an-piste ${d.sens}" style="--marge:${marge}px">${cases}</ol>` : `<p class="hint">Aucun atelier placé dans l'année.</p>`}
    ${sansFiche.length ? `<p class="hint">Aussi au calendrier, sans fiche papier : ${sansFiche.join(", ")}.</p>` : ""}
    <div class="ga-reste" data-dehors><h4>À placer</h4><div class="an-reste">${neufs.map(aPlacer).join("") || `<p class="hint">Glissez ici un atelier à retirer de l'année.</p>`}</div>
      ${anciens.length ? `<details data-anciens ${ouverts.has(d.niveau) ? "open" : ""}><summary>Premiers ateliers 2025-2026 (${anciens.length})</summary><div class="an-reste">${anciens.map(aPlacer).join("")}</div></details>` : ""}</div></section>`;
}

/** Branche les gestes ; `redessiner` est appelé après chaque changement. */
export function brancherAnnee(root: HTMLElement, redessiner: () => void) {
  const etatDe = (el: Element) => etats.get(el.closest<HTMLElement>("[data-niveau]")!.dataset.niveau!)!;
  /** Garde de quoi annuler, puis change. */
  const changer = (e: Etat, f: () => void) => {
    const avant = [cleAnnee(e.d.essai), K_REPERE].map((k) => [k, localStorage.getItem(k)] as const);
    try { f(); } catch { return; }   // stockage indisponible
    annulations.push({ niveau: e.d.niveau, defaire: () => avant.forEach(([k, v]) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v))) });
    redessiner();
  };
  const poserRepere = (e: Etat, cle: string) => localStorage.setItem(K_REPERE, JSON.stringify({ ...reperes(), [cleRepere(e.d)]: { cle, le: e.aujourdhui } }));
  const repere = (e: Etat, i: number) => { const a = e.rangee[i]; if (a && i !== e.ici) changer(e, () => poserRepere(e, a.cle)); };
  /** Place un atelier au rang `vers` (compté sans lui) ; -1 : à placer. */
  const deplacer = (e: Etat, cle: string, vers: number) => {
    const a = e.d.ateliers.find((x) => x.cle === cle), de = e.rangee.findIndex((x) => x.cle === cle);
    if (!a || de === vers) return;
    changer(e, () => {
      placer(a, vers + 1, e.d.ateliers, e.d.essai, e.rangee);
      // l'atelier en cours s'en va : le curseur reste à sa place, sur celui qui la prend
      if (de !== e.ici || de < 0) return;
      const l = e.rangee.filter((x) => x !== a);
      if (vers >= 0) l.splice(vers, 0, a);
      const b = l[Math.min(e.ici, l.length - 1)];
      if (b) poserRepere(e, b.cle);
    });
  };

  root.querySelectorAll<HTMLElement>(".an-niveau").forEach((sec) => {
    const e = etatDe(sec), cle = (el: Element) => el.closest<HTMLElement>("[data-cle]")!.dataset.cle!;
    const clic = (sel: string, f: (el: HTMLElement) => void) => sec.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.onclick = () => f(el)));
    clic("[data-vers]", (el) => {
      const c = cle(el), sens = el.dataset.vers!;
      deplacer(e, c, e.rangee.findIndex((a) => a.cle === c) + +sens);
      // l'écran est redessiné : le même bouton garde la main, pour déplacer de plusieurs rangs
      [...root.querySelectorAll<HTMLElement>("[data-cle]")].find((x) => x.dataset.cle === c)?.querySelector<HTMLElement>(`[data-vers="${sens}"]`)?.focus();
    });
    clic("[data-retirer]", (el) => deplacer(e, cle(el), -1));
    clic("[data-placer]", (el) => deplacer(e, cle(el), e.rangee.length));
    clic("[data-annuler]", () => { annulations.pop()?.defaire(); redessiner(); });
    sec.querySelector<HTMLDetailsElement>("[data-anciens]")?.addEventListener("toggle", (ev) => { if ((ev.target as HTMLDetailsElement).open) ouverts.add(e.d.niveau); else ouverts.delete(e.d.niveau); });

    const curseur = sec.querySelector<HTMLElement>("[data-curseur]");
    if (curseur) curseur.onkeydown = (ev) => {
      const pas = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
      if (!pas) return;
      ev.preventDefault();
      repere(e, Math.max(0, e.ici + pas));
      root.querySelector<HTMLElement>(`[data-niveau="${e.d.niveau}"] [data-curseur]`)?.focus();
    };

    // glisser : une carte (se pose avant ou après celle qu'elle survole) ou le curseur (se pose sur une carte)
    let glisse: { curseur: true } | { cle: string } | null = null;
    const nettoyer = () => sec.querySelectorAll(".depot, .avant-ici, .apres-ici").forEach((x) => x.classList.remove("depot", "avant-ici", "apres-ici"));
    sec.querySelectorAll<HTMLElement>("[data-glisser], [data-curseur]").forEach((el) => {
      el.ondragstart = (ev) => {
        ev.stopPropagation();
        glisse = el.hasAttribute("data-curseur") ? { curseur: true } : { cle: cle(el) };
        ev.dataTransfer!.effectAllowed = "move"; ev.dataTransfer!.setData("text/plain", el.dataset.cle ?? "repere");
        el.classList.add("dragging");
      };
      el.ondragend = () => { glisse = null; el.classList.remove("dragging"); nettoyer(); };
    });
    const piste = sec.querySelector<HTMLElement>(".an-piste");
    if (piste) {
      const h = e.d.sens === "h";
      /** Case visée et côté, même entre deux cases. */
      const viser = (ev: DragEvent) => {
        const v = h ? ev.clientX : ev.clientY;
        let meilleur: { el: HTMLElement; apres: boolean; ecart: number } | null = null;
        for (const el of piste.querySelectorAll<HTMLElement>("[data-rang]")) {
          const r = el.getBoundingClientRect(), [debut, bout] = h ? [r.left, r.right] : [r.top, r.bottom], milieu = (debut + bout) / 2, ecart = Math.max(debut - v, v - bout, 0);   // l'atelier en cours est plus grand que les autres
          if (!meilleur || ecart < meilleur.ecart) meilleur = { el, apres: v > milieu, ecart };
        }
        return meilleur;
      };
      piste.ondragover = (ev) => {
        const c = glisse && viser(ev);
        if (!c) return;
        ev.preventDefault(); nettoyer();
        c.el.classList.add("curseur" in glisse! ? "depot" : c.apres ? "apres-ici" : "avant-ici");
        // la ligne défile quand on approche d'un bord
        const r = piste.getBoundingClientRect();
        if (h) piste.scrollLeft += ev.clientX > r.right - 60 ? 14 : ev.clientX < r.left + 60 ? -14 : 0;
      };
      piste.ondragleave = (ev) => { if (!piste.contains(ev.relatedTarget as Node)) nettoyer(); };
      piste.ondrop = (ev) => {
        const g = glisse, c = g && viser(ev);
        if (!g || !c) return;
        ev.preventDefault();
        const i = +c.el.dataset.rang!;
        if ("curseur" in g) { repere(e, i); return; }
        const de = e.rangee.findIndex((a) => a.cle === g.cle), rang = i + (c.apres ? 1 : 0);
        deplacer(e, g.cle, de >= 0 && de < rang ? rang - 1 : rang);
      };
      if (h) {
        // au départ : l'atelier en cours, et avant lui celui de la classe la moins avancée
        const place = (sel: string, avant: number) => { const el = piste.querySelector<HTMLElement>(sel); return el ? el.offsetLeft - avant : Infinity; };
        const debut = Math.min(place(".cours", piste.clientWidth / 4), place(".suivi", 30));
        piste.scrollLeft = defilement.get(e.d.niveau) ?? (debut === Infinity ? 0 : debut);
        piste.onscroll = () => defilement.set(e.d.niveau, piste.scrollLeft);
      }
    }
    const dehors = sec.querySelector<HTMLElement>("[data-dehors]")!;
    dehors.ondragover = (ev) => { if (glisse && "cle" in glisse) { ev.preventDefault(); nettoyer(); dehors.classList.add("depot"); } };
    dehors.ondragleave = (ev) => { if (!dehors.contains(ev.relatedTarget as Node)) dehors.classList.remove("depot"); };
    dehors.ondrop = (ev) => { if (glisse && "cle" in glisse) { ev.preventDefault(); deplacer(e, glisse.cle, -1); } };
  });
}

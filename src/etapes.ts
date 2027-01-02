// Lecture d'un atelier : séances, feuilles et étapes, avec leur support (papier, PC, tablette, matériel), d'après la
// charte : étiquettes « ORDI » / « PAPIER », questions numérotées en gras, « SEANCE 02 » dans l'en-tête, « Binôme A :
// minutes 9 à 22 ». Rien n'est écrit dans les feuilles ; ce que l'enseignant corrige à la main est gardé dans `doc.atelier`.
import { SHEET_KINDS, type Doc, type GroupNode, type Mat, type Page, type Paragraph, type SceneNode, type SheetKind, type TextNode } from "./model";
import { apply, mul } from "./geom";
import { layerKind, separerEvaluations, SHEET_OF, shortNames } from "./layerpages";
import { computeNumbering, prepareText, varsFor } from "./templates";

/** « deux » : étiquettes ORDI et PAPIER sur la même ligne, un binôme sur l'écran et l'autre sur papier. */
export type Support = "papier" | "ordi" | "deux" | "tablette" | "materiel";
export const SUPPORTS: Record<Support, { label: string; court: string }> = {
  papier: { label: "Papier", court: "Papier" },
  ordi: { label: "PC", court: "PC" },
  deux: { label: "PC et papier (chacun son tour, ou au choix)", court: "PC + papier" },
  tablette: { label: "Tablette", court: "Tablette" },
  materiel: { label: "Matériel (robot, maquette…)", court: "Matériel" },
};

/** Moment d'une étape : qui, de la minute… à la minute… */
export interface Creneau { qui: "A" | "B" | "tous"; de: number; a: number }
export interface Etape {
  cle: string;           // « P03/4.1 » : stable d'une ouverture à l'autre
  num: string;
  titre: string;
  support: Support;
  deduit: Support;       // support lu sur la feuille (avant correction à la main)
  etiquette: string;     // étiquette de la feuille qui l'a donné (« PAPIER + FICELLES »), vide sinon
  creneaux: Creneau[];
  outils: string[];      // logiciels cités (NetSim, mBlock…)
  ressources: string[];  // « 4 », « S1 »
  sous: Etape[];         // 4.1, 4.2…
  y: number;             // position sur la feuille (px)
  node: string;
}
export interface Feuille {
  id: string;
  page: number;          // feuille du document
  layer: string | null;  // calque, quand toutes les fiches sont les calques d'une même page (fichier Affinity)
  nom: string;           // P01, R02…
  kind: SheetKind;
  segpa: boolean;
  sequence: number | null; // « SEQ 02 » de l'en-tête
  seance: number | null;
  seanceFin: number | null; // « SEANCES 03-04 » : la feuille dure deux séances
  mission: string;       // « Ma mission : … », « Objectif : … »
  resume: string;        // « Résumé et objectif de l'atelier : … » du grand en-tête
  atelier: string;       // « ATELIER - Radar de recul » de l'en-tête
  niveau: string;        // chiffre de la pastille de niveau, en haut de la feuille
  vue: Page;             // la feuille élève, sans corrigé ni compétences (pour la miniature)
  etapes: Etape[];
  zones: { y: number; support: Support; texte: string }[]; // étiquettes, de haut en bas
}
export interface Seance { cle: string; titre: string; feuilles: Feuille[] }
export interface Atelier { seances: Seance[]; annexes: Feuille[] }

const CORR = /(_|\s|^)(corr(ig[ée])?|comp(etences?)?)(_|\s|$)/i;
/** « ORDI », « PAPIER : ressource 3 », « PAPIER + FICELLES » ; mais pas « PC 2 » (un ordinateur dessiné). */
const ETIQUETTE = /^(ORDI(?:NATEUR)?|PC|PAPIER|TABLETTE|IPAD|ROBOT|MAQUETTE|MAT[ÉE]RIEL)(\s*[+:&/(][\s\S]{0,40})?$/;
const LOGICIELS: [RegExp, string][] = [
  [/\bnetsim\b/i, "NetSim"], [/\bfilius\b/i, "Filius"], [/\btechnostudio\b/i, "TechnoStudio"], [/\b[ée]tabli\s*3d\b/i, "Établi 3D"],
  [/\bmblock\b/i, "mBlock"], [/\bmakecode\b/i, "MakeCode"], [/\bscratch\b/i, "Scratch"], [/\btinkercad\b/i, "Tinkercad"], [/\bfreecad\b/i, "FreeCAD"],
  [/\bonshape\b/i, "Onshape"], [/\bsketchup\b/i, "SketchUp"], [/\bdraw\.?io\b/i, "Draw.io"], [/\bpyxel\b/i, "Pyxel"], [/\bthonny\b/i, "Thonny"], [/\btableur\b/i, "Tableur"],
];
const RESSOURCE = /\bressources?\s+(?:n\s*°\s*)?(segpa\s+)?(s?\d+(?:\s*(?:,|et|à|-)\s*s?\d+)*)/giu;

const plat = (s: string) => s.replace(/[\s\u00a0\u202f]+/g, " ").trim();
const texteDe = (p: Paragraph) => p.runs.map((r) => r.text).join("");

/** « NetSim · e4-14 et e4-15 » : partie faite dans le logiciel, réponses sur la feuille. */
const NETSIM = /^NetSim\s*·\s*e?\d/i;

function supportEtiquette(t: string): Support {
  if (NETSIM.test(t)) return "deux";
  if (/^(ORDI|PC)/.test(t)) return "ordi";
  if (/^(TABLETTE|IPAD)/.test(t)) return "tablette";
  return /^PAPIER/.test(t) ? "papier" : "materiel";
}

/** « 9 et 10 » → 9, 10 ; « 6 à 8 » → 6, 7, 8 ; « SEGPA 2 » → S2. */
export function ressourcesDans(t: string): string[] {
  const out = new Set<string>();
  for (const m of t.matchAll(RESSOURCE)) {
    let avant: number | null = null;
    for (const x of m[2].matchAll(/(,|et|à|-)?\s*(s?)(\d+)/giu)) {
      const pre = x[2] || m[1] ? "S" : "", n = +x[3];
      if (/^(à|-)$/.test(x[1] ?? "") && avant !== null && n > avant && n - avant < 20) for (let k = avant + 1; k < n; k++) out.add(pre + k);
      out.add(pre + n);
      avant = n;
    }
  }
  return [...out];
}

const outilsDans = (t: string) => LOGICIELS.filter(([re]) => re.test(t)).map(([, n]) => n);

const MINUTES = /minutes?\s+(\d+)\s*(?:à|-|–)\s*(\d+)/i;
/** « Binôme A : minutes 9 à 22     Binôme B : minutes 23 à 36 », « (seul, minutes 5 à 9) ». */
function creneauxDans(t: string): Creneau[] {
  const out: Creneau[] = [];
  for (const m of t.matchAll(/bin[ôo]me\s+([AB])\s*:?\s*\(?\s*minutes?\s+(\d+)\s*(?:à|-|–)\s*(\d+)/giu)) out.push({ qui: m[1].toUpperCase() as "A" | "B", de: +m[2], a: +m[3] });
  if (!out.length) { const m = t.match(MINUTES); if (m) out.push({ qui: "tous", de: +m[1], a: +m[2] }); }
  return out.filter((c) => c.a > c.de);
}

/** Énoncé court, sans les horaires (ils sont dessinés à part). */
function titreCourt(t: string): string {
  const s = plat(t.replace(/bin[ôo]me\s+[AB]\s*:?\s*\(?\s*minutes?\s+\d+\s*(?:à|-|–)\s*\d+\)?/giu, " ")
    .replace(/,?\s*minutes?\s+\d+\s*(?:à|-|–)\s*\d+/giu, "").replace(/\(\s*\)/g, "")).replace(/ ([.,])/g, "$1");
  return s.length > 150 ? `${s.slice(0, 147).replace(/\s+\S*$/, "")}…` : s;
}

interface Texte { y: number; x: number; node: string; paras: { t: string; gras: boolean; y: number; numero: boolean }[] }

function textesDe(layers: GroupNode[], numeros: Map<Paragraph, string>, doc: Doc, vars: Record<string, string>): Texte[] {
  const out: Texte[] = [];
  const visite = (nodes: SceneNode[], m: Mat, racine: boolean) => {
    for (const n of nodes) {
      // un calque de fiche est lu même masqué (fichier Affinity : une seule fiche visible à la fois)
      if ((!n.visible && !racine) || (n.type === "group" && CORR.test(n.name))) continue;
      const nm = mul(m, n.transform);
      if (n.type === "group") visite(n.children, nm, false);
      else if (n.type === "text") {
        const pret: TextNode = prepareText(n, numeros, doc.numbering, vars);
        const h = Math.abs(nm[3]) || 1;
        let y = n.frame?.y ?? 0;
        const o = apply(nm, { x: n.frame?.x ?? 0, y });
        const paras = pret.paragraphs.map((p, i) => {
          const corps = Math.max(1, ...p.runs.map((r) => r.size));
          const ligne = { t: texteDe(p), gras: (p.runs.find((r) => r.text.trim())?.weight ?? 400) >= 600, y: o.y + (y - (n.frame?.y ?? 0)) * h, numero: !!numeros.get(n.paragraphs[i]) };
          y += (p.leading ?? corps * 1.2 * p.lineHeight) + p.spaceBefore + p.spaceAfter;   // une ligne par paragraphe : assez pour ordonner
          return ligne;
        });
        out.push({ y: o.y, x: o.x, node: n.id, paras });
      }
    }
  };
  visite(layers, [1, 0, 0, 1, 0, 0], true);
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** « 4.1 Écris… », « 5. À quatre… » : numéro en gras (charte), jamais un numéro de liste (suivi d'une tabulation). */
const NUMERO = /^\s*(\d{1,2}(?:\.\d{1,2}){0,2})(?:\s*[.)]\s*|[ \u00a0]+)(\S[\s\S]*)$/;

/** « A1 Dans chaque réseau… » : questions rangées par partie, sur les feuilles sans question « 1 », « 2 ». */
const NUMERO_LETTRE = /^\s*([A-H]\d{1,2})(?:\s*[.)]\s*|[ \u00a0]+)(\S[\s\S]*)$/;

function etapesDe(nom: string, kind: SheetKind, textes: Texte[], hauteur: number, corr: Record<string, Support>): Pick<Feuille, "etapes" | "zones"> {
  const marge = hauteur * 0.012;   // l'étiquette est sur la ligne de la question, à quelques pixels près
  const zones: Feuille["zones"] = [];
  for (const t of textes) {
    const texte = t.paras.length === 1 ? plat(t.paras[0].t) : "";
    if (!ETIQUETTE.test(texte) && !NETSIM.test(texte)) continue;
    const support = supportEtiquette(texte), avant = zones[zones.length - 1];
    if (avant && t.y - avant.y < marge) {   // ORDI et PAPIER côte à côte
      if (avant.support !== support) avant.support = "deux";
      avant.texte += ` · ${texte}`;
    } else zones.push({ y: t.y, support, texte });
  }
  const plates: Etape[] = [];
  const logiciel = new Set<Etape>();
  const parNum = new Map<string, Etape>();
  const mere = (num: string) => (num.includes(".") ? parNum.get(num.replace(/\.[^.]*$/, "")) : undefined);
  const lignes = textes.flatMap((t) => t.paras.map((p) => ({ ...p, node: t.node, x: t.x }))).sort((a, b) => a.y - b.y || a.x - b.x);
  const cherche = (re: RegExp) => lignes.map((l) => {
    const m = (l.gras || l.numero) && !/^\s*\d[\d.)]*\s*\t/.test(l.t) ? l.t.match(re) : null;
    // au moins deux lettres : « 100 Mbit » ou « 2.5 cm » dans une case ne sont pas des questions
    return m && /\p{L}{2}/u.test(m[2]) && plat(m[2]).length > 6 && !/^(=|Mbit|Mo|Go|cm|mm|min|s|V|A|°C)(?=[\s/]|$)/.test(m[2]) ? m : null;
  });
  let questions = cherche(NUMERO);
  if (!questions.some(Boolean)) questions = cherche(NUMERO_LETTRE);
  // une étiquette posée sur la ligne d'une question principale (« 3. ») ne vaut que pour elle ; ailleurs, jusqu'à la suivante
  const portee = new Map(zones.map((z) => [z, questions.find((m, i) => m && !m[1].includes(".") && Math.abs(lignes[i].y - z.y) < marge)?.[1] ?? null]));
  const zoneDe = (num: string, y: number) => {
    const z = [...zones].reverse().find((x) => x.y <= y + marge), n = z && portee.get(z);
    return z && (!n || num === n || num.startsWith(`${n}.`)) ? z : undefined;
  };
  lignes.forEach((l, i) => {
    const m = questions[i], num = m?.[1] ?? "";
    if (m && !parNum.has(num)) {
      const z = zoneDe(num, l.y), cle = `${nom}/${num}`;
      const e: Etape = { cle, num, titre: titreCourt(m[2]), deduit: z?.support ?? "papier", support: "papier", etiquette: z?.texte ?? "",
        creneaux: creneauxDans(l.t), outils: [], ressources: [], sous: [], y: l.y, node: l.node };
      if (kind === "fiche" && outilsDans(l.t).length) logiciel.add(e);
      plates.push(e);
      parNum.set(num, e);
    }
    const e = plates[plates.length - 1];
    if (!e || l.y > hauteur * 0.95) return;   // bandeau de fin de feuille
    for (const o of outilsDans(l.t)) if (!e.outils.includes(o)) e.outils.push(o);
    for (const r of ressourcesDans(l.t)) if (!e.ressources.includes(r)) e.ressources.push(r);
  });
  // 4.1 sous 4, 4.1.2 sous 4.1 ; sans question 4 sur la feuille, 4.1 reste au premier niveau
  const etapes: Etape[] = [];
  for (const e of plates) {
    // pas d'étiquette mais un logiciel cité (« complète le tableau, puis vérifie dans mBlock ») : les deux
    if (!e.etiquette && logiciel.has(e)) e.deduit = "deux";
    // une question corrigée à la main entraîne ses sous-questions, sauf celles corrigées elles-mêmes
    let c: Support | undefined = corr[e.cle];
    for (let p = mere(e.num); !c && p; p = mere(p.num)) c = corr[p.cle];
    e.support = c ?? e.deduit;
    (mere(e.num)?.sous ?? etapes).push(e);
  }
  return { etapes, zones };
}

/** « SEANCE 02 » → 2 ; « SEANCES 03-04 » → 3 et 4 ; sinon la variable « séance » de la feuille. */
function seanceDe(page: Page, textes: Texte[]): Pick<Feuille, "seance" | "seanceFin"> {
  for (const t of textes) for (const p of t.paras) {
    const m = p.t.match(/S[ÉE]ANCES?\s*(?:n\s*°\s*)?0*(\d+)(?:\s*(?:-|–|à|et)\s*0*(\d+))?/i);
    if (m) return { seance: +m[1], seanceFin: m[2] ? +m[2] : +m[1] };
  }
  const n = (page.fields?.["séance"] ?? page.fields?.seance ?? "").match(/\d+/);
  return { seance: n ? +n[0] : null, seanceFin: n ? +n[0] : null };
}

const sequenceDe = (page: Page, textes: Texte[]): number | null => {
  for (const t of textes) for (const p of t.paras) { const m = p.t.match(/\bS[ÉE]Q(?:UENCE)?\s*(?:n\s*°\s*)?0*(\d{1,2})\b/i); if (m) return +m[1]; }
  const n = (page.fields?.["séquence"] ?? page.fields?.sequence ?? "").match(/\d+/);
  return n ? +n[0] : null;
};

const phrase = (textes: Texte[], re: RegExp) => {
  for (const t of textes) for (const p of t.paras) { const m = plat(p.t).match(re); if (m && !/^[…. ]*$/.test(m[1])) return m[1]; }
  return "";
};

/** Feuilles du document : une page par fiche, ou une page dont chaque calque est une fiche (fichier Affinity). */
export function feuillesDe(doc: Doc): Feuille[] {
  const numeros = computeNumbering(doc);
  const corr = (doc.atelier?.supports ?? {}) as Record<string, Support>;
  const out: Feuille[] = [];
  doc.pages.forEach((page, i) => {
    const fiches = page.layers.filter((l) => layerKind(l.name) !== "autre" && !/^ARCHIVE/i.test(l.name) && !/_(corr|comp)$/i.test(l.name));
    const enCalques = fiches.length > 1;
    const noms = enCalques ? shortNames(fiches.map((l) => l.name)) : [page.name];
    const gabarit = doc.masters.find((m) => m.id === page.master);
    (enCalques ? fiches.map((l) => [l]) : [page.layers]).forEach((layers, k) => {
      const nom = noms[k];
      const kind = enCalques ? SHEET_OF[layerKind(layers[0].name)] : page.kind ?? SHEET_OF[layerKind(page.name)];
      const vars = varsFor(doc, i);
      const textes = textesDe(layers, numeros, doc, vars);
      const entete = gabarit ? textesDe(gabarit.layers, numeros, doc, vars) : [];
      const eleve = (l: GroupNode): GroupNode => ({ ...l, visible: enCalques || l.visible, children: l.children.filter((c) => !(c.type === "group" && CORR.test(c.name))) });
      out.push({
        id: enCalques ? layers[0].id : page.id, page: i, layer: enCalques ? layers[0].id : null, nom,
        kind,
        segpa: /segpa/i.test(enCalques ? layers[0].name : `${page.name} ${page.layers[0]?.name ?? ""}`),
        sequence: sequenceDe(page, [...entete, ...textes]),
        ...seanceDe(page, [...entete, ...textes]),
        mission: phrase(textes, /^(?:Ma mission|Objectif(?: de la s[ée]ance)?)\s*:\s*(.+)$/i),
        atelier: phrase([...entete, ...textes], /^ATELIER\s*[-–:]\s*(.+)$/),
        niveau: [...entete, ...textes].filter((t) => t.y < page.height * 0.08 && t.paras.length === 1).map((t) => plat(t.paras[0].t)).find((t) => /^[3-6]$/.test(t)) ?? "",
        resume: phrase([...entete, ...textes], /^R[ée]sum[ée](?: et objectif)?(?: de l.atelier)?\s*:\s*(.+)$/i),
        vue: { ...page, layers: layers.filter((l) => !CORR.test(l.name)).map(eleve) },
        ...etapesDe(nom, kind, textes, page.height, corr),
      });
    });
  });
  return out;
}

/** Séances dans l'ordre, puis la synthèse et chaque évaluation (la version SEGPA à part), et feuilles sans étape (ressources, fiches du professeur). */
export function lireAtelier(doc: Doc): Atelier {
  const seances = new Map<string, Seance & { ordre: number }>();
  const annexes: Feuille[] = [];
  for (const f of feuillesDe(doc)) {
    if (f.kind === "ressource" || f.kind === "evalres" || f.kind === "peda" || f.kind === "prof") { annexes.push(f); continue; }
    const bilan = f.kind !== "fiche" && f.seance === null;
    const cle = `${f.segpa ? "S" : ""}${bilan ? f.kind : f.seance !== null ? `${f.seance}-${f.seanceFin}` : `?${f.nom}`}`;
    const titre = `${f.segpa ? "SEGPA · " : ""}${bilan ? SHEET_KINDS[f.kind].label : f.seance !== null ? (f.seanceFin! > f.seance ? `Séances ${f.seance} et ${f.seanceFin}` : `Séance ${f.seance}`) : f.kind === "fiche" ? f.nom : SHEET_KINDS[f.kind].label}`;
    const s = seances.get(cle) ?? { cle, titre, feuilles: [], ordre: (f.segpa ? 1000 : 0) + (bilan ? 900 + SHEET_KINDS[f.kind].order : f.seance !== null ? f.seance + (f.seanceFin! - f.seance) / 100 : 500 + seances.size) };
    s.feuilles.push(f);
    seances.set(cle, s);
  }
  // dans un fichier Affinity, les calques vont du dernier au premier
  const rang = (a: Feuille, b: Feuille) => +a.segpa - +b.segpa || SHEET_KINDS[a.kind].order - SHEET_KINDS[b.kind].order || a.nom.localeCompare(b.nom, "fr", { numeric: true });
  for (const s of seances.values()) s.feuilles.sort(rang);
  // chaque évaluation à part (E01 et E02 : recto verso de la même ; E08 : une autre)
  const parties = [...seances.values()].sort((a, b) => a.ordre - b.ordre).flatMap((s) => (!/^S?eval$/.test(s.cle) ? [s]
    : separerEvaluations(s.feuilles, (f) => ({ name: f.nom, layers: f.vue.layers })).map((e, i) => ({ ...s, cle: `${s.cle}${i || ""}`, titre: `${s.feuilles[0].segpa && !/SEGPA/.test(e.titre) ? "SEGPA · " : ""}${e.titre}`, feuilles: e.feuilles }))));
  return { seances: parties, annexes: annexes.sort(rang) };
}

/** Étapes les plus fines (4.1, 4.2 plutôt que 4) : ce qu'on compte. */
export const fines = (l: Etape[]): Etape[] => l.flatMap((e) => (e.sous.length ? fines(e.sous) : [e]));
/** Support d'une question : celui de ses sous-questions quand il est le même partout, null si elles en mélangent. */
export function supportGlobal(e: Etape): Support | null {
  const l = new Set(fines([e]).map((x) => x.support));
  return l.size === 1 ? [...l][0] : null;
}

/** Titre écrit sur les feuilles, sinon celui du document, sinon le nom du fichier sans « AT_ ». */
export function titreAtelier(doc: Doc): string {
  const lu = lireAtelier(doc).seances.flatMap((s) => s.feuilles).find((f) => f.atelier)?.atelier;
  const champ = doc.fields.atelier !== doc.name ? doc.fields.atelier : "";
  return lu || champ || doc.name.replace(/^AT[_-]+/i, "").replace(/_+/g, " ").trim() || doc.name;
}
/** Niveau (« 4 ») : pastille d'une feuille, sinon nom du fichier, sinon réglage (un fichier Affinity importé porte 5e par défaut). */
export function niveauAtelier(doc: Doc): string {
  const lu = lireAtelier(doc).seances.flatMap((s) => s.feuilles).find((f) => f.niveau)?.niveau;
  return lu ?? doc.name.match(/(?:^|[^0-9])([3-6])e(?![a-z])/i)?.[1] ?? String(doc.fields.niveau ?? "").match(/[3-6]/)?.[0] ?? "";
}
/** Page blanche de départ : aucun atelier n'a été ouvert ni commencé. */
export const atelierVide = (doc: Doc) => doc.name === "Sans titre" && !doc.masters.length && doc.pages.every((p) => p.layers.every((l) => !l.children.length));

// Calques -> feuilles : dans les fichiers d'atelier, chaque fiche est un calque d'une même
// page A4 (P01… pages, R01… ressources, FichePeda, PROF…). On en fait des feuilles séparées
// en ne gardant que celles qui intéressent.
import { store, assetTrash } from "./store";
import { newDoc, uid, walk, SHEET_KINDS, type Doc, type GroupNode, type Page, type SceneNode, type SheetKind } from "./model";
import { cloneNode } from "./ops";

export interface LayerPagesOptions {
  layerIds: string[];
  corrections: "keep" | "hidden" | "remove"; // sous-calques « _Corr » (corrigés)
  removeSource: boolean;
  pruneAssets: boolean;
  target: "this" | "newTab";
}

/** Catégorie d'un calque d'après son nom (convention des ateliers). */
export type LayerKind = "peda" | "prof" | "page" | "ressource" | "synthese" | "eval" | "evalres" | "autre";
export function layerKind(name: string): LayerKind {
  const n = name.toUpperCase();
  const tok = (re: string) => new RegExp(`(^|[_\\s-])${re}([_\\s-]|$)`).test(n);
  if (/FICHE[\s_-]*PEDA/.test(n)) return "peda";
  if (tok("PROF")) return "prof";
  if (tok("S\\d{1,3}") || /SYNTH/.test(n)) return "synthese";
  if (tok("ER\\d{1,3}") || /(?<![A-Z])EVAL\w*[_\s-]*(R\d|RES)/.test(n)) return "evalres";
  if (tok("E\\d{1,3}") || /(?<![A-Z])EVAL/.test(n)) return "eval"; // mais pas « CHEVAL »
  if (tok("[PF]\\d{1,3}")) return "page"; // F1 : « feuille 1 »
  if (tok("R\\d{1,3}") || /RESSOURCE/.test(n)) return "ressource";
  return "autre";
}
export const SHEET_OF: Record<LayerKind, SheetKind> = { peda: "peda", prof: "prof", page: "fiche", ressource: "ressource", synthese: "synthese", eval: "eval", evalres: "evalres", autre: "fiche" };

/** Feuille de la version SEGPA (d'après son nom). */
export const estSegpa = (p: Pick<Page, "name">) => /SEGPA/i.test(p.name);

/** Ordre de la correction : feuilles P, synthèse S, évaluation E, ressources R ; puis la même suite pour la version SEGPA ; la fiche
 *  pédagogique, la fiche PROF et les copies « -BIS » (verso à imprimer) ferment la marche. La classe commence ainsi par P01. */
export function ordreFeuilles(pages: Pick<Page, "name" | "kind">[]): number[] {
  const type: Record<LayerKind, number> = { page: 0, autre: 0, synthese: 1, eval: 2, evalres: 3, ressource: 4, peda: 20, prof: 21 };
  const rang = ({ name, kind }: Pick<Page, "name" | "kind">): [number, number] => {
    const lu = layerKind(name), k = lu === "autre" && kind ? (Object.keys(SHEET_OF) as LayerKind[]).find((x) => SHEET_OF[x] === kind)! : lu;
    if (/-BIS\d*$|\(\d+\)$/i.test(name)) return [30, 0];
    // « Page 1 » : feuille sans type, à sa place ; EVAL vaut E01
    return [type[k] + (/SEGPA/i.test(name) ? 10 : 0), k === "autre" ? 0 : +(name.match(/(?:^|[_\s-])(?:ER|[PFSRE])(\d{1,3})(?!\d)/i)?.[1] ?? name.match(/EVAL(\d+)/i)?.[1] ?? 1)];
  };
  const rangs = pages.map(rang);
  return pages.map((_, i) => i).sort((a, b) => rangs[a][0] - rangs[b][0] || rangs[a][1] - rangs[b][1] || a - b);
}

/** Évaluations distinctes d'un atelier (E01 et E02 = recto verso de l'une, E08 à E11 = une autre). Une évaluation commence sur la
 *  feuille qui porte la ligne « Nom : » et la note totale ; celles qui suivent (« Verso », « Page 2 sur 4 ») en font partie. `l` : dans l'ordre. */
export function separerEvaluations<T>(l: T[], page: (x: T) => Pick<Page, "name" | "layers">): { titre: string; feuilles: T[] }[] {
  const out: { nom: string; total: number; noms: string[]; feuilles: T[] }[] = [];
  for (const x of l) {
    const p = page(x), lignes: string[] = [];
    walk(p.layers, (n) => { if (n.type === "text") lignes.push(...n.paragraphs.map((g) => g.runs.map((r) => r.text).join("").trim())); });
    // barème de l'évaluation (« …… / 20 »), pas celui d'une question
    const total = Math.max(0, ...lignes.map((t) => +(t.match(/^[….\s]*\/\s*(\d{1,3})$/)?.[1] ?? 0)).filter((n) => n >= 10));
    if (!out.length || (total && lignes.some((t) => /^Nom\s*:/i.test(t)) && !lignes.some((t) => /^(Verso|Page\s*[2-9])\b/i.test(t)))) {
      const nom = lignes.find((t) => /^[ÉE]VALUATION(?!\p{L})/iu.test(t))?.split(/\s+[-–:]\s+/)[0] ?? "";
      out.push({
        nom: nom && nom.length <= 40 ? `É${nom.slice(1).toLowerCase().replace("segpa", "SEGPA")}` : "Évaluation",
        total, noms: [], feuilles: [],
      });
    }
    const e = out[out.length - 1];
    e.feuilles.push(x); e.noms.push(p.name.match(/E(?:VAL)?\d{0,3}$/i)?.[0] ?? p.name);
  }
  return out.map((e) => ({
    titre: [e.nom, e.noms.length > 1 ? `${e.noms[0]} à ${e.noms[e.noms.length - 1]}` : e.noms[0], ...(e.total ? [`sur ${e.total}`] : [])].join(" · "),
    feuilles: e.feuilles,
  }));
}

/** Type d'une feuille : d'après son nom, sinon celui choisi dans le document. */
const typeFeuille = ({ name, kind }: Pick<Page, "name" | "kind">): SheetKind => { const k = layerKind(name); return k === "autre" ? kind ?? "fiche" : SHEET_OF[k]; };
const copie = (p: Pick<Page, "name">) => /-BIS\d*$|\(\d+\)$/i.test(p.name);   // verso à imprimer
/** Feuille du déroulé : feuille de travail, synthèse ou évaluation ; ni ressource, ni fiche du professeur, ni copie à imprimer. */
const duDeroule = (p: Page) => !copie(p) && ["fiche", "synthese", "eval"].includes(typeFeuille(p));

/** Feuille du déroulé avant (-1) ou après (1) la feuille `i`, dans la même version (classe ou SEGPA) ; null au bout.
 *  Depuis une feuille hors du déroulé (ressource…), la plus proche dans le document. */
export function feuilleVoisine(pages: Page[], i: number, sens: 1 | -1): number | null {
  if (!pages[i]) return null;
  const l = ordreFeuilles(pages).filter((k) => estSegpa(pages[k]) === estSegpa(pages[i]) && duDeroule(pages[k])), ici = l.indexOf(i);
  if (ici >= 0) return l[ici + sens] ?? null;
  const cote = l.filter((k) => (k - i) * sens > 0);
  return cote.length ? (sens > 0 ? Math.min(...cote) : Math.max(...cote)) : null;
}

/** Parties à présenter séparément : feuilles de la classe (P et S), chaque évaluation, le reste (`hors` du déroulé : ressources,
 *  fiches du professeur, copies), puis la même suite pour la version SEGPA. `feuilles` : rangs dans le document, dans l'ordre de la correction. */
export interface Partie { titre: string; segpa: boolean; evaluation: boolean; hors?: boolean; feuilles: number[] }
export function partiesFeuilles(pages: Page[]): Partie[] {
  const evaluation = (p: Page) => !copie(p) && typeFeuille(p) === "eval";
  const ordre = ordreFeuilles(pages), out: Partie[] = [];
  for (const segpa of [false, true]) {
    const l = ordre.filter((i) => estSegpa(pages[i]) === segpa), cours = l.filter((i) => duDeroule(pages[i]) && !evaluation(pages[i])), reste = l.filter((i) => !duDeroule(pages[i]));
    if (cours.length) out.push({ titre: segpa ? "Version SEGPA" : "Feuilles de la classe", segpa, evaluation: false, feuilles: cours });
    out.push(...separerEvaluations(l.filter((i) => evaluation(pages[i])), (i) => pages[i]).map((e) => ({ ...e, segpa, evaluation: true })));
    if (reste.length) out.push({ titre: segpa ? "Ressources SEGPA" : "Ressources et fiches du professeur", segpa, evaluation: false, hors: true, feuilles: reste });
  }
  return out;
}

const isCorrection = (n: SceneNode) => n.type === "group" && /(_|\s|^)corr(ig[ée])?(_|\s|$)/i.test(n.name);

/** Nom court de la feuille : « AT_Radar_P03 » -> « P03 » quand un préfixe commun existe. */
export function shortNames(names: string[]): string[] {
  if (names.length < 2) return names;
  let pre = names[0];
  for (const n of names) while (!n.startsWith(pre)) pre = pre.slice(0, -1);
  pre = pre.slice(0, pre.lastIndexOf("_") + 1);
  return pre.length >= 3 ? names.map((n) => n.slice(pre.length) || n) : names;
}

/** Garde seulement les images encore utilisées (pages et gabarits). */
export function pruneAssets(doc: Doc): number {
  const used = new Set<string>();
  for (const p of [...doc.pages, ...doc.masters]) walk(p.layers, (n) => { if (n.type === "image") used.add(n.asset); });
  let removed = 0;
  for (const k of Object.keys(doc.assets)) if (!used.has(k)) { assetTrash[k] = doc.assets[k]; delete doc.assets[k]; removed++; }
  return removed;
}

export function buildPages(src: Page, layers: GroupNode[], opts: LayerPagesOptions): Page[] {
  const names = shortNames(layers.map((l) => l.name));
  return layers.map((l, i) => {
    const layer = cloneNode(l);
    layer.visible = true;
    layer.tag ??= SHEET_KINDS[SHEET_OF[layerKind(l.name)]].tag;
    layer.isLayer = true;
    const prune = (g: GroupNode) => {
      g.children = g.children.filter((c) => !(opts.corrections === "remove" && isCorrection(c)));
      for (const c of g.children) {
        if (isCorrection(c)) c.visible = opts.corrections === "keep";
        if (c.type === "group") prune(c);
      }
    };
    prune(layer);
    return {
      ...structuredClone({ ...src, layers: [] }),
      id: uid("p"),
      name: names[i],
      kind: SHEET_OF[layerKind(l.name)],
      // charte : pas de ligne de découpe hors des feuilles d'atelier
      sections: SHEET_OF[layerKind(l.name)] === "fiche" ? src.sections : 1,
      layers: [layer],
      fields: { ...(src.fields ?? {}) },
    };
  });
}

/** Fiches empilées en calques sur une même page (fichier Affinity) → une feuille par fiche, dans l'ordre des calques : la
 *  Présentation montre des feuilles, et n'afficherait sinon que le calque visible. Les corrigés sont gardés, masqués.
 *  Un document déjà découpé n'est pas touché ; un calque sans fiche (« ARCHIVE… ») reste dans le fichier Affinity. */
export function separerFiches(pages: Page[]): { pages: Page[]; separees: number } {
  const out: Page[] = [], noms = new Set<string>();
  let separees = 0;
  const fichesDe = (p: Page) => (p.kind ? [] : p.layers.filter((l) => layerKind(l.name) !== "autre" && !/^ARCHIVE/i.test(l.name) && !/_(corr|comp)$/i.test(l.name)));
  for (const p of pages) if (fichesDe(p).length < 2) noms.add(p.name);
  for (const p of pages) {
    const fiches = fichesDe(p);
    if (fiches.length < 2) { out.push(p); continue; }
    for (const q of buildPages(p, fiches, { layerIds: [], corrections: "hidden", removeSource: false, pruneAssets: false, target: "this" })) {
      const nom = q.name;   // l'avancement des classes est repéré par le nom de la feuille : jamais deux fois le même
      for (let n = 2; noms.has(q.name); n++) q.name = `${nom} (${n})`;
      noms.add(q.name);
      out.push(q);
      separees++;
    }
  }
  return { pages: out, separees };
}

/** Convertit les calques choisis de la feuille courante. Renvoie un résumé. */
export function layersToPages(opts: LayerPagesOptions): string {
  const src = store.page;
  const layers = src.layers.filter((l) => opts.layerIds.includes(l.id));
  if (!layers.length) return "Aucun calque choisi.";
  const pages = buildPages(src, layers, opts);
  if (opts.target === "newTab") {
    const d = store.doc;
    const nd: Doc = {
      ...newDoc(`${d.name} (sélection)`),
      dpi: d.dpi, masters: structuredClone(d.masters), fields: { ...d.fields }, levelColors: { ...d.levelColors },
      numbering: { ...d.numbering }, assets: structuredClone(d.assets), pages,
    };
    nd.fields.atelier = d.fields.atelier ?? d.name;
    const removed = opts.pruneAssets ? pruneAssets(nd) : 0;
    store.openTab(nd);
    return `${pages.length} feuille(s) dans un nouvel onglet${removed ? `, ${removed} image(s) inutilisée(s) retirée(s)` : ""}.`;
  }
  let removed = 0;
  store.commit(() => {
    const i = store.doc.pages.indexOf(src);
    store.doc.pages.splice(i + 1, 0, ...pages);
    if (opts.removeSource) store.doc.pages.splice(i, 1);
    if (opts.pruneAssets) removed = pruneAssets(store.doc);
    store.pageIndex = opts.removeSource ? i : i + 1;
    store.selection = [];
    store.activeLayer = null;
  }, "doc");
  return `${pages.length} feuille(s) créée(s)${opts.removeSource ? ", feuille d'origine retirée" : ""}${removed ? `, ${removed} image(s) inutilisée(s) retirée(s)` : ""}.`;
}

// ------------------------------------------------------------------ boîte de dialogue

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

export function layerPagesDialog(done: (msg: string) => void) {
  document.querySelector(".modal")?.remove();
  const page = store.page;
  const layers = [...page.layers];
  const kinds = layers.map((l) => layerKind(l.name));
  const label: Record<LayerKind, string> = { peda: "Fiche péda", prof: "Prof", page: "Page", ressource: "Ressource", synthese: "Synthèse", eval: "Évaluation", evalres: "Ress. éval.", autre: "Autre" };
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<form class="modal-card wide">
    <h3>Calques → feuilles</h3>
    <p class="hint">Chaque calque coché devient une feuille, nommée d'après le calque. Les calques sont pris dans l'ordre du document.</p>
    <div class="btnrow wrap">
      <button type="button" data-q="page">Pages (P…)</button><button type="button" data-q="ressource">Ressources (R…)</button>
      <button type="button" data-q="eval">Évaluations (E…, EVAL)</button><button type="button" data-q="evalres">Ress. d'éval. (ER…)</button>
      <button type="button" data-q="synthese">Synthèse (S…)</button><button type="button" data-q="peda">Fiche péda</button><button type="button" data-q="prof">Prof</button>
      <button type="button" data-q="visible">Calques visibles</button><button type="button" data-q="all">Tout</button><button type="button" data-q="none">Aucun</button></div>
    <ul class="layer-pick">${layers.map((l, i) => {
      let objs = 0; walk(l.children, () => { objs++; });
      return `<li><label><input type="checkbox" value="${l.id}" ${kinds[i] !== "autre" ? "checked" : ""}>
        <span class="kind k-${kinds[i]}">${label[kinds[i]]}</span><span class="nm">${esc(l.name)}</span>
        <small>${l.visible ? "" : "masqué · "}${objs} objet(s)</small></label></li>`;
    }).join("")}</ul>
    <fieldset><legend>Options</legend>
      <label>Corrigés (sous-calques « _Corr ») :
        <select name="corr"><option value="hidden">gardés, masqués</option><option value="keep">gardés, visibles</option><option value="remove">retirés</option></select></label>
      <label><input type="checkbox" name="prune" checked> Retirer les images qui ne servent plus <small>allège le fichier</small></label>
      <label><input type="radio" name="target" value="this" checked> Dans ce document</label>
      <label class="indent"><input type="checkbox" name="remove" checked> Retirer la feuille d'origine</label>
      <label><input type="radio" name="target" value="newTab"> Dans un nouvel onglet <small>le document d'origine reste intact</small></label>
    </fieldset>
    <div class="btnrow end"><span class="count"></span><span class="spacer"></span><button type="button" data-k="cancel">Annuler</button><button type="submit" class="primary-inline">Créer les feuilles</button></div>
  </form>`;
  document.body.appendChild(box);
  const f = box.querySelector("form")!;
  const checks = [...f.querySelectorAll<HTMLInputElement>(".layer-pick input")];
  const count = () => { box.querySelector(".count")!.textContent = `${checks.filter((c) => c.checked).length} calque(s) choisi(s)`; };
  checks.forEach((c) => (c.onchange = count));
  count();
  f.querySelectorAll<HTMLElement>("[data-q]").forEach((b) => (b.onclick = () => {
    const q = b.dataset.q!;
    // un 2e clic sur « Pages » ou « Ressources » décoche le groupe
    const allOn = checks.every((c, j) => kinds[j] !== q || c.checked);
    checks.forEach((c, i) => {
      if (q === "all") c.checked = true;
      else if (q === "none") c.checked = false;
      else if (q === "visible") c.checked = layers[i].visible;
      else if (kinds[i] === q) c.checked = !allOn;
    });
    count();
  }));
  box.querySelector<HTMLElement>('[data-k="cancel"]')!.onclick = () => box.remove();
  f.onsubmit = (e) => {
    e.preventDefault();
    const ids = checks.filter((c) => c.checked).map((c) => c.value);
    if (!ids.length) return;
    const msg = layersToPages({
      layerIds: ids,
      corrections: (f.elements.namedItem("corr") as HTMLSelectElement).value as LayerPagesOptions["corrections"],
      removeSource: (f.elements.namedItem("remove") as HTMLInputElement).checked,
      pruneAssets: (f.elements.namedItem("prune") as HTMLInputElement).checked,
      target: (f.elements.namedItem("target") as RadioNodeList).value as LayerPagesOptions["target"],
    });
    box.remove();
    done(msg);
  };
}

// Panneaux latéraux : pages, calques, propriétés, disposition, données.
import { store } from "./store";
import { selectionBoxes, render as renderCanvas, zoomToFit, frameNode, nodeBox as nodeBoxOf, currentIsolation, enterIsolation, exitIsolation, isIsolated } from "./canvas";
import {
  isCorrection, DEFAULT_LEVEL_COLORS, newGroup, newLayer, newPage, uid, walk, NONE, solid, sectionRects, masterAreas, nextSheetName, SHEET_KINDS, type SheetKind,
  BLEND_MODES, type BlendMode, type Paint, type Paragraph, type Run, type SceneNode, type ShapeNode, type TextNode, type Page, type GroupNode,
} from "./model";
import { mul, rotateAt, rotationOf, scaleAt, translate, boxOfPoints, type Box } from "./geom";
import {
  alignSelection, arrange, convertToCurves, deleteSelection, distribute, duplicate, groupSelection,
  maskSelection, transformNode, ungroupSelection, cloneNode,
} from "./ops";
import { closeTextEditor, isEditingText, styleCommand, insertAtCaret } from "./textedit";
import { findVars, parseCsv, SCHEMES } from "./templates";
import { refreshCompetences, compPicker, setFramer, setIsolated, isolated, subByCode } from "./competences";
import { renderPage } from "./render";
import { competencePill, themeColor, fixLevel, LEVELS, charteMasters, makeTable, applyTemplate, templateFor, TEMPLATES, TEMPLATE_PREFIX } from "./charte";
import { tableCells, tableOf, tableSizes, layoutTable, growTable, mergeCells, wholeRange, type Range } from "./tableau";
import { startCharte, variantOf, palette, TEXT_STYLES, applyTextStyle } from "./charte";
import { builtinItems, deleteItem, instantiate, saveItem, userItems, assetsOf, type LibItem } from "./library";
import { embedAsset, relinkImage, canLinkFiles } from "./assets";
import { imageManager } from "./imagemanager";
import { booleanOp, BOOL_OPS, type BoolOp } from "./boolean";
import { viewCenter } from "./canvas";
import { layerPagesDialog, layerKind } from "./layerpages";
import { inv } from "./geom";
import { majPlier } from "./panneaux";

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// conversions d'unités
const toMm = (px: number) => (px / store.doc.dpi) * 25.4;
const fromMm = (mm: number) => (mm * store.doc.dpi) / 25.4;
const toPt = (px: number) => (px / store.doc.dpi) * 72;
const fromPt = (pt: number) => (pt * store.doc.dpi) / 72;
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

const FONTS = ["Arial", "Arial Narrow", "Arial Black", "Helvetica", "Verdana", "Tahoma", "Trebuchet MS", "Georgia", "Times New Roman", "Courier New", "Comic Sans MS", "Avenir Next", "Futura", "Gill Sans", "Open Sans", "Roboto", "Montserrat", "Lato", "OpenDyslexic"];

export function initPanels() {
  setFramer(frameNode);
  // pendant un réglage en direct (sélecteur de couleur), le panneau ne bouge pas
  store.on((why) => { if (why !== "live") refresh(); });
  document.addEventListener("textedit", () => refreshProps());
  document.addEventListener("feuilles-vues", () => { feuilleVue = ""; refreshPages(); });   // liste rouverte : la feuille choisie y est visible
  refresh();
}

function refresh() {
  refreshPages();
  refreshLayers();
  refreshLibrary();
  refreshCompetences(insertNodes);
  refreshProps();
  refreshData();
}

// ------------------------------------------------------------------ pages

const goPage = (i: number) => store.allerPage(i);

/** Nouvelle feuille : même format, mêmes parties, même gabarit (barres haut/bas ajoutées d'office). */
function nextPage(cur: Page, kind: SheetKind = cur.kind ?? "fiche"): Page {
  const p = newPage(cur.width, cur.height, nextSheetName(store.doc.pages, kind));
  p.kind = kind;
  p.sections = cur.sections; p.split = cur.split; p.master = cur.master; p.masterMode = cur.masterMode; p.background = cur.background;
  p.fields = { ...(cur.fields ?? {}) };
  // charte : découpe seulement sur les feuilles d'atelier, gabarit selon le type, couleur d'étiquette du calque
  if (kind !== "fiche") p.sections = 1;
  for (const l of p.layers) l.tag ??= SHEET_KINDS[kind].tag;
  // document à la charte : le modèle est copié dans le calque de la nouvelle feuille
  if (store.doc.charte) {
    if (p.master && isCharteMaster(p.master)) p.master = null;
    for (const l of p.layers) applyTemplate(l, templateFor(kind), kind);
  }
  return p;
}

const isCharteMaster = (id: string) => !!store.doc.masters.find((m) => m.id === id && m.name.startsWith("Charte · "));

/** Type de feuille d'un calque de page, d'après son nom (P01, R02, E01…) ou la feuille. */
function kindOfLayer(l: GroupNode, page: Page): SheetKind {
  const k = layerKind(l.name);
  const of: Record<string, SheetKind> = { peda: "peda", prof: "prof", page: "fiche", ressource: "ressource", synthese: "synthese", eval: "eval", evalres: "evalres" };
  return of[k] ?? page.kind ?? "fiche";
}

/** Copie les modèles de la charte dans chaque calque de page ; les gabarits de la charte sont retirés. */
export function copyCharteToLayers() {
  let n = 0;
  store.commit(() => {
    const d = store.doc;
    startCharte(d);
    let first = true;
    for (const p of d.pages) {
      if (p.master && isCharteMaster(p.master)) p.master = null;
      for (const l of p.layers) {
        const kind = kindOfLayer(l, p);
        applyTemplate(l, templateFor(kind, first && kind === "fiche"), kind);
        if (kind === "fiche") first = false;
        l.tag ??= SHEET_KINDS[kind].tag;
        n++;
      }
      if ((p.kind ?? "fiche") !== "fiche") p.sections = 1;
    }
    d.masters = d.masters.filter((m) => !m.name.startsWith("Charte · "));
  }, "doc");
  document.dispatchEvent(new CustomEvent("status", { detail: `Modèle de la charte copié dans ${n} calque(s) (groupe « ${TEMPLATE_PREFIX}… », verrouillé).` }));
}

/** Feuille montrée par la liste au dernier affichage : la liste ne défile d'elle-même que si elle change. */
let feuilleVue = "";
function refreshPages() {
  const el = $("#pages");
  const haut = el.querySelector(".page-list")?.scrollTop ?? 0;
  el.innerHTML = `
    <div class="panel-head"><h3>Feuilles <small class="courante">${esc(store.doc.pages[store.pageIndex]?.name ?? "")}</small></h3>
      <button data-a="add" title="Ajouter une feuille : fiche, ressource, évaluation… (même gabarit et même découpage)">＋ ▾</button>
      <button data-a="dup" title="Dupliquer la feuille">⧉</button>
      <button data-a="del" title="Supprimer la feuille">🗑</button>
      <button data-a="l2p" title="Calques → feuilles : faire une feuille de chaque calque choisi" ${store.editingMaster ? "disabled" : ""}>⇉</button>
      <button class="plier" data-plier="feuilles"></button></div>
    <ol class="page-list">${store.doc.pages.map((p, i) => `<li class="${!store.editingMaster && i === store.pageIndex ? "on" : ""}" data-i="${i}"><span class="num">${i + 1}</span><span class="kind-tag k-${p.kind ?? "fiche"}" title="${SHEET_KINDS[p.kind ?? "fiche"].label}">${SHEET_KINDS[p.kind ?? "fiche"].prefix}</span><span class="nm">${esc(p.name)}</span><span class="badge">${(p.sections ?? 1) > 1 ? `✂${p.sections}` : ""}${p.master ? " ▤" : ""}</span></li>`).join("")}</ol>
`;
  majPlier();
  // la liste est redessinée à chaque changement : elle reste où elle était, et la feuille choisie reste visible
  const liste = el.querySelector<HTMLElement>(".page-list")!, choisie = liste.querySelector<HTMLElement>("li.on");
  liste.scrollTop = haut;
  const vue = store.doc.pages[store.pageIndex]?.id ?? "";
  if (choisie && vue !== feuilleVue) {
    const y = choisie.offsetTop, h = choisie.offsetHeight;
    if (y < liste.scrollTop) liste.scrollTop = y - h;   // une ligne de plus : on voit qu'il y a une feuille avant
    else if (y + h > liste.scrollTop + liste.clientHeight) liste.scrollTop = y + 2 * h - liste.clientHeight;
  }
  feuilleVue = vue;
  el.querySelectorAll<HTMLElement>("li[data-i]").forEach((li) => {
    li.onclick = (e) => {
      // double-clic : lu ici, le 1er clic ayant redessiné la liste
      if (e.detail !== 2) { goPage(+li.dataset.i!); return; }
      const p = store.doc.pages[+li.dataset.i!];
      const name = prompt("Nom de la feuille (sert aussi à nommer les PDF)", p.name);
      if (name) store.commit(() => { p.name = name; });
    };
  });
  const cur = () => store.doc.pages[store.pageIndex];
  el.querySelector<HTMLElement>('[data-a="l2p"]')!.onclick = () => layerPagesDialog((msg) => document.dispatchEvent(new CustomEvent("status", { detail: msg })));
  el.querySelector<HTMLElement>('[data-a="add"]')!.onclick = (e) => {
    // menu des types de feuille
    document.querySelector(".pop-menu")?.remove();
    const m = document.createElement("div");
    m.className = "pop-menu menu-body";
    m.innerHTML = (Object.keys(SHEET_KINDS) as SheetKind[]).map((k) =>
      `<button data-k="${k}"><span class="kind-tag k-${k}">${SHEET_KINDS[k].prefix}</span> ${SHEET_KINDS[k].label}<small>nom ${nextSheetName(store.doc.pages, k)}, en-tête « ${SHEET_KINDS[k].entete} »</small></button>`).join("");
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    m.style.left = `${r.left}px`; m.style.top = `${r.bottom + 4}px`;
    document.body.appendChild(m);
    m.onclick = (ev) => {
      const k = (ev.target as HTMLElement).closest("button")?.dataset.k as SheetKind | undefined;
      m.remove();
      if (!k) return;
      store.commit(() => {
        store.doc.pages.splice(store.pageIndex + 1, 0, nextPage(cur(), k));
        store.pageIndex++; store.editingMaster = null; store.selection = [];
      });
    };
    setTimeout(() => document.addEventListener("click", function off(ev) { if (!m.contains(ev.target as Node)) { m.remove(); document.removeEventListener("click", off); } }), 0);
  };
  el.querySelector<HTMLElement>('[data-a="dup"]')!.onclick = () => store.commit(() => {
    const c = structuredClone(cur());
    c.id = uid("p");
    c.name += " (copie)";
    c.layers = c.layers.map((l) => cloneNode(l));
    store.doc.pages.splice(store.pageIndex + 1, 0, c);
    store.pageIndex++; store.editingMaster = null;
  });
  el.querySelector<HTMLElement>('[data-a="del"]')!.onclick = () => {
    if (store.doc.pages.length < 2 || !confirm(`Supprimer « ${cur().name} » ?`)) return;
    store.commit(() => { store.doc.pages.splice(store.pageIndex, 1); store.pageIndex = Math.max(0, store.pageIndex - 1); store.selection = []; });
  };
}

// ------------------------------------------------------------------ calques

/** Maj + clic : sélection de toutes les lignes entre le dernier clic et celle-ci. Un calque replié
 *  dans l'intervalle apporte son contenu ; un calque déplié est couvert par ses lignes. */
let rangeAnchor: string | null = null;
function selectRange(el: HTMLElement, from: string, to: string) {
  const rows = [...el.querySelectorAll<HTMLElement>("li[data-id]")];
  let a = rows.findIndex((r) => r.dataset.id === from), b = rows.findIndex((r) => r.dataset.id === to);
  if (a < 0) a = b;
  if (a > b) [a, b] = [b, a];
  const ids: string[] = [];
  for (const r of rows.slice(a, b + 1)) {
    const rid = r.dataset.id!;
    const layer = store.page.layers.find((l) => l.id === rid);
    if (layer) { if (!expanded.has(rid)) ids.push(...layer.children.filter((c) => !c.locked).map((c) => c.id)); }
    else if (!store.find(rid)?.node.locked) ids.push(rid);
  }
  // un élément et son groupe parent ne doivent pas être pris tous les deux
  const set = new Set(ids);
  const keep = ids.filter((id) => { let f = store.find(id); while (f && !store.page.layers.includes(f.parent)) { if (set.has(f.parent.id)) return false; f = store.find(f.parent.id); } return true; });
  store.scope = null;
  store.select([...new Set(keep)]);
}

/** Indicateur de compétences à droite du nom : points de couleur si le panneau est étroit,
 *  pastilles avec les codes s'il est assez large (requête de conteneur dans style.css). */
function compIndicator(codes: string[]) {
  const tip = codes.map((c) => `${c} – ${subByCode(c)?.title ?? ""}`).join("\n");
  return `<span class="comp-ind" title="${esc(tip)}">
    <span class="comp-dots">${codes.slice(0, 5).map((c) => `<i style="background:${themeColor(c)}"></i>`).join("")}${codes.length > 5 ? "+" : ""}</span>
    <span class="comp-chips">${codes.slice(0, 3).map((c) => `<button class="comp-chip" data-iso="${c}" style="--th:${themeColor(c)}" title="${esc(subByCode(c)?.title ?? c)} — cliquer pour isoler">${c}</button>`).join("")}${codes.length > 3 ? `<small>+${codes.length - 3}</small>` : ""}</span></span>`;
}

/** Pastilles de compétences réelles (imprimées) : groupe « …_Comp » dans le calque, à x = 8,
 *  à hauteur du haut de l'élément, une sous l'autre. Remplace un groupe _Comp existant du même élément. */
function placeCompPills(node: SceneNode, isLayer: boolean) {
  const b = nodeBoxOf(node.id);
  if (!b || !node.comp?.length) return;
  const layer = isLayer && node.type === "group" ? node : store.page.layers.find((l) => { let hit = false; walk([l], (x) => { if (x.id === node.id) hit = true; }); return hit; });
  if (!layer || layer.type !== "group") return;
  const name = `${node.name}_Comp`;
  const pills = node.comp.map((c, i) => { const p = competencePill(c, subByCode(c)?.title ?? ""); p.transform = [1, 0, 0, 1, 8, b.y + i * 50]; return p; });
  const g = newGroup(pills, name);
  g.transform = mulM(inv(store.cumulative(layer)), g.transform);
  store.commit(() => {
    layer.children = layer.children.filter((c) => c.name !== name);
    layer.children.push(g);
  });
}

/** Menu contextuel d'un calque ou d'un objet du panneau Calques. */
function layerMenu(x: number, y: number, node: SceneNode, isLayer: boolean) {
  document.querySelector(".pop-menu")?.remove();
  const m = document.createElement("div");
  m.className = "pop-menu menu-body";
  const g = node.type === "group" ? node : null;
  const tpl = isLayer && g ? g.children.find((c) => c.name.startsWith(TEMPLATE_PREFIX)) : undefined;
  const kind = isLayer && g ? kindOfLayer(g, store.page) : "fiche";
  m.innerHTML = `<button data-m="zoom">Zoom au plus près</button>
    <button data-m="iso">${isIsolated() ? "Quitter la vue isolée" : "Isoler (vue dédiée)"} <small>touche I</small></button>
    ${g ? `<button data-m="selall">Sélectionner le contenu</button>` : ""}
    <button data-m="comp">Compétences…${node.comp?.length ? ` <small>${esc(node.comp.join(", "))}</small>` : ""}</button>
    ${node.comp?.length ? `<button data-m="comppills">Poser les pastilles sur la feuille<small>objets imprimés, empilés dans la marge (groupe _Comp)</small></button>` : ""}
    <button data-m="rename">Renommer…</button>
    <button data-m="dup">${isLayer ? "Dupliquer le calque" : "Dupliquer"}<small>${isLayer ? "copie complète, placée au-dessus" : "copie à la même place, au-dessus"}</small></button>
    <button data-m="eye">${node.visible ? "Masquer" : "Afficher"}</button>
    <button data-m="lock">${node.locked ? "Déverrouiller" : "Verrouiller"}</button>
    ${isLayer ? `<hr><div class="menu-title">Modèle de la charte</div>${TEMPLATES.map((t, i) => `<button data-tpl="${i}">${tpl && (tpl.name === TEMPLATE_PREFIX + t || tpl.name.startsWith(`${TEMPLATE_PREFIX}${t} · `)) ? "✓ " : ""}${t}</button>`).join("")}
      ${tpl ? `<button data-m="untpl">Retirer le modèle</button>` : ""}` : ""}`;
  document.body.appendChild(m);
  m.style.left = `${Math.min(x, innerWidth - m.offsetWidth - 8)}px`;
  m.style.top = `${Math.min(y, innerHeight - m.offsetHeight - 8)}px`;
  const close = () => { m.remove(); document.removeEventListener("mousedown", off); };
  const off = (ev: MouseEvent) => { if (!m.contains(ev.target as Node)) close(); };
  setTimeout(() => document.addEventListener("mousedown", off), 0);
  m.onclick = (ev) => {
    const b = (ev.target as HTMLElement).closest("button");
    if (!b) return;
    close();
    const a = b.dataset.m;
    if (a === "zoom") frameNode(node.id);
    else if (a === "iso") { if (isIsolated()) exitIsolation(); else enterIsolation(store.selection.includes(node.id) ? store.selection : [node.id]); }
    else if (a === "comp") compPicker(node);
    else if (a === "comppills") placeCompPills(node, isLayer);
    else if (a === "selall" && g) {
      if (isLayer) { store.activeLayer = g.id; store.scope = null; }
      store.select(g.children.filter((c) => !c.locked && c.visible).map((c) => c.id));
    } else if (a === "rename") { const name = prompt("Nom", node.name); if (name) store.commit(() => { node.name = name; }); }
    else if (a === "dup") { if (isLayer && g) duplicateLayer(g); else duplicateInPlace(node); }
    else if (a === "eye") store.commit(() => { node.visible = !node.visible; });
    else if (a === "lock") store.commit(() => { node.locked = !node.locked; });
    else if (a === "untpl" && g) store.commit(() => { g.children = g.children.filter((c) => !c.name.startsWith(TEMPLATE_PREFIX)); });
    else if (b.dataset.tpl && g) store.commit(() => { applyTemplate(g, +b.dataset.tpl!, kind); startCharte(store.doc); });
  };
}

const svgIcon = (d: string) => `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const EYE_ON = svgIcon(`<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>`);
const EYE_OFF = svgIcon(`<path d="M2 6.5c1.2 1.6 3.3 3 6 3s4.8-1.4 6-3"/><path d="M4.2 8.7 3 10.3M8 9.5v1.8M11.8 8.7l1.2 1.6"/>`);
const LOCK_ON = svgIcon(`<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>`);
const LOCK_OFF = svgIcon(`<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/>`);

/** Œil / cadenas : appuyer puis glisser sur d'autres lignes applique le même état (une seule annulation). */
let toggleDrag: { key: "visible" | "locked"; value: boolean } | null = null;
function toggleTo(id: string, key: "visible" | "locked", value: boolean) {
  const node = store.page.layers.find((l) => l.id === id) ?? store.find(id)?.node;
  if (!node || node[key] === value) return;
  store.live(`toggle:${key}`, () => { node[key] = value; });
  const btn = document.querySelector<HTMLElement>(`#layers li[data-id="${id}"] [data-a="${key === "visible" ? "eye" : "lock"}"]`);
  if (btn) {
    btn.innerHTML = key === "visible" ? (value ? EYE_ON : EYE_OFF) : value ? LOCK_ON : LOCK_OFF;
    btn.classList.toggle(key === "visible" ? "off" : "on", key === "visible" ? !value : value);
    btn.closest("li")!.classList.toggle("hidden", key === "visible" && !value);
  }
}
document.addEventListener("mouseup", () => { if (toggleDrag) { toggleDrag = null; store.endLive(); } });

const ICON: Record<string, string> = { group: "▣", shape: "◆", path: "✎", text: "T", image: "🖼" };
const STEP_ICON = `<span class="step-ic" title="Étape de correction">⏵</span>`;
const expanded = new Set<string>(); // replié par défaut : un document importé compte des milliers d'objets

/** Copie complète d'un calque (nouveaux identifiants), placée juste au-dessus et rendue active. */
function correctionLayer() {
  const cur = store.layer();
  if (isCorrection(cur)) return;
  // un corrigé déjà là (calque, ou sous-calque importé d'Affinity) : on ne le crée pas une seconde fois
  const inside = cur.children.find(isCorrection);
  const old = store.page.layers.find((l) => l.name === `${cur.name}_Corr`);
  if (inside) { store.commit(() => { inside.visible = true; store.scope = null; store.selection = [inside.id]; }); return; }
  store.commit(() => {
    let l = old;
    if (!l) { l = newLayer(`${cur.name}_Corr`); l.tag = CORR_TAG; store.page.layers.splice(store.page.layers.indexOf(cur) + 1, 0, l); }
    l.visible = true;
    store.activeLayer = l.id;
    store.selection = [];
  });
}
function duplicateLayer(g: GroupNode) {
  store.commit(() => {
    const ls = store.page.layers;
    const c = cloneNode(g);
    c.name = `${g.name} copie`;
    ls.splice(ls.indexOf(g) + 1, 0, c);
    store.activeLayer = c.id;
    store.selection = [];
  });
}
/** Copie d'un élément de l'arborescence à la même place, juste au-dessus de lui dans son groupe. */
function duplicateInPlace(n: SceneNode) {
  const f = store.find(n.id);
  if (!f) return;
  store.commit(() => {
    const c = cloneNode(n);
    f.parent.children.splice(f.parent.children.indexOf(n) + 1, 0, c);
    store.selection = [c.id];
  });
}

/** Calque ou élément saisi dans l'arborescence (glisser-déposer). */
let treeDrag: { ids: string[]; layer: boolean } | null = null;
type DropZone = "before" | "after" | "in";
const clearDropMarks = (el: HTMLElement) => el.querySelectorAll(".drop-before, .drop-after, .drop-in").forEach((x) => x.classList.remove("drop-before", "drop-after", "drop-in"));
const contains = (n: SceneNode, id: string) => { let hit = false; walk([n], (x) => { if (x.id === id) hit = true; }); return hit; };

/** Où déposer sur cette ligne : au-dessus, en dessous, ou dedans (calque, groupe) ; null si impossible. */
function dropZone(li: HTMLElement, targetId: string, targetIsLayer: boolean, y: number): DropZone | null {
  const d = treeDrag;
  if (!d || d.ids.includes(targetId)) return null;
  const r = li.getBoundingClientRect(), t = (y - r.top) / r.height;
  if (d.layer) return targetIsLayer ? (t < 0.5 ? "before" : "after") : null; // un calque ne va qu'entre calques
  if (targetIsLayer) return "in";                                          // un élément déposé sur un calque y entre (au premier plan)
  const target = store.find(targetId);
  if (!target) return null;
  // pas de groupe déposé dans lui-même ou dans l'un de ses enfants
  for (const id of d.ids) { const n = store.find(id)?.node; if (n && contains(n, targetId)) return null; }
  if (target.parent.mask === target.node) return null;
  if (target.node.type === "group") return t < 0.25 ? "before" : t > 0.75 ? "after" : "in";
  return t < 0.5 ? "before" : "after";
}

/** Déplace les éléments (ou le calque) saisis ; la liste est à l'envers de la pile : « au-dessus » = devant. */
function dropInTree(d: { ids: string[]; layer: boolean }, targetId: string, targetIsLayer: boolean, zone: DropZone) {
  if (d.layer) {
    store.commit(() => {
      const ls = store.page.layers;
      const moving = ls.find((l) => l.id === d.ids[0]);
      const target = ls.find((l) => l.id === targetId);
      if (!moving || !target) return;
      ls.splice(ls.indexOf(moving), 1);
      ls.splice(ls.indexOf(target) + (zone === "before" ? 1 : 0), 0, moving);
      store.activeLayer = moving.id;
    });
    return;
  }
  // éléments dans l'ordre de la pile (du fond vers le devant), sans les masques
  const found = d.ids.map((id) => store.find(id)).filter((f): f is NonNullable<typeof f> => !!f && f.parent.mask !== f.node);
  if (!found.length) return;
  const targetLayer = targetIsLayer ? store.page.layers.find((l) => l.id === targetId) : null;
  const target = targetLayer ? null : store.find(targetId);
  const parent: GroupNode | undefined = targetLayer ?? (zone === "in" ? target?.node as GroupNode : target?.parent);
  if (!parent || parent.type !== "group") return;
  // repère du nouveau parent : l'élément garde sa place sur la feuille
  const B = store.cumulative(parent);
  const moves = found.map((f) => ({ node: f.node, A: store.parentCumulative(f.node.id), z: zIndexOf(f.node.id) })).sort((a, b) => a.z - b.z);
  store.commit(() => {
    for (const m of moves) {
      const f = store.find(m.node.id)!;
      f.parent.children.splice(f.parent.children.indexOf(m.node), 1);
      m.node.transform = mul(inv(B), mul(m.A, m.node.transform));
    }
    const kids = parent.children;
    const at = zone === "in" ? kids.length : kids.indexOf(target!.node) + (zone === "before" ? 1 : 0);
    kids.splice(at, 0, ...moves.map((m) => m.node));
    store.selection = moves.map((m) => m.node.id);
    const layer = store.page.layers.find((l) => contains(l, moves[0].node.id));
    if (layer) store.activeLayer = layer.id;
  });
}

/** Rang dans la pile de la feuille (pour garder l'ordre de plusieurs éléments déplacés ensemble). */
function zIndexOf(id: string): number {
  let i = 0, at = -1;
  walk(store.page.layers, (n) => { if (n.id === id) at = i; i++; });
  return at;
}

/** Renommer sur place (double-clic sur le nom) : Entrée valide, Échap annule. */
function renameInline(li: HTMLElement, node: SceneNode) {
  const nm = li.querySelector<HTMLElement>(".nm");
  if (!nm || li.querySelector("input.rename")) return;
  const inp = document.createElement("input");
  inp.className = "rename";
  inp.value = node.name ?? "";
  nm.replaceWith(inp);
  li.draggable = false;
  inp.focus();
  inp.select();
  let done = false;
  const finish = (ok: boolean) => {
    if (done) return;
    done = true;
    const name = inp.value.trim();
    if (ok && name && name !== node.name) store.commit(() => { node.name = name; });
    else refreshLayers();
  };
  inp.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  };
  inp.onblur = () => finish(true);
  for (const t of ["click", "dblclick", "mousedown"] as const) inp.addEventListener(t, (e) => e.stopPropagation());
}

/** Feuille dont les calques sont affichés : en changeant, la liste repart du haut et le calque de la feuille s'ouvre. */
let calquesDe = "";
function refreshLayers() {
  const el = $("#layers");
  const nouvelle = store.page.id !== calquesDe;
  if (nouvelle) { calquesDe = store.page.id; expanded.add(store.layer().id); }
  for (const id of store.selection) {
    let f = store.find(id);
    while (f) { expanded.add(f.parent.id); f = store.find(f.parent.id); }
    const layer = store.page.layers.find((l) => { let hit = false; walkIds(l, (x) => { if (x === id) hit = true; }); return hit; });
    if (layer) expanded.add(layer.id);
  }
  const sel = new Set(store.selection);
  const active = store.layer().id;
  const rows: string[] = [];
  const keep = currentIsolation();
  const row = (n: SceneNode, depth: number, isLayer: boolean) => {
    if (keep && !keep.has(n.id)) return; // compétence isolée : on n'affiche que ses calques
    const kids = n.type === "group" ? [...n.children].reverse() : [];
    const hasKids = kids.length > 0 || (n.type === "group" && !!n.mask);
    rows.push(`<li class="${sel.has(n.id) ? "sel" : ""} ${isLayer ? "layer" : ""} ${isLayer && n.id === active ? "active" : ""} ${n.visible ? "" : "hidden"}" data-id="${n.id}" style="--d:${depth};--row-tag:${n.tag ?? "transparent"}">
      <button class="tw" data-a="tw">${hasKids ? (expanded.has(n.id) ? "▾" : "▸") : ""}</button>
      <button class="eye ${n.visible ? "" : "off"}" data-a="eye" title="${n.visible ? "Masquer" : "Afficher"} (glisser pour plusieurs)">${n.visible ? EYE_ON : EYE_OFF}</button>
      <button class="lock ${n.locked ? "on" : ""}" data-a="lock" title="${n.locked ? "Déverrouiller" : "Verrouiller"} (glisser pour plusieurs)">${n.locked ? LOCK_ON : LOCK_OFF}</button>
      ${isLayer || n.type === "group" ? `<button class="tag" data-a="tag" title="Couleur du calque / groupe" style="--tag:${n.tag ?? "transparent"}"></button>` : ""}
      <span class="ic">${isLayer ? (n.type === "group" && n.anchor && n.anchor !== "none" ? (n.anchor === "top" ? "⤒" : "⤓") : "≡") : n.type === "group" && n.mask ? "◐" : ICON[n.type]}</span>
      <span class="nm">${esc(n.name || "")}</span>${n.step ? STEP_ICON : ""}${n.comp?.length ? compIndicator(n.comp) : ""}</li>`);
    if (hasKids && expanded.has(n.id)) {
      for (const k of kids) row(k, depth + 1, false);
      if (n.type === "group" && n.mask) row(n.mask, depth + 1, false);
    }
  };
  for (const l of [...store.page.layers].reverse()) row(l, 0, true);
  el.innerHTML = `
    <div class="panel-head"><h3>Calques <small class="courante">${esc(store.page.name)}</small></h3>
      <button data-a="new" title="Nouveau calque">＋</button>
      <button data-a="corr" title="Calque de correction du calque actif (« …_Corr ») : créé s'il n'existe pas, puis choisi. Le texte y est vert et gras ; il se révèle étape par étape en présentation.">✓ Corr</button>
      <button data-a="duplayer" title="Dupliquer le calque actif (copie complète, placée au-dessus)">⧉</button>
      <button data-a="up" title="Monter">▲</button>
      <button data-a="down" title="Descendre">▼</button>
      <button data-a="dellayer" title="Supprimer le calque actif">🗑</button></div>
    <ul class="tree">${rows.join("")}</ul>`;
  if (nouvelle) el.scrollTop = 0;
  // pastilles de compétences à droite du nom : un clic isole la compétence (sans sélectionner la ligne)
  el.querySelectorAll<HTMLElement>("li .comp-chip").forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    setIsolated(isolated === b.dataset.iso ? null : b.dataset.iso!);
  }));
  el.querySelectorAll<HTMLElement>("li[data-id]").forEach((li) => {
    const id = li.dataset.id!;
    const isLayer = li.classList.contains("layer");
    li.querySelectorAll<HTMLElement>('[data-a="eye"], [data-a="lock"]').forEach((btn) => {
      const key = btn.dataset.a === "eye" ? "visible" : "locked";
      btn.onmousedown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const node = isLayer ? store.page.layers.find((l) => l.id === id) : store.find(id)?.node;
        if (!node) return;
        toggleDrag = { key, value: !node[key] };
        toggleTo(id, key, toggleDrag.value);
      };
      btn.onmouseenter = () => { if (toggleDrag?.key === key) toggleTo(id, key, toggleDrag.value); };
      btn.ondblclick = (e) => e.stopPropagation(); // pas de cadrage en cliquant vite sur l'œil
    });
    li.oncontextmenu = (e) => {
      e.preventDefault();
      const node = isLayer ? store.page.layers.find((l) => l.id === id) : store.find(id)?.node;
      if (node) layerMenu(e.clientX, e.clientY, node, isLayer);
    };
    li.onclick = (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset.a;
      const node = isLayer ? store.page.layers.find((l) => l.id === id)! : store.find(id)?.node;
      if (!node) return;
      // Double-clic lu ici : le 1er clic redessine la liste, l'évènement dblclick n'arrive jamais sur la ligne.
      // Sur le nom (ou avec ⌥) : renommer sur place ; ailleurs sur la ligne : cadrer l'élément.
      if (e.detail === 2 && !a) {
        if (e.altKey || (e.target as HTMLElement).closest(".nm")) renameInline(li, node); else frameNode(id);
        return;
      }
      if (a === "tw") { expanded.has(id) ? expanded.delete(id) : expanded.add(id); refreshLayers(); return; }
      if (a === "eye" || a === "lock") return; // géré à l'appui (voir onmousedown)
      if (a === "tag") { tagPicker(e.target as HTMLElement, node.tag ?? null, (c) => store.commit(() => { node.tag = c; })); return; }
      if (e.shiftKey && rangeAnchor && rangeAnchor !== id) { selectRange(el, rangeAnchor, id); return; }
      if (isLayer) { rangeAnchor = id; store.activeLayer = id; store.selection = []; store.emit("selection"); refreshLayers(); return; }
      const f = store.find(id);
      if (e.metaKey || e.ctrlKey) {
        // ⌘/Ctrl + clic : ajouter ou retirer un élément
        store.scope = null;
        store.select(store.selection.includes(id) ? store.selection.filter((x) => x !== id) : [...store.selection, id]);
      } else {
        store.scope = f && !store.page.layers.includes(f.parent) ? f.parent.id : null;
        store.select([id]);
      }
      rangeAnchor = id;
    };
    // glisser-déposer : changer l'ordre des calques, ranger un élément dans un autre calque ou groupe
    li.draggable = true;
    li.ondragstart = (e) => {
      if ((e.target as HTMLElement).closest("input")) { e.preventDefault(); return; }
      const ids = isLayer ? [id] : store.selection.includes(id) ? store.selection.filter((x) => !store.page.layers.some((l) => l.id === x)) : [id];
      treeDrag = { ids, layer: isLayer };
      e.dataTransfer!.effectAllowed = "move";
      e.dataTransfer!.setData("text/plain", ids.join(","));
      li.classList.add("dragging");
    };
    li.ondragend = () => { treeDrag = null; li.classList.remove("dragging"); clearDropMarks(el); };
    li.ondragover = (e) => {
      const zone = treeDrag && dropZone(li, id, isLayer, e.clientY);
      if (!zone) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "move";
      clearDropMarks(el);
      li.classList.add(`drop-${zone}`);
    };
    li.ondragleave = (e) => { if (!li.contains(e.relatedTarget as Node)) li.classList.remove("drop-before", "drop-after", "drop-in"); };
    li.ondrop = (e) => {
      e.preventDefault();
      const zone = treeDrag && dropZone(li, id, isLayer, e.clientY);
      const d = treeDrag;
      treeDrag = null;
      clearDropMarks(el);
      if (zone && d) dropInTree(d, id, isLayer, zone);
    };
  });
  const L = () => store.page.layers.findIndex((l) => l.id === store.layer().id);
  el.querySelector<HTMLElement>('[data-a="new"]')!.onclick = () => store.commit(() => {
    const l = newLayer(`Calque ${store.page.layers.length + 1}`);
    store.page.layers.splice(L() + 1, 0, l);
    store.activeLayer = l.id;
  });
  el.querySelector<HTMLElement>('[data-a="corr"]')!.onclick = () => correctionLayer();
  el.querySelector<HTMLElement>('[data-a="duplayer"]')!.onclick = () => duplicateLayer(store.layer());
  el.querySelector<HTMLElement>('[data-a="up"]')!.onclick = () => store.selection.length ? arrange("up") : store.commit(() => {
    const i = L(), ls = store.page.layers;
    if (i < ls.length - 1) [ls[i], ls[i + 1]] = [ls[i + 1], ls[i]];
  });
  el.querySelector<HTMLElement>('[data-a="down"]')!.onclick = () => store.selection.length ? arrange("down") : store.commit(() => {
    const i = L(), ls = store.page.layers;
    if (i > 0) [ls[i], ls[i - 1]] = [ls[i - 1], ls[i]];
  });
  el.querySelector<HTMLElement>('[data-a="dellayer"]')!.onclick = () => {
    if (store.page.layers.length < 2) return;
    const l = store.layer();
    if (!confirm(`Supprimer le calque « ${l.name} » et son contenu ?`)) return;
    store.commit(() => { store.page.layers = store.page.layers.filter((x) => x !== l); store.activeLayer = null; store.selection = []; });
  };
}

const CORR_TAG = "#009646"; // vert des corrigés
const TAGS = ["#e74c3c", "#e67e22", "#f1c40f", "#2ecc71", "#1abc9c", "#3498db", "#9b59b6", "#95a5a6"];
function tagPicker(anchor: HTMLElement, cur: string | null, set: (c: string | null) => void) {
  document.querySelector(".tag-pop")?.remove();
  const pop = document.createElement("div");
  pop.className = "tag-pop";
  pop.innerHTML = TAGS.map((c) => `<button style="background:${c}" data-c="${c}" class="${c === cur ? "on" : ""}"></button>`).join("") + `<button data-c="" title="Aucune">✕</button>`;
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${r.left}px`; pop.style.top = `${r.bottom + 4}px`;
  document.body.appendChild(pop);
  pop.onclick = (e) => {
    const c = (e.target as HTMLElement).dataset.c;
    if (c !== undefined) set(c || null);
    pop.remove();
  };
  setTimeout(() => document.addEventListener("click", function off(ev) { if (!pop.contains(ev.target as Node)) { pop.remove(); document.removeEventListener("click", off); } }), 0);
}

function walkIds(n: SceneNode, fn: (id: string) => void) {
  fn(n.id);
  if (n.type === "group") { n.children.forEach((c) => walkIds(c, fn)); if (n.mask) walkIds(n.mask, fn); }
}

// ------------------------------------------------------------------ bibliothèque

let userLib: LibItem[] = [];
userItems().then((l) => { userLib = l; refreshLibrary(); });

function placeItem(item: LibItem): { M: [number, number, number, number, number, number] } {
  // partie de feuille sous le centre de la vue
  const c = viewCenter();
  const rects = store.editingMaster ? [{ x: 0, y: 0, w: store.page.width, h: store.page.height }] : sectionRects(store.page);
  const r = rects.find((q) => c.x >= q.x && c.x < q.x + q.w && c.y >= q.y && c.y < q.y + q.h) ?? rects[0];
  const s = r.w / 2480;
  const { x, y, from } = item.place;
  if (from === "top") return { M: [s, 0, 0, s, r.x + x * s, r.y + y * s] };
  if (from === "bottom") return { M: [s, 0, 0, s, r.x + x * s, r.y + r.h - y * s] };
  return { M: [s, 0, 0, s, r.x + x * s, c.y] };
}

/** Insère des objets construits à la volée (compétences…), au centre de la vue. */
export function insertNodes(name: string, nodes: SceneNode[], x: number) {
  insertItem({ id: uid(), name, kind: "objects", place: { x, y: 0, from: "center" }, nodes, assets: {} });
}
export const refreshCompetencesPanel = () => refreshCompetences(insertNodes);

function insertItem(item: LibItem) {
  store.commit(() => {
    const nodes = instantiate(item, store.doc);
    const { M } = placeItem(item);
    if (item.kind === "layer") {
      const l = newLayer(item.name);
      if (store.editingMaster) l.anchor = item.place.from === "bottom" ? "bottom" : "top";
      l.children = nodes.map((n) => { n.transform = mulM(M, n.transform); return n; });
      store.page.layers.push(l);
      store.activeLayer = l.id;
      store.selection = [];
      return;
    }
    const layer = store.drawLayer();
    const L = store.cumulative(layer);
    const ids: string[] = [];
    for (const n of nodes) {
      n.transform = mulM(inv(L), mulM(M, n.transform));
      layer.children.push(n);
      ids.push(n.id);
    }
    store.isoAdd(ids);
    store.selection = ids;
  });
}

const mulM = (m: number[], n: number[]): [number, number, number, number, number, number] =>
  [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

async function saveSelectionToLibrary(kind: "objects" | "layer") {
  let nodes: SceneNode[];
  let name: string;
  if (kind === "layer") {
    const l = store.layer();
    nodes = l.children.map((n) => ({ ...structuredClone(n), transform: mulM(store.cumulative(l), n.transform) }));
    name = l.name;
  } else {
    const sel = store.selected();
    if (!sel.length) return;
    nodes = sel.map((n) => ({ ...structuredClone(n), transform: mulM(store.parentCumulative(n.id), n.transform) }));
    name = sel.length === 1 ? sel[0].name : "Bloc";
  }
  const label = prompt("Nom du bloc dans la bibliothèque", name);
  if (!label) return;
  // origine du bloc : coin haut-gauche de sa boîte, sur une feuille de 2480 px
  const boxes = [...selectionBoxes().values()];
  let x0 = 0, y0 = 0;
  if (kind === "objects" && boxes.length) { x0 = Math.min(...boxes.map((b) => b.x)); y0 = Math.min(...boxes.map((b) => b.y)); }
  const s = 2480 / sectionRects(store.page)[0].w;
  for (const n of nodes) n.transform = mulM([s, 0, 0, s, -x0 * s, -y0 * s], n.transform);
  const fromBottom = kind === "objects" && y0 > store.page.height / 2;
  const item: LibItem = {
    id: uid("lib"), name: label, kind, nodes, assets: assetsOf(nodes, store.doc),
    place: kind === "layer" ? { x: 0, y: 0, from: "top" } : fromBottom ? { x: x0 * s, y: (store.page.height - y0) * s, from: "bottom" } : { x: x0 * s, y: y0 * s, from: "top" },
  };
  await saveItem(item);
  userLib = await userItems();
  refreshLibrary();
}

function refreshLibrary() {
  const el = document.querySelector<HTMLElement>("#library");
  if (!el) return;
  const items = [...builtinItems(variantOf(store.doc)), ...userLib];
  el.innerHTML = `<div class="panel-head"><h3>Bibliothèque</h3>
      <button data-a="save-sel" title="Ajouter la sélection à la bibliothèque">＋ Sélection</button>
      <button data-a="save-layer" title="Enregistrer le calque actif comme modèle">＋ Calque</button></div>
    <ul class="lib">${items.map((it) => `<li data-id="${it.id}" title="Cliquer pour insérer${it.place.from === "top" ? " (en haut de la partie)" : it.place.from === "bottom" ? " (en bas de la partie)" : ""}">
      <span class="ic">${it.kind === "layer" ? "≡" : it.place.from === "top" ? "⤒" : it.place.from === "bottom" ? "⤓" : "◆"}</span><span class="nm">${esc(it.name)}</span>
      ${it.builtin ? "" : `<button data-a="lib-del" title="Retirer de la bibliothèque">✕</button>`}</li>`).join("")}</ul>
    <p class="hint">Les blocs utilisent les variables <code>{{atelier}}</code>, <code>{{séquence}}</code>, <code>{{feuille}}</code>, <code>{{niveau}}</code> : réglez-les dans Document quand rien n'est sélectionné.</p>`;
  el.querySelectorAll<HTMLElement>("li[data-id]").forEach((li) => {
    li.onclick = async (e) => {
      const it = items.find((x) => x.id === li.dataset.id)!;
      if ((e.target as HTMLElement).dataset.a === "lib-del") {
        if (!confirm(`Retirer « ${it.name} » de la bibliothèque ?`)) return;
        await deleteItem(it.id); userLib = await userItems(); refreshLibrary(); return;
      }
      insertItem(it);
    };
  });
  el.querySelector<HTMLElement>('[data-a="save-sel"]')!.onclick = () => saveSelectionToLibrary("objects");
  el.querySelector<HTMLElement>('[data-a="save-layer"]')!.onclick = () => saveSelectionToLibrary("layer");
}

// ------------------------------------------------------------------ propriétés

function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  return boxOfPoints(boxes.flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]));
}

/** Champ du panneau : libellé au-dessus, unité affichée dans le champ, à droite. */
const field = (label: string, key: string, value: string, unit = "") =>
  `<label class="fld"><span>${label}</span><span class="inp${unit ? " has-unit" : ""}"><input data-k="${key}" value="${esc(value)}" inputmode="decimal">${unit ? `<i>${unit}</i>` : ""}</span></label>`;

function paintEditor(prefix: string, p: Paint, allowNone = true) {
  const type = p.type;
  const color = p.type === "solid" ? p.color : p.type !== "none" ? p.stops[0]?.color ?? "#000000" : "#000000";
  const color2 = p.type === "linear" || p.type === "radial" ? p.stops[p.stops.length - 1]?.color ?? "#ffffff" : "#ffffff";
  const op = p.type === "solid" ? p.opacity : 1;
  return `<div class="paint">
    <select data-k="${prefix}.type">${allowNone ? `<option value="none" ${type === "none" ? "selected" : ""}>Aucun</option>` : ""}
      <option value="solid" ${type === "solid" ? "selected" : ""}>Uni</option>
      <option value="linear" ${type === "linear" ? "selected" : ""}>Dégradé</option></select>
    ${type !== "none" ? `<input type="color" data-k="${prefix}.color" value="${color}">` : ""}
    ${type === "linear" ? `<input type="color" data-k="${prefix}.color2" value="${color2}"><input class="sm" data-k="${prefix}.angle" value="${p.type === "linear" ? p.angle : 0}" title="Angle (°)">` : ""}
    ${type === "solid" ? `<input class="sm" data-k="${prefix}.opacity" value="${Math.round(op * 100)}" title="Opacité (%)">` : ""}
  </div>`;
}

function setPaint(old: Paint, key: string, v: string): Paint {
  const color = old.type === "solid" ? old.color : old.type !== "none" ? old.stops[0]?.color ?? "#2f57a1" : "#2f57a1";
  switch (key) {
    case "type":
      if (v === "none") return NONE;
      if (v === "solid") return solid(color);
      return { type: "linear", angle: 0, stops: [{ offset: 0, color, opacity: 1 }, { offset: 1, color: "#ffffff", opacity: 1 }] };
    case "color":
      if (old.type === "solid") return { ...old, color: v };
      if (old.type === "linear" || old.type === "radial") return { ...old, stops: [{ ...old.stops[0], color: v }, ...old.stops.slice(1)] };
      return solid(v);
    case "color2":
      if (old.type === "linear" || old.type === "radial") return { ...old, stops: [...old.stops.slice(0, -1), { ...old.stops[old.stops.length - 1], color: v }] };
      return old;
    case "angle": return old.type === "linear" ? { ...old, angle: +v || 0 } : old;
    case "opacity": return old.type === "solid" ? { ...old, opacity: Math.max(0, Math.min(1, (+v || 0) / 100)) } : old;
  }
  return old;
}

function firstRun(t: TextNode): Run { return t.paragraphs[0]?.runs[0] ?? { text: "", font: "Arial", size: 50, weight: 400, italic: false, underline: false, color: "#000000", opacity: 1 }; }

function refreshProps() {
  const el = $("#props");
  const nodes = store.selected();
  const editing = isEditingText();
  if (!nodes.length) { el.innerHTML = docProps(); upgradeSections(el); bindSections(el); bindDocProps(el); refreshQuickbar([], { x: 0, y: 0, w: 0, h: 0 }); return; }
  const boxes = [...selectionBoxes().values()];
  const b = unionBox(boxes) ?? { x: 0, y: 0, w: 0, h: 0 };
  const one = nodes.length === 1 ? nodes[0] : null;
  const vec = nodes.filter((n) => n.type === "shape" || n.type === "path") as (ShapeNode | Extract<SceneNode, { type: "path" }>)[];
  const texts = nodes.filter((n) => n.type === "text") as TextNode[];
  const rot = one ? (rotationOf(mul(store.parentCumulative(one.id), one.transform)) * 180) / Math.PI : 0;
  const parts: string[] = [];
  // en-tête : ce qui est sélectionné
  const kindLabel: Record<string, string> = { shape: "Forme", path: "Courbe", text: "Texte", image: "Image", group: "Groupe" };
  const kinds = [...new Set(nodes.map((n) => (n.type === "group" && n.isLayer ? "Calque" : kindLabel[n.type])))];
  parts.push(`<div class="sel-head"><span class="sel-kind">${kinds.join(" · ")}</span><b>${one ? esc(one.name || kindLabel[one.type]) : `${nodes.length} objets`}</b></div>`);
  const table = selectedTable(), cells = table && tableCells(table);
  if (cells) parts.push(`<div class="tab-line"><span>Tableau ${cells.length} × ${cells[0].length}</span><button data-tabopen title="Rangées, colonnes, fusion des cases, largeurs et hauteurs">Régler le tableau…</button></div>`);
  // l'essentiel d'abord ; le reste va dans « Plus de réglages », fermé au départ
  const more: string[] = [];
  if (texts.length || editing) {
    const r = texts.length ? firstRun(texts[0]) : null;
    const p = texts[0]?.paragraphs[0];
    parts.push(psec("text", `Texte${editing ? " — sélection" : ""}`, `
      <label class="fld wide"><span>Style de la charte</span><select data-k="tstyle"><option value="">—</option>${TEXT_STYLES.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join("")}</select></label>
      <label class="fld wide"><span>Police</span><input list="fontlist" data-k="font" value="${esc(r?.font ?? "Arial")}"></label>
      <datalist id="fontlist">${FONTS.map((f) => `<option value="${f}">`).join("")}</datalist>
      <div class="grid2">${field("Corps", "fsize", n1(toPt(r?.size ?? 50)), "pt")}<label class="fld"><span>Couleur</span><input type="color" data-k="fcolor" value="${r?.color ?? "#000000"}"></label></div>
      ${swatches("fcolor")}
      <div class="btnrow">
        <button data-act="bold" class="${r && r.weight >= 600 ? "on" : ""}" title="Gras"><b>G</b></button>
        <button data-act="italic" class="${r?.italic ? "on" : ""}" title="Italique"><i>I</i></button>
        <button data-act="underline" class="${r?.underline ? "on" : ""}" title="Souligné"><u>S</u></button>
        <span class="sep"></span>
        ${(["left", "center", "right", "justify"] as const).map((a) => `<button data-act="al-${a}" class="ico-btn ${p?.align === a ? "on" : ""}" title="${{ left: "Aligné à gauche", center: "Centré", right: "Aligné à droite", justify: "Justifié" }[a]}">${TEXT_ALIGN_ICON[a]}</button>`).join("")}
      </div>`, "keep-editor"));
    more.push(`<h5>Paragraphe</h5>
      ${texts[0]?.frame ? `<label class="fld wide"><span>Position dans le cadre</span><select data-k="valign">${[["top", "En haut"], ["middle", "Au milieu"], ["bottom", "En bas"]].map(([k, l]) => `<option value="${k}" ${(texts[0].valign ?? "top") === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
      <div class="grid2">
      ${field("Interligne", "lh", String(Math.round((p?.lineHeight ?? 1) * 100) / 100), "×")}
      <label class="fld"><span>Titre numéroté</span><select data-k="level">${[0, 1, 2, 3].map((l) => `<option value="${l}" ${(p?.level ?? 0) === l ? "selected" : ""}>${l ? `Niveau ${l}` : "Texte courant"}</option>`).join("")}</select></label>
      ${field("Espace avant", "sb", n1(toPt(p?.spaceBefore ?? 0)), "pt")}${field("Espace après", "sa", n1(toPt(p?.spaceAfter ?? 0)), "pt")}
      ${field("Retrait gauche", "li", n1(toMm(p?.leftIndent ?? 0)), "mm")}${field("Retrait 1re ligne", "fi", n1(toMm(p?.firstIndent ?? 0)), "mm")}</div>`);
  }
  if (one?.type === "image") {
    const a = store.doc.assets[one.asset];
    const src = !a ? "?" : a.data ? "intégrée au document" : a.link?.kind === "url" ? `liée : ${a.link.url}` : `liée : ${a.link?.path ?? a.name}`;
    parts.push(psec("image", "Image", `<p class="hint">${esc(a?.name ?? "")} — ${esc(src)}</p>
      <div class="btnrow wrap">${a && !a.data ? `<button data-act="img-embed" title="Copier l'image dans le document">Intégrer</button>` : ""}
      ${canLinkFiles() ? `<button data-act="img-relink" title="Choisir le fichier lié (copie ou nouvel emplacement)">Relier…</button>` : ""}
      <button data-act="img-manager" title="Toutes les images du document : introuvables, relocaliser dans un dossier…">Images…</button>
      <button data-act="img-size" title="Revenir aux proportions d'origine">Proportions d'origine</button></div>`));
  }
  if (vec.length) {
    const v = vec[0];
    const dashKind = !v.stroke.dash ? "solid" : v.stroke.dash[0] < 0.5 ? "dot" : "dash";
    parts.push(psec("fill", "Remplissage", `${paintEditor("fill", v.fill)}${swatches("fill")}
      <label class="chk"><input type="checkbox" data-k="bindfill" ${v.bind?.fill === "couleur_niveau" ? "checked" : ""}> Couleur du niveau de classe (pastille)</label>`));
    parts.push(psec("stroke", "Contour", `${paintEditor("stroke", v.stroke.paint)}${swatches("stroke")}
      <div class="grid2">${field("Épaisseur", "sw", n1(toPt(v.stroke.width)), "pt")}
      <label class="fld"><span>Style</span><select data-k="dash">
        <option value="solid" ${dashKind === "solid" ? "selected" : ""}>Plein</option>
        <option value="dash" ${dashKind === "dash" ? "selected" : ""}>Tirets</option>
        <option value="dot" ${dashKind === "dot" ? "selected" : ""}>Pointillés</option></select></label>
      ${v.type === "path" && v.subpaths.some((sp) => !sp.closed) ? `<label class="fld"><span>Pointe de flèche</span><select data-k="arrow">${[["", "Aucune"], ["e", "À la fin"], ["s", "Au début"], ["se", "Aux deux bouts"]].map(([k, l]) => `<option value="${k}" ${k === `${v.stroke.arrowStart ? "s" : ""}${v.stroke.arrowEnd ? "e" : ""}` ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}</div>`));
    if (one?.type === "shape") {
      more.push(`<h5>Forme</h5><div class="grid2">
        <label class="fld"><span>Type</span><select data-k="kind">${(["rect", "ellipse", "triangle", "diamond", "arrow"] as const).map((k) => `<option value="${k}" ${one.kind === k ? "selected" : ""}>${{ rect: "Rectangle", ellipse: "Ellipse", triangle: "Triangle", diamond: "Losange", arrow: "Flèche" }[k]}</option>`).join("")}</select></label>
        ${one.kind === "rect" ? field("Coins", "radius", n1(toMm(one.radius[0])), "mm") : ""}</div>
        <div class="btnrow"><button data-act="curves">Convertir en courbes</button></div>`);
    }
  }
  // opérations booléennes : au moins deux objets vectoriels (ou un seul pour diviser)
  const vecCount = nodes.reduce((k, n) => k + (n.type === "shape" || n.type === "path" ? 1 : n.type === "group" ? (() => { let c = 0; walk(n.children, (x) => { if (x.type === "shape" || x.type === "path") c++; }); return c; })() : 0), 0);
  if (vecCount >= 1) {
    const bool = `<div class="bool-row">${BOOL_OPS.map((o) => `<button data-bool="${o.op}" title="${o.label} — ${o.hint}" ${vecCount < 2 && o.op !== "divide" ? "disabled" : ""}>${BOOL_ICON[o.op]}<span>${o.label}</span></button>`).join("")}</div>
      <p class="hint">${vecCount < 2 ? "Sélectionnez au moins deux formes (Maj+clic) ; « Diviser » sépare aussi les parties d'une forme." : "Le résultat prend le style de l'objet du dessous. ⌘Z annule."}</p>`;
    if (nodes.length > 1) parts.push(psec("bool", "Opérations booléennes", bool)); else more.push(`<h5>Opérations booléennes</h5>${bool}`);
  }
  parts.push(psec("geo", "Position et taille", `<div class="grid2">${field("X", "x", n1(toMm(b.x)), "mm")}${field("Y", "y", n1(toMm(b.y)), "mm")}
    ${field("Largeur", "w", n1(toMm(b.w)), "mm")}${field("Hauteur", "h", n1(toMm(b.h)), "mm")}
    ${one ? field("Rotation", "rot", n1(rot), "°") : ""}</div>`));
  parts.push(psec("arrange", "Disposition", `
    <div class="ico-grid">${(["l", "c", "r", "t", "m", "b"] as const).map((m) => `<button data-align="${m}" class="ico-btn" title="${ALIGN_LABEL[m]} (sur la ${one ? "page" : "sélection"})">${ALIGN_ICON[m]}</button>`).join("")}
      <button data-act="dist-h" class="ico-btn" title="Répartir horizontalement">${ARRANGE_ICON.disth}</button><button data-act="dist-v" class="ico-btn" title="Répartir verticalement">${ARRANGE_ICON.distv}</button></div>
    <div class="ico-grid">${(["front", "up", "down", "back"] as const).map((a) => `<button data-act="${a}" class="ico-btn" title="${{ front: "Premier plan", up: "Avancer", down: "Reculer", back: "Arrière-plan" }[a]}">${ARRANGE_ICON[a]}</button>`).join("")}</div>
    <div class="btnrow wrap"><button data-act="group">Grouper</button><button data-act="ungroup">Dissocier</button><button data-act="mask" title="La forme du dessus découpe les autres">Masquer</button>
      <button data-act="dup">Dupliquer</button><button data-act="del">Supprimer</button>
      <button data-act="isolate" title="Travailler sur la sélection seule, puis revenir à la vue complète au même endroit (I)">${isIsolated() ? "◎ Quitter la vue isolée" : "◎ Isoler"}</button></div>`));
  parts.push(psec("present", "Présentation et compétences", `
    <label class="chk" title="En présentation, l'objet est masqué au départ puis révélé pas à pas (→ ou Espace)"><input type="checkbox" data-k="step" ${nodes.every((n) => n.step) ? "checked" : ""}> Étape de correction (révélée pas à pas)</label>
    ${one ? `<div class="comp-line"><span>Compétences</span>${one.comp?.length ? one.comp.map((c) => `<span class="code" style="background:${themeColor(c)}">${c}</span>`).join("") : `<small>aucune</small>`}<button data-act="comp">Choisir…</button></div>` : ""}`));
  more.push(`<h5>Apparence</h5><div class="grid2">${field("Opacité", "op", String(Math.round((one?.opacity ?? 1) * 100)), "%")}
    <label class="fld" title="Comment l'objet se mélange avec ce qui est dessous"><span>Mode de fusion</span><select data-k="blend">${BLEND_MODES.map((m) => `<option value="${m.id}" ${(nodes.every((n) => (n.blend ?? "normal") === m.id)) ? "selected" : ""}>${m.label}</option>`).join("")}${new Set(nodes.map((n) => n.blend ?? "normal")).size > 1 ? `<option value="" selected disabled>(mixte)</option>` : ""}</select></label></div>`);
  parts.push(psec("more", "Plus de réglages", more.join(""), "keep-editor", false));
  el.innerHTML = parts.join("");
  bindProps(el, nodes, b);
  refreshQuickbar(nodes, b);
  bindSections(el);
  el.querySelector<HTMLElement>("[data-tabopen]")?.addEventListener("click", (e) => {
    // à côté du panneau, pas dessus
    const b = e.currentTarget as HTMLElement, x = $("#right").getBoundingClientRect().left;
    tablePicker(b, false, new DOMRect(x, b.getBoundingClientRect().top, innerWidth - x, 0));
  });
  el.querySelectorAll<HTMLButtonElement>("[data-bool]").forEach((btn) => (btn.onclick = async () => {
    const st = document.querySelector("#status");
    try { const msg = await booleanOp(btn.dataset.bool as BoolOp); if (st) st.textContent = msg; }
    catch (e) { console.error(e); if (st) st.textContent = `Opération impossible : ${(e as Error).message}`; }
  }));
}

/** Barre rapide : les réglages les plus courants du panneau de droite, branchés par les mêmes fonctions. */
function refreshQuickbar(nodes: SceneNode[], b: Box) {
  const el = $("#quickbar .qb-ctx"), g = (body: string, cls = "") => `<div class="qb-g ${cls}">${body}</div>`;
  const opts = (list: [string, string][], cur: string) => list.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("");
  if (!nodes.length) {
    const d = store.doc, p = store.page;
    if (store.editingMaster) { el.innerHTML = ""; return; }
    const levels = Object.keys(d.levelColors).filter((l) => l !== "6" || d.fields.niveau === "6");
    el.innerHTML = g(`<label>Niveau <select data-f="niveau">${opts(levels.map((l) => [l, `${l}e`]), d.fields.niveau ?? "")}</select></label>
      <label>Feuille <select data-p="kind">${opts((Object.keys(SHEET_KINDS) as SheetKind[]).map((k) => [k, `${SHEET_KINDS[k].prefix} · ${SHEET_KINDS[k].label}`]), p.kind ?? "fiche")}</select></label>
      <label>Découpage <select data-p="sections">${opts([["1", "Pleine page"], ["2", "2 parties ✂"], ["3", "3 parties ✂"]], String(p.sections ?? 1))}</select></label>`)
      + `<p class="hint">Sélectionnez un objet : ses réglages s'affichent ici.</p>`;
    bindDocProps(el);
    return;
  }
  const text = nodes.find((n) => n.type === "text") as TextNode | undefined;
  const v = nodes.find((n) => n.type === "shape" || n.type === "path") as ShapeNode | undefined;
  const act = (a: string, title: string, body: string, on = false) => `<button data-act="${a}" class="${on ? "on" : ""}" title="${title}" aria-label="${title}">${body}</button>`;
  const parts: string[] = [];
  if (selectedTable()) parts.push(g(`<button class="txt" data-tabopen title="Rangées, colonnes, fusion des cases, largeurs et hauteurs">Tableau…</button>`));
  if (text) {
    const r = firstRun(text), p = text.paragraphs[0];
    parts.push(g(`<select data-k="tstyle" title="Style de la charte" style="width:112px"><option value="">Style…</option>${TEXT_STYLES.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join("")}</select>
      <input list="fontlist" data-k="font" title="Police" style="width:112px" value="${esc(r.font)}">
      <input data-k="fsize" title="Corps (pt)" style="width:44px" inputmode="decimal" value="${n1(toPt(r.size))}">
      <input type="color" data-k="fcolor" title="Couleur du texte" value="${r.color}">
      ${act("bold", "Gras", "<b>G</b>", r.weight >= 600)}${act("italic", "Italique", "<i>I</i>", r.italic)}${act("underline", "Souligné", "<u>S</u>", r.underline)}`));
    parts.push(g(([["left", "Aligné à gauche"], ["center", "Centré"], ["right", "Aligné à droite"], ["justify", "Justifié"]] as const).map(([a, l]) => act(`al-${a}`, l, TEXT_ALIGN_ICON[a], p?.align === a)).join("")));
  }
  if (v) {
    const color = (key: "fill" | "stroke", label: string, paint: Paint) => {
      const none = paint.type === "none", c = paint.type === "solid" ? paint.color : none ? "#ffffff" : paint.stops[0]?.color ?? "#000000";
      return `<label class="${none ? "vide" : ""}" title="${label}${none ? " : aucun" : ""}">${label} <input type="color" data-k="${key}.color" value="${c}"></label><button data-none="${key}" class="${none ? "on" : ""}" title="${label} : aucun" aria-label="${label} : aucun">∅</button>`;
    };
    const dash = !v.stroke.dash ? "solid" : v.stroke.dash[0] < 0.5 ? "dot" : "dash";
    parts.push(g(color("fill", "Fond", v.fill)));
    parts.push(g(`${color("stroke", "Contour", v.stroke.paint)}<input data-k="sw" title="Épaisseur du contour (pt)" style="width:44px" inputmode="decimal" value="${n1(toPt(v.stroke.width))}">
      <select data-k="dash" title="Style du contour">${opts([["solid", "Plein"], ["dash", "Tirets"], ["dot", "Pointillés"]], dash)}</select>`));
  }
  parts.push(g((["l", "c", "r", "t", "m", "b"] as const).map((m) => `<button data-align="${m}" title="${ALIGN_LABEL[m]} (sur la ${nodes.length === 1 ? "page" : "sélection"})" aria-label="${ALIGN_LABEL[m]}">${ALIGN_ICON[m]}</button>`).join(""), "qb-align"));
  parts.push(g(act("front", "Premier plan", ARRANGE_ICON.front) + act("back", "Arrière-plan", ARRANGE_ICON.back), "qb-plans"));
  parts.push(g((nodes.length > 1 ? act("group", "Grouper (⌘G)", QUICK_ICON.group) : "") + (nodes.some((n) => n.type === "group" && !n.isLayer) ? act("ungroup", "Dissocier (⌘⇧G)", QUICK_ICON.ungroup) : "")
    + act("dup", "Dupliquer (⌘D)", QUICK_ICON.dup) + act("del", "Supprimer", QUICK_ICON.del)));
  parts.push(g(`<label title="En présentation, l'objet est masqué au départ puis révélé pas à pas"><input type="checkbox" data-k="step" ${nodes.every((n) => n.step) ? "checked" : ""}> Étape</label>`));
  el.innerHTML = parts.join("");
  bindProps(el, nodes, b);
  el.querySelectorAll<HTMLElement>("[data-none]").forEach((btn) => (btn.onclick = () => applyToVectors((n) => { if (btn.dataset.none === "fill") n.fill = NONE; else n.stroke.paint = NONE; })));
  const t = el.querySelector<HTMLElement>("[data-tabopen]");
  if (t) t.onclick = () => { const q = t.getBoundingClientRect(); tablePicker(t, false, new DOMRect(q.left - 6, q.bottom + 6, 0, 0)); };
}

/** Tableau sélectionné, ou qui contient toute la sélection (une case, un texte). */
function selectedTable(): SceneNode | null {
  const found = store.selection.map(tableOf);
  return found.length && found.every((t) => t === found[0]) ? found[0] : null;
}

/** Fenêtre « Tableau », tableau sélectionné : colonnes, rangées, fusion des cases. */
function bindTable(el: HTMLElement, n: SceneNode) {
  const mm = (s: string) => s.split(/[;\s]+/).map((x) => fromMm(parseFloat(x.replace(",", ".")))).map((x) => (x > 0 ? x : NaN));
  el.querySelectorAll<HTMLInputElement>("input[data-tab]").forEach((inp) => {
    inp.onchange = () => {
      const v = mm(inp.value.trim());
      const read = (old: number[]) => old.map((x, i) => (v[i] > 0 ? v[i] : x)); // valeur absente ou fausse : inchangée
      const { widths: w, heights: h } = tableSizes(tableCells(n)!);
      store.commit(() => layoutTable(n, inp.dataset.tab === "w" ? read(w) : w, inp.dataset.tab === "h" ? read(h) : h));
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") inp.blur(); };
  });
  // choix des cases à fusionner sur la petite grille
  const spots = [...el.querySelectorAll<HTMLElement>(".merge-grid span")], buttons = [...el.querySelectorAll<HTMLButtonElement>("[data-merge]")];
  let from: HTMLElement | null = null, range: Range | null = null;
  const pick = (a: HTMLElement, b: HTMLElement) => {
    const r = [+a.dataset.r!, +b.dataset.r!], c = [+a.dataset.c!, +b.dataset.c!], cells = tableCells(n)!;
    range = wholeRange(cells, { r0: Math.min(...r), r1: Math.max(...r), c0: Math.min(...c), c1: Math.max(...c) });
    const g = range, inside = (s: HTMLElement) => +s.dataset.r! >= g.r0 && +s.dataset.r! <= g.r1 && +s.dataset.c! >= g.c0 && +s.dataset.c! <= g.c1;
    spots.forEach((s) => s.classList.toggle("on", inside(s)));
    buttons[0].disabled = spots.filter(inside).length < 2;
    buttons[1].disabled = !cells.some((row, i) => row.some((x, j) => x.group.span && i >= g.r0 && i <= g.r1 && j >= g.c0 && j <= g.c1));
  };
  spots.forEach((s) => {
    s.onpointerdown = (e) => { e.preventDefault(); from = s; pick(s, s); window.addEventListener("pointerup", () => (from = null), { once: true }); };
    s.onpointerenter = () => { if (from) pick(from, s); };
  });
  buttons.forEach((b) => (b.onclick = () => { const g = range; if (g) store.commit(() => mergeCells(n, g, !!b.dataset.merge)); }));
  el.querySelectorAll<HTMLElement>("button[data-tab]").forEach((b) => (b.onclick = () =>
    store.commit(() => growTable(n, b.dataset.tab!.startsWith("row") ? "row" : "col", b.dataset.tab!.endsWith("+")))));
}

// ------------------------------------------------------------------ sections repliables du panneau

// état retenu : sections fermées (ouvertes par défaut) et sections ouvertes (fermées par défaut)
const secSet = (key: string): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(key) ?? "[]")); } catch { return new Set(); } };
const CLOSED = "fichestudio.closedSections", OPENED = "fichestudio.openedSections";
/** Section repliable ; son état (ouverte ou fermée) est retenu d'une sélection à l'autre. */
function psec(key: string, title: string, body: string, cls = "", openByDefault = true) {
  const open = openByDefault ? !secSet(CLOSED).has(key) : secSet(OPENED).has(key);
  return `<details class="psec ${cls}" data-sec="${key}" data-def="${openByDefault ? 1 : 0}" ${open ? "open" : ""}><summary>${title}</summary><div class="psec-body">${body}</div></details>`;
}
/** Sections simples (h4 + contenu) du panneau → sections repliables, clé tirée du titre. */
function upgradeSections(el: HTMLElement) {
  const folded = new Set(["raccourcis", "variables", "numerotation", "format"]); // aide et réglages rares : repliés par défaut
  el.querySelectorAll<HTMLElement>(":scope > section").forEach((sec) => {
    const h = sec.querySelector(":scope > h4");
    if (!h) return;
    const key = (h.textContent ?? "").toLowerCase().replace(/«.*»/, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]+/g, " ").trim().split(" ")[0] || "sec";
    const host = document.createElement("div");
    host.innerHTML = psec(`doc-${key}`, h.innerHTML, "", sec.className, !folded.has(key));
    const d = host.firstElementChild as HTMLElement, body = d.querySelector(".psec-body")!;
    h.remove();
    while (sec.firstChild) body.appendChild(sec.firstChild);
    sec.replaceWith(d);
  });
}

function bindSections(el: HTMLElement) {
  el.querySelectorAll<HTMLDetailsElement>("details.psec:not([data-bound])").forEach((d) => {
    d.dataset.bound = "1";
    d.addEventListener("toggle", () => {
      const store_ = d.dataset.def === "1" ? CLOSED : OPENED, set = secSet(store_);
      const mark = d.dataset.def === "1" ? !d.open : d.open;
      if (mark) set.add(d.dataset.sec!); else set.delete(d.dataset.sec!);
      try { localStorage.setItem(store_, JSON.stringify([...set])); } catch { /* préférence non gardée */ }
    });
  });
}

// icônes du panneau (traits 1,5 px, couleur du texte)
const ico = (d: string, fill = "") => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/>${fill ? `<path class="f" d="${fill}"/>` : ""}</svg>`;
const ALIGN_ICON: Record<"l" | "c" | "r" | "t" | "m" | "b", string> = {
  l: ico("M4 3v18", "M7 6h11v4H7z M7 14h7v4H7z"), c: ico("M12 3v18", "M6 6h12v4H6z M8 14h8v4H8z"), r: ico("M20 3v18", "M6 6h11v4H6z M10 14h7v4h-7z"),
  t: ico("M3 4h18", "M6 7h4v11H6z M14 7h4v7h-4z"), m: ico("M3 12h18", "M6 6h4v12H6z M14 8h4v8h-4z"), b: ico("M3 20h18", "M6 6h4v11H6z M14 10h4v7h-4z"),
};
const ALIGN_LABEL = { l: "Aligner à gauche", c: "Centrer horizontalement", r: "Aligner à droite", t: "Aligner en haut", m: "Centrer verticalement", b: "Aligner en bas" };
const QUICK_ICON = {
  group: ico("M3 3h18v18H3z", "M6 6h7v7H6z M11 11h7v7h-7z"), ungroup: ico("M4 4h7v7H4z M13 13h7v7h-7z"),
  dup: ico("M8 8h12v12H8z M16 8V4H4v12h4"), del: ico("M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5"),
};
const ARRANGE_ICON = {
  disth: ico("M4 4v16 M20 4v16", "M9 8h6v8H9z"), distv: ico("M4 4h16 M4 20h16", "M8 9h8v6H8z"),
  front: ico("M4 4h11v11H4z", "M9 9h11v11H9z"), up: ico("M12 19V7 M7 11l5-5 5 5"), down: ico("M12 5v12 M7 13l5 5 5-5"), back: ico("M9 9h11v11H9z", "M4 4h11v11H4z"),
};
const TEXT_ALIGN_ICON = {
  left: ico("M4 6h16 M4 10h10 M4 14h16 M4 18h10"), center: ico("M4 6h16 M7 10h10 M4 14h16 M7 18h10"),
  right: ico("M4 6h16 M10 10h10 M4 14h16 M10 18h10"), justify: ico("M4 6h16 M4 10h16 M4 14h16 M4 18h16"),
};
const BOOL_ICON: Record<BoolOp, string> = {
  unite: ico("", "M3 3h11v5h7v13H8v-6H3z"),
  subtract: ico("M8 8h13v13H8z", "M3 3h11v5H8v7H3z"),
  intersect: ico("M3 3h11v11H3z M8 8h13v13H8z", "M8 8h6v6H8z"),
  exclude: ico("", "M3 3h11v5H8v6H3z M14 14v-6h7v13H8v-7z"),
  divide: ico("M3 3h11v11H3z M8 8h13v13H8z M8 8h6v6H8z"),
};

// ------------------------------------------------------------------ tableau

const tableOpts = { rows: 4, cols: 3, header: true, headerCol: false, widthMm: 193.4, cellHmm: 8 };

// ------------------------------------------------------------------ modèles et blocs (barre d'outils)

/** Vignette SVG de nœuds, rendus avec les variables du document ; cadrée sur leur contenu sauf si page. */
function thumb(nodes: SceneNode[], page?: { w: number; h: number }): string {
  const layer = newLayer("aperçu");
  layer.children = nodes;
  // sans fond de page : la boîte englobante des blocs se limite à leur contenu
  const fake = { ...newPage(page?.w ?? 2480, page?.h ?? 3508, "aperçu"), background: null, layers: [layer], sections: 1 } as Page;
  const { defs, body } = renderPage(store.doc, fake, { cutMarks: false });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${page ? `viewBox="0 0 ${page.w} ${page.h}"` : ""} preserveAspectRatio="xMidYMid meet"><defs>${defs}</defs>${page ? `<rect width="${page.w}" height="${page.h}" fill="#fff"/>` : ""}${body}</svg>`;
  return svg;
}

/** Cadre les vignettes de blocs sur leur boîte englobante, une fois dans le document. */
function fitThumbs(root: HTMLElement) {
  root.querySelectorAll<SVGSVGElement>(".tpl-card.block svg").forEach((svg) => {
    try {
      const b = svg.getBBox();
      const pad = Math.max(b.width, b.height) * 0.04 + 4;
      svg.setAttribute("viewBox", `${b.x - pad} ${b.y - pad} ${b.width + pad * 2} ${b.height + pad * 2}`);
    } catch { /* pas encore affichée */ }
  });
}

let pickLevel = ""; // classe choisie dans la fenêtre Modèles ("" = niveau du document)
let tplSection = ""; // rubrique affichée dans la fenêtre Modèles ("" = tout)

/** Barre d'outils › Modèles : modèles de page à copier dans le calque actif, titres et blocs de la charte. */
export function templatePicker(anchor: HTMLElement) {
  document.querySelector(".pop-menu")?.remove();
  const m = document.createElement("div");
  m.className = "pop-menu menu-body tpl-picker";
  const masters = charteMasters();
  const layer = store.layer();
  const kind = kindOfLayer(layer, store.page);
  const current = layer.children.find((c) => c.name.startsWith(TEMPLATE_PREFIX))?.name;
  const all = builtinItems(variantOf(store.doc));
  const charteItems = all.filter((it) => it.name.startsWith("Charte · ") || it.name === "Pastille de niveau");
  const headings = charteItems.filter((it) => /titre de niveau/.test(it.name));
  const blocks = charteItems.filter((it) => !/titre de niveau/.test(it.name));
  const general = all.filter((it) => !charteItems.includes(it));
  const items = [...all, ...userLib]; // tout ce qu'on peut insérer depuis cette fenêtre
  const card = (cls: string, attr: string, svg: string, label: string, on = false) =>
    `<button class="tpl-card ${cls} ${on ? "on" : ""}" ${attr} title="${esc(label)}">${svg}<span>${esc(label)}</span></button>`;
  // classe choisie : "" = pastille liée au niveau du document, sinon pastille figée sur la classe
  const lv = (nodes: SceneNode[]) => (pickLevel ? fixLevel(nodes, pickLevel) : nodes);
  const docLevel = store.doc.fields.niveau ?? "";
  const isOn = (t: string) => !!current && (current === TEMPLATE_PREFIX + t || current.startsWith(`${TEMPLATE_PREFIX}${t} · `));
  const sec = (id: string, title: string, body: string) => `<section class="tpl-sec" data-sec="${id}" ${tplSection && tplSection !== id ? "hidden" : ""}>${title}${body}</section>`;
  m.innerHTML = `<div class="tpl-head"><b>Modèles et blocs</b><span class="spacer"></span><input type="search" placeholder="Filtrer…" class="tpl-filter"></div>
    <div class="tpl-tabs">${([["", "Tout"], ["pages", "Pages"], ["titres", "Titres"], ["charte", "Blocs de la charte"], ["general", "Blocs généraux"], ["mine", `Mes blocs (${userLib.length})`]] as const).map(([k, l]) => `<button data-sec-btn="${k}" class="${tplSection === k ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="tpl-levels"><span>Classe :</span>
      <button data-lv="" class="${pickLevel ? "" : "on"}" title="La pastille suit le niveau réglé dans Document">Document${docLevel ? ` (${esc(docLevel)}e)` : ""}</button>
      ${LEVELS.map((l) => `<button data-lv="${l}" class="${pickLevel === l ? "on" : ""}" style="--lv:${DEFAULT_LEVEL_COLORS[l]}"><i></i>${l}e</button>`).join("")}</div>
    <div class="tpl-scroll">
    ${sec("pages", `<div class="menu-title">Modèle de page → calque « ${esc(layer.name)} »${current ? " (remplace le modèle en place)" : ""}</div>`,
      `<div class="tpl-grid pages">${masters.map((ms, i) => card("page", `data-tpl="${i}"`, thumb(lv(ms.layers.flatMap((l) => l.children)), { w: ms.width, h: ms.height }), `${TEMPLATES[i]}${pickLevel ? ` · ${pickLevel}e` : ""}`, isOn(TEMPLATES[i]) || (!current && i === templateFor(kind)))).join("")}</div>`)}
    ${sec("titres", `<div class="menu-title">Titres · ${esc(variantOf(store.doc).label)}</div>`,
      `<div class="tpl-grid">${headings.map((it) => card("block", `data-it="${it.id}"`, thumb(structuredClone(it.nodes)), it.name.replace(/^Charte · /, ""))).join("")}</div>`)}
    ${sec("charte", `<div class="menu-title">Blocs de la charte</div>`,
      `<div class="tpl-grid">${blocks.map((it) => card("block", `data-it="${it.id}"`, thumb(lv(structuredClone(it.nodes))), it.name.replace(/^Charte · /, "") + (pickLevel && it.name === "Pastille de niveau" ? ` · ${pickLevel}e` : ""))).join("")}</div>`)}
    ${sec("general", `<div class="menu-title">Blocs généraux</div>`,
      `<div class="tpl-grid">${general.map((it) => card("block", `data-it="${it.id}"`, thumb(lv(structuredClone(it.nodes))), it.name)).join("")}</div>`)}
    ${sec("mine", `<div class="menu-title">Mes blocs <span class="tpl-save"><button data-save="objects" title="Enregistrer les objets sélectionnés comme bloc réutilisable">＋ Sélection</button><button data-save="layer" title="Enregistrer le calque actif comme modèle">＋ Calque actif</button></span></div>`,
      userLib.length ? `<div class="tpl-grid">${userLib.map((it) => `<div class="tpl-mine">${card("block", `data-it="${it.id}"`, thumb(structuredClone(it.nodes)), it.name)}<button class="tpl-del" data-del="${it.id}" title="Retirer de mes blocs">✕</button></div>`).join("")}</div>`
        : `<p class="hint">Sélectionnez des objets sur la feuille puis « ＋ Sélection » pour les réutiliser dans tous vos documents (gardés dans ce navigateur).</p>`)}
    </div>`;
  const r = anchor.getBoundingClientRect();
  m.style.left = `${r.right + 6}px`;
  document.body.appendChild(m);
  m.style.top = `${Math.max(8, Math.min(r.top, innerHeight - m.offsetHeight - 8))}px`;
  requestAnimationFrame(() => fitThumbs(m));
  const close = () => { m.remove(); document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc_); };
  const off = (e: MouseEvent) => { if (!m.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const esc_ = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  setTimeout(() => { document.addEventListener("mousedown", off); document.addEventListener("keydown", esc_); }, 0);
  const filter = m.querySelector<HTMLInputElement>(".tpl-filter")!;
  filter.oninput = () => {
    const q = filter.value.toLowerCase();
    m.querySelectorAll<HTMLElement>(".tpl-card").forEach((c) => { c.hidden = !!q && !c.title.toLowerCase().includes(q); });
  };
  filter.focus();
  m.onclick = async (e) => {
    const t = e.target as HTMLElement;
    const secBtn = t.closest<HTMLElement>("[data-sec-btn]");
    if (secBtn) {
      tplSection = secBtn.dataset.secBtn!;
      m.querySelectorAll<HTMLElement>("[data-sec-btn]").forEach((b) => b.classList.toggle("on", b === secBtn));
      m.querySelectorAll<HTMLElement>(".tpl-sec").forEach((s) => { s.hidden = !!tplSection && s.dataset.sec !== tplSection; });
      requestAnimationFrame(() => fitThumbs(m));
      return;
    }
    const save = t.closest<HTMLElement>("[data-save]");
    if (save) { close(); await saveSelectionToLibrary(save.dataset.save as "objects" | "layer"); tplSection = "mine"; templatePicker(anchor); return; }
    const del = t.closest<HTMLElement>("[data-del]");
    if (del) {
      const it = userLib.find((x) => x.id === del.dataset.del);
      if (!it || !confirm(`Retirer « ${it.name} » de vos blocs ?`)) return;
      await deleteItem(it.id); userLib = await userItems();
      close(); templatePicker(anchor); return;
    }
    const lvBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-lv]");
    if (lvBtn) {
      // nouvelle classe : on reconstruit la fenêtre avec les aperçus de cette classe
      pickLevel = lvBtn.dataset.lv!;
      const q = filter.value;
      close();
      templatePicker(anchor);
      const f2 = document.querySelector<HTMLInputElement>(".tpl-filter");
      if (f2 && q) { f2.value = q; f2.dispatchEvent(new Event("input")); }
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>(".tpl-card");
    if (!b) return;
    close();
    if (b.dataset.tpl) {
      const i = +b.dataset.tpl;
      store.commit(() => { applyTemplate(store.layer(), i, kind, pickLevel || undefined); startCharte(store.doc); });
      document.dispatchEvent(new CustomEvent("status", { detail: `Modèle « ${TEMPLATES[i]}${pickLevel ? ` · ${pickLevel}e` : ""} » copié dans le calque « ${layer.name} ».` }));
    } else {
      const it = items.find((x) => x.id === b.dataset.it);
      if (it) insertItem(pickLevel ? { ...it, nodes: fixLevel(structuredClone(it.nodes), pickLevel) } : it);
    }
  };
}

/** Barre d'outils › Tableau. Tableau sélectionné : ses réglages ; sinon (ou `fresh`) grille à survoler pour en créer un. */
export function tablePicker(anchor: HTMLElement, fresh = false, r = anchor.getBoundingClientRect()) {
  document.querySelector(".pop-menu")?.remove();
  if (isEditingText()) closeTextEditor(); // le texte en cours est gardé avant de toucher aux cases
  const id = fresh ? null : selectedTable()?.id ?? null;
  const m = document.createElement("div");
  m.className = "pop-menu menu-body table-picker";
  document.body.appendChild(m);
  const place = () => {
    const right = r.right + 6 + m.offsetWidth <= innerWidth;
    m.style.left = `${Math.max(8, right ? r.right + 6 : r.left - m.offsetWidth - 6)}px`;
    m.style.top = `${Math.max(8, Math.min(r.top, innerHeight - m.offsetHeight - 8))}px`;
  };
  const close = () => { m.remove(); unsub(); document.removeEventListener("mousedown", off); document.removeEventListener("keydown", key, true); };
  const draw = () => {
    if (!m.isConnected) { close(); return; }
    if (!id) newTableBody(m, close);
    else {
      const n = store.find(id)?.node;
      if (!n || !tableCells(n)) { close(); return; }
      const focus = (document.activeElement as HTMLElement | null)?.closest<HTMLInputElement>(".table-picker input[data-tab]")?.dataset.tab;
      editTableBody(m, n);
      m.querySelector<HTMLElement>("[data-new]")!.onclick = () => { close(); tablePicker(anchor, true, r); };
      if (focus) m.querySelector<HTMLInputElement>(`input[data-tab="${focus}"]`)?.select();
    }
    bindSections(m);
    m.querySelectorAll("details").forEach((d) => d.addEventListener("toggle", place));
    place();
  };
  // redessinée après chaque modification (⌘Z compris), une fois le champ suivant atteint au clavier
  const unsub = store.on((why) => { if (id && why !== "live") requestAnimationFrame(draw); });
  const off = (e: MouseEvent) => { if (!m.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  setTimeout(() => { if (m.isConnected) { document.addEventListener("mousedown", off); document.addEventListener("keydown", key, true); } }, 0);
  draw();
}

/** Fenêtre « Tableau » : réglages du tableau sélectionné. */
function editTableBody(m: HTMLElement, n: SceneNode) {
  const cells = tableCells(n)!, { widths, heights } = tableSizes(cells);
  const list = (v: number[]) => v.map((x) => n1(toMm(x)).replace(".", ",")).join(" ; ");
  const step = (label: string, what: "row" | "col", count: number) =>
    `<div class="tp-step"><span>${label}</span><button data-tab="${what}-" title="Retirer la dernière" ${count < 2 ? "disabled" : ""}>−</button><b>${count}</b><button data-tab="${what}+" title="Ajouter à la fin">＋</button></div>`;
  m.innerHTML = `<div class="menu-title">Tableau sélectionné</div>
    ${step("Rangées", "row", cells.length)}${step("Colonnes", "col", cells[0].length)}
    <div class="merge-grid" style="grid-template-columns:repeat(${cells[0].length},1fr)" title="Glisser pour choisir les cases à fusionner">${cells.map((r, i) => r.map((c, j) => {
      const [cs, rs] = c.group.span ?? [1, 1];
      return c.group.visible ? `<span data-r="${i}" data-c="${j}" style="grid-area:${i + 1}/${j + 1}/span ${rs}/span ${cs}"></span>` : "";
    }).join("")).join("")}</div>
    <div class="btnrow"><button data-merge="1" disabled>Fusionner</button><button data-merge="" disabled>Séparer</button></div>
    <p class="hint">Glissez sur la petite grille pour choisir des cases.</p>
    ${psec("table-tailles", "Réglages", `
      <label class="fld wide"><span>Largeur de chaque colonne (mm)</span><input data-tab="w" value="${list(widths)}"></label>
      <label class="fld wide"><span>Hauteur de chaque rangée (mm)</span><input data-tab="h" value="${list(heights)}"></label>`, "", false)}
    <div class="btnrow"><button data-new>＋ Nouveau tableau…</button></div>`;
  bindTable(m, n);
}

/** Fenêtre « Tableau » : création, taille choisie en survolant la grille ou saisie dans les réglages. */
function newTableBody(m: HTMLElement, close: () => void) {
  const o = tableOpts, R = 10, C = 8;
  m.innerHTML = `<div class="menu-title">Nouveau tableau <span class="tp-size"></span></div>
    <div class="tp-grid" style="grid-template-columns:repeat(${C},1fr)">${Array.from({ length: R * C }, (_, i) => `<span data-r="${Math.floor(i / C) + 1}" data-c="${(i % C) + 1}"></span>`).join("")}</div>
    <label class="chk"><input type="checkbox" data-t="header" ${o.header ? "checked" : ""}> Rangée de titre</label>
    <label class="chk"><input type="checkbox" data-t="headerCol" ${o.headerCol ? "checked" : ""}> Colonne de titre</label>
    ${psec("table-nouveau", "Réglages", `<div class="grid2">${field("Rangées", "rows", String(o.rows))}${field("Colonnes", "cols", String(o.cols))}
      ${field("Largeur", "widthMm", n1(o.widthMm), "mm")}${field("Hauteur des cases", "cellHmm", n1(o.cellHmm), "mm")}</div>
      <button class="primary" data-t="add">＋ Ajouter le tableau</button>`, "", false)}`;
  const cells = [...m.querySelectorAll<HTMLElement>(".tp-grid span")];
  const show = (rr: number, cc: number) => {
    cells.forEach((c) => c.classList.toggle("on", +c.dataset.r! <= rr && +c.dataset.c! <= cc));
    m.querySelector(".tp-size")!.textContent = `${rr} × ${cc}`;
  };
  const add = () => {
    close();
    const t = makeTable({ rows: o.rows, cols: o.cols, header: o.header, headerCol: o.headerCol, width: fromMm(o.widthMm), cellH: fromMm(o.cellHmm) });
    insertNodes(t.name, [t], 141);
  };
  show(o.rows, o.cols);
  m.querySelector<HTMLElement>(".tp-grid")!.onmouseleave = () => show(o.rows, o.cols);
  cells.forEach((c) => {
    c.onmouseenter = () => show(+c.dataset.r!, +c.dataset.c!);
    c.onclick = () => { o.rows = +c.dataset.r!; o.cols = +c.dataset.c!; add(); };
  });
  m.querySelectorAll<HTMLInputElement>("input[data-t]").forEach((i) => (i.onchange = () => { o[i.dataset.t as "header" | "headerCol"] = i.checked; }));
  m.querySelectorAll<HTMLInputElement>("[data-k]").forEach((inp) => {
    inp.onchange = () => {
      const v = parseFloat(inp.value.replace(",", ".")), k = inp.dataset.k as "rows" | "cols" | "widthMm" | "cellHmm";
      if (v > 0) o[k] = k === "rows" || k === "cols" ? Math.max(1, Math.min(40, Math.round(v))) : v;
      inp.value = n1(o[k]);
      show(o.rows, o.cols);
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") inp.blur(); };
  });
  m.querySelector<HTMLElement>('[data-t="add"]')!.onclick = add;
}

/** Nuancier de la charte sous un sélecteur de couleur. */
function swatches(target: "fill" | "stroke" | "fcolor") {
  return `<div class="swatches" data-swfor="${target}" title="Couleurs de la charte">${palette().map((c) => `<button data-sw="${c.hex}" style="background:${c.hex}" title="${esc(c.name)}"></button>`).join("")}</div>`;
}

/** Branche un sélecteur de couleur sur le mode « en direct ». */
function liveColor(inp: HTMLInputElement, key: string) {
  const apply = inp.onchange as (() => void) | null;
  if (!apply) return;
  inp.oninput = () => {
    liveKey = key;
    try { apply(); } finally { liveKey = null; }
  };
  inp.onchange = () => { if (store.isLive()) store.endLive(); else apply(); };
}

/** Modification normale, ou « en direct » pendant qu'on fait glisser un sélecteur de couleur. */
let liveKey: string | null = null;
function mutate(fn: () => void) {
  if (liveKey) store.live(liveKey, fn); else store.commit(fn);
}

function applyToVectors(fn: (n: ShapeNode | Extract<SceneNode, { type: "path" }>) => void) {
  mutate(() => { for (const n of store.selected()) if (n.type === "shape" || n.type === "path") fn(n); });
}

function applyToParas(fn: (p: Paragraph) => void) {
  mutate(() => { for (const n of store.selected()) walk([n], (x) => { if (x.type === "text") x.paragraphs.forEach(fn); }); });
}

function applyToRuns(fn: (r: Run) => void) {
  mutate(() => {
    for (const n of store.selected()) {
      const targets: TextNode[] = [];
      walk([n], (x) => { if (x.type === "text") targets.push(x); });
      for (const t of targets) for (const p of t.paragraphs) for (const r of p.runs) fn(r);
    }
  });
}

function bindProps(el: HTMLElement, nodes: SceneNode[], b: Box) {
  el.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-k]").forEach((inp) => {
    inp.onchange = () => {
      const k = inp.dataset.k!, v = inp.value;
      const num = parseFloat(v.replace(",", "."));
      if (["x", "y", "w", "h"].includes(k) && !isNaN(num)) {
        const val = fromMm(num);
        let M = translate(0, 0);
        if (k === "x") M = translate(val - b.x, 0);
        if (k === "y") M = translate(0, val - b.y);
        if (k === "w" && b.w > 0) M = scaleAt(val / b.w, 1, { x: b.x, y: b.y });
        if (k === "h" && b.h > 0) M = scaleAt(1, val / b.h, { x: b.x, y: b.y });
        store.commit(() => { for (const n of nodes) transformNode(n, M, store.parentCumulative(n.id), k === "w" || k === "h"); });
      } else if (k === "rot" && !isNaN(num)) {
        const n = nodes[0];
        const cur = (rotationOf(mul(store.parentCumulative(n.id), n.transform)) * 180) / Math.PI;
        const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        store.commit(() => transformNode(n, rotateAt(((num - cur) * Math.PI) / 180, c), store.parentCumulative(n.id), false));
      } else if (k === "step") {
        store.commit(() => { for (const n of nodes) n.step = (inp as HTMLInputElement).checked || undefined; });
      } else if (k === "blend" && v) {
        store.commit(() => { for (const n of nodes) { if (v === "normal") delete n.blend; else n.blend = v as BlendMode; } });
      } else if (k === "op" && !isNaN(num)) {
        store.commit(() => { for (const n of nodes) n.opacity = Math.max(0, Math.min(1, num / 100)); });
      } else if (k.startsWith("fill.")) applyToVectors((n) => { n.fill = setPaint(n.fill, k.slice(5), v); });
      else if (k.startsWith("stroke.")) applyToVectors((n) => {
        n.stroke.paint = setPaint(n.stroke.paint, k.slice(7), v);
        if (n.stroke.paint.type !== "none" && n.stroke.width === 0) n.stroke.width = fromPt(1);
      });
      else if (k === "sw" && !isNaN(num)) applyToVectors((n) => { n.stroke.width = fromPt(num); if (num > 0 && n.stroke.paint.type === "none") n.stroke.paint = solid("#1e2a44"); });
      else if (k === "dash") applyToVectors((n) => { n.stroke.dash = v === "dash" ? [3, 2] : v === "dot" ? [0.01, 2] : null; n.stroke.cap = v === "dot" ? "round" : n.stroke.cap; });
      else if (k === "arrow") applyToVectors((n) => {
        if (n.type !== "path") return;
        const head = n.stroke.arrowEnd ?? n.stroke.arrowStart ?? { style: "triangle" as const, sx: 1, sy: 1 };
        n.stroke.arrowStart = v.includes("s") ? { ...head } : undefined;
        n.stroke.arrowEnd = v.includes("e") ? { ...head } : undefined;
      });
      else if (k === "valign") store.commit(() => walk(store.selected(), (n) => { if (n.type === "text" && n.frame) n.valign = v === "top" ? undefined : v as "middle"; }));
      else if (k === "kind") applyToVectors((n) => { if (n.type === "shape") n.kind = v as ShapeNode["kind"]; });
      else if (k === "radius" && !isNaN(num)) applyToVectors((n) => { if (n.type === "shape") n.radius = [fromMm(num), fromMm(num), fromMm(num), fromMm(num)]; });
      else if (k === "font") { if (!styleCommand("font", v)) applyToRuns((r) => { r.font = v; }); }
      else if (k === "fsize" && !isNaN(num)) { if (!styleCommand("size", String(fromPt(num)))) applyToRuns((r) => { r.size = fromPt(num); }); }
      else if (k === "fcolor") { if (!styleCommand("color", v)) applyToRuns((r) => { r.color = v; }); }
      else if (k === "lh" && !isNaN(num)) applyToParas((p) => { p.lineHeight = num; delete p.leading; });
      else if (k === "level") { if (!styleCommand("level", v)) applyToParas((p) => { p.level = +v as Paragraph["level"]; }); }
      else if (k === "sb" && !isNaN(num)) applyToParas((p) => { p.spaceBefore = fromPt(num); });
      else if (k === "sa" && !isNaN(num)) applyToParas((p) => { p.spaceAfter = fromPt(num); });
      else if (k === "li" && !isNaN(num)) applyToParas((p) => { p.leftIndent = fromMm(num); });
      else if (k === "fi" && !isNaN(num)) applyToParas((p) => { p.firstIndent = fromMm(num); });
      else if (k === "tstyle") { const st = TEXT_STYLES.find((s) => s.id === v); if (st) applyToParas((p) => applyTextStyle(p, st)); }
      else if (k === "bindfill") applyToVectors((n) => { n.bind = (inp as HTMLInputElement).checked ? { ...n.bind, fill: "couleur_niveau" } : { ...n.bind, fill: undefined }; });
    };
    if (inp.tagName === "INPUT" && (inp as HTMLInputElement).type !== "color") inp.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") { e.preventDefault(); inp.blur(); } }); // sinon Entrée passe dans le texte en cours
    // couleurs : application en direct pendant le glisser, un seul niveau d'annulation à la fin
    if ((inp as HTMLInputElement).type === "color" && !isEditingText()) liveColor(inp as HTMLInputElement, `${inp.dataset.k}:${store.selection.join(",")}`);
  });
  el.querySelectorAll<HTMLElement>("[data-sw]").forEach((btn) => {
    btn.onmousedown = (e) => { if (isEditingText()) e.preventDefault(); };
    btn.onclick = () => {
      const hex = btn.dataset.sw!, t = btn.closest<HTMLElement>("[data-swfor]")!.dataset.swfor;
      if (t === "fill") applyToVectors((n) => { n.fill = solid(hex); });
      else if (t === "stroke") applyToVectors((n) => { n.stroke.paint = solid(hex); if (n.stroke.width === 0) n.stroke.width = fromPt(1); });
      else if (!styleCommand("color", hex)) applyToRuns((r) => { r.color = hex; });
    };
  });
  el.querySelectorAll<HTMLElement>("[data-align]").forEach((btn) => {
    btn.onclick = () => alignSelection(selectionBoxes(), btn.dataset.align as "l", store.selection.length === 1 ? { x: 0, y: 0, w: store.page.width, h: store.page.height } : null);
  });
  el.querySelectorAll<HTMLElement>("[data-act]").forEach((btn) => {
    btn.onmousedown = (e) => { if (isEditingText()) e.preventDefault(); }; // garder la sélection de texte
    btn.onclick = () => {
      const a = btn.dataset.act!;
      const textActs: Record<string, () => void> = {
        bold: () => { if (!styleCommand("bold")) applyToRuns((r) => { r.weight = r.weight >= 600 ? 400 : 700; }); },
        italic: () => { if (!styleCommand("italic")) applyToRuns((r) => { r.italic = !r.italic; }); },
        underline: () => { if (!styleCommand("underline")) applyToRuns((r) => { r.underline = !r.underline; }); },
      };
      if (textActs[a]) return textActs[a]();
      if (a === "comp") { const n0 = store.selected()[0]; if (n0) compPicker(n0); return; }
      if (a === "isolate") { if (isIsolated()) exitIsolation(); else enterIsolation(store.selection); return; }
      if (a.startsWith("al-")) {
        const al = a.slice(3) as "left";
        if (!styleCommand("align", al)) store.commit(() => { for (const n of store.selected()) walk([n], (x) => { if (x.type === "text") x.paragraphs.forEach((p) => { p.align = al; }); }); });
        return;
      }
      ({
        "dist-h": () => distribute(selectionBoxes(), "h"), "dist-v": () => distribute(selectionBoxes(), "v"),
        front: () => arrange("front"), back: () => arrange("back"), up: () => arrange("up"), down: () => arrange("down"),
        group: groupSelection, ungroup: ungroupSelection, mask: maskSelection, dup: duplicate, del: deleteSelection, curves: convertToCurves,
        "img-embed": async () => { const n = nodes[0]; if (n.type !== "image") return; store.checkpoint(); await embedAsset(store.doc, n.asset); store.emit("change"); },
        "img-manager": () => imageManager((m) => { const st = document.querySelector("#status"); if (st) st.textContent = m; }),
        "img-relink": async () => { const n = nodes[0]; if (n.type !== "image") return; store.checkpoint(); await relinkImage(store.doc, n.asset); store.emit("change"); },
        "img-size": () => { const n = nodes[0]; if (n.type !== "image") return; const a = store.doc.assets[n.asset]; if (a?.w && a.h) store.commit(() => { n.h = (n.w * a.h!) / a.w!; }); },
      } as Record<string, () => void>)[a]?.();
    };
  });
}

// ------------------------------------------------------------------ document (rien de sélectionné)

const PRESETS: [string, number, number][] = [["A4 portrait", 210, 297], ["A4 paysage", 297, 210], ["A3 portrait", 297, 420], ["A5 portrait", 148, 210], ["A5 paysage", 210, 148], ["Diapositive 16:9", 338.67, 190.5]];

function docProps() {
  const d = store.doc;
  if (store.editingMaster) {
    const m = d.masters.find((x) => x.id === store.editingMaster)!;
    return `<section><h4>Gabarit « ${esc(m.name)} »</h4>
      <p class="hint">Ce que vous dessinez ici est ajouté à <b>chaque partie</b> des feuilles qui utilisent ce gabarit. Les calques « Haut » restent collés en haut de la partie, les calques « Bas » en bas ; la largeur s'adapte à la partie.</p>
      ${m.layers.map((l) => `<label class="fld wide"><span>Calque « ${esc(l.name)} »</span><select data-m="anchor" data-l="${l.id}">
        <option value="top" ${l.anchor === "top" ? "selected" : ""}>Collé en haut</option><option value="bottom" ${l.anchor === "bottom" ? "selected" : ""}>Collé en bas</option><option value="none" ${!l.anchor || l.anchor === "none" ? "selected" : ""}>Libre</option></select></label>`).join("")}
      <button class="primary" data-m="done">Terminer la modification du gabarit</button></section>${varsHelp()}`;
  }
  const p = store.page;
  // cycle 4 : 5e, 4e, 3e (la 6e reste proposée seulement si le document l'utilise déjà)
  const levels = Object.keys(d.levelColors).filter((l) => l !== "6" || d.fields.niveau === "6");
  return `<section><h4>Document</h4>
    <label class="fld wide"><span>Nom du document</span><input data-d="name" value="${esc(d.name)}"></label>
    <div class="grid2"><label class="fld"><span>Atelier {{atelier}}</span><input data-f="atelier" value="${esc(d.fields.atelier ?? "")}"></label>
      <label class="fld"><span>Séquence {{séquence}}</span><input data-f="séquence" value="${esc(d.fields["séquence"] ?? "")}" placeholder="AT SEQ 01 SEANCE 02"></label>
      <label class="fld"><span>Niveau {{niveau}}</span><select data-f="niveau">${levels.map((l) => `<option value="${l}" ${d.fields.niveau === l ? "selected" : ""}>${l}e</option>`).join("")}</select></label>
      <label class="fld"><span>Pastille du ${esc(d.fields.niveau ?? "")}e</span><input type="color" data-lc="${esc(d.fields.niveau ?? "5")}" value="${d.levelColors[d.fields.niveau ?? "5"] ?? "#fcca30"}"></label></div>
    <label class="fld wide"><span>Résumé et objectif {{résumé}}</span><textarea data-f="résumé" rows="3" placeholder="Affiché dans le grand en-tête de la 1re feuille">${esc(d.fields["résumé"] ?? "")}</textarea></label>
    <p class="hint">${d.dpi} ppp · ${d.pages.length} feuille(s)</p></section>
    <section><h4>Numérotation des titres</h4>
    <label class="fld wide"><span>Nomenclature</span><select data-n="scheme">${(Object.keys(SCHEMES) as (keyof typeof SCHEMES)[]).map((k) => `<option value="${k}" ${d.numbering.scheme === k ? "selected" : ""}>${SCHEMES[k].label}</option>`).join("")}</select></label>
    <p class="hint">Exemple : ${esc(SCHEMES[d.numbering.scheme].example)}${d.numbering.suffixes ? ` — variante de charte « ${esc(variantOf(d).label)} » (menu Charte › Variantes)` : ""}</p>
    <div class="grid2"><label class="fld"><span>Recommencer</span><select data-n="restart">
        <option value="doc" ${d.numbering.restart === "doc" ? "selected" : ""}>Jamais (tout le document)</option>
        <option value="page" ${d.numbering.restart === "page" ? "selected" : ""}>À chaque feuille</option>
        <option value="section" ${d.numbering.restart === "section" ? "selected" : ""}>À chaque partie</option></select></label>
      <label class="fld"><span>Après le numéro</span><select data-n="suffix">${[[" ", "espace"], [". ", "point"], [") ", "parenthèse"], [" – ", "tiret"], ["\t", "tabulation"]].map(([v, l]) => `<option value="${esc(v)}" ${d.numbering.suffix === v.replace("\\t", "\t") ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
    <label class="fld wide"><span>Numéro de feuille {{feuille}}</span><select data-n="sheets"><option value="type" ${d.numbering.sheets === "type" ? "selected" : ""}>Par type (P01, R01, S01…)</option><option value="" ${d.numbering.sheets ? "" : "selected"}>À la suite dans tout le document</option></select></label>
    <p class="hint">Sélectionnez un texte puis choisissez « Titre numéroté : niveau 1, 2 ou 3 ».</p></section>
    <section><h4>Feuille « ${esc(p.name)} »</h4>
    <label class="fld wide"><span>Nom de la feuille (nom du PDF)</span><input data-p="name" value="${esc(p.name)}"></label>
    <label class="fld wide"><span>Type de feuille <code>{{entete}}</code></span><select data-p="kind">${(Object.keys(SHEET_KINDS) as SheetKind[]).map((k) => `<option value="${k}" ${(p.kind ?? "fiche") === k ? "selected" : ""}>${SHEET_KINDS[k].prefix} · ${SHEET_KINDS[k].label} — ${SHEET_KINDS[k].entete}</option>`).join("")}</select></label>
    </section>
    <section><h4>Format et découpage</h4>
    <label class="fld wide"><span>Format</span><select data-d="preset"><option value="">Personnalisé</option>${PRESETS.map(([n, w, h]) => `<option value="${w}x${h}" ${Math.abs(toMm(p.width) - w) < 0.6 && Math.abs(toMm(p.height) - h) < 0.6 ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <div class="grid2"><label class="fld"><span>Largeur (mm)</span><input data-d="pw" value="${n1(toMm(p.width))}"></label><label class="fld"><span>Hauteur (mm)</span><input data-d="ph" value="${n1(toMm(p.height))}"></label>
      <label class="fld"><span>Découpage</span><select data-p="sections">
        <option value="1" ${(p.sections ?? 1) === 1 ? "selected" : ""}>Pleine page</option>
        <option value="2" ${p.sections === 2 ? "selected" : ""}>2 parties ✂</option>
        <option value="3" ${p.sections === 3 ? "selected" : ""}>3 parties ✂</option></select></label>
      <label class="fld"><span>Sens</span><select data-p="split" ${(p.sections ?? 1) === 1 ? "disabled" : ""}>
        <option value="h" ${p.split !== "v" ? "selected" : ""}>Empilées</option><option value="v" ${p.split === "v" ? "selected" : ""}>Côte à côte</option></select></label>
      <label class="fld"><span>Gabarit</span><select data-p="master"><option value="">Aucun</option>${d.masters.map((m) => `<option value="${m.id}" ${p.master === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label>
      <label class="fld"><span>Gabarit posé</span><select data-p="masterMode" ${(p.sections ?? 1) === 1 || !p.master ? "disabled" : ""}>
        <option value="sheet" ${p.masterMode !== "each" ? "selected" : ""}>Une fois (titre en haut)</option>
        <option value="each" ${p.masterMode === "each" ? "selected" : ""}>Dans chaque partie</option></select></label>
      <label class="fld"><span>Fond</span><input type="color" data-d="bg" value="${p.background ?? "#ffffff"}"></label></div>
    <label class="fld wide"><span>Séquence de cette feuille (vide = celle du document)</span><input data-pf="séquence" value="${esc(p.fields?.["séquence"] ?? "")}"></label>
    <label class="chk"><input type="checkbox" data-d="allpages"> Appliquer format, découpage et gabarit à toutes les feuilles</label>
    ${p.master ? `<button data-p="detach" title="Copier les barres du gabarit dans la feuille pour les modifier ici">Détacher le gabarit sur cette feuille</button>` : ""}</section>
    ${varsHelp()}
    <section><h4>Raccourcis</h4><p class="hint">V sélection · A nœuds · P plume · M rectangle · E ellipse · L ligne · T texte · H main<br>
    Espace + glisser : déplacer la vue · Ctrl/⌘ + molette : zoom · double-clic : entrer dans un groupe / éditer un texte<br>
    ⌘Z annuler · ⌘⇧Z rétablir · ⌘D dupliquer · ⌘G grouper · ⌘⇧G dissocier · flèches : décaler (⇧ ×10)</p></section>`;
}

const varsHelp = () => `<section><h4>Variables automatiques</h4><p class="hint"><code>{{atelier}}</code> <code>{{séquence}}</code> <code>{{niveau}}</code> <code>{{feuille}}</code> (01, 02… ou 01a/01b par partie) <code>{{partie}}</code> <code>{{page}}</code> <code>{{pages}}</code> <code>{{nom_feuille}}</code> <code>{{document}}</code> <code>{{date}}</code>, plus les colonnes du CSV.</p></section>`;

function bindDocProps(el: HTMLElement) {
  const d = store.doc;
  const all = () => (el.querySelector('[data-d="allpages"]') as HTMLInputElement | null)?.checked ?? false;
  const pages = () => (all() ? d.pages : [store.page]);
  el.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-d]").forEach((inp) => {
    inp.onchange = () => {
      const k = inp.dataset.d!, v = inp.value;
      if (k === "name") store.commit(() => { d.name = v || "Sans titre"; });
      if (k === "preset" && v) { const [w, h] = v.split("x").map(Number); store.commit(() => pages().forEach((p) => { p.width = Math.round(fromMm(w)); p.height = Math.round(fromMm(h)); })); zoomToFit(); }
      if (k === "pw" || k === "ph") { const num = parseFloat(v.replace(",", ".")); if (num > 0) store.commit(() => pages().forEach((p) => { p[k === "pw" ? "width" : "height"] = Math.round(fromMm(num)); })); }
      if (k === "bg") mutate(() => pages().forEach((p) => { p.background = v; }));
    };
  });
  const bg = el.querySelector<HTMLInputElement>('[data-d="bg"]');
  if (bg) liveColor(bg, "bg");
  el.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[data-f]").forEach((inp) => {
    inp.onchange = () => store.commit(() => {
      const k = inp.dataset.f!;
      if (k === "résumé" && !inp.value.trim()) delete d.fields[k]; else d.fields[k] = inp.value; // vide : « …… » dans l'en-tête
    });
  });
  el.querySelectorAll<HTMLInputElement>("[data-lc]").forEach((inp) => {
    inp.onchange = () => mutate(() => { d.levelColors[inp.dataset.lc!] = inp.value; });
    liveColor(inp, `lc:${inp.dataset.lc}`);
  });
  el.querySelectorAll<HTMLSelectElement>("[data-n]").forEach((inp) => {
    inp.onchange = () => store.commit(() => {
      if (inp.dataset.n === "sheets") { if (inp.value) d.numbering.sheets = "type"; else delete d.numbering.sheets; return; }
      const k = inp.dataset.n as "scheme" | "restart" | "suffix";
      (d.numbering as unknown as Record<string, string>)[k] = k === "suffix" ? inp.value.replace("\\t", "\t") : inp.value;
      // réglage manuel : on quitte les séparateurs propres à la variante de charte
      if (k !== "restart") { delete d.numbering.suffixes; delete d.numbering.prefix1; }
    });
  });
  el.querySelectorAll<HTMLInputElement>("[data-pf]").forEach((inp) => {
    inp.onchange = () => store.commit(() => {
      const p = store.page;
      p.fields ??= {};
      if (inp.value) p.fields[inp.dataset.pf!] = inp.value; else delete p.fields[inp.dataset.pf!];
    });
  });
  el.querySelectorAll<HTMLElement>("[data-p]").forEach((inp) => {
    const k = inp.dataset.p!;
    if (k === "detach") { inp.onclick = () => detachMaster(); return; }
    (inp as HTMLInputElement).onchange = () => {
      const v = (inp as HTMLInputElement).value;
      store.commit(() => {
        for (const p of k === "name" || k === "kind" ? [store.page] : pages()) {
          if (k === "name") p.name = v || p.name;
          if (k === "sections") p.sections = +v as 1 | 2 | 3;
          if (k === "split") p.split = v as "h" | "v";
          if (k === "master") p.master = v || null;
          if (k === "masterMode") p.masterMode = v as "sheet" | "each";
          if (k === "kind") p.kind = v as SheetKind;
        }
      });
    };
  });
  el.querySelectorAll<HTMLElement>("[data-m]").forEach((inp) => {
    if (inp.dataset.m === "done") { inp.onclick = () => { store.editingMaster = null; store.selection = []; store.emit("change"); }; return; }
    (inp as HTMLSelectElement).onchange = () => {
      const m = d.masters.find((x) => x.id === store.editingMaster)!;
      const l = m.layers.find((x) => x.id === inp.dataset.l);
      if (l) store.commit(() => { l.anchor = (inp as HTMLSelectElement).value as "top"; });
    };
  });
}

/** Copie les calques du gabarit dans la feuille (une fois par partie) et retire le gabarit. */
function detachMaster() {
  const p = store.page;
  const m = store.doc.masters.find((x) => x.id === p.master);
  if (!m) return;
  store.commit(() => {
    const areas = masterAreas(p);
    areas.forEach(({ rect: r, section: si }) => {
      for (const l of m.layers) {
        const s = r.w / m.width;
        const ty = l.anchor === "bottom" ? r.y + r.h - m.height * s : r.y;
        const c = cloneNode(l);
        c.name = `${l.name}${areas.length > 1 ? ` – partie ${si + 1}` : ""}`;
        c.anchor = undefined;
        c.transform = mulM([s, 0, 0, s, r.x, ty], c.transform);
        // variables de la partie figées ({{feuille}} 01a…)
        p.layers.unshift(c);
      }
    });
    p.master = null;
  });
}

// ------------------------------------------------------------------ données (publipostage)

function refreshData() {
  const el = $("#data");
  const d = store.doc.data;
  const vars = findVars(store.doc);
  const row = store.previewRow;
  el.innerHTML = psec("data", "Données &amp; série", `<div class="btnrow"><button data-a="csv" title="Importer un fichier CSV">Importer CSV</button></div>
    ${d.columns.length ? `<p class="hint">${d.rows.length} ligne(s). Cliquez une colonne pour l'insérer dans le texte en cours d'édition.</p>
    <div class="chips">${d.columns.map((c) => `<button class="chip ${vars.includes(c) ? "used" : ""}" data-col="${esc(c)}">{{${esc(c)}}}</button>`).join("")}</div>
    <div class="rownav"><button data-a="prev">◀</button><label class="chk"><input type="checkbox" data-a="preview" ${row !== null ? "checked" : ""}> Aperçu</label>
      <span>${row !== null ? `${row + 1} / ${d.rows.length}` : "—"}</span><button data-a="next">▶</button></div>
    <button class="primary" data-a="series">PDF de la série (${d.rows.length} exemplaire${d.rows.length > 1 ? "s" : ""})…</button>`
    : `<p class="hint">Écrivez des variables comme <code>{{prénom}}</code> dans vos textes, puis importez un CSV (export Pronote, tableur…) dont l'en-tête porte les mêmes noms : une fiche par ligne.</p>`}
    ${vars.length ? `<p class="hint">Variables du document : ${vars.map((v) => `<code class="${d.columns.includes(v) ? "ok" : "missing"}">${esc(v)}</code>`).join(" ")}</p>` : ""}`, "", d.columns.length > 0);
  bindSections(el);
  el.querySelector<HTMLElement>('[data-a="csv"]')!.onclick = () => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".csv,.tsv,.txt,text/csv";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const buf = await f.arrayBuffer();
      let text = new TextDecoder("utf-8").decode(buf);
      if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf); // exports Excel français
      const parsed = parseCsv(text);
      store.commit(() => { store.doc.data = parsed; store.previewRow = parsed.rows.length ? 0 : null; });
    };
    inp.click();
  };
  el.querySelectorAll<HTMLElement>("[data-col]").forEach((c) => {
    c.onmousedown = (e) => e.preventDefault();
    c.onclick = () => {
      const t = `{{${c.dataset.col}}}`;
      if (!insertAtCaret(t)) { navigator.clipboard?.writeText(t); c.classList.add("copied"); setTimeout(() => c.classList.remove("copied"), 900); }
    };
  });
  const nav = (d2: number) => { if (!d.rows.length) return; store.previewRow = ((store.previewRow ?? -d2) + d2 + d.rows.length) % d.rows.length; renderCanvas(); refreshData(); };
  el.querySelector<HTMLElement>('[data-a="prev"]')?.addEventListener("click", () => nav(-1));
  el.querySelector<HTMLElement>('[data-a="next"]')?.addEventListener("click", () => nav(1));
  el.querySelector<HTMLInputElement>('[data-a="preview"]')?.addEventListener("change", (e) => {
    store.previewRow = (e.target as HTMLInputElement).checked && d.rows.length ? 0 : null; renderCanvas(); refreshData();
  });
  el.querySelector<HTMLElement>('[data-a="series"]')?.addEventListener("click", () => document.dispatchEvent(new CustomEvent("pdf-dialog", { detail: { series: true } })));
}


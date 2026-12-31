// Réimport du fichier Affinity d'origine dans le document ouvert : le contenu venu d'Affinity est
// remplacé par un import neuf (le lecteur .af progresse), ce qui a été ajouté dans FicheStudio est
// gardé — calques et éléments créés après l'import, compétences, étapes, étiquettes, visibilité,
// gabarits et réglages du document.
import { importAffinity } from "./io/afimport";
import { buildPages, layerKind, separerFiches, SHEET_OF, shortNames } from "./layerpages";
import { clesDesFiches, empreinteFiche } from "./fiches";
import { cloneNode } from "./ops";
import { walk, type Doc, type GroupNode, type Page, type SceneNode } from "./model";
import { assetTrash, store } from "./store";

const CORR = /(_|\s|^)corr(ig[ée])?(_|\s|$)/i;
const AF = /\.(af|afdesign|afpub|afphoto)$/i;

/** Date de création d'un élément, lue dans son identifiant (préfixe + Date.now() en base 36). */
function idTime(id: string): number {
  const t = parseInt(id.replace(/^[a-z]/, "").slice(0, 8), 36);
  return Number.isFinite(t) ? t : 0;
}

/** Moment de l'import d'un ancien document (sans « source ») : le plus ancien identifiant. */
function importTime(doc: Doc): number {
  if (doc.source?.importedAt) return doc.source.importedAt;
  let t = Infinity;
  for (const p of doc.pages) walk(p.layers, (n) => { const v = idTime(n.id); if (v > 1e12 && v < t) t = v; });
  return t === Infinity ? Date.now() : t;
}

/** Fichier .af d'origine : dossier connu, sinon dossier local de l'explorateur de documents, sinon on le demande. */
async function findSource(doc: Doc, pick: () => Promise<File | null>): Promise<File | null> {
  const local = async (root: string, rel: string) => {
    const r = await fetch(`__localdocs/file?root=${encodeURIComponent(root)}&rel=${encodeURIComponent(rel)}`).catch(() => null);
    if (!r?.ok) return null;
    const f = new File([await r.blob()], rel.split("/").pop()!) as File & { fsDir?: string };
    f.fsDir = `${root}/${rel}`.replace(/\/[^/]*$/, "");
    return f;
  };
  if (doc.source?.dir) {
    const f = await local(doc.source.dir, doc.source.name);
    if (f) return f;
  }
  let root = "";
  try { root = localStorage.getItem("fichestudio.localDir") ?? ""; } catch { /* rien */ }
  if (root) {
    const r = await fetch(`__localdocs/list?root=${encodeURIComponent(root)}`).then((x) => x.json()).catch(() => null);
    const want = (doc.source?.name ?? "").toLowerCase();
    const hit = (r?.files as { name: string; path: string }[] | undefined)?.find((e) =>
      AF.test(e.name) && (e.name.toLowerCase() === want || e.name.replace(AF, "") === doc.name));
    if (hit) {
      const f = await local(r.root, hit.path + hit.name);
      if (f) return f;
    }
  }
  return pick();
}

const MINUTE = 60_000;
/** Élément ajouté à la main : créé à plus d'une minute (avant ou après) du lot auquel il appartient (import, ou « Calques →
 *  feuilles »). « Avant » : ajout déjà gardé par un réimport précédent, dont la date d'import a changé depuis. */
const ajoute = (id: string, lot: number) => { const t = idTime(id); return t > 1e12 && Math.abs(t - lot) > MINUTE; };
/** Calque qui vient du fichier Affinity (son nom est dans les empreintes du dernier import). Inchangé, il est gardé d'une
 *  synchronisation à l'autre avec ses identifiants : c'est son propre lot, plus ancien que la date d'import. */
const duFichier = (l: SceneNode, d: Doc) => d.source?.fiches?.[l.name] !== undefined;
const calqueAjoute = (l: SceneNode, lot: number, d: Doc) => ajoute(l.id, lot) && !duFichier(l, d);

const texteDe = (n: SceneNode): string => n.type === "text" ? n.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n")
  : n.type === "group" ? n.children.map(texteDe).join("|") : "";
/** L'élément réimporté qui correspond : même texte d'abord (un élément inséré avant lui ne décale pas les suivants), sinon même nom. */
function pareil(c: SceneNode, pool: SceneNode[], textes: Map<SceneNode, string>): number {
  const nom = (o: SceneNode) => o.name === c.name && o.type === c.type, t = texteDe(c);
  const place = (o: SceneNode) => Math.abs(o.transform[4] - c.transform[4]) + Math.abs(o.transform[5] - c.transform[5]) < 2;
  const txt = (o: SceneNode) => textes.get(o) === t;
  for (const f of [(o: SceneNode) => txt(o) && place(o), (o: SceneNode) => !!t && txt(o), () => true]) {
    const k = pool.findIndex((o) => nom(o) && f(o));
    if (k >= 0) return k;
  }
  return -1;
}

/** Reporte sur l'élément réimporté ce qu'on lui a ajouté dans FicheStudio, et y remet les éléments ajoutés à la main. */
function carry(from: SceneNode, to: SceneNode, lot: number): number {
  if (from.comp?.length) to.comp = [...from.comp];
  if (from.step) to.step = true;
  if (from.tag) to.tag = from.tag;
  to.visible = from.visible;
  to.locked = from.locked;
  if (from.type !== "group" || to.type !== "group") return 0;
  if (from.isLayer) { to.isLayer = true; if (from.anchor) to.anchor = from.anchor; }
  const pool = [...to.children], textes = new Map(pool.map((o) => [o, texteDe(o)]));
  let kept = 0;
  from.children.forEach((c, i) => {
    if (ajoute(c.id, lot)) { to.children.splice(Math.min(i, to.children.length), 0, c); kept++; return; }
    const k = pareil(c, pool, textes);
    if (k >= 0) { kept += carry(c, pool[k], lot); pool.splice(k, 1); }
  });
  return kept;
}

const aAjout = (n: SceneNode, lot: number): boolean => n.type === "group" && n.children.some((c) => ajoute(c.id, lot) || aAjout(c, lot));

/** Synchronisation : une fiche retouchée dans FicheStudio n'est pas écrasée. `choix` : version prise quand elle a changé des deux
 *  côtés. `intact` : document jamais réenregistré depuis son import (utile aux documents d'avant les empreintes de fiches). */
export interface Synchro { choix: "fichestudio" | "affinity"; intact: boolean }
type Regle = Synchro & { old: Doc; fresh: Doc; r: Fusion; cles: Map<GroupNode, string> };

/** Garder la fiche `l` de FicheStudio plutôt que `n`, celle du fichier Affinity ? */
function garderFiche(l: GroupNode, n: GroupNode, lot: number, nom: string, g: Regle): boolean {
  const ici = empreinteFiche(l, g.old.assets), la = empreinteFiche(n, g.fresh.assets), base = g.old.source?.fiches?.[g.cles.get(l) ?? l.name];
  if (ici === la) return true;
  // sans empreinte : seuls un élément ajouté ou un autre texte montrent une retouche (le lecteur d'Affinity a changé depuis)
  const retouchee = base ? ici !== base : !g.intact && (aAjout(l, lot) || texteDe(l) !== texteDe(n));
  if (!retouchee) return false;
  if (base === la) return true;   // Affinity n'a pas changé cette fiche
  g.r.conflits.push(nom);
  return g.choix === "fichestudio";
}

/** Calques d'une feuille : réimportés, appariés par nom ; ceux ajoutés à la main sont remis à leur place. */
function reporter(op: Page, neufs: GroupNode[], lotPage: number, old: Doc, g?: Regle): { layers: GroupNode[]; kept: number } {
  const pool = [...neufs], layers = [...neufs];
  let kept = 0;
  op.layers.forEach((l, j) => {
    if (calqueAjoute(l, lotPage, old)) { layers.splice(Math.min(j, layers.length), 0, l); kept++; return; }
    const lot = duFichier(l, old) ? idTime(l.id) || lotPage : lotPage, k = pool.findIndex((o) => o.name === l.name);
    if (k >= 0) {
      const n = pool[k];
      pool.splice(k, 1);
      if (g && garderFiche(l, n, lot, op.kind ? op.name : l.name, g)) layers[layers.indexOf(n)] = l;
      else kept += carry(l, n, lot);
    } else if (g && neufs.some((n) => n.children.some((c) => c.type === "group" && c.name === l.name)) && !aAjout(l, lot)) {
      return;   // corrigé rangé depuis dans sa fiche (« X_Corr » dans « X ») : le garder à côté le montrerait deux fois
    } else if (g) { layers.splice(Math.min(j, layers.length), 0, l); g.r.absentes.push(l.name); }   // rien n'est supprimé
  });
  // fiche retirée dans FicheStudio alors que le fichier Affinity l'avait déjà : elle ne revient pas
  if (g) for (const n of pool) if (g.old.source?.fiches?.[n.name]) { layers.splice(layers.indexOf(n), 1); g.r.sansFeuille.push(n.name); }
  return { layers, kept };
}

/** Fiches renommées dans Affinity (même contenu, autre nom) : `old` prend les noms du fichier et l'ordre de ses calques, sinon chaque
 *  fiche serait gardée sous l'ancien nom et ajoutée sous le nouveau. Les feuilles suivent, sauf celles nommées à la main.
 *  Renvoie les feuilles renommées (« ancien nom → nouveau nom »). */
export function renommerFiches(old: Doc, fresh: Doc): string[] {
  const avant = clesDesFiches(old.pages), neuves = clesDesFiches(fresh.pages);
  const connues = new Set(avant.values()), actuelles = new Set(neuves.values());
  const libres = [...neuves].filter(([, k]) => !connues.has(k)).map(([l]) => ({ l, e: empreinteFiche(l, fresh.assets, false) }));
  const paires = new Map<GroupNode, GroupNode>();   // fiche du document → fiche du fichier
  for (const [l, k] of avant) if (!actuelles.has(k) && libres.length) {
    const e = empreinteFiche(l, old.assets, false), i = libres.findIndex((x) => x.e === e);
    if (i >= 0) paires.set(l, libres.splice(i, 1)[0].l);
  }
  if (!paires.size) return [];
  const base = old.source?.fiches, intactes = new Set([...avant].filter(([l, k]) => base?.[k] === empreinteFiche(l, old.assets)).map(([l]) => l));
  const parCle = new Map([...neuves].map(([l, k]) => [k, l]));
  for (const [l, k] of avant) if (!paires.has(l) && parCle.has(k)) paires.set(l, parCle.get(k)!);
  // noms des feuilles, comme pour un atelier nouveau
  const fichesDe = (p: Page) => p.layers.filter((l) => layerKind(l.name) !== "autre" && !/^ARCHIVE/i.test(l.name) && !/_(corr|comp)$/i.test(l.name));
  const nomDe = new Map<GroupNode, string>(), feuilles = separerFiches(fresh.pages.map((p) => ({ ...p, layers: p.layers.map((l) => ({ ...l, children: [] })) }))).pages;
  let rang = 0;
  for (const p of fresh.pages) { const f = fichesDe(p); if (f.length < 2) rang++; else for (const l of f) nomDe.set(l, feuilles[rang++].name); }
  const recopier = (de: SceneNode, vers: SceneNode) => {
    vers.name = de.name;
    if (de.type === "group" && vers.type === "group") de.children.forEach((c, i) => vers.children[i] && recopier(c, vers.children[i]));
  };
  const faites: string[] = [], place = new Map<Page, number>(), ordre = [...nomDe.keys()];
  for (const p of old.pages) {
    const l = p.layers.find((x) => paires.has(x)), n = l && paires.get(l)!, nom = n && nomDe.get(n);
    if (!l || !n || !nom || !p.kind) continue;
    place.set(p, ordre.indexOf(n));
    if (nom !== p.name && l.name.endsWith(p.name.replace(/ \(\d+\)$/, ""))) { faites.push(`${p.name} → ${nom}`); p.name = nom; p.kind = SHEET_OF[layerKind(n.name)]; }
  }
  const ancienne = new Map(avant);
  for (const [l, n] of paires) if (l.name !== n.name) recopier(n, l);
  if (base) {
    const suite = { ...base };
    for (const [l] of paires) delete suite[ancienne.get(l)!];
    for (const [l, k] of clesDesFiches(old.pages)) if (paires.has(l) && base[ancienne.get(l)!]) suite[k] = intactes.has(l) ? empreinteFiche(l, old.assets) : base[ancienne.get(l)!];
    old.source!.fiches = suite;
  }
  // une feuille faite à la main reste après celle qu'elle suivait
  let dernier = -1;
  const cle = new Map(old.pages.map((p, i) => [p, [dernier = place.get(p) ?? dernier, i] as const]));
  old.pages.sort((a, b) => cle.get(a)![0] - cle.get(b)![0] || cle.get(a)![1] - cle.get(b)![1]);
  return faites;
}

const mots = (p: Page) => new Set(p.layers.flatMap((l) => [l.name, ...texteDe(l).toLowerCase().split(/[^\p{L}\p{N}]+/u)]).filter((m) => m.length > 2));
/** Feuilles d'avant ↔ feuilles réimportées : par leur contenu, dans l'ordre (une feuille insérée ne décale pas les suivantes) ;
 *  entre deux feuilles reconnues, celles qui restent vont par rang. */
function apparier(vieilles: Page[], neuves: Page[]): Map<Page, Page> {
  const a = vieilles.map(mots), b = neuves.map(mots);
  const sim = a.map((x) => b.map((y) => { const n = [...x].filter((m) => y.has(m)).length; return n ? n / (x.size + y.size - n) : 0; }));
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const v = (i: number, j: number) => (sim[i][j] >= 0.4 ? sim[i][j] + t[i + 1][j + 1] : -1);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = Math.max(t[i + 1][j], t[i][j + 1], v(i, j));
  const out = new Map<Page, Page>();
  let i = 0, j = 0, i0 = 0, j0 = 0;
  const combler = () => { for (let k = 0; i0 + k < i && j0 + k < j; k++) out.set(vieilles[i0 + k], neuves[j0 + k]); };
  while (i < a.length && j < b.length) {
    if (v(i, j) === t[i][j]) { combler(); out.set(vieilles[i], neuves[j]); i0 = ++i; j0 = ++j; }
    else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
  }
  i = a.length; j = b.length;
  combler();
  return out;
}

/** `conflits` : fiches changées dans Affinity et retouchées dans FicheStudio ; `absentes` : fiches gardées bien qu'elles ne soient
 *  plus dans le fichier Affinity (synchronisation seulement). */
export interface Fusion { pages: Page[]; kept: number; retirees: string[]; nouvelles: string[]; sansFeuille: string[]; conflits: string[]; absentes: string[] }

/** Fusion du document et d'un import neuf. Une feuille garde son nom : c'est par lui que l'avancement des classes est repéré.
 *  `retirees`, `nouvelles` : feuilles disparues ou apparues ; `sansFeuille` : fiches du fichier Affinity qui n'ont pas de feuille
 *  dans un document déjà passé par « Calques → feuilles ». */
export function mergeReimport(old: Doc, fresh: Doc, synchro?: Synchro): Fusion {
  const lot = importTime(old);
  const r: Fusion = { pages: [], kept: 0, retirees: [], nouvelles: [], sansFeuille: [], conflits: [], absentes: [] };
  const cles = clesDesFiches(old.pages), neuves = clesDesFiches(fresh.pages);   // deux fiches du même nom (recto, verso) restent distinctes
  const g = synchro && { ...synchro, old, fresh, r, cles };
  // « Calques → feuilles » : la feuille vient d'un calque du fichier, retrouvé par son nom
  const fiches = new Map<string, { page: Page; layer: GroupNode }>();
  for (const page of fresh.pages) if (page.layers.length > 1) for (const layer of page.layers) if (layerKind(layer.name) !== "autre" && !fiches.has(neuves.get(layer)!)) fiches.set(neuves.get(layer)!, { page, layer });
  const decoupees = new Map(old.pages.flatMap((p) => { const l = p.kind && p.layers.find((x) => fiches.has(cles.get(x)!)); return l ? [[p, l] as const] : []; }));
  const eclatees = new Set([...decoupees.values()].map((l) => fiches.get(cles.get(l)!)!.page));
  // feuille faite dans FicheStudio (aucun de ses calques ne vient de l'import), ou découpée d'un calque renommé depuis : gardée telle quelle
  const main = (p: Page) => !decoupees.has(p) && ((!!p.kind && eclatees.size > 0) || p.layers.every((l) => calqueAjoute(l, lot, old)));
  const paires = apparier(old.pages.filter((p) => !decoupees.has(p) && !main(p)), fresh.pages);
  const garder = (op: Page, np: Page, layers: GroupNode[]): Page =>
    ({ ...np, layers, id: op.id, name: op.name, sections: op.sections, split: op.split, master: op.master, masterMode: op.masterMode, fields: op.fields, ...(op.kind ? { kind: op.kind } : {}) });
  const place = new Map<Page, Page>();   // feuille réimportée → feuille du résultat
  for (const op of old.pages) {
    const l = decoupees.get(op), np = paires.get(op);
    if (l) {
      const f = fiches.get(cles.get(l)!)!, neuf = cloneNode(f.layer);
      walk([neuf], (n) => { if (n.type === "group" && CORR.test(n.name)) n.visible = false; });   // corrigés masqués, comme au découpage
      const x = reporter(op, [neuf], idTime(l.id), old, g);
      r.kept += x.kept;
      r.pages.push(garder(op, f.page, x.layers));
    } else if (np) {
      const x = reporter(op, np.layers, lot, old, g);
      r.kept += x.kept;
      const p = garder(op, np, x.layers);
      place.set(np, p);
      r.pages.push(p);
    } else if (main(op)) { r.pages.push(op); r.kept++; } else if (g) { r.pages.push(op); r.absentes.push(op.name); } else r.retirees.push(op.name);
  }
  const noms = new Set(old.pages.map((p) => p.name)), faites = new Set([...decoupees.values()].map((l) => cles.get(l)!));
  fresh.pages.forEach((np, i) => {
    if (place.has(np)) return;
    if (eclatees.has(np)) {
      const reste = np.layers.filter((l) => fiches.has(neuves.get(l)!) && !faites.has(neuves.get(l)!));
      // déjà dans le fichier au dernier import : l'enseignant a choisi de ne pas en faire une feuille
      const ajoutees = g ? reste.filter((l) => !old.source?.fiches?.[neuves.get(l)!]) : [];
      r.sansFeuille.push(...reste.filter((l) => !ajoutees.includes(l)).map((l) => l.name));
      const courts = shortNames(np.layers.filter((l) => fiches.has(neuves.get(l)!)).map((l) => l.name)), rangs = np.layers.filter((l) => fiches.has(neuves.get(l)!));
      for (const l of ajoutees) {
        const [p] = buildPages(np, [l], { layerIds: [], corrections: "hidden", removeSource: false, pruneAssets: false, target: "this" });
        p.name = courts[rangs.indexOf(l)];
        for (let n = 2; noms.has(p.name); n++) p.name = `${courts[rangs.indexOf(l)]} (${n})`;
        noms.add(p.name);
        // à la suite de la fiche qui la précède dans le fichier Affinity
        const avant = rangs.slice(0, rangs.indexOf(l)).reverse().map((x) => r.pages.findIndex((q) => q.layers.some((y) => y.name === x.name))).find((i) => i >= 0);
        r.pages.splice(avant === undefined ? r.pages.length : avant + 1, 0, p);
        r.nouvelles.push(p.name);
      }
      return;
    }
    let name = np.name;   // jamais le nom d'une autre feuille, même retirée : elle en prendrait l'avancement
    for (let n = noms.size + 1; noms.has(name); n++) name = `Page ${n}`;
    noms.add(name);
    const p = { ...np, name }, avant = i ? place.get(fresh.pages[i - 1]) : undefined;
    r.pages.splice(avant ? r.pages.indexOf(avant) + 1 : i ? r.pages.length : 0, 0, p);
    place.set(np, p);
    r.nouvelles.push(name);
  });
  return r;
}

/** Applique la fusion au document : feuilles, images (celles du nouvel import et celles des éléments gardés), source. */
export function appliquer(old: Doc, fresh: Doc, pages: Page[], corbeille: Doc["assets"] = assetTrash) {
  const used = new Set<string>();
  for (const p of [...pages, ...old.masters]) walk(p.layers, (n) => { if (n.type === "image") used.add(n.asset); });
  // (les images retirées passent à la corbeille du magasin : ⌘Z les retrouve)
  for (const k of Object.keys(old.assets)) if (!used.has(k)) { corbeille[k] = old.assets[k]; delete old.assets[k]; }
  for (const [k, a] of Object.entries(fresh.assets)) if (used.has(k)) old.assets[k] = a;
  old.pages = pages;
  old.source = fresh.source;
}

/** Réimporte le document actif ; renvoie un message pour la barre d'état. */
export async function reimportAffinity(pick: () => Promise<File | null>): Promise<string> {
  const old = store.doc;
  const file = await findSource(old, pick);
  if (!file) return "Réimport annulé.";
  if (!AF.test(file.name)) return "Choisissez un fichier Affinity (.af).";
  if (!confirm(`Réimporter « ${old.name} » depuis ${file.name} ?\n\nLe contenu venu d'Affinity est remplacé par un import à jour (les retouches faites sur ces éléments sont perdues). Vos calques et éléments ajoutés, compétences, étapes, gabarits et réglages sont gardés. ⌘Z pour revenir.`)) return "Réimport annulé.";
  const { doc: fresh } = await importAffinity(await file.arrayBuffer(), file.name, { dir: (file as File & { fsDir?: string }).fsDir });
  const { pages, kept } = mergeReimport(old, fresh);
  store.commit(() => {
    appliquer(old, fresh, pages);
    store.pageIndex = Math.min(store.pageIndex, pages.length - 1);
    store.selection = []; store.scope = null; store.activeLayer = null;
  }, "doc");
  return `« ${old.name} » réimporté depuis ${file.name}${kept ? ` — ${kept} élément(s) ajouté(s) dans FicheStudio conservé(s)` : ""} (⌘Z pour revenir).`;
}

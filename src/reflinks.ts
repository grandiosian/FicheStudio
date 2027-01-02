// Renvois cliquables en présentation : « (aide : ressource 9) », « ressources 9 et 10 », « ressource SEGPA 2 »,
// ou un nom de feuille (« R09 », « E01 »). Une ressource numérotée est repérée par son titre « Ressource 9 »,
// souvent l'un des encadrés d'une feuille R… (R04 contient les ressources 8 et 9) : on cadre alors cet encadré.
// Aussi « ressource n°3 », et une feuille nommée par son bandeau (« RESSOURCE ÉVALUATION GÉNÉRALE - … »).
import { isCorrection, type Doc, type SceneNode, type TextNode } from "./model";

export interface RefTarget { page: number; node: string | null; label: string }
export interface RefMatch { start: number; end: number; key: string; kind: "res" | "sheet" }

export const plainText = (n: TextNode) => n.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");

/** « 09 » → « 9 », « s1 » → « S1 » ; « SEGPA 1 » se note « S1 » (titres « Ressource S1 »). */
const normKey = (tok: string, segpa: boolean) => {
  const m = tok.toUpperCase().match(/^(S?)0*(\d+)$/);
  return m ? `${segpa ? "S" : m[1]}${m[2]}` : tok.toUpperCase();
};

const TITLE = /^ressources?\s+(?:n\s*°\s*)?(segpa\s+)?(s?\d+)$/i;
/** « Ressource 1 : la chaîne d'information » : un titre seulement sur une feuille de ressources (ailleurs, ce peut être une consigne). */
const TITRE_LONG = /^ressource\s+(?:n\s*°\s*)?(segpa\s+)?(s?\d+)\s*[:–—-]\s*\S/i;
/** Bandeau d'une feuille : « RESSOURCE ÉVALUATION GÉNÉRALE - DOCUMENTS A, B, C ». */
const BANDEAU = /^RESSOURCES?\s+(?:D['’]|DE L['’]|DE LA |DU |DES )?(?!S\d)(\p{Lu}[\p{Lu}\d' ’]{2,60}?)\s*(?:[-–—:].*)?$/u;
/** Sans accents ni majuscules, lettre pour lettre : les rangs restent ceux du texte. */
const simple = (t: string) => [...t].map((c) => { const s = c.normalize("NFD")[0].toLowerCase(); return s.length === c.length ? s : c; }).join("").replace(/[’]/g, "'");

/** Titres des ressources numérotées du document : clé → feuille et encadré (null = toute la feuille). */
export interface Renvois { targets: Map<string, RefTarget>; titleIds: Set<string>; noms: string[] }
export function resourceIndex(doc: Doc): Renvois {
  const found = new Map<string, { page: number; node: string }[]>();
  const titleIds = new Set<string>(), bandeaux = new Map<string, Set<number>>(), ecrits = new Map<string, string>();
  // une feuille de ressources passe avant la fiche pédagogique qui les énumère
  const isRes = (i: number) => /^(ressource|evalres)$/.test(doc.pages[i].kind ?? "") || /(^|[_\s])R\d/i.test(doc.pages[i].name);
  const visit = (nodes: SceneNode[], page: number) => {
    for (const n of nodes) {
      if (n.type === "group") { visit(n.children, page); continue; }
      if (n.type !== "text") continue;
      const texte = plainText(n), premiere = texte.trim().split("\n")[0].trim(), ressource = isRes(page);
      const m = texte.replace(/\s+/g, " ").trim().match(TITLE) ?? (ressource ? premiere.match(TITLE) ?? premiere.match(TITRE_LONG) : null);
      if (!m) {
        const nom = ressource && premiere.match(BANDEAU);
        if (nom) { const k = simple(nom[1].trim()); ecrits.set(k, nom[1].trim().toLowerCase()); (bandeaux.get(k) ?? bandeaux.set(k, new Set()).get(k)!).add(page); titleIds.add(n.id); }
        continue;
      }
      const key = normKey(m[2], !!m[1]);
      (found.get(key) ?? found.set(key, []).get(key)!).push({ page, node: n.id });
    }
  };
  doc.pages.forEach((p, i) => visit(p.layers, i));
  const targets = new Map<string, RefTarget>();
  for (const [key, list] of found) {
    const page = (list.find((x) => isRes(x.page)) ?? list[0]).page;
    const onPage = list.filter((x) => x.page === page);
    // seuls les titres de la feuille retenue ne sont pas cliquables (« Ressource 8 » dans la fiche péda l'est)
    onPage.forEach((x) => titleIds.add(x.node));
    // le même titre répété sur la feuille (« Ressource S1 » sur chaque partie) : c'est toute la feuille
    targets.set(key, { page, node: onPage.length === 1 ? onPage[0].node : null, label: `Ressource ${key} · ${doc.pages[page].name}` });
  }
  // un nom porté par plusieurs feuilles ne dit pas laquelle ouvrir
  const noms = [...bandeaux].filter(([, l]) => l.size === 1).map(([k]) => k).sort((a, b) => b.length - a.length);
  for (const k of noms) { const [page] = bandeaux.get(k)!; targets.set(k, { page, node: null, label: `Ressource ${ecrits.get(k)} · ${doc.pages[page].name}` }); }
  return { targets, titleIds, noms };
}

const RES = /\b(ressources?)\s+(?:n\s*°\s*)?(segpa\s+)?((?:s?\d+)(?:\s*(?:,|et|à|-)\s*s?\d+)*)/giu;
/** Nom de feuille ; « R3 » pour « R03 » seulement après « ressource » (R3 peut être une résistance). */
const SHEET = /(\bressources?\s+)?\b([A-Z]{1,2}\d{1,2})\b/gi;

/** Renvois dans un texte ; `sheets` : noms des feuilles du document (pour « R09 ») ; `noms` : ressources nommées par leur bandeau. */
export function findRefs(text: string, sheets: Set<string>, noms: string[] = []): RefMatch[] {
  const out: RefMatch[] = [];
  const plat = noms.length ? simple(text) : "";
  if (plat) for (const m of plat.matchAll(/\bressources?\s+(?:d'|de l'|de la |du |des )?/g)) {
    const s = m.index! + m[0].length, nom = noms.find((n) => plat.startsWith(n, s) && !/[a-z0-9]/.test(plat[s + n.length] ?? ""));
    if (nom) out.push({ start: m.index!, end: s + nom.length, key: nom, kind: "res" });
  }
  for (const m of text.matchAll(RES)) {
    const listStart = m.index! + m[0].length - m[3].length;
    let first = true;
    for (const t of m[3].matchAll(/s?\d+/giu)) {
      const s = listStart + t.index!, e = s + t[0].length;
      // le premier numéro emporte le mot « ressource » : la zone à cliquer est plus grande
      out.push({ start: first ? m.index! : s, end: e, key: normKey(t[0], !!m[2]), kind: "res" });
      first = false;
    }
  }
  for (const m of text.matchAll(SHEET)) {
    const court = m[2].match(/^(R)(\d)$/), key = m[1] && court && !sheets.has(m[2]) ? `R0${court[2]}` : m[2];
    const s = m.index!, e = s + m[0].length;
    if (sheets.has(key) && !out.some((o) => s < o.end && e > o.start)) out.push({ start: s, end: e, key, kind: "sheet" });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Cible d'un renvoi ; `sheets` : nom → rang de la feuille. */
export const cibleDe = (r: Pick<RefMatch, "key" | "kind">, idx: Renvois, sheets: Map<string, number>): RefTarget | undefined =>
  r.kind === "res" ? idx.targets.get(r.key) : sheets.has(r.key) ? { page: sheets.get(r.key)!, node: null, label: `Feuille ${r.key}` } : undefined;

/** Textes élève d'une feuille : les corrigés apparaissent étape par étape, pas de renvoi dedans. */
export function textesEleve(layers: SceneNode[]): TextNode[] {
  const out: TextNode[] = [];
  const visit = (nodes: SceneNode[]) => {
    for (const n of nodes) {
      if (!n.visible || isCorrection(n) || n.step) continue;
      if (n.type === "group") visit(n.children); else if (n.type === "text") out.push(n);
    }
  };
  visit(layers);
  return out;
}

const NS = "http://www.w3.org/2000/svg";
/** Pose dans `calque` un rectangle cliquable sur chaque renvoi de la feuille dessinée dans `dessin` (présentation, éditeur, ressource
 *  à côté). `data-k` : rang dans les renvois rendus. `calque` est dans le repère de la page ; `ici` : rang de la feuille. */
export function poserRenvois(calque: SVGGElement, dessin: Element, layers: SceneNode[], idx: Renvois, sheets: Map<string, number>, ici: number, aide: (t: RefTarget) => string): { ref: RefMatch; cible: RefTarget }[] {
  calque.innerHTML = "";
  const poses: { ref: RefMatch; cible: RefTarget }[] = [], repere = calque.getCTM()?.inverse(), noms = new Set(sheets.keys());
  if (!repere) return poses;
  for (const n of textesEleve(layers)) {
    if (idx.titleIds.has(n.id)) continue;
    const g = dessin.querySelector(`[data-id="${n.id}"]`);
    if (!g) continue;
    // les lignes du cadre, mises bout à bout (un renvoi peut passer à la ligne)
    const lines = [...g.querySelectorAll<SVGTextElement>("text")];
    let full = "";
    const at: { el: SVGTextElement; i: number }[] = [];
    lines.forEach((el, li) => {
      const t = el.textContent ?? "";
      for (let i = 0; i < t.length; i++) at.push({ el, i });
      full += t;
      if (li < lines.length - 1) { full += " "; at.push({ el, i: -1 }); }
    });
    for (const ref of findRefs(full, noms, idx.noms)) {
      const cible = cibleDe(ref, idx, sheets);
      if (!cible || (cible.page === ici && !cible.node)) continue;
      // un rectangle par ligne touchée
      const byLine = new Map<SVGTextElement, DOMRect[]>();
      for (let c = ref.start; c < ref.end; c++) {
        const a = at[c];
        if (!a || a.i < 0) continue;
        try { (byLine.get(a.el) ?? byLine.set(a.el, []).get(a.el)!).push(a.el.getExtentOfChar(a.i)); } catch { /* caractère non dessiné */ }
      }
      const k = poses.push({ ref, cible }) - 1;
      for (const [el, ext] of byLine) {
        const m = repere.multiply(el.getCTM()!);
        const x0 = Math.min(...ext.map((e) => e.x)), x1 = Math.max(...ext.map((e) => e.x + e.width));
        const y0 = Math.min(...ext.map((e) => e.y)), y1 = Math.max(...ext.map((e) => e.y + e.height));
        const pts = [[x0, y0], [x1, y1]].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
        const r = document.createElementNS(NS, "rect");
        const pad = (y1 - y0) * 0.12;
        r.setAttribute("x", String(Math.min(pts[0].x, pts[1].x) - pad));
        r.setAttribute("y", String(Math.min(pts[0].y, pts[1].y) - pad));
        r.setAttribute("width", String(Math.abs(pts[1].x - pts[0].x) + 2 * pad));
        r.setAttribute("height", String(Math.abs(pts[1].y - pts[0].y) + 2 * pad));
        r.setAttribute("rx", String(pad * 2));
        r.setAttribute("class", "reflink");
        r.dataset.k = String(k);
        const tt = document.createElementNS(NS, "title");
        tt.textContent = aide(cible);
        r.appendChild(tt);
        calque.appendChild(r);
      }
    }
  }
  return poses;
}

type Boite = { x: number; y: number; w: number; h: number };
/** Bloc visuel autour d'un point : le plus petit objet qui le contient, puis ceux qui le touchent (cellules, blocs collés…), même
 *  s'ils ne sont pas groupés. Les fonds qui couvrent presque toute la feuille ne comptent pas. */
export function blocVisuel(boites: Boite[], x: number, y: number, feuille: { w: number; h: number }): Boite | null {
  const area = feuille.w * feuille.h, tol = feuille.w * 0.004;
  const pool = boites.filter((b) => b.w * b.h < area * 0.6);
  const seed = pool.filter((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h).sort((a, b) => a.w * a.h - b.w * b.h)[0];
  if (!seed) return null;
  let u = { ...seed }, grew = true;
  const used = new Set<Boite>([seed]);
  while (grew) {
    grew = false;
    for (const b of pool) {
      if (used.has(b)) continue;
      if (b.x <= u.x + u.w + tol && b.x + b.w >= u.x - tol && b.y <= u.y + u.h + tol && b.y + b.h >= u.y - tol) {
        const x0 = Math.min(u.x, b.x), y0 = Math.min(u.y, b.y);
        const nu = { x: x0, y: y0, w: Math.max(u.x + u.w, b.x + b.w) - x0, h: Math.max(u.y + u.h, b.y + b.h) - y0 };
        if (nu.w * nu.h > area * 0.6) continue; // on ne déborde pas sur toute la feuille
        u = nu; used.add(b); grew = true;
      }
    }
  }
  return u;
}

// Composition du texte, calée sur Affinity (mesures faites dans Affinity 3.3) :
// - 1re ligne d'un cadre : la hauteur des capitales touche le haut du cadre ;
// - interligne = interligne « idéal » de la police (ascendante + descendante + interligne
//   typographique) × interligne relatif du paragraphe ;
// - retraits gauche/droit/1re ligne, tabulations à pas régulier depuis le bord du cadre,
//   espaces avant/après paragraphe.
import type { Paragraph, Run, TextNode } from "./model";

const ctx = document.createElement("canvas").getContext("2d")!;

export const isMono = (font: string) => /mono|menlo|monaco|consolas|courier|source code|fira code/i.test(font);

/** Police CSS et ses remplaçantes, les mêmes partout (composition, affichage, édition) si la police manque sur le poste. */
export const fontFamily = (font: string, q = "'", glyphFont?: string): string => {
  if (glyphFont) return [font, glyphFont].map((f) => q + f + q).join(",") + "," + fontFamily(isMono(glyphFont) ? glyphFont : font, q).split(",").slice(1).join(",");
  // polices de code : une remplaçante à chasse fixe (0,6 em comme Menlo), sinon les cases à compléter ne tombent plus en face
  if (isMono(font)) return [font, ...["Menlo", "DejaVu Sans Mono", "Courier New"].filter((f) => f !== font)].map((f) => q + f + q).join(",") + ",monospace";
  const near = /^Helvetica/i.test(font) ? ["Helvetica Neue", "Helvetica", "Arial"] : /^Arial Narrow$/i.test(font) ? ["Liberation Sans Narrow", "Arial"] : ["Arial"];
  return [font, ...near.filter((f) => f !== font)].map((f) => q + f + q).join(",") + ",sans-serif";
};
export const cssFont = (r: Pick<Run, "italic" | "weight" | "size" | "font" | "glyphFont">) =>
  `${r.italic ? "italic " : ""}${r.weight} ${r.size}px ${fontFamily(r.font, '"', r.glyphFont)}`;

// Interligne idéal mesuré dans Affinity (em) : le canevas ne donne pas l'interligne typographique (lineGap).
const IDEAL: Record<string, number> = { Arial: 1.15, "Arial Narrow": 1.1475, "Arial Black": 1.41, Helvetica: 1.15, Menlo: 1.1641 };

// Symboles qu'Affinity prend dans une police du Mac (①, ★, ₂…) : chasse et interligne idéal (em), mesurés dans Affinity.
// Sur un poste sans cette police, le symbole de remplacement est mis à la même largeur : les lignes se coupent au même endroit.
const SYMBOLS: Record<string, { adv: number; ideal: number; other?: Record<string, number> }> = {
  "Apple SD Gothic Neo": { adv: 0.865, ideal: 1.2, other: { "✓": 0.546, "₂": 0.339, "₃": 0.339 } },
  "Menlo": { adv: 0.602, ideal: 1.1641 },
  "STIX Two Math": { adv: 0.855, ideal: 1.25, other: { "⏸": 0.63, "⎓": 0.935 } },
  "PingFang SC": { adv: 1, ideal: 1.4 },
  "Apple Symbols": { adv: 0.739, ideal: 1.15 },
};
const standIns = new WeakMap<Run, { key: string; run: Run }>();
/** Fragment tel qu'il s'affiche : corps corrigé si la police du symbole manque sur ce poste. */
function shown(r: Run, text: string): Run {
  const t = r.glyphFont ? SYMBOLS[r.glyphFont] : undefined, body = text.trim();
  if (!t || !body) return r;
  const key = JSON.stringify([body, r]);
  let c = standIns.get(r);
  if (c?.key !== key) {
    ctx.font = cssFont(r);
    const k = (Array.from(body).reduce((n, ch) => n + (t.other?.[ch] ?? t.adv), 0) * r.size) / (ctx.measureText(body).width || 1);
    c = { key, run: Math.abs(k - 1) > 0.02 && k > 0.3 && k < 3 ? { ...r, size: r.size * k } : r };
    standIns.set(r, c);
  }
  return c.run;
}

interface Metrics { cap: number; ideal: number; asc: number; desc: number }
const metricCache = new Map<string, Metrics>();
export function fontMetrics(r: Pick<Run, "italic" | "weight" | "font"> & { glyphFont?: string }): Metrics {
  const key = `${r.font}|${r.weight}|${r.italic}`;
  let m = metricCache.get(key);
  if (!m) {
    ctx.font = cssFont({ ...r, size: 100 });
    const t = ctx.measureText("H");
    const asc = t.fontBoundingBoxAscent || 91, desc = t.fontBoundingBoxDescent || 21;
    m = { cap: (t.actualBoundingBoxAscent || 71.6) / 100, ideal: IDEAL[r.font] ?? (asc + desc) / 100, asc: asc / 100, desc: desc / 100 };
    metricCache.set(key, m);
  }
  return m;
}

/** Interligne d'une ligne formée de ces fragments (absolu, relatif au corps ou à l'interligne idéal ; un interligne
 *  propre aux caractères l'emporte : la ligne prend le plus grand, les autres fragments gardent celui du paragraphe). */
export function lineLeading(p: Paragraph, runs: Run[]): number {
  const natural = runs.map((r) => (p.leadingOf === "size" ? 1 : Math.max(fontMetrics(r).ideal, SYMBOLS[r.glyphFont ?? ""]?.ideal ?? 0)) * r.size);
  const base = p.leading ?? Math.max(0, ...natural) * (p.lineHeight || 1);
  return runs.some((r) => r.leading) ? Math.max(...runs.map((r) => r.leading ?? base)) : base;
}

/** Écart entre deux paragraphes : le plus grand des deux espaces, pas leur somme (réglage par défaut d'Affinity). */
export const paraGap = (after: number, before: number) => Math.max(after, before);


const kernCache = new Map<string, number>();
let probe: HTMLSpanElement | null = null;
/** Crénage entre une espace et sa voisine (« piles AAA » se resserre), en px : Affinity et l'affichage l'appliquent,
 *  mais pas la mesure du canevas. Mesuré une fois par couple dans la page. */
function spaceKern(r: Run, a: string, b: string): number {
  if ((a === " ") === (b === " ")) return 0;
  const key = `${r.font}|${r.glyphFont ?? ""}|${r.weight}|${r.italic}|${a}${b}`;
  let k = kernCache.get(key);
  if (k === undefined) {
    if (!probe) {
      probe = document.createElement("span");
      probe.style.cssText = "position:absolute;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none";
      document.documentElement.appendChild(probe);
    }
    probe.style.font = cssFont({ ...r, size: 100 });
    const w = (s: string) => { probe!.textContent = s; return probe!.getBoundingClientRect().width; };
    k = (w(a + b) - w(a) - w(b)) / 100;
    probe.textContent = "";
    if (Math.abs(k) < 1e-3) k = 0; // arrondi de la mise en page
    kernCache.set(key, k);
  }
  return k * r.size;
}

export function measure(run: Run, s: string): number {
  const r = shown(run, s);
  let kern = 0;
  if (s.length > 1 && /\S/.test(s)) for (let i = s.indexOf(" "); i >= 0; i = s.indexOf(" ", i + 1)) {
    if (i) kern += spaceKern(r, s[i - 1], " ");
    if (i + 1 < s.length) kern += spaceKern(r, " ", s[i + 1]);
  }
  ctx.font = cssFont(r);
  // l'interlettrage s'ajoute après chaque caractère, espaces compris (comme Affinity)
  return ctx.measureText(s).width + kern + (r.tracking ? r.tracking * r.size * Array.from(s).length : 0);
}

export interface LineSpan { run: Run; text: string; x: number; width: number }
export interface Line { y: number; spans: LineSpan[]; width: number; height: number; para: Paragraph; last: boolean; wordSpacing?: number }

/** `cut` : la ligne peut se couper juste avant ce fragment de mot (après un trait d'union, un tiret bas ou une barre oblique, comme Affinity ;
 *  mais « ? », « ! » et « : » passent seuls à la ligne après une espace simple). */
type Token = { run: Run; text: string; kind: "word" | "space" | "tab" | "break"; cut?: boolean };

function tokens(p: Paragraph): Token[] {
  const out: Token[] = [];
  for (const r of p.runs)
    for (const part of r.text.split(/(\t|\n| +)/)) {
      if (!part) continue;
      if (part.trim()) part.split(/(?<=[\p{L}\p{N}][-_])(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}]\/)(?=\p{L})/u).forEach((text, i) => out.push({ run: r, text, kind: "word", cut: i > 0 }));
      else out.push({ run: r, text: part, kind: part === "\t" ? "tab" : part === "\n" ? "break" : "space" });
    }
  return out;
}

/** Lignes composées ; `keepTabs` garde les tabulations parmi les fragments (l'export Affinity a besoin de leur largeur). */
export function layoutText(t: TextNode, keepTabs = false): Line[] {
  const lines: Line[] = [];
  const frame = t.frame;
  const width = frame && !t.noWrap ? frame.w : Infinity;
  let baseline = frame ? frame.y : 0;
  let prevAfter = 0;
  let firstLine = true;
  for (const p of t.paragraphs) {
    const left = p.leftIndent ?? 0, right = p.rightIndent ?? 0, first = p.firstIndent ?? 0;
    const tab = p.tabStop && p.tabStop > 1 ? p.tabStop : 50;
    const avail = width - right;
    // px tolérés avant de couper : presque rien, et un peu moins que rien sur une longue ligne (les chasses d'Affinity
    // sont plus larges d'un dix-millième : un mot qui entre à 0,2 px près sur 2 100 px passe à la ligne chez lui)
    const FIT = Number.isFinite(avail) ? 0.03 - avail * 1.55e-4 : 0.03;
    const fallback = p.runs[0];
    const toks = tokens(p);
    let cur: LineSpan[] = [];
    let start = left + first;
    let x = start;
    let paraFirst = true;
    // texte justifié : Affinity resserre les espaces jusqu'à 80 % pour garder un mot de plus sur la ligne
    const squeeze = () => (p.align !== "justify" || cur.some((s) => s.text === "\t") ? 0
      : cur.reduce((n, s) => n + (s.text.match(/ /g)?.length ?? 0) * measure(s.run, " "), 0) * 0.2);
    let whole = 0; // largeur du mot en cours, tous fragments réunis
    const flush = (last: boolean) => {
      while (cur.length && !cur[cur.length - 1].text.trim() && cur[cur.length - 1].text !== "\t") cur.pop();
      // espace final de la ligne coupée : ne compte pas (sinon un texte centré ou à droite se décale)
      const tail = cur[cur.length - 1];
      if (tail && / $/.test(tail.text)) { tail.text = tail.text.replace(/ +$/, ""); tail.width = measure(tail.run, tail.text); }
      const runs = cur.length ? cur.map((s) => s.run) : fallback ? [fallback] : [];
      const cap = Math.max(0, ...runs.map((r) => fontMetrics(r).cap * r.size));
      const lh = lineLeading(p, runs);
      // comme Affinity : l'espace avant du 1er paragraphe est ignoré en haut du cadre
      if (firstLine) baseline += (frame ? cap : 0);
      else baseline += (paraFirst ? paraGap(prevAfter, p.spaceBefore) : 0) + lh;
      firstLine = false;
      paraFirst = false;
      const end = cur.length ? cur[cur.length - 1].x + cur[cur.length - 1].width : start;
      lines.push({ y: baseline, spans: cur, width: end - start, height: lh, para: p, last });
      (lines[lines.length - 1] as Line & { start: number }).start = start;
      cur = [];
      start = left;
      x = start;
    };
    for (let ti = 0; ti < toks.length; ti++) {
      const tk = toks[ti];
      if (tk.kind === "break") { flush(false); continue; }
      if (tk.kind === "tab") {
        // avant le retrait gauche (puce d'un retrait suspendu), la tabulation s'arrête sur le retrait
        // prochain arrêt : retrait gauche (puce d'un retrait suspendu), taquet explicite ou pas par défaut
        const nx = Math.min(
          x < left - 1e-6 ? left : Infinity,
          p.tabs?.find((t) => t > x + 1e-6) ?? Infinity,
          (Math.floor(x / tab + 1e-6) + 1) * tab,
        );
        cur.push({ run: tk.run, text: "\t", x, width: nx - x });
        x = nx;
        continue;
      }
      const kern = (text: string) => {
        const prev = cur[cur.length - 1];
        return prev && prev.run === tk.run && prev.text !== "\t" ? spaceKern(tk.run, prev.text.slice(-1), text[0]) : 0;
      };
      const put = (text: string, w: number) => {
        const prev = cur[cur.length - 1], k = kern(text);
        if (prev && prev.run === tk.run && prev.text !== "\t") { prev.text += text; prev.width += w + k; }
        else cur.push({ run: tk.run, text, x, width: w });
        x += w + k;
      };
      const w = measure(tk.run, tk.text);
      // un mot peut réunir plusieurs fragments de styles différents (« (1) » avec le 1 en gras) : la ligne ne se
      // coupe jamais entre eux, sinon une virgule ou une parenthèse passe seule à la ligne
      const wordStart = tk.kind === "word" && (toks[ti - 1]?.kind !== "word" || !!tk.cut);
      if (wordStart) {
        whole = w;
        for (let k = ti + 1; toks[k]?.kind === "word" && !toks[k].cut; k++) whole += measure(toks[k].run, toks[k].text);
      }
      if (tk.kind === "word" && frame && whole > avail - left + FIT && x + (wordStart ? whole : w) > avail + FIT) {
        // mot plus long que la ligne (ex. « ……… » sans espace) : coupé au bord du cadre, comme Affinity
        if ((wordStart || x + measure(tk.run, tk.text[0]) > avail + FIT) && cur.some((s) => s.text.trim())) flush(false);
        let i = 0;
        while (i < tk.text.length) {
          let j = i + 1;
          while (j < tk.text.length && x + measure(tk.run, tk.text.slice(i, j + 1)) <= avail + FIT) j++;
          const part = tk.text.slice(i, j);
          put(part, measure(tk.run, part));
          i = j;
          if (i < tk.text.length) flush(false);
        }
        continue;
      }
      if (wordStart && x + whole + kern(tk.text) - squeeze() > avail + FIT && cur.some((s) => s.text.trim())) flush(false);
      if (tk.kind === "space" && !cur.length && !paraFirst) continue; // espaces en début de ligne coupée
      put(tk.text, w);
    }
    flush(true);
    prevAfter = p.spaceAfter;
  }
  // alignement horizontal
  for (const l of lines) {
    const start = (l as Line & { start: number }).start;
    const a = l.para.align;
    const right = l.para.rightIndent ?? 0;
    let shift = 0;
    if (frame) {
      const free = frame.w - right - start - l.width;
      if (a === "center") shift = free / 2;
      else if (a === "right") shift = free;
      else if (a === "justify" && !l.last && !l.spans.some((s) => s.text === "\t")) {
        const gaps = l.spans.reduce((n, s) => n + (s.text.match(/ /g)?.length ?? 0), 0);
        if (gaps && free) {
          l.wordSpacing = free / gaps;
          let acc = 0;
          for (const s of l.spans) { s.x += acc; acc += (s.text.match(/ /g)?.length ?? 0) * l.wordSpacing; }
        }
      }
    } else if (a === "center") shift = -l.width / 2;
    else if (a === "right") shift = -l.width;
    const x0 = (frame ? frame.x : 0) + shift;
    for (const s of l.spans) s.x += x0;
    if (!keepTabs) l.spans = l.spans.filter((s) => s.text !== "\t");
    for (const s of l.spans) if (s.run.glyphFont) s.run = shown(s.run, s.text);
  }
  // alignement vertical dans le cadre : du haut des capitales à la dernière ligne de base (le texte qui déborde reste calé en haut)
  if (frame && lines.length && t.valign && t.valign !== "top") {
    const last = lines[lines.length - 1];
    const free = frame.h - (last.y - frame.y);
    const dy = free > 0 ? (t.valign === "middle" ? free / 2 : free) : 0;
    if (dy) for (const l of lines) l.y += dy;
  }
  // texte en trop masqué : les lignes dont la ligne de base passe sous le cadre (la 1re reste toujours)
  if (frame && t.hideOverflow) {
    const k = lines.findIndex((l, i) => i > 0 && l.y > frame.y + frame.h + 1);
    if (k > 0) {
      const l = lines[k], one = l.spans.length === 1 && l.spans[0].text.trim().length === 1;
      if (t.overCol && one && k === lines.length - 1) { l.y = lines[0].y; l.spans[0].x = frame.x + t.overCol; } // passe en haut de la colonne vide
      else lines.length = k;
    }
  }
  return lines;
}

/** Hauteur occupée par le texte (pour signaler un débordement de cadre). */
export function textHeight(t: TextNode): number {
  const ls = layoutText({ ...t, valign: undefined, hideOverflow: false });
  if (!ls.length) return 0;
  const last = ls[ls.length - 1];
  return last.y + last.height * 0.3 - (t.frame ? t.frame.y : 0);
}

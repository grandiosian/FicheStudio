// Fichiers : ouverture/enregistrement du format natif, export SVG, impression du navigateur.
import type { Doc, Page } from "../model";
import { upgradeDoc } from "../model";
import { idsUniques, pageToSvg, renderPage } from "../render";
import { fmt } from "../geom";

export function download(name: string, data: BlobPart, mime: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: mime }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").trim() || "document";

/** Format natif : extension .fstudio (contenu JSON). Les anciens .fiche.json s'ouvrent toujours. */
export function saveNative(doc: Doc) {
  download(`${safe(doc.name)}.fstudio`, JSON.stringify(doc), "application/x-fstudio");
}

export function parseNative(text: string): Doc {
  const d = JSON.parse(text);
  if (d.format !== "fichestudio") throw new Error("Ce fichier n'est pas un document FicheStudio");
  return upgradeDoc(d as Doc);
}

export function exportSvg(doc: Doc, pageIndex: number, row: Record<string, string> | null) {
  const p = doc.pages[pageIndex];
  const suffix = doc.pages.length > 1 ? ` - ${safe(p.name)}` : "";
  download(`${safe(doc.name)}${suffix}.svg`, pageToSvg(doc, p, row), "image/svg+xml");
}

/** Impression directe par le navigateur (« Enregistrer au format PDF »). */
export function printPdf(doc: Doc, rows: (Record<string, string> | null)[]) {
  printPages(doc, rows.flatMap((row) => doc.pages.map((page) => ({ doc, page, row }))));
}

export interface AImprimer { doc: Doc; page: Page; row: Record<string, string> | null }
/** Imprime ces feuilles, dans cet ordre ; `gris` : en niveaux de gris, quel que soit le réglage de l'imprimante. */
export function printPages(doc: Doc, feuilles: AImprimer[], gris = false) {
  const first = feuilles[0].page;
  const mm = (px: number) => `${fmt((px / doc.dpi) * 25.4)}mm`;
  const host = document.createElement("div");
  host.id = "print-host";
  const parts: string[] = [];
  feuilles.forEach(({ doc: d, page: p, row }, k) => {
    const { defs, body } = idsUniques(renderPage(d, p, { row }), `imp${k}`);
    parts.push(`<section class="print-page" style="width:${mm(p.width)};height:${mm(p.height)}"><svg xmlns="http://www.w3.org/2000/svg" width="${mm(p.width)}" height="${mm(p.height)}" viewBox="0 0 ${p.width} ${p.height}"><defs>${defs}</defs>${body}</svg></section>`);
  });
  host.innerHTML = `<style>@page{size:${mm(first.width)} ${mm(first.height)};margin:0}</style>${parts.join("")}`;
  if (gris) enGris(host);
  document.body.appendChild(host);
  document.body.classList.add("printing");
  const prevTitle = document.title;
  document.title = doc.name; // nom proposé pour le fichier PDF
  const done = () => { host.remove(); document.body.classList.remove("printing"); document.title = prevTitle; window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  setTimeout(() => window.print(), 300);
}

/** Couleurs remplacées par leur gris. Un filtre CSS sur toute la feuille donnerait le même gris, mais le navigateur
 *  l'imprimerait comme une image : textes et traits restent vectoriels, seules les images portent le filtre. */
function enGris(host: HTMLElement) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const vus = new Map<string, string>();
  const gris = (v: string) => {
    if (!vus.has(v)) vus.set(v, grisDe(ctx, v));
    return vus.get(v)!;
  };
  for (const el of host.querySelectorAll<SVGElement>("svg, svg *")) {
    if (el.localName === "image") { el.style.filter = "grayscale(1)"; continue; }
    for (const a of ["fill", "stroke", "stop-color", "color"]) {
      const v = el.getAttribute(a);
      if (v) el.setAttribute(a, gris(v));
      const s = el.style.getPropertyValue(a);
      if (s) el.style.setProperty(a, gris(s));
    }
  }
}
/** Même luminance que `grayscale(1)` ; « none », « url(#…) »… ne sont pas des couleurs : rendus tels quels. */
function grisDe(ctx: CanvasRenderingContext2D, v: string): string {
  if (/^(none|inherit|currentcolor|transparent|url\()/i.test(v.trim()) || !CSS.supports("color", v)) return v;
  ctx.fillStyle = v;
  const c = ctx.fillStyle, m = c.match(/^#(..)(..)(..)$/);
  const [r, g, b, a] = m ? [...m.slice(1).map((x) => parseInt(x, 16)), 1] : c.match(/[\d.]+/g)!.map(Number);
  const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  return a === 1 ? `rgb(${y},${y},${y})` : `rgba(${y},${y},${y},${a})`;
}

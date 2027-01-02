// Vue de l'atelier : tout l'atelier sur un écran, séance par séance. Pour chaque feuille, sa miniature et ses étapes avec
// leur support (papier, PC, les deux…), le passage de l'un à l'autre pour chaque binôme, et la version numérique en face.
import { store } from "./store";
import { SHEET_KINDS, type Doc } from "./model";
import { idsUniques, renderPage } from "./render";
import { atelierVide, fines, lireAtelier, niveauAtelier, supportGlobal, SUPPORTS, titreAtelier, type Etape, type Feuille, type Seance, type Support } from "./etapes";
import { chargerNumerique, etapeNumerique, feuilleNumerique, lienNumerique, listerNumeriques, planNumerique } from "./numerique";
import { chargerExos, exoEtape, exosDe, NOMS } from "./exos";
import { ICONE_EXO, ouvrirExo, ouvrirRessource } from "./exopanneau";
import { trouver } from "./ressources";
import { ICONE_IMPRESSION, openApercu } from "./apercu";
import { docBrowser } from "./docbrowser";
import { aller, brancherEntete, enteteHtml, entrer, sortir } from "./navigation";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICO: Record<Support, string> = {
  papier: svg("M6 3.5h8.5L19 8v12.5H6z M14 3.5V8.5h5 M9 13h7 M9 16.5h7"),
  ordi: svg("M4 5h16v11H4z M9.5 20h5 M12 16v4"),
  deux: svg("M3 8h12v8H3z M7 19.5h4 M9 16v3.5 M17 4h4v13h-4"),
  tablette: svg("M6.5 3h11v18h-11z M11 18h2"),
  materiel: svg("M6 9h12v8H6z M12 9V5 M9.5 13h0 M14.5 13h0 M8 17v3 M16 17v3"),
};
const pastille = (s: Support, texte = SUPPORTS[s].court) => `<span class="va-sup s-${s}">${ICO[s]}${esc(texte)}</span>`;
export const ORDRE = Object.keys(SUPPORTS) as Support[];

type Filtre = "tout" | "papier" | "ordi";
let filtre: Filtre = "tout";
/** Version affichée quand l'atelier en a deux : les feuilles de la classe, ou celles de la SEGPA. Jamais les deux mélangées. */
let segpa = false;
/** Un filtre garde les étapes faites sur ce support, « PC + papier » compris. */
const garde = (s: Support) => filtre === "tout" || s === "deux" || (filtre === "papier") === (s === "papier" || s === "materiel");
const reste = (e: Etape): boolean => fines([e]).some((x) => garde(x.support));

let ouvrirFichier: (f: File) => Promise<void> = async () => {};
export function initVueAtelier(ouvrir: (f: File) => Promise<void>) {
  ouvrirFichier = ouvrir;
  // ressource du panneau de droite, ouverte en grand dans l'éditeur
  document.addEventListener("ouvrir-feuille", (e) => { const { feuille, node } = (e as CustomEvent<{ feuille: Feuille; node: string | null }>).detail; aller("fichestudio"); allerA(feuille, node ?? undefined); });
}

export function openVueAtelier() {
  const root = document.createElement("div");
  root.id = "atelier";
  document.body.appendChild(root);
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector(".modal, #apercu")) return;
    if (e.key === "Escape") { close(); return; }
    // les raccourcis de l'éditeur (Suppr, flèches…) agiraient sur la feuille cachée dessous ; ⌘Z et ⌘S restent utiles ici
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && (k === "z" || k === "s")) return;
    e.stopImmediatePropagation();
  };
  const minis = new Map<string, string>();   // miniatures : dessinées une fois par ouverture
  const off = store.on((why) => { if (why === "doc") { minis.clear(); segpa = false; } if (why !== "selection" && why !== "live") draw(); });
  const surExos = () => draw();
  document.addEventListener("exos", surExos);
  chargerExos().catch(() => { /* hors connexion : pas de bouton d'exercice */ });
  const close = () => { off(); document.removeEventListener("exos", surExos); root.remove(); window.removeEventListener("keydown", onKey, true); sortir(); };
  entrer("atelier", close);
  const draw = () => { if (root.isConnected) render(root, close, minis); };
  window.addEventListener("keydown", onKey, true);
  draw();
}

// ------------------------------------------------------------------ passage papier ↔ PC (binômes)

interface Barre { de: number; a: number; support: Support | null; num: string; titre: string }
/** Une ligne par binôme, d'après les minutes écrites sur la feuille. */
function lignesDeTemps(s: Seance): { A: Barre[]; B: Barre[]; fin: number } | null {
  const A: Barre[] = [], B: Barre[] = [];
  for (const f of s.feuilles) for (const e of f.etapes) for (const c of e.creneaux) {
    const b = { de: c.de, a: c.a, support: supportGlobal(e), num: e.num, titre: e.titre };
    if (c.qui !== "B") A.push(b);
    if (c.qui !== "A") B.push(b);
  }
  if (!A.length && !B.length) return null;
  for (const l of [A, B]) l.sort((x, y) => x.de - y.de);
  return { A, B, fin: Math.max(...[...A, ...B].map((b) => b.a)) };
}
const ecran = (s: Support | null) => s === "ordi" || s === "tablette";

function frise(s: Seance): string {
  const t = lignesDeTemps(s);
  if (!t) return "";
  const fin = Math.max(55, t.fin), pc = (n: number) => `${((100 * n) / fin).toFixed(2)}%`;
  const ligne = (nom: string, l: Barre[]) => `<div class="va-qui">${nom}</div><div class="va-piste">${l.map((b, i) => {
    const p = l[i - 1];
    const passe = p && p.support && b.support && ecran(p.support) !== ecran(b.support) ? `<i class="va-passe">${ecran(b.support) ? "→ écran" : "→ papier"}</i>` : "";
    return `<span class="va-barre ${b.support ? `s-${b.support}` : ""}" style="left:${pc(b.de)};width:${pc(b.a - b.de)}" title="${esc(`${b.num}. ${b.titre} (minutes ${b.de} à ${b.a})`)}">${passe || (b.support ? ICO[b.support] : "")}<b>${esc(b.num)}</b> <small>${b.de}–${b.a}</small></span>`;
  }).join("")}</div>`;
  return `<div class="va-frise" aria-label="Qui travaille sur quoi, minute par minute">${ligne("Binôme A", t.A)}${ligne("Binôme B", t.B)}</div>`;
}

// ------------------------------------------------------------------ rendu

export const nb = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;
export const compte = (l: Etape[]) => {
  const n = {} as Record<Support, number>;
  for (const e of fines(l)) n[e.support] = (n[e.support] ?? 0) + 1;
  return n;
};
export const total = (n: Record<Support, number>) => ORDRE.reduce((t, s) => t + (n[s] ?? 0), 0);
export const bande = (n: Record<Support, number>) => {
  const t = total(n);
  return t ? `<div class="va-bande">${ORDRE.filter((s) => n[s]).map((s) => `<i class="s-${s}" style="flex:${n[s]}" title="${SUPPORTS[s].court} : ${nb(n[s], "étape")}"></i>`).join("")}</div>` : "";
};
export const legende = (n: Record<Support, number>) => ORDRE.filter((s) => n[s]).map((s) => pastille(s, `${SUPPORTS[s].court} ${n[s]}`)).join("");

/** Miniature de la feuille élève. */
function miniature(doc: Doc, f: Feuille, k: number): string {
  try {
    const { defs, body } = idsUniques(renderPage(doc, f.vue, { cutMarks: false }), `va${k}`);
    return `<svg viewBox="0 0 ${f.vue.width} ${f.vue.height}"><defs>${defs}</defs>${body}</svg>`;
  } catch { return ""; }
}

function render(root: HTMLElement, close: () => void, minis: Map<string, string>) {
  const doc = store.doc;
  if (atelierVide(doc)) {
    root.innerHTML = `${enteteHtml("atelier")}<main class="va-main"><section class="va-vide"><h2>Aucun atelier sélectionné</h2>
      <p class="muted">Choisissez un atelier pour voir ses séances et ses étapes.</p>
      <div class="btnrow"><button class="primary-inline" data-k="choisir">Choisir dans Mes ateliers</button><button data-k="docs">Ouvrir un document…</button></div></section></main>`;
    brancherEntete(root);
    root.querySelector<HTMLElement>('[data-k="choisir"]')!.onclick = () => aller("ateliers");
    root.querySelector<HTMLElement>('[data-k="docs"]')!.onclick = () => docBrowser(ouvrirFichier, "Choisir l'atelier à voir");
    return;
  }
  const lu = lireAtelier(doc), eleve = lu.seances.flatMap((s) => s.feuilles);
  const deux = eleve.some((f) => f.segpa) && eleve.some((f) => !f.segpa);
  const deVersion = (f: { segpa: boolean }) => !deux || f.segpa === segpa;
  const seances = lu.seances.filter((s) => s.feuilles.every(deVersion)).map((s) => (deux ? { ...s, titre: s.titre.replace(/^SEGPA · /, "") } : s));
  // les fiches du professeur valent pour les deux versions
  const annexes = lu.annexes.filter((f) => deVersion(f) || (!f.segpa && (f.kind === "peda" || f.kind === "prof")));
  const n = doc.atelier?.numerique;
  const feuilles = seances.flatMap((s) => s.feuilles);
  const toutes = [...feuilles, ...annexes];
  const tout = compte(feuilles.flatMap((f) => f.etapes));
  const liees = new Set(feuilles.map((f) => feuilleNumerique(n, f)?.code).filter(Boolean));
  // feuilles qui n'existent que dans la version numérique
  const seulNum = (n?.feuilles ?? []).filter((x) => x.kind !== "ressource" && x.etapes.length && deVersion(x) && !liees.has(x.code));
  const resume = (feuilles.find((f) => f.resume) ?? eleve.find((f) => f.resume))?.resume ?? "";
  const onglet = (s: boolean) => {
    const l = eleve.filter((f) => f.segpa === s);
    return `<button data-version="${s ? "segpa" : "classe"}" class="${s ? "segpa" : ""} ${segpa === s ? "on" : ""}" aria-pressed="${segpa === s}"><b>${s ? "Version SEGPA" : "Feuilles de la classe"}</b><small>${nb(l.length, "feuille")} · ${nb(total(compte(l.flatMap((f) => f.etapes))), "étape")}</small></button>`;
  };
  const niveau = niveauAtelier(doc);
  const titre = titreAtelier(doc);

  const exos = new Map(feuilles.map((f) => [f, exosDe(f)])), boutons: { f: Feuille; x: ReturnType<typeof exoEtape> }[] = [];
  /** Exercice de l'étape, à ouvrir à côté ; sur les sous-questions quand il y en a. */
  const boutonExo = (e: Etape, f: Feuille) => {
    const x = e.sous.length ? null : exoEtape(e, f, exos.get(f) ?? []);
    return x ? `<button class="va-exo" data-exo="${boutons.push({ f, x }) - 1}" title="${esc(`Ouvrir à côté : ${x.titre} (${NOMS[x.app] ?? x.app})`)}">${svg(ICONE_EXO)}Exercice</button>` : "";
  };
  const etape = (e: Etape, f: Feuille, prof = 0): string => {
    if (!reste(e)) return "";
    const g = supportGlobal(e), fn = feuilleNumerique(n, f), en = etapeNumerique(fn, e), corrige = !!doc.atelier?.supports?.[e.cle];
    return `<li class="va-etape p${Math.min(prof, 2)}">
      <select class="va-choix s-${g ?? "mix"}" data-cle="${esc(e.cle)}" title="${esc(corrige ? "Support choisi par vous" : e.etiquette ? `Lu sur la feuille : ${e.etiquette}` : "Aucune étiquette ORDI ou PAPIER sur la feuille pour cette étape")}" aria-label="Support de l'étape ${esc(e.num)}">
        ${g ? "" : `<option value="" selected>Plusieurs</option>`}${ORDRE.map((s) => `<option value="${s}" ${s === g ? "selected" : ""}>${SUPPORTS[s].court}</option>`).join("")}
        ${corrige ? `<option value="auto">↺ Comme sur la feuille</option>` : ""}</select>
      <button class="va-txt" data-aller="${esc(f.id)}" data-node="${esc(e.node)}" title="Voir l'étape sur la feuille"><b>${esc(e.num)}</b> ${esc(e.titre)}</button>
      <span class="va-tags">${boutonExo(e, f)}${e.outils.map((o) => `<span class="va-outil">${esc(o)}</span>`).join("")}${e.ressources.map((r) => (trouver({ key: r, kind: "res" }) ? `<button class="va-res" data-res="${esc(r)}" data-pour="${esc(f.id)}" title="Ouvrir à côté : ressource ${esc(r)}">R${esc(r)}</button>` : `<span class="va-res">R${esc(r)}</span>`)).join("")}</span>
      ${n ? `<span class="va-num ${en ? (en.ordi ? "manip" : "oui") : "non"}" title="${esc(en ? `Dans la version numérique (${fn!.code}) : ${en.titre || en.type}` : fn ? "Pas de question de ce numéro dans la version numérique" : "Cette feuille n'est pas dans la version numérique")}">${en ? (en.ordi ? "✓ à programmer" : "✓ en ligne") : e.sous.length ? "" : "—"}</span>` : ""}
      ${e.sous.length ? `<ul>${e.sous.map((x) => etape(x, f, prof + 1)).join("")}</ul>` : ""}</li>`;
  };
  const vignette = (f: Feuille, petite = false) => `<button class="va-mini ${petite ? "petite" : ""}" ${petite ? `data-feuille="${esc(f.id)}"` : ""} data-aller="${esc(f.id)}" title="Ouvrir ${esc(f.nom)} dans l'éditeur">
      <span class="va-page" data-mini="${esc(f.id)}" style="aspect-ratio:${f.vue.width}/${f.vue.height}">${minis.get(f.id) ?? ""}</span>
      <span class="va-nom"><span class="kind-tag k-${f.kind}">${SHEET_KINDS[f.kind].prefix}</span> ${esc(f.nom)}</span></button>`;
  const carte = (f: Feuille) => {
    const corps = f.etapes.map((e) => etape(e, f)).join("");
    return `<div class="va-feuille" data-feuille="${esc(f.id)}">${vignette(f)}<div class="va-corps">
      ${f.mission ? `<p class="va-mission"><b>Mission :</b> ${esc(f.mission)}</p>` : ""}
      ${corps ? `<ul class="va-etapes">${corps}</ul>` : `<p class="hint">${f.etapes.length ? "Aucune étape avec ce filtre." : "Aucune question numérotée trouvée sur cette feuille."}</p>`}</div></div>`;
  };
  const numerisees = (l: Feuille[]) => {
    const t = l.flatMap((f) => fines(f.etapes).map((e) => etapeNumerique(feuilleNumerique(n, f), e)));
    return `${t.filter(Boolean).length} / ${t.length}`;
  };

  /** Menu fixe de gauche : les séances et leurs feuilles, toujours sous la main pendant qu'on fait défiler l'atelier. */
  const ligne = (f: Feuille) => `<button class="va-vers" data-vers="${esc(f.id)}" title="Aller à ${esc(f.nom)}"><span class="kind-tag k-${f.kind}">${SHEET_KINDS[f.kind].prefix}</span><span>${esc(f.nom)}</span></button>`;
  const menu = `<nav class="va-menu" aria-label="Feuilles de l'atelier">
    ${deux ? `<div class="va-versions">${onglet(false)}${onglet(true)}</div>` : ""}
    ${seances.map((s, i) => `<a href="#" data-seance="${i}"><b>${esc(s.titre)}</b>${bande(compte(s.feuilles.flatMap((f) => f.etapes)))}</a>${s.feuilles.map(ligne).join("")}`).join("")}
    ${annexes.length ? `<b class="va-menu-titre">Ressources et professeur</b>${annexes.map(ligne).join("")}` : ""}</nav>`;

  const haut = root.querySelector(".va-main")?.scrollTop ?? 0, hautMenu = root.querySelector(".va-menu")?.scrollTop ?? 0;
  root.innerHTML = `
    ${enteteHtml("atelier")}
    <div class="barre-partie">
      <button data-k="docs" title="Ouvrir un autre atelier (.af, .fstudio)">${svg("M3.5 6.5h6l2 2h9v10h-17z")}<span>Documents…</span></button>
      <button data-k="num" title="Mettre l'atelier TechnoStudio en face des étapes papier">${ICO.ordi}<span>Version numérique…</span></button>
      <button data-k="apercu" title="Voir toutes les feuilles comme elles sortiront d'une imprimante noir et blanc">${svg(ICONE_IMPRESSION)}<span>Aperçu noir et blanc</span></button>
    </div>
    <div class="va-deux">${toutes.length > 1 ? menu : ""}<main class="va-main ${deux && segpa ? "segpa" : ""}">
      ${deux ? `<nav class="va-versions" aria-label="Version affichée">${onglet(false)}${onglet(true)}</nav>` : ""}
      <section class="va-tete">
        <div class="va-titre"><h2>${esc(titre)}</h2>${deux && segpa ? `<span class="va-segpa">SEGPA</span>` : ""}${niveau ? `<span class="va-niv" style="background:${esc(doc.levelColors[niveau] ?? "#8a93a6")}">${niveau}e</span>` : ""}
          <span class="muted">${nb(seances.length, "partie")} · ${nb(feuilles.length, "feuille")} · ${nb(total(tout), "étape")}</span></div>
        ${resume ? `<p class="va-resume"><b>Objectif :</b> ${esc(resume)}</p>` : ""}
        ${bande(tout)}
        <div class="va-outils"><span class="va-legende">${legende(tout)}</span><span class="spacer"></span>
          <span class="va-filtre" role="group" aria-label="Étapes affichées">${([["tout", "Tout"], ["papier", "Papier"], ["ordi", "PC"]] as const).map(([k, l]) => `<button data-f="${k}" class="${filtre === k ? "on" : ""}" aria-pressed="${filtre === k}">${l}</button>`).join("")}</span></div>
        ${n ? `<p class="va-lien">${ICO.ordi}<span>Version numérique : <a href="${esc(lienNumerique(n))}" target="_blank" rel="noopener">${esc(n.titre)}</a> (TechnoStudio, version ${n.version}) · <b>${numerisees(feuilles)}</b> étapes y sont</span><button data-k="maj">Actualiser</button><button data-k="delier">Retirer</button></p>` : ""}
        ${feuilles.length > 1 ? `<nav class="va-plan">${seances.map((s, i) => `<a href="#" data-seance="${i}"><b>${esc(s.titre)}</b>${bande(compte(s.feuilles.flatMap((f) => f.etapes))) || `<small>${s.feuilles.map((f) => esc(f.nom)).join(", ")}</small>`}</a>`).join("")}</nav>` : ""}
      </section>
      ${seances.map((s, i) => `<section class="va-seance" id="va-s${i}"><header><h3>${esc(s.titre)}</h3><span class="va-legende">${legende(compte(s.feuilles.flatMap((f) => f.etapes)))}</span>
        ${n ? `<span class="muted">En ligne : ${numerisees(s.feuilles)}</span>` : ""}</header>${frise(s)}${s.feuilles.map(carte).join("")}</section>`).join("")}
      ${seulNum.length ? `<section class="va-seance"><header><h3>Seulement dans la version numérique</h3></header>${seulNum.map((x) => `<div class="va-seul"><b>${esc(x.code)} · ${esc(x.titre)}</b><ul class="va-etapes">${x.etapes.map((e) => `<li class="va-etape">${pastille("ordi")}<span class="va-txt"><b>${esc(e.num)}</b> ${esc(e.titre || e.type)}</span></li>`).join("")}</ul></div>`).join("")}</section>` : ""}
      ${annexes.length ? `<section class="va-seance"><header><h3>Ressources et fiches du professeur</h3></header><div class="va-annexes">${annexes.map((f) => vignette(f, true)).join("")}</div></section>` : ""}
    </main></div>`;
  root.querySelector<HTMLElement>(".va-main")!.scrollTop = haut;
  brancherMenu(root, hautMenu);

  const on = (sel: string, f: (el: HTMLElement) => void) => root.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.onclick = (e) => { e.preventDefault(); f(el); }));
  brancherEntete(root);
  on('[data-k="docs"]', () => docBrowser(ouvrirFichier, "Choisir l'atelier à voir"));
  on('[data-k="apercu"]', () => openApercu());
  on('[data-k="num"]', () => void choisirNumerique());
  on('[data-k="delier"]', () => store.commit(() => { delete doc.atelier!.numerique; }));
  on('[data-k="maj"]', () => void relier(() => chargerNumerique(n!.id)));
  on("[data-f]", (el) => { filtre = el.dataset.f as Filtre; render(root, close, minis); });
  on("[data-version]", (el) => {
    segpa = el.dataset.version === "segpa";
    render(root, close, minis);
    root.querySelector(".va-main")!.scrollTop = 0;
  });
  on("[data-seance]", (el) => root.querySelector(`#va-s${el.dataset.seance}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  on("[data-exo]", (el) => { const b = boutons[+el.dataset.exo!]; ouvrirExo(b.x, b.f); });
  on("[data-res]", (el) => void ouvrirRessource({ key: el.dataset.res!, kind: "res" }, toutes.find((x) => x.id === el.dataset.pour)));
  on("[data-aller]", (el) => {
    const f = toutes.find((x) => x.id === el.dataset.aller)!;
    aller("fichestudio");
    allerA(f, el.dataset.node);
  });
  root.querySelectorAll<HTMLSelectElement>("select[data-cle]").forEach((s) => (s.onchange = () => {
    const cle = s.dataset.cle!;
    store.commit(() => {
      const sup = ((doc.atelier ??= {}).supports ??= {});
      if (s.value === "auto") { delete sup[cle]; return; }
      // le choix fait sur une question vaut pour toutes ses sous-questions
      for (const k of Object.keys(sup)) if (k.startsWith(`${cle}.`)) delete sup[k];
      sup[cle] = s.value;
    });
  }));
  // miniatures l'une après l'autre : l'écran s'affiche tout de suite, même avec trente feuilles
  const aFaire = toutes.map((f, k) => ({ f, k })).filter(({ f }) => !minis.has(f.id));
  const suite = () => {
    const x = aFaire.shift();
    if (!x || !root.isConnected || store.doc !== doc) return;
    if (!minis.has(x.f.id)) minis.set(x.f.id, miniature(doc, x.f, x.k));
    const el = root.querySelector(`[data-mini="${CSS.escape(x.f.id)}"]`);
    if (el && !el.firstChild) el.innerHTML = minis.get(x.f.id)!;
    setTimeout(suite, 0);
  };
  setTimeout(suite, 0);
}

/** Menu de gauche : un clic amène la feuille à l'écran, et la feuille qu'on est en train de lire y est marquée. */
function brancherMenu(root: HTMLElement, haut: number) {
  const menu = root.querySelector<HTMLElement>(".va-menu"), main = root.querySelector<HTMLElement>(".va-main")!;
  if (!menu) return;
  menu.scrollTop = haut;
  const feuilles = [...main.querySelectorAll<HTMLElement>("[data-feuille]")];
  // les dernières feuilles ne peuvent pas monter jusqu'en haut : celle qu'on a choisie reste marquée jusqu'au prochain défilement à la main
  let choisie: string | null = null, marquee = "";
  const marquer = () => {
    const repere = main.getBoundingClientRect().top + 130;
    let id = choisie, y = -Infinity;
    if (!id) for (const f of feuilles) { const t = f.getBoundingClientRect().top; if (t <= repere && t > y) { y = t; id = f.dataset.feuille!; } }
    id ??= feuilles[0]?.dataset.feuille ?? "";
    if (id === marquee) return;
    marquee = id;
    menu.querySelectorAll<HTMLElement>("[data-vers]").forEach((b) => {
      const ici = b.dataset.vers === id;
      b.classList.toggle("on", ici);
      if (ici) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
      if (!ici) return;
      const m = menu.getBoundingClientRect(), r = b.getBoundingClientRect();
      if (r.top < m.top) menu.scrollTop += r.top - m.top - 40;
      else if (r.bottom > m.bottom) menu.scrollTop += r.bottom - m.bottom + 40;
    });
  };
  const libre = () => { choisie = null; };
  for (const e of ["wheel", "touchmove", "pointerdown", "keydown"]) main.addEventListener(e, libre, { passive: true });
  main.addEventListener("scroll", marquer, { passive: true });
  menu.querySelectorAll<HTMLElement>("[data-seance]").forEach((a) => a.addEventListener("click", () => { choisie = (a.nextElementSibling as HTMLElement | null)?.dataset.vers ?? null; marquer(); }));
  menu.querySelectorAll<HTMLElement>("[data-vers]").forEach((b) => (b.onclick = () => {
    choisie = b.dataset.vers!;
    feuilles.find((f) => f.dataset.feuille === choisie)?.scrollIntoView({ behavior: "smooth", block: "start" });
    marquer();
  }));
  marquer();
}

/** Ferme la vue sur la feuille (et l'étape) dans l'éditeur ; fichier Affinity : seule cette fiche reste affichée. */
function allerA(f: Feuille, node?: string) {
  store.editingMaster = null;
  store.pageIndex = f.page;
  if (f.layer) {
    const calques = store.page.layers;
    if (calques.some((l) => l.visible !== (l.id === f.layer))) store.commit(() => { for (const l of calques) l.visible = l.id === f.layer; });
    store.activeLayer = f.layer;
  }
  store.selection = node ? [node] : [];
  store.scope = null;
  store.emit("page");
  document.dispatchEvent(new CustomEvent("cadrer"));
}

// ------------------------------------------------------------------ version numérique

const status = (m: string) => document.dispatchEvent(new CustomEvent("status", { detail: m }));

async function relier(lire: () => Promise<NonNullable<NonNullable<Doc["atelier"]>["numerique"]>>, erreur: (m: string) => void = status) {
  const doc = store.doc;
  try {
    const n = await lire();
    if (store.doc !== doc) return true;   // un autre atelier a été affiché entre-temps
    store.commit(() => { (doc.atelier ??= {}).numerique = n; });
    status(`Version numérique « ${n.titre} » reliée.`);
    return true;
  } catch (e) { erreur(`Version numérique : ${(e as Error).message}.`); return false; }
}

/** Choix de l'atelier TechnoStudio : liste de la Centrale, ou fichier .json. */
async function choisirNumerique() {
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="modal-card"><h3>Version numérique de l'atelier</h3>
    <p class="hint">Choisissez l'atelier TechnoStudio qui correspond à ce document : ses questions s'affichent en face des étapes papier de même numéro (P01 avec P1, 2.3 avec 2.3).</p>
    <ul class="va-liste"><li class="muted">Lecture de la Centrale…</li></ul><p class="va-err" role="alert"></p>
    <div class="btnrow end"><button data-k="fichier">Fichier .json…</button><span class="spacer"></span><button data-k="annuler">Annuler</button></div></div>`;
  document.body.appendChild(box);
  const erreur = (m: string) => { box.querySelector(".va-err")!.textContent = m; };
  const essayer = async (lire: Parameters<typeof relier>[0]) => { erreur(""); if (await relier(lire, erreur)) box.remove(); };
  box.querySelector<HTMLElement>('[data-k="annuler"]')!.onclick = () => box.remove();
  box.querySelector<HTMLElement>('[data-k="fichier"]')!.onclick = () => {
    const i = document.createElement("input");
    i.type = "file"; i.accept = ".json";
    i.onchange = () => { const f = i.files?.[0]; if (f) void essayer(async () => { let j: unknown; try { j = JSON.parse(await f.text()); } catch { throw new Error("ce fichier n'est pas lisible"); } return planNumerique(j); }); };
    i.click();
  };
  const ul = box.querySelector<HTMLElement>(".va-liste")!;
  try {
    const l = await listerNumeriques();
    ul.innerHTML = l.map((a) => `<li><button data-id="${esc(a.id)}"><b>${esc(a.titre)}</b><small>${a.niveau ? `${esc(String(a.niveau))} · ` : ""}version ${Number(a.version) || 1}</small></button></li>`).join("") || `<li class="muted">Aucun atelier sur la Centrale.</li>`;
    ul.querySelectorAll<HTMLElement>("[data-id]").forEach((b) => (b.onclick = () => void essayer(() => chargerNumerique(b.dataset.id!))));
  } catch (e) {
    ul.innerHTML = "";
    erreur(`${(e as Error).message}. Vous pouvez choisir le fichier .json de l'atelier.`);
  }
}

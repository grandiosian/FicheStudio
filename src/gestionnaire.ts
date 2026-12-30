// « Mes ateliers » : tous les ateliers de 5e et de 4e sur un écran, dans l'ordre de l'année (calendrier de la classe dans la
// Centrale, sinon un atelier par séquence). Un clic ouvre la vue de l'atelier.
import { store } from "./store";
import {
  ajouterDossier, ajouterFichiers, ajouterListe, chargerDocumentsCentrale, chargerSources, compteDe, listerAteliers, miniatureDe, placer,
  pairesCentrale, ressemblance, rouvrirSources, selonCalendrier, selonSequences, versionGardee, type Atelier, type Etape, type Version,
} from "./ateliers";
import { examiner, fichierChange, mettreAJour, type BilanMaj, type Examen, type MiseAJour } from "./miseajour";
import { aEnvoyer, toutEnvoyerSurCentrale, type Bilan } from "./envoi";
import { canPickDir } from "./docbrowser";
import { centraleAdmin, centraleApi, centraleGarde, revenirDocument, chargerCalendriers, chargerCentrale, nomDocumentCentrale, type CalendrierLigne, type CentraleClasse } from "./centrale";
import { listerNumeriques, type NumeriqueListe } from "./numerique";
import type { Support } from "./etapes";
import { bande, esc, legende, nb, openVueAtelier, total } from "./vueatelier";

type Numerique = NumeriqueListe;
const K_VUE = "fichestudio.ateliers.vue";
/** Choix gardés sur ce poste : niveau affiché, et ordre suivi par niveau (« feuilles » ou une classe). */
const vue: { niveau: string; ordre: Record<string, string> } = { niveau: "", ordre: {} };
try { Object.assign(vue, JSON.parse(localStorage.getItem(K_VUE) ?? "{}")); } catch { /* choix illisibles */ }
const garderVue = () => { try { localStorage.setItem(K_VUE, JSON.stringify(vue)); } catch { /* stockage indisponible */ } };

let ouvrirFichier: (f: File) => Promise<void> = async () => {};
export function initGestionnaire(ouvrir: (f: File) => Promise<void>) { ouvrirFichier = ouvrir; }

let classes: CentraleClasse[] = [];
let calendriers: Record<string, CalendrierLigne[]> = {};
let numeriques: Numerique[] = [];

const chiffre = (s: string) => s.match(/[3-6]/)?.[0] ?? "";
const jour = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const pleins = (n: ReturnType<typeof compteDe>) => n as Record<Support, number>;

export function openGestionnaire() {
  document.querySelector("#ateliers")?.remove();
  const root = document.createElement("div");
  root.id = "ateliers";
  document.body.appendChild(root);
  let message = "", fermees = 0;
  const close = () => { root.remove(); window.removeEventListener("keydown", onKey, true); };
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector(".modal")) return;
    if (e.key === "Escape") { close(); return; }
    if (!(e.target as HTMLElement).closest?.("#ateliers")) e.stopImmediatePropagation();   // l'éditeur, caché dessous, ne réagit pas
  };
  window.addEventListener("keydown", onKey, true);
  const dire = (m: string) => { message = m; const el = root.querySelector(".ga-etat"); if (el) el.textContent = m; };
  const draw = () => { if (root.isConnected) rendre(root, { close, draw, message, fermees, agir }); };
  /** Lecture demandée par un bouton : l'état s'affiche, puis l'écran est redessiné. */
  async function agir(f: () => Promise<unknown>) {
    try { await f(); dire(""); fermees = 0; } catch (e) { dire((e as Error).name === "AbortError" ? "" : `Lecture impossible : ${(e as Error).message}`); }
    draw();
  }
  draw();
  void (async () => {
    fermees = await chargerSources(dire).catch(() => 0);
    dire(""); draw();
    // la Centrale et TechnoStudio complètent l'écran sans le retarder ; sans réponse, il reste utilisable
    void listerNumeriques().then((l) => { numeriques = l; draw(); }).catch(() => {});
    if (!centraleApi) return;
    try { [{ classes }, calendriers] = await Promise.all([chargerCentrale(), chargerCalendriers()]); draw(); }
    catch (e) { dire(`Calendrier de la Centrale : ${(e as Error).message}`); }
    await agir(() => chargerDocumentsCentrale(dire));
  })();
}

interface Contexte { close: () => void; draw: () => void; message: string; fermees: number; agir: (f: () => Promise<unknown>) => Promise<void> }

/** Classes du niveau qui ont un calendrier, la plus remplie d'abord (classes réelles avant les simulées). */
const classesDe = (niv: string) => classes.filter((c) => chiffre(c.niveau || c.nom) === niv && calendriers[c.id]?.length)
  .sort((a, b) => +a.simule - +b.simule || calendriers[b.id].length - calendriers[a.id].length);

function rendre(root: HTMLElement, cx: Contexte) {
  const tous = listerAteliers();
  const parCle = new Map(tous.map((a) => [a.cle, a]));
  const niveaux = ["5", "4", ...["6", "3"].filter((n) => tous.some((a) => a.niveau === n))];
  if (!niveaux.includes(vue.niveau)) vue.niveau = "";
  const montres = vue.niveau ? [vue.niveau] : ["5", "4"];
  const couleur = (n: string) => esc(store.doc.levelColors[n] ?? "#8a93a6");
  const pris = new Set<string>();   // ateliers TechnoStudio déjà en face d'un atelier papier

  const numeriqueDe = (a: Atelier) => {
    if (a.ancien) return null;
    const m = numeriques.filter((x) => !x.niveau || chiffre(x.niveau) === a.niveau).map((x) => ({ x, s: ressemblance(a.titre, x.titre) })).sort((u, v) => v.s - u.s)[0];
    if (!m?.s) return null;
    pris.add(m.x.id);
    return m.x;
  };
  /** `max` : nombre de séquences proposées dans le menu ; `seq` : la sienne (0 = à placer). */
  const carte = (a: Atelier, triable: boolean, max: number, seq = 0) => {
    const n = pleins(compteDe(a)), num = numeriqueDe(a);
    // premiers ateliers : pas d'étapes lues, on montre le format et l'atelier actuel sur le même sujet
    const format = a.fichier.split(".").pop()!.toUpperCase().replace("AFDESIGN", "Affinity").replace("PPTX", "Diaporama");
    return `<article class="ga-carte ${a.ancien ? "ancien" : ""} ${a.versions.length ? "" : "sans"}" data-cle="${esc(a.cle)}" ${triable ? `draggable="true"` : ""}>
      <button class="ga-ouvrir" data-ouvrir title="${esc(a.versions.length ? `Ouvrir la vue de l'atelier (${a.versions[0].chemin}${a.versions[0].fichier})` : "Voir le résumé : le fichier n'est pas encore relié")}">
        <span class="ga-mini" data-mini="${esc(a.cle)}">${a.ancien ? esc(format) : ""}</span>
        <span class="ga-corps"><b>${esc(a.titre)}</b>
          <small>${a.ancien ? `2025-2026 · ${a.seances ? nb(a.seances, "séance") : "durée non indiquée"}` : `${nb(a.seances, "séance")} · ${nb(total(n), "étape")}`}</small>
          ${bande(n)}
          ${a.suite ? `<small style="display:block">Nouvelle version : ${esc(a.suite)}</small>` : ""}<span class="ga-tags">${num ? `<span class="ga-tag num" title="${esc(num.titre)}">TechnoStudio</span>` : ""}${a.outils.filter((o) => !num || o !== "TechnoStudio").map((o) => `<span class="ga-tag outil">${esc(o)}</span>`).join("")}${a.segpa ? `<span class="ga-tag">SEGPA</span>` : ""}${a.evaluation ? "" : `<span class="ga-tag alerte">Sans évaluation</span>`}</span></span>
      </button>
      <span class="ga-pied">${triable ? `<select data-seq aria-label="Séquence de « ${esc(a.titre)} »">${Array.from({ length: max + 1 }, (_, i) => `<option value="${i}" ${i === seq ? "selected" : ""}>${i ? `Séquence ${i}` : "À placer"}</option>`).join("")}</select>` : ""}${a.sequence && a.sequence !== seq ? `<small title="Numéro écrit sur les feuilles">feuilles : SEQ ${a.sequence}</small>` : ""}
        <span class="spacer"></span>${a.versions.length > 1 || versionGardee(a) ? `<button data-detail>${nb(a.versions.length, "version")}</button>` : a.versions.length ? "" : `<small>fichier à relier</small>`}</span></article>`;
  };
  const etape = (e: Etape, max: number) => {
    const l = e.ligne;
    const titre = l ? (l.ouvre_le ? `${jour(l.ouvre_le)}${l.jusqu_au && l.jusqu_au !== l.ouvre_le ? ` → ${jour(l.jusqu_au)}` : ""}` : "Sans date") : `Séquence ${e.sequence}`;
    const sous = l ? `${l.app === "*parcours" ? "Parcours · " : ""}${l.titre}${l.seances ? ` · ${nb(l.seances, "séance")}` : ""}` : e.aConfirmer ? "ordre à confirmer" : "";
    return `<li class="ga-etape ${e.ateliers.length ? "" : "vide"}" ${l ? "" : `data-depot="${e.sequence}"`}><header><h4>${esc(titre)}</h4>${sous ? `<small>${esc(sous)}</small>` : ""}</header>
      <div class="ga-cartes">${e.ateliers.map((a) => carte(a, !l, max, e.sequence ?? 0)).join("") || `<p class="hint">${l ? "Pas de feuille papier trouvée pour cette ligne du calendrier." : "Rien de prévu."}</p>`}</div></li>`;
  };
  const niveau = (n: string) => {
    const l = tous.filter((a) => a.niveau === n), cl = classesDe(n);
    const voulu = vue.ordre[n], classe = voulu === "feuilles" ? undefined : cl.find((c) => c.id === voulu) ?? cl[0];
    const range = classe ? selonCalendrier(l, calendriers[classe.id]) : selonSequences(l), etapes = range.etapes;
    const reste = range.reste.filter((a) => !a.ancien), premiers = range.reste.filter((a) => a.ancien);
    const prevus = l.filter((a) => !premiers.includes(a));   // un premier atelier compte une fois placé dans l'année
    const corps = etapes.map((e) => etape(e, etapes.length)).join("");
    const aPlacer = reste.map((a) => carte(a, !classe, etapes.length + 1)).join("");
    const seuls = numeriques.filter((x) => chiffre(x.niveau ?? "") === n && /^[3-6]e/.test(x.niveau ?? "") && !pris.has(x.id));
    return `<section class="ga-niveau" data-niveau="${n}"><header><span class="va-niv" style="background:${couleur(n)}">${n}e</span>
        <span class="muted">${nb(prevus.length, "atelier")} · ${nb(prevus.reduce((t, a) => t + a.seances, 0), "séance")}</span><span class="spacer"></span>
        <label>Ordre <select data-ordre>${cl.map((c) => `<option value="${esc(c.id)}" ${c === classe ? "selected" : ""}>Calendrier ${esc(c.court || c.nom)}</option>`).join("")}<option value="feuilles" ${classe ? "" : "selected"}>Un atelier par séquence</option></select></label></header>
      ${classe && centraleAdmin ? `<p class="hint">L'ordre et les dates se changent dans <a href="${esc(centraleAdmin)}?p=calendrier" target="_blank" rel="noopener">le calendrier de la Centrale</a>.</p>` : ""}
      ${l.length || etapes.length ? `<ol class="ga-frise">${corps}</ol>` : `<p class="hint">Aucun atelier de ce niveau pour l'instant.</p>`}
      ${reste.length || (!classe && l.length) ? `<div class="ga-reste" ${classe ? "" : `data-depot="0"`}><h4>${classe ? "Pas dans ce calendrier" : "À placer"}</h4><div class="ga-cartes">${aPlacer || `<p class="hint">Glissez ici un atelier pas encore placé dans l'année.</p>`}</div></div>` : ""}
      ${premiers.length ? `<div class="ga-reste" ${classe ? "" : `data-depot="0"`}><h4>Premiers ateliers (2025-2026)</h4>${classe ? "" : `<p class="hint">Pour en refaire un cette année, glissez-le sur une séquence : les suivantes se décalent.</p>`}<div class="ga-cartes">${premiers.map((a) => carte(a, !classe, etapes.length + 1)).join("")}</div></div>` : ""}
      ${seuls.length ? `<p class="hint">Seulement dans TechnoStudio : ${seuls.map((x) => esc(x.titre)).join(", ")}.</p>` : ""}</section>`;
  };

  const sections = montres.map(niveau).join("");
  const affiches = tous.filter((a) => montres.includes(a.niveau));
  const sommes = affiches.reduce((t, a) => { for (const [k, v] of Object.entries(compteDe(a))) t[k as Support] = (t[k as Support] ?? 0) + (v ?? 0); return t; }, {} as Record<Support, number>);
  const sansNiveau = tous.filter((a) => !/^[3-6]$/.test(a.niveau)), aRelier = affiches.filter((a) => !a.versions.length).length;
  const nEnvoi = aEnvoyer(tous).length, paires = centraleApi && centraleGarde ? pairesCentrale() : [], change = paires.some(fichierChange);
  const haut = root.querySelector(".va-main")?.scrollTop ?? 0;
  const choisir = canPickDir();
  root.innerHTML = `
    <header class="ps-head"><span class="ps-title">☷ Mes ateliers</span>
      <span class="ps-doc ga-etat" role="status">${esc(cx.message)}</span>
      <span class="va-filtre" role="group" aria-label="Niveau affiché">${["", ...niveaux].map((n) => `<button data-niv="${n}" class="${vue.niveau === n ? "on" : ""}" aria-pressed="${vue.niveau === n}">${n ? `${n}e` : "5e et 4e"}</button>`).join("")}</span>
      ${cx.fermees ? `<button data-k="rouvrir" class="primary-inline">Rouvrir mes dossiers</button>` : ""}
      ${choisir ? `<button data-k="dossier" title="Tous les ateliers AT_… du dossier et de ses sous-dossiers">Ajouter un dossier…</button><button data-k="fichiers">Ajouter des fichiers…</button>`
        : `<label class="ga-fichier">Choisir un dossier…<input type="file" webkitdirectory multiple hidden></label>`}
      ${centraleApi && nEnvoi ? `<button data-k="envoyer" class="primary-inline" title="Copie sur votre Centrale, visible de vous seul, les ateliers qui n'y sont pas encore. Rien n'y est remplacé.">☁ Tout envoyer sur la Centrale (${nEnvoi})</button>` : ""}
      ${paires.some((p) => p.af) ? `<button data-k="maj" ${change && !nEnvoi ? `class="primary-inline"` : ""} title="Compare vos fichiers Affinity et leurs images avec la Centrale, puis montre la liste avant de remplacer quoi que ce soit">↻ Mettre à jour les ateliers modifiés</button>` : ""}
      <button data-k="close" title="Revenir à l'édition (Échap)">Édition</button></header>
    <main class="va-main">
      <div class="ga-tete"><span class="va-legende">${legende(sommes)}</span>
        ${aRelier ? `<span class="muted">${aRelier === 1 ? "1 fichier à relier" : `${aRelier} fichiers à relier`} : « ${choisir ? "Ajouter un dossier" : "Choisir un dossier"} », puis le dossier qui contient 4EME et 5EME, pour voir les miniatures et ouvrir les feuilles.</span>` : ""}</div>
      <div class="ga-niveaux ${montres.length > 1 ? "deux" : ""}">${sections}</div>
      ${sansNiveau.length ? `<section class="ga-niveau"><header><h4>Niveau non lu sur les feuilles</h4></header><div class="ga-cartes">${sansNiveau.map((a) => carte(a, false, 0)).join("")}</div></section>` : ""}
    </main>`;
  root.querySelector<HTMLElement>(".va-main")!.scrollTop = haut;

  const clic = (sel: string, f: (el: HTMLElement) => void) => root.querySelectorAll<HTMLElement>(sel).forEach((el) => (el.onclick = () => f(el)));
  const atelierDe = (el: HTMLElement) => parCle.get(el.closest<HTMLElement>("[data-cle]")!.dataset.cle!)!;
  const dire = (m: string) => { root.querySelector(".ga-etat")!.textContent = m; };
  const ouvrir = async (v: Version) => {
    dire(`Ouverture de ${v.fichier}…`);
    if (/\.(pdf|pptx)$/i.test(v.fichier)) {   // FicheStudio ne les lit pas : le PDF s'affiche dans un onglet, le diaporama est téléchargé
      const lien = document.createElement("a");
      try { lien.href = URL.createObjectURL(await v.lire()); } catch (e) { dire(`${v.fichier} : ${(e as Error).message}`); return; }
      if (/\.pdf$/i.test(v.fichier)) lien.target = "_blank"; else lien.download = v.fichier;
      lien.click();
      setTimeout(() => URL.revokeObjectURL(lien.href), 60000);
      dire("");
      return;
    }
    const nom = v.fichier.replace(/\.[^.]+$/, "");
    const i = store.tabs.findIndex((t, k) => (k === store.activeTab ? store.doc : t.doc).name === nom);
    if (i >= 0) store.switchTab(i);
    else {
      const avant = store.doc;
      try { await ouvrirFichier(await v.lire()); } catch (e) { dire(`${v.fichier} : ${(e as Error).message}`); return; }
      if (store.doc === avant) { dire(`Impossible d'ouvrir ${v.fichier}.`); return; }
    }
    cx.close();
    if (!v.resume.ancien) openVueAtelier();   // un ancien dessin s'ouvre dans l'éditeur
  };
  clic('[data-k="close"]', cx.close);
  clic('[data-k="dossier"]', () => void cx.agir(() => ajouterDossier(dire)));
  clic('[data-k="fichiers"]', () => void cx.agir(() => ajouterFichiers(dire)));
  clic('[data-k="envoyer"]', (el) => {
    (el as HTMLButtonElement).disabled = true;
    void cx.agir(async () => {
      const b = await toutEnvoyerSurCentrale(tous, dire);
      await chargerDocumentsCentrale(dire);
      montrerBilan(b);
    });
  });
  clic('[data-k="maj"]', (el) => {
    (el as HTMLButtonElement).disabled = true;
    void cx.agir(async () => choisirMaj(await examiner(dire), (l) => void cx.agir(async () => {
      const b = await mettreAJour(l, dire);
      await chargerDocumentsCentrale(dire);
      montrerMaj(b);
    })));
  });
  /** Remet la version gardée lors de la dernière mise à jour. */
  const revenir = (nom: string) => void cx.agir(async () => { await revenirDocument(nom); await chargerDocumentsCentrale(dire); });
  clic('[data-k="rouvrir"]', () => void cx.agir(() => rouvrirSources(dire)));
  const champ = root.querySelector<HTMLInputElement>(".ga-fichier input");
  if (champ) champ.onchange = () => { const l = [...(champ.files ?? [])]; if (l.length) void cx.agir(() => ajouterListe(l, dire)); };
  clic("[data-niv]", (el) => { vue.niveau = el.dataset.niv!; garderVue(); cx.draw(); });
  clic("[data-ouvrir]", (el) => { const a = atelierDe(el); if (a.versions.length) void ouvrir(a.versions[0]); else detail(a, ouvrir, revenir); });
  clic("[data-detail]", (el) => detail(atelierDe(el), ouvrir, revenir));
  root.querySelectorAll<HTMLSelectElement>("[data-ordre]").forEach((s) => (s.onchange = () => { vue.ordre[s.closest<HTMLElement>("[data-niveau]")!.dataset.niveau!] = s.value; garderVue(); cx.draw(); }));

  // ranger : menu « Séquence », ou glisser la carte sur une autre séquence ; les autres ateliers se décalent
  const ranger = (el: HTMLElement, seq: number) => { const a = atelierDe(el); placer(a, seq, tous.filter((x) => x.niveau === a.niveau)); cx.draw(); };
  root.querySelectorAll<HTMLSelectElement>("select[data-seq]").forEach((s) => (s.onchange = () => ranger(s, +s.value)));
  let glisse: HTMLElement | null = null;
  root.querySelectorAll<HTMLElement>("[draggable]").forEach((c) => {
    c.ondragstart = (e) => { glisse = c; c.classList.add("dragging"); e.dataTransfer!.effectAllowed = "move"; e.dataTransfer!.setData("text/plain", c.dataset.cle!); };
    c.ondragend = () => { glisse = null; c.classList.remove("dragging"); };
  });
  root.querySelectorAll<HTMLElement>("[data-depot]").forEach((z) => {
    const ici = () => glisse && glisse.closest("[data-niveau]") === z.closest("[data-niveau]");
    z.ondragover = (e) => { if (ici()) { e.preventDefault(); z.classList.add("depot"); } };
    z.ondragleave = (e) => { if (!z.contains(e.relatedTarget as Node)) z.classList.remove("depot"); };
    z.ondrop = (e) => {
      if (!ici()) return;
      e.preventDefault();
      ranger(glisse!, +z.dataset.depot!);
    };
  });
  // miniatures, l'une après l'autre
  void (async () => {
    for (const el of root.querySelectorAll<HTMLElement>("[data-mini]")) {
      const url = await miniatureDe(parCle.get(el.dataset.mini!)!);
      if (!el.isConnected) return;
      if (url) el.innerHTML = `<img src="${url}" alt="">`;
    }
  })();
}

/** Compte rendu de l'envoi : ce qui est parti, ce qui était déjà là, ce qui manque. */
function montrerBilan(b: Bilan, titreMaj = "") {
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  const bloc = (titre: string, l: string[]) => (l.length ? `<h4>${titre}</h4><ul class="ga-bilan">${l.map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
  box.innerHTML = `<div class="modal-card ga-detail"><h3>${titreMaj ? esc(titreMaj) : b.envoyes.length ? `${nb(b.envoyes.length, "atelier")} sur la Centrale <small>${(b.octets / 1048576).toFixed(0)} Mo</small>` : "Aucun nouvel atelier envoyé"}</h3>
    ${bloc(titreMaj ? "Pas mis à jour" : "Pas envoyés", b.echecs.map((e) => `${esc(e.titre)} : ${esc(e.erreur)}`))}
    ${bloc("Images introuvables dans vos dossiers", b.images.map((i) => `${esc(i.titre)} : ${i.noms.slice(0, 5).map(esc).join(", ")}${i.noms.length > 5 ? ` et ${i.noms.length - 5} autres` : ""}`))}
    ${b.images.length ? `<p class="hint">Pour les ajouter : ouvrez l'atelier, bouton « Images… », puis « Enregistrer ».</p>` : ""}
    ${bloc("Déjà sur la Centrale, gardés tels quels", b.gardes.map(esc))}
    ${bloc(titreMaj ? "Mis à jour" : "Envoyés", b.envoyes.map(esc))}
    <div class="btnrow end"><button data-k="fermer">Fermer</button></div></div>`;
  document.body.appendChild(box);
  box.onkeydown = (e) => { if (e.key === "Escape") box.remove(); };
  const fermer = box.querySelector<HTMLElement>('[data-k="fermer"]')!;
  fermer.onclick = () => box.remove();
  fermer.focus();
}

/** Liste de ce qui a changé : rien n'est remplacé sans l'accord de l'enseignant. */
function choisirMaj(x: Examen, valider: (l: MiseAJour[]) => void) {
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  const quand = (t: number) => new Date(t).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const liste = (l: string[], n = 6) => `${l.slice(0, n).map(esc).join(", ")}${l.length > n ? ` et ${l.length - n} autres` : ""}`;
  const ligne = (m: MiseAJour, i: number) => {
    const non = m.erreur ? `Illisible : ${m.erreur}` : m.ouvert ? "Ouvert dans un onglet, avec un autre contenu que sur la Centrale : enregistrez-le ou fermez-le, puis recommencez." : "";
    const quoi = [
      m.feuilles.length ? `Feuilles changées : ${liste(m.feuilles)}` : "", m.images.length ? `Images changées : ${liste(m.images)}` : "",
      m.fusion.nouvelles.length ? `Nouvelles feuilles : ${liste(m.fusion.nouvelles)}` : "", m.fusion.retirees.length ? `Feuilles retirées : ${liste(m.fusion.retirees)}` : "",
      m.fusion.sansFeuille.length ? `Calques du fichier sans feuille ici : ${liste(m.fusion.sansFeuille)}` : "", m.fusion.kept ? `${nb(m.fusion.kept, "ajout")} fait${m.fusion.kept > 1 ? "s" : ""} dans FicheStudio : gardé${m.fusion.kept > 1 ? "s" : ""}` : "",
    ].filter(Boolean);
    const dec = m.decalages.map((d) => `${esc(d.classe)}, ${esc(d.feuille)}, étape ${d.fait} / ${d.total} : ${d.nouveau === null ? "la feuille n'existe plus" : d.nouveau === d.total ? "les étapes changent" : `${nb(d.nouveau, "étape")} maintenant`}`);
    return `<li><label><input type="checkbox" data-i="${i}" ${non ? "disabled" : dec.length ? "" : "checked"}><b>${esc(m.paire.titre)}</b> <small>${esc(m.paire.niveau)}e · ${esc(m.paire.af!.fichier)}, enregistré le ${quand(m.paire.af!.modifie)}</small></label>
      ${quoi.map((q) => `<small class="ligne">${q}</small>`).join("")}${non ? `<small class="ligne alerte">${esc(non)}</small>` : ""}
      ${dec.length ? `<small class="ligne alerte">Correction commencée : la reprise se décalerait (${dec.slice(0, 4).join(" ; ")}${dec.length > 4 ? ` ; et ${dec.length - 4} autres` : ""}).</small>` : ""}</li>`;
  };
  const autres = x.autres.map((p) => `<li>${esc(p.titre)} : ${esc(p.autre!.fichier)} est plus récent que ${esc(p.doc.nom)}</li>`).join("");
  box.innerHTML = `<div class="modal-card ga-detail"><h3>${x.modifies.length ? `${nb(x.modifies.length, "atelier")} modifié${x.modifies.length > 1 ? "s" : ""}` : "Aucun atelier modifié"}</h3>
    ${x.modifies.length ? `<p class="hint">Le contenu venu d'Affinity est remplacé. Vos ajouts faits dans FicheStudio sont gardés, mais pas les retouches faites sur les éléments d'Affinity. L'avancement des classes n'est pas modifié, et la version remplacée reste sur la Centrale.</p><ul class="ga-maj">${x.modifies.map(ligne).join("")}</ul>` : `<p>Les ateliers de la Centrale correspondent à vos fichiers.</p>`}
    ${autres ? `<h4>Fichier plus récent sous un autre nom</h4><ul class="ga-bilan">${autres}</ul><p class="hint">Non mis à jour : le nom du document sert à retrouver l'avancement des classes. Pour en faire la mise à jour, donnez au fichier Affinity le nom du document.</p>` : ""}
    ${x.sansFichier.length ? `<p class="hint">Pas comparés, fichier Affinity absent des dossiers ouverts : ${liste(x.sansFichier.map((p) => p.titre))}.</p>` : ""}
    <div class="btnrow end"><button data-k="fermer">${x.modifies.length ? "Annuler" : "Fermer"}</button>${x.modifies.length ? `<button data-k="valider" class="primary-inline"></button>` : ""}</div></div>`;
  document.body.appendChild(box);
  box.onkeydown = (e) => { if (e.key === "Escape") box.remove(); };
  const cases = [...box.querySelectorAll<HTMLInputElement>("[data-i]")], ok = box.querySelector<HTMLButtonElement>('[data-k="valider"]');
  const compter = () => { const n = cases.filter((c) => c.checked).length; if (ok) { ok.textContent = `Mettre à jour (${n})`; ok.disabled = !n; } };
  cases.forEach((c) => (c.onchange = compter));
  compter();
  if (ok) ok.onclick = () => { box.remove(); valider(cases.filter((c) => c.checked).map((c) => x.modifies[+c.dataset.i!])); };
  const fermer = box.querySelector<HTMLElement>('[data-k="fermer"]')!;
  fermer.onclick = () => box.remove();
  fermer.focus();
}

function montrerMaj(b: BilanMaj) {
  montrerBilan({ envoyes: b.faits, gardes: [], images: b.images, echecs: b.echecs, octets: 0 }, `${nb(b.faits.length, "atelier")} mis à jour`);
}

/** Résumé d'un atelier : objectif, parties, et ses versions à ouvrir. */
function detail(a: Atelier, ouvrir: (v: Version) => Promise<void>, revenir: (nom: string) => void) {
  const gardee = versionGardee(a);
  document.querySelector(".modal")?.remove();
  const box = document.createElement("div");
  box.className = "modal";
  box.innerHTML = `<div class="modal-card ga-detail"><h3>${esc(a.titre)} <small>${esc(a.niveau)}e</small></h3>
    ${a.objectif ? `<p>${esc(a.objectif)}</p>` : ""}
    ${a.suite ? `<p>Nouvelle version : ${esc(a.suite)}.</p>` : ""}<ul>${a.parties.map((p) => `<li><b>${esc(p.titre)}</b>${bande(pleins(p.n))}</li>`).join("")}</ul>
    ${a.versions.length ? `<h4>Fichiers</h4><ul class="va-liste">${a.versions.map((v, i) => `<li><button data-v="${i}">${esc(v.fichier)}<small>${esc(v.chemin)} · ${new Date(v.modifie).toLocaleDateString("fr-FR")}${v.resume.ancien ? "" : ` · ${nb(v.etapes, "étape")}`}</small></button></li>`).join("")}</ul>`
      : `<p class="hint">Fichier : ${esc(a.fichier)}. Pour l'ouvrir d'ici, ajoutez son dossier dans « Mes ateliers ».</p>`}
    ${gardee ? `<p class="hint">La version d'avant la dernière mise à jour est gardée sur la Centrale. Les deux versions sont échangées : vous pourrez revenir en arrière.</p>` : ""}
    <div class="btnrow end">${gardee ? `<button data-k="revenir">Remettre la version d'avant</button>` : ""}<button data-k="fermer">Fermer</button></div></div>`;
  document.body.appendChild(box);
  const rv = box.querySelector<HTMLElement>('[data-k="revenir"]');
  if (rv) rv.onclick = () => {
    if (store.allDocs().docs.some((d) => nomDocumentCentrale(d.name) === gardee!.nom)) { rv.closest(".modal-card")!.querySelector(".hint:last-of-type")!.textContent = "Cet atelier est ouvert dans un onglet : fermez-le d'abord, sinon un enregistrement remettrait l'autre version."; return; }
    box.remove(); revenir(gardee!.nom);
  };
  box.onclick = (e) => { if (e.target === box) box.remove(); };
  box.onkeydown = (e) => { if (e.key === "Escape") box.remove(); };
  const fermer = box.querySelector<HTMLElement>('[data-k="fermer"]')!;
  fermer.onclick = () => box.remove();
  fermer.focus();
  box.querySelectorAll<HTMLElement>("[data-v]").forEach((b) => (b.onclick = () => { box.remove(); void ouvrir(a.versions[+b.dataset.v!]); }));
}

// Onglets dont le document est rangé sur la Centrale : un onglet restauré (ou resté ouvert) peut être plus ancien qu'elle, si le
// document a été enregistré depuis un autre ordinateur ou par « Synchroniser ». Il prend alors la version de la Centrale : tout de
// suite s'il n'a pas été retouché ici, sinon l'enseignant choisit. Et « Enregistrer » n'écrase jamais une version plus récente sans demander.
import { centraleApi, chargerDocument, listerDocuments, nomDocumentCentrale, versionDe, type CentraleDocument } from "./centrale";
import { parseNative } from "./io/export";
import type { Doc } from "./model";
import { isPresenting } from "./present";
import { store, type Lien } from "./store";
import { isEditingText } from "./textedit";

/** Contenu d'un document, sans les images (repérées par leur clé) : dit si un onglet a été retouché depuis la version lue. */
export function empreinteDoc(d: Doc): string {
  const s = JSON.stringify([d.name, d.pages, d.masters, d.fields, d.data, d.atelier, d.levelColors, d.numbering, d.charte, Object.keys(d.assets)]);
  let a = 5381, b = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a, 33) ^ c; b = Math.imul(b, 31) ^ c; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
export const lienDe = (doc: Doc, nom: string, version: string): Lien => ({ nom, version, empreinte: empreinteDoc(doc) });

const quand = (t: number) => new Date(t * 1000).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const dire = (t: string) => document.dispatchEvent(new CustomEvent("status", { detail: t }));

type Choix = "centrale" | "deux" | "tard";
function demander(d: CentraleDocument): Promise<Choix> {
  return new Promise((res) => {
    const box = document.createElement("div");
    box.className = "modal";
    box.innerHTML = `<div class="modal-card recent" role="dialog" aria-modal="true"><h3>Une autre version est sur la Centrale</h3>
      <p>« ${esc(d.nom)} » a été enregistré sur la Centrale ${quand(d.maj)}. Cet onglet montre une version différente, qui a peut-être des retouches faites ici et pas enregistrées.</p>
      <div class="rc-foot"><button data-c="tard">Plus tard</button><button data-c="deux" title="Votre onglet reste ouvert sous un autre nom, à côté de la version de la Centrale">Garder les deux</button><button class="primary-inline" data-c="centrale" title="Le contenu de cet onglet est remplacé">Prendre la version de la Centrale</button></div></div>`;
    document.body.appendChild(box);
    const fin = (c: Choix) => { box.remove(); window.removeEventListener("keydown", clavier, true); res(c); };
    const clavier = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); fin("tard"); } };
    window.addEventListener("keydown", clavier, true);
    box.querySelectorAll<HTMLElement>("[data-c]").forEach((b) => (b.onclick = () => fin(b.dataset.c as Choix)));
    box.querySelector<HTMLElement>(".primary-inline")!.focus();
  });
}

const reportees = new Set<string>();   // « Plus tard » : plus demandé pour cette version avant le prochain chargement
let enCours: Promise<void> | null = null;
/** Met l'onglet affiché à jour s'il est plus ancien que la Centrale. Sans connexion, rien ne change. */
export function actualiserOnglet(): Promise<void> {
  if (!centraleApi) return Promise.resolve();
  return (enCours ??= verifier().catch((e) => console.warn("Version de la Centrale :", e)).finally(() => { enCours = null; }));
}
async function verifier() {
  const t = store.tabs[store.activeTab], doc = store.doc, nom = nomDocumentCentrale(doc.name);
  const occupe = () => isPresenting() || isEditingText() || !!document.querySelector(".modal") || store.doc !== doc || store.tabs[store.activeTab] !== t;
  // lien absent : document ouvert d'un fichier ou créé ici. « inconnu » : onglet gardé par une version plus ancienne de FicheStudio
  if (!t?.lien || occupe()) return;
  const lien = t.lien;
  if (lien !== "inconnu" && lien.nom !== nom) return;   // renommé ici : c'est un autre document
  const d = (await listerDocuments()).find((x) => x.nom === nom);
  if (!d) { if (lien === "inconnu") t.lien = null; return; }
  const version = versionDe(d);
  if ((lien !== "inconnu" && lien.version === version) || reportees.has(`${t.id} ${version}`)) return;
  const fichier = await chargerDocument(nom), neuf = parseNative(await fichier.text()), lue = fichier.version ?? version;
  if (occupe()) return;
  const ici = empreinteDoc(doc), la = lienDe(neuf, nom, lue);
  if (ici === la.empreinte) { t.lien = la; store.emit("tabs"); return; }
  const intact = lien !== "inconnu" && lien.empreinte === ici;
  const choix = intact ? "centrale" : await demander(d);
  if (choix === "tard") { reportees.add(`${t.id} ${version}`); return; }
  const i = store.tabs.indexOf(t);
  if (i < 0 || store.activeTab !== i) return;
  if (choix === "deux") {
    store.commit(() => { doc.name = `${doc.name} (mon onglet)`; });
    t.lien = null;
    store.openTab(neuf, la);
    dire(`« ${nom} » : version de la Centrale ouverte à côté de la vôtre.`);
    return;
  }
  const feuille = store.page?.name;
  store.remplacer(i, neuf, la);
  const k = store.doc.pages.findIndex((p) => p.name === feuille);
  if (k > 0) { store.pageIndex = k; store.emit("page"); }   // on reste sur la feuille affichée
  dire(`« ${nom} » mis à jour : la version de la Centrale était plus récente.`);
}

/** Au retour dans la fenêtre, au changement d'onglet et au démarrage. */
export function surveillerVersions() {
  if (!centraleApi) return;
  let vu = 0;
  const revenir = () => { if (document.visibilityState === "visible" && Date.now() - vu > 5000) { vu = Date.now(); void actualiserOnglet(); } };
  window.addEventListener("focus", revenir);
  document.addEventListener("visibilitychange", revenir);
  store.on((why) => { if (why === "doc") setTimeout(() => void actualiserOnglet()); });
  void actualiserOnglet();
}

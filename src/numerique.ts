// Version numérique d'un atelier : le plan d'un atelier TechnoStudio (feuilles, questions), lu sur la Centrale ou dans un
// fichier .json, mis en face des étapes papier. Le document en garde une copie : la vue marche aussi hors connexion.
import type { AtelierNumerique, SheetKind } from "./model";
import type { Etape, Feuille } from "./etapes";
import { centraleApi } from "./centrale";

/** API publique de la Centrale (lecture seule, sans connexion) : celle qui sert FicheStudio, sinon celle du collège. */
const API = centraleApi ? centraleApi.replace(/fichestudio\.php$/, "atelier-fichier.php") : "https://technoversailles.alwaysdata.net/api/atelier-fichier.php";

export interface NumeriqueListe { id: string; titre: string; niveau?: string; version: number }

async function lire(params: string): Promise<unknown> {
  const r = await fetch(`${API}?app=technostudio${params}`, { cache: "no-cache", credentials: "omit" }).catch(() => null);
  if (!r) throw new Error("Centrale injoignable");
  const d = await r.json().catch(() => null);
  if (!r.ok || !d) throw new Error((d as { erreur?: string } | null)?.erreur ?? `Centrale : erreur ${r.status}`);
  return d;
}
export const listerNumeriques = async () => (await lire("") as { ateliers?: NumeriqueListe[] }).ateliers ?? [];
export const chargerNumerique = async (id: string) => planNumerique(await lire(`&id=${encodeURIComponent(id)}`));

interface Bloc { type: string; num?: string; tag?: string; question?: string; title?: string; prompt?: string; text?: string }
interface Pas { title?: string; kind?: string; segpa?: boolean; seance?: number; feuille?: number; blocks?: Bloc[] }

const LETTRE: Record<string, string> = { feuille: "P", ressource: "R", synthese: "S", evaluation: "E", fiche: "F" };
/** Blocs qui se font forcément sur l'ordinateur (programmation, circuits, robots). */
const ORDI = new Set(["circuit", "blocks", "mblock", "code", "robot", "chain"]);
/** Blocs sans travail de l'élève. */
const DECOR = new Set(["text", "image", "programme", "svg", "scan", "link", "ressource", "mots", "objectif", "retenir", "decoupe", "filet"]);
const propre = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\*\*|\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();

/** Atelier TechnoStudio (format « Workshop ») → plan court. Mêmes codes de feuille que TechnoStudio : P1, R1, S·P1. */
export function planNumerique(json: unknown): AtelierNumerique {
  const w = json as { id?: unknown; title?: unknown; version?: unknown; steps?: Pas[] } | null;
  if (!w || typeof w.id !== "string" || !Array.isArray(w.steps)) throw new Error("ce n'est pas un atelier TechnoStudio");
  const compte: Record<string, number> = {};
  const feuilles = w.steps.map((s) => {
    const kind = s.kind ?? "feuille", k = kind + (s.segpa ? "s" : "");
    compte[k] = (compte[k] ?? 0) + 1;
    return {
      code: `${s.segpa ? "S·" : ""}${LETTRE[kind] ?? "P"}${kind === "feuille" ? s.feuille ?? compte[k] : compte[k]}`,
      titre: propre(String(s.title ?? "")), kind, segpa: !!s.segpa, seance: Number.isFinite(s.seance) ? s.seance! : null,
      etapes: (s.blocks ?? []).filter((b) => b && !DECOR.has(b.type)).map((b) => {
        const brut = propre(String(b.question || b.title || b.prompt || b.text || ""));
        const m = brut.match(/^(\d+(?:\.\d+)*)[.)]?\s+(.*)$/);   // numéro écrit dans la question quand il n'a pas son champ
        return { num: String(b.num || m?.[1] || "").replace(/\.$/, ""), titre: (m?.[2] ?? brut).slice(0, 150), type: b.type, ordi: ORDI.has(b.type) || b.tag === "ordi" };
      }),
    };
  });
  return { app: "technostudio", id: w.id, titre: String(w.title ?? w.id), version: Number(w.version) || 1, lu: Date.now(), feuilles };
}

type FeuilleNum = AtelierNumerique["feuilles"][number];
const LETTRE_FS: Partial<Record<SheetKind, string>> = { fiche: "P", synthese: "S", eval: "E", ressource: "R" };

/** Feuille numérique d'une feuille papier : même type et même numéro (P03 ↔ P3 ; SEGPA_P01 ↔ S·P1). */
export function feuilleNumerique(n: AtelierNumerique | undefined, f: Feuille): FeuilleNum | null {
  const num = f.nom.match(/(\d+)\D*$/)?.[1], l = LETTRE_FS[f.kind];
  if (!n || !l) return null;
  // « SEGPA_EVAL » sans numéro : la première
  return n.feuilles.find((x) => x.code === `${f.segpa ? "S·" : ""}${l}${num ? +num : 1}`) ?? null;
}

/** Question numérique de même numéro ; à défaut, une de ses sous-questions (1.1 pour 1), ou celle qui la contient :
 *  TechnoStudio réunit 1.1.1, 1.1.2… dans un seul bloc 1.1. */
export function etapeNumerique(fn: FeuilleNum | null, e: Etape): FeuilleNum["etapes"][number] | null {
  const l = fn?.etapes ?? [];
  const mere = e.num.replace(/\.[^.]*$/, "");
  return l.find((x) => x.num === e.num) ?? l.find((x) => x.num.startsWith(`${e.num}.`)) ?? (mere.includes(".") ? l.find((x) => x.num === mere) : undefined) ?? null;
}

/** Page de TechnoStudio qui ouvre l'atelier. */
export const lienNumerique = (n: AtelierNumerique) => `https://grandiosian.github.io/TechnoStudio/?atelier=${encodeURIComponent(n.id)}`;

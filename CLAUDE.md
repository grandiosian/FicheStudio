# FicheStudio — notes pour Claude

Éditeur de fiches pédagogiques et de dessin vectoriel **100 % navigateur** (Vite + TypeScript, sans
framework), qui ouvre les fichiers Affinity (`.af`) et sait les lui rendre (script SDK qui recrée un
`.af` natif). Site statique publié sur GitHub Pages ; aucun fichier n'est envoyé à un serveur.

## Commandes

```bash
npm run dev      # http://localhost:5180 (serveur de développement + points d'accès locaux)
npm run check    # tsc --noEmit — à lancer après chaque modification
npm run build    # tsc + vite build -> dist/
```

Pas de tests automatisés : vérifier dans le navigateur (voir « Vérifier » plus bas).

## Conventions

- Interface, commentaires, messages de commit et README **en français**. Commits : `feat: …`, `fix: …`,
  `refactor: …` (plusieurs sujets séparés par « ; »), corps en liste.
- Style du code : TypeScript strict, fonctions courtes, commentaires brefs qui expliquent le *pourquoi*
  (souvent une règle d'Affinity mesurée). Suivre la densité de commentaires du fichier modifié.
- Pas de nouvelle dépendance sans raison forte ; les grosses bibliothèques se chargent à la demande
  (`import()` dynamique, ex. paper.js dans `src/boolean.ts`).
- Mettre à jour `README.md` (section « Fonctions » ou « Fidélité avec Affinity ») pour toute fonction
  visible par l'utilisateur.

## Architecture (src/)

| Fichier | Rôle |
|---|---|
| `model.ts` | Types du document (`Doc`, `Page`, `SceneNode`, `Paragraph`, `Run`, `Stroke`…), fabriques, `upgradeDoc` (migration des anciens fichiers), `BLEND_MODES` |
| `store.ts` | État global : onglets, sélection, **annulation** (`commit`, `checkpoint`, `undo`), sauvegarde locale automatique (IndexedDB) |
| `canvas.ts` | Vue SVG, zoom/déplacement (`view`, `applyView` émet l'évènement `view`), outils, poignées |
| `render.ts` | Document → SVG (canevas, présentation, vignettes, exports) |
| `textlayout.ts` | Composition du texte calée sur Affinity (`layoutText`, `fontMetrics`) |
| `textedit.ts` | Édition de texte en place (contentEditable superposé, aligné sur la composition) |
| `panneaux.ts` | Largeur, masquage et agrandissement des deux panneaux (classes `sans-left` / `sans-right` du `body`, seules à les cacher, y compris quand l'exercice à côté prend la place) |
| `panels.ts` | Panneaux gauche (feuilles, calques) et droit (propriétés en sections repliables `psec`) |
| `io/afread.ts` | Lecture du binaire `.af` (archive, flux « Ks ») |
| `io/afimport.ts` | `.af` → `Doc` (formes, courbes, textes, images liées, masques, styles) |
| `io/affinityExport.ts` | `Doc` → script JS pour le SDK Affinity |
| `io/pdfexport.ts` | Export PDF (pdf-lib), polices intégrées |
| `apercu.ts` | Aperçu avant impression en noir et blanc (filtre à l'écran ; à l'impression, `printPages(…, gris)` remplace les couleurs pour rester vectoriel) |
| `boolean.ts` | Opérations booléennes (paper.js) |
| `assets.ts`, `imagemanager.ts` | Images intégrées ou liées, relocalisation des sources |
| `etapes.ts`, `vueatelier.ts`, `numerique.ts` | Vue de l'atelier : lecture des séances et étapes (étiquettes ORDI / PAPIER, minutes des binômes), écran, atelier TechnoStudio mis en face. Seuls les choix de l'enseignant sont gardés (`doc.atelier`) |
| `ateliers.ts`, `gestionnaire.ts`, `envoi.ts` (copie sur la Centrale, sans rien remplacer), `ateliers-base.json`, `ateliers-anciens.json` | « Mes ateliers » : dossiers reliés, résumé de chaque atelier (gardé dans IndexedDB ; augmenter `LECTURE` quand `etapes.ts` lit autrement), ordre d'après la Centrale (`?calendriers`) ou un seul atelier par séquence (à numéro égal sur les feuilles, `place` puis ordre des lignes de `ateliers-base.json`) ; écran |
| `vueannee.ts` | « Mes ateliers », vue de l'année (ligne ou colonne) : ordre de `ordreAnnee`, dates prévues (`dater`, d'après `?annee` de la Centrale), curseur « On en est là » (`fichestudio.ateliers.repere`). N'écrit jamais dans le calendrier de la Centrale |
| `reimport.ts` | Réimport du `.af` d'origine en gardant les ajouts faits dans FicheStudio (feuilles appariées par leur contenu, ou par le calque d'où elles viennent ; une feuille garde son nom, qui repère l'avancement) |
| `miseajour.ts`, `fiches.ts` | « Synchroniser » (du Mac vers FicheStudio) : comparaison des dossiers et de la Centrale, étapes de correction décalées, remplacement (version précédente gardée). `fiches.ts` : empreinte de chaque fiche à l'import (`doc.source.fiches`), qui dit de quel côté elle a changé ; augmenter `LECTEUR_AF` quand `io/afimport.ts` lit mieux, pour que tous les ateliers soient comparés de nouveau |
| `versmac.ts` | « Synchroniser » (de FicheStudio vers le Mac) : plan puis échange des numéros de dossiers si l'ordre de l'année l'exige (jamais le reste du nom, ni un dossier cité par les liens d'images d'un `.af` : `dossiersLies`), VO / V1 / V2…, état par dossier (`fichestudio.json`). Chrome ne renomme pas un dossier : les fichiers sont déplacés un à un, et tout est remis en place s'il en reste (verrous `~lock~` et liens symboliques lui sont invisibles). Ne jamais y supprimer un dossier de façon récursive |
| `navigation.ts` | Barre commune aux quatre parties (Mes ateliers, Atelier, FicheStudio, Présentation) et passage de l'une à l'autre : `aller(partie)`. Un écran posé sur l'éditeur appelle `entrer(partie, close)`, et son `close` appelle `sortir()` ; ses outils propres vont dans `.barre-partie`, jamais dans la barre |
| `tableau.ts` | Tableaux (rangées de cases) : grille, fusion (`span` sur la première case, cases couvertes masquées), rangées et colonnes. Leurs réglages sont dans la fenêtre « Tableau » (`tablePicker`, `panels.ts`), pas dans le panneau de droite |
| `charte*.ts`, `competences.ts`, `templates.ts`, `library.ts` | Charte des ateliers, compétences du programme, variables `{{…}}`, blocs |
| `vueclasses.ts` | Présentation, vue « Toutes les classes » (ateliers × classes, lecture seule). `tauxDe` : seul calcul du pourcentage d'une classe ; augmenter `LECTURE` quand `countSteps` compte autrement |
| `recent.ts` | Onglet plus ancien que la Centrale : mis à jour seul s'il est intact (`empreinteDoc`), sinon choix de l'enseignant. `Session.lien` (`store.ts`) garde la version lue ; tout document ouvert ou enregistré sur la Centrale doit le renseigner |
| `exercices.ts` | Présentation : exercices des applications (sans fiche papier) rangés par application, icône de progression (`suivi`, calculé par la Centrale). Visuels : `public/exercices/<app>/<id>.webp` (320 × 240) ; un exercice sans image montre le logo de son application |
| `exos.ts`, `exopanneau.ts` | Exercice sur ordinateur à côté de la fiche : `exos.ts` trouve ceux d'une feuille (texte de la feuille, atelier TechnoStudio relié, `doc.atelier.exercices`) et leur adresse ; `exopanneau.ts` partage l'écran (`--exo-w`, classes `exo-ouvert` et `exo-etroit` : tout écran fixe ajouté doit en tenir compte). La présentation met toute la page en plein écran, pour que le panneau reste visible |
| `reflinks.ts`, `ressources.ts` | Renvois vers les ressources : `reflinks.ts` reconnaît titres et renvois (`resourceIndex`, `findRefs`) et pose les zones cliquables (`poserRenvois`, commun à l'éditeur, à la présentation et au panneau) ; `ressources.ts` travaille sur les fiches (`feuilles`, calques d'un `.af` compris) et dessine la ressource, sans corrigé, dans le panneau de `exopanneau.ts`. Dans l'éditeur, la ressource s'ouvre 300 ms après le clic (`canvas.ts`), pour laisser arriver un double-clic |
| `deroule.ts`, `corrige.ts`, `fleches.ts` | Flèches `<<` `<` `>` `>>` : feuille voisine (`feuilleVoisine`, `layerpages.ts`) et correction pas à pas dans l'éditeur, sans modifier le document. `corrige.ts` : étapes et ordre de révélation, communs à l'éditeur et à la présentation (l'avancement des classes est enregistré par rang : ne pas changer cet ordre). `fleches.ts` : un appui ou trois appuis rapides |
| `present*.ts`, `projector.ts`, `textfs.ts` | Mode présentation, double vue (vidéoprojecteur), corrigé plein écran |

`vite.config.ts` ajoute des points d'accès **de développement seulement** sous `/__localdocs/`
(lister un dossier du Mac, lire un `.af`, miniature, image liée avec conversion TIFF/PSD par `sips`,
recherche d'images par nom) et `/__samples`. Le site publié n'en dépend pas.

## Règles à respecter

- **Toute modification du document passe par `store.commit(() => …)`** (un niveau d'annulation) ; pour
  une opération asynchrone : `store.checkpoint()` puis modification puis `store.emit("change")`.
  L'historique ne contient pas le contenu des images (`assets`) : les images retirées vont dans
  `assetTrash` pour que ⌘Z les retrouve.
- **Repères** : `node.transform` est relatif au parent ; `store.parentCumulative(id)` donne le repère
  de la page. Les cadres de texte importés sont en coordonnées « page tournée », corps de police absolu.
- **Paragraphes** : `firstIndent` est relatif au retrait gauche (dans Affinity, le retrait de 1re ligne
  est compté depuis le bord du cadre : convertir à l'import et à l'export). `leading` (exact) prime sur
  `lineHeight` (relatif à l'interligne idéal de la police, ou au corps si `leadingOf` vaut « size ») ; `run.leading` impose l'interligne d'une ligne.
- **Rendu et éditeur doivent rester d'accord** : toute nouvelle propriété de texte se reporte dans
  `textlayout.ts`, `render.ts`, `textedit.ts` (lecture et écriture), `pdfexport.ts` et
  `affinityExport.ts`.
- Le panneau de droite ne montre que l'essentiel : un réglage rare va dans « Plus de réglages » (`more` dans `refreshProps`).
- La barre rapide (`refreshQuickbar`) reprend des champs de ce panneau avec les mêmes `data-k` / `data-act`, branchés par `bindProps`.
- Les champs du panneau de droite utilisent `field(label, clé, valeur, unité)` et `data-k` ; les actions
  `data-act` sont traitées dans `bindProps`.

## Format Affinity

- Champs utiles (vérifiés avec le SDK Affinity) : `Xfrm` (transformation), `TxtH.FrmB/ColW/GutW/Algn`
  (cadre, colonnes, alignement vertical), `PAtt.Ints[0]` alignement, `Ints[1]` type d'interligne
  (0 = relatif à l'idéal, ou au corps si `Ints[22]` = 0 ; 1 = relatif au corps, 2 = exact, 3 = au moins), `PAtt.Doub` = [interligne relatif, absolu, retrait gauche, droit, 1re ligne, espace
  avant, après, pas de tabulation…], `TabS` taquets, `LisA` listes, `GAtt.Doub[0]` corps, `Doub[4]`
  interlettrage, `Ints[0]` soulignement, `Ints[2]` exposant (1) ou indice (2), `LSty.Data` = [onglet, [extrémité, jointure, type]],
  `LBAh` pointe de flèche, `ShCR`/`CTyp` coins, `Blnd` mode de fusion (numérotation propre au fichier,
  table `BLND` dans `afimport.ts`), `Flow.HOvr` texte en trop masqué.
- Les énumérations sont des **entiers bruts** dans le lecteur TS (pas `{ $enum }`).
- Texte artistique (`TxtA`) : jamais coupé, à l'échelle réelle (groupes × son `Xfrm`) ; texte encadré
  (`TxtF`) : corps absolu, corrigé par les `FTxS` des groupes.
- En cas de doute sur un champ, interroger Affinity par son SDK (passerelle MCP) sur une **copie**
  placée sur le Bureau, jamais sur un fichier de l'utilisateur ouvert.

## Vérifier

- L'utilisateur garde souvent des onglets non enregistrés dans l'application : **ne pas agir dans son
  onglet**. Tester dans un onglet séparé et y couper la sauvegarde automatique d'abord
  (`window.__fs.store.scheduleSave = () => {}` — sinon cet onglet écrase l'état enregistré partagé).
- `window.__fs` (développement) expose `store`, `view`, `zoomBy`, `applyZoom`.
- Après modification d'un module, Vite peut recharger toute la page (y compris l'onglet de
  l'utilisateur, qui se restaure depuis la sauvegarde locale). Un module importé dynamiquement depuis la
  console peut être une **autre instance** (horodatage `?t=`) : passer par `window.__fs` ou par l'interface.
- Fidélité de l'import : comparer le rendu de chaque calque à un export JPEG d'Affinity (score =
  % de pixels qui diffèrent). Les outils de comparaison et les `.af` d'essai vont dans `samples/`
  (ignoré par git), jamais dans `src/`.

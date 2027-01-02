# FicheStudio

> Création et gestion des ateliers de cours, compatible Affinity.

Mise en page de fiches et dessin vectoriel **dans le navigateur**, qui ouvre les fichiers
Affinity et sait les lui rendre en `.af` natif.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build
```

`npm run dev` sert l'application sur http://localhost:5180. `npm run build` produit `dist/`,
un site statique (≈ 100 Ko) à déposer tel quel sur GitHub Pages ou n'importe quel hébergement.
Tout se passe dans le navigateur : aucun fichier n'est envoyé sur un serveur.

## Fonctions

- **Ouvrir** `.af` / `.afdesign` (Affinity 1.x → 3.x), ou glisser-déposer sur la page ;
  calques, groupes, courbes, formes, couleurs RVB/TSL/CMJN, contours et pointillés,
  masques, images d'origine, textes riches.
- **Mise en page** : pages A4/A3/A5/paysage/personnalisées, calques (afficher, verrouiller,
  renommer, ordonner), cadres de texte riches (police, corps, gras, italique, souligné,
  couleur, alignement, interligne), images, alignement/répartition, magnétisme.
- **Dessin vectoriel** : rectangle (coins arrondis), ellipse, triangle, losange, flèche,
  ligne (avec pointe de flèche au début, à la fin ou aux deux bouts), plume de Bézier, édition des nœuds (A ; Alt-clic = point lisse/anguleux,
  Suppr = retirer un nœud), conversion en courbes, masques, groupes.
- **Opérations booléennes** (panneau de droite, plusieurs formes ou courbes sélectionnées) : Union,
  Soustraire (les objets du dessus retirés de celui du dessous), Intersection, Exclure, Diviser
  (un morceau par zone). Les courbes de Bézier sont conservées (paper.js, chargé à la demande) ; le
  résultat prend le style de l'objet du dessous ; ⌘Z annule.
- **Panneau de droite** : l'essentiel de la sélection (texte, couleurs, position, disposition, étape de correction) ;
  le reste (paragraphe, forme, opacité, mode de fusion…) dans **Plus de réglages**, fermé au départ. Sans sélection :
  document et feuille, avec numérotation, format et découpage repliés. L'état de chaque section est retenu.
- **Barre rapide** (sous la barre du haut) : réglages courants de la sélection sans passer par le panneau de droite :
  style, police, corps, couleur et alignement du texte ; fond et contour ; tableau ; alignement, plans, grouper,
  dupliquer, supprimer, étape de correction. Sans sélection : niveau, type et découpage de la feuille. Enregistrer,
  PDF, imprimer et noir et blanc restent à droite. Écran étroit : plans puis alignement se retirent.
- **Modes de fusion** (panneau de droite, Plus de réglages) pour tout objet, groupe ou calque :
  Normal, Produit, Superposition (écran), Incrustation, Obscurcir, Éclaircir, Densité couleur −/+,
  Lumière crue/tamisée, Différence, Exclusion, Teinte, Saturation, Couleur, Luminosité ;
  repris à l'affichage, en présentation, dans les PDF et le script Affinity, et lus dans les .af.
- **Modèles et série** : variables `{{prénom}}` dans les textes + import CSV
  (UTF-8 ou export Excel) → aperçu ligne par ligne et PDF de toute la série.
- **Feuilles et gabarits** : une feuille peut être pleine ou découpée en 2 ou 3 parties
  (empilées ou côte à côte) séparées par une ligne de découpe ✂. Un gabarit (ex. « Atelier » :
  barre haute + barre basse avec pastille de niveau) s'ajoute à chaque partie ; « ＋ » crée une
  feuille avec le même gabarit et le même découpage, numérotée automatiquement
  (`{{feuille}}` = 01, 02… par type de feuille : P01, R01, S01 ; les documents plus anciens gardent la
  numérotation à la suite, réglage « Numéro de feuille » des propriétés du document). Sur une feuille découpée, le gabarit est posé **une seule fois**
  (barre haute en haut de la 1re partie, barre basse en bas de la dernière) pour distribuer les
  parties au fil du cours ; « Gabarit posé : dans chaque partie » le répète (01a, 01b…).
  « Détacher le gabarit » le copie dans la feuille.
- **Liste des feuilles** (panneau de gauche) : elle reste où vous l'avez fait défiler quand vous choisissez une feuille, et la feuille
  choisie y est toujours visible.
- **Calques → feuilles** (Fichier, ou ⇉ dans Feuilles) : dans les fichiers d'atelier où chaque
  fiche est un calque (P01…, R01…), crée une feuille par calque choisi (sélection rapide Pages /
  Ressources), garde ou retire les corrigés `_Corr`, retire les images devenues inutiles,
  dans le document ou dans un nouvel onglet. Annulable.
- **Présentation** (▶ Présenter ou F5), pensée pour le vidéoprojecteur en écran dupliqué :
  plein écran, correction pas à pas (→ / Espace / télécommande : les calques « _Corr » et les
  objets cochés « Étape de correction » apparaissent un par un dans l'ordre de lecture),
  clic sur un bloc ou rectangle tracé vers la droite (au format choisi : écran, 16:9, 16:10, 4:3 ou libre) pour l'agrandir sur tout
  l'écran, niveaux de zoom (feuille entière, pleine largeur, ×1,5 à ×4, − / +, molette),
  main pour se déplacer dans la feuille agrandie (H ou bouton du milieu),
  stylo, surligneur, flèche, gomme, 6 couleurs, 3 épaisseurs, tableau blanc (blanc, carreaux,
  Seyès, noir). Les annotations restent le temps de la session et ne modifient pas le document.
- **Onglets** : plusieurs documents ouverts à la fois, chacun avec son historique d'annulation ;
  ● = modifié depuis le dernier enregistrement. Tous les onglets sont restaurés au redémarrage.
- **Exemples** : Fichier › Exemples ouvre les fichiers du dossier `samples/` (avec `npm run dev`
  seulement : ce dossier n'est jamais copié dans la version publiée).
- **Bibliothèque** : barres d'atelier, pastille de niveau (couleur selon la classe : 6e, 5e, 4e, 3e),
  titres numérotés, lignes de réponse, encadré consigne, ligne de découpe ; « ＋ Sélection » et
  « ＋ Calque » y ajoutent vos propres blocs (gardés dans le navigateur).
- **Numérotation des ateliers** : paragraphes « titre numéroté » de niveau 1 à 3, nomenclatures
  1 · 1.1 · 1.1.1 / I · a · 1 / A · A1 · A1.a / 1 · a · i, recommencée par document, feuille ou partie.
- **Calque de correction** (bouton « ✓ Corr » du panneau Calques) : crée ou choisit le calque « …_Corr » du calque actif ;
  un texte posé dedans prend le style « Réponse » (vert, gras). Dans un document à la charte, un nouveau texte prend
  le style courant de la charte.
- **Calques** : couleur d'étiquette par calque ou groupe (reprise depuis et vers Affinity).
- **Images liées** : une image peut être liée (URL, ou fichier du disque dans Chrome/Edge) au lieu
  d'être copiée ; seule la référence est enregistrée. « Intégrer » / « Relier… » dans les propriétés.
- **Exports** : PDF vectoriel intelligent (un fichier, un par feuille ou un par partie, nommés
  d'après les feuilles, ZIP, série CSV, polices intégrées ; **version élève, corrigé ou les deux**, dégradés et
  pointes de flèche compris ; un caractère absent de la police, comme → ou ✓, est pris dans une autre), impression du navigateur, SVG par
  page, format natif **`.fstudio`** (les anciens `.fiche.json` s'ouvrent toujours), et **script Affinity**.
- **Aperçu noir et blanc** (bouton sous la barre dans Atelier ; section Exporter et menu dans FicheStudio) : toutes les feuilles de
  l'atelier comme elles sortiront d'une imprimante sans couleur. Bascule Noir et blanc / Couleurs pour comparer, version élève ou
  corrigé, zoom, impression de tout l'atelier ou d'une seule feuille (en gris, textes et traits toujours nets). Les couleurs du document ne changent pas.
- Annuler/rétablir (200 niveaux), sauvegarde automatique locale (IndexedDB).
- **Barre d'outils** en groupes : sélection (V, A, H) · dessin (P, L, M, E) · texte (T) · insertion
  (modèles, tableau, image) ; la lettre du raccourci est rappelée dans le coin de chaque bouton.
- **Onglets de documents** : nom lisible (sans « AT_ » ni tirets bas), pastille de couleur selon le type de
  document, **aperçu de la feuille au survol** (nom complet, nombre de feuilles, modifications), liste
  « ▾ n » de tous les documents ouverts, fermeture par clic du milieu.
- **Vue isolée** (touche **I**, clic droit › Isoler, ou Propriétés › ◎ Isoler) : seuls la sélection, ou le
  calque actif, restent affichés, cadrés à l'écran, pour travailler dessus ; les nouveaux objets vont
  dans l'élément isolé. **I** ou **Échap** (sans sélection) ramène à la vue complète, exactement au
  même zoom et au même endroit.
- **Cadrer** : double-clic sur un calque ou un objet du panneau Calques = zoom animé sur son cadre
  (⌥ double-clic pour renommer). **Clic droit** : zoom au plus près, sélectionner le contenu,
  renommer, masquer, verrouiller, et pour un calque : appliquer / remplacer / retirer un modèle de la charte.
- **Sélection multiple dans Calques** : clic, puis Maj + clic = toutes les lignes entre les deux
  (un calque replié apporte son contenu) ; ⌘/Ctrl + clic ajoute ou retire un élément.
- **Déroulé au bas de la feuille** (`<<` `<` `>` `>>`) : les doubles flèches changent de feuille, les simples montrent ou retirent la
  correction étape par étape, comme en présentation. Au clavier : **← / →** une fois pour une étape, **trois appuis rapides** pour une feuille ;
  quand un objet est sélectionné, les flèches le déplacent (1 mm, 10 mm avec Maj). Le déroulé suit les feuilles de travail, la synthèse
  et les évaluations, sans les ressources ni les fiches du professeur, et ne passe pas de la classe à la SEGPA. Le document n'est pas modifié :
  ✕ ou Échap rend la vue normale, de même qu'un ajout ou un œil de calque cliqué. Mêmes flèches et mêmes touches en présentation.
- **Parties du panneau de gauche** : le chevron de « Feuilles » et celui de « Calques / Compétences » réduisent chacun leur partie à son titre ;
  l'autre prend la place, et le choix est retenu. Les calques affichés sont ceux de la feuille choisie (son nom est dans le titre).
- **Panneaux de gauche et de droite** : les languettes posées au bord de la feuille masquent complètement un panneau
  et le réaffichent (touches **G** et **D**), ou l'agrandissent et lui rendent sa largeur ; chaque côté est indépendant
  et le choix est retenu. Un exercice ouvert à côté range les panneaux quand la place manque : la languette en rouvre
  un à la fois, et tout revient comme avant à sa fermeture.
- **Panneau droit** : section **Exporter** en haut (enregistrer, PDF, imprimer, noir et blanc ; PDF en série, SVG et
  Affinity sont dans le menu Fichier), propriétés de la sélection en dessous.
- **Documents** (Fichier › Documents…) : explorateur de tous les fichiers .af (sous-dossiers compris)
  d'un dossier, avec leur miniature (celle enregistrée par Affinity dans le fichier), recherche, tri,
  et **boutons de filtre par sous-dossier** (fil d'Ariane pour remonter, nombre de fichiers par dossier).
  En local (`npm run dev`), « Dossier sur ce Mac » fait lire le dossier par le serveur de
  développement (dossier personnel uniquement) : fonctionne dans tous les navigateurs. Sur le site
  publié, « Choisir un dossier… » utilise le sélecteur de Chrome / Edge (dossier mémorisé).
- **Barre de présentation compacte** : étape précédente / suivante avec le compteur, puis quatre gros boutons
  (Feuilles, Zoom, Outils, Tableau) qui ouvrent chacun leur rangée de sous-icônes, et le bouton **Main**
  pour déplacer la vue (aussi : **Espace maintenu** en glissant, bouton du milieu de la souris, H ;
  un appui bref sur Espace passe à l'étape suivante). Un rectangle tracé **vers la gauche** dézoome
  d'un cran à chaque fois.
- **Fonds de correction** : un cadre opaque du calque « _Corr » (cache des pointillés, fond coloré) apparaît en même
  temps que la réponse posée dessus, jamais avant : il ne cache pas la question sans montrer la réponse.
  Un groupe nommé « Fond … » (cadre, titre et questions d'un bloc « Recopie et réponds ») se comporte de la même façon.
  Il garde son numéro d'étape : le compteur peut avancer de deux, et une correction commencée reprend au même endroit.
- **Un bloc par réponse** : dans « _Corr », chaque réponse est un seul texte, ou un seul groupe. Un groupe « Réponse … » ou
  « Code … » (code binaire chiffre par chiffre) s'affiche en entier dans le corrigé en grand, ligne par ligne.
- **Corrigé en grand** (bouton « Texte » de la barre, touche **T**) : le texte de l'étape révélée (calque
  « _Corr » ou objets « étape ») est remis en page sur tout l'écran, au plus grand corps qui tient,
  en gardant gras, couleurs et paragraphes. → / ← passent d'une étape à l'autre ; « Tout le corrigé »
  affiche tout le corrigé de la feuille ; Échap ou T revient à la feuille. En double vue, le projecteur
  affiche le même texte, ajusté à sa propre taille.
- **Double vue** (bouton « Projeter » de la barre, ou case « Double vue » de l'espace Présentation) :
  comme OpenBoard, l'ordinateur garde la **vue professeur** et une seconde fenêtre affiche la
  **projection** plein écran (à placer sur le vidéoprojecteur en mode écran étendu ; Chrome / Edge
  l'y envoient automatiquement avec l'autorisation « Gestion des fenêtres »). Tout est synchronisé :
  feuille, étapes, zoom, annotations, tableau. La vue professeur montre le **cadre projeté**, les
  corrigés à venir **en transparence** (invisibles au projecteur) avec la prochaine étape surlignée,
  un chronomètre, et les boutons **Écran noir** (N) et **Figer** (K). Les flèches et Espace
  fonctionnent depuis les deux fenêtres. Autoriser les fenêtres surgissantes pour le site.
- **Repère de fin de cours** (bouton « Repère » de la barre de présentation, touche J) : un clic sur la feuille pose
  une épingle orange datée (« Fin de cours 17/11 ») et une ligne pointillée à l'endroit où la classe s'arrête : c'est la
  fin du cours (feuille, étape et point enregistrés pour la classe). Chaque cours garde son repère : ceux des cours
  précédents restent affichés, plus pâles (« Fin de cours 11/09 », « Fin de cours 15/09 »…). Le reposer pendant le même
  cours déplace celui du cours. Un repère se **glisse** pour le déplacer et, d'un **clic**, s'édite : texte de
  l'étiquette, suppression. Au cours suivant, « Reprendre » rouvre la feuille au dernier repère (vue cadrée dessus) ;
  si la classe a avancé depuis sans repère, il reprend là où elle en était.
- **Avancement de la correction** : pour chaque classe, l'étape affichée de chaque feuille est enregistrée (sur la
  Centrale si FicheStudio y est ouvert) ; en revenant sur une feuille, ses calques de correction déjà montrés à la classe
  réapparaissent.
- **Renvois cliquables, ressource à côté** (FicheStudio et Présentation) : « (aide : ressource 9) », « ressource n°3 », « ressources 9 et 10 »,
  « ressource SEGPA 2 », « ressource évaluation » ou un nom de feuille (« R09 », « E01 ») sont encadrés en bleu (jamais imprimés ni projetés).
  Un clic ouvre la ressource à droite de la feuille, à l'endroit de l'encadré titré « Ressource 9 » quand il existe (R04 contient les
  ressources 8 et 9), sans ses corrigés. Chaque ressource citée sur la feuille a son onglet, à côté de ceux des exercices : on passe de l'un à
  l'autre sans rien perdre de ce qui est fait dans l'exercice. − / + (⌘ ou Ctrl + molette) changent la taille, ⤢ l'affiche en grand. Dans
  l'éditeur, glisser, double-clic et Maj + clic agissent toujours sur le texte du renvoi ; dans Atelier, les étiquettes « R8 » s'ouvrent aussi.
  En présentation, ⤢ met la ressource à la place de la feuille, comme un clic en double vue (seule la feuille est projetée) :
  **↩ Revenir à la correction** (ou →, ←, Échap, R) ramène à l'étape et au zoom d'où l'on venait ; pendant le détour, l'avancement de la
  classe ne bouge pas et 🏁 marque la correction.
- **Mes ateliers, vue de l'année** (affichée d'abord ; « Cartes » pour la vue détaillée) : tous les ateliers d'un niveau à la suite, en
  ligne (**⇆ Année**) ou en colonne (**⇅ Année**), avec les mois, les vacances et la fin de l'année. Le curseur **On en est là** est sur
  le dernier atelier ouvert au calendrier de la classe ; on le glisse sur un autre atelier si besoin. Les ateliers se déplacent à la souris ou
  avec leurs flèches. Le **dernier repère 📍 de correction de chaque classe** est épinglé sur la ligne, graduée en **feuilles distribuées**
  (P1, P2… ; ni synthèse, ni évaluation, ni SEGPA) ; les classes proches partagent une étiquette (« P3 4B C D »). Il est détaillé sous cet atelier (feuille, étape, date, commentaire) ;
  si la correction de la classe suivie est allée plus loin que son calendrier, le curseur la suit. « ↶ Annuler » revient en arrière. Les dates prévues s'enchaînent sur les vrais cours de la classe choisie (« Dates de »), sinon
  à une séance par semaine ; ce qui ne tient pas avant juillet est signalé. C'est une prévision gardée sur ce poste : le calendrier de la
  Centrale et le portail des élèves ne changent pas.
- **Mes ateliers** (1re partie de la barre) : tous les ateliers de 5e et de 4e sur un écran, dans l'ordre de l'année. Chaque
  carte donne les séances, la part papier / PC, les logiciels, la version SEGPA et l'atelier TechnoStudio correspondant ; un
  clic ouvre la vue de l'atelier. **Ordre** : le calendrier d'une classe (ouvert depuis la Centrale ; les ateliers absents sont
  listés à part), sinon **un seul atelier par séquence**, à la suite : l'ordre proposé part du numéro écrit sur les feuilles
  (« AT SEQ 02 ») et marque « ordre à confirmer » quand plusieurs ateliers ont le même. On le change en glissant une carte ou avec
  son menu, les autres se décalent (gardé sur ce poste, le fichier n'est pas modifié). Quand l'accueil de la Centrale est sur
  « Simulées », les **classes simulées** (5SIM, 4SIM, ou les deux côte à côte) sont proposées en haut : chacune a son propre ordre de séquences, à réorganiser
  sans toucher à celui des vraies classes ni au calendrier (« Recopier l'ordre 5e et 4e » y remet celui des vraies classes : leur
  calendrier, ou les séquences ; « Annuler la recopie » revient en arrière). **Ajouter un dossier…** lit tous les `AT_….af` et `.fstudio` qu'il
  contient, sauf les dossiers OLD, SAUVEGARDE, ARCHIVE et ÉLÈVES (mais les
  premiers ateliers de 2025-2026, en PDF, diaporama ou dessin, y sont reconnus par leur nom : `src/ateliers-anciens.json`) ; plusieurs fichiers du même atelier sont réunis, le plus récent
  d'abord. Le dossier est mémorisé (Chrome, Edge) et rien n'est envoyé. Les
  miniatures déjà vues restent affichées sur ce poste, dans tous les navigateurs, même sans rouvrir le dossier. Depuis la Centrale, un seul bouton,
  **⇅ Synchroniser**, va dans les deux sens. Du Mac vers FicheStudio, il relit les dossiers reliés, montre ce
  qui est nouveau, modifié, renommé ou sans fichier, puis applique ce qui reste coché après une seule confirmation. Les ateliers nouveaux sont copiés
  images comprises (photos de plus de 600 Ko réduites à 1 800 px), les anciens PDF, diaporamas et dessins tels quels ; réservé au
  compte enseignant, ils s'ouvrent ensuite sur tout ordinateur sans choisir de dossier. Rien n'est supprimé, et l'avancement des
  classes n'est pas touché. Une fiche retouchée dans FicheStudio est gardée ; si elle a changé aussi dans Affinity, on choisit la version
  (celle de FicheStudio par défaut). Un atelier créé dans FicheStudio n'est ni comparé ni remplacé.
  Les fiches empilées en calques sur une même page deviennent une feuille chacune, pour que la Présentation les montre toutes.
  Une fiche renommée ou déplacée dans Affinity est reconnue à son contenu : sa feuille prend le nouveau nom et sa place.
  La Présentation commence toujours par P01, quel que soit l'ordre des calques : feuilles P, synthèse S, évaluation E, ressources R, puis
  la version SEGPA, et à la fin la fiche pédagogique, la fiche PROF et les copies « -BIS » pour l'impression. Un atelier dont la
  correction est commencée et dont les étapes changeraient est signalé et n'est pas coché. Un fichier renommé reste relié à son
  document, qui garde son nom. La version remplacée reste sur la Centrale (« versions » de la carte : « Remettre la version
  d'avant »). Chrome et Edge refusent de relier le Bureau entier : y choisir les fichiers eux-mêmes. Si le navigateur n'affiche pas sa demande d'accès, une fenêtre propose de choisir le dossier. Avant l'envoi, les cartes viennent d'un répertoire de
  départ (`src/ateliers-base.json` : titres et nombres d'étapes, sans contenu).
  **De FicheStudio vers le Mac** (Chrome, Edge ; seul avec **↓ Vers le Mac**, plus rapide) : les dossiers d'ateliers de 4EME et 5EME sont renommés
  dans l'ordre de l'année des vraies classes (« 03-AT-ReseauImpactNumerique »), et chaque document changé est copié dans une nouvelle version. Dans chaque
  dossier, `VO` garde les fichiers Affinity d'origine, `V1`, `V2`… le document `.fstudio` et ses PDF élève et corrigé ; la plus haute est l'actuelle, et
  `fichestudio.json` note ce qui est déjà copié. La liste est montrée avant, rien n'est écrasé ni supprimé. Un atelier hors de l'ordre garde son nom
  (« XX-AT-… » s'il avait reçu un numéro). Deux ateliers dans un même dossier : il reste à celui dont il porte le nom, l'autre a le sien. Un dossier qui ne peut pas être
  renommé en entier (fichier ouvert dans Affinity, environnement Python) est remis comme avant et signalé. Affinity redemande où sont les images liées d'un dossier renommé.
  Hors de Chrome et Edge, le bouton dit quel navigateur ouvrir. Une page restée ouverte pendant une mise en ligne propose « ↻ Nouvelle version : recharger ».
- **Vue de l'atelier** (« Atelier » dans la barre) : tout l'atelier sur un écran, séance par séance. Pour chaque feuille, sa
  miniature et ses étapes avec leur support : Papier, PC, PC + papier, Tablette ou Matériel. Le support est lu sur les étiquettes
  « ORDI » / « PAPIER » de la charte (les deux sur la même ligne : PC + papier) ; une étape sans étiquette est « Papier »,
  ou « PC + papier » si sa consigne cite un logiciel. On le corrige dans la liste devant l'étape : le choix est enregistré dans le
  document, pas sur la feuille. Quand la feuille indique « Binôme A : minutes 9 à 22 », une frise montre quand chaque binôme
  passe du papier à l'écran. Filtre Papier / PC ; un clic sur une étape ou une miniature ouvre la feuille. Fonctionne avec un
  fichier Affinity (une fiche par calque) comme avec des feuilles séparées.
  Un **menu fixe à gauche** liste les séances et leurs feuilles : un clic y amène, et la feuille affichée y est marquée.
  Un atelier qui a une **version SEGPA** montre deux onglets en haut, « Feuilles de la classe » et « Version SEGPA » : séances, ressources,
  comptes et filtre ne concernent que la version choisie ; les fiches du professeur sont dans les deux.
  **Version numérique…** met un atelier TechnoStudio (liste de la Centrale, ou fichier `.json`) en face des étapes papier de
  même numéro : on voit ce qui est déjà en ligne et ce qui reste à convertir.
- **Espace Présentation** (« Présentation » dans la barre) : document à présenter (onglets ouverts ou
  explorateur de documents), feuilles à projeter, et **classes** (ex. 5eA, 4eB) avec leur niveau.
  L'avancement de la correction est enregistré pour chaque classe et chaque document : barre
  d'avancement par feuille (à faire, en cours, corrigée), « Reprendre » là où la classe s'était
  arrêtée, tableau de toutes les classes, remise à zéro. Le bouton **🏁 Fin de cours** de la présentation
  (touche Fin) marque où la classe s'est arrêtée : la séance est ajoutée à l'**historique des séances** de la
  classe (date, « de … à … »), le drapeau 🏁 apparaît sur la feuille, et « Reprendre » repart du dernier marqueur. F5 présente directement le document affiché.
- **Avec la Centrale** (FicheStudio ouvert depuis le tableau de bord de l'espace enseignant, adresse
  `…/admin/appli.php/fichestudio/`) : les **classes et demi-groupes** de la Centrale remplacent la liste saisie
  à la main (rangés par établissement), le **cours en cours** d'après l'emploi du temps est choisi d'office
  (« ● en cours », sinon « prochain 13:55 »), et l'avancement de la correction est **enregistré sur la Centrale**
  (`api/fichestudio.php`) : il suit d'un ordinateur à l'autre (maison ↔ salle de classe). Pastille
  « ☁ Centrale · enregistré » / « envoi… » / « ⚠ non enregistré » (nouvel essai toutes les 10 s). Ouvert
  ailleurs (GitHub Pages, local), FicheStudio garde ses classes et l'avancement dans le navigateur.
- **Atelier choisi** : l'atelier ouvert (dans Mes ateliers, FicheStudio ou ici) est toujours en tête de Présentation, prêt à
  présenter, même s'il n'est pas dans la liste de la classe. La carte dit s'il est enregistré sur la Centrale, et propose les
  classes de son niveau quand une autre est choisie (la classe n'est jamais changée d'office : l'avancement est noté pour elle).
- **Exercice à côté de la fiche** (bouton « Exercice » des quatre parties, et de la présentation : touche X) : l'écran se partage en
  deux, la fiche à gauche, l'exercice de NetSim, TechnoStudio ou Établi 3D à droite. L'exercice vient de la feuille
  (« NetSim, « Brancher la salle » », « NetSim · e4-14 et e4-15 »), sinon de l'atelier TechnoStudio relié (P03 → feuille P3) ;
  « Autre… » liste tous les exercices de la Centrale, et l'épingle garde celui qui est choisi avec la feuille. Un point vert signale
  une feuille qui a un exercice ; dans Atelier, chaque étape sur PC a son bouton. La séparation se déplace (double-clic : moitié-moitié),
  ↗ ouvre l'exercice dans un onglet. Depuis la Centrale, il s'ouvre avec un élève de test (interrupteur Élève | Enseignant), jamais avec
  un vrai élève ; la liste du panneau choisit lequel, et ce choix est retenu. Ailleurs, en visiteur. En double vue, l'exercice reste sur l'écran de l'enseignant.
- **Exercices sur les applications** (sous les ateliers de la classe) : les ateliers du niveau sans fiche papier, rangés par
  application (NetSim, Établi 3D, TechnoStudio ; une section se replie). Chacun a son visuel, tiré de l'application, et une icône :
  pas commencé, en cours (part = avancement moyen de la classe ou du groupe), terminé par tous. L'avancement vient de la Centrale.
- **Toutes les classes** (bouton sous la barre de Présentation) : un tableau par niveau, tous les ateliers en lignes et les
  classes en colonnes, avec la part des feuilles entièrement corrigées (même calcul que dans la liste des classes) : vert terminé,
  orange commencé, « – » pas commencé, cadre vert pour l'atelier en cours de la classe. Une demi-classe suivie à part a son propre
  pourcentage. Une case ouvre l'atelier avec cette classe. Rien n'est modifié ; seuls les documents déjà commencés sont lus, une
  fois par version. Les classes simulées ne s'affichent que si l'une d'elles est choisie.
- **Ateliers de la classe et accès rapide** (même condition) : choisir une classe affiche **tous ses ateliers**
  (ceux de son calendrier dans l'ordre, celui en cours en vert, puis les autres du niveau et les autres fiches papier),
  avec la miniature de la fiche et l'endroit où la correction s'est arrêtée. Un clic affiche la fiche, ▶ lance la correction ; un atelier sans fiche
  papier est grisé. En haut à gauche, **En cours** montre la classe du cours du moment et son atelier, avec un bouton
  pour reprendre la correction (sinon le prochain cours du jour) ; relu chaque minute. Liste lue par
  `api/fichestudio.php?ateliers`, sans rien modifier ; une Centrale plus ancienne garde l'affichage précédent.
- **Navigation** : la même barre, à la même place, dans les quatre parties : **Mes ateliers › Atelier · FicheStudio ·
  Présentation**. « Mes ateliers » sert à choisir ; les trois autres montrent l'atelier ouvert (vue d'ensemble, modification
  des fiches, classe). La partie affichée est en bleu, un clic passe à n'importe quelle autre, les documents restent ouverts et
  Échap ramène à FicheStudio. L'onglet « Atelier » porte le nom de l'atelier ouvert, dans toutes les parties, ou « Aucun atelier sélectionné ».
  À gauche, depuis la Centrale, **Accueil** :
  dans Présentation, il ramène à la feuille d'appel de la classe. Les outils propres à une partie sont juste sous la barre.
- **Documents de la Centrale** (même condition) : « Enregistrer » (⌘S) range le document ouvert sur la Centrale
  (`.fstudio`, images liées intégrées, dans `data/fichestudio/` du serveur, jamais public) ; « Ouvrir depuis la Centrale… » (menu FicheStudio) le
  rouvre depuis n'importe quel poste, pour projeter un atelier sans avoir le fichier Affinity sur l'ordinateur
  de la salle. L'avancement des classes suit le nom du document.
- **Toujours la dernière version de la Centrale** : un onglet resté ouvert (ou restauré au redémarrage) est comparé à la Centrale au
  démarrage, au changement d'onglet et au retour dans la fenêtre. Plus ancien et non retouché, il est mis à jour tout seul, sur la même
  feuille ; retouché, FicheStudio demande : prendre la version de la Centrale, garder les deux, ou plus tard. « Enregistrer » demande
  avant de remplacer une version plus récente. Jamais pendant une présentation.
- **Évaluations à part** dans Présentation, comme dans Atelier : chaque évaluation a sa partie, avec son nom, ses feuilles et son barème
  (« Évaluation générale · E08 à E11 · sur 40 »), sa case à cocher et son bouton « Présenter cette évaluation ». Une évaluation commence sur la
  feuille qui porte la ligne « Nom : » et la note totale ; les feuilles suivantes (verso, page 2…) en font partie. La présentation ne passe jamais des feuilles de
  la classe à une évaluation, ni d'une évaluation à l'autre.
- **Ressources à part** dans Présentation : ressources, fiches du professeur et copies à imprimer sont dans une dernière partie, hors du déroulé ;
  on peut toujours les présenter seules, ou les ouvrir par les renvois cliquables.
- **Version SEGPA à part** dans Présentation : ses feuilles sont regroupées sous les autres, avec leur propre bouton « Présenter la version
  SEGPA ». La présentation ne passe jamais de l'une à l'autre, et le pourcentage d'une classe ne compte que les feuilles SEGPA qu'elle a commencées.
- **Nouvel atelier depuis la Centrale** : `#nouveau` (bouton « ＋ Ajouter un atelier » de la page Ateliers) ouvre un
  nouveau document « Nouvel atelier » (`#nouveau&nom=…` pour un autre nom) et déplie les modèles de la charte ; marche
  aussi hors de la Centrale.
- **Changer d'atelier depuis l'accueil de la Centrale** : `#ateliers&classe=<cible>&seance=<AAAA-MM-JJ HH:MM>` ouvre « Mes
  ateliers » ; la classe est gardée pour la Présentation. Quand l'accueil est sur « Simulées », la Présentation montre le cours
  simulé du moment et les classes simulées en premier.
- **Lien depuis la feuille de séance de la Centrale** (même condition) :
  `#presenter=<document>&classe=<cible>&seance=<AAAA-MM-JJ HH:MM>&lancer=presentation|correction` ouvre ce document
  de la Centrale (ou son onglet s'il est déjà ouvert), choisit la classe (elle passe avant le cours en cours) et lance
  la présentation : `presentation` sur la feuille où la classe en est, corrigé masqué ; `correction` à l'étape où elle
  s'était arrêtée (et au repère 📍) ; sans avancement, depuis la première feuille. `#classe=<cible>` seul ouvre l'espace
  sur la classe. Marche aussi quand FicheStudio est déjà ouvert dans l'onglet (la présentation en cours est quittée).
  **↩ Feuille d'appel** (barre de présentation) et **Accueil** (espace Présentation) envoie l'avancement puis revient à la feuille de
  séance de la classe sur la Centrale. Ouvert par-dessus l'accueil de la Centrale (bouton « Correction »), il rend la
  main à l'accueil sans recharger aucune page. Le document est gardé par le navigateur et seulement revalidé auprès de
  la Centrale (pas de nouveau téléchargement s'il n'a pas changé).
- **Œil et cadenas** : zones cliquables de 24 px ; appuyer puis glisser sur d'autres lignes masque,
  affiche ou verrouille plusieurs calques d'un coup (une seule annulation).
- **Couleurs en direct** : la page suit le sélecteur de couleur pendant qu'on le fait glisser ;
  un seul niveau d'annulation par réglage.

### Charte graphique des ateliers

La charte ([docs/charte_ateliers.md](docs/charte_ateliers.md)) est intégrée :

- menu **Charte** : consulter la charte, vérifier le document (découpes, types de feuilles, pastilles) ;
- **fichier init** `public/charte.init.json` (lu au démarrage) : variante par défaut, couleurs de la
  charte, couleurs d'étiquette par type de feuille, couleurs des compétences par thème, pastilles de
  niveau, rayons des bandeaux (1re feuille 8 mm, cadre du résumé 1 mm, ressource 1 mm), ligne de découpe. Charte ›
  Préférences permet de le modifier, l'importer ou l'exporter ; les préférences personnelles sont
  gardées dans le navigateur et peuvent mettre à jour les gabarits de la charte du document ;
- **variantes de disposition** (Charte › Variantes) : Classique (1 · 1.1 · 1.1.1), Chapitres
  (« Chapitre I », a), b)… 1.), Grille (A, puis A1, A2… B1, B2…), Mixte (1 · a · i). La variante règle la
  numérotation et le style des titres ; les blocs « titre de niveau 1/2/3 » de la bibliothèque suivent la variante ;
- **Menu FicheStudio** (le nom en haut à gauche) : fichier, export, exemples et charte, sur deux colonnes.
- **FicheStudio › Appliquer la charte à tous les calques** : le modèle de la charte est **copié dans chaque calque de page**
  (groupe verrouillé « Modèle charte · … », sous le contenu), choisi d'après le nom du calque
  (P01 → feuille d'atelier, la 1re ayant le grand en-tête ; R01 → ressource ; S01 → synthèse ;
  E01 → évaluation…). Chaque calque garde ainsi son propre en-tête, modifiable, sans gabarit partagé.
  Les nouvelles feuilles d'un document à la charte reçoivent aussi leur modèle ;
- types de feuille de la charte (fiche péda, prof, atelier, ressource, synthèse, évaluation,
  ressource d'évaluation) avec leur couleur d'étiquette de calque (atelier bleu, ressources orange,
  fiche péda et prof jaune, synthèse violet, évaluation rouge) ; ligne de découpe seulement
  sur les feuilles d'atelier, en pointillés bleus de 12 px à tirets arrondis (éditeur, PDF, Affinity) ;
- bibliothèque « Charte · … » : bande question, cadre « Recopie et réponds », case à compléter,
  case à cocher, lignes de réponse, filet fin, étiquettes ORDI / PAPIER, « À retenir », banque de
  mots, objectif, cadre de ressource, blocs ressources (liseré bleu avec cartouche arrondi du nom :
  pleine largeur, demi-largeur, avec image, avec tableau), bloc définition, barème,
  « → Tourne la page », réponse corrigée ;
- **Modèles** (icône de la barre d'outils) : fenêtre d'aperçus qui regroupe aussi l'ancienne bibliothèque,
  par rubriques (Pages, Titres, Blocs de la charte, Blocs généraux, **Mes blocs** avec « ＋ Sélection » et
  « ＋ Calque actif »), avec filtre. Les 5 modèles
  de page se copient dans le calque actif (celui conseillé pour son nom est entouré) ; les titres de
  la variante et tous les blocs s'insèrent d'un clic. Choix de la **classe** (Document, 6e, 5e, 4e, 3e) :
  avec une classe, les pastilles sont figées sur son numéro et sa couleur ;
- **Tableau** (icône de la barre d'outils) : grille à survoler pour choisir rangées × colonnes, rangée et colonne de
  titre ; **Réglages** : nombre exact de rangées et de colonnes, largeur, hauteur des cases. Le tableau est un dossier de
  calques : une rangée par groupe, chaque case = rectangle + texte ; en-têtes bleu clair, contours bleus. Tableau (ou
  case) sélectionné : la même icône, ou « Régler le tableau… » à droite, ouvre ses réglages : ajout ou retrait d'une
  rangée ou d'une colonne, largeur de chaque colonne, hauteur de chaque rangée ; petite grille à parcourir à la souris pour
  **fusionner** des cases (les textes se suivent dans la case obtenue) ou les **séparer**. Agrandir le
  tableau avec ses poignées change la taille des cases, pas celle du texte ;
- nuancier de la charte sous chaque couleur, et **styles de texte de la charte** (corps, puces,
  titres, étiquettes…, interligne 1,12 et espace après 0,35 × corps).

### Compétences (programme de technologie, cycle 4)

Onglet **Compétences** (extrait de `Prog_Acad_Techno_College_5-4-3.xlsx` par
`tools/referentiel.py` → `src/data/referentiel.json`) : thèmes OST / SFC / CCRI, codes T1C11…T3C31,
attendus par niveau (5e, 4e, 3e) et connaissances, recherche, filtre de niveau. ◉ insère la pastille
de compétence dans la marge, colorée selon le thème (T1 vert, T2 rose, T3 jaune orangé), ≡ insère les attendus en liste à puces ; ✓ marque les
compétences déjà présentes dans le document.

**Compétences des calques** : clic droit sur un calque, un groupe ou un objet › Compétences… (ou
Propriétés › Compétences › Choisir…) ouvre une fenêtre de choix (recherche, niveau, cases à cocher).
Dans le panneau Calques, les compétences s'affichent à droite du nom : points de couleur quand le
panneau est étroit, pastilles avec les codes quand il est assez large (clic sur une pastille = isoler). Dans la vue
création, les pastilles s'affichent dans la marge gauche, à hauteur de l'élément, empilées l'une sous
l'autre (non imprimées) ; clic droit › « Poser les pastilles sur la feuille » en fait des objets
imprimés (groupe « …_Comp »). Dans l'onglet
Compétences, la vue **« Calques par compétence »** regroupe les éléments marqués sous chaque compétence,
avec un bouton « 👁 Isoler » ; dans le référentiel, « 👁 n calques » fait de même : un clic les
**isole** : seuls les calques qui contiennent la compétence sont affichés, en entier (même s'ils
sont masqués dans le document), tous les autres sont cachés ; le panneau Calques ne montre qu'eux et liste les
éléments, toutes feuilles confondues, pour y aller d'un clic. Cycle 4 uniquement : 5e, 4e, 3e.

### Polices dans les PDF

L'export intègre les vraies polices : soit celles de l'ordinateur (Chrome/Edge demandent
l'autorisation une fois), soit des fichiers ajoutés via « Ajouter des polices… »
(ex. `/System/Library/Fonts/Supplemental/Arial Narrow.ttf`). À défaut, Helvetica est utilisée,
avec une largeur ajustée pour que la mise en page ne bouge pas.

### Fidélité avec Affinity

**Images…** (menu FicheStudio, ou bouton « Images… » d'une image sélectionnée) : toutes les images du
document — intégrées, liées au Mac, liées par URL ou par fichier — avec vignette, chemin d'origine,
utilisation (feuille et calque) et état ; filtres (introuvables, liées, intégrées, inutilisées) et
recherche. Par image : Voir (sélection dans la feuille), Relier…, Intégrer. **Relocaliser** : pour les
images cochées (par défaut les introuvables), cherche dans un dossier et ses sous-dossiers un fichier du
même nom — à défaut du même nom avec une autre extension — et y relie l'image ; en local (`npm run dev`)
par un chemin de dossier du Mac (lien durable), sinon par le choix d'un dossier (Chrome / Edge). Si deux
images du document portent le même nom dans deux dossiers (« Image_5.png » de deux ateliers), chacune ne se
relie qu'au fichier de son dossier ; l'autre reste cochée, à chercher ailleurs. Intégrer
les cochées, retirer les inutilisées.

**Réimporter depuis Affinity** (menu FicheStudio) : quand le lecteur .af progresse, un document déjà
ouvert garde l'ancien import (les onglets sont restaurés tels quels au rechargement). Cette commande
relit le .af d'origine (dossier mémorisé à l'import, sinon recherche dans le dossier de l'explorateur de
documents, sinon sélection du fichier) et remplace le contenu venu d'Affinity, en gardant ce qui a été
ajouté dans FicheStudio : calques et éléments créés après l'import, compétences, étapes de correction,
étiquettes, visibilité, gabarits et réglages. ⌘Z annule.

- Images **liées** dans le .af (le fichier ne garde que le chemin de l'original, ou un alias macOS) : en
  local (`npm run dev`), le serveur retrouve l'original — même si le dossier a été déplacé — et convertit
  TIFF / PSD en PNG (sips). Sur le site publié, ces images apparaissent comme liens à relier.
- Formes avec texte (« TxtS ») importées ; mots plus longs que la ligne coupés au bord du cadre et
  espace avant du premier paragraphe ignoré en haut du cadre, comme Affinity.
- Textes penchés (perspective) ou étirés : lettres déformées comme dans Affinity (et rendues telles
  quelles à Affinity par l'export).
- Police absente du poste (Helvetica Neue hors du Mac, Arial Narrow…) : remplacée par une police proche (Arial).
- Texte artistique à l'échelle réelle (groupes × sa propre transformation) ; masques attachés aux
  images et groupes ; alignement vertical des cadres (haut / milieu / bas) ; soulignement ; listes à puces
  (puce + retrait suspendu) ; coins des rectangles selon leur type (aucun, arrondi, coupé).
- Paragraphes : interligne exact, relatif à l'interligne idéal de la police ou relatif au corps, interligne
  propre à certains caractères, retrait de 1re ligne compté depuis le bord du cadre (négatif : retrait
  suspendu, compté depuis le retrait gauche), espace entre deux paragraphes (le plus grand des deux, pas leur
  somme), taquets de tabulation, interlettrage, exposants et indices ; colonnes
  (largeur et gouttière) ; texte qui déborde du cadre masqué ; texte artistique jamais coupé.
- Coupure des lignes : après un trait d'union, un tiret bas ou une barre oblique suivis d'une lettre, jamais au milieu d'un mot fait de plusieurs styles ; l'espace de
  fin de ligne ne décale pas les textes centrés ou à droite ; texte justifié aux espaces resserrés (80 %).
- Traits : extrémités et jointures, pointes de flèche (triangle, triangle à dos courbe, barbelée, chevron, rond, carré,
  barre ; posées sur la corde d'une courbe), épaisseur uniforme même sur une courbe étirée ; flèches (forme) avec longueur et décalage de chaque pointe (à droite, à gauche, double) ;
  plusieurs contours sur un même tracé (trait foncé bordé de blanc) ; tirets équilibrés sur une ligne droite
  (nombre entier de motifs, un demi-tiret à chaque bout).
- Images enregistrées en pixels dans le .af (collées, sans fichier d'origine) ; QR codes redessinés d'après leur adresse.
- Caractères absents de la police (✘, ↻, ①…) : dessinés avec la police de remplacement notée par Affinity, si le
  poste l'a, sinon avec une autre police qui contient le signe. Police de code absente (Menlo sous Windows) : remplacée par une police à chasse fixe.

La composition du texte reprend celle d'Affinity (mesures faites dans Affinity 3.3) : capitales
alignées sur le haut du cadre, interligne idéal de la police × interligne relatif, retraits,
tabulations, espaces avant/après, crénage autour des espaces.

## Retour vers Affinity

« Fichier › Exporter pour Affinity » télécharge `nom.affinity.js`. Exécuté dans Affinity
(panneau Scripts, ou par Claude via la passerelle Affinity), il crée un **nouveau document
.af natif** : calques, formes, courbes, textes riches, images et masques sont recréés avec
les objets d'Affinity, puis Fichier › Enregistrer sous… Les rectangles à coins arrondis
arrivent en courbes (le SDK d'Affinity ignore les rayons de coins à la création). Repris aussi : taille de chaque
feuille, dégradés, pointes de flèche, soulignement, interlettrage, interligne propre à un mot, texte artistique,
texte qui déborde masqué, calques verrouillés. Un objet réduit à un point est ignoré. Le SDK ne sait pas poser de taquets de tabulation : une tabulation
devient une espace de la largeur exacte. Une image liée introuvable
laisse un aplat gris nommé « Image manquante : … » et n'empêche plus l'export.

## Organisation

| Fichier | Rôle |
|---|---|
| `src/model.ts` | modèle de document (unités : px à la résolution du document) |
| `src/render.ts`, `src/textlayout.ts` | rendu SVG, composition du texte avec les métriques réelles des polices |
| `src/canvas.ts` | canevas : vue, sélection, poignées, outils, magnétisme |
| `src/ops.ts` | opérations d'édition (transformations, groupes, alignement…) |
| `src/textedit.ts` | édition de texte riche en place |
| `src/panels.ts` | panneaux pages, calques, propriétés, données |
| `src/templates.ts` | variables et CSV |
| `src/io/afread.ts`, `src/io/afimport.ts` | lecture du format Affinity (voir `../AF_Format/FORMAT.md`) |
| `src/io/affinityExport.ts` | génération du script de reconstruction Affinity |
| `src/io/export.ts` | PDF, SVG, format natif |

## Limites actuelles

- Opérations booléennes (union, soustraction…) non disponibles.
- Dégradés : orientation simplifiée à l'import d'un .af.
- Polices `.ttc` (collections) non prises en charge à l'import de polices : utiliser les `.ttf`/`.otf`.
- Calques de pixels peints, calques de réglage et effets Affinity ne sont pas importés
  (signalés dans la barre d'état).
- Le texte suit les polices installées sur l'ordinateur qui affiche ou imprime.

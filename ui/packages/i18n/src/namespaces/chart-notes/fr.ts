/**
 * Français (fr) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/fr.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const fr = { … }` and `export default fr`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const fr = {
  chartNotes: {
    noType: "Ce graphique n’indique aucun type de graphique : rien n’a été dessiné.",
    unknownType: "Le type de graphique « {{type}} » n’existe pas dans la spécification : rien n’a été dessiné.",
    tabularType: "Le type de graphique « {{type}} » est tabulaire. Affichez-le avec les composants data-table / pivot ; un bloc graphique dessine des séries.",
    xAxisAcross: "{{key}} vaut {{position}}, mais l’axe x de ce graphique est horizontal et se place donc en haut ou en bas. Il est dessiné en bas.",
    xAxisDown: "{{key}} vaut {{position}}, mais les catégories de ce graphique se succèdent de haut en bas et l’axe x se place donc à gauche ou à droite. Il est dessiné à gauche.",
    yAxisUpLeft: "{{key}} vaut {{position}}, mais les axes de valeurs de ce graphique sont verticaux et se placent donc à gauche ou à droite. Celui-ci est dessiné à gauche.",
    yAxisUpRight: "{{key}} vaut {{position}}, mais les axes de valeurs de ce graphique sont verticaux et se placent donc à gauche ou à droite. Celui-ci est dessiné à droite.",
    yAxisAcrossBottom: "{{key}} vaut {{position}}, mais les axes de valeurs de ce graphique sont horizontaux et se placent donc en bas ou en haut. Celui-ci est dessiné en bas.",
    yAxisAcrossTop: "{{key}} vaut {{position}}, mais les axes de valeurs de ce graphique sont horizontaux et se placent donc en bas ou en haut. Celui-ci est dessiné en haut.",
    yAxisTakenLeft: "{{key}} vaut {{position}}, mais {{first}} est déjà à droite : cet axe est donc dessiné à gauche.",
    yAxisTakenRight: "{{key}} vaut {{position}}, mais {{first}} est déjà à gauche : cet axe est donc dessiné à droite.",
    yAxisTakenBottom: "{{key}} vaut {{position}}, mais {{first}} est déjà en haut : cet axe est donc dessiné en bas.",
    yAxisTakenTop: "{{key}} vaut {{position}}, mais {{first}} est déjà en bas : cet axe est donc dessiné en haut.",
    yAxisUndrawnOne: "{{entry}} n’est pas dessiné : ce graphique dessine un seul axe de valeurs, {{axis}}.",
    yAxisUndrawnUp: "{{entry}} n’est pas dessiné : ce graphique dessine au plus deux axes de valeurs, un de chaque côté.",
    yAxisUndrawnAcross: "{{entry}} n’est pas dessiné : ce graphique dessine au plus deux axes de valeurs, un en bas et un en haut.",
    undrawnFieldRight: "Lorsque le graphique ne déclare ni {{series}} ni {{categories}}, le champ {{field}} est tracé selon l’axe de droite, {{axis}}.",
    undrawnFieldTop: "Lorsque le graphique ne déclare ni {{series}} ni {{categories}}, le champ {{field}} est tracé selon l’axe du haut, {{axis}}.",
    noCategoryField: "Ce graphique ne peut pas tracer son axe de catégories : aucune ligne n’a de champ {{field}}.",
    noSeriesDeclared: "Ce graphique ne peut tracer aucune série : aucune n’a été déclarée pour son axe {{axis}}.",
    noSeriesReached: "Ce graphique ne peut tracer aucune série : aucune mesure ni aucun groupe n’a atteint son axe {{axis}}.",
    noSeriesField: "Ce graphique ne peut pas tracer ses séries : aucune ligne n’a de champ {{fields}}.",
    noScaleOneRow: "Ce graphique n’a pas d’échelle pour dessiner : sa seule ligne n’a pas de valeur numérique pour {{fields}}.",
    noScaleRows: "Ce graphique n’a pas d’échelle pour dessiner : aucune des {{total}} lignes n’a de valeur numérique pour {{fields}}.",
    or: "ou",
    nothingToSize: "Ce graphique n’a rien à dimensionner : aucune ligne n’a de {{fields}} supérieur à zéro.",
    unsizedRows: "{{count}} lignes sur {{total}} n’ont pas de {{field}} supérieur à zéro. Ce graphique donne à chaque ligne une taille selon sa valeur : ces lignes ne sont donc pas dessinées à l’échelle.",
    unsizedRows_one: "{{count}} ligne sur {{total}} n’a pas de {{field}} supérieur à zéro. Ce graphique donne à chaque ligne une taille selon sa valeur : cette ligne n’est donc pas dessinée à l’échelle.",
    unsizedRows_many: "{{count}} de lignes sur {{total}} n’ont pas de {{field}} supérieur à zéro. Ce graphique donne à chaque ligne une taille selon sa valeur : ces lignes ne sont donc pas dessinées à l’échelle.",
    unsizedRows_other: "{{count}} lignes sur {{total}} n’ont pas de {{field}} supérieur à zéro. Ce graphique donne à chaque ligne une taille selon sa valeur : ces lignes ne sont donc pas dessinées à l’échelle.",
    nothingToFlow: "Ce graphique n’a aucun flux à dessiner : aucune ligne n’a de {{fields}} supérieur à zéro.",
    onePieSeries: "Un graphique en secteurs dessine une seule série, et celui-ci en contient {{total}} : {{series}}. Dessiner seulement la première masquerait les autres, donc aucune n’est dessinée.",
    oneDonutSeries: "Un graphique en anneau dessine une seule série, et celui-ci en contient {{total}} : {{series}}. Dessiner seulement la première masquerait les autres, donc aucune n’est dessinée.",
    oneFunnelSeries: "Un graphique en entonnoir dessine une seule série, et celui-ci en contient {{total}} : {{series}}. Dessiner seulement la première masquerait les autres, donc aucune n’est dessinée.",
    nothingToPlace: "Ce graphique n’a aucun point à placer : aucune ligne ne contient un nombre à la fois pour {{x}} et pour {{y}}.",
    unplottedPoints: "Dans {{count}} lignes sur {{total}}, il manque un nombre pour {{x}} ou pour {{y}}. Ce graphique dessine selon la position : ces points ne sont donc pas dessinés.",
    unplottedPoints_one: "Dans {{count}} ligne sur {{total}}, il manque un nombre pour {{x}} ou pour {{y}}. Ce graphique dessine selon la position : ce point n’est donc pas dessiné.",
    unplottedPoints_many: "Dans {{count}} de lignes sur {{total}}, il manque un nombre pour {{x}} ou pour {{y}}. Ce graphique dessine selon la position : ces points ne sont donc pas dessinés.",
    unplottedPoints_other: "Dans {{count}} lignes sur {{total}}, il manque un nombre pour {{x}} ou pour {{y}}. Ce graphique dessine selon la position : ces points ne sont donc pas dessinés.",
  },
};

export default fr;

/**
 * Français (fr) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/fr.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const fr = { … }` and `export default fr`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const fr = {
  grid: {
    range: {
      stateTitle: 'Modifier {{fields}} sur {{count}} enregistrements ?',
      stateTitle_one: 'Modifier {{fields}} sur {{count}} enregistrement ?',
      stateTitle_many: 'Modifier {{fields}} sur {{count}} enregistrements ?',
      stateTitle_other: 'Modifier {{fields}} sur {{count}} enregistrements ?',
      stateTo: '{{fields}} devient {{to}}. L\'enregistrement peut déclencher des automatisations associées. Si vous annulez, rien ne change.',
      stateEach: '{{fields}} prend les valeurs collées. L\'enregistrement peut déclencher des automatisations associées. Si vous annulez, rien ne change.',
      changed: '{{count}} enregistrements modifiés',
      changed_one: '{{count}} enregistrement modifié',
      changed_many: '{{count}} enregistrements modifiés',
      changed_other: '{{count}} enregistrements modifiés',
      changedSome: 'Enregistrements modifiés : {{count}}. Cellules inchangées : {{left}}.',
      nothing: 'Rien n\'a été modifié',
      reasonCells: '{{reason}} (cellules : {{count}})',
      reasonRecords: '{{reason}} (enregistrements : {{count}})',
      moreReasons: 'Les autres raisons figurent sur les cellules marquées.',
      readOnlyColumns: 'Lecture seule, inchangé : {{fields}}',
      outside: 'Les cellules copiées qui dépassent de la liste ont été ignorées (lignes : {{rows}}, colonnes : {{columns}})',
      view: 'Voir',
      changedMeanwhile: 'Quelqu\'un vient de modifier cet enregistrement, il n\'a donc pas été écrasé.',
      notKnown: 'Aucune réponse reçue pour cet enregistrement. Actualisez la liste pour vérifier s\'il a été enregistré.',
      keptByServer: 'Le système a gardé l\'ancienne valeur.',
      needsFields: 'Remplissez d\'abord {{fields}}.',
      referenceText: 'Seules les cellules copiées depuis une liste peuvent être collées ici. Un nom seul peut correspondre à plusieurs enregistrements.',
      takesNumber: 'Cette colonne attend un nombre, par exemple 2300.50.',
      takesPercent: 'Cette colonne attend un pourcentage, par exemple 25%.',
      takesDate: 'Cette colonne attend une date commençant par l’année, par exemple 2027-01-07.',
      takesDateTime: 'Cette colonne attend une date et une heure commençant par l’année, par exemple 2027-01-07 09:30.',
      takesTime: 'Cette colonne attend une heure, par exemple 09:30.',
      takesChoice: 'Cette colonne n’a aucune option de ce nom.',
      takesYesNo: 'Cette colonne attend oui ou non.',
      undoneSome: 'Enregistrements rétablis : {{count}}. Non rétablis : {{left}}.',
      selectedMissing: "{{count}} des {{total}} enregistrements sélectionnés n’existent plus, ou vous n’y avez pas accès.",
      selectedMissing_one: "{{count}} des {{total}} enregistrements sélectionnés n’existe plus, ou vous n’y avez pas accès.",
      selectedMissing_many: "{{count}} des {{total}} enregistrements sélectionnés n’existent plus, ou vous n’y avez pas accès.",
      selectedMissing_other: "{{count}} des {{total}} enregistrements sélectionnés n’existent plus, ou vous n’y avez pas accès.",
      resultWaiting: ' · En attente {{count}}',
      waitingRecords: 'Le flux n’est pas encore terminé pour ces enregistrements. Il est en attente et reprendra à la fin de l’attente :',
    },
  },
};

export default fr;

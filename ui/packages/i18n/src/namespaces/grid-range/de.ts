/**
 * Deutsch (de) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/de.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const de = { … }` and `export default de`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const de = {
  grid: {
    range: {
      stateTitle: '{{fields}} bei {{count}} Datensätzen ändern?',
      stateTitle_one: '{{fields}} bei {{count}} Datensatz ändern?',
      stateTitle_other: '{{fields}} bei {{count}} Datensätzen ändern?',
      stateTo: '{{fields}} wird auf {{to}} geändert. Das Speichern kann zugehörige Automatisierungen auslösen. Beim Abbrechen ändert sich nichts.',
      stateEach: '{{fields}} wird auf die eingefügten Werte geändert. Das Speichern kann zugehörige Automatisierungen auslösen. Beim Abbrechen ändert sich nichts.',
      changed: '{{count}} Datensätze geändert',
      changed_one: '{{count}} Datensatz geändert',
      changed_other: '{{count}} Datensätze geändert',
      changedSome: 'Geänderte Datensätze: {{count}}. Unveränderte Zellen: {{left}}.',
      nothing: 'Es wurde nichts geändert',
      reasonCells: '{{reason}} (Zellen: {{count}})',
      reasonRecords: '{{reason}} (Datensätze: {{count}})',
      moreReasons: 'Weitere Gründe stehen an den markierten Zellen.',
      readOnlyColumns: 'Schreibgeschützt, nicht geändert: {{fields}}',
      outside: 'Kopierte Zellen, die nicht in die Liste passen, wurden ausgelassen (Zeilen: {{rows}}, Spalten: {{columns}})',
      view: 'Anzeigen',
      changedMeanwhile: 'Jemand anderes hat diesen Datensatz gerade geändert. Er wurde nicht überschrieben.',
      notKnown: 'Für diesen Datensatz kam keine Antwort. Aktualisieren Sie die Liste, um zu sehen, ob er gespeichert wurde.',
      keptByServer: 'Das System hat den alten Wert behalten.',
      needsFields: 'Füllen Sie zuerst {{fields}} aus.',
      referenceText: 'Hier lassen sich nur aus einer Liste kopierte Zellen einfügen. Ein Name allein kann zu mehreren Datensätzen passen.',
      takesNumber: 'Diese Spalte erwartet eine Zahl, z. B. 2300.50.',
      takesPercent: 'Diese Spalte erwartet einen Prozentwert, z. B. 25%.',
      takesDate: 'Diese Spalte erwartet ein Datum mit dem Jahr zuerst, z. B. 2027-01-07.',
      takesDateTime: 'Diese Spalte erwartet Datum und Uhrzeit mit dem Jahr zuerst, z. B. 2027-01-07 09:30.',
      takesTime: 'Diese Spalte erwartet eine Uhrzeit, z. B. 09:30.',
      takesChoice: 'Diese Spalte hat keine Option mit diesem Namen.',
      takesYesNo: 'Diese Spalte erwartet Ja oder Nein.',
      undoneSome: 'Rückgängig gemachte Datensätze: {{count}}. Nicht rückgängig gemacht: {{left}}.',
      selectedMissing: '{{count}} der {{total}} ausgewählten Datensätze existieren nicht mehr, oder Sie haben keinen Zugriff darauf.',
      selectedMissing_one: '{{count}} der {{total}} ausgewählten Datensätze existiert nicht mehr, oder Sie haben keinen Zugriff darauf.',
      selectedMissing_other: '{{count}} der {{total}} ausgewählten Datensätze existieren nicht mehr, oder Sie haben keinen Zugriff darauf.',
      resultWaiting: ' · Wartend {{count}}',
      waitingRecords: 'Der Flow ist für diese Datensätze noch nicht abgeschlossen. Er wartet und läuft nach dem Ende der Wartezeit weiter:',
    },
  },
};

export default de;

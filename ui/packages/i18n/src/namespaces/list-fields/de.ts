/**
 * Deutsch (de) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/de.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const de = { … }` and `export default de`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const de = {
  list: {
    newField: {
      entry: 'Neues Feld',
      forEveryone: 'Für alle',
      mark: 'Nicht gespeichert',
      separator: ', ',
      result: 'Neues Feld: {{fields}}',
      unsaved: 'Nicht gespeichert: neues Feld {{fields}}. Nach dem Speichern sehen es alle.',
      unsavedOwn: 'Die Spalte kommt in Ihre eigene Ansicht {{view}}.',
      saved: 'Gespeichert. Das Feld {{fields}} ist jetzt für alle da.',
      savedOffRecordPage: 'Gespeichert. Das Feld {{fields}} ist jetzt für alle da. Die Datensatzseite hat ein eigenes Design: Fügen Sie das Feld dort gesondert hinzu.',
      takenSince: 'Das Objekt hat inzwischen ein Feld namens „{{name}}“. Es wurde nicht überschrieben.',
      ownViewGone: 'Ihre Ansicht „{{view}}“ gibt es nicht mehr, daher wurde die Spalte nicht hinzugefügt.',
      name: 'Name',
      description: 'Beschreibung (optional)',
      descriptionPlaceholder: 'Was in dieses Feld gehört',
      type: 'Typ',
      options: 'Optionen',
      optionName: 'Name der Option',
      optionColor: 'Farbe von {{name}}',
      addOption: 'Option hinzufügen',
      removeOption: '{{name}} entfernen',
      moveOption: '{{name}} verschieben',
      add: 'Hinzufügen',
      needsName: 'Geben Sie einen Namen ein.',
      needsOption: 'Fügen Sie mindestens eine Option hinzu.',
      optionTwice: 'Zwei Optionen heißen „{{name}}“.',
      exists: 'Diese Liste zeigt bereits ein Feld namens „{{name}}“. Wählen Sie einen anderen Namen.',
      existsHidden: 'Es gibt bereits ein Feld namens „{{name}}“. Diese Liste zeigt es nicht.',
      show: 'In dieser Liste anzeigen',
      systemName: 'Name im System',
      systemNameHint: 'Nur Kleinbuchstaben a bis z, Ziffern und _. Später nicht änderbar.',
      systemNameTaken: 'Ein anderes Feld hat bereits diesen Systemnamen.',
      moreTypes: 'Sie brauchen eine Verknüpfung mit anderen Datensätzen oder einen anderen Typ?',
      openSettings: 'In den Objekteinstellungen anlegen',
      ownView: 'Sie haben Ihre eigene Ansicht geöffnet. Das Feld bekommen alle, die Spalte kommt in Ihre Ansicht.',
      checking: 'Es wird geprüft, ob diese Ansicht geändert werden kann…',
      objectNotWritable: 'Das Paket dieses Objekts kann nicht geändert werden, daher lässt sich hier kein Feld anlegen.',
      objectPendingDraft: 'Dieses Objekt hat unveröffentlichte Änderungen in App Studio. Veröffentlichen oder verwerfen Sie sie dort und legen Sie dann hier das Feld an.',
      types: {
        text: 'Text',
        textarea: 'Langer Text',
        number: 'Zahl',
        currency: 'Währung',
        percent: 'Prozent',
        date: 'Datum',
        datetime: 'Datum und Uhrzeit',
        boolean: 'Kontrollkästchen',
        select: 'Einfachauswahl',
        multiselect: 'Mehrfachauswahl',
        user: 'Person',
        email: 'E-Mail',
        phone: 'Telefon',
        url: 'Link',
      },
      colors: {
        gray: 'Grau',
        red: 'Rot',
        orange: 'Orange',
        yellow: 'Gelb',
        green: 'Grün',
        blue: 'Blau',
        indigo: 'Indigo',
        purple: 'Lila',
        pink: 'Rosa',
      },
    },
  },
};

export default de;

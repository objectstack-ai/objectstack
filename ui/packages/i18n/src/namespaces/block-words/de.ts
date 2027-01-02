/**
 * Deutsch (de) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/de.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const de = { … }` and `export default de`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const de = {
  chatWords: {
    responding: 'Der Assistent antwortet',
    receiving: 'Empfang vom Server',
    elapsed: '{{state}} · {{elapsed}} vergangen',
    quiet: '{{state}} ({{seconds}} s ohne Antwort) · {{elapsed}} vergangen',
    sourcesUsed: '{{count}} Quellen verwendet',
    sourcesUsed_one: '{{count}} Quelle verwendet',
    sourcesUsed_other: '{{count}} Quellen verwendet',
    parameters: 'Parameter',
    notSentInPreview: 'Nachrichten werden nur auf der echten Seite gesendet, nicht in dieser Vorschau.',
    notSentInDesignMode: 'Im Designmodus werden keine Nachrichten gesendet.',
    decision: {
      submitting: 'Entscheidung wird gesendet…',
      approving: 'Genehmigung wird gesendet…',
      rejecting: 'Ablehnung wird gesendet…',
      executed: 'Genehmigt, die Aktion wurde ausgeführt.',
      rejected: 'Abgelehnt.',
      rejectedReason: 'Abgelehnt: {{reason}}',
      executionFailed: 'Die Aktion wurde genehmigt, aber die Ausführung ist fehlgeschlagen.',
      approvalFailed: 'Genehmigung fehlgeschlagen: HTTP {{status}}',
      rejectionFailed: 'Ablehnung fehlgeschlagen: HTTP {{status}}',
      unexpectedStatus: 'Der Server hat mit einem unerwarteten Status geantwortet: {{status}}. Prüfen Sie den Vorgang, bevor Sie erneut entscheiden.',
      noPendingAction: 'Zu diesem Aufruf wartet keine Aktion auf eine Entscheidung.',
      failed: 'Entscheidung fehlgeschlagen.',
    },
  },
  appPages: {
    titlePlaceholder: 'Meine Anwendung',
    logoAlt: 'App-Logo',
    created: 'Anwendung „{{title}}“ wurde erstellt',
    createFailed: 'Anwendung konnte nicht erstellt werden',
    nameTaken: 'Eine Anwendung mit der Kennung „{{name}}“ ist bereits vorhanden. Öffnen Sie sie, oder wählen Sie eine andere Kennung.',
    updated: 'Anwendung „{{title}}“ wurde aktualisiert',
    updateFailed: 'Anwendung konnte nicht aktualisiert werden',
    draftSaved: 'Entwurf gespeichert',
    notFound: 'Anwendung „{{name}}“ wurde nicht gefunden.',
    unreadable: 'Anwendung „{{name}}“ konnte nicht zum Bearbeiten gelesen werden.',
    unreadableReason: 'Anwendung „{{name}}“ konnte nicht zum Bearbeiten gelesen werden: {{reason}}',
  },
  embeddableForm: {
    requiredHint: '* Pflichtfeld',
    secureNotice: 'Ihre Angaben werden sicher übertragen und nur zur Beantwortung Ihrer Anfrage verwendet.',
    submitAnother: 'Weitere Antwort senden',
    consentLabel: 'Ich stimme der Datenschutzerklärung zu.',
    privacyPolicy: 'Datenschutzerklärung',
    consentRequired: 'Bitte stimmen Sie der Datenschutzerklärung zu, um fortzufahren.',
    rateLimited: 'Bitte nehmen Sie sich einen Moment Zeit, Ihre Antworten vor dem Absenden zu prüfen.',
    submitFailed: 'Das Formular konnte nicht gesendet werden. Bitte versuchen Sie es erneut.',
  },
  attachmentVersions: {
    nowVersion: "{{name}}, derzeit Version {{version}}",
    changeFile: "Andere Datei wählen",
    note: "Was wurde geändert",
    noteOptional: "(optional)",
    uploadHint: "Dies wird Version {{next}}. Version {{version}} bleibt erhalten und kann jederzeit wiederhergestellt werden.",
    current: "Aktuell",
    noNote: "Keine Notiz",
    version: "Version",
    uploader: "Hochgeladen von",
    time: "Zeit",
    size: "Größe",
    download: "Version {{version}} herunterladen",
    restore: "Wiederherstellen",
    restoreLabel: "Version {{version}} wiederherstellen",
    restoreTitle: "Version {{version}} wiederherstellen?",
    restoreConfirm: "Der Inhalt von Version {{version}} wird zur neuen Version {{next}}, die beim Öffnen des Anhangs angezeigt wird. Version {{current}} bleibt im Verlauf.",
    restoredNote: "Wiederhergestellt aus Version {{version}}",
    limit: "Es werden bis zu 100 Versionen aufbewahrt. Danach werden die ältesten zuerst entfernt.",
    loadFailed: "Der Versionsverlauf konnte nicht geladen werden.",
    moved: "Jemand hat diesen Anhang zuerst aktualisiert, daher wurde nichts wiederhergestellt. Die Liste zeigt jetzt die neuesten Versionen.",
    changedBy: "Während Sie hochgeladen haben, hat {{name}} Version {{version}} hinzugefügt ({{time}}). Ihre Datei ist hochgeladen, wird aber noch nicht verwendet.",
    changedAt: "Während Sie hochgeladen haben, wurde Version {{version}} hinzugefügt ({{time}}). Ihre Datei ist hochgeladen, wird aber noch nicht verwendet.",
    view: "Version {{version}} ansehen",
    uploadAs: "Als Version {{version}} hochladen",
    notLatest: "Sie sehen Version {{version}}, nicht die neueste.",
    viewLatest: "Neueste ansehen",
    keepBoth: "Beide behalten",
    keepBothHint: "Wird als eigener Anhang gespeichert",
    asVersion: "Als neue Version hochladen",
    asVersionHint: "Wird Version {{version}}; die alte Version bleibt erhalten",
    sameName: "{{count}} Dateien heißen wie ein vorhandener Anhang",
    sameName_one: "{{count}} Datei heißt wie ein vorhandener Anhang",
    sameName_other: "{{count}} Dateien heißen wie ein vorhandener Anhang",
  },
  recordReadBasis: {
    approvalStep: "Dieser Datensatz ist für Sie nur geöffnet, solange Ihre Genehmigung aussteht. Sie können ihn lesen und entscheiden.",
  },
  navUnknownName: {
    reason: "Dieser Menüpunkt lässt sich nicht öffnen: Seine Einstellungen verwenden „{{name}}“, das nicht existiert. Bitten Sie einen Administrator, das zu korrigieren.",
  },
  delegationSaveQuestion: {
    title: "Ohne Enddatum speichern?",
    now: "Ab jetzt geht jede neue Genehmigung, die {{delegator}} persönlich zugewiesen ist, an {{delegate}}, bis Sie diese Vertretung beenden.",
    from: "Ab {{start}} geht jede neue Genehmigung, die {{delegator}} persönlich zugewiesen ist, an {{delegate}}, bis Sie diese Vertretung beenden.",
    nowUnnamed: "Ab jetzt geht jede neue Genehmigung, die Ihnen persönlich zugewiesen ist, an die gewählte Vertretung, bis Sie diese Vertretung beenden.",
    fromUnnamed: "Ab {{start}} geht jede neue Genehmigung, die Ihnen persönlich zugewiesen ist, an die gewählte Vertretung, bis Sie diese Vertretung beenden.",
    several: "Diese Vertretungen haben dann kein Enddatum. Neue Genehmigungen, die Ihnen persönlich zugewiesen sind, gehen an die gewählten Vertretungen, bis Sie diese beenden.",
    save: "Ohne Enddatum speichern",
    setEnd: "Enddatum festlegen",
  },
};

export default de;

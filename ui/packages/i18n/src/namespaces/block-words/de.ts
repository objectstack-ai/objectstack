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
};

export default de;

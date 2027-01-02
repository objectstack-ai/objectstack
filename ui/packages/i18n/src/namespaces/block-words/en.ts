/**
 * English (en) — the lazy `block-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/en.ts`, holding only
 * the `chatWords`, `appPages` and `embeddableForm` groups, which `./index.ts`
 * deep-merges into an i18next instance when one of their blocks is on the
 * page. `./index.ts` says what the namespace is, why it is lazy, and which
 * gates read this file.
 *
 * ⛔ Keep the declaration `const en = { … }` and `export default en`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const en = {
  chatWords: {
    // What the assistant panel says around a turn: the line under a running
    // one, a tool card's payload heading, how many sources an answer used.
    // `{{state}}` is a status label the panel already has in the page's
    // language, `{{elapsed}}` a clock such as 1:05.
    responding: 'Assistant is responding',
    receiving: 'Receiving from server',
    elapsed: '{{state}} · {{elapsed}} elapsed',
    quiet: '{{state}} ({{seconds}}s with no response) · {{elapsed}} elapsed',
    sourcesUsed: 'Used {{count}} sources',
    sourcesUsed_one: 'Used {{count}} source',
    sourcesUsed_other: 'Used {{count}} sources',
    parameters: 'Parameters',
    // Over a chat block in a preview of its page or in the app's Design mode, where it sends nothing.
    notSentInPreview: 'Messages are sent only on the real page, not in this preview.',
    notSentInDesignMode: 'Messages aren’t sent in Design mode.',
    decision: {
      // The line a person's decision on a waiting action draws. `{{reason}}`
      // is what they typed; `{{status}}` an HTTP status or the server's word.
      submitting: 'Submitting decision…',
      approving: 'Approving…',
      rejecting: 'Rejecting…',
      executed: 'Approved — action executed.',
      rejected: 'Rejected.',
      rejectedReason: 'Rejected: {{reason}}',
      executionFailed: 'Action approved but execution failed.',
      approvalFailed: 'Approval failed: HTTP {{status}}',
      rejectionFailed: 'Rejection failed: HTTP {{status}}',
      unexpectedStatus: 'The server answered an unexpected status: {{status}}. Check the item before deciding again.',
      noPendingAction: 'This call has no action waiting for a decision.',
      failed: 'Decision failed.',
    },
  },
  appPages: {
    // The create and edit app pages around the wizard. `{{reason}}` is the
    // server's own message.
    titlePlaceholder: 'My Application',
    logoAlt: 'App logo',
    created: 'Application "{{title}}" created successfully',
    createFailed: 'Failed to create application',
    nameTaken: 'An application with the identifier “{{name}}” already exists. Open it, or choose another identifier.',
    updated: 'Application "{{title}}" updated successfully',
    updateFailed: 'Failed to update application',
    draftSaved: 'Draft saved',
    notFound: 'Application "{{name}}" not found.',
    unreadable: 'Application "{{name}}" could not be read for editing.',
    unreadableReason: 'Application "{{name}}" could not be read for editing: {{reason}}',
  },
  embeddableForm: {
    // What the embeddable form says around its fields when its author wrote no
    // `texts` of their own. Submit, thank-you and redirect are `publicForm.*`.
    requiredHint: '* Required field',
    secureNotice: 'Your information is transmitted securely and only used to respond to your request.',
    submitAnother: 'Submit Another Response',
    consentLabel: 'I agree to the privacy policy.',
    privacyPolicy: 'Privacy policy',
    consentRequired: 'Please accept the privacy policy to continue.',
    rateLimited: 'Please take a moment to review your answers before submitting.',
    submitFailed: 'Failed to submit form. Please try again.',
  },
  attachmentVersions: {
    nowVersion: '{{name}}, now version {{version}}',
    changeFile: 'Choose another file',
    note: 'What changed',
    noteOptional: '(optional)',
    uploadHint: 'This becomes version {{next}}. Version {{version}} is kept, and you can restore it at any time.',
    current: 'Current',
    noNote: 'No note',
    version: 'Version',
    uploader: 'Uploaded by',
    time: 'Time',
    size: 'Size',
    download: 'Download version {{version}}',
    restore: 'Restore',
    restoreLabel: 'Restore version {{version}}',
    restoreTitle: 'Restore version {{version}}?',
    restoreConfirm: 'The content of version {{version}} becomes the new version {{next}}, which is what people see when they open the attachment. Version {{current}} stays in the history.',
    restoredNote: 'Restored from version {{version}}',
    limit: 'Up to 100 versions are kept. After that, the oldest are removed first.',
    loadFailed: 'The version history could not be loaded.',
    moved: 'Someone updated this attachment first, so nothing was restored. The list now shows the latest versions.',
    changedBy: 'While you were uploading, {{name}} added version {{version}} ({{time}}). Your file is uploaded but not in use yet.',
    changedAt: 'While you were uploading, version {{version}} was added ({{time}}). Your file is uploaded but not in use yet.',
    view: 'View version {{version}}',
    uploadAs: 'Upload as version {{version}}',
    notLatest: 'You are viewing version {{version}}, not the latest.',
    viewLatest: 'View the latest',
    keepBoth: 'Keep both',
    keepBothHint: 'Saved as a separate attachment',
    asVersion: 'Upload as a new version',
    asVersionHint: 'Becomes version {{version}}; the old version is kept',
    sameName: '{{count}} files have the same name as an attachment',
    sameName_one: '{{count}} file has the same name as an attachment',
    sameName_other: '{{count}} files have the same name as an attachment',
  },
  recordReadBasis: {
    // The line under a record's header where only a pending approval step opens it to its reader.
    approvalStep: 'This record is open to you only while your approval is pending. You can read it and decide.',
  },
  navUnknownName: {
    // Why a menu entry is greyed: `{{name}}` is the name in its settings that nothing answers to.
    reason: "This menu item can't be opened: its settings use “{{name}}”, which doesn't exist. Ask an administrator to fix it.",
  },
  delegationSaveQuestion: {
    // Before an approval delegation is saved with no end date. `{{delegator}}` and `{{delegate}}` are people's names, `{{start}}` a date and time.
    title: 'Save without an end date?',
    now: 'From now on, every new approval assigned to {{delegator}} personally goes to {{delegate}}, until you end this delegation.',
    from: 'From {{start}}, every new approval assigned to {{delegator}} personally goes to {{delegate}}, until you end this delegation.',
    nowUnnamed: 'From now on, every new approval assigned to you personally goes to the delegate you chose, until you end this delegation.',
    fromUnnamed: 'From {{start}}, every new approval assigned to you personally goes to the delegate you chose, until you end this delegation.',
    several: 'These delegations will have no end date. New approvals assigned to you personally go to the delegates you chose, until you end the delegations.',
    save: 'Save without an end date',
    setEnd: 'Set an end date',
  },
};

export default en;

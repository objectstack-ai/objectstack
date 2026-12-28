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
};

export default en;

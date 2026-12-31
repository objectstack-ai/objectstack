/**
 * English (en) - Default language pack for Object UI
 */
const en = {
  // objectui#4467 — the impersonation banner (app-shell ImpersonationBanner).
  // Raised by `session.impersonatedBy`, so it survives SPA reboots; it names
  // BOTH parties because the audit trail attributes the work to the impersonated
  // user, and the exit states its own failure rather than appearing to succeed.
  impersonation: {
    banner: {
      message: 'You are impersonating {{user}} — every action is recorded as them.',
      startedBy: 'Started by administrator {{admin}}.',
      startedByUnnamed: 'Started by an administrator.',
      stop: 'Stop impersonating',
      stopping: 'Stopping…',
      stopFailed: 'Could not stop impersonating: {{reason}}',
      notRestored: 'The server accepted the request but did not restore your administrator session — you are still impersonating {{user}}. Sign out and sign in again to end it.',
    },
  },
  // objectui#2600 B5 — capability picker scope group headers (labels come from
  // the capability registry; only these group titles are UI strings).
  capability: {
    // Shown before a grant that carries the metadata-authoring capability is saved.
    administratorNotice: 'Includes “{{capability}}”: a holder can change what every permission set and position grants. Give it only to people you would make administrators.',
    group: {
      platform: 'Platform',
      org: 'Organization',
      other: 'Other',
    },
    // Curated platform capability labels (objectui#2600 B5). Registry-served
    // labels are English; these mirror them and give non-en locales a fallback.
    label: {
      manage_users: 'Manage Users',
      manage_org_users: 'Manage Organization Users',
      manage_metadata: 'Manage Metadata',
      manage_mailboxes: 'Manage Mailboxes',
      manage_connector_connections: 'Manage Connector Connections',
      manage_knowledge_sources: 'Manage Knowledge Sources',
      manage_platform_settings: 'Manage Platform Settings',
      setup_access: 'Setup Access',
      setup_write: 'Write Settings',
      studio_access: 'App Studio Access',
      manage_sharing: 'Manage Sharing',
      view_all_audit_log: 'View All Audit Log',
    },
    // `capability.description.*` is the lazy `capability-words` namespace, `../namespaces/capability-words/`.
  },
  lookup: {
    recentlyUsed: 'Recently used',
    allResults: 'All results',
    loading: 'Loading…',
    noOptions: 'No options found',
    noRecords: 'No records found',
    createNew: 'Create new',
    createNamed: 'Create new "{{name}}"',
    // objectstack#36865 — a quick-created record the field's lookupFilters exclude is not selected; this says why.
    createdOutsideFilters: "The record was created, but it does not match this field's filters, so it cannot be chosen here.",
    createdUnchecked: "The record was created, but it could not be checked against this field's filters, so it was not chosen. Search for it here rather than creating it again.",
    showingResults: 'Showing {{shown}} of {{total}} results',
    showAllResults: 'Show all results ({{count}})',
    selectedBadge: 'Selected',
    browseAll: 'Browse all records',
    remove: 'Remove {{label}}',
    selectFirst: 'Select {{fields}} first',
    selectRecord: 'Select record',
    // objectstack#39801 — the picker title's screen-reader suffix when several records may be chosen.
    multipleSelection: '(multiple selection)',
    recordCount: '{{count}} records',
    recordCount_one: '{{count}} record',
    recordCount_other: '{{count}} records',
    pageOf: 'Page {{current}} of {{total}}',
    filters: 'Filters',
    clear: 'Clear',
    yes: 'Yes',
    filterPlaceholder: 'Filter {{label}}',
    prevPage: 'Previous page',
    nextPage: 'Next page',
    jumpToPage: 'Jump to page',
    retry: 'Retry',
    // objectstack#36249 — why a pick left an amount empty: the picked amount is
    // in another currency than the field it would fill (nothing is converted).
    autofillCurrencyDiffers: '{{field}} was not filled: the picked amount is {{amount}} in {{from}}, but {{field}} here is in {{to}}. Enter it in {{to}}.',
    autofillSourceNoCurrency: '{{field}} was not filled: the picked amount {{amount}} names no currency, but {{field}} here is in {{to}}. Enter it in {{to}}.',
    autofillNoCurrency: '{{field}} was not filled: the picked amount is {{amount}}, but no currency is chosen here yet. Choose the currency, then enter {{field}}.',
    autofillCurrencyUnread: '{{field}} was not filled: the picked amount is {{amount}}, but the currency here could not be read. Check the currency, then enter {{field}}.',
    autofillKept: '{{field}} still holds its earlier value.',
    autofillNowSameCurrency: '{{field}} was not filled when it was picked. The record is now in {{to}}: pick again to fill {{amount}}.',
    autofillNowSameCurrencyHeld: '{{field}} was not filled when it was picked and still holds its earlier value. The record is now in {{to}}: clear {{field}}, then pick again to fill {{amount}}.',
    autofillCopiedUnder: '{{field}} was copied as {{amount}}, but the record is now in {{to}}. Enter {{field}} in {{to}} if it should change.',
  },
  common: {
    // objectui#13461 — a disclosure toggle's name (the tree-view node toggle).
    expand: 'Expand',
    collapse: 'Collapse',
    loading: 'Loading…',
    save: 'Save',
    // The SHARED "throw away the unsaved draft" verb, read by
    // `@object-ui/components`' `ConfigPanelRenderer` footer (objectui#4750).
    // The three older spellings stay where they are because each belongs to one
    // surface's wording: `form.discard` is the confirm button of plugin-form's
    // "Discard changes?" alert dialog, `console.settingsView.discard` and
    // `console.objectView.discard` are two console view footers — and the last
    // of those already disagrees with the other two in zh/ko/fr. This one is
    // the shared component's, and its ten values are the majority spelling.
    discard: 'Discard',
    cancel: 'Cancel',
    delete: 'Delete',
    edit: 'Edit',
    create: 'Create',
    filter: 'Filter',
    reset: 'Reset',
    confirm: 'Confirm',
    close: 'Close',
    dismissNamed: 'Dismiss {{title}}',
    back: 'Back',
    next: 'Next',
    previous: 'Previous',
    submit: 'Submit',
    refresh: 'Refresh',
    export: 'Export',
    import: 'Import',
    yes: 'Yes',
    no: 'No',
    ok: 'OK',
    actions: 'Actions',
    more: 'More',
    selectAll: 'Select All',
    clearAll: 'Clear All',
    addToFavorites: 'Add to favorites',
    removeFromFavorites: 'Remove from favorites',
    // objectstack#39945 — a star whose favorite was starred in another app.
    starredInApp: 'Starred in {{app}}',
    openInApp: 'Open in {{app}}',
    unstar: 'Remove from favorites',
    noData: 'No data',
    // A served audit row whose recorded details were not served (`auditRowDetailsWithheld`, `@object-ui/core`).
    detailsNotShown: 'Details not shown for now',
    noResults: 'No results found',
    required: 'Required',
    optional: 'Optional',
    selectOption: 'Select an option',
    select: 'Select…',
    openChat: 'Open chat',
    closeChat: 'Close chat',
    closePanel: 'Close panel',
    resizeDrawer: 'Resize drawer',
    // Count badge on a tab / section header. An i18next count family
    // (objectui#11445): the badge passes `count` and i18next picks the slot
    // each pack's CLDR rules select.
    itemCount: '{{count}} items',
    itemCount_one: '{{count}} item',
    itemCount_other: '{{count}} items',
    toggleSidebar: 'Toggle sidebar',
    breadcrumb: 'Breadcrumb',
    package: 'Package',
    done: 'Done',
    editInStudio: 'Edit in App Studio',
    record: 'Record',
    retry: 'Retry',
    printDialogHint: 'Opens your browser’s print dialog (not a PDF export)',
    // The non-grid row ceiling's footnote (objectui#7210). Two keys because
    // there are two conditions: a reported `total` states the fact with BOTH
    // numbers, a missing one cannot name how many. Kept terse deliberately —
    // this copy is eagerly loaded, and since objectui#7399 these bytes are
    // budgeted by the `i18n-locales` chunk, not `framework`. ⛔ That ceiling's
    // headroom is deliberately NOT restated here — it moves on every
    // re-baseline, and the figure that was here went stale.
    // `pnpm check:eager-closure` prints it.
    rowCeilingNote: 'Showing the first {{shown}} of {{total}} records. Narrow the filter.',
    rowCeilingNoteUnknownTotal: 'Showing the first {{shown}} records. Narrow the filter.',
    // objectstack#33229 — the heading of the trailing section that holds the
    // fields no declared field group claims (`deriveFieldGroupLayout`'s keyless
    // bucket), drawn only when declared groups precede it: the record detail
    // body and the object form arms. Without it those fields sat headerless
    // under the last group and read as its members.
    ungroupedSection: 'Other',
  },
  actions: {
    // objectstack#44828 — a menu item whose action could not run.
    nav: {
      notConfigured: 'This menu item is not configured to run an action.',
      loadFailed: 'Could not load action "{{name}}".',
      notDefined: 'Action "{{name}}" is not defined.',
      runFailed: 'Action "{{name}}" failed to run.',
    },
    decisionOutput: {
      help: 'Handed to the flow as a decision output.',
    },
    resultDialog: {
      // objectui#13461 — the secret block's reveal toggle, an icon-only button.
      showValue: 'Show value',
      hideValue: 'Hide value',
      defaultTitle: 'Save this value now',
      acknowledge: 'I have saved this',
      copyAll: 'Copy all',
      // Accessible names of the icon-only copy buttons, and the polite
      // announcement once a value reaches the clipboard.
      copyField: 'Copy {{label}}',
      copyValue: 'Copy value',
      copyFieldItem: 'Copy {{label}}, item {{index}}',
      copyItem: 'Copy item {{index}}',
      copied: 'Copied to clipboard',
    },
    // The refusal notice for an action whose `autoTrigger` its own declared
    // `visible` gate outranks (objectui#4191) — the deep link or host asked
    // for it, but the author hid it on this surface.
    notAvailableHere: '"{{action}}" is not available on the current page.',
    // The reason a record action greyed out by its declared `disabled`
    // predicate gives on hover, on focus and as its accessible description
    // (objectui#11811): the generic one, since the action spec carries no
    // author-written reason. Not `notAvailableHere` — that one is about the
    // page, this one about the record.
    notAvailableForRecord: 'Not available for this record',
    // The success toast the action runner shows when no `outcomeMessages`
    // entry applies to the answer and the action declares no `successMessage`;
    // the server's message plays no part (objectui#11344). It is the one
    // success-toast text the runner writes itself (objectui#10900).
    completedSuccessfully: 'Action completed successfully',
    // The same toast for an action that has a label: it names what was done.
    completedNamed: '{{action}} completed',
    // The runner's other own text (objectui#10969): the error fallbacks when no
    // readable error message reached it, and the Undo label it hands the toast
    // handler for an undoable success toast.
    failed: 'Action failed',
    parallelFailed: 'One or more parallel actions failed',
    // An action, or a save or delete of a record, that crashed on the server,
    // whose answer says nothing more (objectstack#42846).
    serverFault: 'The action did not finish because of an error on the server. Try again. If it keeps happening, contact your administrator.',
    // A link action whose address reads a field of the page's record, pressed
    // while that record is still being read: nothing opens (objectstack#44417).
    recordStillLoading: 'This record is still loading. Try again in a moment.',
    // Any action pressed in a design or preview surface: it does not run (objectstack#46307).
    notRunInPreview: 'Actions run only on the real page, not in this preview.',
    notRunInDesignMode: 'This action doesn’t run in Design mode.',
    // A `type: 'api'` action whose backing service this deployment does not
    // run or cannot reach (503 SERVICE_UNAVAILABLE, 501 NOT_IMPLEMENTED, a route
    // miss), shown instead of the server's operator prose (objectstack#36840).
    serviceUnavailable: 'This action needs a service that is not available in this system. Contact your administrator.',
    // objectstack#42539 — a print button on a deployment that cannot print to
    // a file (no print service, or no engine): the console opens the record's
    // print page instead and says this.
    printInBrowser: "Printing to a file isn't set up here, so this page opened instead: print it from your browser.",
    // The two row-count refusals of a single-record action launched from a
    // list toolbar (`resolveServerActionRecordId` in `@object-ui/core`); the
    // runner asks for them before any confirmation or param dialog opens
    // (objectui#13384).
    selectExactlyOneRow: 'This action runs on a single record — select exactly one row.',
    selectRowFirst: 'This action runs on a single record — select a row first.',
    undo: 'Undo',
    // The confirmation toast after that Undo has run — written by the console's
    // two undo handlers (`useConsoleActionRuntime` and `RecordDetailView`), not
    // by the runner (objectui#11056).
    undone: 'Change undone',
    // The console's global Ctrl+Z / Ctrl+Shift+Z toasts, raised by
    // `AppContent`'s `useGlobalUndo` handlers once the operation has been
    // undone / redone (objectui#11080). `{{description}}` is the operation's
    // own description, passed through unchanged; the pack owns the words and
    // the word order around it.
    undoneOperation: 'Undo: {{description}}',
    redoneOperation: 'Redo: {{description}}',
    // The body of the "Save conflict" toast when an Undo or Redo is refused
    // because the record changed after the operation (objectstack#42809).
    undoConflict: 'This record was changed after that action, so its latest values were kept.',
  },
  validation: {
    required: '{{field}} is required',
    // An address that lacks parts its field requires; `{{parts}}` is their
    // `fields.address.*` names joined by `formInvalidJoiner`.
    requiredParts: '{{field}} must include {{parts}}',
    minLength: '{{field}} must be at least {{min}} characters',
    maxLength: '{{field}} must be at most {{max}} characters',
    min: '{{field}} must be at least {{min}}',
    max: '{{field}} must be at most {{max}}',
    email: 'Please enter a valid email address',
    url: 'Please enter a valid URL',
    phone: 'Enter a phone number of at least 5 characters, using only digits, spaces and + ( ) - .',
    pattern: '{{field}} format is invalid',
    wholeNumber: '{{field}} must be a whole number',
    decimalPlaces: 'Decimal places allowed in {{field}}: {{places}}',
    step: '{{field}} does not accept {{value}}. The nearest value it accepts is {{nearest}}.',
    // Separator between the field labels a form names in one sentence: the
    // record form's clear-on-hide notice (`form.clearedOnHide`) and
    // faulted-`visibleWhen` refusal (`form.visibleWhenFaulted`), and the
    // option-group "select the parent first" hint (`fields.options.selectFirst`).
    // Per-locale because list punctuation is a locale property, not a code
    // constant: CJK enumerates with U+3001, Latin scripts with a comma+space,
    // Arabic with U+060C. Hardcoding one of them in the renderer put the CJK
    // comma into the English invalid-submit toast (objectstack#5407).
    formInvalidJoiner: ', ',
    unique: '{{field}} must be unique',
  },
  form: {
    company: {
      choose: 'Choose the company this record belongs to.',
      filledIn: 'Filled in for this record. You can choose another company.',
      placeholder: 'Choose a company',
      search: 'Search companies',
      noMatch: 'No company found',
      unread: 'The company could not be looked up. It is filled in when the record is saved, where one can be told.',
    },
    noPermissionToSave: "You don't have permission to save this record.",
    // A write the ADR-0015 external write gate refused (`EXTERNAL_WRITE_FORBIDDEN`, objectstack#30334):
    // the object is read-only by design, so the line must not read as a missing permission.
    readOnlyExternalSource: "This table is read-only. Its records come from an external data source that does not accept changes.",
    // The notice a record form shows when every field is locked because the
    // object's affordance for the form's mode is closed for this user
    // (objectui#11000). `{{object}}` is the object's label.
    noPermissionToCreate: "You don't have permission to create {{object}} records. The fields are read-only.",
    noPermissionToEdit: "You don't have permission to edit {{object}} records. The fields are read-only.",
    // The same notice when THIS record refuses the update while the object
    // allows it: sharing, ownership or row-level security (objectstack#27138).
    noPermissionToEditRecord: "You don't have permission to edit this record. The fields are read-only.",
    submitFailed: 'Could not save. Please try again.',
    // A save answered "environment starting, not executed" (objectstack#43218):
    // nothing was written and the form keeps every value. The second line is
    // for a surface that saves an edit by itself and draws no Save button.
    environmentStarting: 'The system is starting up, so this save was not submitted. Everything you entered is still here. Click "{{button}}" again in a moment.',
    environmentStartingNoButton: 'The system is starting up, so this save was not submitted. What you entered is still here. Try again in a moment.',
    // objectstack#44545 — a save of several records whose answer was lost, or that the server refused for now.
    // Read by `saveOutcomeMessage` (@object-ui/react) and the master-detail form.
    saveOutcome: {
      confirming: 'Confirming whether it was saved',
      checkAgain: 'Check again',
      openSaved: 'Open saved version',
      closeTitle: 'Close without knowing whether it was saved?',
      closeMessage: 'This may already have been saved. Before you enter it again, check the list.',
      closeAnyway: 'Close anyway',
      unconfirmed: 'The connection was lost, so it is not known yet whether this was saved. Everything you entered is still here. Press "{{button}}": if it was not saved, it will be saved now. It will not be saved twice.',
      unconfirmedList: 'The connection was lost, so it is not known whether this was saved. Check the list before you try again.',
      alreadySaved: 'This was already saved, without your latest changes. Note them down, then open the saved version and enter them again there.',
      busy: 'Others are saving, so this was not saved. Please try again in a moment.',
      interrupted: 'The save was interrupted, so this was not saved. Please try again.',
      tooLarge: 'Too large to save in one go, so this was not saved. Save it with fewer lines, then add the rest.',
      earlierAttempt: 'An earlier attempt may already have been saved.',
    },
    saveTooLarge: 'This save holds {{changes}} changes, and one save takes at most {{max}}. Nothing was saved, and everything you entered is still here. Undo at least {{over}} of the changes, save, then make them again.',
    // The banner an edit form shows when its record read is refused: a
    // denial, a not-found (which row-level security answers for a hidden row,
    // so the line never tells the two apart), and any other failure.
    noPermissionToOpenRecord: "You don't have access to this record.",
    recordNotFoundOrHidden: "This record doesn't exist, or you don't have access to it.",
    openRecordFailed: 'Could not open this record. Please try again.',
    uploadInFlight: 'Wait for the upload to finish before saving.',
    // The notice the record form raises when a field's own `visibleWhen` turns
    // it invisible and the form clears the value it held (objectui#8070 names
    // the `6a449fc49` clear). `{{fields}}` is the cleared fields' labels joined
    // with `validation.formInvalidJoiner`. A list after a colon, so no word has
    // to agree with how many fields were cleared.
    clearedOnHide: 'Cleared — no longer applicable given the current values: {{fields}}',
    // The refusal a record form raises at SUBMIT when a field's own
    // `visibleWhen` could not be evaluated (objectui#8069, ADR-0137 D2 as ruled:
    // the client refuses the one rule no server judges). It names the rule and
    // the fields — `{{fields}}` is their labels joined with
    // `validation.formInvalidJoiner` — because the fix is to the metadata, not
    // to anything the person filling the form can type.
    visibleWhenFaulted: "Can't submit: the visibleWhen rule of {{fields}} could not be evaluated. The rule must be fixed before this form can be submitted.",
    uiReadonlyWhenFaulted: "Can't submit: the uiReadonlyWhen rule of {{fields}} could not be evaluated. The rule must be fixed before this form can be submitted.",
    fieldRequired: 'This field is required',
    saveError: 'Failed to save',
    unsavedChanges: 'You have unsaved changes. Are you sure you want to leave?',
    discardTitle: 'Discard changes?',
    discardMessage: 'You have unsaved changes. If you close this form now, your edits will be lost.',
    // The create/edit dialog's `sr-only` accessible description, used when the
    // form declares no `description` of its own (objectui#4024). Not visible
    // copy: it is what assistive tech announces for the dialog. An app could
    // only displace it by authoring a `description`, which makes a VISIBLE
    // subtitle appear on every form — so the fallback has to come from here.
    dialogDescriptionFallback: 'Complete the form fields, then submit or cancel.',
    // The form section navigation (objectstack#34605): its accessible name,
    // and the screen-reader text of a section's error count, which is drawn
    // as a bare number beside the section name.
    sectionNav: 'Form sections',
    sectionNavErrors: 'Fields to fix: {{number}}',
    // The hint under a field the caller may read but not write, shown when the
    // field declares no description of its own (objectui#11071).
    deniedDescription: 'You do not have edit access to this field.',
    // The hint under an empty field on a create form whose default the server
    // resolves at insert — a CEL expression or a runtime token the form cannot
    // evaluate, so it leaves the field empty and omits it (objectui#12108).
    // Shown only while the field is empty: a typed value is saved instead.
    serverDefaultHint: 'Set automatically when saved.',
    // Under an empty field that a visible update action's static `patch` would
    // make required (objectstack#28382). `{{action}}` is the action's label.
    requiredForAction: 'Required to run “{{action}}”.',
    // objectstack#28104 — the marker under a create-form field an AI chat
    // draft filled (the record-write card's "Open the full form"), shown until
    // the person edits the field, and the page notice above such a form.
    aiSuggested: 'AI suggestion',
    aiDraftNotice: 'AI filled in the fields marked “AI suggestion” from the chat. Nothing is saved until you check them and save.',
    // objectstack#28106 — on an edit form opened on an AI chat update's
    // proposed values: the stored value each change replaces, the word for
    // an empty one, and the per-field revert.
    aiBefore: 'Was: {{value}}',
    aiBeforeEmpty: 'empty',
    aiRevert: 'Revert',
    // The size-limit hint the flat `ObjectForm` appends to a `file` or `image`
    // field's description when the field declares `maxSize` (objectui#12156).
    // `{{size}}` is the formatted limit ("10.0 MB"); only the words translate.
    maxFileSize: 'Max size: {{size}}',
    // The master-detail form's own chrome (objectui#11071): the collection
    // placeholder while its columns resolve, the document totals stack
    // (`{{rate}}` is the header's tax rate), the row editor's title
    // (`{{title}}` is the collection's authored title, or `lineItem` when it
    // has none; `{{row}}` is the 1-based row number), its Apply button, and the
    // sr-only description of the dialog that hosts the form. The verbs `Add`,
    // `Close` and `Saving…` come from `detail.add`, `common.close` and
    // `detail.saving`.
    masterDetail: {
      loadingColumns: 'Loading columns…',
      subtotal: 'Subtotal',
      tax: 'Tax ({{rate}}%)',
      total: 'Total',
      lineItem: 'Line item',
      rowTitle: '{{title}} — row {{row}}',
      applyRow: 'Apply',
      previousLine: 'Previous',
      nextLine: 'Next',
      addAnotherLine: 'Add another line',
      openLineChanged: 'The open line has changes that are not applied. Choose {{apply}} or {{cancel}} there first.',
      editorDescription: 'Enter the record and its line items, then save.',
      // A collection's configuration hints (objectui#11160): no `childObject`
      // (the twin of `lineItems.noChildObject`, which names the panel), a
      // child schema that failed to load, and no lookup or master_detail
      // field on the child that references the parent. `{{property}}` is a
      // property name and `{{object}}` / `{{parent}}` are object names; each
      // is rendered as code and never translated. `lookup` and
      // `master_detail` are field type names, so every pack keeps them as
      // written.
      noChildObject: 'This collection has no child object configured: set {{property}} to the object whose rows it lists.',
      schemaUnavailable: 'Could not load the schema of {{object}}, so this collection has no columns to show. Check that the object exists and is readable, then reload.',
      noRelationshipField: 'Could not work out how {{object}} links to {{parent}}: no lookup or master_detail field on it references the parent. Set {{property}} on this collection to the field that holds the parent record.',
    },
    // The record page's `record:line_items` panel (objectui#11131): its
    // title when the author declared none. Its Save / Saving… button reads
    // `common.save` / `detail.saving`. `MasterDetailForm` reads `title` too,
    // for a collection that authors no heading (objectui#11145).
    //
    // The rest is the panel's own states (objectui#11145): no parent record
    // bound yet, rows held for another parent, and the two fallbacks for a
    // failed load or save, shown when the server sent no message of its own.
    // Its loading line reads `common.loading`. `noChildObject` is the config
    // hint for a panel with no `childObject`: `{{property}}` is filled with
    // the property name, rendered as code and never translated.
    lineItems: {
      title: 'Line Items',
      saveRecordFirst: 'Save the record first to add line items.',
      notLoaded: 'This record’s line items have not been loaded.',
      loadFailed: 'Failed to load line items',
      saveFailed: 'Failed to save line items',
      totalNotSaved: 'The lines were saved, but the total could not be updated',
      noTotalSeveralCurrencies: 'No total is saved: the lines are in several currencies',
      noTotalOtherCurrency: 'No total is saved: the lines are in {{lines}} and the total is in {{total}}',
      // The notice after a save that skipped lines Add started on their
      // defaults and nobody edited (objectstack#35940): the master-detail
      // form and the record page's edit state. `{{count}}` is how many.
      untouchedNotSaved: '{{count}} blank line was not saved',
      untouchedNotSaved_one: '{{count}} blank line was not saved',
      untouchedNotSaved_other: '{{count}} blank lines were not saved',
      noChildObject: 'This panel has no child object configured: set {{property}} to the object whose rows it lists.',
    },
    keepEditing: 'Keep editing',
    // The create dialog's 「Create more」 switch (objectstack#35980): on, a save
    // keeps the dialog open on an empty form for the next record.
    createMore: 'Create more',
    discard: 'Discard',
    conflictTitle: 'Save conflict',
    conflictMessage: 'This record was changed by someone else while you were editing. Overwriting will replace their changes with yours.',
    conflictLatestVersion: 'Their save: {{time}}',
    conflictTheirChanges: 'They changed: {{fields}}',
    conflictLoadTheirs: 'Load their version',
    conflictOverwrite: 'Overwrite',
    stepOf: 'Step {{current}} of {{total}}',
    createTitle: 'Create {{object}}',
    // objectstack#43804 — a record page's Duplicate: its form's title, then the
    // line over the fields. `items` is joined with `validation.formInvalidJoiner`.
    duplicateTitle: 'Duplicate {{object}}',
    duplicateNotice: 'Copied from “{{record}}”. Nothing is saved until you press “{{button}}”.',
    duplicateRestarted: '{{field}} is back to “{{value}}”.',
    duplicateNotCopied: 'Not copied: {{items}}.',
    duplicateReadFailed: 'This record could not be read, so it was not duplicated',
    editTitle: 'Edit {{object}}',
    viewTitle: 'View {{object}}',
    createTargetOrg: 'Creates in {{org}}',
    saveRecord: 'Save',
    create: 'Create',
    update: 'Update',
    createSuccess: '{{object}} created successfully',
    updateSuccess: '{{object}} updated successfully',
    // The console's record-save toasts when the saved record has a display
    // name (ADR-0079): `{{object}}` is the object label, `{{title}}` the
    // record's name. A record with no name keeps `createSuccess` /
    // `updateSuccess` above.
    createdNamed: '{{object}} "{{title}}" created',
    updatedNamed: '{{object}} "{{title}}" updated',
    // plugin-form's own feedback chrome (objectui#11039): the success toast
    // a form raises when the author declared no `successMessage` (`created`
    // after a create, `saved` after an edit), the master-detail form's edit
    // toast when the form has a `title` (`{{title}}` is that title), and the
    // console form page's toast after a submit. An authored message always
    // wins; these are only the defaults. The form's loading line and its
    // thank-you panel read `publicForm.loading` / `publicForm.thankYouTitle` /
    // `publicForm.thankYouMessage`, which say the same thing.
    created: 'Created',
    saved: 'Saved',
    savedNamed: '{{title}} saved',
    submitted: 'Submitted',
    // The heading of the panel a form shows when its object schema or its
    // record could not be loaded; the error's own message follows it.
    errorLoading: 'Error loading form',
    // Rides the success toast when a DECLARED `navigateOnSuccess` produced no
    // destination (objectui#5034): the write succeeded, the declared
    // navigation did not happen. `navigateOnSuccess` is the metadata key's
    // name, so every pack keeps it as written.
    navigateRefused: 'The `navigateOnSuccess` destination declared for this form was refused, so the navigation did not happen.',
    fullscreen: {
      title: 'Edit text',
      description: 'Edit the full text value, then save or cancel your changes.',
      done: 'Done',
      toggle: 'Edit {{label}} fullscreen',
      textFallback: 'text',
    },
  },
  fields: {
    // objectstack#35956 — the in-place fill-in a change opens when it makes
    // other fields required (`RequiredFieldsDialog`).
    requiredPromptTitle: 'Complete required fields',
    requiredPromptDescription: 'This change makes the fields below required. Fill them in to save it.',
    capabilitiesLoading: 'Loading capabilities…',
    storedValue: { vector: '[Vector]', grid: '[Grid]' },
    geolocation: {
      locating: 'Getting location…',
      useCurrent: 'Use Current Location',
      viewOnMap: 'View on map',
      latitude: 'Latitude',
      longitude: 'Longitude',
      accuracy: 'Accuracy: ±{{meters}}m',
    },
    signature: {
      clear: 'Clear',
      none: 'No signature',
      hint: 'Sign above',
      alt: 'Signature',
      captured: 'Signature captured',
    },
    // objectstack#40331 — the working calendar create form's button under
    // Monday (`WorkCalendarWeekField`), and the hours it fills.
    workCalendarWeek: {
      fill: 'Fill standard week',
      standard: 'Monday to Friday, 09:00-18:00',
    },
    // ADR-0144 D2 — the record-currency code select (`CurrencyCodeField`).
    currencyCode: {
      placeholder: 'Select currency',
      search: 'Search currency…',
      noResults: 'No currency found',
      available: 'Available',
      all: 'All currencies (ISO 4217)',
    },
    // ADR-0144 D5 — the home field's read-only hint: the rate and document date
    // the engine converted the record's amount at (`CurrencyField`, the record page);
    // and the live preview under the amount while it is edited (`homeAmountPreview.tsx`).
    currencyHome: {
      convertedAt: 'Converted at {{rate}} on {{date}}',
      homeCurrency: 'In the home currency (rate 1)',
      preview: '≈ {{amount}} at {{rate}} on {{date}}',
      previewSame: '≈ {{amount}} (home currency)',
      awaitingRate: 'No {{currency}} rate on or before {{date}}: saving is refused until one is added',
      awaitingDate: 'Set the document date to see the home amount',
      rateUnreadable: 'Converted to the home currency when you save',
    },
    // objectui#13461 — names for icon-only buttons in the field widgets.
    masterDetail: {
      view: 'Open {{name}}',
      remove: 'Remove {{name}}',
    },
    password: {
      show: 'Show password',
      hide: 'Hide password',
    },
    qrCode: {
      copy: 'Copy value',
      show: 'Show QR code',
      hide: 'Hide QR code',
      alt: 'QR code',
      tooLong: 'This value is too long for a QR code.',
      failed: 'The QR code could not be drawn. Hide it and show it again to retry.',
      placeholder: 'Enter text for QR code',
      length: 'QR code contains: {{count}} characters',
      length_one: 'QR code contains: {{count}} character',
      length_other: 'QR code contains: {{count}} characters',
    },
    relativeDate: {
      overdue: 'Overdue {{count}}d',
      overdue_one: 'Overdue {{count}}d',
      overdue_other: 'Overdue {{count}}d',
    },
    file: {
      dragDropHere: 'Drag & drop files here',
      dropFilesHere: 'Drop files here',
      browseHint: 'or click to browse',
      browseHintCamera: 'or click to browse • use the camera button below',
      takePhoto: 'Take photo',
      takeSelfie: 'Take selfie',
      cameraCapture: 'Camera capture',
      choosePhoto: 'Choose photo',
      photoFailed: 'Could not get the photo',
      uploading: 'Uploading…',
      uploadingPct: 'Uploading… ({{pct}}%)',
      fileFallback: 'File',
      upload: 'Upload',
      remove: 'Remove {{name}}',
      exceedsMaxSize: '"{{name}}" exceeds max size ({{max}} MB)',
      typeNotAccepted: '"{{name}}" is not an accepted file type ({{accept}})',
      acceptImages: 'images',
      uploadFailed: 'Failed to upload "{{name}}": {{error}}',
      uploadIncomplete: 'Upload of "{{name}}" did not complete: no file id was returned, so nothing was saved',
      restricted: 'Restricted file',
      restrictedHint: 'You do not have access to the details of this file',
    },
    // The scan button text and lookup fields show inside the mobile shell.
    scan: {
      button: 'Scan code',
      failed: 'Could not scan',
    },
    // The in-page file preview dialog (objectstack#36442).
    filePreview: {
      title: 'File preview',
      previous: 'Previous file',
      next: 'Next file',
      download: 'Download',
      openInNewTab: 'Open in new tab',
      loading: 'Loading preview…',
      tooLarge: 'This file is too large to preview. Please download it.',
      unsupported: 'This file type cannot be previewed. Please download it.',
      denied: 'You do not have access to this file.',
      loadFailed: 'The preview could not be loaded.',
      blocked: 'This file cannot be read in the page. Open it in a new tab instead.',
      pdfOutside: 'On this device, a PDF opens in a new tab or in the device viewer.',
      truncatedRows: 'Showing the first {{limit}} rows.',
      truncatedLines: 'Showing the first {{limit}} lines.',
      truncatedSheets: 'Showing the first {{limit}} rows of each sheet. Download the file for the full content.',
      empty: 'This file is empty.',
      generating: 'Generating the preview…',
      passwordProtected: 'This file is password-protected and cannot be previewed. Please download it.',
      previewFailed: 'A preview of this file could not be generated. Please download it.',
      converterBusy: 'The preview service is busy. Try again in a moment, or download the file.',
      limitReached: "This month's online previews are used up. Please download the file.",
      viewOnlyCannotShow: 'This file cannot be shown here, and you do not have permission to download it. Ask someone who can edit this record.',
      viewOnlyBusy: 'The preview service is busy. Try again in a moment.',
      viewOnlyLimitReached: "This month's online previews are used up.",
      downloadOriginal: 'Download original',
      downloadWatermarked: 'Download watermarked copy',
      watermarking: 'Adding the watermark…',
      watermarkedFailed: 'The watermarked copy could not be downloaded. Try again in a moment.',
      watermarkedPages: 'The watermarked copy holds only the first {{limit}} pages of this file.',
      watermarkedSheets: 'The watermarked copy holds only the first {{limit}} rows of each sheet.',
      dismiss: 'Dismiss',
      viewOnlyTryWatermarked: 'This file cannot be shown here. You can download a watermarked copy of it.',
      viewOnlySheets: 'Showing the first {{limit}} rows of each sheet.',
      retry: 'Try again',
      print: 'Print',
      printing: 'Preparing to print…',
      printFailed: 'This file could not be printed.',
      pageOf: 'Page {{current}} of {{total}}',
      previousPage: 'Previous page',
      nextPage: 'Next page',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      fitWidth: 'Fit to width',
      find: 'Find in file',
      findPrevious: 'Previous match',
      findNext: 'Next match',
      findClose: 'Close find',
      findNone: 'No match',
    },
    image: {
      upload: 'Upload image',
      addMore: 'Add more images',
      // objectstack#41496 — a one-image field's re-pick replaces, it does not add.
      replace: 'Replace image',
      uploading: 'Uploading…',
      imageAlt: 'Image {{index}}',
      crop: 'Crop image {{index}}',
      remove: 'Remove image {{index}}',
      enlarge: 'Enlarge {{name}}',
      preview: 'Image preview',
      cropPreview: 'Image crop preview',
      // objectstack#39752 — the crop dialog's own words.
      cropTitle: "Crop & rotate image",
      cropDescription: "Drag the highlighted box to reposition the crop. Use the rotate button to spin the image in 90° increments.",
      cropLoading: "Loading image…",
      cropSize: "Crop: {{width}} × {{height}} px",
      cropRotation: "Rotation: {{degrees}}°",
      cropRotate: "Rotate 90°",
      cropApply: "Apply crop",
      previous: 'Previous image',
      next: 'Next image',
      counter: '{{current}} / {{total}}',
    },
    percent: {
      slider: 'Percentage',
    },
    richText: {
      format: 'Format: {{format}}',
      basicEditorHint: 'Rich text editor (basic)',
      placeholder: 'Enter text…',
      // The formatted `richtext` editor (objectstack#40012).
      editor: {
        toolbar: 'Formatting',
        bold: 'Bold',
        italic: 'Italic',
        strike: 'Strikethrough',
        heading2: 'Heading 2',
        heading3: 'Heading 3',
        bulletList: 'Bulleted list',
        orderedList: 'Numbered list',
        quote: 'Quote',
        code: 'Inline code',
        link: 'Link',
        linkAddress: 'Link address',
        linkApply: 'Apply',
        linkRemove: 'Remove',
        clearFormatting: 'Clear formatting',
        sourceNotice: 'This text has formatting the editor cannot show, so it opens as HTML. Nothing is removed when you save.',
        // The `markdown` field's visual / source editor (objectstack#40474).
        mode: 'Editing mode',
        modeVisual: 'Visual',
        modeSource: 'Source',
        markdownSourceNotice: 'This content has formatting the visual editor cannot keep, so it opened in source mode.',
        imageDropped: 'Images are not supported here yet, so the pasted image was left out.',
        forceVisualTitle: 'Open in the visual editor?',
        forceVisualBody: 'The visual editor cannot keep some of this formatting. Your first edit there rewrites it, and what it cannot keep is removed.',
        forceVisualCancel: 'Keep source',
        forceVisualConfirm: 'Open visually',
        sectionHeading: 'Section heading',
        subsectionHeading: 'Subsection heading',
        codeBlock: 'Code block',
        table: 'Insert table',
        horizontalRule: 'Divider',
      },
    },
    // objectui#3231 — the "this option list cannot be filled" copy shared by
    // the fixed-option widgets (select / multiselect / radio / checkboxes) AND
    // by the form renderer's gate hint. One key, one sentence: the renderer
    // interpolates field LABELS, a standalone widget its raw field names.
    options: {
      empty: 'No options available',
      selectFirst: 'Select {{fields}} first',
      search: 'Search…',
      noMatches: 'No matching options',
    },
    objectRef: {
      loading: 'Loading objects…',
      placeholder: 'Select an object',
      search: 'Search objects…',
      empty: 'No objects found',
    },
    registryRef: {
      loadFailed: 'The list could not be loaded. You can still type the name.',
      notFound: '{{name}} (not found)',
      holderPackage: '{{item}} · package {{package}}',
      holderEnvironment: '{{item}} · defined in this system',
      holderUnresolved: '{{name}} (several packages provide it; none named)',
      holderNeedsPackage: 'This form names a permission set by its name only. Where several packages provide a set of one name, only the one defined in this system can be picked here.',
    },
    preferenceOption: {
      allTopics: 'All topics ({{value}})',
      allChannels: 'All channels ({{value}})',
      notConfigured: '{{value}} (not configured)',
      notInList: '{{value}} (not in the list)',
      useTyped: 'Use "{{value}}"',
    },
    notificationTopicVariables: {
      declared: 'Values this topic sends',
      none: 'This topic sends no values of its own.',
      alwaysToo: 'Every template can also use',
      generic: 'Values any template can use',
      genericTitle: "The notification's own title",
      genericBody: "The notification's own text",
      genericTopic: 'The topic it was sent under',
      genericPayload: 'Any other value its topic sends, by its key',
      senderAvatar: 'In an HTML email, the picture of the person who acted. Empty anywhere else, when no one acted or their picture does not fit, and for a recipient who may not see it.',
    },
    quietHours: {
      timeZone: 'Time zone',
      start: 'Start',
      end: 'End',
      range: '{{start}} to {{end}} ({{zone}})',
      pastMidnight: 'Runs past midnight and ends the next day.',
      sameTimes: 'Start and end are the same, so nothing is held.',
      incomplete: 'Enter both a start and an end time.',
      unreadable: 'This value is not a time range this control can show. It is kept as stored.',
      replace: 'Set a time range',
      zoneNotInList: '{{zone}} (not in the list)',
    },
    notificationTemplatePreview: {
      title: 'Preview',
      intro: 'The saved template, rendered by the server that sends it. Save the template to refresh it.',
      samples: 'Sample values',
      noPlaceholders: 'This template has no placeholders.',
      render: 'Preview with these values',
      loading: 'Rendering…',
      subject: 'Subject',
      body: 'Body',
      refused: 'Not rendered: {{message}} ({{code}})',
      failed: 'Not rendered: {{message}}',
      unsaved: 'Save the template to preview it.',
      unavailable: 'The preview is not available here.',
    },
    recipient: {
      selectTypeFirst: 'Select a recipient type first.',
      loading: 'Loading…',
      search: 'Search…',
      empty: 'No matches',
      select: 'Select a recipient',
      selectUser: 'Select a user',
      selectTeam: 'Select a team',
      selectBusinessUnit: 'Select a business unit',
      selectPosition: 'Select a position',
      selectQueue: 'Select a queue',
      selectUnitAndSubordinates: 'Select a business unit',
      selectField: 'Select a user field',
      noUserFields: 'No user fields on this object',
      fieldNotUserTyped: '{{name}} — not a user field',
      recordField: 'Which field on the record',
      recordFieldHelp: 'Only the fields of this object that hold a business unit are listed.',
    },
    filterCondition: {
      selectObjectFirst: 'Select an object first.',
      noCriteria: 'No criteria — this rule shares nothing',
      criteriaRequired: 'Add at least one condition. A rule with no criteria would share every record, so it cannot be saved.',
      invalidJson: 'Invalid JSON — the rule will match no records until fixed.',
      jsonOnly: 'This criteria can only be edited as JSON',
      editAsJson: 'Edit as JSON',
      useVisualBuilder: 'Use visual builder',
    },
    // objectui#6755 — a widget's OWN refusal sentence: `ObjectField`'s
    // unparsable JSON draft, and `LocationField`'s format and range refusals
    // (objectui#6716 / #6714). They were string literals in the widgets, so a
    // zh / ja / ar user who mistyped a coordinate or a JSON blob was told why in
    // English inside a form whose every other word was translated.
    //
    // KEYED, where objectui#4028 DROPPED the five address placeholders in the
    // namespace below — and the difference is what that decision's own comment
    // records about them: "The right example is a function of the address's
    // COUNTRY, not the reader's language", and "Each box here already has a
    // visible label naming exactly what it wants". Neither reaches a refusal
    // sentence: nothing else on the screen says why the edit was refused, and
    // what that sentence must say IS a function of the reader's language. What
    // #4028 does establish for both is the COST — ten pack entries per key,
    // bound from then on by `check:i18n-drift` — and the 2026-08-29 maintainer
    // ruling accepted that cost for these three sentences.
    //
    // Values are byte-identical to the literals they replace (`FIELD_DEFAULTS`
    // in `packages/fields/src/widgets/useFieldTranslation.ts` carries the same
    // three), so English and provider-less rendering are unchanged.
    //
    // `{{detail}}` is the SPEC's own complaint about the refused pair.
    // `LocationField` refuses to restate `LocationValueSchema`'s bounds — a
    // hand-copied range is a second contract — so this key translates the frame
    // and interpolates whatever the schema said.
    object: {
      invalidJson: 'Invalid JSON',
    },
    location: {
      refusedFormat:
        'Not saved: enter a latitude, longitude pair (example: 30.2741, 120.1551).',
      refusedRange: 'Not saved: {{detail}}',
      latitude: 'latitude',
      longitude: 'longitude',
      useMyLocation: 'Use my location',
      refusedResidueOne:
        'Not saved: {{name}} "{{text}}" is not a number. Enter plain decimals (example: 30.2741, 120.1551).',
      refusedResidue:
        'Not saved: {{name}} "{{text}}" and {{otherName}} "{{otherText}}" are not numbers. Enter plain decimals (example: 30.2741, 120.1551).',
    },
    // objectui#8148 — the FIFTH refusal sentence of objectui#6755's class, and
    // the only SHARED one. The four above are each ONE widget's; this one is
    // produced by `numberBadInput.tsx` for `NumberField`, `CurrencyField`,
    // `PercentField` and both of `GeolocationField`'s boxes. That last is the
    // sharpest case: it sits beside `LocationField`, whose refusals are keyed
    // right above, so two adjacent coordinate widgets refused bad input in two
    // different languages on the same form.
    //
    // ⭐ `{{example}}` is a HOLE, and that is what keeps decimal numerals out
    // of every pack. Five different values reach this one sentence (`1234`,
    // `1234.56`, `12.5`, `30.2741`, `120.1551`), so keying the example per
    // widget would be five keys times ten packs — and each pack would then
    // hold a decimal it could legitimately re-punctuate, where `1234,56` reads
    // as the `latitude, longitude` PAIR `refusedFormat` above asks for. The
    // widget fills the hole in ASCII; no pack spells a digit.
    //
    // The English value is byte-identical to the literal it replaces
    // (`FIELD_DEFAULTS` in `packages/fields/src/widgets/useFieldTranslation.ts`
    // carries the same one), so English and provider-less rendering are
    // unchanged.
    // objectui#10567 — the editable date-only face's notice for a stored value
    // written on a day that does not exist, the date-only sibling of
    // `dateTime.impossibleDay` below: an `<input type="date">` can only paint
    // such a value blank, so the widget names the stored string beside it.
    // `FIELD_DEFAULTS` in `packages/fields/src/widgets/useFieldTranslation.ts`
    // carries the same English value for provider-less rendering.
    date: {
      impossibleDay:
        'The stored value "{{value}}" is not a real date. Pick a date to replace it.',
    },
    // objectui#10474 — the editable date-time face's notice for a stored value
    // written on a day that does not exist. The `datetime-local` control can
    // only paint such a value blank, so the widget names the stored string
    // beside it; a blank control alone would hide it (objectui#3127).
    // `FIELD_DEFAULTS` in `packages/fields/src/widgets/useFieldTranslation.ts`
    // carries the same English value for provider-less rendering.
    dateTime: {
      impossibleDay:
        'The stored value "{{value}}" is not a real date. Pick a date and time to replace it.',
    },
    // objectui#12622 — the record form's date picker: its two shortcuts,
    // the clear / calendar buttons' accessible names, and the notice for
    // typed text that names no date ({{format}} is the locale pattern).
    datePicker: {
      today: 'Today',
      tomorrow: 'Tomorrow',
      nextWeek: 'Next week',
      clearPick: 'Clear',
      clear: 'Clear date',
      openCalendar: 'Open calendar',
      time: 'Time',
      hour: 'Hour',
      minute: 'Minute',
      invalid:
        'Not saved: "{{value}}" is not a date. Type it as {{format}}, or pick one from the calendar.',
    },
    timePicker: {
      openClock: 'Open time picker',
      invalid:
        'Not saved: "{{value}}" is not a time. Type it as {{format}}, or pick one from the clock.',
    },
    number: {
      badInput:
        'Not saved: the text in this box is not a number. Enter a plain decimal (example: {{example}}).',
    },
    // objectui#3342 — the tags widget's input hint, shown while the tag list
    // is empty. The author-declared `field.placeholder` always wins over this.
    tags: {
      placeholder: 'Type and press Enter to add…',
      add: 'Add {{value}}',
    },
    color: {
      swatches: 'Colors',
      custom: 'Custom color',
    },
    // objectui#4028 — `AddressField`'s five sub-labels, previously English
    // string literals with no key at all: on a Chinese console every address
    // field showed five English words in the middle of an otherwise fully
    // translated form, and an app had NO way to reach them. The parts are not
    // fields on the object (`billing_address` is a single `address` column),
    // so there was nothing for a translation bundle to key on and no
    // `subLabels` property to declare — the only workaround left was to stop
    // using `Field.address()` and author five text fields, losing the
    // structured value, geocoding and map view.
    //
    // Values are byte-identical to the literals they replace, so English and
    // provider-less rendering are unchanged (`FIELD_DEFAULTS` in
    // `packages/fields/src/widgets/useFieldTranslation.ts` carries the same
    // five, which is what a host with no `I18nProvider` renders).
    //
    // The five INPUT PLACEHOLDERS that sat next to these labels are gone
    // rather than keyed — see the widget for that measurement.
    address: {
      street: 'Street Address',
      city: 'City',
      state: 'State / Province',
      postalCode: 'ZIP / Postal Code',
      country: 'Country',
    },
    // objectui#3406 — the accessible sentence of the textarea character
    // counter, rendered only when the field declares `maxLength`. The visible
    // text is `{count}/{max}` digits and needs no locale. ONE interpolated key
    // rather than assembled parts: ja and ko put the cap BEFORE the count
    // ("of {{max}} characters, {{count}}"), an order no code-side
    // concatenation can produce.
    //
    // objectui#3408 moved it off the `aria-live` region and onto the
    // textarea's `aria-describedby` — read once when focus lands, instead of
    // re-announced on every keystroke — and added `charactersRemaining` as the
    // one thing that IS still spoken while typing: after a pause, and only
    // inside the last 10% (or last 20 characters) of the cap.
    //
    // `charactersRemaining` is deliberately colon-form. `count` sends i18next
    // to plural lookup before the base key, and these packs declare the base
    // key only; a sentence whose grammar does not bend on the number is
    // correct at 1 without ten plural entries per pack.
    // objectui#11689 — `BooleanCellRenderer`'s own words (every list
    // surface draws them): the badge a status-named column (`active`,
    // `enabled`, …) shows for `false`, where `{{label}}` is the column label
    // the face is handed, and the completion indicator's accessible names.
    boolean: {
      offBadge: '{{label}} — Off',
      completed: 'Completed',
      notCompleted: 'Not completed',
    },
    textarea: {
      characterCount: 'Character count: {{count}} of {{max}}',
      charactersRemaining: 'Characters remaining: {{count}}',
    },
    // objectui#11131 — the line-items grid's default chrome (`GridField`):
    // its Add button, the read-only grid's empty state, and the list-mode
    // grid's empty state. An authored `addLabel` still wins over `addLine`,
    // and it fills the `{{label}}` hole (`detail.add` when none is authored).
    //
    // objectui#11145 — the rest of that chrome: the column chooser's heading,
    // the computed cell's tooltip, and the row actions. Each row action has
    // one key, read by both its `aria-label` and its `title`. The chooser's
    // button reads `table.columns`, the footer `form.masterDetail.total` and
    // the drag handle `view.dragToReorder`.
    //
    // objectstack#36004 — `columnHelp` names a column header's info button
    // with one short word; the help itself is the button's description, so it
    // stays out of the column name a screen reader reads with every cell.
    grid: {
      addLine: 'Add line',
      noItems: 'No items',
      noItemsAddHint: 'No items yet — click “{{label}}” to begin.',
      optionalColumns: 'Optional columns',
      computed: 'Computed',
      totalAwaitsSave: 'Lines without an amount are added to the total when you save',
      openRow: 'Open row',
      duplicateRow: 'Duplicate row',
      removeRow: 'Remove row',
      columnHelp: 'Help',
      untouchedHint: 'Dimmed lines aren’t counted or saved until you edit them.',
      refusedColumns: 'You don’t have permission to edit: {{columns}}.',
    },
  },
  table: {
    rowsPerPage: 'Rows per page',
    noRows: 'No rows to display',
    sortAsc: 'Sort ascending',
    sortDesc: 'Sort descending',
    columns: 'Columns',
    exportCSV: 'Export CSV',
    selectRow: 'Select row',
    selectAllRows: 'Select all rows',
    rowActions: 'Row actions',
    filterByColumn: 'Filter by this column',
    hideColumn: 'Hide column',
    moveColumnLeft: 'Move left',
    moveColumnRight: 'Move right',
    pageInfo: 'Page {{current}} of {{total}}',
    firstPage: 'First page',
    previousPage: 'Previous page',
    nextPage: 'Next page',
    lastPage: 'Last page',
    totalRecords: '{{count}} total',
    noResults: 'No results found',
    noResultsHint: 'Try adjusting your filters or search query.',
    cancelAll: 'Cancel All',
    saveAll: 'Save All ({{count}})',
    addRecord: 'Add record',
    open: 'Open',
    search: 'Search…',
    modified: '{{count}} row modified',
    modified_one: '{{count}} row modified',
    modified_other: '{{count}} rows modified',
    saved: '{{count}} row saved',
    saved_one: '{{count}} row saved',
    saved_other: '{{count}} rows saved',
    saveFailed: 'Save failed',
    selected: '{{count}} selected',
    selected_one: '{{count}} selected',
    selected_other: '{{count}} selected',
    edit: 'Edit',
    delete: 'Delete',
    // The inline-edit row buttons and the hover open affordance (#25916).
    openRecord: 'Open record',
    cancelChanges: 'Cancel changes',
    saveRow: 'Save row',
    cellReadOnly: 'This cell can\'t be edited here.',
    // objectstack#36023 — why a list cell's typed value was not saved, under the editor.
    cellNotNumber: 'Enter a number.',
    cellInvalid: 'This value isn\'t valid.',
    // objectstack#36289 — a list cell's menu, and why its Paste left the cell as it was.
    copyCell: 'Copy',
    pasteCell: 'Paste',
    clearCell: 'Clear',
    pasteNotValue: 'The copied text can\'t go in this cell.',
    pasteUnavailable: 'The browser didn\'t let the list read the clipboard. Select the cell and press Ctrl+V (⌘V) to paste.',
    cellHasNoEmpty: 'This cell is either on or off, so it can\'t be left empty.',
    rangeSelected: 'Selected {{rows}} rows by {{columns}} columns',
    // objectstack#35685 — a list cell's own save state, and the way out of a rule the list cannot complete.
    cellSaving: 'Saving…',
    cellSaved: 'Saved',
    // objectstack#35689 — what the list's live region says when cells saved.
    cellSavedAnnouncement: 'Saved: {{fields}}',
    openRecordToFinish: 'Open the record to finish this change',
  },
  grid: {
    // objectstack#35684 — why a list cell opens no editor, said on the cell.
    readOnlyReason: {
      readonly: 'This field is read-only.',
      computed: 'This value is calculated, so it can\'t be edited.',
      notInline: 'This field can\'t be edited in a list. Open the record to change it.',
      noFieldPermission: 'You don\'t have permission to edit this field.',
      viewOff: 'Editing in the list is turned off for this view.',
      preview: 'Cells can’t be edited in this preview.',
      designMode: 'Records can’t be changed in Design mode.',
      objectReadOnly: 'These records can\'t be edited here.',
      noPermission: 'You don\'t have permission to edit these records.',
      closedLocked: 'This record can\'t be changed or deleted in its current status.',
      approvalLocked: 'This record is locked while it\'s in approval.',
      checking: 'Checking whether this record can be edited…',
      noRecordPermission: 'You don\'t have permission to edit this record.',
    },
    // objectstack#35685 — the confirm before a list cell moves a state-machine field.
    stateChange: {
      title: 'Change {{field}}?',
      description: '{{field}} changes from {{from}} to {{to}}. Saving may trigger related automation.',
      confirm: 'Change',
      cancel: 'Cancel',
    },
    // `grid.range.*` is the lazy `grid-range` namespace, `../namespaces/grid-range/`.
    actions: 'Actions',
    edit: 'Edit',
    delete: 'Delete',
    changeOwner: 'Change Owner',
    moveCompany: 'Move to Another Company',
    export: 'Export',
    exportAs: 'Export as {{format}}',
    loading: 'Loading grid…',
    errorLoading: 'Error loading grid',
    pullToRefresh: 'Pull to refresh',
    refreshing: 'Refreshing…',
    openRecord: 'Open record',
    recordUnavailable: '{{object}} · record unavailable',
    openMenu: 'Open menu',
    bulkSelected: '{{count}} selected',
    bulkSelected_one: '{{count}} selected',
    bulkSelected_other: '{{count}} selected',
    bulkSelectedAllMatches: '{{count}} selected (all matches)',
    bulkClear: 'Clear',
    bulkAllOnPage: 'All {{count}} on this page are selected.',
    bulkAllOnPage_one: '{{count}} record on this page is selected.',
    bulkAllOnPage_other: 'All {{count}} on this page are selected.',
    bulkSelectAllMatching: 'Select all {{count}} matching',
    bulkAllMatchingSelected: 'All {{count}} matching records are selected.',
    bulkSelectAllMatchingCapped: 'Select the first {{cap}} of {{total}} matching',
    bulkAllMatchingSelectedCapped: 'Only the first {{cap}} of {{total}} matching records will be processed.',
    bulkSelectedAllMatchesCapped: '{{cap}} selected (of {{total}} matches)',
    bulkActions: 'Bulk actions',
    // objectstack#35554 — the list page bar while rows are selected.
    selectedCount: '{{count}} selected',
    selectedCount_one: '{{count}} selected',
    selectedCount_other: '{{count}} selected',
    selectedAllLoaded: 'All {{count}} loaded records are selected.',
    selectedAllLoaded_one: 'The {{count}} loaded record is selected.',
    selectedAllLoaded_other: 'All {{count}} loaded records are selected.',
    selectAllTotal: 'Select all {{total}}',
    empty: 'Empty',
    yes: 'Yes',
    no: 'No',
    systemFields: 'System',
    rowHeight: {
      current: 'Row height: {{mode}}',
      compact: 'Compact',
      short: 'Short',
      medium: 'Medium',
      tall: 'Tall',
      extraTall: 'Extra tall',
    },
    // A column that shows a field of the related record.
    relatedColumn: {
      noAccess: 'No access',
      fieldGone: '{{column}} (field no longer exists)',
      sortUnsupported: 'Sorting by a related field isn\'t supported yet',
    },
    // objectui#10881 — the grouped grid's two refusals: over a data source
    // that cannot answer the group header query, and over rows a host
    // handed in while declaring them one page of more. `queryGroupHeaders`
    // is the member's name and stays untranslated.
    grouping: {
      needsHeaderQuery:
        'This view is grouped, but its data source does not implement queryGroupHeaders, so the groups cannot be counted. Remove the grouping to show the records.',
      needsWholeRows:
        'Grouping needs every record, but this grid was handed one page of them, so the groups cannot be counted. Hand in every record, or let the grid fetch them from a data source that implements queryGroupHeaders.',
      draftOnly: 'Not grouped by {{fields}}: it exists only in the draft until you publish.',
      moreGroupsNotLoaded: 'More groups were not loaded: this view has more groups than the server returns in one read, so only some are listed.',
    },
    // Column-footer aggregate prefixes, keyed by the spec's `ColumnSummary`
    // vocabulary (objectui#4024). The footer already formatted its NUMBER
    // through the locale-aware formatter and then put a hardcoded English
    // `Avg: ` / `Sum: ` in front of it.
    //
    // `pattern` is a key rather than a `': '` baked into the renderer: the
    // separator is translatable content — ja/zh set a fullwidth colon, ar runs
    // right-to-left — so a pack owns the whole shape. Same reasoning as
    // `collaboration.resolvedSuffix` below.
    //
    // `pagePattern` is `pattern` for a figure that covers only the page on
    // screen of a larger matched set — the footer's fallback when the server
    // cannot answer the whole set's figure (objectui#12081 item 3). A whole
    // pattern rather than a suffix, for the same reason: where the scope sits
    // is the pack's.
    //
    // `countEmpty`/`percentEmpty` (and the filled pair) deliberately share a
    // word: the trailing `%` is what tells the two families apart on screen,
    // exactly as the renderer's own comment says.
    summary: {
      pattern: '{{label}}: {{value}}',
      pagePattern: '{{label}} (this page): {{value}}',
      count: 'Count',
      countEmpty: 'Empty',
      countFilled: 'Filled',
      countUnique: 'Unique',
      countLead: 'Count {{value}}',
      percentEmpty: 'Empty',
      percentFilled: 'Filled',
      sum: 'Sum',
      avg: 'Avg',
      min: 'Min',
      max: 'Max',
      earliest: 'Earliest',
      latest: 'Latest',
      pageName: '{{label}} (this page)',
      calculate: 'Add calculation',
      none: 'None',
      menuPercentEmpty: 'Percent empty',
      menuPercentFilled: 'Percent filled',
      countTrue: 'Yes',
      countFalse: 'No',
      menuCountTrue: 'Count of Yes',
      menuCountFalse: 'Count of No',
    },
    toolbar: {
      densityMode: 'Density',
      densityCompact: 'Compact',
      densityComfortable: 'Comfortable',
      densitySpacious: 'Spacious',
      densityCycleHint: '{{label}} (click to cycle)',
      densityCycleShortHint: 'Click to cycle',
    },
    // `grid.import.*` is the lazy `grid-import` namespace, `../namespaces/grid-import/`.
    bulk: {
      confirmDefault: 'This will apply to {{count}} record(s).',
      confirmDefault_one: 'This will apply to {{count}} record.',
      confirmDefault_other: 'This will apply to {{count}} records.',
      confirmDelete: '{{count}} record(s) will be deleted.',
      confirmDelete_one: '{{count}} record will be deleted.',
      confirmDelete_other: '{{count}} records will be deleted.',
      overLimit: 'Selection ({{count}}) exceeds the action limit ({{limit}}). Reduce the selection to proceed.',
      affectedRecords: 'Affected records ({{count}}):',
      skippedIneligible: '{{count}} selected record(s) are not eligible for this action and will be skipped.',
      skippedIneligible_one: '{{count}} selected record is not eligible for this action and will be skipped.',
      skippedIneligible_other: '{{count}} selected records are not eligible for this action and will be skipped.',
      skippedNotOwned: '{{count}} selected record(s) are not owned by you and will be skipped.',
      skippedNotOwned_one: '{{count}} selected record is not owned by you and will be skipped.',
      skippedNotOwned_other: '{{count}} selected records are not owned by you and will be skipped.',
      deleteNotOverAll: "Can't delete with all records selected: some may not be owned by you.",
      rowFallback: 'Row {{index}}',
      andMore: '\u2026 and {{count}} more',
      processed: '{{count}} / {{total}} processed',
      processedFailed: ' \u00b7 {{count}} failed',
      undonePrefix: 'Undone \u2014 ',
      succeeded: 'Succeeded {{count}} / {{total}}',
      resultFailed: ' \u00b7 Failed {{count}}',
      succeededRecords: 'Records that succeeded',
      aggregateNotCompleted: 'The action did not complete for the selected records. Some records may already have been changed; the list shows their current values when you close this.',
      resultNotConfirmed: ' \u00b7 Not confirmed {{count}}',
      notConfirmedRecords: 'The action did not report on these records. Check their current values:',
      resultRefused: ' \u00b7 Refused {{count}}',
      refusedRecords: 'The action refused these records:',
      resultPaused: ' \u00b7 Waiting for input {{count}}',
      pausedRecords: 'These records are waiting for input. Their screens open one after another:',
      aggregateUnreadable: 'The action finished, but its result could not be read, so it is not known which records were changed. The list shows their current values when you close this.',
      retry: 'Retry',
      downloadErrorCsv: 'Download error CSV',
      cancel: 'Cancel',
      back: 'Back',
      next: 'Next',
      run: 'Run',
      running: 'Running\u2026',
      undo: 'Undo',
      undoing: 'Undoing\u2026',
      done: 'Done',
      loading: 'Loading\u2026',
    },
  },
  calendar: {
    today: 'Today',
    month: 'Month',
    week: 'Week',
    day: 'Day',
    allDay: 'All Day',
    newEvent: 'New event',
    moreEvents: '+{{count}} more',
    unscheduled: 'Unscheduled ({{count}})',
    loading: 'Loading calendar…',
    loadError: 'Error: {{message}}',
    configRequired: 'Calendar configuration required. Please specify startDateField, the calendar\'s one required key; the event title resolves without titleField.',
    configRequiredHint: 'It belongs on the view\'s calendar block. An interface page has no calendar slot of its own: point its sourceView at a view that declares one.',
    eventDetails: 'Event Details',
    pullToRefresh: 'Pull to refresh',
    refreshing: 'Refreshing…',
    onDate: 'On {{date}}',
    eventTitle: 'Title',
    eventTitlePlaceholder: 'What\'s this event about?',
    creating: 'Creating…',
    titleRequired: 'Title is required',
    // A drag-to-reschedule the server refused because the record is gone for
    // this session: deleted, or no longer visible to it. `{{object}}` is the
    // object's label; with none to show, `form.recordNotFoundOrHidden` is used.
    rescheduleNotFound: 'This {{object}} record no longer exists, or you no longer have access to it.',
    a11y: {
      region: 'Calendar',
      grid: 'Calendar grid',
      goToToday: 'Go to today',
      previousPeriod: 'Previous period',
      nextPeriod: 'Next period',
      currentDate: 'Current date: {{date}}',
      dayCell: '{{date}}, {{count}} events',
      dayCell_one: '{{date}}, {{count}} event',
      dayCell_other: '{{date}}, {{count}} events',
      resizeEventEnd: 'Resize event end',
      resizeEventEndHint: 'Drag to change end date',
      resizeStart: 'Resize start',
      resizeEnd: 'Resize end',
    },
  },
  list: {
    loading: 'Loading records…',
    notPermitted: 'Insufficient permissions to view list.',
    recordCount: '{{count}} records',
    recordCount_one: '{{count}} record',
    recordCount_other: '{{count}} records',
    // objectstack#27355 — a windowed calendar's footer: the count is the records
    // loaded for the dates it draws, not the records the view matches.
    calendarRecordCount: '{{count}} records loaded for these dates',
    calendarRecordCount_one: '{{count}} record loaded for these dates',
    calendarRecordCount_other: '{{count}} records loaded for these dates',
    addRecord: 'Add record',
    // objectui#12703 — the compact list's footer link to the object's list or the block's view.
    viewAll: 'View all',
    // objectstack#26613 — the capped list's footer link, with the records the list holds.
    viewAllCount: 'View all {{count}} records',
    viewAllCount_one: 'View {{count}} record',
    viewAllCount_other: 'View all {{count}} records',
    tabs: 'Tabs',
    allRecords: 'All Records',
    sittingInQueue: 'In a queue',
    sittingInQueueHint: 'Show only records waiting in a queue for someone to claim them',
    // objectui#13405 — the synthetic trailing tab a `showAllRecords` user-filter bar adds.
    userFilters: {
      allRecords: 'All records',
      // objectstack#44828 — The tab bar's own words: the empty note, and adding or removing a tab.
      noFields: 'No filter fields',
      removeTab: 'Remove tab',
      removeNamedTab: 'Remove tab {{label}}',
      addFilterTab: 'Add filter tab',
      addTabHint: 'Name this tab. It keeps the filters applied right now, and lives in this session only.',
      tabName: 'Tab name',
      addTab: 'Add tab',
    },
    search: 'Search',
    filter: 'Filter',
    filterRecords: 'Filter Records',
    filterActive: 'Filter, {{count}} active',
    filterActive_one: 'Filter, {{count}} active',
    filterActive_other: 'Filter, {{count}} active',
    sort: 'Sort',
    sortRecords: 'Sort Records',
    sortByIdSuffix: '(by ID)',
    sortRelationalHint:
      'Columns that link to another record are not listed: they can only be sorted by the stored ID, not by the name shown in the cell. To sort by that name, denormalize it onto this object as a stored field, written when the source changes, and sort by that. Not a formula field: it is virtual, so no column is stored for it and the server refuses to sort by one.',
    sortRelationalPicked: 'A linked column sorts by the stored ID, not the name shown.',
    resetSortToDefault: 'Reset to view default',
    group: 'Group',
    groupBy: 'Group By',
    export: 'Export',
    exportAs: 'Export as {{format}}',
    // objectstack#44901 — the disabled Export entry: its reason, and the link that gives the right.
    exportGrantNeeded: 'Exporting needs its own permission. You can turn it on in a permission set.',
    openPermissionSets: 'Open permission sets',
    color: 'Color',
    rowColor: 'Row Color',
    colorByField: 'Color by field',
    clear: 'Clear',
    none: 'None',
    hideFields: 'Hide fields',
    noItems: 'No items found',
    noItemsMessage: 'There are no records to display. Try adjusting your filters or adding new data.',
    firstRunTitle: 'Nothing here yet',
    firstRunMessage: 'Create your first record to get started.',
    noMatches: 'No matching records',
    noMatchesMessage: 'No records match your current filters or search. Try adjusting or clearing them.',
    clearSearch: 'Clear search',
    clearFilters: 'Clear filters',
    viewFilterNoMatchesMessage: 'No records match this view’s filter.',
    ownedNoneTitle: 'Nothing of yours yet',
    ownedNoneMessage: 'This view lists only records that are yours, and you don’t have any yet.',
    noneVisibleTitle: 'No records you can see',
    noneVisibleMessage: 'There are no records here that you have access to. If you expected to see some, ask your administrator for access.',
    loadErrorTitle: 'Couldn\u2019t load records',
    loadErrorMessage: 'Something went wrong while loading this data. Check your connection and try again.',
    loadErrorForbiddenTitle: 'You don\u2019t have access',
    loadErrorForbiddenMessage: 'You don\u2019t have permission to view these records. Contact your administrator if you think you should have access.',
    loadErrorUnauthorizedTitle: 'Sign in required',
    loadErrorUnauthorizedMessage: 'Your session has expired or you are signed out. Sign in again to view these records.',
    loadErrorRejectedTitle: 'This view’s query was rejected',
    loadErrorRejectedMessage: 'The server could not process this view’s filter or query options. Clearing the filters usually fixes it; if the view is saved this way, an administrator needs to correct it.',
    loadErrorUnknownColumnMessage: 'The column “{{column}}” shows the field “{{field}}”, which {{object}} does not have. An administrator needs to correct or remove the column in this view.',
    loadErrorUnknownFieldMessage: 'This view’s query names the field “{{field}}”, which {{object}} does not have. Clearing the filters usually fixes it; if the view is saved this way, an administrator needs to correct it.',
    loadErrorConditionRefusedMessage: 'The condition on “{{field}}” cannot be used in this list. Remove it to see the list. If the view itself sets it, an administrator has to change the view.',
    loadErrorRelatedLimitTitle: 'Too many related records match',
    loadErrorRelatedLimitMessage: 'More than {{limit}} records in “{{lookup}}” match this filter. Narrow the condition on “{{lookup}}” to see this list.',
    loadErrorRelatedUnsupportedTitle: 'This list cannot be filtered by a related record’s field',
    loadErrorRelatedUnsupportedMessage: 'Remove the condition on a field of “{{lookup}}” and filter by a field of this list instead.',
    loadErrorRelatedClosedTitle: 'This list cannot be filtered by a field of “{{lookup}}”',
    loadErrorRelatedClosedMessage: 'The records in “{{lookup}}” are not open to filtering. Remove the condition on “{{lookup}}” to see this list. If the view itself sets it, an administrator has to change the view.',
    loadErrorApiDisabledTitle: 'This object isn’t available through the API',
    loadErrorApiDisabledMessage: 'This page can’t load its records because the object is not exposed through the API. That is a setting on the object itself, not a permission — an administrator has to enable API access for it before this page can work.',
    refreshFailed: 'Couldn\u2019t refresh these records. They may be out of date.',
    retry: 'Retry',
    managedBy: {
      system: {
        title: 'Nothing here yet',
        message:
          'Entries appear automatically when their source action runs (e.g. Submit for Approval, Share, Invite). Trigger one of those on a source record to create a row.',
      },
      appendOnly: {
        title: 'No events recorded',
        message:
          'This is an immutable audit log. Rows are written by the platform when events occur — you can export the history but cannot create entries from here.',
      },
      betterAuth: {
        title: 'No identity records',
        message:
          'These records are created by the authentication provider — through sign-in, provisioning, and security flows — not added by hand here.',
      },
      betterAuthUser: {
        title: 'No users yet',
        message:
          'User accounts are provisioned by the authentication provider, not created here. Invite teammates to your organization and they appear automatically on first sign-in (SSO just-in-time provisioning). App end-users arrive when they sign up through your app.',
      },
      betterAuthTeam: {
        title: 'No teams yet',
        message:
          'Teams group members within an organization. Create one with “Create Team”, or they arrive through your auth provider’s organization and SSO provisioning flows.',
      },
    },
    showAll: 'Show all',
    refresh: 'Refresh',
    pullToRefresh: 'Pull to refresh',
    refreshing: 'Refreshing…',
    share: 'Share',
    sharingLockedBy: 'Locked by {{user}}',
    print: 'Print',
    hideFieldsTitle: 'Hide Fields',
    dataLimitReached: 'Showing first {{limit}} records. More data may be available.',
    display: 'Display',
    options: 'Options',
    viewSettings: 'View settings',
    layout: 'Layout',
    resetToViewDefault: 'Reset to view default',
    addGroup: 'Add group field',
    noGroupableFields: 'No field here can group the list',
    collapsedByDefault: 'Collapsed by default',
    removeGroup: 'Remove',
    groupingUnstoredNotice: 'This list cannot be grouped by {{fields}}: its value is calculated when shown, not stored. The list is shown without that grouping.',
    groupingUnstoredRemove: 'Remove from grouping',
    draftOnlyQueryDropped: 'Not filtered or sorted by {{fields}}: it exists only in the draft until you publish.',
    withheldFieldsLeftOut: 'Not shown, filtered, sorted or grouped by {{fields}}: the package that adds it is disabled. It comes back when the package is enabled.',
    relatedConditionLeftOut: 'A field in this filter is not available. The list is shown without that condition.',
    inlineEditShort: 'Edit inline',
    inlineEditLabel: 'Edit records inline (click a cell to edit)',
    // The list's Options menu.
    optionsMenu: {
      // objectstack#36370 — a board's own settings.
      kanbanLaneField: "Columns by",
      kanbanLanes: "Visible columns",
      kanbanCardFields: "Card fields",
      kanbanAddCardField: "Add field",
      kanbanShowFieldLabels: "Show field names",
      kanbanHideEmptyFields: "Hide empty fields",
      kanbanFooterComments: "Show comment count",
      kanbanFooterAttachments: "Show attachment count",
      kanbanSummary: "Column summary",
      kanbanSummaryAvg: "Average",
      kanbanSummaryMin: "Minimum",
      kanbanSummaryMax: "Maximum",
      kanbanHiddenLanes: "Hidden columns",
      kanbanHiddenLanesHint: "Cards of a hidden column show under Uncategorized.",
      viewName: 'View name',
      fields: 'Fields',
      fieldsShown: '{{count}} shown',
      fieldsShown_one: '{{count}} shown',
      fieldsShown_other: '{{count}} shown',
      rowHeight: 'Row height',
      rowHeightCompact: 'Compact',
      rowHeightStandard: 'Standard',
      rowHeightSpacious: 'Spacious',
      more: 'More',
      restoreDefaults: 'Restore defaults',
      shownColumns: 'Shown columns',
      addColumn: 'Add column',
    },
  },
  managedByBadge: {
    // objectstack#39047: the badge names Editable or Read-only; the bucket's
    // `short` labels below stay published, unread.
    editable: {
      short: 'Editable',
    },
    readOnly: {
      short: 'Read-only',
    },
    synced: {
      title: 'Synced from another system',
      body: 'A sync writes these records, so they are read-only here. Change them in the source system; the next sync brings the change over.',
      note: 'Synced from another system, read-only here. Edit it there',
    },
    config: {
      short: 'Configured here',
      title: 'Administrator configuration',
      body: 'These rows define how the platform behaves at runtime. Author them here; the runtime data they produce lives in a separate table.',
    },
    system: {
      short: 'System-managed',
      title: 'Managed by the platform',
      body: 'Rows here are created automatically when actions run on the source record. The list below is a read-only monitoring surface — row-level actions (Approve, Recall, Resend, …) live on each row.',
    },
    systemWritable: {
      short: 'Built in · editable',
      title: 'Platform-defined, admin-writable',
      body: "This object's schema is defined by the platform, but its rows are yours to create and edit here. Who may write is governed by delegated administration and record-level security, not by this badge.",
    },
    appendOnly: {
      short: 'Read-only · Audit log',
      title: 'Read-only historical record',
      body: "Immutable audit log. Rows cannot be created, edited, or deleted from the UI — they're written by the platform when events occur. Use Export to download for compliance review.",
    },
    betterAuth: {
      short: 'Via identity service',
      title: 'Written through the built-in identity service',
      body: "This object's schema belongs to {{provider}}, the platform's built-in identity service. Create and change these records with the actions on this page, or through sign-in, invitation and security flows; every one of them goes through that service. Editing the table directly would bypass password hashing, session validation, two-factor checks and audit hooks.",
    },
  },
  kanban: {
    // objectstack#36370 — the lane header's 「+」 and 「⋯」 menu, and an empty lane's create row.
    laneMenu: {
      actions: "{{column}} column actions",
      collapse: "Collapse column",
      expand: "Expand column",
      hide: "Hide column",
      hideHint: "Its cards move to Uncategorized",
      createIn: "New record in {{column}}",
      create: "New",
    },
    // objectstack#36423 — a card's foot counts (`kanban.cardFooter`).
    cardFooter: {
      comments: "Open comments: {{count}}",
      attachments: "Attachments: {{count}}",
    },
    addCard: 'Add card',
    addColumn: 'Add column',
    moveCard: 'Move card',
    noCards: 'No cards',
    notLoaded: 'Cards not loaded: {{count}}',
    columnCards: '{{column}} cards',
    laneCards: '{{column}} - {{lane}} cards',
    dropBlocked: 'A card in {{from}} cannot be moved to {{to}}.',
    cardTitlePlaceholder: 'Enter card title…',
    uncategorized: 'Uncategorized',
    // objectstack#44828 — the badge of a lane over its `limit`, the board's
    // accessible names, and its failed load.
    laneFull: 'Full',
    boardLabel: 'Kanban board',
    swimlaneBoardLabel: 'Kanban board with swimlanes',
    loadError: 'Error loading kanban data: {{message}}',
    loadMore: 'Load more',
    columns: 'columns',
    requiredFieldsTitle: 'Complete required fields',
    requiredFieldsDescription: 'This move makes the fields below required. Fill them in to continue.',
    dnd: {
      start: 'Picked up {{card}} in {{column}}.',
      overCard: 'Moving {{card}} over {{target}} in {{column}}.',
      overColumn: 'Moving {{card}} over {{column}}.',
      overNone: 'Moving {{card}}. It is not over a column.',
      moved: 'Moved {{card}} to {{column}}.',
      dropped: 'Dropped {{card}}. It stays in {{column}}.',
      cancelled: 'Cancelled moving {{card}}. It stays in {{column}}.',
      untitledCard: 'an untitled card',
      unnamedColumn: 'an unnamed column',
      instructions: 'To move this card to another column, drag it with a pointer or by touch.',
      dragging: 'Dragging {{card}}',
    },
  },
  timeline: {
    bucket: {
      earlier: 'Earlier',
      today: 'Today',
      tomorrow: 'Tomorrow',
      thisWeek: 'This week',
      nextWeek: 'Next week',
      later: 'Later',
      noDate: 'No date',
      unassigned: 'Unassigned',
    },
    scale: {
      week: 'Week {{n}}',
      quarter: 'Q{{quarter}} {{year}}',
    },
    gantt: {
      rowLabel: 'Items',
      unusableRange: {
        malformedDate:
          'Unusable gantt date range — {{path}} is {{value}}, which is not a valid date. Every gantt date has to parse: the startDate and endDate on every row item, plus any minDate / maxDate pinned on the schema.',
        malformedRow:
          'Unusable gantt rows — {{path}} is {{value}}, which is not a row shape. A gantt draws items as a list of rows, every row as an object with a label and its own items, and every row\'s items as a list of bars; a null, a number, a string or a plain object in any of those places cannot be drawn.',
        inverted:
          'Unusable gantt date range — minDate {{minDate}} is after maxDate {{maxDate}}. A pinned minDate / maxDate overrides the range computed from the rows, so this axis has no columns and no bar can be placed on it; swap the two values.',
      },
    },
    unsupported: {
      objectBoundGantt: 'Unsupported variant "gantt" — an object-bound timeline renders the feed variants ({{variants}}). Gantt needs literal rows, each with its own nested items, so the gantt axis (scale) has no effect here.',
    },
    unconfigured: {
      noDateAxis: 'Timeline date axis required — this view declares no date field, and an object-bound timeline will not invent one. Declare one of: {{fields}}. The first is the spec spelling; the rest are legacy aliases.',
    },
    // objectstack#44828 — the object timeline's loading and failure states, and
    // its record drawer's heading.
    loadError: 'Error loading timeline: {{message}}',
    loading: 'Loading timeline…',
    itemTitle: 'Timeline Item',
  },
  gantt: {
    loading: 'Loading Gantt chart…',
    column: {
      taskName: 'Task Name',
      start: 'Start',
      end: 'End',
    },
    toolbar: {
      prevPeriod: 'Previous period',
      nextPeriod: 'Next period',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      jumpToToday: 'Jump to today',
      today: 'Today',
      thisWeek: 'This week',
      thisMonth: 'This month',
      showTaskList: 'Show task list',
      hideTaskList: 'Hide task list',
      viewMode: 'Timeline granularity',
      enterFullscreen: 'Enter fullscreen',
      exitFullscreen: 'Exit fullscreen',
      criticalPath: 'Highlight critical path',
      autoSchedule: 'Auto-schedule dependencies',
      exportPng: 'Export as PNG',
      exportPdf: 'Export PDF',
      saveLayout: 'Save layout',
      refresh: 'Refresh',
      undo: 'Undo',
      redo: 'Redo',
    },
    viewMode: {
      day: 'Day',
      week: 'Week',
      month: 'Month',
      quarter: 'Quarter',
      year: 'Year',
    },
    row: {
      expand: 'Expand',
      collapse: 'Collapse',
      open: 'Open details',
    },
    aria: {
      taskList: 'Task list',
      refreshing: 'Refreshing…',
    },
    tooltip: {
      days: 'd',
    },
    menu: {
      view: 'View details',
      edit: 'Edit inline',
      delete: 'Delete',
      addPredecessor: 'Add predecessor…',
      addSuccessor: 'Add successor…',
      removeDependency: 'Remove dependency',
      noCandidates: 'No available tasks',
      searchTasks: 'Search tasks…',
    },
    delete: {
      title: 'Delete this task?',
      body: '"{{title}}" will be permanently removed. This action cannot be undone.',
      cancel: 'Cancel',
      confirm: 'Delete',
      deleting: 'Deleting…',
    },
    drawer: {
      fallbackTitle: 'Task Details',
    },
    linkType: {
      fs: 'Finish → Start',
      ss: 'Start → Start',
      ff: 'Finish → Finish',
      sf: 'Start → Finish',
    },
    linkEnd: {
      start: 'start',
      end: 'end',
    },
    link: {
      rejected: {
        self: 'A task cannot depend on itself.',
        locked: 'This row is locked and cannot take a new dependency.',
        group: 'A summary row cannot take a dependency — link one of its tasks instead.',
        cycle: 'That link would create a circular dependency.',
      },
    },
    conflict: {
      title: 'Schedule conflict',
      body: 'This move conflicts with dependency constraints. Auto-reschedule {{count}} affected task(s)?',
      body_one: 'This move conflicts with dependency constraints. Auto-reschedule {{count}} affected task?',
      body_other: 'This move conflicts with dependency constraints. Auto-reschedule {{count}} affected tasks?',
      confirm: 'Auto-reschedule',
      cancel: 'Keep as is',
    },
    autoScheduleDlg: {
      title: 'Auto-schedule',
      body: 'Shift {{count}} task(s) later to satisfy dependency links?',
      body_one: 'Shift {{count}} task later to satisfy dependency links?',
      body_other: 'Shift {{count}} tasks later to satisfy dependency links?',
      skipped: '{{count}} locked task(s) also violate links and were skipped.',
      skipped_one: '{{count}} locked task also violates links and was skipped.',
      skipped_other: '{{count}} locked tasks also violate links and were skipped.',
      confirm: 'Apply',
      cancel: 'Cancel',
      none: 'All dependencies satisfied — nothing to reschedule.',
    },
    resource: {
      header: 'Resource',
      peak: 'Peak',
      over: 'overloaded',
      empty: 'No tasks to allocate.',
    },
    quickFilter: {
      all: 'All',
      clear: 'Clear filters',
      empty: 'No options',
      // SINGLE braces on purpose: the ObjectGantt call site resolves these
      // with a literal `.replace('{shown}', …)`, not i18next interpolation.
      // The last key in the gantt namespace on that idiom — `conflict.body`
      // and the two `autoScheduleDlg` counts moved to `{{count}}` + i18next
      // interpolation in objectui#4157, where the single-brace call site met
      // a `{{count}}` pack and rendered a literal `{2}`.
      resultSummary: 'Showing {shown} / {total} tasks',
    },
    readOnly: 'Read-only',
    readOnlyHint: 'Editing is disabled for this view.',
    lockedHint: 'No edit permission',
    writeFailed: 'Save failed — the change was rolled back',
  },
  view: {
    editViewConfig: 'Edit view config',
    selectView: 'Select view',
    showViewConfig: 'View config',
    rename: 'Rename',
    duplicateView: 'Duplicate View',
    shareView: 'Share View',
    setAsDefault: 'Set as Default',
    pinView: 'Pin View',
    unpinView: 'Unpin View',
    changeViewType: 'Change View Type',
    deleteView: 'Delete View',
    addView: 'Add View',
    moreViews: '{{count}} more',
    manageViews: 'Manage views',
    manageAllViews: 'Manage shared views…',
    manageViewsDescription: 'Reorder, rename, pin, or delete the shared views of this object. Your own views are renamed and deleted in the view switcher, under “My views”.',
    searchViews: 'Search views',
    addNewView: 'Add new view',
    done: 'Done',
    noViewsFound: 'No views match your search.',
    // objectstack#27594 — the list title's view switcher.
    switcher: {
      label: 'Views',
      pinned: 'Pinned',
      recent: 'Recent',
      pin: 'Pin: open this view by default',
      unpin: 'Unpin: the list opens its default view again',
      inMenu: 'Already in the menu',
      // objectstack#29635 — the reader's own views (My views).
      myViews: 'My views',
      myViewName: 'View name',
      // The view dropdown's groups, its 「Add view」 entry and the in-place create card.
      sharedViews: 'Shared views',
      addView: 'Add view',
      typeLabel: 'View type',
      includeCurrent: 'Include the current filters and sort',
      scopeShared: 'Shared',
      scopeHint: 'Shared views are seen by everyone who can see this list, unless the view is limited to the holders of a capability',
      // objectstack#34908 — who a shared view reaches: the capability picker and its position preview.
      audienceLabel: 'Who sees this view',
      audienceEveryone: 'Everyone who can see this list',
      audienceAdd: 'Limit to a capability…',
      audienceAllAdded: 'All capabilities added',
      audienceLoading: 'Loading capabilities…',
      audienceLoadFailed: 'The capabilities could not be loaded, so none can be added: {{message}}',
      audienceNone: 'No capability is defined yet. Capabilities are granted on permission sets, in Setup.',
      audienceGrantedBy: 'Granted by {{sets}}',
      audienceRemove: 'Remove {{name}}',
      audiencePositions: '{{positions}} will see this view',
      audienceNoPosition: 'No single position holds every picked capability: only people who hold all of them, directly or through several positions, will see this view',
      audienceSelf: 'This applies to you too: if you do not hold every capability picked, the view leaves your own list once it is created',
      audiencePositionsUnread: 'The positions could not be read, so who will see this view is not shown',
      // objectstack#36409 — a shared view's name already taken, and a view that is gone.
      shareNameTaken: 'An unpublished draft already uses this view’s name, so nothing was shared. Give the view another name and try again.',
      viewGone: 'The view you opened is no longer available, so the list shows its default view.',
      create: 'Create',
    },
    dragToReorder: 'Drag to reorder',
    defaultView: 'Default view',
    defaultBadge: 'default',
    customizedBadge: 'customized',
    customizedTitle: 'Changed here: everyone sees this copy instead of the version its package ships.',
    restoreFactory: 'Restore factory version',
    tabActionsFor: 'View actions for {{name}}',
    readonlyAriaLabel: 'Read-only view',
    readonlyTooltip: 'System view — defined in code, read-only.',
    malformedFilter: 'This view’s filter is malformed, so no records are shown: the {{subject}} condition cannot be applied.',
    exportNotPermitted: 'You don\u2019t have permission to export these records. Contact your administrator if you think you should be able to.',
    // An export of related columns: some of their objects may be read but not exported.
    exportColumnsLeftOut: 'The exported file leaves out {{columns}}. You don\u2019t have permission to export the records these columns come from. Contact your administrator if you think you should be able to.',
    exportColumnsNotPermitted: 'You don\u2019t have permission to export the records these columns come from: {{columns}}. Contact your administrator if you think you should be able to.',
    // The same, where the object's own settings switch its export off. Said with a file made and without one.
    exportColumnsSwitchedOff: 'These columns can\u2019t be exported: {{columns}}. The records they come from are not open to export.',
    // The same, where there is nothing to write: the related record has no such field any more, or it is one no export serves.
    exportColumnsNotServed: 'The exported file leaves out {{columns}}. The related record no longer holds this information, or information of this kind can\u2019t be exported. Hide or remove these columns to stop seeing this message.',
    exportColumnsNothingToWrite: 'These columns hold nothing that can be exported: {{columns}}. The related record no longer holds this information, or information of this kind can\u2019t be exported. Hide or remove them, show at least one other column, and export again.',
    // Around the sentences above when no file was made. `reasons` is one or more of them.
    exportNoFile: 'No file was exported. {{reasons}}',
    exportFewerRecords: 'The exported file holds {{held}} of {{total}} records. To export the others, filter the list and export again.',
    exportTooLarge: 'Filter the list or show fewer columns, then export again. No file was made, because it would be too large.',
    // objectui#11605 — an object-bound block whose node names its object in
    // neither place (no own key, no `dataSource.object`). `{{property}}` is the
    // block's object key (`objectName`), interpolated and never translated; the
    // wording was `element.number.noObject`'s with the property as a hole,
    // before objectui#11880 dropped that notice's flat `object`.
    noObject: 'No object named: set {{property}} or dataSource.object.',
  },
  detail: {
    back: 'Back',
    edit: 'Edit',
    editInline: 'Edit',
    save: 'Save',
    saveChanges: 'Save changes',
    saving: 'Saving…',
    editFieldsInline: 'Edit fields',
    editInlineHint: 'Double-click to edit',
    // The record page's long-content panel (objectstack#40011).
    longContentMode: 'Editor mode',
    longContentWrite: 'Write',
    longContentPreview: 'Preview',
    longContentSource: 'Source',
    longContentExpand: 'Expand',
    longContentHint: '{{modifier}}↵ to save · Esc to cancel',
    longContentDiscardPrompt: 'Discard changes?',
    longContentKeepEditing: 'Keep editing',
    longContentDiscard: 'Discard',
    editInForm: 'Edit in form',
    lockedByApproval: 'Locked for approval',
    lockedTooltip: 'This record has a pending approval request; editing is locked',
    lockedByState: 'Not editable in its current state',
    lockedClosed: 'Locked',
    lockedClosedTooltip: 'This record can\'t be changed or deleted in its current status.',
    bodyTableRow: 'Row {{row}}',
    bodyTablesReadOnlyBulk: 'These line tables stay read-only while you edit: saving them together with the record needs bulk writes enabled on their objects. The record\'s own fields can still be edited and saved.',
    discardInlineEditsMessage: 'You have unsaved changes to this record\'s fields. Discard them to edit the whole record, or keep editing and save them first.',
    editWaitsForUpload: 'A file is still uploading. You can edit when it finishes.',
    writeStrippedTitle: 'Saved — but some fields did not take effect',
    writeWarningsTitle: 'Saved — with warnings',
    writeStrippedReadonly: 'Read-only, so it did not take effect: {{fields}}',
    writeStrippedByState: "Not editable in this record's current state, so it did not take effect: {{fields}}",
    writeStrippedPrimaryKey: "The record's identifier cannot be changed by a save, so it did not take effect: {{fields}}",
    writeStrippedComputed: 'Calculated by the server from a formula, so the value sent did not take effect: {{fields}}',
    writeStrippedStoredExpression: 'Computed from the record, so the computed value was saved instead of the one sent: {{fields}}',
    writeStrippedUnknownReason: 'Not applied by the server: {{fields}}',
    approvalPendingEditable: 'In approval · editable',
    approvalPendingTooltip: 'This record has a pending approval request; this step still allows editing',
    approvalPending: 'In approval',
    approvalPendingStep: 'In approval · {{step}}',
    approvalAdminRescueYours: "Awaiting your approval · approvers not found",
    approvalAdminRescueStep: "In approval · {{step}} · passed to administrators",
    approvalAdminRescue: "In approval · passed to administrators",
    approvalNoApprover: "No approver yet",
    approvalNoApproverAsk: "No approver · ask an administrator",
    approvalNoApproverHandOn: "No approver · reassign it",
    approvalPendingNotEditableTooltip: 'This record has a pending approval request',
    approvalProgress: 'Approvals — {{got}} of {{need}}',
    approvalProgressGroups: 'Sign-off — {{got}} of {{need}} groups',
    approvalProgressLabel: 'Approval progress',
    approvalsPanelTitle: 'Approvals',
    cancelApproval: 'Recall approval',
    cancelApprovalInFlight: 'Recalling…',
    cancelApprovalTooltip: 'Recall the pending approval request to unlock this record',
    cancelApprovalTooltipUnlocked: 'Recall the pending approval request',
    cancelApprovalFailed: 'Failed to recall approval',
    cancelApprovalUnavailable: 'Recalling approvals is not supported on this data source',
    // objectui#5916 — `record:path` stage state in the ACCESSIBLE NAME.
    // Each stage is a `role="listitem"`, which is name-from-AUTHOR only, so
    // visually-hidden text inside it computes to an EMPTY name; these compose
    // the stage's own (already picklist-localized) label with its state into the
    // `aria-label`. The ✓/✗ glyphs stay `aria-hidden` decoration.
    pathLabel: 'Record path',
    pathStageCompleted: '{{stage}}, completed',
    pathStageCurrent: '{{stage}}, current stage',
    pathStageUpcoming: '{{stage}}, upcoming',
    pathStageLostCurrent: '{{stage}}, closed lost, current stage',
    pathStageLostUpcoming: '{{stage}}, closed lost, not reached',
    pathStageWonUpcoming: '{{stage}}, goal stage, not reached',
    pathStageChangeAction: 'Move to {{stage}}',
    pathStageChangeTitle: 'Change stage?',
    pathStageChangeDescription: 'Move this record to {{stage}}?',
    pathStageChangeConfirm: 'Move',
    pathStageChangeConflict: 'Someone else changed this record, and the latest version is now shown. Press the stage again if the move still applies.',
    pathStageChangeDenied: "You don't have permission to change this record's stage.",
    pathStageChangeFailed: 'The stage could not be changed.',
    stageChangeStartsHeading: 'Saving this change starts these flows:',
    stageChangeStartsApproval: 'starts an approval',
    inlineEditRecordChanged: 'This record was changed elsewhere while you were editing. Your unsaved changes are kept, and Save writes them over the latest version.',
    stageMenuTrigger: 'Stage: {{stage}}. Change stage',
    stageMenuCurrent: 'current stage',
    stageMenuNotReachable: "Can't move here from {{stage}}",
    stageMenuFieldsDescription: 'To move this record to {{stage}}, fill in:',
    linkCopied: 'Link copied to clipboard',
    commentFailed: 'Your comment was not posted. Nothing was saved — please try again.',
    reactionFailed: 'Your reaction was not saved. Please try again.',
    // objectui#12268 — the author's Edit and Delete on their own comment in the
    // record feed: the two buttons' names, the delete confirm, and the two
    // refusals the record page raises.
    editComment: 'Edit comment',
    deleteComment: 'Delete comment',
    deleteCommentConfirm: 'Are you sure you want to delete this comment?',
    commentEditFailed: 'Your edit was not saved. The comment keeps its previous text.',
    commentDeleteFailed: 'The comment was not deleted. Please try again.',
    commentDeleted: 'Comment deleted',
    // objectstack#28218 — a comment write whose answer names mentioned users the
    // server will not notify (`withheldMentions`): one sentence naming them, no reason.
    mentionsWithheld: '{{names}} will not be notified of this comment.',
    linkCopyFailed: 'Failed to copy link',
    claim: 'Claim',
    claimed: 'You own this record now.',
    claimTaken: 'Someone else claimed this record first.',
    claimFailed: 'The claim was not accepted.',
    claimUnavailable: 'This record is no longer waiting to be claimed.',
    cancel: 'Cancel',
    cancelEdit: 'Discard changes',
    sectionMoreDetails: 'More details',
    // Concurrent update (OCC) dialog
    concurrentUpdateTitle: 'This record was modified by someone else',
    concurrentUpdateDescription: 'Another user saved a newer version of {{field}} while you were editing. To prevent silently overwriting their change, please choose how to resolve the conflict.',
    concurrentUpdateYourEdit: 'Your edit',
    concurrentUpdateCurrentValue: 'Current value',
    concurrentUpdateUpdatedBy: 'Updated by {{name}}',
    concurrentUpdateUpdatedAt: 'Updated at {{when}}',
    concurrentUpdateReload: 'Reload latest',
    concurrentUpdateOverwrite: 'Overwrite anyway',
    concurrentUpdateCancel: 'Cancel',
    concurrentUpdateRecordLabel: 'this record',
    openInNewTab: 'Open in new tab',
    share: 'Share',
    duplicate: 'Duplicate',
    export: 'Export',
    viewHistory: 'View history',
    delete: 'Delete',
    moreActions: 'More actions',
    addReaction: 'Add reaction',
    pageHeaderActions: 'Page header actions',
    emojiPicker: 'Emoji picker',
    reactionCount: '{{emoji}} {{count}} reactions',
    reactionCount_one: '{{emoji}} {{count}} reaction',
    reactionCount_other: '{{emoji}} {{count}} reactions',
    // Record-overlay chrome (objectstack#5506). `recordDetail` is the VISIBLE
    // heading the overlay falls back to when the host passes no title;
    // `openAsFullPage` is the icon-only expand button's default accessible
    // name; `recordDetailOverlay` is the sr-only description on the
    // Sheet/Dialog when the host supplies none.
    recordDetail: 'Record Detail',
    // Same heading, but for the hosts that DO know which object they are
    // showing (objectui#3426): `ListView` / `ObjectGrid` used to string-build
    // `` `${label} Detail` `` in TypeScript and hand it to the overlay's
    // `title` prop, so `recordDetail` above never got a chance to apply and a
    // non-English session read one English heading. Interpolating keeps the
    // object label in the heading without freezing English word order — a pack
    // whose qualifier trails the noun (de: a hyphenated compound) or that needs
    // a possessive particle (ja/zh) writes its own arrangement here.
    recordDetailWithLabel: '{{label}} Detail',
    openAsFullPage: 'Open as full page',
    recordDetailOverlay: 'Record detail overlay for {{title}}.',
    addToFavorites: 'Add to favorites',
    removeFromFavorites: 'Remove from favorites',
    previousRecord: 'Previous record',
    nextRecord: 'Next record',
    maximize: 'Maximize',
    restoreSize: 'Restore size',
    recordOf: '{{current}} of {{total}}',
    // The record top bar's counter, naming its list (objectstack#27524).
    recordOfScope: '{{current}} of {{total}} in {{scope}}',
    // The enlarged related list's toolbar (objectstack#27524).
    relatedFilter: 'Filter {{title}}…',
    relatedChips: 'Show',
    relatedChipAll: 'All',
    relatedChipMine: 'Mine',
    relatedChipOverdue: 'Overdue',
    relatedExport: 'Export',
    relatedRows: '{{count}} rows',
    relatedRows_one: '{{count}} row',
    relatedRows_other: '{{count}} rows',
    recordNotFound: 'Record not found',
    recordNotFoundDescription: 'The record you are looking for does not exist, may have been deleted, or you may not have access to it.',
    goBack: 'Go back',
    details: 'Details',
    related: 'Related',
    relatedRecords: '{{count}} records',
    relatedRecordOne: '{{count}} record',
    noRelatedRecords: 'No related records found',
    loading: 'Loading…',
    copyToClipboard: 'Copy to clipboard',
    copied: 'Copied!',
    deleteConfirmation: 'Are you sure you want to delete this record? This cannot be undone.',
    deleteConfirmQuestion: 'Are you sure you want to delete this record?',
    deleted: 'Record deleted',
    editRecord: 'Edit record',
    viewAll: 'View All',
    new: 'New',
    add: 'Add',
    // A related tab's Add refused because the object's API does not serve the
    // link's write (OBJECT_API_METHOD_NOT_ALLOWED), said in the reader's language.
    addRefusedApiMethod: 'Existing {{object}} records cannot be linked here: the app does not allow this kind of change to {{object}}. Ask your administrator if you need it.',
    activity: 'Activity',
    // objectstack#27524 — 动态 (was 时间线), the record page's stream: its
    // panel, its tab and the strip's label; the right column's ⊟, and the
    // 动态 panel's one-line composer.
    timeline: 'Activity',
    relatedColumn: 'Right column',
    timelineComposer: 'Write a note… @ to mention',
    // The record page's dense activity and attachments: day headers,
    // an approval entry's link, the empty drop line and a file row's ⋮.
    streamToday: 'Today',
    streamYesterday: 'Yesterday',
    viewApproval: 'View approval',
    replyToComment: 'Reply',
    attachmentsDropHint: 'Drop files here, or',
    attachmentsChooseFile: 'choose a file',
    attachmentActions: 'More for {{name}}',
    attachmentComments: 'Comments on {{name}}',
    // objectstack#27055 — the record page v3.
    emptySections: '{{count}} empty sections',
    emptySections_one: '{{count}} empty section',
    emptySections_other: '{{count}} empty sections',
    showEmptySections: 'Expand',
    hideEmptySections: 'Collapse',
    owner: 'Owner',
    linkExisting: 'Link existing',
    relatedCardMenu: 'More for {{title}}',
    relatedCardEnlarge: 'Enlarge',
    relatedCardAllColumns: 'All columns',
    relatedCardExpand: 'Expand',
    relatedCardHide: 'Hide',
    relatedCardNew: 'New',
    relatedPanelViewAll: 'View all {{count}}',
    relatedPanelViewAll_one: 'View all {{count}}',
    relatedPanelViewAll_other: 'View all {{count}}',
    relatedPanelReorder: 'Reorder {{title}}',
    relatedPanelReorderHint: 'Drag to reorder · ⌥↑ ⌥↓',
    relatedEmptyFold: '{{count}} more empty lists',
    relatedEmptyFold_one: '{{count}} more empty list',
    relatedEmptyFold_other: '{{count}} more empty lists',
    relatedDefaultChanged: 'Default order updated',
    relatedRestoreDefault: 'Restore default',
    relatedRestoreDefaultOrder: 'Restore default order',
    relatedHiddenCount: '{{count}} hidden',
    relatedHiddenCount_one: '{{count}} hidden',
    relatedHiddenCount_other: '{{count}} hidden',
    relatedShowHidden: 'Show',
    recordTabs: 'Record tabs',
    recordTabOverview: 'Details',
    detailsColumnResize: 'Resize details column',
    // objectstack#35783 — a related tab's menu: one place before / after it in the row.
    recordTabMoveBefore: 'Move left',
    recordTabMoveAfter: 'Move right',
    recordTabsMore: '{{count}} more tabs',
    recordTabsMore_one: '{{count}} more tab',
    recordTabsMore_other: '{{count}} more tabs',
    // objectstack#35595 — the tab row's one fold, 「更多 N ▾」: the number of tabs it holds.
    recordTabsMoreTrigger: 'More {{count}}',
    recordTabsMoreTrigger_one: 'More {{count}}',
    recordTabsMoreTrigger_other: 'More {{count}}',
    // objectstack#35596 — the 概览 tab's summary rail. objectstack#35890 retired the rail;
    // these keys (and relatedColumn, relatedHiddenCount, relatedShowHidden,
    // shortcuts.toggleRelated) stay published, unread, until a separate change retires them.
    summaryApprovalDone: 'Approved',
    summaryApprovalMine: 'Awaiting you',
    summaryApprovalWaitingOn: 'Waiting on {{name}}',
    summaryApprovalWaiting: 'Waiting',
    summaryRecentActivity: 'Recent activity',
    summaryOtherRelated: 'Other related',
    recordTabsHidden: 'Hidden',
    bodyTableTotals: 'Totals (this page)',
    streamAll: 'All',
    streamActivity: 'Events',
    streamDiscussion: 'Discussion',
    streamChanges: 'Changes',
    viewAllEntries: 'View all {{count}} →',
    viewAllEntries_one: 'View all {{count}} →',
    viewAllEntries_other: 'View all {{count}} →',
    panelToggles: 'Panels',
    history: 'History',
    historyEmpty: 'No history yet',
    historyPopulated: '{{count}} fields populated',
    historyPopulated_one: '{{count}} field populated',
    historyPopulated_other: '{{count}} fields populated',
    notPermitted: {
      details: 'Insufficient permissions to view details.',
      highlights: 'Insufficient permissions to view highlights.',
      quickActions: 'Insufficient permissions to view quick actions.',
      relatedList: 'Insufficient permissions to view related list.',
    },
    editRow: 'Edit',
    deleteRow: 'Delete',
    deleteRowConfirmation: 'Are you sure you want to delete "{{name}}"?',
    deleteRowTitle: 'Delete record',
    // objectstack#35892 — the related tab: a filter that matches nothing, and its bulk delete.
    relatedNoMatches: 'No records match the filter',
    deleteRowsTitle: 'Delete selected records',
    deleteRowsConfirmation: '{{count}} records will be deleted. This cannot be undone.',
    deleteRowsConfirmation_one: '{{count}} record will be deleted. This cannot be undone.',
    deleteRowsConfirmation_other: '{{count}} records will be deleted. This cannot be undone.',
    actions: 'Actions',
    previousPage: 'Previous',
    nextPage: 'Next',
    pageOf: 'Page {{current}} of {{total}}',
    sortBy: 'Sort by',
    filterPlaceholder: 'Filter…',
    highlightFields: 'Key Fields',
    highlightsLabel: 'Record highlights',
    // Comments
    comments: 'Comments',
    searchComments: 'Search comments…',
    addCommentPlaceholder: 'Add a comment… (Ctrl+Enter to submit)',
    noMatchingComments: 'No matching comments',
    noCommentsYet: 'No comments yet',
    closeComments: 'Close comments',
    collapseReplies: 'Collapse replies',
    commentActions: 'Comment actions',
    commentsEmptyHint: 'Write the first one below. Use @ to mention a colleague.',
    resolveThread: 'Mark resolved',
    reopenThread: "Reopen",
    threadResolved: "Resolved",
    threadResolvedBy: "Resolved by {{name}}",
    filterComments: "Filter comments",
    addReactionEmoji: "React with {{emoji}}",
    commentThread: "Thread",
    formatBold: "Bold",
    formatItalic: "Italic",
    showResolvedComments: "Show resolved",
    commentsInvolvingMe: "Only threads I'm in",
    noUnresolvedComments: "No unresolved comments",
    noCommentsInvolvingMe: "No comments you're part of",
    showAllComments: "Show all comments",
    viewCommentsEmpty: "No comments on the records in this view",
    viewCommentsDenied: "You don't have permission to view comments on this object.",
    viewCommentsLoadFailed: "We couldn't load the comments for this view.",
    viewCommentsUnscoped: "Comments can't be listed for this view's filter.",
    viewCommentsUnavailable: "This server can't list the comments of a view.",
    viewCommentsLoadMore: "Load more",
    viewCommentsOpenRecord: "Open {{name}}",
    commentResolveFailed: "The thread was not updated. Please try again.",
    pinned: 'Pinned',
    pin: 'Pin',
    unpin: 'Unpin',
    justNow: 'just now',
    minutesAgo: '{{count}}m ago',
    minutesAgo_one: '{{count}}m ago',
    minutesAgo_other: '{{count}}m ago',
    hoursAgo: '{{count}}h ago',
    hoursAgo_one: '{{count}}h ago',
    hoursAgo_other: '{{count}}h ago',
    daysAgo: '{{count}}d ago',
    daysAgo_one: '{{count}}d ago',
    daysAgo_other: '{{count}}d ago',
    // Activity feed actors
    systemActor: 'System',
    impersonatedActor: '{{admin}} on behalf of {{user}}',
    agentActor: 'AI employee {{agent}} (as {{user}})',
    agentRun: 'run {{run}}',
    connectedAppActor: '{{app}} (as {{user}})',
    connectedApp: 'Connected app',
    unknownUser: 'Unknown',
    // Record meta footer (audit provenance). `created`/`updated` are the
    // actor-less variants — "Created by · 5m ago" dangles when created_by
    // is null (system/seeded rows), so the footer falls back to these.
    createdBy: 'Created by',
    updatedBy: 'Updated by',
    created: 'Created',
    updated: 'Updated',
    // Record page field list (objectstack#36147).
    systemInfo: 'System information',
    createdTime: 'Created on',
    updatedTime: 'Updated on',
    recordNumber: 'Record ID',
    clickToEdit: 'Click to edit',
    setField: 'Set {{field}}',
    // Attachments
    dropFilesToUpload: 'Drop files here or click to upload',
    attachmentCount: '{{count}} attachment',
    attachmentCount_one: '{{count}} attachment',
    attachmentCount_other: '{{count}} attachments',
    removeAttachment: 'Remove attachment',
    // Record Attachments panel (enable.files, objectstack#4358)
    attachments: 'Attachments',
    uploadAttachment: 'Upload',
    loadingAttachments: 'Loading attachments…',
    noAttachments: 'No attachments yet',
    downloadAttachment: 'Download',
    deleteAttachment: 'Delete attachment',
    deleteAttachmentConfirm: 'Are you sure you want to delete the attachment "{{name}}"?',
    attachmentDeleteDenied: 'Only the uploader or someone who can edit this record may delete this attachment.',
    renameAttachment: 'Rename',
    renameAttachmentTitle: 'Rename attachment',
    attachmentNameLabel: 'File name',
    attachmentRenameDenied: 'Only the uploader or someone who can edit this record may rename this attachment.',
    attachmentParentAccessDenied: "You don't have access to attach files to this record.",
    attachmentDownloadDenied: "You don't have access to download this attachment.",
    attachmentViewOnly: 'You can view this attachment, but you do not have permission to download it.',
    attachmentAuthRequired: 'Please sign in to download this attachment.',
    attachmentPermissionDenied: "You don't have permission to do that.",
    attachmentsAccessDenied: "You don't have access to these attachments.",
    attachmentsLoadFailed: "We couldn't load the attachments for this record.",
    attachmentsApiUnavailable: 'The attachments list is not available on this object.',
    retryLoadAttachments: 'Retry',
    // objectstack#39274 — the panel's upload states: the drop hint, the
    // per-file rows, the Upload button while files upload, and the toast.
    attachmentsDropTitle: 'Drop to upload',
    attachmentsDropSeveral: 'You can drop several files',
    attachmentsUploading: 'Uploading {{count}} files',
    attachmentsUploading_one: 'Uploading {{count}} file',
    attachmentsUploading_other: 'Uploading {{count}} files',
    attachmentsUploaded: '{{count}} attachments uploaded',
    attachmentsUploaded_one: '{{count}} attachment uploaded',
    attachmentsUploaded_other: '{{count}} attachments uploaded',
    attachmentUploadedMark: 'Uploaded',
    attachmentUploadProgress: 'Upload progress of {{name}}',
    cancelAttachmentUpload: 'Cancel uploading {{name}}',
    removeFailedUpload: 'Remove',
    attachmentTooLarge: 'This file is over the size limit.',
    // Versions of an attachment (objectstack#46526)
    attachmentVersion: 'Version {{version}}',
    attachmentVersionOpen: 'Version {{version}} of {{name}}: show version history',
    uploadAttachmentVersion: 'Upload new version',
    attachmentVersionHistory: 'Version history',
    attachmentVersionNow: '{{name}} is now version {{version}}',
    attachmentNewVersionOf: 'New version of {{name}}',
    attachmentVersionChanged: 'Someone just updated this attachment',
    // Discussion
    discussion: 'Discussion',
    showDiscussion: 'Show Discussion ({{count}})',
    hideDiscussion: 'Hide discussion',
    // Rich text editor
    bold: 'Bold (Ctrl+B)',
    italic: 'Italic (Ctrl+I)',
    listFormat: 'List',
    inlineCode: 'Inline code',
    mentionSomeone: 'Mention someone',
    // objectstack#28218 — the composer's row of picked-mention chips.
    mentionedPeople: 'Mentioned',
    preview: 'Preview',
    submitComment: 'Submit (Ctrl+Enter)',
    sendComment: 'Send',
    sendReply: 'Send reply',
    writeComment: 'Write a comment…',
    // Subscription
    subscribedTooltip: 'Subscribed — click to unsubscribe',
    unsubscribedTooltip: 'Subscribe to notifications',
    // The reference rail's empty related-record list
    noRecords: 'No records',
    // objectui#3863 — the BASE key; since objectui#11432 every pack also spells out
    // each CLDR category its language selects, so with a count no pack reaches the
    // base. In `en` this value is parity ballast — and it must stay byte-identical to
    // the call site's inline `defaultValue` in `record-reference-rail.tsx`, which
    // `check:i18n-keys` now judges as class 3.
    showEmptyRelated: '+ {{count}} empty',
    showEmptyRelated_one: '+ {{count}} empty',
    showEmptyRelated_other: '+ {{count}} empty',
    // Activity timeline
    allActivity: 'All Activity',
    commentsOnly: 'Comments Only',
    fieldChangesFilter: 'Field Changes',
    tasksOnly: 'Tasks Only',
    leaveCommentPlaceholder: 'Leave a comment… (Ctrl+Enter to submit)',
    noActivity: 'No activity recorded',
    activityAccessDenied: "You don't have permission to view activity on this record.",
    commentsAccessDenied: "You don't have permission to view comments on this record.",
    activityLoadFailed: "We couldn't load the activity for this record.",
    commentsLoadFailed: "We couldn't load the comments for this record.",
    retryLoadFeed: 'Retry',
    // objectui#7149 — the rest of `ActivityTimeline`. The four chip labels the
    // `detail.*` pack did not already name, and the `formatFieldChange`
    // sentences, which are assembled in code and so need interpolation holes.
    allFilter: 'All',
    createsFilter: 'Creates',
    deletesFilter: 'Deletes',
    statusChangesFilter: 'Status Changes',
    activityEmptyValue: '(empty)',
    activityFieldChanged: 'Changed {{field}} from "{{old}}" to "{{new}}"',
    activityCreated: 'Created this record',
    activityDeleted: 'Deleted this record',
    activityStatusChanged: 'Changed status to "{{value}}"',
    activityUpdated: 'Updated record',
    loadMore: 'Load more',
    edited: '(edited)',
    via: 'via {{source}}',
    viewSource: 'View source',
    // objectstack#25959 — a run of consecutive updates folded into one feed row.
    foldedUpdates: 'Updated {{fields}}',
    foldedUpdateCount: '{{count}} updates',
    foldedUpdateCount_one: '{{count}} update',
    foldedUpdateCount_other: '{{count}} updates',
    foldedMoreFields: '{{count}} more',
    foldedMoreFields_one: '{{count}} more',
    foldedMoreFields_other: '{{count}} more',
    expandFolded: 'Show each update',
    collapseFolded: 'Hide updates',
    // objectstack#36290 — one line per changed field under an activity entry:
    // the field's label before its values, the word for an empty side, and
    // the control that shows a long value in full and clamps it again.
    fieldChangeLabel: '{{field}}:',
    fieldChangeEmpty: 'Empty',
    companyNotShown: 'Company not shown',
    fieldChangeExpand: 'Show all',
    fieldChangeCollapse: 'Show less',
    // objectstack#36290 — one field's change-history card: its entry point's
    // name and what it says for a field never changed.
    fieldHistory: 'Change history',
    fieldHistoryNone: 'No changes recorded',
    fieldHistoryNoneRecent: 'No changes in the recent activity',
    // Replies
    replyCount: '{{count}} reply',
    replyCount_one: '{{count}} reply',
    replyCount_other: '{{count}} replies',
    replyPlaceholder: 'Reply…',
    // Aria labels
    filterActivity: 'Filter activity',
    openDiscussion: 'Open discussion panel',
    closeDiscussion: 'Close discussion panel',
    subscribeAriaLabel: 'Subscribe to notifications',
    unsubscribeAriaLabel: 'Unsubscribe from notifications',
    clearSearch: 'Clear search',
    copyEmail: 'Copy email',
    copyPhone: 'Copy phone number',
    copyRecordId: 'Copy record ID',
    showEmptyFields: 'Show {{count}} empty fields',
    showEmptyFields_one: 'Show {{count}} empty field',
    showEmptyFields_other: 'Show {{count}} empty fields',
    hideEmptyFields: 'Hide empty fields',
    noValue: 'No value',
    unresolvedReference: 'Unresolved reference: {{value}} was not resolved to a user',
    unresolvedLookupReference: 'Unresolved reference: {{value}} was not resolved to a record on this screen',
    restrictedLookupReference: 'Restricted record',
    // Cell-level COUNT phrases for the `repeater` and file cells
    // (objectui#8441). Both were written straight into the renderer before this
    // — `repeater` as a number plus a hardcoded Chinese unit word, which every
    // reader on every locale saw, and `FileCellRenderer` as an English-only
    // `count === 1 ? 'file' : 'files'`, which is not plural-safe anywhere else.
    // One channel, two call sites.
    //
    // REAL i18next plural families — the one count shape this repo uses since
    // objectui#11445 retired the code-selected `xxxCountOne` / `xxxCountPlural`
    // sibling keys. i18next asks `Intl.PluralRules` for the
    // ONE suffix a number needs, so each pack carries every category its language
    // selects (`ru` `_few`/`_many`, `ar` `_zero`/`_two`/`_few`/`_many` —
    // objectui#11432) plus the base key (objectui#3863).
    // `all-locales-key-parity.test.ts` owns both rules.
    repeaterItemCount: '{{count}} items',
    repeaterItemCount_one: '{{count}} item',
    repeaterItemCount_other: '{{count}} items',
    fileCount: '{{count}} files',
    fileCount_one: '{{count}} file',
    fileCount_other: '{{count}} files',
  },
  chart: {
    loading: 'Loading chart…',
    refreshing: 'Refreshing…',
    nullCategory: '(None)',
    loadFailed: 'Couldn\u2019t load chart data',
    loadFailedConfig: 'This chart\u2019s settings don\u2019t match its data. Ask an administrator to check them.',
    loadFailedUnavailable: 'The data is temporarily unavailable. Try again later.',
    // The refusal a scatter renders when handed more than one series
    // (objectui#7194): it binds ONE measure, so a second series was painted at
    // the first one's y values. One short sentence on purpose — this pack is
    // eagerly loaded and the `framework` chunk's gzip ceiling has ~0.2 KB of
    // headroom; the series keys are rendered by the chart as data, after it.
    scatterOneMeasure: 'A scatter plots one measure. Keep exactly one series:',
    // The note under a sankey that drew only some of its rows (objectui#7148,
    // translated by objectui#13404): a flow has no negative width, so rows whose
    // measure is not above zero are left out. A count family on the OMITTED
    // rows; `{{field}}` is where the chart draws the measure key as a code chip.
    sankeyOmittedRows: 'Showing {{shown}} of {{total}} rows — {{count}} rows have no {{field}} above zero, which a flow cannot draw.',
    sankeyOmittedRows_one: 'Showing {{shown}} of {{total}} rows — {{count}} row has no {{field}} above zero, which a flow cannot draw.',
    sankeyOmittedRows_other: 'Showing {{shown}} of {{total}} rows — {{count}} rows have no {{field}} above zero, which a flow cannot draw.',
    // The refusal an object-bound chart renders when it declares no category
    // axis (objectui#8168) — `aggregate.groupBy` / `xAxisKey` / `xAxis.field`
    // all absent, so `runAggregate` would have grouped on a name nobody wrote.
    // The twin of `timeline.unconfigured.noDateAxis`. ONE short sentence, for
    // the same reason `scatterOneMeasure` above is one: the packs ship it ten
    // times, and the binding names are rendered by the component after it
    // rather than interpolated, so a rung added to or retired from the
    // resolver cannot leave this sentence naming a stale vocabulary.
    unconfigured: {
      noCategoryAxis: 'Chart category axis required — an object-bound chart will not invent one. Declare one of:',
    },
  },
  report: {
    total: 'Total',
    totals: 'Totals',
    subtotal: 'Subtotal',
    loading: 'Loading…',
    // objectstack#42555 — a report with nothing to draw; no rows reads `common.noData`.
    noMeasures: 'This report has no measures yet. Choose at least one measure to show it.',
    chartTypeUnsupported: 'This report can’t draw the chart type “{{type}}”. Its table has the numbers.',
    sourceUnsupported: 'This data source does not support reports.',
    nothingToDisplay: 'No report to display',
    // objectui#12330 — the report's no-access state; its title is `dashboard.widgetForbiddenTitle`.
    forbiddenMessage: 'You don’t have permission to view the data behind this report.',
    // objectstack-ai/objectstack#25873 — the report period chip (`ReportSchema.dateRange`); its preset labels are `dashboard.filters.*`.
    dateRange: {
      from: 'From',
      to: 'To',
      comparePrevious: 'Compare with previous period',
      datasetUnreadable: 'This report’s date range names no dimension, and the “{{dataset}}” dataset could not be read to find its date dimension ({{reason}}).',
      noSingleDateDimension: 'This report’s date range names no dimension, and the “{{dataset}}” dataset declares {{total}} date dimensions ({{found}}) where it needs exactly one. Name the date dimension in the report’s dateRange.dimension.',
      dimensionWithoutField: 'The “{{dataset}}” dataset names no field for its date dimension “{{dimension}}”, so the report can’t be limited to this period.',
    },
    // objectstack#46446 — the filters a report gives its reader (`ReportSchema.userFilters`).
    userFilters: {
      label: 'Report filters',
      covers: 'A choice includes everything below it and counts only records you can open.',
      coversChosen: 'A choice counts only the records you pick, nothing below them.',
      tooLarge: 'Your choice in “{{label}}” covers more than {{limit}} records with everything below it. Choose something further down to see the numbers.',
      belowUnreadable: 'What is below your choice in “{{label}}” could not be read, so the numbers are not shown ({{reason}}).',
    },
    aggregate: {
      count: 'Count',
      countDistinct: 'Distinct Count',
      sum: 'Sum',
      avg: 'Average',
      min: 'Min',
      max: 'Max',
      first: 'First',
    },
    editor: {
      // ONE key by design, not by accident (objectui#4145). This namespace held
      // 106 keys labelling the hand-rolled report editor form; that form is gone
      // — `ReportConfigPanel`'s body is `ReportDefaultInspector`, a spec-driven
      // inspector whose labels come from the report spec's own metadata. The
      // other 105 keys had no reader in any package, in any pack, in any dynamic
      // `t()` form, so they were retired here rather than left for the next
      // author to infer a live UI from.
      //
      // `panelTitle` names the PANEL (its heading and its `role="complementary"`
      // landmark). It is minted by objectui#4137 and is the namespace's only
      // consumer. Do not grow this namespace back: the spec-driven inspector is
      // the settled direction, and
      // `packages/i18n/src/__tests__/report-editor-retired-4145.test.ts` fails on
      // any retired key that returns.
      panelTitle: 'Edit report',
    },
    // objectstack#39374 — a report designed in place under the design mode.
    inPageEdit: {
      pendingDraft: 'This report has unpublished changes in App Studio. Publish or discard them there, then edit it here.',
    },
    // objectstack#36374 — the report builder's 「Computed values」 fold under the chart.
    computedValues: 'Computed values',
    // objectstack#36374 — the report builder (`ReportBuilder`, `ReportNewPage`).
    builder: {
      close: 'Close',
      name: 'Report name',
      namePlaceholder: 'Untitled report',
      description: 'Description',
      descriptionPlaceholder: 'Add a description',
      discard: 'Discard',
      save: 'Save',
      settings: 'Report settings',
      pendingDraft: 'This report has unpublished changes. Publish or discard them above, then save.',
      nameTaken: 'Every name made from this one is already taken. Give the report another name, then save.',
      adminOnlyTitle: 'Only workspace admins can build reports',
      adminOnly: 'A report is shared with everyone in the workspace, so an admin builds it.',
      designModeOnTitle: 'Finish Design mode first',
      designModeOn: 'A report is built outside the design mode. Save or cancel the layout, and the builder opens here.',
      type: {
        label: 'Report type',
        snapshot: 'Current state',
      },
      source: {
        label: 'Data source',
        placeholder: 'Choose a data source',
        loading: 'Loading data sources…',
        none: 'No data sources yet',
        addFilter: 'Filter',
        filterAdvanced: 'This filter cannot be changed here. It is kept as saved.',
        filterLoading: 'Loading fields…',
        filterNoFields: 'This data source has no fields to filter on.',
      },
      measure: {
        label: 'Measure',
        placeholder: 'Choose a measure',
      },
      grouping: {
        label: 'Group by',
        none: 'No grouping',
        placeholder: 'Choose a field',
        addLayer: 'Add another layer',
        removeLayer: 'Remove this layer',
        hideZeroRows: 'Hide rows where every number is 0',
      },
      chart: {
        label: 'Chart',
        bar: 'Bar',
        line: 'Line',
        donut: 'Donut',
        metric: 'Number',
        table: 'Table',
        showValues: 'Show values',
        showEmptyGroups: 'Show groups with no records',
        targetLine: 'Target line',
        targetLabel: 'Target',
        secondLayerTableOnly: 'This chart draws the first grouping; the second is in the computed values.',
      },
      // objectstack#46552 — what the report builder lets a reader filter by.
      readerFilters: {
        label: 'Reader filters',
        add: 'Add a filter',
        remove: 'Remove this filter',
        hint: 'What people can filter this report by when they read it. Only groupings that point to records are listed. If the records have a Tree field, a choice includes everything below it. Nothing they choose is saved.',
        none: 'This data source has no grouping that points to records, so there is nothing to filter by.',
        cleared: 'The reader filters were removed, because they belonged to the previous data source.',
      },
      missing: {
        source: 'Choose a data source',
        noMeasures: 'This data source has no measures',
        measure: 'Choose a measure',
        grouping: 'Choose a field to group by',
      },
    },
  },
  designer: {
    undo: 'Undo',
    redo: 'Redo',
    canvasMinimap: 'Canvas minimap',
    // objectstack#41620 — the bare `'*'` entry of an object's `relatedLists`
    // (the remaining lists), as the metadata-admin object form's chip names it.
    relatedListsRemainder: 'Remaining lists',
  },
  // objectstack#36906 — the × of an app page opened from a Studio list.
  studioReturn: {
    close: 'Back to App Studio',
    closeLabel: 'Close and go back to the App Studio list',
    leaveConfirm: 'Leave without saving? Your unsaved changes will be lost.',
  },
  dashboard: {
    // objectstack#46447 — why a total has no number.
    notAddedUnit: 'Not added up: different units',
    notAddedCurrency: 'Not added up: different currencies',
    total: 'Total',
    noDataSourceFor: 'No data source available for',
    drillTooMany: 'Too many records are related to this value to list them here. Narrow the dashboard filters and try again.',
    drillUnavailable: 'The records behind this value can’t be listed from here.',
    drillFailed: 'The records behind this value couldn’t be loaded. Try again later.',
    // objectstack#44828 — a failed read that gave no message of its own.
    dataLoadFailed: 'Failed to load data',
    metricLoadFailed: 'Failed to load metric',
    pivot: {
      unsupportedAggregation: 'Unsupported aggregation “{{aggregation}}” — this pivot table renders {{supported}}.',
      drillHeader: 'Drill into {{field}}: {{value}}',
      drillCell: 'Drill into {{row}}, {{column}}',
    },
    // objectui#7063 — the DEFAULT empty state every dashboard widget renders
    // when its query SUCCEEDED and returned nothing. It replaced the terse
    // per-widget `noRows` / `noDataAvailable` fragments at the render site;
    // objectui#7125 deleted those two keys from all ten packs once nothing
    // read them. Lists, charts and pivots all draw this copy, and empty may be
    // the good answer: it names no list, query or record and does not say
    // "yet". `sourceLabel` carries its own
    // punctuation so the call site concatenates no separator (see
    // `WidgetEmptyState`).
    empty: {
      title: 'Nothing to show',
      message: 'There is nothing here at the moment.',
      sourceLabel: 'Source:',
    },
    loading: 'Loading…',
    refreshing: 'Refreshing…',
    refreshAll: 'Refresh All',
    refreshDashboard: 'Refresh dashboard',
    pickMeasures: 'Pick measures (values) for this dataset widget.',
    datasetUnsupported: 'This data source does not support dataset queries.',
    widgetForbiddenTitle: 'You don’t have access',
    widgetForbiddenMessage: 'You don’t have permission to view the data behind this widget.',
    allWidgetsForbiddenMessage: 'You don’t have permission to view the data behind this dashboard.',
    noCards: {
      title: 'No cards yet',
      message: 'This dashboard has no cards yet.',
    },
    details: 'Details',
    openInList: 'Open in list',
    config: {
      breadcrumb: {
        dashboard: 'Dashboard',
        configuration: 'Configuration',
        widget: 'Widget',
        chart: 'Chart',
        table: 'Table',
        pivotTable: 'Pivot table',
      },
      section: {
        general: 'General',
        layout: 'Layout',
        data: 'Data',
        dataBinding: 'Data Binding',
        appearance: 'Appearance',
      },
      field: {
        title: 'Title',
        description: 'Description',
        columns: 'Columns',
        gap: 'Gap',
        rowHeight: 'Row height (px)',
        autoRefresh: 'Auto refresh',
        showDescription: 'Show description',
        theme: 'Theme',
        widgetType: 'Widget type',
        colorVariant: 'Color variant',
        dataset: 'Dataset',
        dimensions: 'Dimensions',
        values: 'Values',
        width: 'Width (columns)',
        height: 'Height (rows)',
      },
      placeholder: {
        dashboardTitle: 'Dashboard title',
        dashboardDescription: 'Short summary shown under the title',
        widgetTitle: 'Widget title',
        widgetDescription: 'Widget description',
        datasetName: 'Dataset name',
        selectDataset: 'Select dataset…',
        searchDatasets: 'Search datasets…',
        addDimension: 'Add dimension…',
        addMeasure: 'Add measure…',
        searchMembers: 'Search…',
      },
      empty: {
        datasets: 'No datasets found.',
        dimensions: 'No dimensions selected.',
        measures: 'No measures selected.',
        nothingToAdd: 'Nothing left to add.',
      },
      help: {
        dataset: 'The semantic-layer dataset this widget binds to (ADR-0021).',
        dimensions: 'Group/split the values by these dataset dimensions.',
        dimensionsPivot: 'Group/split fields. The last dimension spreads across as columns.',
        values: 'Measure(s) from the dataset to display (at least one).',
      },
      action: {
        add: 'Add',
        remove: 'Remove {{name}}',
      },
      refresh: {
        off: 'Off',
        every30s: 'Every 30s',
        every1m: 'Every 1 min',
        every5m: 'Every 5 min',
        every15m: 'Every 15 min',
        every30m: 'Every 30 min',
        every1h: 'Every 1 hour',
      },
      themeOption: {
        light: 'Light',
        dark: 'Dark',
        auto: 'Auto',
      },
      widgetType: {
        metric: 'Metric',
        bar: 'Bar Chart',
        horizontalBar: 'Horizontal Bar',
        line: 'Line Chart',
        pie: 'Pie Chart',
        donut: 'Donut Chart',
        area: 'Area Chart',
        scatter: 'Scatter Plot',
        funnel: 'Funnel',
        table: 'Table',
        pivot: 'Pivot Table',
      },
      color: {
        default: 'Default',
        blue: 'Blue',
        teal: 'Teal',
        orange: 'Orange',
        purple: 'Purple',
        success: 'Success',
        warning: 'Warning',
        danger: 'Danger',
      },
    },
    trend: {
      vsLastQuarter: 'vs last quarter',
      vsLastMonth: 'vs last month',
      vsLastWeek: 'vs last week',
      vsLastYear: 'vs last year',
      vsYesterday: 'vs yesterday',
      vsPreviousMonth: 'vs previous month',
      vsPreviousQuarter: 'vs previous quarter',
      vsPreviousYear: 'vs previous year',
      vsPreviousPeriod: 'vs previous period',
    },
    inPageEdit: {
      edit: 'Edit',
      editLabel: 'Edit this dashboard',
      editing: 'Editing',
      hint: 'Saved changes apply to everyone at once',
      addCard: 'Add card',
      discard: 'Discard',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Dashboard saved',
      saveFailed: 'The dashboard could not be saved',
      loading: 'Opening the dashboard for editing…',
      loadFailed: 'The dashboard could not be opened for editing',
      pendingDraft: 'This dashboard has unpublished changes in App Studio. Publish or discard them there, then edit it here.',
      noPackage: 'This dashboard cannot be saved here: its app has no package this account can customize.',
      walled: "On this deployment, only the platform operator can customize an installed app's dashboard.",
      noVersion: 'The package list does not say which version of this app is installed, so its dashboard cannot be customized here.',
      notChecked: 'Could not check whether this dashboard can be edited.',
      resizeCard: 'Resize card',
      panelTitle: 'Properties',
    },
    filters: {
      label: 'Dashboard filters',
      dateRange: 'Date range',
      allTime: 'All time',
      custom: 'Custom…',
      all: 'All',
      reset: 'Reset',
      notApplied: 'Not filtered by {{filters}}',
      addFilter: 'Add filter',
      range: {
        today: 'Today',
        yesterday: 'Yesterday',
        this_week: 'This week',
        last_week: 'Last week',
        this_month: 'This month',
        last_month: 'Last month',
        next_month: 'Next month',
        this_quarter: 'This quarter',
        last_quarter: 'Last quarter',
        next_quarter: 'Next quarter',
        this_year: 'This year',
        last_year: 'Last year',
        last_7_days: 'Last 7 days',
        last_30_days: 'Last 30 days',
        last_90_days: 'Last 90 days',
        next_30_days: 'Next 30 days',
      },
      bound: {
        tomorrow: 'Tomorrow',
        now: 'Now',
        week_start: 'Start of this week',
        week_end: 'End of this week',
        month_start: 'Start of this month',
        month_end: 'End of this month',
        quarter_start: 'Start of this quarter',
        quarter_end: 'End of this quarter',
        year_start: 'Start of this year',
        year_end: 'End of this year',
        last_week_start: 'Start of last week',
        last_week_end: 'End of last week',
        last_month_start: 'Start of last month',
        last_month_end: 'End of last month',
        last_quarter_start: 'Start of last quarter',
        last_quarter_end: 'End of last quarter',
        last_year_start: 'Start of last year',
        last_year_end: 'End of last year',
        next_week_start: 'Start of next week',
        next_week_end: 'End of next week',
        next_month_start: 'Start of next month',
        next_month_end: 'End of next month',
        next_quarter_start: 'Start of next quarter',
        next_quarter_end: 'End of next quarter',
        next_year_start: 'Start of next year',
        next_year_end: 'End of next year',
      },
    },
  },
  appDesigner: {
    basicInfo: 'Basic Info',
    objects: 'Objects',
    navigation: 'Navigation',
    branding: 'Branding',
    appName: 'App Name',
    appTitle: 'Title',
    appDescription: 'Description',
    appIcon: 'Icon',
    template: 'Template',
    searchObjects: 'Search objects…',
    selectAll: 'Select All',
    deselectAll: 'Deselect All',
    addGroup: 'Add Group',
    addUrl: 'Add URL',
    addSeparator: 'Add Separator',
    logoUrl: 'Logo URL',
    primaryColor: 'Primary Color',
    faviconUrl: 'Favicon URL',
    preview: 'Preview',
    complete: 'Complete',
    snakeCaseHint: 'Must be snake_case (e.g. my_app)',
    modeEdit: 'Edit',
    addWidget: 'Add Widget',
    widgetProperties: 'Widget Properties',
    dataSource: 'Data Source',
    stepBasicDesc: 'Name, title, and icon',
    stepObjectsDesc: 'Select business objects',
    stepNavigationDesc: 'Build navigation tree',
    stepBrandingDesc: 'Logo, colors, and favicon',
    noObjectsFound: 'No objects found.',
    noNavItemsHint: 'No navigation items yet. Select objects in the previous step or add items manually.',
    separatorLabel: '— Separator —',
    newGroup: 'New Group',
    newLink: 'New Link',
    saveDraft: 'Save Draft',
    cancelConfirmTitle: 'Discard changes?',
    cancelConfirmMessage: 'You have unsaved changes. Are you sure you want to cancel?',
    confirmDiscard: 'Discard',
    keepEditing: 'Keep Editing',
    navNoItems: 'No navigation items. Click buttons above to add items.',
    navNoPreviewItems: 'No items',
    navLivePreview: 'Live Preview',
    navCollapseGroup: 'Collapse group',
    navExpandGroup: 'Expand group',
    navAddChild: 'Add child',
    navMoveUp: 'Move up',
    navMoveDown: 'Move down',
    navRemove: 'Remove',
    navObjectPage: 'Object Page',
    navDashboard: 'Dashboard',
    navPage: 'Page',
    navReport: 'Report',
    navGroup: 'Group',
    navUrl: 'URL',
    navSeparator: 'Separator',
    navTypeObject: 'Object',
    navTypeDashboard: 'Dashboard',
    navTypePage: 'Page',
    navTypeReport: 'Report',
    navTypeUrl: 'URL',
    navTypeGroup: 'Group',
    navTypeSeparator: 'Separator',
    navTypeAction: 'Action',
    navTypeComponent: 'Component',
    navTypeDoc: 'Doc',
    navEditIcon: 'Edit icon',
    navToggleVisible: 'Toggle visibility',
    navHidden: 'Hidden',
    navExportSchema: 'Export JSON',
    navImportSchema: 'Import JSON',
    navExportSuccess: 'Navigation schema exported',
    navImportSuccess: 'Navigation schema imported',
    navImportError: 'Invalid navigation JSON',
    navIconPlaceholder: 'Icon name (e.g. Users)',
    dashboardEditor: 'Dashboard Editor',
    noWidgets: 'No widgets. Click a button above to add one.',
    widgetLayoutSize: 'Layout Size',
    widgetWidth: 'Width',
    widgetHeight: 'Height',
    dashboardPreview: 'Dashboard Preview',
    noWidgetsPreview: 'No widgets to preview',
    pageCanvasEditor: 'Page Canvas Editor',
    emptyPage: 'Empty page. Click a button above to add a component.',
    pagePreview: 'Page Preview',
    noComponentsPreview: 'No components to preview',
    modePage: 'Page',
    modeDashboard: 'Dashboard',
    undo: 'Undo',
    redo: 'Redo',
    brandingEditor: 'Branding Editor',
    brandingExport: 'Export JSON',
    brandingImport: 'Import JSON',
    brandingPreview: 'Preview',
    brandingSampleButton: 'Sample Button',
    brandingSampleText: 'This is how your brand theme will look.',
    colorPalette: 'Color Palette',
    fontFamily: 'Font Family',
    fontDefault: 'Default (System)',
    modeLight: 'Light',
    modeDark: 'Dark',
    mobilePreview: 'Mobile Preview',
    objectManager: {
      title: 'Object Manager',
      addObject: 'New Object',
      searchPlaceholder: 'Search objects…',
      noObjects: 'No objects found.',
      objectName: 'API Name',
      objectLabel: 'Label',
      pluralLabel: 'Plural Label',
      icon: 'Icon',
      selectIcon: 'Select icon…',
      group: 'Group',
      noGroup: 'No Group',
      sortOrder: 'Sort Order',
      enabled: 'Enabled',
      relationships: 'Relationships',
      systemBadge: 'System',
      fieldCount: '{{count}} fields',
      ungrouped: 'Ungrouped',
      deleteConfirmTitle: 'Delete Object?',
      deleteConfirmMessage: 'This will permanently delete the object and all its fields. This action cannot be undone.',
    },
    fieldDesigner: {
      title: 'Field Designer',
      addField: 'New Field',
      searchPlaceholder: 'Search fields…',
      allTypes: 'All Types',
      noFields: 'No fields found.',
      fieldName: 'API Name',
      fieldLabel: 'Label',
      fieldType: 'Type',
      fieldGroup: 'Group',
      description: 'Description',
      required: 'Required',
      unique: 'Unique',
      readOnly: 'Read Only',
      hidden: 'Hidden',
      fieldHistory: 'Field Change Values',
      fieldHistoryDefault: 'Default ({{state}})',
      fieldHistoryOn: 'On',
      fieldHistoryOff: 'Off',
      defaultValue: 'Default Value',
      placeholder: 'Placeholder',
      referenceTo: 'Reference To',
      options: 'Options',
      addOption: 'Add Option',
      systemBadge: 'System',
      ungrouped: 'General',
      deleteConfirmTitle: 'Delete Field?',
      deleteConfirmMessage: 'This will permanently delete the field. Existing data in this field will be lost.',
      basicSection: 'Basic',
      typeSpecificSection: 'Type Settings',
      advancedSection: 'Advanced',
      typeCategory: {
        text: 'Text',
        number: 'Number',
        date: 'Date & Time',
        choice: 'Choice',
        relation: 'Relation',
        advanced: 'Advanced',
      },
    },
  },
  console: {
    // objectstack#39927 — the quiet line under a route skeleton still up after
    // about 10 s, and the error state that replaces it when the server stops
    // answering. The retry wording only while the data adapter reports a retry.
    routeLoad: {
      stillLoading: 'Still loading',
      retrying: 'Loading slowly, retrying…',
      failed: 'The server did not answer, so this page could not be loaded.',
    },
    // The fixed crumb `AppHeader`'s `studio` variant draws on the Studio front
    // door (objectui#11863), as `organizations.title` is the `orgs` variant's.
    // A product name (ADR-0084): App Studio, which a Chinese pack writes as
    // 应用搭建 and every other pack writes as is.
    studio: {
      title: 'App Studio',
      // What a principal without `studio.access` reads at the Studio URL they
      // opened (objectui#12035), in place of the silent redirect home.
      accessRequired: 'You need App Studio access to open App Studio. An administrator can grant it with a permission set in Setup → Access & Sharing → Permission Sets.',
    },
    saveAdvisoryTitle: 'Saved — the authoring check raised {{count}} advisory finding(s)',
    saveAdvisoryTitle_one: 'Saved — the authoring check raised {{count}} advisory finding',
    saveAdvisoryTitle_other: 'Saved — the authoring check raised {{count}} advisory findings',
    publishAdvisoryTitle: 'Published — the authoring check raised {{count}} advisory finding(s)',
    publishAdvisoryTitle_one: 'Published — the authoring check raised {{count}} advisory finding',
    publishAdvisoryTitle_other: 'Published — the authoring check raised {{count}} advisory findings',
    saveAdvisoryMore: '… and {{count}} more',
    importMappingsUnavailable: 'Saved import mappings for {{object}} could not be loaded',
    importMappingsRefused: 'The server refused this request, so this list is empty because it could not be read — not because nothing is registered. Sign in again, or ask an administrator for access.',
    importMappingsUnreadable: 'This list is empty because it could not be read, not because nothing is registered. Try again, and report this if it keeps happening.',
    savedViewsUnavailable: 'Saved views for {{object}} could not be loaded',
    savedViewsRefused: 'The server refused this request, so this list is empty because it could not be read — not because this object has no saved views. Sign in again, or ask an administrator for access.',
    savedViewsUnreadable: 'This list is empty because it could not be read, not because this object has no saved views. Try again, and report this if it keeps happening.',
    initializing: 'Opening your console…',
    wakingEnvironment: 'Waking up your system — the first open can take about half a minute…',
    environmentUnreachable: 'The system cannot be reached right now',
    skipToContent: 'Skip to content',
    search: 'Search…',
    breadcrumb: {
      system: 'System',
      // The Setup system page segment after `System` (objectui#10900).
      marketplace: 'Marketplace',
      // The console app's own `system/*` pages after `System` (objectui#10969).
      settings: 'Settings',
      apps: 'Apps',
      profile: 'Profile',
      approvals: 'Approvals',
      aiApprovals: 'AI Approvals',
      auditLog: 'Audit Log',
    },
    nav: {
      pinItem: 'Pin {{name}}',
      unpinItem: 'Unpin {{name}}',
      favorites: 'Favorites',
      launcherLabel: 'App launcher',
      menuLabel: 'App navigation',
      menuEmpty: 'This app has no navigation entries you can open.',
      // objectstack#35882 — the phone's bottom bar: Home, Notifications, Approvals, search.
      phoneBarLabel: 'App menu bar',
      phoneHome: 'Home',
      phoneNotifications: 'Notifications',
      phoneApprovals: 'Approvals',
      phoneSearch: 'Search',
      // objectui#12427 — the ⋯ menu a sidebar entry shows on hover (`SidebarItemMenu`).
      itemMenu: 'More actions for {{name}}',
      openInNewTab: 'Open in new tab',
      copyLink: 'Copy link',
      linkCopied: 'Link copied to clipboard',
      linkCopyFailed: 'Failed to copy link',
      // objectstack#36487 — an object entry's Studio door, in this menu and first in a list's ⋮.
      objectSettings: 'Object settings',
    },
    settingsHub: {
      title: 'Settings',
      subtitle: 'Configure your system and integrations.',
      loadError: 'Failed to load settings',
      empty: 'No settings pages are available yet. They appear here when an installed app provides them.',
      adminManaged: 'Settings are managed by your administrator',
      adminManagedDescription: 'Your account cannot view or change these settings. Ask an administrator if something needs to change.',
      settingsCount: '{{n}} settings',
      beta: 'Beta',
      // Section headers, keyed by the manifest `category` value. Unknown
      // (plugin-authored) categories fall back to the literal category string.
      categories: {
        Workspace: 'General',
        Communication: 'Communication',
        Security: 'Security',
        Infrastructure: 'Infrastructure',
        Beta: 'Beta',
        Other: 'Other',
      },
    },
    // The single-namespace settings screen (objectui#4024). Placed beside
    // `settingsHub` deliberately: `SettingsView.tsx` and `SettingsHub.tsx` are
    // the same feature in the same directory, and the view was the one file
    // written against a different convention — every string below was a
    // hardcoded English literal while its sibling resolved through the bundle.
    //
    // `useSettingsLabel` already translates the manifest-authored CONTENT
    // (title, description, field labels), so a plugin author could translate
    // what is INSIDE a settings namespace but had no key reaching the chrome
    // around it — a zh-CN admin read translated field labels inside an English
    // save bar.
    settingsView: {
      backToHub: 'All settings',
      back: 'Back',
      noNamespace: 'No namespace selected.',
      loadError: 'Failed to load settings',
      saved: 'Settings saved',
      saveFailed: 'Save failed',
      // Parameterized, never concatenated: `{{key}}` is spliced into the
      // sentence so a pack can put the key where its own grammar wants it.
      lockedByEnv: 'Locked by environment: {{key}}',
      // The server named no key — the same refusal without a subject.
      lockedByEnvNoKey: 'Locked by environment',
      actionSucceeded: 'Action succeeded',
      actionFailed: 'Action failed',
      discard: 'Discard',
      saveChanges: 'Save changes',
      // Save-bar counter. A REAL i18next plural family, not an English-only
      // `change(s)`.
      //
      // i18next asks `Intl.PluralRules` for the one suffix a language needs, so
      // each pack spells out every category its language selects — `ru` has
      // four, `ar` six (objectui#11432) — and keeps the base key
      // (objectui#3863). `all-locales-key-parity.test.ts` owns both rules.
      unsavedCount: '{{count}} unsaved changes',
      unsavedCount_one: '{{count}} unsaved change',
      unsavedCount_other: '{{count}} unsaved changes',
      // The toast of a save the server refused field by field (objectui#13146).
      // `{{settings}}` is the refused settings' labels, as their rows draw them,
      // joined with `validation.formInvalidJoiner`; each row shows its own
      // reason, so the toast names the settings and gives no reason.
      fieldErrorsToast: '{{count}} settings need attention: {{settings}}',
      fieldErrorsToast_one: '{{count}} setting needs attention: {{settings}}',
      fieldErrorsToast_other: '{{count}} settings need attention: {{settings}}',
      // The fail-closed crypto refusal (objectstack#8396). objectui#4579 added
      // these as English literals on purpose — routing one string through i18n
      // would have left a single translated string among a dozen hardcoded
      // ones — and deferred them to this card, which converts the screen whole.
      cryptoRefusalTitle: 'This deployment cannot encrypt secrets',
      platformManagedTitle: 'Managed by the platform',
      platformManagedBody: 'The hosting platform provides and configures this for this system, so it is not set here.',
      notFoundTitle: 'This settings page does not exist',
      notFoundBody: 'No settings page is named “{{namespace}}”. Check the address, or open the page from the System Settings menu.',
      aiProviderManaged: 'The AI provider, its model and credentials are managed by the platform.',
      // `{{subject}}` is rendered as a `< code >` element by the view, so the
      // sentence is split around it rather than interpolated.
      cryptoRefusalSubjectSuffix: 'is declared encrypted, so nothing was written.',
      cryptoRefusalNoSubject: 'The declared-encrypted value was refused, so nothing was written.',
      cryptoRefusalToast: 'Cannot encrypt secrets: {{subject}}',
      cryptoRefusalToastNoSubject: 'Cannot encrypt secrets',
      // The source badge beside a settings row's label (objectui#12694): the
      // layer a value comes from. `{{source}}` is that layer's label, which the
      // server translates under `settingsCommon.sourceLabels`. One sentence per
      // badge, so a pack puts the layer where its own grammar wants it.
      sourceBadgeInherited: 'Inherited from {{source}}',
      sourceBadgeOverrides: 'Overrides {{source}}',
      // The action beside an `Overrides` badge (objectui#13145): it clears this
      // layer's value in the draft, and Save sends it as `null` (unset), so the
      // row falls back to the value the layer above carries.
      resetToDefault: 'Reset to default',
      // A value set at the scope this page writes (objectstack#30329), and
      // the default its Reset returns to. `{{value}}` is that default in words.
      sourceBadgeModified: 'Modified',
      defaultValueHint: 'Default: {{value}}',
      // The chips on a settings row's header (objectui#12821): the env-lock
      // chip and the title it shows when the server sends no reason, and the
      // `Deprecated` chip, with `{{replacedBy}}` the key that replaces it.
      // `unsupportedSpecifierType` is the row drawn for a specifier type the
      // page has no control for, `{{type}}` that type.
      envLockBadge: 'Locked by env',
      envLockBadgeTitle: 'Pinned by the platform administrator — it cannot be changed here.',
      // The same chip on a value the server refuses to change because it is in
      // use (the default currency, objectstack#41037), and the note under that
      // row: the page's live-status banner, first on the page, says the rest.
      inUseLockBadge: 'Locked while in use',
      inUseLockNote: 'The notice at the top of this page says what uses this value and when it can change again.',
      // objectstack#46460 — under a default currency that can still change: the
      // suggestion is not saved, and when the currency becomes fixed. Unset, the
      // first save can be final at once, so both unset lines say so.
      currencySuggestedNote: '{{currency}} is a suggestion from your language and is not saved yet. After you save the default currency, it cannot be changed once an exchange rate, or a record with converted amounts, has been entered. If one has been entered already, it cannot be changed from the moment you save.',
      currencyUnsetNote: 'After you save the default currency, it cannot be changed once an exchange rate, or a record with converted amounts, has been entered. If one has been entered already, it cannot be changed from the moment you save.',
      currencyChangeableNote: 'The default currency can be changed until an exchange rate, or a record with converted amounts, is entered. After that it cannot be changed.',
      currencySuggestedConfirm: 'Confirm {{currency}}',
      // The clear under a pinned row that has a value stored beneath the pin
      // (objectstack#30665): it clears the saved value, never "deletes" it, and
      // says the environment value stays in force. `clearSaved` is the button and
      // the confirm's title and action; `savedCleared` the toast once it is done.
      savedBeneathPin: 'A value is also saved here. The environment value stays in force; the saved one returns if the variable is removed.',
      clearSaved: 'Clear the saved value',
      clearSavedConfirm: 'The value saved here is cleared, so it does not return when the environment variable is removed. The environment value stays in force.',
      savedCleared: 'Saved value cleared',
      deprecatedBadge: 'Deprecated',
      deprecatedBadgeReplacedBy: 'Deprecated → {{replacedBy}}',
      // `selectValueRetired` names a stored select value the setting no longer offers
      // (an option removed in a later release); `{{value}}` is the stored code.
      selectValueRetired: '{{value}} (no longer available)',
      unsupportedSpecifierType: 'Unsupported specifier type: {{type}}',
      // The `map` control (objectstack#31391): keyed rows over the keys the server
      // serves. `mapAddRow` is the picker that adds a row by its key, `{{key}}` in
      // `mapRemoveRow` the row's key as shown; `mapKeyNotOffered` marks a stored key
      // the server no longer offers, with `mapKeyNotOfferedHint` as its title;
      // `mapUnitLabel` names a duration cell's unit select, `{{column}}` its header,
      // and `mapUnitHours`..`mapUnitYears` are the h, d, w and y units it offers.
      mapAddRow: 'Add a row',
      mapRemoveRow: 'Remove {{key}}',
      mapKeyNotOffered: 'Not offered',
      mapKeyNotOfferedHint: 'This key is not one the setting admits now. Saving refuses it until the row is removed or given another key.',
      mapNoRows: 'No rows',
      mapSearchKey: 'Search…',
      mapUnitLabel: '{{column}} unit',
      mapUnitHours: 'hours',
      mapUnitDays: 'days',
      mapUnitWeeks: 'weeks',
      mapUnitYears: 'years',
      // The Data Retention page (objectstack#47390). `{{period}}` is a duration already
      // in the reader's language ("90 days"), `{{date}}` the shown name of the date field
      // it is counted from. `retentionEffect*` say what the next cleanup does.
      retentionDefault: 'Default: {{period}}',
      retentionDefaultFromDate: 'Default: {{period}} from “{{date}}”',
      retentionDefaultAtDate: 'Default: as soon as “{{date}}” passes',
      retentionNotUsed: 'Not used by this object',
      retentionNoEffect: 'No effect: this object does not use this period.',
      retentionRecycleBin: 'The number of days a deleted record stays is set on the server with OS_RECYCLE_BIN_RETENTION_DAYS (30 if it is not set). Here you can only keep records longer.',
      retentionShortenTitle: 'Shorten how long records are kept?',
      retentionShortenBody: 'The next cleanup applies the shorter periods, and erased records cannot be restored. A period below a platform minimum is not applied.',
      retentionEffectErase: 'Records more than {{period}} past “{{date}}” are erased for good.',
      retentionEffectArchive: 'Records more than {{period}} past “{{date}}” leave this table for the archive. If no archive is set up, they stay.',
      retentionEffectUnknown: 'The default for this object could not be read, so this change may erase records.',
      retentionConditional: 'Only records that meet this object’s cleanup condition are affected.',
      retentionShortenConfirm: 'Shorten and save',
      // A settings value that misses its type's declared format blocks Save
      // (objectui#13287). `email` and `url` reuse `validation.email` and
      // `validation.url`; these two name what a phone number and a colour take.
      invalidPhone: 'Enter a phone number using only digits, spaces and + ( ) - .',
      invalidColor: 'Enter a hex color, such as #1a2b3c',
      // A `json` setting stored as text by the console before objectstack#31241:
      // the page puts that text in the draft so one Save stores it as an object.
      jsonStoredAsText: 'This value is stored as text, not as a JSON object. Save to store it as an object; the page has marked it as an unsaved change.',
      calendarZoneDiffers: 'The default working calendar "{{calendar}}" uses {{calendarZone}}, while the organization\'s time zone is {{orgZone}}. Business hours and SLA due dates that name no calendar run on {{calendarZone}}.',
      // The address the server judges beside Allowed IP ranges (objectstack#30313),
      // one whole sentence per state of `GET /api/v1/auth/admin/client-address`:
      // `trustProxy` off, on, and no address the server can establish.
      clientAddressDirect: 'Your address, as the server judges it: {{address}}. A list that leaves it out cannot be saved from here. This server does not trust proxy headers, so behind a proxy this is the proxy\'s address.',
      clientAddressViaProxy: 'Your address, as the server judges it: {{address}}, read from the forwarded headers of the proxy this server trusts. A list that leaves it out cannot be saved from here.',
      clientAddressUnknown: 'The server cannot establish your address, so a non-empty list cannot be saved from here.',
      // A settings value that misses its declared pattern (objectstack#30206),
      // said in the console's words instead of the server's English sentence.
      // `{{setting}}` is the setting's label and `{{help}}` the help line the
      // refusal replaces under the field; `invalidFormatPick` is for a setting
      // chosen from a list.
      invalidFormat: '{{setting}} is not in a valid format.',
      invalidFormatHelp: '{{setting}} is not in a valid format. {{help}}',
      invalidFormatPick: 'Choose a value for {{setting}} from the list.',
      // The Branding logo row's Upload image control (objectstack#39547). The
      // three `logoRefused*` refuse a pick before upload: not a PNG, JPG, WebP or
      // SVG by name, over 1 MB, or content that is not the type the name says.
      // `{{error}}` in `logoUploadFailed` is the upload transport's own message.
      logoUpload: 'Upload image',
      logoUploading: 'Uploading…',
      logoUploadHint: 'PNG, JPG, WebP or SVG, up to 1 MB.',
      logoUploaded: 'Uploaded. Save to use it as the logo.',
      logoRefusedType: 'Choose a PNG, JPG, WebP or SVG image.',
      logoRefusedSize: 'The logo must be at most 1 MB.',
      logoRefusedContent: 'This file\'s content is not the image type its name says. Choose a PNG, JPG, WebP or SVG image.',
      logoUploadFailed: 'The image could not be uploaded: {{error}}',
      logoUploadIncomplete: 'The upload did not finish, so the logo was not changed. Try again.',
    },
    // The first-run checklist at the top of Home (objectstack#30206): what an
    // administrator sets up first, each row's line read from the real setting.
    // `{{name}}` is the organization's name; `{{language}}`, `{{country}}`,
    // `{{zone}}` and `{{currency}}` the values in words; `{{current}}` the
    // timezone the system uses now. `progress` counts the rows shown. A row
    // that is done shows its value alone, so it has no `done` line here.
    firstRunChecklist: {
      title: 'Finish initial setup',
      description: 'What to set up before your colleagues start. Every item except the default currency can be changed later in Setup.',
      // objectstack#47491 — what each of the two is for; drawn for an administrator who can open both.
      purpose: 'Setup manages people, permissions and organization-wide settings. App Studio is where apps are built.',
      progress: '{{done}} of {{total}} done',
      dismiss: 'Hide checklist',
      // objectstack#36739 — the popover's own action: hides the pill and Home's card here; its X only closes.
      hideHere: 'Hide on this device',
      showDone: 'Show completed ({{done}})',
      hideDone: 'Hide completed',
      optional: 'Optional',
      set: 'Set',
      change: 'Change',
      view: 'View',
      cancel: 'Cancel',
      // The folded card's way back in, on a phone (objectstack#34596).
      continue: 'Continue',
      showList: 'Show list',
      // objectstack#39042 — the account menu's item that reopens the checklist once the pill has stood aside.
      accountMenuItem: 'Initial setup',
      // objectstack#36739 — the one required platform row: one form, one save.
      organizationBasics: {
        title: 'Organization basics',
        todo: 'Name, default language and country, time zone and currency, saved in one go.',
        name: 'Organization name',
        nameRequired: 'Enter a name for your organization.',
        // objectstack#39043: the line under the name while the organization carries the platform's name.
        defaultNameNote: "The organization still has the platform's default name “{{name}}”. Enter your organization's own name.",
        prefilled: 'Values not set yet are suggested from your language and browser. Nothing is saved until you press Save.',
        save: 'Save',
        saved: 'Organization basics saved',
      },
      // The sidebar's progress pill, in every app (objectstack#36739).
      pill: {
        label: 'Initial setup',
        count: '{{done}}/{{total}}',
        aria: 'Initial setup: {{done}} of {{total}} done',
      },
      mail: {
        title: 'Email delivery',
        todo: 'Not set up yet, so emails such as invitations and password resets are not delivered.',
        done: 'Set up to deliver emails.',
        action: 'Set up',
      },
      invite: {
        title: 'Invite colleagues',
        todo: 'You are the only member so far.',
        done: 'Colleagues have joined or been invited.',
        action: 'Invite',
      },
      // objectstack#47491 — `todoOnUser`: for an administrator the Positions page does not open for.
      assignPositions: {
        title: 'Assign positions to colleagues',
        todo: 'A position decides what a colleague can see and change.',
        todoOnUser: 'A position decides what a colleague can see and change. Open a colleague and assign one on the Positions tab.',
        done: 'A colleague holds a position.',
        action: 'Assign',
      },
      aiProvider: {
        title: 'Set up the built-in AI',
        todo: 'No AI provider is in use yet. Choose one and add its key.',
        doneSettings: '{{provider}}, set in Setup.',
        doneEnvironment: '{{provider}}, detected from the server environment.',
        action: 'Set up',
      },
      connectAssistant: {
        title: 'Connect an external AI assistant',
        todo: 'Work in this system as yourself from Claude, Doubao and similar assistants, over MCP. The built-in AI is set up separately, in Setup → Apps & AI → AI Model Service.',
        done: 'An AI assistant or API key of yours is connected.',
        action: 'Connect',
      },
      firstApp: { title: 'Install or build your first app', todo: 'Install one from the marketplace, or build your own in App Studio.', done: 'An app of your own is on Home.', action: 'Marketplace' },
      firstRecord: { title: 'Add your first record', todo: 'Nobody has created a record in your apps yet.', done: 'A record was created in your apps.', action: 'Open app' },
    },
    error: {
      connectionFailed: 'Cannot connect to server',
      checkServer: 'Please check your network connection or that the backend is running.',
      notAnswering: 'Waited {{seconds}} seconds, and the system is still not answering.',
      notAnsweringStatus: 'Waited {{seconds}} seconds, and the system is still not answering (HTTP {{status}}).',
      refusedStatus: 'The server refused the request (HTTP {{status}}).',
      unreadable: 'The server’s answer could not be read.',
    },
    actions: {
      retry: 'Retry',
      retrying: 'Retrying…',
    },
    // Copy owned by the console server-action wrapper (`consoleServerAction.ts`,
    // objectui#3321): the pre-opened SSO spinner tab and the popup-blocked toast.
    serverAction: {
      openingTitle: 'Opening…',
      openingBody: 'Opening… this may take a moment.',
      popupBlockedTitle: 'Popup blocked',
      popupBlockedDescription: 'Your browser blocked the new tab from opening.',
      popupBlockedAction: 'Open in new tab',
      // The `newTabUrl` fast path's refusal when no record id resolves
      // (`createConsoleServerActionHandler`, objectui#13397).
      noRecordId: 'This action runs on a single record — no record id available.',
      // A refused action whose answer named required fields: what to do next,
      // after the server's own sentence (`createConsoleServerActionHandler`).
      fillRequiredThenRetry: 'Fill in {{fields}}, then run “{{action}}” again.',
      fillRequiredFirst: 'Fill in {{fields}} first.',
    },
    shortcuts: {
      title: 'Keyboard Shortcuts',
      description: 'Quick reference for all available keyboard shortcuts.',
      groups: {
        general: 'General',
        navigation: 'Navigation',
        record: 'This record',
        aiChat: 'AI assistant',
      },
      openCommandPalette: 'Open command palette',
      showShortcuts: 'Show keyboard shortcuts',
      closeDialog: 'Close dialog / panel',
      toggleSidebar: 'Toggle sidebar',
      newChat: 'New chat',
      toggleChatsList: 'Toggle conversations list',
      goHome: 'Back to home',
      toggleRelated: 'Show / hide the right column',
      editRecord: 'Edit the record',
      newTask: 'New task about the record',
      newNote: 'New note about the record',
    },
    reportIndex: {
      title: 'Reports',
      newReport: 'New report',
      emptyTitle: 'No reports',
      emptyDescription: 'This app has no reports you can open.',
      otherApps: 'Reports in your other apps:',
      viewsLabel: 'Report views',
      viewAll: 'All reports',
      viewRecent: 'Recent',
      searchPlaceholder: 'Search reports…',
      searchLabel: 'Search reports',
      otherSection: 'Other',
      lastOpened: 'Opened {{time}}',
      recentEmpty: 'No recently opened reports',
      noMatch: 'No reports match your search.',
    },
    commandPalette: {
      title: 'Command palette',
      placeholder: 'Search, or type what you want to do…',
      noResults: 'No results found.',
      searching: 'Searching…',
      records: 'Records',
      recentRecords: 'Recently viewed',
      objects: 'Objects',
      packages: 'Packages',
      flows: 'Flows',
      dashboards: 'Dashboards',
      pages: 'Pages',
      reports: 'Reports',
      switchApp: 'Switch App',
      current: 'Current',
      preferences: 'Preferences',
      lightTheme: 'Light Theme',
      darkTheme: 'Dark Theme',
      systemTheme: 'System Theme',
      actions: 'Actions',
      openFullSearch: 'Open Full Search Page',
      create: 'Create',
      createAs: 'Create "{{query}}" as {{object}}',
      previewEmpty: 'Select a record to see its details.',
      enterOpenRecord: 'Open record',
      enterCreate: 'Create',
      enterSwitchApp: 'Switch app',
      enterApplyTheme: 'Apply theme',
      enterOpen: 'Open',
      currentPage: 'Current page',
      // The groups at the top: what the page behind the palette offers
      // (objectstack#43809). `{{n}}`, not `{{count}}`: no plural family.
      thisRecord: 'This record',
      currentView: 'Current view',
      selectedRows: 'Selected ({{n}})',
      onSelectedRows: 'on {{n}} selected',
      selectionChip: '{{n}} {{object}} selected',
      moveHint: 'Select',
      formerName: 'Formerly {{keyword}}',
      navActions: 'Run an action',
      runsMarker: 'Runs',
      runActionConfirm: 'Run "{{action}}" now?',
      enterRun: 'Run',
    },
    ai: {
      pendingDrafts: {
        count: '{{count}} change(s) are not published yet — users cannot see them.',
      },
      usage: {
        title: 'AI usage',
        // objectui#11658 — the popover's ONE figure: the share of the single
        // AI pool already used (a formatted percentage, never a token count).
        // It replaced the build / data-Q&A split, which could not attribute a
        // single-composer turn honestly.
        poolUsed: '{{percent}} used',
        statusOk: 'Plenty left',
        statusLow: 'Running low',
        statusFull: 'Limit reached',
        resetsDaily: 'Resets tonight',
        resetsMonthly: 'Resets next cycle',
        // `resetKind: 'weekly'` (free plan's rolling 7-day window, cloud PR
        // #1852): "N days" (or "N hours" inside the final day). A REAL
        // i18next plural family — see the `unsavedCount` note above — so the
        // BASE key carries no suffix and must stay in every pack's lookup
        // chain (`all-locales-key-parity.test.ts`'s base-key rule).
        resetsWeeklyDays: 'Resets in {{count}} days',
        resetsWeeklyDays_one: 'Resets in {{count}} day',
        resetsWeeklyDays_other: 'Resets in {{count}} days',
        resetsWeeklyHours: 'Resets in {{count}} hours',
        resetsWeeklyHours_one: 'Resets in {{count}} hour',
        resetsWeeklyHours_other: 'Resets in {{count}} hours',
        ctaUpgrade: 'Upgrade to keep going',
        ctaTopUp: 'Top up credits',
        ariaLabel: 'AI usage: {{status}}',
        // objectstack#41633 — the credit balance (cloud#5832), shown only when the
        // usage answer carries `credits`. Credits, never a token count (D5).
        creditsTitle: 'AI credits',
        creditsLeft: '{{balance}} credits left',
        creditsUsedThisMonth: 'Used this month',
        creditsPurchased: 'Purchased credits left',
        creditsNextGrant: 'Next monthly grant',
        creditsAriaLabel: 'AI credits: {{balance}} left',
        // objectstack#41633 step 3 — the month's split panel (cloud#6014): this
        // environment's credits by source and by member. Credits, never tokens.
        detailsOpen: 'Usage this month',
        detailsTitle: 'AI credits this month',
        detailsDescription: 'What this system used since the monthly grant, in credits.',
        detailsOrgTotal: 'Your organization used {{credits}} in all.',
        detailsTotal: 'Used in this system',
        detailsBySource: 'By source',
        detailsSearchCount: 'Searches: {{count}}',
        detailsByMember: 'By member',
        detailsYourUse: 'Your use',
        detailsYou: 'You',
        detailsUnnamedMember: 'Unnamed member',
        detailsOtherMembers: 'Everyone else',
        source: {
          chat: 'Chat',
          agent_run: 'Agent runs',
          agent_background: 'Background',
          agent_batch: 'Batch',
          agent_test: 'Tests',
          web_search: 'Web search',
          other: 'Other',
        },
      },
      openChats: 'Open chats',
      chats: 'Chats',
      chatsDescription: 'Browse and manage AI conversations.',
      share: 'Share',
      shareTitle: 'Share this conversation',
      shareDisabledTitle: 'Start chatting to enable sharing',
      newChat: 'New',
      searchChats: 'Search chats…',
      noChatsYet: 'No chats yet',
      noChatsDescription: 'Start a new conversation to see it here.',
      noMatchingChats: 'No matching chats.',
      // objectstack#35081 — the drawer history: this app's chats by default, or all of them.
      historyScope: {
        label: 'Show chats from',
        app: 'This app',
        all: 'All',
      },
      noChatsInApp: 'No chats in this app yet',
      noChatsInAppDescription: 'Switch to All to see chats from other apps.',
      newConversation: 'New conversation',
      // ui ADR-0057 Amendment A4 — the app's AI inquiry page: its static scope badge.
      askPage: {
        scopeBadge: 'Answers prefer this app',
        recentTitle: 'Recent conversations',
        recentEmpty: 'Questions you ask here will appear here.',
        restoreFailedTitle: "Couldn't open this conversation",
        restoreFailedDescription: "It couldn't be read just now. Try again, or ask a new question.",
        restoreRetry: 'Try again',
        noPackageTitle: "This app can't keep conversations here",
        noPackageDescription: "This page keeps its conversations with the app's package, and this app isn't part of one.",
      },
      renameConversation: 'Rename conversation',
      deleteConversation: 'Delete conversation',
      saveRename: 'Save rename',
      cancelRename: 'Cancel rename',
      loadingHistory: 'Loading conversation history…',
      offlineDemoMode: 'Offline demo mode — agent list unavailable',
      sendFailedRateLimited:
        "You're sending messages too quickly. Your message is kept below — wait a moment and try again.",
      sendFailedGeneric:
        "Couldn't send your message. It's kept below — please try again.",
      askAgent: 'Ask {{agent}}…',
      assistant: 'Assistant',
      liveCanvas: 'Live preview — {{app}} (draft)',
      liveCanvasUnlisted: 'Live app — {{app}} (unlisted until published)',
      liveCanvasLive: 'Live app — {{app}}',
      loadingAgents: 'Loading agents…',
      askAnything: 'Ask anything…',
      emptyTitle: 'Start a conversation',
      emptyDescription: 'Ask anything — the assistant has access to your current app context.',
      switchAssistant: 'Switch assistant',
      chooseAgent: 'Choose assistant…',
      empty: {
        ask: {
          title: 'Ask your data',
          description:
            'Ask questions about your records — counts, lists, and summaries across the data you can access.',
        },
      },
      clearConversation: 'Clear',
      sendHint: 'to send',
      newlineHint: 'for a new line',
      agentActivity: 'Agent activity',
      toolCompleted: 'Completed',
      toolRunning: 'Running',
      toolAwaitingApproval: 'Awaiting approval',
      toolFailed: 'Failed',
      toolDetailsHidden: 'Tool inputs and raw results are hidden in this view.',
      // objectui#11667 — the inline HITL deny reason (stored on the pending
      // action as `rejection_reason`, read as prose) and the ADR-0057 P4
      // "Open in Builder" handoff card. The card's Approve / Reject buttons
      // borrow `aiApprovals.approveAndExecute` / `aiApprovals.reject`.
      toolDenyReason: 'Operator rejected from chat',
      // cloud#3565 — the record-write card: ONE record the chat proposes and the user confirms (确认 / 打开完整表单 / 取消).
      recordWriteCreateTitle: 'New {{object}}',
      recordWriteUpdateTitle: 'Change {{object}}',
      recordWriteConfirm: 'Confirm',
      recordWriteOpenForm: 'Open the full form',
      recordWriteCancel: 'Cancel',
      recordWriteCancelReason: 'Cancelled from the card',
      recordWriteOpenFormReason: 'Opened the full form instead',
      recordWriteDropped: 'Not included',
      recordWriteDropReason: {
        unknown_field: 'no such field',
        system_field: 'filled in by the system',
        computed_field: 'calculated automatically',
        readonly_field: 'read-only',
        hand_locked_field: 'cannot be edited by hand',
        unsupported_type: 'cannot be set from chat',
        not_editable: 'you do not have permission to edit this field',
        record_not_editable: 'you do not have permission to edit this record',
        empty_value: 'no value was given',
        invalid_value: 'the value does not fit this field',
        lookup_unresolved: 'no matching record you can see',
      },
      recordWriteUnnamedFileLabel: 'Attached file',
      recordWriteSubmitting: 'Writing…',
      recordWriteWritten: 'Written',
      recordWriteCancelled: 'Cancelled',
      sampleDataCleanupTitle: 'Remove the sample data',
      sampleDataCleanupIrreversible: 'Removed rows cannot be recovered.',
      sampleDataCleanupAbsent: '{{count}} recorded rows are not listed: you cannot see them, or they are already gone.',
      sampleDataCleanupAbsent_one: '{{count}} recorded row is not listed: you cannot see it, or it is already gone.',
      sampleDataCleanupAbsent_other: '{{count}} recorded rows are not listed: you cannot see them, or they are already gone.',
      sampleDataCleanupEdited: '{{count}} rows edited since they were seeded stay.',
      sampleDataCleanupEdited_one: '{{count}} row edited since it was seeded stays.',
      sampleDataCleanupEdited_other: '{{count}} rows edited since they were seeded stay.',
      packageRemovalTitle: 'Delete the package {{package}}',
      packageRemovalRows: '{{count}} records',
      packageRemovalRows_one: '{{count}} record',
      packageRemovalRows_other: '{{count}} records',
      packageRemovalDraft: 'Draft, no table',
      packageRemovalRowsUnknown: 'Record count unavailable',
      packageRemovalTotal: '{{count}} records in total',
      packageRemovalTotal_one: '{{count}} record in total',
      packageRemovalTotal_other: '{{count}} records in total',
      packageRemovalUncounted: 'The total leaves out {{count}} objects whose records could not be counted.',
      packageRemovalUncounted_one: 'The total leaves out {{count}} object whose records could not be counted.',
      packageRemovalUncounted_other: 'The total leaves out {{count}} objects whose records could not be counted.',
      packageRemovalPermanent: 'The tables are dropped permanently, with every record in them. Dropped tables do not go to the recycle bin and cannot be restored.',
      packageRemovalKept: 'The database tables and every record in them are kept; only the package is removed.',
      packageRemovalRemoved: 'The package was deleted.',
      packageRemovalPartial: 'The package was partly deleted: {{count}} items were not removed.',
      packageRemovalPartial_one: 'The package was partly deleted: {{count}} item was not removed.',
      packageRemovalPartial_other: 'The package was partly deleted: {{count}} items were not removed.',
      copy: 'Copy',
      copied: 'Copied',
      regenerate: 'Regenerate',
      model: 'Model',
      submit: 'Submit',
      uploadFiles: 'Upload files',
      stopResponse: 'Stop response',
      trace: 'trace',
      viewTrace: 'View trace',
      previewApp: 'Preview app',
      resizeSplit: 'Resize chat and preview',
      hideChats: 'Hide chats',
      showChats: 'Show chats',
      discussing: 'Viewing: {{target}}',
      scopeAllApps: 'Scope: all apps',
      // objectstack#36999 — the conversation focus: the record the conversation is about.
      focus: {
        pinned: 'Asking about: {{target}}',
        remove: 'Stop asking about this record',
      },
      justNow: 'just now',
      minutesAgo: '{{count}}m ago',
      hoursAgo: '{{count}}h ago',
      daysAgo: '{{count}}d ago',
      agentLabels: {
        ask: 'Ask',
        // Legacy keys kept for back-compat with any external overrides.
        dataChat: 'Assistant',
      },
      suggestions: {
        dataChat: {
          userCount: 'How many users are in the system? List their emails.',
          recentRecords: 'List the 5 most recently created records.',
          recordCounts: 'Count records for each object.',
        },
        generic: {
          help: 'What can you help me with?',
          availableObjects: 'List the available data objects.',
          recentActivity: 'Summarize my recent activity.',
        },
        // objectstack#37862 — the drawer's empty conversation: the platform's
        // suggestions by the kind of page in view (`emptyConversationModel.ts`).
        page: {
          record: {
            summarize: 'Summarize this record',
            related: 'What is related to this record?',
          },
          list: {
            summarize: 'Summarize the records in this list',
            recent: 'Which records were added this week?',
          },
          dashboard: {
            explain: 'What does this dashboard show?',
            standOut: 'What stands out on this dashboard?',
          },
          report: {
            summarize: 'Summarize this report',
            takeaways: 'What are the key takeaways from this report?',
          },
        },
      },
      // objectstack#37862 — the accessible name of the empty conversation's suggestions.
      suggestionsLabel: 'Suggested questions',
      // objectui#3546 slice four — the AI console surfaces: the /ai chat page's app switcher,
      // connection banner and plan/publish cards, the ChatDock chrome, and the
      // conversation-list date buckets. `group.*` is the template-key family
      // `console.ai.group.${key}` (ConversationsSidebar), enumerated from the
      // ConversationGroupKey union — all five members, no wildcard.
      collapseToDock: 'Collapse to side panel',
      connectionWaiting: 'Waiting for server…',
      connectionStalled: 'Still working…',
      connectionOffline: 'Connection lost — reconnecting…',
      unavailableTitle: 'AI assistant unavailable',
      unavailableDescription: "This account can't use the AI assistant: an administrator hasn't given it access, or AI isn't enabled on this system. Everything else works as usual.",
      unavailableError: "Couldn't reach the AI service. It may be temporarily offline — try again, or head back home.",
      unavailableErrorDesktop: "Couldn't reach the AI service. It may be temporarily offline — try again, or go back to the app start page.",
      unavailableRetry: 'Try again',
      unavailableHome: 'Back to home',
      dock: {
        title: 'AI Assistant',
        description: 'AI assistant chat',
        resize: 'Resize chat',
        collapse: 'Collapse chat',
        maximize: 'Open full page',
        // objectstack#34608 — the drawer's History button and its in-place expand / restore.
        history: 'History',
        backToChat: 'Back to chat',
        expand: 'Expand',
        restore: 'Restore side panel',
        open: 'Open assistant',
        // objectui#11666 — the launchers' marker while a proposed write awaits approval.
        planAwaitingApproval: 'An action is waiting for your approval',
        close: 'Close',
        more: 'More actions',
      },
      group: {
        today: 'Today',
        yesterday: 'Yesterday',
        previous7Days: 'Previous 7 days',
        previous30Days: 'Previous 30 days',
        older: 'Older',
      },
    },
    // objectui#9954 — the environment admin's read-rate report (cloud#2333).
    // Two anomalous cases, two sets of words: an ABSENT `readsPerWrite` means the
    // environment wrote nothing at all, so the ratio is unbounded — the most
    // severe reading, and never a missing number. `{{threshold}}` always comes
    // from the wire; this repo holds no copy of the line. Report only — the copy
    // states that nothing is limited or blocked, and must keep doing so.
    readRate: {
      ratioTitle: 'Unusual read volume in this system',
      ratio: 'Reads are running at {{ratio}} rows for every row written. The platform flags anything above {{threshold}}. Nothing is limited or blocked; this is a report so the read pattern can be reviewed.',
      noWritesTitle: 'Reads with no writes at all in this system',
      noWrites: 'Rows are being read while none at all are being written, so the read rate has no upper bound. This is the most severe reading. The platform flags anything above {{threshold}}. Nothing is limited or blocked; this is a report so the read pattern can be reviewed.',
    },
    // objectui#10439 — the environment admin's storage-capacity banner (cloud#2135).
    // Raised by the tenant runtime's own verdict on `/api/v1/usage/storage`: `warn`
    // (80% and up) or `blocked` (uploads and bulk imports refused). `{{used}}` and
    // `{{limit}}` are that response's `usedMb` / `limitMb`, already formatted.
    storageUsage: {
      warningTitle: 'Storage is filling up',
      warning: '{{used}} MB of {{limit}} MB used. Uploads and imports pause once storage is full.',
      blockedTitle: 'Storage is full: uploads and imports are paused',
      blocked: '{{used}} MB of {{limit}} MB used. Existing data is untouched, and reading, exporting and editing single records still work.',
      upgrade: 'Upgrade to continue',
    },
    errors: {
      somethingWentWrong: 'Something went wrong',
      unexpectedError: 'An unexpected error occurred while rendering this view.',
      tryAgain: 'Try Again',
      goHome: 'Go Home',
      errorDetails: 'Error Details (dev only)',
    },
    // objectui#3546 slice four — the console's catch-all route (AppContent `RouteNotFound`).
    notFound: {
      title: 'Page not found',
      description: 'The URL you followed does not match any view in this app.',
      back: 'Go back',
    },
    theme: {
      toggle: 'Toggle theme',
      light: 'Light',
      dark: 'Dark',
      system: 'System',
    },
    objectData: {
      badge: 'Data',
      description: 'Shows only the records that match the filters below.',
      filteredBy: 'Filtered by',
      removeFilter: 'Remove filter {{field}}',
      saveAsView: 'Save as view',
      noAccessTitle: 'Access denied',
      noAccess: 'You do not have permission to view this data.',
    },
    // objectstack#30205 — the ban dialog's account of a user's open work (app-shell UserAssignedWorkPanel).
    assignedWork: {
      title: 'Records this person holds',
      loading: 'Counting the records this person holds…',
      countFailed: 'The records this person holds could not be counted: {{message}}',
      noClient: 'The records this person holds cannot be counted here.',
      none: 'This person holds no records you can read.',
      summary: 'Records you can read: {{total}}, owns {{owned}}, assigned {{assigned}}.',
      row: '{{object}} · {{field}}',
      notTransferable: 'Lists several people, so it cannot be handed over here.',
      ownerKept: 'Not handed over: this object keeps the owner of each record (Change Owner is off for it).',
      truncated: 'Not every user field was counted; this person may hold more.',
      unreadable: 'Not counted, because you cannot read them: {{objects}}',
      handoverTo: 'Hand over to',
      handoverHint: 'Optional. The ban does not wait for the hand-over.',
      handover: 'Hand over',
      handingOver: 'Handing over…',
      handoverNext: 'Hand over the next batch',
      targetBanned: 'That person is banned. Pick an active user.',
      transferRefused: 'The hand-over was refused: {{message}}',
      report: 'Handed over {{updated}}, {{failed}} could not be moved, {{remaining}} still held.',
      failure: '{{object}} {{id}}: {{message}}',
      // The same sentences on an AI service-account row (principal_kind agent).
      agent: {
        title: 'Records this AI service account holds',
        loading: 'Counting the records this AI service account holds…',
        countFailed: 'The records this AI service account holds could not be counted: {{message}}',
        noClient: 'The records this AI service account holds cannot be counted here.',
        summary: 'Records you can read: {{total}}, owns {{owned}}, assigned {{assigned}}.',
        none: 'This AI service account holds no records you can read.',
        truncated: 'Not every user field was counted; this AI service account may hold more.',
        report: 'Handed over {{updated}}, {{failed}} could not be moved, {{remaining}} still held.',
      },
    },
    // objectstack#43870 — what the ban dialog says on an AI service-account row, in place of the action's own description.
    banDialog: {
      agentDescription: 'Ban this AI service account? Its API keys are refused at once and until it is resumed. After this ban, only a platform administrator can resume it, and its accountable owner must be an active member of its organization. The same keys then work again.',
    },
    // objectstack#35403 — the Change Owner action, its dialog and its bulk report.
    changeOwner: {
      title: 'Change Owner',
      descriptionRecord: 'Hand this record to a new owner.',
      descriptionBulk: 'Hand {{count}} records to a new owner.',
      descriptionBulk_one: 'Hand {{count}} record to a new owner.',
      descriptionBulk_other: 'Hand {{count}} records to a new owner.',
      ownerFallback: 'Owner',
      targetPerson: 'A person',
      targetQueue: 'A queue',
      queue: 'Queue',
      queuePlaceholder: 'Pick a queue',
      declaredQueues: 'Or a queue an installed app declares',
      notify: 'Notify the new owner',
      alreadyOwner: 'This person already owns this record.',
      submit: 'Change Owner',
      submitting: 'Changing owner…',
      cancel: 'Cancel',
      close: 'Close',
      refused: 'The owner could not be changed: {{message}}',
      changed: 'Owner changed.',
      report: 'Moved {{moved}}, {{unchanged}} already had this owner, {{failed}} could not be moved.',
      failure: '{{id}}: {{message}}',
      skipped: '{{count}} selected records do not offer Change Owner and are left out.',
      skipped_one: '{{count}} selected record does not offer Change Owner and is left out.',
      skipped_other: '{{count}} selected records do not offer Change Owner and are left out.',
      cascadeHeading: 'Also move related records',
      cascadeHelp: 'Related records that point at this one and belong to its previous owner go to the new owner too.',
      cascadeOption: '{{object}} ({{field}})',
      cascadesFailed: 'The related records that can move along could not be read: {{message}}',
      cascadeReport: '{{object}} ({{field}}): moved {{moved}}, {{failed}} could not be moved.',
      cascadeRemaining: 'Left with the previous owner, past the 500-record limit of one change: {{count}}.',
      cascadeReadFailure: '{{object}} ({{field}}): the related records could not be read: {{message}}',
      gridOnly: 'To change the owner of several records at once, switch to a grid view.',
    },
    moveCompany: {
      title: 'Move to Another Company',
      access: 'This changes which company the records belong to. Wherever access is set to “Own company”, the new company counts from then on. The same goes for sharing rules and row rules that go by the company. Other access stays the same.',
      selected: '{{count}} records selected.',
      selected_one: '{{count}} record selected.',
      selected_other: '{{count}} records selected.',
      now: '{{record}} currently belongs to {{company}}',
      nowNone: '{{record}} currently belongs to no company',
      noCompany: 'No company',
      otherCompany: 'Another company',
      target: 'Move to',
      targetPlaceholder: 'Choose a company',
      search: 'Search companies',
      noMatch: 'No company found',
      loading: 'Reading what would change…',
      previewFailed: 'What would change could not be read: {{message}}',
      unavailable: '{{count}} selected records are no longer there or not visible to you, and stay as they are.',
      unavailable_one: '{{count}} selected record is no longer there or not visible to you, and stays as it is.',
      unavailable_other: '{{count}} selected records are no longer there or not visible to you, and stay as they are.',
      changes: 'What changes',
      alreadyThere: 'In {{company}} already, no change',
      fromTo: '{{from}} → {{to}}',
      recordCount: '{{count}} records',
      recordCount_one: '{{count}} record',
      recordCount_other: '{{count}} records',
      details: 'Detail records',
      detailSame: '{{count}} are in the same company. Tick to move them too.',
      detailSame_one: '{{count}} is in the same company. Tick to move it too.',
      detailSame_other: '{{count}} are in the same company. Tick to move them too.',
      detailBelow: 'What is under them in the same company goes along: {{objects}}.',
      detailOther: '{{count}} belong to another company and stay there.',
      detailOther_one: '{{count}} belongs to another company and stays there.',
      detailOther_other: '{{count}} belong to another company and stay there.',
      detailNone: '{{count}} belong to no company and stay as they are.',
      detailNone_one: '{{count}} belongs to no company and stays as it is.',
      detailNone_other: '{{count}} belong to no company and stay as they are.',
      detailsStay: 'What you do not tick stays in its company. You can move it later.',
      duplicates: '{{count}} records cannot move: {{company}} already has a record with the same number or code.',
      duplicates_one: '{{count}} record cannot move: {{company}} already has a record with the same number or code.',
      duplicates_other: '{{count}} records cannot move: {{company}} already has a record with the same number or code.',
      duplicatesUnread: 'The numbers could not be compared with those of {{company}}. You can still move the records.',
      detailDuplicates: '{{count}} cannot go along: {{company}} already has the same number or code.',
      detailDuplicates_one: '{{count}} cannot go along: {{company}} already has the same number or code.',
      detailDuplicates_other: '{{count}} cannot go along: {{company}} already has the same number or code.',
      detailUnchecked: '{{count}} were not checked for this beforehand. The move checks them.',
      detailUnchecked_one: '{{count}} was not checked for this beforehand. The move checks it.',
      detailUnchecked_other: '{{count}} were not checked for this beforehand. The move checks them.',
      refused: 'The records could not be moved: {{message}}',
      changed: 'Moved to {{company}}',
      submit: 'Move',
      submitCount: 'Move {{count}} records',
      submitCount_one: 'Move {{count}} record',
      submitCount_other: 'Move {{count}} records',
      submitting: 'Moving…',
      cancel: 'Cancel',
      close: 'Close',
      resultMoved: '{{count}} moved to {{company}}',
      resultMoved_one: '{{count}} moved to {{company}}',
      resultMoved_other: '{{count}} moved to {{company}}',
      resultUnchanged: '{{count}} were there already.',
      resultUnchanged_one: '{{count}} was there already.',
      resultUnchanged_other: '{{count}} were there already.',
      resultFailed: '{{count}} were not moved:',
      resultFailed_one: '{{count}} was not moved:',
      resultFailed_other: '{{count}} were not moved:',
      resultRemaining: '{{count}} are left in their company. Move them on their own.',
      resultRemaining_one: '{{count}} is left in its company. Move it on its own.',
      resultRemaining_other: '{{count}} are left in their company. Move them on their own.',
      resultUnread: 'These records could not be read, so none was moved: {{message}}',
      resultStopped: 'The move stopped before all records were done: {{message}}',
    },
    unitCompany: {
      title: 'Company assignments will change',
      description: 'Nothing is saved yet. Read what saving would change.',
      lost: '{{unit}} is no longer a company',
      group: '{{unit}} now stands for the whole group, and records belong to a company below it',
      lostPeople: '{{count}} people belong to no company after that.',
      lostPeople_one: '{{count}} person belongs to no company after that.',
      lostPeople_other: '{{count}} people belong to no company after that.',
      leave: '{{count}} people leave {{from}} and belong to no company',
      leave_one: '{{count}} person leaves {{from}} and belongs to no company',
      leave_other: '{{count}} people leave {{from}} and belong to no company',
      change: '{{count}} people move from {{from}} to {{to}}',
      change_one: '{{count}} person moves from {{from}} to {{to}}',
      change_other: '{{count}} people move from {{from}} to {{to}}',
      join: '{{count}} people join {{to}}',
      join_one: '{{count}} person joins {{to}}',
      join_other: '{{count}} people join {{to}}',
      createThere: 'What they create from then on belongs to {{to}}.',
      chooseThemselves: 'They choose the company themselves when they create a record.',
      recordsOf: 'Records that belong to {{unit}}:',
      recordsOwnedIn: 'Records they own in {{from}}:',
      recordsOwnedNone: 'Records they own that belong to no company:',
      move: 'Move {{count}} records to another company',
      move_one: 'Move {{count}} record to another company',
      move_other: 'Move {{count}} records to another company',
      moveTo: 'Move {{count}} records to {{company}}',
      moveTo_one: 'Move {{count}} record to {{company}}',
      moveTo_other: 'Move {{count}} records to {{company}}',
      elseLost: 'What you do not move still shows {{unit}} as its company, although it is no longer one.',
      elseGroup: 'What you do not move still shows {{unit}}, the group, as its company.',
      elseStay: 'What you do not move stays in {{from}}. You can move it later.',
      elseNone: 'What you do not move still belongs to no company. You can move it later.',
      save: 'Save',
      saveAndMove: 'Save and Move {{count}} Records',
      saveAndMove_one: 'Save and Move {{count}} Record',
      saveAndMove_other: 'Save and Move {{count}} Records',
      saveAnyway: 'Save Anyway',
      cancelled: 'Not saved.',
      moveTitle: 'Moving the records',
      saved: 'The business unit is saved.',
      progress: '{{done}} of {{total}} records done…',
      moved: '{{count}} records moved.',
      moved_one: '{{count}} record moved.',
      moved_other: '{{count}} records moved.',
      partly: 'Not every business unit was saved, so no record was moved.',
    },
    objectView: {
      // objectstack#44746 — Setup → Work Queues, Assignment Rules, Sharing Rules: the installed apps' own.
      installedItems: {
        queue: 'Installed apps have {{count}} work queues in force that are not in this list.',
        queue_one: 'Installed apps have {{count}} work queue in force that is not in this list.',
        queue_other: 'Installed apps have {{count}} work queues in force that are not in this list.',
        assignmentRule: 'Installed apps have {{count}} assignment rules in force that are not in this list.',
        assignmentRule_one: 'Installed apps have {{count}} assignment rule in force that is not in this list.',
        assignmentRule_other: 'Installed apps have {{count}} assignment rules in force that are not in this list.',
        sharingRule: 'Installed apps have {{count}} sharing rules in force that are not in this list.',
        sharingRule_one: 'Installed apps have {{count}} sharing rule in force that is not in this list.',
        sharingRule_other: 'Installed apps have {{count}} sharing rules in force that are not in this list.',
      },
      // objectstack#47493 — a Setup list whose other half is designed in Studio.
      studioCounterpart: {
        approvals: 'Approval flows are designed in App Studio.',
        assignmentRule: 'Assignment rules that come with apps are designed in App Studio.',
      },
      // objectui#13330 — Setup → Users on a managed environment.
      managedUsers: {
        inviteLine: 'Managed from the cloud: add people here, on this page. Users marked “Not authorized” have only basic access; give them a permission set or a position.',
        inviteLineNoAdd: 'Managed from the cloud: a platform administrator adds people on this page. Users marked “Not authorized” have only basic access; give them a permission set or a position.',
        unauthorized: 'Not authorized',
        unauthorizedHint: 'Holds no permission set beyond the baseline every signed-in member has. Give them a permission set or a position.',
        // objectstack#41302 — the roster state the hosting cloud reports for a row.
        invitationLapsed: 'Invitation lapsed',
        invitationLapsedHint: 'The invitation to the hosting organization was cancelled, declined or expired. Resend it from the row menu, or remove this person.',
        removedDeactivated: 'Removed from organization · Deactivated',
        removedHint: 'No longer a member of the hosting organization. Reactivating them from the row menu sends a new invitation.',
      },
      objectNotFound: 'Object Not Found',
      objectNotFoundDescription: 'The object "{{objectName}}" does not exist, or you do not have access to it.',
      objectNotFoundHint: 'Check your app navigation settings or select a different object from the sidebar.',
      objectPackageDisabled: 'The object "{{objectName}}" belongs to a package that is disabled, so it is not being served.',
      filterOrGroupNotEditable: 'This filter has an OR group beside other conditions, which the filter editor cannot show, so it is read-only here. The view still applies it.',
      filterNestedNotSavable: 'This filter uses nested condition groups, which a saved view cannot store. Flatten it to a single list of conditions to save it to the view.',
      systemViewReadonly: 'System view defined in code — read-only.',
      // ObjectView.tsx references ONE edit-denied key from four call sites
      // (rename / pin / set-as-default / configure), so the copy has to cover
      // any change to a built-in view rather than name one operation.
      cannotEditMetaView: 'This view is built in and defined in code — it cannot be changed.',
      // The 「Personalized · Reset to view」 marker's words (objectstack#28950), no longer drawn
      // since objectstack#35955: kept in every pack, so no published key goes away.
      resetView: 'Reset to view',
      resetViewTitle: 'Puts back this view’s own filters, search, sort, grouping, column layout, hidden fields, density, layout, row color, row numbers and inline editing. Pinned views, favorites and how records open stay as they are. Only your list changes.',
      personalized: 'Personalized',
      personalizedHeading: 'Your list differs from this view in',
      // objectstack#35955 — a list's unsaved changes: Reset and Update view
      // (objectstack#36737, the view's own actions, as Twenty's).
      draft: {
        discard: 'Reset',
        discardTitle: 'Puts the list back as its view declares it: filters, sort, grouping, columns and layout. Column widths and row height stay.',
        save: 'Update view',
        heading: 'Unsaved changes',
        partSeparator: ', ',
        saveToView: 'Save to this view',
        saveAsMyView: 'Save as my view',
        copyName: '{{name}} copy',
        saved: 'Saved',
        // objectstack#39377 — under the design mode, 「Update view」 stages the list for the bar.
        stageToView: 'Apply to this view',
      },
      // objectstack#39377 — a shared view's structure is changed under the design mode.
      designMode: {
        viewItem: 'View: {{name}}',
        outsideMode: 'Shared views are changed in {{mode}}. Turn it on from the app menu to change this view.',
        viewPendingDraft: 'This view has unpublished changes in App Studio. Publish or discard them there, then change it here.',
        viewNotWritable: 'This view comes from a read-only package, so it cannot be changed here. Save the list as your own view instead.',
        viewUnreadable: 'The view could not be read, so it cannot be changed now. Reload the page and try again.',
      },
      linkFilterRefused: 'This link’s filter was not applied. It names a field you can’t filter on here, so the list shows the view without it.',
      personalizedParts: {
        kanban: "Board settings",
        filters: 'Filters',
        search: 'Search',
        sort: 'Sort',
        grouping: 'Grouping',
        columns: 'Column layout',
        hiddenFields: 'Hidden fields',
        summaries: 'Calculations',
        density: 'Density',
        layout: 'Layout',
        rowColor: 'Row color',
        inlineEdit: 'Inline editing',
      },
      saveRefused: {
        packaged: 'This view comes with an app package and can’t be changed directly. You can save it as your own view.',
      },
      cannotDeleteMetaView: 'This view is built in and defined in code — it cannot be deleted.',
      expandToPage: 'Open as full page',
      openInSidePanel: 'Open in side panel',
      allRecords: 'All Records',
      new: 'New',
      import: 'Import',
      importTitle: 'Import from CSV',
      newObject: 'New {{object}}',
      importExport: 'Import / Export',
      select: 'Select',
      importedToast: 'Imported {{count}} row(s).',
      importedToast_one: 'Imported {{count}} row.',
      importedToast_other: 'Imported {{count}} rows.',
      importedWithSkipped: 'Imported {{ok}} row(s); skipped {{skipped}}.',
      sharedMappingNameTaken: 'A mapping named “{{name}}” already exists. Choose another API name.',
      sharedMappingDraftPending: 'An unpublished draft already uses the name “{{name}}”, so nothing was saved. Choose another API name.',
      sharedMappingSystemApp: 'A shared mapping can’t be saved in a system app: it ships with the platform and has no package for your changes. Save it while importing in one of your business apps instead.',
      configureView: 'Configure View',
      toolbarEnabledCount: '{{count}} of {{total}} enabled',
      searchFields: 'Search fields…',
      title: 'Title',
      viewType: 'View type',
      recordCount: '{{count}} records',
      recordCount_one: '{{count}} record',
      recordCount_other: '{{count}} records',
      save: 'Save',
      discard: 'Discard',
      createView: 'Create View',
      createViewDesc: 'Pick a view type, then give it a name. You can change every setting afterwards.',
      cancel: 'Cancel',
      create: 'Create',
      delete: 'Delete',
      deleteViewTitle: 'Delete view',
      deleteViewConfirm: 'Are you sure you want to delete the view "{{name}}"? This cannot be undone.',
      deleteDefaultViewConfirm: 'Are you sure you want to delete the view "{{name}}"? This list opens on it by default. Without it, the list opens on "{{next}}" for everyone who has not pinned another view. This cannot be undone.',
      restoreFactory: 'Restore',
      restoreFactoryTitle: 'Restore factory version',
      restoreFactoryConfirm: 'Restore the view "{{name}}" to the version its package ships? Everyone who uses this view will see the factory version again, and everything changed here, such as its name, columns and filter, is removed.',
      restoreFactoryDone: 'Restored the factory version of "{{name}}"',
      bulkDeleteConfirm: 'Delete {{count}} selected records? This cannot be undone.',
      bulkDeleteConfirm_one: 'Delete {{count}} selected record? This cannot be undone.',
      bulkDeleteConfirm_other: 'Delete {{count}} selected records? This cannot be undone.',
      bulkDeleteQuestion: 'Delete {{count}} selected records?',
      bulkDeleteQuestion_one: 'Delete {{count}} selected record?',
      bulkDeleteQuestion_other: 'Delete {{count}} selected records?',
      duplicateViewName: 'A view with this name already exists.',
      viewTypeGrid: 'Grid',
      viewTypeGridDesc: 'A spreadsheet-style table of records.',
      viewTypeKanban: 'Kanban',
      viewTypeKanbanDesc: 'Cards grouped into columns by a single-select field.',
      viewTypeCalendar: 'Calendar',
      viewTypeCalendarDesc: 'Records placed on a monthly calendar by date.',
      viewTypeGallery: 'Gallery',
      viewTypeGalleryDesc: 'Large image cards driven by an attachment field.',
      viewTypeTimeline: 'Timeline',
      viewTypeTimelineDesc: 'Records along a horizontal time axis.',
      viewTypeGantt: 'Gantt',
      viewTypeGanttDesc: 'Project bars with start / end and dependencies.',
      viewTypeMap: 'Map',
      viewTypeMapDesc: 'Geographic markers from latitude / longitude fields.',
      viewTypeChart: 'Chart',
      viewTypeChartDesc: 'Aggregated bar / line / pie visualisations.',
      viewTypeTree: 'Tree',
      viewTypeTreeDesc: 'Nest self-referencing records into a hierarchy by a parent field.',
      viewTypeTimesheet: 'Timesheet',
      viewTypeTimesheetDesc: 'Enter a number per row and weekday; each filled cell is one record.',
      parentField: 'Parent field',
      parentFieldHelp: 'The field pointing to the parent record (same object) that defines the hierarchy. Only self-referencing fields qualify.',
      timesheetRowField: 'Row field',
      timesheetRowFieldHelp: 'Each row of the grid is one value of this field, such as a project.',
      timesheetDateField: 'Date field',
      timesheetDateFieldHelp: 'Records are placed on the weekday matching this date.',
      timesheetValueField: 'Value field',
      timesheetValueFieldHelp: 'The number each cell shows and edits, such as hours.',
      newView: 'New View',
      viewName: 'Name',
      viewNameHelp: 'Machine key (snake_case). Auto-filled from the title — edit if you like.',
      viewNameRequired: 'Enter a key (lowercase letters, numbers, underscore). Not auto-filled for non-Latin titles.',
      viewNameInvalid: 'Use lowercase letters, numbers and underscores; start with a letter or underscore.',
      groupByField: 'Group by field',
      groupByFieldHelp: 'The kanban groups records into columns by this field\'s values.',
      startDateField: 'Start date field',
      startDateFieldHelp: 'The calendar places records on the cell matching this date.',
      ganttStartDateFieldHelp: 'The left edge of each Gantt bar uses this date.',
      ganttEndDateFieldHelp: 'The right edge of each Gantt bar uses this date.',
      timelineDateFieldHelp: 'Records are placed on the timeline by this date.',
      titleField: 'Title field',
      latitudeField: 'Latitude field',
      latitudeFieldHelp: 'Field providing the latitude coordinate (geo fields only).',
      longitudeField: 'Longitude field',
      longitudeFieldHelp: 'Field providing the longitude coordinate (geo fields only).',
      imageField: 'Image field',
      imageFieldHelp: 'The gallery cover comes from this image or attachment field.',
      selectField: 'Select field…',
      selectOption: 'Select…',
      noEligibleFieldForType: 'No eligible field of this type. Add one to the object first.',
      viewTypeUnavailable: 'This object has no field that can serve as "{{field}}".',
      chartType: 'Chart type',
      chartTypeHelp: 'Determines how the data is rendered.',
      chartTypeBar: 'Bar chart',
      chartTypeLine: 'Line chart',
      chartTypePie: 'Pie chart',
      chartTypeArea: 'Area chart',
      chartTypeScatter: 'Scatter chart',
      dataset: 'Dataset',
      datasetHelp: 'The chart reads its numbers from this dataset of the object.',
      chartMeasure: 'Measure',
      chartMeasureHelp: 'The dataset measure plotted on the value axis.',
      chartDimension: 'Dimension',
      chartDimensionHelp: 'The dataset dimension the values are grouped by (optional).',
      viewTypeUnavailableDataset: 'This object exposes no dataset to chart.',
      noDatasetMeasure: 'This dataset declares no measure to chart.',
      endDateField: 'End date field',
      ufAddField: '+ Add filter field…',
      ufShowAllRecords: 'Show "All records" tab',
    },
    // The runtime draft bar's Publish / Discard refusals (RuntimeDraftBar,
    // objectui#11583). The toast's description is the refusal itself.
    runtimeDraft: {
      publishFailed: 'Publish failed',
      discardFailed: 'Discard failed',
    },
    localeSwitcher: {
      label: 'Language',
      appContentDefault: 'App content shows in the default language',
    },
    system: {
      aiApprovals: {
        title: 'AI Approvals',
        subtitle: 'Review actions an AI agent proposed. Approve to execute them server-side; reject to send a reason back to the model so it can revise the next turn.',
        queueTitle: 'Queue',
        queueDescription: 'Polled every 5 seconds. Decisions are recorded under your identity.',
      },
      // objectui#13460 — System → Audit Log (`AuditLogPage`).
      auditLog: {
        title: 'Audit Log',
        subtitle: 'Read-only system activity and record changes. Newest first.',
        openAsList: 'Open as list',
        openEntryPage: 'Open entry page',
        openEntryPageHint: 'The entry page lists every change to the same record, newest first.',
        idNotCopied: "The browser didn't copy the ID. Select it here and copy it yourself.",
        openPresetAsList: 'Open {{label}} as list',
        presets: 'Presets',
        presetOtherSource: 'This view reads another data source.',
        presetFilterUnsupported: "This view's filter cannot be applied here: {{message}}",
        showInternalTrail: 'Show internal trail',
        showInternalTrailHint: 'Also list the rows the platform writes beside each action: stored setting values, settings history, metadata storage and versions.',
        action: 'Action',
        allActions: 'All actions',
        object: 'Object',
        anyObject: 'Any object',
        searchObjects: 'Search objects…',
        loadingObjects: 'Loading objects…',
        noObjects: 'No objects found.',
        actor: 'Actor',
        anyUser: 'Any user',
        from: 'From',
        to: 'To',
        clearFilters: 'Clear filters ({{n}})',
        loadFailed: 'Failed to load audit log',
        emptyTitle: 'No audit entries',
        emptyFiltered: 'Try clearing filters or widening the date range.',
        emptyUnfiltered: 'Events will appear here once tracked objects are modified.',
        timestamp: 'Timestamp',
        page: 'Page {{page}}',
        pageEnd: 'Page {{page}} · end',
        eventFallback: 'Audit Event',
        ipAddress: 'IP Address',
        tenant: 'Tenant',
        targetRecord: 'Target record',
        userAgent: 'User Agent',
        changePayload: 'Change payload',
        before: 'Before',
        after: 'After',
        valuesNotShown: 'The values recorded on this row are not shown for now. They remain stored in the audit log.',
        metadata: 'Metadata',
        system: 'System',
      },
    },
  },
  auth: {
    login: {
      title: 'Sign in to your account',
      description: 'Enter your email and password to continue',
      emailLabel: 'Email',
      emailPlaceholder: 'name@example.com',
      passwordLabel: 'Password',
      passwordPlaceholder: 'Enter your password',
      forgotPasswordText: 'Forgot password?',
      submitButton: 'Sign In',
      submittingButton: 'Signing in…',
      noAccountText: "Don't have an account?",
      signUpText: 'Sign up',
      signingIn: 'Signing you in…',
      directSignIn: {
        description: "Sign in with your organization's single sign-on.",
        retry: "Continue with single sign-on",
      },
      ssoHandoff: 'Continue to {{target}}',
      ssoHandoffClient: "Sign in to continue to {{clientName}}",
      // Phone/OTP sign-in labels. `LoginForm` interpolates `{seconds}` with a
      // literal `.replace('{seconds}', …)` of its own (in `LoginForm`),
      // so those SINGLE braces must survive translation — i18next never sees
      // them.
      emailOrPhoneLabel: 'Email or phone number',
      emailOrPhonePlaceholder: 'name@example.com or +1 555 000 0000',
      phoneLabel: 'Phone number',
      phonePlaceholder: '+1 555 000 0000',
      otpCodeLabel: 'Verification code',
      otpCodePlaceholder: '6-digit code',
      sendOtpButton: 'Get code',
      resendOtpCountdownText: 'Resend in {seconds}s',
      usePhoneOtpText: 'Sign in with verification code',
      usePasswordSignInText: 'Sign in with password instead',
      // The social provider buttons and the divider under them
      // (`SocialSignInButtons`, fed through `LoginForm`'s labels).
      // `{provider}` is the component's own single-brace hole, filled by a
      // literal `.replace()` with the provider's name as the server reports
      // it — the same convention as `{seconds}` above (objectui#10900).
      socialButton: 'Continue with {provider}',
      orText: 'or continue with email',
      // SSO sign-in (objectui#12762): the SSO button, and under SSO-only
      // ("enforced") mode the line that says how to sign in, the break-glass
      // link to the password form and the link back. Each English value is
      // `LoginForm`'s own default for that label, so an English session reads
      // the same with or without the pack.
      ssoButton: 'Sign in with SSO',
      ssoNoProviderText: 'No SSO provider is configured for this email domain.',
      // Shown before any request when "Sign in with SSO" is pressed with no
      // email: single sign-on routes by the email's domain (objectstack#32087).
      ssoEmailRequiredText: "Enter your work email to sign in with SSO.",
      ssoOnlyDescription: "Sign in with your organization's single sign-on",
      noSignInMethodText: 'No sign-in method is available. Contact your administrator.',
      usePasswordText: 'Use a password instead',
      backToSsoText: 'Back to single sign-on',
      // objectstack#29105 — the second step of a password sign-in for an account
      // with two-factor sign-in on: the code from the authenticator app, or a
      // backup code. Each English value is `LoginForm`'s own default.
      twoFactorTitle: 'Two-factor authentication',
      twoFactorDescription: 'Enter the 6-digit code from your authenticator app.',
      twoFactorBackupDescription: 'Enter one of the backup codes you saved when you set up two-factor authentication.',
      twoFactorCodeLabel: 'Authentication code',
      twoFactorBackupCodeLabel: 'Backup code',
      twoFactorVerifyButton: 'Verify',
      twoFactorVerifyingButton: 'Verifying…',
      twoFactorUseBackupCodeText: 'Use a backup code instead',
      twoFactorUseAuthenticatorText: 'Use your authenticator app instead',
      twoFactorBackText: 'Back to sign in',
      // objectstack#40898 — the step a password sign-in continues into when an
      // administrator's forced password change is pending: the full-screen
      // remediation form's words, with `{min}` / `{max}` as the step's own
      // single-brace holes (kept out of i18next's interpolation).
      forcedPasswordChangeTitle: 'You must change your password',
      forcedPasswordChangeDescription: 'An administrator set a temporary password for you. Choose a new password of your own to continue.',
      forcedPasswordChangeNewPasswordLabel: 'New password',
      forcedPasswordChangeConfirmPasswordLabel: 'Confirm new password',
      forcedPasswordChangeSignOutOthersLabel: 'Sign out other devices',
      forcedPasswordChangeRuleText: 'Use at least {min} characters.',
      forcedPasswordChangeSubmitButton: 'Change password & continue',
      forcedPasswordChangeSubmittingButton: 'Updating…',
      forcedPasswordChangeMismatchError: 'New passwords do not match.',
      forcedPasswordChangeSameAsTemporaryError: 'Choose a new password that is different from your temporary password.',
      forcedPasswordChangeTooShortError: 'This password is too short. Use at least {min} characters.',
      forcedPasswordChangeTooLongError: 'This password is too long. Use at most {max} characters.',
      forcedPasswordChangeServerTooShortError: "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is.",
      forcedPasswordChangeServerTooLongError: 'This password is longer than this system allows. Choose a shorter password.',
      forcedPasswordChangeWrongPasswordError: 'The password you entered is incorrect. Check it and try again.',
      forcedPasswordChangeFailedError: 'Could not change password.',
      forcedPasswordChangeSignOutText: 'Sign out instead',
      // objectui#12600 — the console login card's own header, the password
      // field's reveal toggle, and the footer's legal links.
      welcomeTitle: 'Welcome back',
      welcomeDescription: 'Sign in to continue your work',
      // The same card's header when the visitor arrived signed out from an
      // invitation link (`?redirect=/accept-invitation/ID`), and the
      // register-first action above the form (#25886). The generic copy names
      // no organization or inviter; the `invitationPreview*` lines below do,
      // once the signed-out invitation preview answers for the link's id
      // (#26473). `{{email}}` is the MASKED address the preview returns.
      invitationTitle: 'Accept your invitation',
      invitationDescription: 'Use the email address the invitation was sent to.',
      invitationSignUpButton: 'Create an account and join',
      invitationSignInDivider: 'or sign in to an existing account',
      invitationPreviewTitle: '{{inviter}} invited you to join {{organization}}',
      invitationPreviewTitleNoInviter: 'You are invited to join {{organization}}',
      invitationPreviewDescription: 'Use the email address the invitation was sent to ({{email}}).',
      // #27509 — the card for an invitation link the server no longer knows:
      // the server's one not-found answer cannot say why, so neither does this.
      invitationGoneTitle: 'This invitation link is no longer valid',
      invitationGoneDescription: 'It may have expired, been used, or been withdrawn. Ask the person who invited you to send a new invitation.',
      invitationGoneSignIn: 'Go to sign in',
      invitationLinkHint: 'Have an invitation? Open the link in the invitation email to accept it.',
      // #32021 — the card on a deployment with no account yet (the server
      // answered `hasOwner: false`): set up, not signed in to.
      firstOwner: {
        title: 'Set up this deployment',
        description: 'Nobody has an account here yet. The first account you create owns this deployment.',
        createButton: 'Create the owner account',
        signInDivider: 'or sign in to an existing account',
      },
      showPasswordText: 'Show password',
      hidePasswordText: 'Hide password',
      footer: {
        privacy: 'Privacy',
        terms: 'Terms',
      },
      devAdminHint: {
        title: 'Local development instance',
        signIn: 'Sign in as dev admin',
      },
      errors: {
        invalidCredentials: 'Invalid email or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Reset it to sign in right away.',
        // The same refusal where no mail leaves the deployment (`features.emailDelivery: false`).
        invalidCredentialsNoMail: 'Invalid email or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Ask your administrator to reset it.',
        // objectstack#47402 — the same refusal when the person signed in with a phone number.
        invalidPhoneCredentials: 'Invalid phone number or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Reset it to sign in right away.',
        invalidPhoneCredentialsNoMail: 'Invalid phone number or password. After several failed attempts, sign-in is paused for a while. Forgot your password? Ask your administrator to reset it.',
        phoneNotRegistered: 'No account is registered for this phone number. Check the number and try again.',
        // objectstack#47414 — refusals of the texted code itself, on the sign-in page and
        // (the first four) the reset by text message.
        phoneCodeInvalid: 'That verification code is not correct. Check the code and try again.',
        phoneCodeExpired: 'This verification code has expired. Get a new code and try again.',
        phoneCodeNotFound: 'There is no verification code in use for this phone number. Get a new code and try again.',
        phoneCodeTooManyAttempts: 'Too many incorrect codes, so this verification code no longer works. Get a new code and try again.',
        phoneNumberInvalid: 'This phone number is not valid. Check the number and try again.',
        emailNotVerified: 'Please verify your email address before signing in.',
        // objectstack#32432 — `BANNED_USER` with `details.cause: 'scim_deactivated'`:
        // the identity provider deactivated the account. An administrator's ban (no cause) reads `accountDisabled` below.
        accountDeactivated: "Your account has been deactivated by your organization. Contact your administrator.",
        oauthCallbackFailed: 'Single sign-on could not be completed — the sign-in link expired or was already used. Please try again.',
        // objectstack#32087 — a refused single sign-on, by the code it lands
        // with (`ssoCallbackRefusal.ts` in the console). `oauthCallbackFailed`
        // above stays for a code with no sentence of its own.
        ssoAccountNotInvited: "Your account isn't set up for this system yet. Ask your administrator to invite you.",
        ssoAccountNotLinked: "An account with your email already exists here, but it isn't connected to single sign-on. Sign in another way, or ask your administrator to connect it.",
        ssoResponseRejected: "Your organization's sign-in service sent a response this system could not accept. Ask your administrator to check the single sign-on setup.",
        // A refused account creation on the sign-in return: the email is not at a domain
        // this system accepts (`EMAIL_DOMAIN_NOT_ALLOWED`, from the SSO proven-domain rule
        // or the `email_domain` audience posture), or is not an address (`INVALID_EMAIL`).
        ssoEmailDomainNotAllowed: "No account was created: your email address isn't at a domain this system accepts new accounts from. Use your organization email, or ask your administrator.",
        ssoEmailNotAnAddress: "No account was created: your organization's sign-in service did not send a usable email address for you. Ask your administrator to check the single sign-on setup.",
        ssoStartFromLoginPage: "Sign-in has to start from this system's login page. Enter your work email here and choose Sign in with SSO.",
        ssoTechnicalDetails: "Technical details",
        directSignInIncomplete: "Sign-in did not complete: you came back from single sign-on without being signed in. Check that this browser allows cookies for this site, then try again.",
        directSignInUnavailable: "Single sign-on could not be started for this system. Ask your administrator to check which sign-in service it uses.",
        directSignInRateLimited: "Too many sign-ins were started from this network just now. Wait a few seconds, then try again.",
        networkNotAllowed: "This system does not allow sign-in from your network. Connect from an allowed network (for example your organization's office network or VPN), or ask your administrator.",
        // objectstack#32992 — `access_denied`: the identity provider refused the
        // signed-in account for this environment, with its two ways on.
        ssoAccessDenied: "The account you signed in with does not have access to this system. Sign in with an account that has access, or ask an administrator of this system's organization to add you as a member.",
        ssoAccessDeniedNotMember: "The account you signed in with is not a member of this system's organization. Sign in with an account that is, or ask an administrator of the organization to invite you.",
        ssoAccessDeniedInvitationPending: "You have been invited to this system's organization, but the invitation has not been accepted yet. Accept the invitation from your email, then sign in again.",
        ssoSwitchAccount: "Switch account",
        ssoBackToConsole: "Back to console",
        ssoSwitchAccountHint: "Switch account opens your sign-in service in a new tab and signs you out there. Then sign in here again with an account that has access.",
        // objectstack#43537 — the sign-in service refused the system's address: `invalid_redirect`, or
        // `invalid_request` with the description of an address that is not HTTPS. The title and the button are for a person already signed in.
        ssoAddressRefused: "The sign-in service does not accept the address of the system you are signing in to. Trying again will not help. Tell your administrator.",
        ssoAddressRefusedTitle: "The system could not be opened",
        ssoAddressRefusedContinue: "Go to my account",
        // objectstack#43697 — any other refusal of a sign-in, for a person already signed in. True for every code.
        signInStopped: "Something stopped this sign-in. You are still signed in here with your account. If it happens again, tell your administrator.",
        signInStoppedTitle: "Sign-in was not completed",
        // A signed-in person's link refused by the callback (`email_does_not_match`), shown where they land.
        linkEmailMismatch: "The account was not linked: its email address doesn't match the one on the account you're signed in with. Link an account that uses the same email address.",
        // objectstack#33498 — the vendor's other two link refusals, shown the same way.
        linkAlreadyLinkedToOtherUser: "The account was not linked: it is already linked to a different user of this system. Link a different account, or sign in as the user it is linked to and unlink it there first.",
        linkUnableToLink: "The account could not be linked. Check that its email address is verified with that sign-in service, then try again. If it still fails, ask your administrator.",
        // ADR-0166 D3 — `signup_disabled`: a sign-in method not linked to any
        // account here, refused because sign-up through it is off.
        signupDisabled: "The method you signed in with isn't linked to your account on this system yet, so it can't sign you in. Sign in another way first, then link it under Linked Accounts.",
        signupDisabledProvider: "{{provider}} isn't linked to your account on this system yet, so it can't sign you in. Sign in another way first; after you sign in, you'll be taken to Linked Accounts to link {{provider}}.",
        signupDisabledNoOtherWay: "{{provider}} isn't linked to your account on this system yet, so it can't sign you in, and this system offers no other way to sign in. Ask your administrator to set up an account for you.",
        // objectstack#29105 — refusals of the two-factor sign-in step, by the
        // server's code (`signInRefusalMessages`).
        twoFactorInvalidCode: 'That code is not valid. Check your authenticator app and try again.',
        twoFactorInvalidBackupCode: 'That backup code is not valid or has already been used.',
        twoFactorTooManyAttempts: 'Too many incorrect codes. Sign in with your password again.',
        twoFactorExpired: 'This sign-in has expired. Sign in with your password again.',
        twoFactorLocked: 'Too many failed attempts. Your account is temporarily locked. Try again later.',
        // objectstack#34171 — a cloud-managed runtime's 409 `RESOURCE_CONFLICT` on the
        // password doors (`signInRefusalMessages`, `passwordDoorRefusalMessages`).
        managedPasswordSignIn: "This deployment signs you in through its identity provider, so a password can't be used here. Use the identity provider's button above to sign in.",
        managedPasswordReset: "This deployment signs you in through its identity provider, so no password is set or reset here. Sign in with the identity provider's button on the sign-in page.",
        // objectstack#40296 — the origin check's `INVALID_ORIGIN` (`{{url}}` is the served
        // `features.publicBaseUrl`), an administrator's bare `BANNED_USER`, and the server's
        // password-length bounds when the server serves none (a served bound reads
        // `auth.passwordRule.*`, which names it — objectstack#40443), so no number is named.
        invalidOrigin: "This system does not accept sign-in from the address this page was opened at. Open this page at {{url}} and try again.",
        invalidOriginNoUrl: "This system does not accept sign-in from the address this page was opened at. Open it at the address your administrator gave you and try again.",
        accountDisabled: "Your account has been disabled, so you cannot sign in. Ask your administrator to enable it again.",
        // objectstack#43135 — `503 SERVICE_UNAVAILABLE`: the server could not reach what a sign-in needs.
        serviceUnavailable: "Sign-in is temporarily unavailable because of a problem on the server. Wait a moment and try again. If it keeps happening, contact your administrator.",
        passwordTooShort: "This password is shorter than this system's minimum length. Choose a longer password, or ask your administrator what the minimum is.",
        passwordTooLong: "This password is longer than this system allows. Choose a shorter password.",
        // objectstack#42983 — too few kinds of character for the server's complexity rule.
        passwordTooSimple: "This password is too simple. Choose one that mixes uppercase letters, lowercase letters, digits and symbols.",
        // objectstack#43177 — a default (development seed) password, chosen for an account or used to sign in.
        defaultPasswordChoice: "This is a default password meant for development only, so this system does not accept it. Choose a different password.",
        defaultPasswordSignIn: "This is a default password meant for development only, so it cannot be used to sign in here. The person who runs this server can set a new password with the command \"os user set-password\".",
      },
    },
    // objectstack#40443 — the password length rule the server serves
    // (`emailPassword.minPasswordLength` / `maxPasswordLength`): the line
    // under a new-password field, and the refusals before submit.
    passwordRule: {
      atLeast: 'Use at least {{min}} characters.',
      tooShort: 'This password is too short. Use at least {{min}} characters.',
      tooLong: 'This password is too long. Use at most {{max}} characters.',
    },
    // The checkbox on the console's change-password forms, ticked to start with.
    passwordChange: {
      signOutOthers: 'Sign out other devices',
    },
    register: {
      title: 'Create an account',
      byInvitationTitle: 'Registration is by invitation',
      description: 'Create your account to start building.',
      invitationTitle: 'Create an account to join',
      invitationDescription: 'Register with the email address the invitation was sent to. The invitation can only be accepted with that address.',
      invitationPreviewDescription: 'Register with the email address the invitation was sent to ({{email}}). The invitation can only be accepted with that address.',
      nameLabel: 'Name',
      namePlaceholder: 'John Doe',
      emailLabel: 'Email',
      emailPlaceholder: 'name@example.com',
      passwordLabel: 'Password',
      // `{min}` is filled by RegisterForm with the served minimum (objectstack#40443).
      passwordPlaceholder: 'Create a password (min. {min} characters)',
      confirmPasswordLabel: 'Confirm Password',
      confirmPasswordPlaceholder: 'Confirm your password',
      passwordMismatchError: 'Passwords do not match',
      passwordTooShortError: 'Password must be at least {min} characters',
      // #32021 — each field's own line under it; the form is `noValidate`.
      nameRequiredError: 'Enter your name',
      emailRequiredError: 'Enter your email address',
      emailInvalidError: 'Enter an email address such as name@example.com',
      firstOwner: {
        title: 'Create the owner account',
        description: 'Nobody has an account here yet. The account you create now owns this deployment; you can invite colleagues after.',
      },
      submitButton: 'Create Account',
      submittingButton: 'Creating account…',
      hasAccountText: 'Already have an account?',
      signInText: 'Sign in',
      // Same pair as `auth.login.socialButton` / `orText`, for sign-up.
      socialButton: 'Sign up with {provider}',
      orText: 'or continue with email',
      captchaRetry: 'Retry',
      // objectstack#39869 item 1 — the line under the submit button that says what
      // creating the account agrees to, naming the legal links the server serves.
      consent: {
        both: 'By creating an account, you agree to the {{terms}} and the {{privacy}}.',
        termsOnly: 'By creating an account, you agree to the {{terms}}.',
        privacyOnly: 'By creating an account, you acknowledge the {{privacy}}.',
        terms: 'Terms of Service',
        privacy: 'Privacy Policy',
      },
      errors: {
        userExists: 'An account with this email already exists. Try signing in instead.',
        selfRegistrationClosed: 'Self-registration is not open on this system. Ask an administrator for an invitation.',
        captchaFailed: 'The security check did not complete. Please try it again.',
        emailDomainNotAllowed: "This email's domain is not allowed to register here. Use your organization email, or ask an administrator for an invitation.",
        // #27509 — `selfRegistrationClosed` for a visitor holding an invitation
        // link; `{{email}}` is the MASKED address the preview returns.
        invitationSentTo: 'This invitation was sent to {{email}}. Register with that address to accept it.',
        invitationAddressOnly: 'This invitation can only be accepted with the address it was sent to. Register with that address.',
        // objectstack#40296 — the origin check's `INVALID_ORIGIN` on sign-up; `{{url}}` is the served `features.publicBaseUrl`.
        invalidOrigin: "This system does not accept registration from the address this page was opened at. Open this page at {{url}} and try again.",
        invalidOriginNoUrl: "This system does not accept registration from the address this page was opened at. Open it at the address your administrator gave you and try again.",
      },
      verifyInbox: {
        title: 'Check your inbox',
        description: "We've sent a verification link to {{email}}. Click the link to activate your account.",
        resend: 'Resend verification email',
        resending: 'Sending…',
        resent: 'Verification email sent.',
        backToSignIn: 'Back to sign in',
      },
    },
    forgotPassword: {
      title: 'Reset your password',
      description: "Enter your email address and we'll send you a link to reset your password",
      emailLabel: 'Email',
      emailPlaceholder: 'name@example.com',
      submitButton: 'Send Reset Link',
      submittingButton: 'Sending…',
      successTitle: 'Check your email',
      successDescription: "We've sent a password reset link to {email}. Please check your inbox.",
      backToSignInText: 'Back to sign in',
      rememberPasswordText: 'Remember your password?',
      signInText: 'Sign in',
      // The SMS branch of the same form: request an OTP, then set the new
      // password inline instead of following an emailed link. `{seconds}` is
      // ForgotPasswordForm's own hole (packages/auth/src/ForgotPasswordForm.tsx:367).
      phoneLabel: 'Phone number',
      phonePlaceholder: '+1 555 000 0000',
      phoneDescription: "Enter your phone number and we'll text you a verification code.",
      otpCodeLabel: 'Verification code',
      otpCodePlaceholder: '6-digit code',
      sendOtpButton: 'Get code',
      resendOtpCountdownText: 'Resend in {seconds}s',
      newPasswordLabel: 'New password',
      newPasswordPlaceholder: 'Enter a new password',
      resetButton: 'Reset Password',
      usePhoneResetText: 'Reset via SMS code',
      useEmailResetText: 'Reset via email instead',
      phoneSuccessTitle: 'Password reset',
      phoneSuccessDescription: 'Your password has been reset. You can now sign in with your new password.',
      noDeliveryTitle: "A reset link can't be emailed here",
      noDeliveryDescription: "This deployment doesn't send email, so no password reset link can reach you. Ask an administrator: they can set a new password for you from Setup → Users & Organization → Users.",
      noDeliveryAdminHint: "Are you the administrator? On the computer that runs the system, run:",
      noDeliveryAdminCommand: "objectstack user set-password <your email>",
    },
    resetPassword: {
      title: 'Set a new password',
      description: 'Choose a password you have not used before.',
      newPassword: 'New password',
      confirmPassword: 'Confirm password',
      submit: 'Update password',
      submitting: 'Updating…',
      success: 'Password updated',
      failed: 'Reset failed',
      invalidToken: 'This reset link is invalid or has expired.',
      missingToken: 'Reset link is missing or expired',
      passwordsMismatch: 'Passwords do not match',
      requestNewLink: 'Request a new link',
    },
    verifyEmail: {
      title: 'Verify your email address',
      description: 'We sent a verification link and a 6-digit code to your email address. Click the link, or enter the code below.',
      sentTo: 'Sent to:',
      verifyingTitle: 'Verifying…',
      verifyingDescription: 'Hang tight while we confirm your email.',
      successTitle: 'Email verified',
      successDescription: 'Your email is confirmed. You can now sign in.',
      handoffSuccessDescription: 'Your email is confirmed. Go back to the app you were signing in to, and sign in there.',
      errorTitle: 'Verification failed',
      errorDescription: 'Verification failed. Please request a new link.',
      missingToken: 'Verification link is missing a token.',
      emailMissing: 'Email address is missing',
      resendButton: 'Resend verification email',
      // objectstack#34706 — the prompt's copy on an arrival that sent no mail.
      sendDescription:
        'Your email address has not been verified yet. Send a verification link to {{email}}, then click the link to verify your account.',
      sendButton: 'Send verification email',
      resending: 'Sending…',
      codeLabel: 'Or enter the 6-digit code from the email',
      codeInvalid: 'That code is not correct. Check the email and try again.',
      codeExpired: 'That code has expired. Send a new email to get a new code.',
      codeAttemptsExhausted: 'Too many wrong codes. Use the link in the email, or send a new email later.',
      codeFailed: 'The code could not be checked. Try again, or use the link in the email.',
      resendIn: 'Resend in {{seconds}}s',
      resentSuccess: 'Verification email sent!',
      resentDescription: 'Please check your inbox and click the verification link.',
      resendFailed: 'Cannot resend verification email',
      resendUnavailable:
        'Email delivery may not be configured for this system. Contact support if this persists.',
      noDeliveryTitle: "A verification email can't be sent here",
      noDeliveryDescription: "This deployment doesn't send email, so no verification link can reach you. Ask an administrator: they have to create your account or admit it for you.",
      noDeliveryInvitationTitle: "One step left: an administrator adds you",
      noDeliveryInvitationDescription: "This deployment doesn't send email, so your address can't be verified and the invitation can't be accepted here. Tell the person who invited you: a platform administrator opens your invitation and chooses Add to Organization Directly. Then sign in again.",
      signInLink: 'Go to sign in',
      backToSignIn: 'Back to sign in',
      backToLogin: 'Back to login',
      checkSpam: "Didn't receive the email? Check your spam folder or contact support.",
      or: 'Or',
    },
    setup: {
      welcomeTitle: 'Welcome to ObjectStack',
      description: 'Create the first owner account to finish setting up this deployment.',
      yourName: 'Your name',
      orgName: 'Organization name',
      orgNamePlaceholder: 'Acme Inc.',
      emailLabel: 'Email',
      emailPlaceholder: 'name@example.com',
      passwordLabel: 'Password',
      passwordHint: 'Minimum 8 characters',
      submit: 'Create owner account',
      submitting: 'Setting up…',
      failed: 'Setup failed',
    },
    device: {
      title: 'Authorize new device',
      subtitle: 'Approve this device to sign in as {{email}}.',
      userCodeLabel: 'Device code',
      requesterLabel: 'Connection request from',
      approveWarning: 'Only approve if you started this connection yourself a moment ago. Once approved, this runtime can access your organization\'s private packages.',
      loggedInAs: 'Signed in as {{email}}',
      approve: 'Approve device',
      approving: 'Approving…',
      approvedTitle: 'Device authorized',
      approvedDescription: 'You can return to the device — it should sign in shortly.',
      approveSuccess: 'Device authorized',
      approveSuccessDescription: 'You can close this window.',
      approveFailed: 'Approval failed',
      deny: 'Deny request',
      denying: 'Denying…',
      deniedTitle: 'Access denied',
      deniedDescription: 'The device will not be granted access.',
      denyFailed: 'Failed to deny request',
      invalidTitle: 'Invalid device link',
      invalidDescription: 'No device code was provided in the URL.',
      // Shown when the deployment has the device-authorization plugin off, so
      // the endpoints 404 (framework#2874 / objectui#2513).
      disabledTitle: 'Device authorization not enabled',
      disabledDescription:
        'This deployment does not have device authorization enabled, so this device cannot be approved here.',
      loading: 'Loading…',
      cancel: 'Cancel',
    },
    shell: {
      tenantHostHint: 'You are signing in to this system',
      poweredBy: 'Powered by ObjectStack',
    },
    // These were previously supplied only as inline `defaultValue:` args at the
    // SetPasswordPage call sites, so `zh` was the only pack that could carry a
    // translation. Owning them here makes the page translatable everywhere.
    setPassword: {
      title: 'Set a recovery password',
      description:
        'You signed in via single sign-on. Set a local password so you can still sign in directly if SSO ever becomes unavailable.',
      email: 'Email',
      newPassword: 'New password',
      confirmPassword: 'Confirm password',
      submit: 'Set password',
      submitting: 'Saving…',
      success: 'Local password set',
      failed: 'Could not set password',
      passwordsMismatch: 'Passwords do not match',
      noSession: 'Your session has expired.',
      backToSignIn: 'Sign in again',
    },
    layout: {
      headline: 'Build powerful business applications, faster.',
      subhead: 'The universal platform for enterprise data management, workflows, and analytics.',
    },
    // ADR-0069 full-screen remediation gate. A user hitting this cannot reach
    // the rest of the app until they finish, so it must read in their language.
    remediation: {
      signOut: 'Sign out instead',
      password: {
        title: 'Your password has expired',
        resetTitle: 'You must change your password',
        fallbackMessage: 'Please set a new password to continue.',
        resetBody: 'An administrator set a temporary password for you. Choose a new password of your own to continue.',
        current: 'Current password',
        temporary: 'Temporary password',
        next: 'New password',
        confirm: 'Confirm new password',
        submit: 'Change password & continue',
        submitting: 'Updating…',
        mismatch: 'New passwords do not match.',
        sameAsTemporary: 'Choose a new password that is different from your temporary password.',
        wrongPassword: 'The password you entered is incorrect. Check it and try again.',
        failed: 'Could not change password.',
      },
      mfa: {
        title: 'Set up two-factor authentication',
        fallbackMessage: 'Your organization requires an authenticator app to continue.',
        confirmPassword: 'Confirm your password',
        continue: 'Continue',
        preparing: 'Preparing…',
        enrollFailed: 'Could not start enrollment.',
        unavailable: 'Two-factor authentication is turned off on this deployment, so an authenticator app cannot be set up yet. Ask an administrator to turn it on in Setup → Login & Security → Sign-in Methods, then try again.',
        scanTitle: 'Scan with your authenticator',
        scanBody: 'Scan this QR code with Google Authenticator, 1Password, Authy, etc., then enter the 6-digit code.',
        backupTitle: 'Save your backup codes',
        backupBody: 'Store these somewhere safe — each can be used once if you lose your device.',
        codeLabel: '6-digit code',
        verify: 'Verify & continue',
        verifying: 'Verifying…',
        invalidCode: 'Invalid code. Try again.',
      },
      // objectui#13208 — the overlay on an IMPERSONATION session: the held
      // credential is the impersonated user's, so it offers the way out instead
      // of their forms. `{{user}}` is the impersonated user's display name.
      impersonation: {
        passwordTitle: '{{user}} must change their password',
        mfaTitle: '{{user}} must set up two-factor authentication',
        body: 'You are impersonating {{user}}, and only they can do this themselves. Stop impersonating to return to your own account.',
      },
    },
  },
  // The OAuth authorization-code consent screen (`/oauth/consent`). A third
  // party asks for scopes and the signed-in user grants or denies them, so
  // every string here is a security decision the user must read in their own
  // language — objectui#3546 slice three.
  oauth: {
    consent: {
      // `{{appName}}` is the client's registered name, or `unknownApp` while the
      // lookup is in flight or when it gives no name. `{{suffix}}` is the
      // parenthesised account hint the page passes (empty when no user is
      // loaded), so it must stay attached to the sentence's last word.
      title: '{{appName}} wants to access your account',
      request: '{{appName}} is requesting permission{{suffix}}.',
      unknownApp: 'an application',
      // Shown when the lookup gives no registered name, above the raw
      // `client_id` labelled `clientId` — the id is never shown as the name.
      unidentified: 'This application could not be identified.',
      clientId: 'Client ID',
      // The server's account of the signed request (`oauth-consent/request`):
      // `sentTo` labels where a consent sends the grant (`{{destination}}` is
      // the redirect's host, or a native app's redirect as it is);
      // `unverified` marks a client no platform administrator registered;
      // `destinationUnconfirmed` is shown, with Authorize disabled, when the
      // server could not answer.
      unverified: 'Unverified application',
      unverifiedHint: 'No administrator here registered this application, so its name has not been checked. Authorize it only if you trust {{destination}}.',
      destinationUnconfirmed: 'Where this access would be sent could not be confirmed, so it cannot be authorized here.',
      sentTo: 'Access will be sent to:',
      willAllow: 'This app will be able to:',
      // One sentence per scope the page names. The MCP agent scopes take their
      // English from `@objectstack/spec`'s `MCP_OAUTH_SCOPE_CONSENT_COPY` (the
      // page passes it as the default) and must read the same here. Any other
      // scope renders as `unrecognised`, never as its raw spelling.
      scope: {
        openid: 'Confirm your identity',
        profile: 'Read your basic profile (name, picture)',
        email: 'Read your email address',
        offlineAccess: 'Stay signed in (refresh access)',
        dataRead: 'Read records, within your own permissions',
        dataWrite: 'Create, change and delete records, within your own permissions',
        actionsExecute: 'Run actions on your behalf, within your own permissions',
        metadataWrite: "Build and change this app's metadata as drafts, within your own permissions — a person publishes them",
        unrecognised: 'Unrecognised permission: {{scope}}',
      },
      deny: 'Deny',
      authorize: 'Authorize',
      submitting: 'Authorizing…',
      granted: 'Access granted',
      denied: 'Access denied',
      noRedirect: 'No redirect URL returned by the server.',
      // Shown in place of the consent card after a decision whose redirect is
      // not `http(s)` (a native app's custom scheme): the tab stays here while
      // the operating system opens the app. `{{appName}}` is the registered
      // name; the Unnamed forms are used when the client was not identified.
      returnToApp: 'Return to {{appName}} to continue. You can close this tab.',
      returnToUnnamedApp: 'Return to the application to continue. You can close this tab.',
      openApp: 'Open {{appName}}',
      openUnnamedApp: 'Open the application',
      failed: 'Consent failed',
      footer: 'You can revoke access at any time from your account settings.',
    },
  },
  profile: {
    title: 'Profile',
    subtitle: 'Manage your account settings',
    saving: 'Saving…',
    avatar: {
      upload: 'Upload',
      replace: 'Replace',
      remove: 'Remove',
      updated: 'Photo updated.',
      removed: 'Photo removed.',
    },
    info: {
      title: 'Personal Information',
      description: 'Update your name and view account details',
      saved: 'Profile updated successfully.',
      name: 'Name',
      email: 'Email',
      emailImmutable: 'Email cannot be changed.',
      role: 'Role',
      save: 'Save Changes',
    },
    language: {
      title: 'Language',
      description: 'The language of the interface and of the notifications and messages sent to you. It is the same setting as the globe menu, so changing one changes the other.',
      label: 'Preferred language',
      systemDefault: 'Use the deployment default',
      save: 'Save',
      saved: 'Language preference updated.',
      readOnly: 'Your administrator manages the language for your account.',
    },
    appLock: {
      title: 'App lock',
      off: 'Off',
      onImmediately: 'On, locks as soon as you leave the app',
      onAfter: 'On, locks {{duration}} after you leave the app',
    },
    password: {
      changeTitle: 'Change Password',
      setTitle: 'Set Local Password',
      changeDescription: 'Update the password you use to sign in.',
      setDescription:
        'You signed in via single sign-on. Set a local password to also sign in with email and password.',
      current: 'Current password',
      new: 'New password',
      password: 'Password',
      confirm: 'Confirm password',
      tooShort: 'Password must be at least 8 characters',
      mismatch: 'Passwords do not match',
      enterCurrent: 'Enter your current password',
      changed: 'Password changed.',
      localSet: 'Local password set. You can now sign in with email and password.',
      changeAction: 'Change password',
      setAction: 'Set password',
    },
  },
  errors: {
    unauthorized: 'You are not authorized to perform this action.',
    forbidden: 'Access denied.',
    unknown: 'An unexpected error occurred.',
    // objectstack#44828 — What a block that threw while drawing leaves in its place.
    blockFailed: 'Component failed to render',
    // The script of a lazily loaded part failed to load (objectstack#47411).
    partNotLoaded: 'Part of this page did not load. The app may have been updated, or the connection dropped. Refresh the page to try again.',
    namedBlockFailed: 'Component "{{type}}" failed to render',
    // A write the object's API does not serve (405 OBJECT_API_METHOD_NOT_ALLOWED),
    // by the kind of change refused. Read by @object-ui/react apiMethodRefusalMessage.
    apiMethodRefused: {
      create: 'New {{object}} records cannot be created here: the app does not allow creating {{object}} records. Ask your administrator if you need it.',
      update: '{{object}} records cannot be changed here: the app does not allow editing {{object}} records. Ask your administrator if you need it.',
      delete: '{{object}} records cannot be deleted here: the app does not allow deleting {{object}} records. Ask your administrator if you need it.',
    },
  },
  // A refused write's message (objectui#13332): its first sentence is shown,
  // and the whole server text sits behind the More / Less toggle with a copy
  // button. Read by app-shell's `RefusalMessage`.
  refusalDetails: {
    more: 'More',
    less: 'Less',
    copy: 'Copy details',
    copied: 'Copied',
  },
  workspace: {
    label: 'Organizations',
    default: 'My Organization',
    switch: 'Switch organization',
    createTitle: 'Create an organization',
    // objectstack#39869 item 2: say that creating it also sets up its environment.
    createDescription: 'An organization is your team\'s shared space. Creating it also sets up its system, where your team\'s apps and data live.',
    createButton: 'Create organization',
    nameLabel: 'Organization name',
    namePlaceholder: 'e.g., Acme Inc',
    slugLabel: 'URL slug',
    slugHint: 'Used in URLs. Only lowercase letters, numbers, and hyphens.',
    settings: 'Organization settings',
    multiOrgDisabled: 'Creating new organizations is disabled on this instance.',
    createFailed: 'Failed to create organization',
  },
  help: {
    onThisPage: 'On this page',
    appDocs: "This app's docs",
    allDocs: 'All documentation',
    keyboardShortcuts: 'Keyboard shortcuts',
    onlineDocs: 'Online documentation',
    loadingDocumentation: 'Loading documentation',
    docConflictTitle: 'Choose a package',
    docConflictDescription: 'More than one installed package provides a document named {{name}}. Open the one you want to read.',
    docConflictCandidates: 'Packages that provide this document',
    docAccessDenied: 'You do not have access to this documentation',
    docNotFoundTitle: 'Documentation not found',
    docNotFoundDescription: 'No document named {{name}} is installed. It may belong to a package that is not installed, or it was removed in a newer version.',
    bookNotFoundTitle: 'Book not found',
    bookNotFoundDescription: 'No book named {{name}} is installed.',
    bookOrDocNotFoundDescription: 'No book or document named {{name}} is installed.',
    bookEmpty: 'This book has no documents yet.',
    appHasNoDocs: 'This app does not ship any documentation yet.',
    documentation: 'Documentation',
    uncategorized: 'Uncategorized',
    backToApp: 'Back to {{app}}',
    searchDocs: 'Search docs',
    noDocsMatch: 'No articles match.',
    docsIndexSubtitle: 'Guides that come with your installed apps.',
    searchAllDocs: 'Search all documentation',
    articleCount: '{{count}} articles',
    articleCount_one: '{{count}} article',
    articleCount_other: '{{count}} articles',
    otherDocs: 'Other documentation',
    noDocsInstalled: 'No documentation is installed yet.',
    loadDocsFailed: 'Failed to load documentation',
    searchingDocs: 'Searching…',
    searchResultCount: '{{count}} articles found',
    searchResultCount_one: '{{count}} article found',
    searchResultCount_other: '{{count}} articles found',
    docsSearchFailed: 'Could not search the documentation: {{message}}',
    docsNavigation: 'Documentation navigation',
    docsBreadcrumb: 'Documentation path',
    articlePager: 'Previous and next article',
    previousArticle: 'Previous',
    nextArticle: 'Next',
    firstInBook: 'This is the first article in this book',
    lastInBook: 'This is the last article in this book',
    enlargeDiagram: 'Enlarge',
    diagram: 'Diagram',
    about: 'About',
    aboutTitle: 'About this console',
    aboutDescription: 'The ObjectStack version this console runs on, and the build it was compiled from.',
    aboutVersion: 'ObjectStack version',
    aboutVersionUnknown: 'Unknown version (the server did not report one)',
    aboutBuild: 'Console build',
    aboutBuildUnknown: 'Unknown build (no version was set when this console was built)',
  },
  sidebar: {
    helpTooltip: 'Help & Documentation',
    activityFeed: 'Activity feed',
    notifications: 'Notifications',
    approvals: 'Approvals',
    inbox: 'Inbox',
    inboxAriaLabel: 'Open inbox',
    area: 'Area',
    // objectstack#40310 retired Studio's Package management item; this key stays
    // published, unread, until a separate change retires it.
    packageManagement: 'Package management',
    searchNavigation: 'Search navigation…',
    recent: 'Recent',
    starred: 'Starred',
    removeFromFavorites: 'Remove {{name}} from favorites',
    conversationUnavailable: 'This conversation is no longer available',
    appUnavailable: 'App unavailable',
    starredWhen: 'Starred {{time}}',
    allFavorites: 'All favorites',
    favoritesUnowned: 'Other',
    favoriteMenuItems: 'Menu items',
    favoriteContent: 'Content',
    menuItemGone: 'No longer in the app’s menu',
    menuItemOwnAppOnly: 'Works only from its own app’s menu',
    otherArea: 'Other',
    favoriteEvicted: 'Reached the limit of {{max}} favorites: “{{name}}” was removed from favorites',
    allReports: 'All reports',
    collapse: 'Collapse sidebar',
    expand: 'Expand sidebar',
    resize: 'Resize sidebar',
  },
  designMode: {
    title: 'Design mode',
    leaveUnsaved: 'Leave Design mode? Your unsaved changes will be lost.',
    pageInStudio: {
      hint: 'This custom page is designed in App Studio.',
      open: 'Design this page in Studio',
    },
    saveFailed: 'Some changes were not saved: {{reason}}',
    editorOpen: 'Save or cancel your dashboard or report changes before entering Design mode.',
    // Over a page or a block that is held whole in Design mode.
    nothingChangedHere: 'Nothing here can be changed in Design mode.',
    menu: {
      title: 'Menu',
      addItem: 'Add menu item',
      placeholder: 'Choose a menu item…',
      actions: 'Actions for {{name}}',
      moveUp: 'Move up',
      moveDown: 'Move down',
      moveToGroup: 'Move to group',
      moveToArea: 'Move to area',
      areasMoved: 'Someone changed how this app\'s menu is split in areas, so nothing was saved. Reload the page and make your changes again.',
      refusedStoredUnread: 'This app\'s saved menu could not be read, so it cannot be changed here. Reload the page and try again.',
      areaEmpty: 'This area is empty. People do not see it until it holds a menu item.',
      areaHidden: 'This area holds only menu items you may not open. They are kept as they are.',
      areaOther: 'Menu items that are in no area, mostly added by other packages. They cannot be changed here.',
      addArea: 'Add area',
      addAreaHint: 'Splits a menu that is too long into parts.',
      areasHint: 'Drag to change the order',
      areasKeyboardHint: 'Press Space to pick the area up, then the arrow keys to move it. Enter shows its menu.',
      moveEarlier: 'Move earlier',
      moveLater: 'Move later',
      areaNameIcon: 'Name and icon',
      areaOfMenu: 'Name for the current menu',
      areaOfMenuHint: 'It becomes the first area and keeps all its items.',
      newAreaName: 'Name of the new area',
      deleteArea: 'Delete area',
      deleteAreaTitle: 'Delete the area "{{name}}"?',
      deleteAreaWhere: 'Choose where its menu items go. What they open is not deleted.',
      deleteAreaMove: 'Move them to',
      deleteAreaOff: 'Take them off the menu',
      deleteAreaUnseen: 'Not possible: the area also holds menu items you may not open.',
      deleteAreaLanding: 'The app opens on one of these items. Without it, the app opens on another one.',
      areasUnseen: 'The area you deleted holds menu items you may not open, or that were added since this page was loaded, so nothing was saved. Move its items to another area instead.',
      areaPicked: '{{name}} is picked up.',
      areaOver: '{{name}} is over place {{place}} of {{total}}.',
      areaDropped: '{{name}} is at place {{place}} of {{total}}.',
      areaPutBack: '{{name}} is back in its place.',
      restore: 'Restore the original menu',
      topLevel: 'Top level',
      addBefore: 'Add an item before',
      addAfter: 'Add an item after',
      rename: 'Rename and icon',
      renameTranslation: 'The new name is shown in {{language}}. The app\'s other languages keep their names.',
      remove: 'Remove from menu',
      contributed: 'Another package adds this item. It is moved, renamed or removed there.',
      pickerTitle: 'Add menu item',
      search: 'Search…',
      kind: {
        object: 'Objects',
        view: 'Views',
        dashboard: 'Dashboards',
        report: 'Reports',
        page: 'Pages',
        url: 'Link',
        aiChat: 'AI inquiry',
      },
      linkLabel: 'Label',
      linkUrl: 'URL',
      add: 'Add',
      name: 'Name',
      icon: 'Icon',
      iconHint: 'A Lucide icon name, such as "briefcase".',
      done: 'Done',
      none: 'Nothing to add here',
      loading: 'Loading…',
      notListed: 'This app\'s package is not listed, so its menu cannot be saved.',
      pendingDraft: 'This app has unpublished changes in App Studio. Publish or discard them there, then save again.',
      noVersion: 'This app\'s package states no version, so its menu cannot be customized.',
      notWritable: 'This app\'s customization package cannot be written, so its menu cannot be saved.',
      storedUnread: 'This app\'s saved menu could not be read, so nothing was saved.',
      publishedMoved: 'Someone published this app\'s menu while you were saving, so nothing was saved. Save again to apply your changes over theirs.',
      translationPendingDraft: 'This app\'s menu names in this language have unpublished changes in App Studio. Publish or discard them there, then save again.',
      refusedNotListed: 'This app\'s package is not listed, so its menu cannot be changed here.',
      refusedPendingDraft: 'This app has unpublished changes in App Studio. Publish or discard them there to change its menu here.',
      refusedWalled: 'This app is installed and you may not customize its package, so its menu cannot be changed here.',
      refusedNotWritable: 'This app\'s customization package cannot be written, so its menu cannot be changed here.',
      keyboardHint: 'Drag an item to move it, or focus it and press Space, then the arrow keys. Enter opens it.',
      newDashboard: 'New dashboard…',
      newDashboardTitle: 'New dashboard',
      newItemSavesAll: 'Creating it saves your other design changes too, then opens it for editing.',
      create: 'Create',
      creating: 'Creating…',
      newItemPendingDraft: 'A draft with this name is already pending. Try again.',
      newItemLeft: 'The new dashboard "{{name}}" could not be removed again; remove it in App Studio.',
      aiChatName: 'Ask AI',
      aiChatDefaults: 'Leave a field empty to show the page\'s default.',
      aiChatTitle: 'Heading',
      aiChatSubtitle: 'Subtitle',
      aiChatPlaceholder: 'Question box hint',
      aiChatSuggestions: 'Suggested questions',
      aiChatSuggestionsHint: 'One per line, at most 4.',
      aiChatTooLong: 'At most {{max}} characters.',
      aiChatTooMany: 'At most {{max}} questions.',
      aiChatEdit: 'Edit inquiry page',
      setAsHome: 'Set as home',
      resultLabel: 'App menu',
    },
    notKept: 'Unsaved changes are not kept if the page reloads.',
    results: {
      title: 'Last save',
      summary: 'Not everything was saved',
      saved: 'Saved',
      failed: 'Not saved: {{reason}}',
      notSent: 'Not sent: still staged for the next save.',
      changedElsewhere: 'Changed by someone else since you opened it, so your changes were not saved over theirs. They are still staged.',
      waited: 'Not sent: it points at {{name}}, which was not saved.',
      dismiss: 'Dismiss',
      pins: 'Header buttons: {{name}}',
      tabs: 'Tabs: {{name}}',
      dashboard: 'Dashboard: {{name}}',
      report: 'Report: {{name}}',
      other: 'Another change',
      object: 'Layout: {{name}}',
      fields: 'Field layout: {{name}}',
    },
    pins: {
      button: 'Header buttons',
      pinned: 'Pinned to header',
      other: 'Other',
      nonePinned: 'No button is pinned: every action is in More.',
      noneOther: 'Every action is pinned.',
      pin: 'Pin {{name}} to the header',
      unpin: 'Move {{name}} to More',
      drag: 'Drag {{name}} to reorder',
      full: 'At most {{cap}} buttons are pinned to the header. Unpin one first.',
      unknown: '"{{name}}" is no longer an action of this object. Unpin it, then save again.',
      notPlaced: '"{{name}}" is no longer offered on this page. Unpin it, then save again.',
      stale: 'No longer offered here, left out when you save: {{names}}',
      refusedNotListed: 'This object\'s package is not listed, so its header buttons cannot be changed here.',
      refusedPendingDraft: 'This object has unpublished changes in App Studio. Publish or discard them there to change its header buttons here.',
      refusedWalled: 'This object is installed and you may not customize its package, so its header buttons cannot be changed here.',
      refusedNotWritable: 'This app\'s customization package cannot be written, so its header buttons cannot be changed here.',
    },
    recordTabs: {
      title: 'Configure tabs',
      name: 'Tab name',
      rename: 'Rename {{name}}',
      drag: 'Move {{name}}',
      hide: 'Hide {{name}}',
      show: 'Show {{name}}',
      shown: 'Tabs',
      hidden: 'Hidden',
      noneHidden: 'None',
      contributed: 'Another package adds this tab. It is placed there.',
      renameSourceOnly: 'Tab names are changed in the app\'s source language',
      builtinFixed: 'A built-in tab can be moved or hidden, not renamed.',
      builtinMoves: 'A built-in tab can be moved, not hidden or renamed.',
      sourceBase: 'Original package',
      sourcePackage: 'From {{name}}',
      sourceEnvironment: 'This system',
    },
    object: {
      notListed: 'This object\'s package is not listed, so its layout cannot be saved.',
      pendingDraft: 'This object has unpublished changes in App Studio. Publish or discard them there, then save again.',
      pairNotWritable: 'This app\'s customization package cannot be written, so this object\'s layout cannot be saved.',
      highlightsInstalled: 'This object is installed: its highlight fields are set by its package and cannot be changed here.',
      refusedNotListed: 'This object\'s package is not listed, so its field layout cannot be changed here.',
      refusedPendingDraft: 'This object has unpublished changes in App Studio. Publish or discard them there to change its field layout here.',
      refusedWalled: 'This object is installed and you may not customize its package, so its field layout cannot be changed here.',
      refusedNotWritable: 'This app\'s customization package cannot be written, so its field layout cannot be changed here.',
      tabsRefusedNotListed: 'This object\'s package is not listed, so its tabs cannot be changed here.',
      tabsRefusedPendingDraft: 'This object has unpublished changes in App Studio. Publish or discard them there to change its tabs here.',
      tabsRefusedWalled: 'This object is installed and you may not customize its package, so its tabs cannot be changed here.',
      tabsRefusedNotWritable: 'This app\'s customization package cannot be written, so this object\'s tabs cannot be changed here.',
    },
    fieldLayout: {
      button: 'Field layout',
      title: 'Field layout',
      description: 'Arrange this object\'s field groups and highlight fields. The record shows each change; the bar\'s Save publishes them.',
      groups: 'Field groups',
      highlights: 'Highlight fields',
      addHighlight: 'Add a highlight field',
      loading: 'Reading the field layout…',
      loadFailed: 'This object\'s field layout could not be read.',
    },
  },
  topbar: {
    aiAssistant: 'AI Assistant',
    designInStudio: 'Design in App Studio',
    designLayout: 'Design mode',
    editApp: 'Edit app',
    openAppInStudio: 'Open {{app}} in App Studio',
    viewInStudio: 'View in App Studio',
    openAssistant: 'Open {{name}} assistant',
    offline: 'Offline',
    usersOnline: 'Users currently online',
    switchView: 'Switch view',
    connection: {
      connecting: 'Connecting…',
      reconnecting: 'Reconnecting…',
      disconnected: 'Disconnected',
      error: 'Connection Error',
    },
    // Platform lifecycle chip shown next to the product wordmark (PreviewBadge).
    stage: {
      preview: 'Preview',
      beta: 'Beta',
      tooltip: 'This platform is in preview — features may change.',
    },
  },
  // The workbench home (`workbench:home`): its today section, its task
  // column, its 「My apps」 rail, and what a member reads on an environment
  // with no app.
  workbench: {
    today: {
      title: 'Today',
    },
    tasks: {
      title: 'My tasks',
      open: 'Open the tasks assigned to you',
      empty: 'No tasks assigned to you yet',
      overdue: 'Overdue · {{when}}',
      untitled: 'Untitled task',
      emptyInvite: 'Nothing on your list yet. Add your first task below.',
      quickAdd: {
        open: 'Add a task',
        titleLabel: 'Task title',
        titlePlaceholder: 'What needs doing?',
        due: 'Due',
        assignee: 'Assignee',
        submit: 'Add task',
        added: 'Task added.',
        addedElsewhere: 'Task added. It is assigned to someone else, so it is not listed here.',
        failed: 'The task could not be added.',
      },
    },
    dock: {
      label: 'Apps',
      allApps: 'All apps',
      empty: 'No apps have been set up for you yet',
    },
    // objectstack#46560 — the home menu's way to its page and menu in Studio.
    customizeHome: 'Customize home',
    // objectstack#39874 — the start wizard in the workbench's 「Add app」 slot.
    startWizard: {
      title: 'What do you want to do first?',
      subtitle: 'Install a ready-made app with sample data and try it right away.',
      subtitleNoScenarios: 'Create a blank app, or install one from the App Marketplace.',
      collapse: 'Collapse',
      expand: 'Show',
      hide: 'Don\'t show again',
      collapsedTitle: 'Start wizard',
      collapsedHint: 'Install a scenario app with sample data, or add an app.',
      collapsedHintNoScenarios: 'Create a blank app, or install one from the App Marketplace.',
      sampleData: 'Includes sample data',
      contents: 'Objects: {{count}} · includes sample data',
      contents_one: '{{count}} object · includes sample data',
      contents_other: '{{count}} objects · includes sample data',
      noLanguage: 'Not available in your language yet',
      install: 'Install and open',
      installing: 'Installing…',
      failed: '{{name}} could not be installed: {{reason}}',
      openListing: 'See it in the App Marketplace',
      otherWays: 'Or start another way',
      setup: 'Finish setting up your organization in System Settings',
    },
    // objectstack#39880 — the workbench's people directory (`WorkbenchPeoplePage.tsx`).
    people: {
      title: 'People',
      search: 'Search name, department or email',
      filterByUnit: 'Filter by department',
      allUnits: 'All departments',
      total: '{{count}} people',
      total_one: '{{count}} person',
      total_other: '{{count}} people',
      name: 'Name',
      unit: 'Department',
      manager: 'Manager',
      email: 'Email',
      moreFailed: 'The next people could not be loaded.',
      loadFailed: 'The directory could not be loaded.',
      noMatch: 'Nobody matches “{{term}}”',
      noMatchHint: 'Try another name, department or email address.',
      empty: 'Nobody here yet',
      notOffered: 'The directory is for colleagues only',
      cardTitle: 'Colleague',
      assignTask: 'Assign a task',
      sendEmail: 'Send an email',
      directReports: 'Direct reports',
      reportsFailed: 'The direct reports could not be loaded.',
      notListed: 'Not in the directory',
      notListedHint: 'This person has left, or is not a colleague in this organization.',
    },
    // objectstack#39942 — the 「All apps」 panel's group of the platform's own apps (Setup, Studio).
    allApps: {
      platform: 'Platform',
    },
    ask: {
      placeholder: 'Ask about your data, or have AI do something for you…',
      send: 'Ask',
      // objectstack#39878 — the suggested questions under the box (`workbenchAskSuggestions.ts`).
      suggestions: {
        overdueTasks: 'Which of my tasks are overdue?',
        pendingApprovals: 'What is waiting for my approval?',
        addField: 'Help me add a field to an app',
      },
    },
  },
  home: {
    nav: 'Home',
    yourApps: 'Your apps',
    showMoreApps: 'More',
    showLess: 'Show less',
    continueEmpty: 'Items you open will show up here.',
    // objectui#12602 — Home's "My work" section: its heading, the link to the
    // full inbox, each column's title, "view all" link and empty line.
    myWork: {
      title: "My work",
      openInbox: "Open inbox",
      viewAll: "View all",
      approvals: "Awaiting approval",
      approvalsEmpty: "Nothing waiting for your approval",
      notifications: "Notifications",
      notificationsEmpty: "No unread notifications",
    },
    greetingMorning: 'Good morning',
    greetingAfternoon: 'Good afternoon',
    greetingEvening: 'Good evening',
    greetingNight: 'Working late',
    // objectui#11689 — the greeting's two joiners: the separator between the
    // greeting and the person's name (rendered only when there is a name), and
    // the closing mark. Punctuation is a locale property: zh-CN and ja write
    // full-width marks, ar its own comma.
    greetingSeparator: ', ',
    greetingEnd: '.',
    // objectui#12601 — the field in Home's top bar that opens the command palette.
    search: 'Search apps, records, pages…',
    // objectui#12601 — the line under the greeting that sums up what is
    // waiting: the approvals count, or `none` at zero. objectstack#39873 —
    // the open tasks assigned to the person join it: `tasks*` alone, or the
    // `andTasks*` tail (joiner included) after the approvals sentence.
    summary: {
      approvals: 'You have {{count}} approval(s) waiting today',
      approvals_one: 'You have {{count}} approval waiting today',
      approvals_other: 'You have {{count}} approvals waiting today',
      none: 'Nothing is waiting for you today',
      tasks: 'You have {{count}} open task(s)',
      tasks_one: 'You have {{count}} open task',
      tasks_other: 'You have {{count}} open tasks',
      tasksOverdue: 'You have {{count}} open task(s), {{overdue}} overdue',
      tasksOverdue_one: 'You have {{count}} open task, {{overdue}} overdue',
      tasksOverdue_other: 'You have {{count}} open tasks, {{overdue}} overdue',
      andTasks: ', and {{count}} open task(s)',
      andTasks_one: ', and {{count}} open task',
      andTasks_other: ', and {{count}} open tasks',
      andTasksOverdue: ', and {{count}} open task(s) ({{overdue}} overdue)',
      andTasksOverdue_one: ', and {{count}} open task ({{overdue}} overdue)',
      andTasksOverdue_other: ', and {{count}} open tasks ({{overdue}} overdue)',
    },
    // objectui#12601 — an admin's trailing tile in the apps strip; opens the marketplace.
    addApp: 'Add app',
    // objectui#12601 — the line under a Home app tile: when the user last had
    // the app open, `time` a compact relative time ("2 hr. ago"). The line is
    // 11 px in a 112 px tile and never cut, so a pack adds a verb only where
    // verb and time still fit (zh "{{time}}打开"); English does not have the
    // room for "Opened". Held to its width budget in every pack by
    // `appTileOpenedLine-12601.test.ts` (app-shell).
    appOpened: '{{time}}',
    build: {
      noCapability: 'Your account doesn\'t have the right to build apps yet — it needs the “Manage Metadata” permission. Ask an administrator to grant it.',
      inStudio: 'New blank app',
      // The name-only 「新建空白应用」 dialog (NewBlankAppDialog): a name, Create, and the app opens.
      blankApp: {
        description: 'Give your app a name. It opens as soon as it is created.',
        nameLabel: 'App name',
        namePlaceholder: 'e.g. Field Service',
        creating: 'Creating…',
        nameTaken: 'This name is already taken. Try another one.',
        noIdentifier: 'The name needs some Latin letters or Chinese characters.',
        failed: 'Couldn’t create the app: {{reason}}',
        appFailed: '“{{name}}” was created, but its app could not open: {{reason}}',
        created: 'Created “{{name}}”.',
      },
    },
    // Released keys kept unread (objectstack#39942 retired the template entry); their retirement is its own card.
    template: {
      title: 'Start with a template',
      marketplaceDisabled: 'This runtime has no app marketplace configured, so there are no templates to install here.',
    },
    // The marketplace door of 「Add app」, and why it is withheld where no marketplace is mounted.
    marketplace: {
      install: 'Install from Marketplace',
      disabled: 'This runtime has no app marketplace configured, so there is nothing to install here.',
    },
    open: 'Open',
    loading: 'Loading…',
    welcome: 'Build your business system with AI',
    welcomeAdminDescriptionNoBuild: 'Set up your first application from the Administration menu on the left. Once you have data, the AI assistant can help you explore it.',
    welcomeAdminDescriptionNoAi: 'Set up your first application from the Administration menu on the left.',
    noAppsTitle: 'No applications yet',
    noAppsDescription: 'The system is being set up — apps your admin shares with you will show up here.',
    noAppsAddDescription: 'Build your first app, or install one from the app marketplace.',
    askAI: 'Ask AI',
    recoveryReminder: {
      message: 'Set a recovery password so you can still sign in if single sign-on is ever unavailable.',
      cta: 'Set password',
      dismiss: 'Dismiss',
    },
    connectAssistant: {
      title: 'Work here from your AI assistant',
      body: 'You can look up and change your records from Claude, Doubao and similar AI assistants. Each one acts as you, with your own permissions.',
      action: 'Connect an AI Assistant',
      dismiss: 'Hide',
    },
    pendingDrafts: {
      // objectui#12602 — the drafts row in Home's "My work" section: the
      // count, then the first draft names joined by `nameSeparator`, in
      // their package when they share one.
      title: "{{count}} unpublished change(s)",
      title_one: "{{count}} unpublished change",
      title_other: "{{count}} unpublished changes",
      inPackage: "{{names}} waiting to publish in {{package}}",
      waiting: "{{names}} waiting to publish",
      nameSeparator: ", ",
      cta: 'Publish',
      publishing: 'Publishing…',
      published: 'Published! Your changes are live.',
      publishFailed: 'Publish failed',
      // objectui#3546 slice six — the rest of `usePublishAllDrafts`'s toasts
      // (the ADR-0038 L3 probe / seed health report and the ADR-0066 ⑨
      // capability-reference lint). Same banner, same publish button, so they
      // live beside the five keys above rather than in a namespace of their own.
      nothing: 'Nothing to publish.',
      probeWarn: 'Published, but verification found problems.',
      seedWarn: 'Published, but some sample data failed to load.',
      publishedVerified: 'Published & verified — {{count}} sample row(s) live.',
      capabilityWarn: 'Authoring check: {{count}} capability reference(s) resolve nowhere.',
    },
    systemSettings: 'System Settings',
    browseMarketplace: 'Browse App Marketplace',
    quickActions: {
      title: 'Quick Actions',
      systemSettings: 'System Settings',
      systemSettingsDesc: 'Configure your system',
    },
    recentApps: {
      title: 'Recent',
      itemType: {
        object: 'Object',
        dashboard: 'Dashboard',
        page: 'Page',
        report: 'Report',
        package: 'Package',
        view: 'List view',
        record: 'Record',
        metadata: 'Metadata',
        conversation: 'Conversation',
        nav: 'Menu item',
      },
    },
    starredApps: {
      title: 'Starred',
    },
    gettingStarted: {
      description:
        'Star an app to pin it here for one-click access. Anything you open will show up under Recently Accessed automatically.',
    },
    appCard: {
      noDescription: 'No description',
      default: 'Default',
    },
  },
  layout: {
    appSwitcher: {
      switchApplication: 'Switch Application',
      yourApps: 'Your apps',
      searchApps: 'Search apps…',
      noAppsMatch: 'No apps match',
      chooseApp: 'Choose an app',
      backToAppHome: 'Back to the app menu',
      appsAvailable: '{{count}} apps available',
      allApps: 'All apps',
      editAppInStudio: 'Edit {{app}} in App Studio',
      openAppInStudio: 'Open {{app}} in App Studio',
      backToHome: 'Back to app start page',
      settings: 'Settings',
      productHome: '{{product}} home',
      addApp: 'Add app',
      areasOf: 'Areas of {{app}}',
      lastPage: 'Last at “{{page}}”',
    },
    systemNav: {
      systemSettings: 'System Settings',
      applications: 'Applications',
      appMarketplace: 'App Marketplace',
      users: 'Users',
      organizations: 'Organizations',
      roles: 'Roles',
      configuration: 'Configuration',
      administration: 'Administration',
      datasources: 'Datasources',
      documentation: 'Documentation',
    },
    activityFeed: {
      title: 'Recent Activity',
      filter: 'Filter',
      empty: 'No recent activity',
      accessDenied: "You don't have permission to view activity.",
      viewAll: 'View all activity',
      ariaLabel: 'Activity feed',
      typeCreate: 'Create',
      typeUpdate: 'Update',
      typeDelete: 'Delete',
      typeComment: 'Comment',
      typeSystem: 'System',
      relativeJustNow: 'just now',
      relativeSecondsAgo: '{{count}}s ago',
      relativeMinutesAgo: '{{count}}m ago',
      relativeHoursAgo: '{{count}}h ago',
      relativeDaysAgo: '{{count}}d ago',
      // Between the changes of one row on the activity feeds. Per-locale because
      // list punctuation is a locale property, as `bulkFailureJoiner` says.
      changeJoiner: '; ',
    },
    metadata: {
      label: 'Metadata',
      toggleTitle: 'Toggle Metadata Inspector',
      panelTitle: 'Metadata Inspector',
      jsonBadge: 'JSON',
      copyJson: 'Copy JSON',
    },
  },
  search: {
    title: 'Search',
    back: 'Back',
    placeholder: 'Search objects, dashboards, pages, reports, components, docs…',
    inputAriaLabel: 'Search objects, dashboards, pages, reports, components, docs',
    resultsCount: '{{count}} result for "{{query}}"',
    resultsCount_one: '{{count}} result for "{{query}}"',
    resultsCount_other: '{{count}} results for "{{query}}"',
    itemsAvailable: '{{count}} items available',
    itemsAvailable_one: '{{count}} item available',
    itemsAvailable_other: '{{count}} items available',
    noResults: 'No results found',
    noResultsHint: 'Try adjusting your search terms',
    typeObjects: 'Objects',
    typeDashboards: 'Dashboards',
    typePages: 'Pages',
    typeReports: 'Reports',
    typeComponents: 'Components',
    typeDocs: 'Docs',
    typeUrls: 'Links',
    badgeObject: 'object',
    badgeDashboard: 'dashboard',
    badgePage: 'page',
    badgeReport: 'report',
    badgeComponent: 'component',
    badgeDoc: 'doc',
    badgeUrl: 'link',
  },
  empty: {
    objectNotFound: 'Object Not Found',
    interfacePageSourceMissing: 'This interface page references "{{name}}", which is not available.',
    recordNotFound: 'Record not found',
    recordNotFoundDescription: 'The record you are looking for does not exist, may have been deleted, or you may not have access to it.',
    backToList: 'Back to {{name}}',
    recordAccessDenied: 'You don’t have access to {{object}} records',
    recordAccessDeniedDescription: 'You don’t have permission to view records of this type. Contact your administrator if you think you should have access.',
    recordLoadFailed: 'Couldn’t load this record',
    recordLoadFailedDescription: 'Something went wrong while loading it. Check your connection and try again.',
    recordAccessEnded: 'Decision recorded',
    recordAccessEndedDescription: 'Your approval step is complete, so your access to this record has ended.',
    pageNotFound: 'Page Not Found',
    pageNotFoundDescription: 'The page "{{name}}" could not be found. It may have been removed or renamed.',
    recordPagePlacesNoComponent: 'This record page has nothing to show',
    recordPagePlacesNoComponentDescription: 'The record page "{{name}}" places no component in its regions, so it shows nothing for any record. An administrator can fix it in App Studio: add components to a region, make the page slotted to show the default record page, or delete the page so the default record page shows.',
    recordPagePlacesNoComponentDescriptionUnnamed: 'This record page places no component in its regions, so it shows nothing for any record. An administrator can fix it in App Studio: add components to a region, make the page slotted to show the default record page, or delete the page so the default record page shows.',
    dashboardNotFound: 'Dashboard Not Found',
    dashboardNotFoundDescription: 'The dashboard "{{name}}" could not be found. It may have been removed or renamed.',
    reportNotFound: 'Report Not Found',
    reportNotFoundDescription: 'The report "{{name}}" could not be found. It may have been removed or renamed.',
    noAppsConfigured: 'No Apps Configured',
    noAppsConfiguredDescription: 'No applications have been registered. Create your first app or visit System Settings to configure your system.',
    appNotAvailable: 'App not available',
    appNotAvailableDescription: 'This app is not available — try again in a moment.',
    // objectstack#44828 — a menu item naming a screen nothing registered;
    // `{{ref}}` and `{{call}}` are drawn as code.
    componentNotRegistered: 'Component not registered',
    componentNotRegisteredDescription: 'No component is registered for {{ref}}. Ensure the plugin that provides this surface is installed and has called {{call}}.',
    appNotFound: "This app can't be opened",
    appNotFoundDescription: 'The server did not return this app for your account.',
    appUnreachable: "Couldn't reach the server",
    appUnreachableDescription: 'This app could not be checked. Try again in a moment.',
    appAccessDenied: "You don't have access to this app",
    appAccessDeniedDescription: 'This app exists, but your account is not authorized to open it. Ask an administrator to grant you access.',
    appAccessDeniedHome: 'Back to home',
    // objectui#12079 — the app root when the app serves this caller no navigation (`AppNoAccessEmptyState`).
    appNothingAvailable: 'Nothing in {{app}} is available to you yet',
    appNothingAvailableDescription: 'This app has no pages your account can open. Ask an administrator to grant you access.',
    appNothingAvailableGrantDescription: 'This app has no pages your account can open. You can grant access in Setup.',
    appNoReadableObjectDescription: 'Your account cannot read any of the records in this app yet. Ask an administrator to assign you a permission set.',
    appNoReadableObjectGrantDescription: 'Your account cannot read any of the records in this app yet. You can grant access in Setup.',
    // objectstack-ai/objectstack#29771 — the app root when every entry it shows is a `url` or `action` link (`AppNoAccessEmptyState`, reason `menu-only`).
    appOpensFromMenu: '{{app}} opens from its menu',
    appOpensFromMenuDescription: 'This app has no page of its own. Choose an entry in its menu to open a link or run an action.',
    // objectstack#36748 — an app whose stored menu is empty, for a caller who can fill it.
    appMenuEmpty: "{{app}} has nothing in its menu yet",
    appMenuEmptyDescription: "Create objects for this app in App Studio and they join its menu, or add entries in Design mode.",
    openInStudio: "Open in App Studio",
    openSetup: 'Open Setup',
    createFirstApp: 'Create Your First App',
    systemSettings: 'System Settings',
    back: 'Back',
  },
  preview: {
    // objectstack#47493 — asked before a publish opens a public form, by every door that publishes one.
    publicForms: {
      titleOne: 'Publish “{{name}}”?',
      title: 'Publish and open to the public?',
      opens: 'Once published, it is live at once: anyone who has the address can submit it, without signing in.',
      unread: 'Could not check: {{names}}. If it is a public form, anyone who has its address can submit it once it is published.',
      switchOff: 'You can switch a form off at any time in Setup → Public forms.',
      publish: 'Publish and go live',
    },
    // objectstack#32984 — the list of an object the draft preview shows before its first publish.
    unpublishedList: {
      title: 'Records appear here once you publish',
      message: 'You are previewing an object that is not published yet, so it has no records. Publish to start adding records, or to load its sample data.',
    },
    empty: {
      loadFailedTitle: 'Draft preview failed to load',
      loadFailedDescription: 'The draft overlay could not be read. Retry, or check your connection.',
      notReadyTitle: '“{{app}}” isn’t in the draft yet',
      notReadyDescription: 'The build may still be running, or it may have failed before this app was staged. Check the conversation for the build status — this pane refreshes as drafts land.',
      nothingTitle: 'Nothing to preview yet',
      retry: 'Retry',
    },
    draftBar: {
      message: 'Draft preview — you are seeing unpublished changes. Nothing here is live until you publish.',
      messageClean: 'Draft preview — no unpublished changes; everything here is already live.',
      publish: 'Publish',
      publishing: 'Publishing…',
      exit: 'Exit preview',
      changes: 'Changes',
      // objectui#12968 — what is pending on the surface the preview shows.
      pendingHere: 'Draft preview · {{count}} unpublished changes on this page',
      pendingHere_one: 'Draft preview · {{count}} unpublished change on this page',
      pendingHere_other: 'Draft preview · {{count}} unpublished changes on this page',
      // objectstack#34610 — the bar's count is the current app's (package's).
      pendingInApp: 'Draft preview · {{count}} unpublished changes in this app. Nothing here is live until you publish.',
      pendingInApp_one: 'Draft preview · {{count}} unpublished change in this app. Nothing here is live until you publish.',
      pendingInApp_other: 'Draft preview · {{count}} unpublished changes in this app. Nothing here is live until you publish.',
      // Magic-moment hint: a freshly-built draft renders empty (dashboards at 0,
      // lists "Nothing here yet") because seed/sample rows only load on publish.
      // Say so plainly so an empty preview never reads as a broken build.
      sampleDataTitle: 'Sample data appears once you publish',
      sampleDataBody:
        'You’re previewing your app’s structure. Publish to load example records and make it live.',
      publishCta: 'Publish to see it live',
    },
    changes: {
      title: 'Pending changes',
      description: 'What publishing will change. New items are added; updates overwrite the live version.',
      // ADR-0146 D3 — where a customization of a read-only base is saved: its `.custom` pair.
      savedToCustomization: 'Saved to {{package}}’s customizations',
      // objectstack#30119 (ADR-0146 D2) — the pair lives in this environment's database and moves only by export;
      // `command` is always the literal `os package export`, never translated.
      customizationEnvironment: 'These changes are kept in this environment’s database as items of {{pair}}, not in your project’s source. They reach another environment only through {{command}}.',
      // objectstack#41119 — a package created in Studio on a deployment started from a code project lives in
      // this database only; `command` is always the literal `os package export`, never translated.
      packageEnvironment: 'This package is kept in this environment’s database, not in your project’s source or build. It reaches another environment only through {{command}}.',
      loading: 'Loading pending changes…',
      loadFailed: 'Could not load pending changes:',
      empty: 'Nothing pending — every draft has been published.',
      kindNew: 'New',
      kindUpdate: 'Update',
      detailLoading: 'Loading detail…',
      detailLoadFailed: 'Could not load change detail:',
      detailNone: 'No differences detected — the draft matches the published version.',
      fieldOrderChanged: 'Field order changed',
      // objectstack#27176 — who drafted part of this item: the copilot, or an agent through MCP.
      draftedByCopilot: 'Includes changes drafted by the AI assistant',
      draftedByMcpClient: 'Includes changes drafted by the MCP client “{{client}}”',
      draftedByMcp: 'Includes changes drafted by an MCP client',
      detailChangedKeys: 'Also changed:',
      detailNewKeys: 'Includes:',
      // objectstack#29704 — a NEW item's drill-in when it brings no field or node to list.
      detailNewItem: 'Publishing adds this item.',
      generatedGroup: 'Generated by the platform ({{n}})',
      confirmNote: 'Publishing releases all {{count}} pending drafts of this package together: all of them go live, or none do.',
      confirmNote_one: 'Publishing releases the {{count}} pending draft of this package: it goes live, or nothing changes.',
      confirmNote_other: 'Publishing releases all {{count}} pending drafts of this package together: all of them go live, or none do.',
      // objectui#11591 — the package-less sheet: no package to batch, so each
      // draft publishes by itself and one that fails stays pending.
      confirmNoteSeparate: 'Publishing releases the {{count}} pending drafts one at a time: a draft that fails stays pending while the others go live.',
      confirmNoteSeparate_one: 'Publishing releases the {{count}} pending draft on its own: if it fails, it stays pending.',
      confirmNoteSeparate_other: 'Publishing releases the {{count}} pending drafts one at a time: a draft that fails stays pending while the others go live.',
      publishConfirm: 'Publish all',
      noteLabel: 'Change note (optional)',
      notePlaceholder: 'What changed and why. It is shown in each item’s history.',
      // objectui#12517 — the confirm posture's summary line above the list:
      // the item count, then one `{{n}} {{type}}` per type group.
      summaryItems: '{{count}} items',
      summaryItems_one: '{{count}} item',
      summaryItems_other: '{{count}} items',
      summaryType: '{{n}} {{type}}',
      // objectui#13147 — one count family per known metadata type, so the summary
      // reads "2 flows", not "2 flow". A type with no row here keeps `summaryType`.
      typeCount: {
        object: '{{count}} objects',
        object_one: '{{count}} object',
        object_other: '{{count}} objects',
        view: '{{count}} views',
        view_one: '{{count}} view',
        view_other: '{{count}} views',
        page: '{{count}} pages',
        page_one: '{{count}} page',
        page_other: '{{count}} pages',
        dashboard: '{{count}} dashboards',
        dashboard_one: '{{count}} dashboard',
        dashboard_other: '{{count}} dashboards',
        app: '{{count}} apps',
        app_one: '{{count}} app',
        app_other: '{{count}} apps',
        action: '{{count}} actions',
        action_one: '{{count}} action',
        action_other: '{{count}} actions',
        report: '{{count}} reports',
        report_one: '{{count}} report',
        report_other: '{{count}} reports',
        flow: '{{count}} flows',
        flow_one: '{{count}} flow',
        flow_other: '{{count}} flows',
        permission: '{{count}} permission sets',
        permission_one: '{{count}} permission set',
        permission_other: '{{count}} permission sets',
        agent: '{{count}} agents',
        agent_one: '{{count}} agent',
        agent_other: '{{count}} agents',
        email_template: '{{count}} email templates',
        email_template_one: '{{count}} email template',
        email_template_other: '{{count}} email templates',
        object_extension: '{{count}} object extensions',
        object_extension_one: '{{count}} object extension',
        object_extension_other: '{{count}} object extensions',
        picklist_extension: '{{count}} picklist extensions',
        picklist_extension_one: '{{count}} picklist extension',
        picklist_extension_other: '{{count}} picklist extensions',
        dataset: '{{count}} datasets',
        dataset_one: '{{count}} dataset',
        dataset_other: '{{count}} datasets',
        hook: '{{count}} hooks',
        hook_one: '{{count}} hook',
        hook_other: '{{count}} hooks',
        translation: '{{count}} translations',
        translation_one: '{{count}} translation',
        translation_other: '{{count}} translations',
        job: '{{count}} background jobs',
        job_one: '{{count}} background job',
        job_other: '{{count}} background jobs',
        mapping: '{{count}} field mappings',
        mapping_one: '{{count}} field mapping',
        mapping_other: '{{count}} field mappings',
        seed: '{{count}} seed data sets',
        seed_one: '{{count}} seed data set',
        seed_other: '{{count}} seed data sets',
        external_catalog: '{{count}} external catalogs',
        external_catalog_one: '{{count}} external catalog',
        external_catalog_other: '{{count}} external catalogs',
        doc: '{{count}} documentation pages',
        doc_one: '{{count}} documentation page',
        doc_other: '{{count}} documentation pages',
        book: '{{count}} documentation books',
        book_one: '{{count}} documentation book',
        book_other: '{{count}} documentation books',
        position: '{{count}} positions',
        position_one: '{{count}} position',
        position_other: '{{count}} positions',
        position_extension: '{{count}} position extensions',
        position_extension_one: '{{count}} position extension',
        position_extension_other: '{{count}} position extensions',
        permission_extension: '{{count}} permission set extensions',
        permission_extension_one: '{{count}} permission set extension',
        permission_extension_other: '{{count}} permission set extensions',
        capability: '{{count}} capabilities',
        capability_one: '{{count}} capability',
        capability_other: '{{count}} capabilities',
        tool: '{{count}} AI tools',
        tool_one: '{{count}} AI tool',
        tool_other: '{{count}} AI tools',
        skill: '{{count}} AI skills',
        skill_one: '{{count}} AI skill',
        skill_other: '{{count}} AI skills',
        ai_context: '{{count}} AI context packs',
        ai_context_one: '{{count}} AI context pack',
        ai_context_other: '{{count}} AI context packs',
        form: '{{count}} forms',
        form_one: '{{count}} form',
        form_other: '{{count}} forms',
        knowledge_source: '{{count}} knowledge sources',
        knowledge_source_one: '{{count}} knowledge source',
        knowledge_source_other: '{{count}} knowledge sources',
        datasource: '{{count}} datasources',
        datasource_one: '{{count}} datasource',
        datasource_other: '{{count}} datasources',
      },
      // objectui#12929 — the unchecked choice under an added object field whose
      // literal default the batch publish can write into the existing records.
      backfillOption: 'Backfill default ({{count}} existing records)',
      backfillOption_one: 'Backfill default ({{count}} existing record)',
      backfillOption_other: 'Backfill default ({{count}} existing records)',
      backfillOptionNoCount: 'Backfill default',
      // [`7a90afdf9`] Pre-publish security-posture findings, shown next to
      // the confirm button so a refusal the door would issue is read BEFORE
      // the click rather than as a toast after the batch rolled back.
      securityBlockTitle: 'Publishing will be refused — {{count}} item(s) need a decision first',
      securityBlockTitle_one: 'Publishing will be refused — {{count}} item needs a decision first',
      securityBlockTitle_other: 'Publishing will be refused — {{count}} items need a decision first',
      securityBlockWhere: 'Fix it on the object under Settings → Who can see which records, then publish again.',
      flowChecksTitle: 'Before you publish — the publish check will report these',
      // The pre-publish security rows, by the rule id of the finding (DraftChangesPanel `SECURITY_RULE_TEXT`).
      securityRule: {
        owdUnset: 'No record-sharing baseline (sharingModel) is declared. The runtime falls back to private, but the baseline must be an authored decision.',
        owdAlias: 'The record-sharing baseline (sharingModel) is not a canonical value, so the runtime treats the object as private.',
        cbpNoRelation: 'Access is controlled by the parent, but no required master-detail field names a parent, so every read is denied and every write refused.',
        cbpAmbiguousRelation: 'Access is controlled by the parent, but several required master-detail fields name a parent, so none is derived: every read is denied and every write refused.',
      },
    },
    // ADR-0045 — the materialized-but-unlisted app banner
    // (UnpublishedAppBar.tsx), sibling of draftBar above.
    unpublishedBar: {
      // objectstack#34610 — the card's 「这个应用还没发布过」.
      notPublishedYet: 'This app is not published yet. It works, but only builders can see it. Publish to make it visible to your users.',
      message: 'Unpublished app — fully functional, but only builders can see it. Publish to make it visible to your users.',
      publish: 'Publish',
      publishing: 'Publishing…',
      published: 'Published! The app is now visible to your users.',
      publishFailed: 'Publish failed',
    },
    // ADR-0067 — the append-only build/revert timeline (CommitTimeline.tsx);
    // `button` is the banner's entry point into it.
    history: {
      button: 'History',
      title: 'Build history',
      description: 'Every change to this app, newest first. Revert any step to undo it — no publish confirmation needed.',
      loadFailed: 'Could not load history:',
      // objectui#3529 — the retryable class gets its own sentence: a 503 means
      // the read never reached the commit store, which is a different operator
      // disposition from a 404/500 and must not read as a bare status code.
      loadFailedUnavailable:
        'Commit store temporarily unreachable — this read did not happen, so no history is shown. Retry in a moment.',
      loading: 'Loading history…',
      empty: 'No history yet for this app.',
      revertLabel: 'Reverted a change',
      applyLabel: 'Build change',
      revert: 'revert',
      // objectui#9266 — the count is INSIDE the value, one interpolated string
      // per pack. It used to be a bare unit word that `CommitTimeline` glued to
      // a number it rendered itself, which no pack could make agree: `de` read
      // `1 Elemente`, `ru` `1 элементов`, `ar` `1 عناصر`. Each pack now states
      // the count in its own count-INVARIANT idiom — `en` keeps the `(s)` marker
      // it already dodged with, `zh`/`ja`/`ko` keep the inline counter their
      // grammar needs no plural for, and `de`/`fr`/`es`/`pt`/`ru`/`ar` use the
      // label-colon form (`Elemente: 3`, `Элементов: 3`), which is the shape
      // `fields.textarea.charactersRemaining` already uses for this exact
      // reason. It needs no family: every pack's form reads at any number,
      // which is why `count-families-11445.test.ts` names it on its
      // count-neutral list rather than holding it to the family rule.
      items: '{{count}} item(s)',
      revertAction: 'Revert',
      reverted: 'Reverted — the change has been undone.',
      revertFailed: 'Revert failed',
      revertPartial: 'The revert is incomplete. Reverted: {{reverted}}. Not reverted: {{failed}}.',
      revertedKept: 'Reverted — the later edits were kept.',
      keptAll: 'Nothing was reverted — the later edits were kept.',
      changedSince: {
        title: 'Later changes could be lost',
        description:
          'These items were changed after this step, or it cannot be told whether they were. Reverting them puts back what was there before the step and takes any later change away.',
        edited: 'Edited',
        deleted: 'Deleted',
        recreated: 'Deleted and created again',
        unknown: 'Cannot tell whether it was changed',
        replace: 'Revert everything',
        keep: 'Keep the later edits',
      },
      // The WRITE half of the same fact. Not "try again": the revert may have
      // landed before the 503, and re-issuing appends a second revert commit.
      revertUnavailable:
        'Commit store temporarily unreachable — the revert may not have been applied. Reopen this history to check before retrying.',
    },
  },
  actionDialog: {
    title: 'Action Parameters',
    description: 'Please provide the required information to continue.',
    selectPlaceholder: 'Select {{label}}',
    requiredError: '{{label}} is required',
    placementIncomplete: 'Pick {{label}} too: positions need a business unit. To invite without a placement, clear the positions.',
    lookupPlaceholder: 'Record id for {{label}}',
    lookupHelpText: 'No reference object is configured for this parameter, so the record picker is unavailable. Enter a record id, or ask an administrator to fix the action parameter.',
    unresolvedParam: 'This parameter cannot be shown: the field it is backed by is missing from the object metadata, so the control it needs cannot be built. Ask an administrator to fix the action definition.',
    carryOverHint: 'Read-only',
    // The declared preflight read (objectstack#31808): its panel above the
    // params, and the hint on a param it fills.
    preflight: {
      heading: 'Before you confirm',
      waiting: 'Fill in {{fields}} to see what this action will do.',
      loading: 'Checking with the server…',
      unbound: 'This check needs a value this record does not have, so it was not sent. The values it fills stay empty.',
      refused: 'This check is declared incorrectly, so it was not sent. The values it fills stay empty. Ask an administrator to fix the action definition.',
      failed: 'This check could not be completed. The values it fills stay empty. Close this dialog and try again.',
      seededHint: 'Filled in by the check (read-only)',
    },
    cancel: 'Cancel',
    confirm: 'Confirm',
    uploading: 'Uploading…',
  },
  actionConfirm: {
    title: 'Confirm Action',
    confirm: 'Continue',
    cancel: 'Cancel',
  },
  navigationSync: {
    addedPage: 'Navigation updated: added page "{{name}}"',
    addedDashboard: 'Navigation updated: added dashboard "{{name}}"',
    removedPage: 'Navigation updated: removed page "{{name}}"',
    removedDashboard: 'Navigation updated: removed dashboard "{{name}}"',
    renamedPage: 'Navigation updated: renamed page "{{oldName}}" → "{{newName}}"',
    renamedDashboard: 'Navigation updated: renamed dashboard "{{oldName}}" → "{{newName}}"',
    undoLabel: 'Undo',
    undone: 'Navigation change undone',
    undoFailed: 'Failed to undo navigation change',
    updateFailed: 'Failed to update navigation',
  },
  // ADR-0148 — why a recycle-bin restore was refused, one sentence per code the
  // restore door answers (`recycleBinRestoreRefusalText` in @object-ui/core).
  recycleBin: {
    refusal: {
      uniqueValueTaken: "Can't restore: another record now has the same {{field}} value. Change that record first, then restore.",
      parentPurged: "Can't restore: the {{parent}} record it belonged to has been permanently deleted.",
      packageUninstalled: "Can't restore: the package that provided {{object}} has been uninstalled.",
      parentInRecycleBin: "Can't restore yet: the {{parent}} record it belongs to is also in the recycle bin. Restore that record first.",
      approvalCancelled: "Can't restore: the {{object}} record it would bring back was deleted while its approval was in progress, and the delete ended that approval. Create that {{object}} record again and submit it for approval.",
      notFound: 'This record is no longer in the recycle bin. It may have been purged.',
      permissionDenied: "You don't have permission to restore this record.",
      notAvailable: 'The recycle bin is not available on this deployment.',
    },
  },
  objectActions: {
    deleteSuccess: '{{label}} deleted successfully',
    // The delete toast when the deleted record has a display name (ADR-0079),
    // the counterpart of `form.createdNamed`; a nameless record keeps
    // `deleteSuccess` above.
    deletedNamed: '{{label}} "{{name}}" deleted',
    deleteFailed: 'Failed to delete {{label}}',
    noRecordId: 'No record ID provided',
    deleteConfirm: 'Are you sure you want to delete this record? This cannot be undone.',
    // ADR-0148 — a business object's delete goes to the recycle bin: the
    // question alone, promising neither permanence nor recovery.
    deleteConfirmQuestion: 'Are you sure you want to delete this record?',
    restoredNamed: '{{label}} "{{name}}" restored',
    restoreSuccess: '{{label}} restored',
    restoreFailed: 'Failed to restore {{label}}',
    deleteConfirmTitle: 'Delete {{label}} "{{name}}"?',
    bulkDeleteConfirmTitle: 'Delete {{count}} {{label}} records?',
    bulkDeleteConfirmTitle_one: 'Delete {{count}} {{label}} record?',
    bulkDeleteConfirmTitle_other: 'Delete {{count}} {{label}} records?',
    deleteConfirmButton: 'Delete',
    deleteCascade: 'This also deletes their related records in: {{objects}}.',
    // The references a delete clears on records that stay (objectstack#47369):
    // each with how many records hold it, the batch with the objects alone.
    deleteClears: 'This also clears the link to it in: {{references}}.',
    deleteClearsEntry: '{{object}} ({{field}})',
    deleteClearsEntryCounted: '{{object}} ({{field}}): {{total}}',
    deleteClearsCountNote: 'Counts include only the records you can see.',
    deleteClearsMany: 'Links to what you delete are also cleared on other records.',
    bulkDeleteClears: 'This also clears the links to them in: {{objects}}.',
    bulkDeleteSuccess: 'Deleted {{count}} {{label}} records',
    bulkDeleteSuccess_one: 'Deleted {{count}} {{label}} record',
    bulkDeleteSuccess_other: 'Deleted {{count}} {{label}} records',
    bulkDeletePartial: '{{succeeded}} deleted, {{failed}} failed',
    bulkDeleteRefusedNamed: '{{names}}: {{reason}}',
    bulkDeleteMoreReasons: 'And {{more}} more',
    // ADR-0148 D4 — the one-record delete toast when the delete's answer
    // carries a recycle-bin entry: the record was kept. No entry keeps
    // `deletedNamed` / `deleteSuccess` above.
    movedToRecycleBinNamed: '{{label}} "{{name}}" moved to the recycle bin',
    movedToRecycleBin: '{{label}} moved to the recycle bin',
    // That toast's button that opens the recycle bin (objectstack#47369).
    recycleBin: 'Recycle bin',
  },
  objectViewActions: {
    renameFailed: 'Failed to rename view',
    deleteFailed: 'Failed to delete view',
    restoreFactoryFailed: 'Failed to restore the factory version',
  },
  dashboardActions: {
    printDialogOpening: 'Opening your browser’s print dialog (not a PDF export)',
    exportFailed: 'Export failed: {{message}}',
    forecastSoon: 'Forecast view coming soon',
  },
  user: {
    // objectui#13461 — the top bar's avatar button, which holds only the avatar.
    accountMenu: 'Account menu',
    unnamed: 'User',
    profile: 'Profile',
    connectAiAssistant: 'Connect an AI Assistant',
    setup: 'Setup',
    logout: 'Log out',
    preferences: 'Preferences',
    theme: 'Theme',
    language: 'Language',
    languageSearch: 'Search languages',
    languageDialogDescription: 'The language of the interface and of the messages sent to you.',
    // objectstack#39902 — the Account app's Preferences page.
    preferencesPage: {
      subtitle: 'Your language, theme and notifications',
      accountTitle: 'This account',
      accountDescription: 'The language of the interface and of the notifications and messages sent to you, wherever you sign in.',
      browserTitle: 'This browser',
      browserDescription: 'Kept in this browser only. Another browser or device keeps its own.',
      // objectstack#39887 — where a sign-in starts.
      landingTitle: 'When you sign in',
      landingDescription: 'Where you start after signing in to this organization. A landing app your administrator sets comes first.',
      landingWorkbench: 'The workbench',
      landingLastApp: 'The app I used last',
    },
  },
  organizations: {
    mine: 'My Organizations',
    create: 'Create organization',
    title: 'Organizations',
    heading: 'Your Organizations',
    subtitle: 'Select an organization to continue, or create a new one.',
    searchPlaceholder: 'Search for an organization',
    new: 'New organization',
    current: 'Current organization',
    manage: 'Manage',
    emptyTitle: 'No organizations yet',
    emptyDescription: 'Create your first organization to get started.',
    noMatches: 'No organizations match your search.',
  },
  // Organization MANAGEMENT (packages/app-shell/src/console/organizations/**
  // plus the workspace switcher). Distinct from `organizations` above, which
  // is the org PICKER — same domain, different surface, and the singular /
  // plural spelling is the only thing telling them apart at a call site.
  //
  // Only the keys read OUTSIDE the management pages live here (roles, the
  // create dialog's errors, the list's pending invitations, the switcher):
  // the management pages' own keys are the lazy `organization` namespace,
  // `../namespaces/organization/` (objectstack#42238), whose `index.ts` says
  // which key goes where.
  organization: {
    roles: {
      owner: 'Owner',
      admin: 'Admin',
      delegatedAdmin: 'Delegated Admin',
      member: 'Member',
      external: 'External',
    },
    errors: {
      notAllowedToInvite: 'You are not allowed to invite users to this organization',
      notAllowedToInviteWithRole: 'You are not allowed to invite a user with this role',
      alreadyInvited: 'This user has already been invited to this organization',
      alreadyMember: 'This user is already a member of this organization',
      organizationExists: 'Organization already exists',
      slugTaken: 'That URL slug is already taken',
      notAllowedToCreate: 'You are not allowed to create a new organization',
      organizationLimitReached: 'You have reached the limit on organizations you can create. Organizations you were invited to do not count toward it.',
      unpaidOrganizationLimitReached: 'You already own as many free organizations as one account may. To create another, upgrade one of them to a paid plan or contact support. Organizations you were invited to do not count.',
      notTheRecipient: 'You are not the recipient of the invitation',
      invitationNotFound: 'This invitation has already been used, has expired, or was revoked. If you accepted it, the organization is in your organization list.',
      unknown: 'Something went wrong. Please try again.',
    },
    viewPlans: 'View plans and upgrade',
    pendingInvitations: {
      title: 'Pending invitations',
      description: 'You have been invited to join these organizations.',
      open: 'View invitation',
    },
    invitations: {
      expiresAt: 'Expires',
    },
    current: {
      label: 'Current organization',
    },
    switcher: {
      label: 'Switch organization',
      groupLabel: 'Working organization',
      groupHint: 'New records are created here. Views show data from all your organizations.',
      manageMembers: 'Manage members',
    },
  },
  notifications: {
    regionLabel: 'Notifications',
    // objectstack#39802 — the toast close button's accessible name.
    closeLabel: 'Close notification',
    empty: 'No notifications',
    emptyUnread: "You're all caught up",
    filterUnread: 'Unread',
    filterAll: 'All',
    markAllRead: 'Mark all read',
    viewAll: 'View all notifications',
    groupCount: '{{count}} notifications',
    groupUnread: '{{count}} unread',
    groupUnread_one: '{{count}} unread',
    groupUnread_other: '{{count}} unread',
    groupMarkRead: 'Mark read',
    groupMarkReadTitle: 'Mark all of this type read',
    approvalsPending: '{{count}} pending approvals',
    approvalsPending_one: '{{count}} pending approval',
    approvalsPending_other: '{{count}} pending approvals',
    viewApprovals: 'View approvals',
    noPendingApprovals: 'No pending approvals',
    openApprovalsInbox: 'Open Approvals Inbox',
    needsYou: 'Needs your action',
    viewApprovalDetails: 'View details',
    // Bell-badge breakdown (objectstack-ai/objectstack#7233): the badge sums unread notification topics
    // and pending approvals, then clamps at "9+". These three spell the sum
    // out inside the popover so the number is explainable.
    badgeTotal: '{{total}} total',
    badgeNotifications: '{{count}} unread topics',
    badgeNotifications_one: '{{count}} unread topic',
    badgeNotifications_other: '{{count}} unread topics',
    badgeApprovals: '{{count}} pending approvals',
    badgeApprovals_one: '{{count}} pending approval',
    badgeApprovals_other: '{{count}} pending approvals',
    // objectui#7011 — the arrival announcement (toast / desktop notification)
    // and the two switches that govern it.
    arrivalMany: '{{count}} new messages',
    arrivalMany_one: '{{count}} new message',
    arrivalMany_other: '{{count}} new messages',
    arrivalRepeats: '{{count}} new messages on this topic',
    arrivalRepeats_one: '{{count}} new message on this topic',
    arrivalRepeats_other: '{{count}} new messages on this topic',
    arrivalOpen: 'View',
    toastEnabled: 'In-app alerts',
    desktopEnabled: 'Desktop notifications',
    desktopBlocked: 'Blocked. Allow notifications for this site in your browser settings.',
    desktopUnsupported: 'This browser does not support desktop notifications.',
  },
  // objectstack#36741 — the full-page inbox the bell opens from 768 px up.
  inboxPage: {
    backToList: 'Back to the list',
    openFullRecord: 'Open full record',
    occurrences: 'Each time it was sent',
    moreApprovals: 'See the rest in the Approvals inbox',
    goApprove: 'Review ›',
    loadEarlier: 'Load earlier notifications',
    loadEarlierFailed: 'Could not load. Try again',
    pickApproval: 'Pick a request to review it here.',
    pickItem: 'Pick an item to see it here.',
    openRequest: 'Open request',
    nextHint: 'Moves to the next once decided · J / K to move',
    openLink: 'Open',
    unreadOnly: 'Unread only',
    allApprovals: 'All approvals',
  },
  // objectui#13460 — the share-link dialog (`@object-ui/components` `ShareDialog`).
  shareDialog: {
    title: 'Share {{label}}',
    thisRecord: 'this record',
    thisConversation: 'this conversation',
    description: 'Generate a link anyone (or selected people) can use to open this record. Links can be revoked at any time.',
    whoCanAccess: 'Who can access',
    audienceLinkOnly: 'Anyone with the link',
    audienceLinkOnlyHelp: 'No sign-in required',
    audienceSignedIn: 'Signed-in users',
    audienceSignedInHelp: 'Must be logged in to view',
    expiresIn: 'Expires in',
    expiry1d: '1 day',
    expiry7d: '7 days',
    expiry30d: '30 days',
    expiry90d: '90 days',
    expiryNever: 'Never',
    password: 'Password (optional)',
    passwordPlaceholder: 'Require a password to open',
    label: 'Label (only you see this)',
    labelPlaceholder: 'e.g. Sent to design review',
    createLink: 'Create link',
    existingLinks: 'Existing links',
    existingLinksCount: 'Existing links ({{n}})',
    noLinks: 'No share links yet. Create one above.',
    revokedHeading: 'Revoked',
    revokedBadge: 'revoked',
    copy: 'Copy',
    copied: 'Copied!',
    revoke: 'Revoke',
    loadFailed: 'Failed to load share links',
    createFailed: 'Failed to create share link',
    revokeFailed: 'Failed to revoke link',
  },
  // objectui#13460 — the public landing of a `/s/:token` share link (`SharedRecordPage`).
  sharedRecord: {
    signInTitle: 'Sign in required',
    signInBody: 'The owner shared this link with signed-in users only.',
    signIn: 'Sign in',
    passwordTitle: 'Password required',
    passwordBody: 'The owner protected this link with a password.',
    passwordLabel: 'Password',
    passwordPlaceholder: 'Enter password',
    continue: 'Continue',
    cannotOpen: "Can't open this link",
    passwordUnsendable: "This password has characters that can't be sent, such as Chinese characters or emoji. Ask the link's owner to set a password without them.",
    wrongPassword: 'Wrong password.',
    loadFailedStatus: 'Failed to load (HTTP {{status}}).',
    invalidLink: 'This link is invalid or no longer available.',
    expiredLink: 'This link has expired or was revoked.',
    loadFailed: 'Failed to load shared content.',
    sharedConversation: 'Shared conversation',
    loadingMessages: 'Loading messages…',
    noMessages: 'This conversation has no messages yet.',
    sharedObject: 'Shared {{object}}',
    redactedFields: 'Some fields are hidden by the owner: {{fields}}',
    readOnlyShared: 'Read-only · Shared via ObjectStack',
    linkedRecord: 'Linked record',
    linkedUser: 'Linked user',
  },
  publicForm: {
    submit: 'Submit',
    submitting: 'Submitting…',
    poweredBy: 'Powered by ObjectStack',
    thankYouTitle: 'Thank you!',
    thankYouMessage: 'Your submission has been received successfully.',
    redirecting: 'Redirecting in {{seconds}} seconds…',
    // The console form page's line for a submit whose declared redirect is
    // pending (objectui#11071). `redirecting` above is the embeddable form's
    // countdown and carries a `{{seconds}}` hole this page has no value for.
    redirectPending: 'Redirecting…',
    loading: 'Loading form…',
    // The console form page's client-side refusal when required rows are empty
    // (objectui#11071). `{{fields}}` is the empty rows' labels joined with a
    // comma; the colon, its spacing and the order are the pack's.
    requiredFields: 'Required: {{fields}}',
    // The whole of what a visitor reads when a public form is missing or
    // switched off, on opening it and on a submit it no longer takes. One
    // sentence for both: the server does not tell them apart.
    unavailable: 'This form does not exist or no longer accepts responses.',
  },
  effectiveAccess: {
    title: 'Effective permission sets',
    body: 'Every permission set in force for this person in your current organization, and where each one comes from. Direct grants are also listed below, where they can be removed.',
    refused: 'You are not allowed to view this person’s effective access.',
    unserved: 'This server does not report effective access.',
    loadFailed: 'Could not load effective access: {{message}}',
    empty: 'No permission set is in force for this person in this organization.',
    originsLabel: 'Comes from',
    origin: {
      direct: 'Direct grant',
      position: 'Position: {{position}}',
      default: 'Default binding',
      derivedPlatformAdmin: 'Configured platform administrator',
      derivedAiAccess: 'AI access turned on',
    },
  },
  // The mark beside a share recipient whose permission sets grant no read on the
  // shared object (objectstack#39419). `{{object}}` is the object's label.
  shareRecipientAccess: {
    cannotOpen: 'Cannot open {{object}}',
    remedy: 'This user cannot open any {{object}} record: none of their permission sets grants read on {{object}}, so sharing records with them has no effect. Assign them a permission set that grants read on {{object}}.',
  },
  // The sharing-rule face's words for a grant whose rule no list holds any more
  // (objectstack#39706). `{{value}}` is the grant's stored rule id or name.
  sharingRuleRef: {
    deleted: 'Deleted rule',
    deletedHint: 'No sharing rule holds this value any more: the rule was deleted. Stored value: {{value}}',
  },
  // `cloud:workspace-timezone-notice` — the Cloud welcome page's line naming the
  // timezone a workspace was seeded with at creation (objectui#11930). `{{zone}}`
  // is the seed, an IANA id printed verbatim.
  cloudWorkspaceTimezoneNotice: {
    seeded: 'The system timezone was set to {{zone}} from your browser when the system was created. You can change it in Setup → Company Settings → Language & Region.',
  },
  // objectstack#30120 — the deployment notice: what a production deployment
  // keeps on its own disk because nobody set OS_DATABASE_URL, OS_AUTH_SECRET or
  // OS_SECRET_KEY, shown to administrators on the home page and at the top of
  // Setup's System Overview (`app-shell` `DeploymentNotice`). `{{file}}` is a
  // path on the server, printed verbatim. `copy.*` are comment lines of the
  // variables the copy button puts on the clipboard.
  deploymentNotice: {
    title: "This server keeps your data and secrets on its own disk",
    titleLow: "Finish setting up this deployment",
    intro: "Nobody set where this production deployment keeps them. Hand the settings below to whoever runs the server, so that replacing it loses nothing.",
    finding: {
      databaseLocalFile: "Your business data is a file on this server ({{file}}). Replacing the server or its disk loses it.",
      authSecretGenerated: "The sign-in secret was generated on this server. If it is lost, everyone is signed out.",
      dataKeyFile: "The key that encrypts saved passwords and API keys is a file on this server ({{file}}). If it is lost, they can no longer be read.",
      fileStorageLocal: "Uploaded files are kept on this server's disk.",
      emailNotConfigured: "No email service is set up, so invitations and password resets are not sent by email.",
    },
    copy: {
      button: "Copy the settings",
      database: "Your database, e.g. postgres://user:pass@db-host:5432/app, or file:/path/on/a/kept/volume/app.db. Today the data is in {{file}}: move it over before you switch.",
      carryOver: "Carry the current value over: the contents of {{file}}",
      newValue: "A long random value, the same on every restart, e.g. the output of: openssl rand -hex 32",
    },
    copied: "Copied",
    hide: "Hide",
    hideNoAuditLog: "This deployment keeps no audit log, so the notice cannot be hidden.",
    hideFailed: "The notice could not be hidden. Try again.",
    hiddenLine: "The deployment notice is hidden. What it states still applies.",
    showAgain: "Show again",
  },
  // The AI HITL approval inbox (`@object-ui/plugin-chatbot`'s
  // `AiPendingActionsInbox`) — objectui#7173. Its four relative-time phrases
  // are NOT here: it borrows `detail.justNow` / `minutesAgo` / `hoursAgo` /
  // `daysAgo`, already translated in all ten packs, the way `ObjectGrid` and
  // `ObjectKanban` borrow `detail.recordDetail`. Distinct from
  // `approvalsInbox` above, which is the human approval-PROCESS inbox:
  // different surface, different feature, so no rows are shared with it.
  aiApprovals: {
    title: 'AI Approvals',
    description: 'Actions an AI agent proposed that need a human review before execution.',
    tabPending: 'Pending',
    tabDecided: 'Decided',
    tabAll: 'All',
    statusPending: 'Pending',
    statusApproved: 'Approved',
    statusHeld: 'Waiting for approval',
    statusExecuted: 'Executed',
    statusFailed: 'Failed',
    statusRejected: 'Rejected',
    statusExpired: 'Expired',
    expiredDetail: 'Not answered in time, or the person who asked for it lost access.',
    sessionRequired: "The server refused this decision: only a person's own signed-in session can approve or reject an AI action.",
    colTool: 'Tool',
    colAction: 'Action',
    colObject: 'Object',
    colStatus: 'Status',
    colProposed: 'Proposed',
    colDecision: 'Decision',
    emptyTitle: 'No actions waiting',
    emptyDescription: 'When the AI proposes a sensitive action it will appear here for review.',
    view: 'View',
    approve: 'Approve',
    reject: 'Reject',
    working: 'Working…',
    approveAndExecute: 'Approve & Execute',
    outcomeApprove: 'Approve for {{id}}: {{message}}',
    outcomeReject: 'Reject for {{id}}: {{message}}',
    outcomeExecuteFailed: 'Action failed during execution',
    drawerFallbackTitle: 'Pending action',
    drawerSubtitle: 'Tool {{tool}} on {{object}}',
    fieldProposedBy: 'Proposed by',
    fieldDecidedBy: 'Decided by',
    fieldConversation: 'Conversation',
    fieldToolInput: 'Tool input',
    fieldResult: 'Result',
    fieldError: 'Error',
    fieldRejectionReason: 'Rejection reason',
    rejectTitle: 'Reject this action?',
    rejectBody: 'The reason is shown back to the AI so it can adjust its next response.',
    rejectPlaceholder: "Optional reason (e.g. 'Wrong record id — please confirm with the user first.')",
  },
  // objectui#7254 — the AI copilot's tool cards. Three families, all of them
  // English-only until this landed while every other string on the same screen
  // was translated:
  //
  //   `tool.*`      — one entry per PLATFORM-PROVIDED tool name
  //                   (@objectstack/spec `PLATFORM_TOOLS_BY_PACKAGE`, the
  //                   closed registry those runtimes are conformance-tested
  //                   against). `humanizeToolName` looks each up as
  //                   `chatbot.tool.<tool_name>` and falls back to its English
  //                   title-caser for a custom / third-party tool, so a name
  //                   missing here is degraded, never broken. Every value, `en`
  //                   included, is a short sentence in the pack's language
  //                   saying what the step does (cloud#2927 Target 3, ruled
  //                   「同意」; objectui#12724): never the tool id, and never
  //                   the title-caser's output for it, which is how the step
  //                   reads for a tool the pack has no entry for.
  //                   `toolLabels-locale-parity-7481` holds both.
  //   `toolState.*` — the card-header badge + activity-chip vocabulary. ONE
  //                   set for both surfaces (they used to carry separate
  //                   tables and disagreed on casing).
  //   `build.*`    — the apply_blueprint BUILD PANEL's own copy (objectui#7388).
  //                   Everything else on that panel is fed by the host as an
  //                   already-translated prop; these strings were literals in
  //                   the component, so they stayed English in every language.
  //                   `building`/`built` interpolate `appFallback` when the
  //                   build has no app label, so each pack must keep BOTH
  //                   frames in the one case/gender that noun phrase is in.
  //                   `verifying`/`verifyStep`/`verified` are the post-apply
  //                   verification line and `unknownPhase` the warning for a
  //                   phase outside the spec's vocabulary (objectui#11988).
  //   `plan.*`      — the "N objects · N views · N dashboards" strip. Plural
  //                   FAMILIES: one slot per CLDR category the pack's language
  //                   selects (objectui#11432), plus the base key for a call
  //                   made without a count. `all-locales-key-parity.test.ts`
  //                   derives the required slots from `Intl.PluralRules`.
  //
  // objectui#7481 — the `tool.*` set covers every name in the registry above,
  // plus the parity suite's `AHEAD_OF_PIN` list for a tool the cloud registers
  // before the pinned `@objectstack/spec` lists it: a step label the user reads
  // must not wait on a pin bump.
  // `toolLabels-locale-parity-7481` checks every pack against that set.
  chatbot: {
    // objectstack#33660 — the composer's model picker: the allowance note and the ×20 confirmation.
    modelPicker: {
      allowanceNote: '{{left}} of your AI allowance is left. A model marked ×N uses it N times as fast as the default model.',
      confirmTitle: 'Switch to {{model}}?',
      confirmBody: 'Each message on this model uses {{multiplier}} times as much of your AI allowance as one on the default model.',
      confirmAllowance: '{{left}} of it is left, and on this model it runs out {{multiplier}} times as fast.',
      confirmCancel: 'Cancel',
      confirmAction: 'Switch model',
    },
    // objectui#13461 — the composer's send button and the scroll-to-latest button.
    sendMessage: 'Send message',
    scrollToBottom: 'Scroll to the latest message',
    // objectstack#40182 — a live result table's read time, as its accessible name.
    tableReadAt: 'Rows read at {{time}}',
    // objectstack#32984 — a message typed while a reply is running waits above the composer.
    composer: {
      queued: 'Sends when the current reply finishes',
      queuedCancel: 'Cancel',
      fileTooLarge: 'Too large to attach (limit {{limit}}): {{files}}',
      addAttachment: 'Add attachment',
    },
    // objectstack#39249 — under the user's own bubble: a file the turn did not send or read.
    attachment: {
      uploadFailed: 'Not sent, the upload failed: {{files}}',
      notRead: 'Not read: {{files}}',
    },
    answer: {
      showFull: 'Show full answer',
      collapse: 'Collapse',
      expandTable: 'Expand',
      exitExpandedTable: 'Close',
      copyTable: 'Copy table',
      copyTableAsMarkdown: 'Copy table as Markdown',
      copyTableAsCsv: 'Copy table as CSV',
      copyTableAsTsv: 'Copy table as TSV',
      downloadTable: 'Download table',
      downloadTableAsCsv: 'Download table as CSV',
      downloadTableAsMarkdown: 'Download table as Markdown',
      diagram: 'Diagram',
      diagramEnlarge: 'View full size',
      diagramEnlargeHint: 'Click to view the full diagram',
      diagramDownload: 'Download image',
      diagramFailed: 'This diagram could not be drawn.',
      diagramFileName: 'diagram',
      diagramHorizontal: 'Show left to right',
      diagramVertical: 'Show top to bottom',
    },
    answerSource: {
      title: 'How this was computed',
      object: 'Object',
      filter: 'Filter',
      allRecords: 'All records',
      groupedBy: 'Grouped by',
      aggregations: 'Aggregations',
      records: 'Records',
      visibleToYou: 'Only records visible to you',
      dataset: 'Dataset',
      metrics: 'Metrics',
      noAddedFilter: 'No filter added to the dataset definition',
      nonMetricReading: 'Non-metric reading',
    },
    recordCitations: {
      title: 'Cited from records',
    },
    // The body reader the ai:chat page opens a cited record in: the body alone, at the cited passage.
    recordReader: {
      openFull: 'Open full record',
      notLocated: 'The cited passage was not found in this text.',
      noBody: 'This record has no body text to show.',
      body: 'Body',
      resize: 'Drag to resize; double-click to reset',
    },
    // The member's rating of an answer: the thumbs, the note form and the consent line a thumbs-down shows.
    answerFeedback: {
      groupLabel: 'Rate this answer',
      rateUp: 'Good answer',
      rateDown: 'Bad answer',
      consent: "A thumbs-down shares this question and your note with your organization's administrators",
      noteLabel: 'Note (optional)',
      notePlaceholder: 'Add a note (optional)',
      send: 'Send',
      cancel: 'Cancel',
      remove: 'Remove rating',
      saveFailed: 'Your rating could not be saved. Try again.',
    },
    // Keep an answer: a saved question, the member's view, or a report /
    // dashboard widget draft (nothing is published from the chat).
    answerSave: {
      open: 'Save this answer',
      saveQuestion: 'Save question',
      saveView: 'Save as my view',
      saveReport: 'Save as report draft',
      saveWidget: 'Add as dashboard widget draft',
      draftsNote: 'Report and dashboard widget results are saved as drafts. Nothing is published from the chat.',
      savedQuestion: 'Question saved. Find it under Saved questions.',
      savedView: 'Saved as your view "{{label}}".',
      savedReport: 'Report draft saved ({{names}}). It is not published.',
      savedWidget: 'Dashboard widget draft saved ({{names}}). It is not published.',
      refusedManageMetadata: 'Saving report and dashboard drafts needs permission to manage metadata.',
      failed: 'This answer could not be saved. Try again.',
    },
    // The composer's Saved questions side panel: run again, delete.
    savedQuestions: {
      title: 'Saved questions',
      description: 'Questions you saved from answers. Run one to see a fresh result.',
      loading: 'Loading saved questions…',
      loadFailed: 'Saved questions could not be loaded.',
      empty: 'No saved questions yet. Save one from an answer.',
      run: 'Run',
      delete: 'Delete',
      deleteFailed: 'The question could not be deleted. Try again.',
      noQuery: 'This question was saved without a query, so it cannot be run again.',
      runFailed: 'The question could not be run again. Try again.',
    },
    // The drafts an ask turn saved, with their verdicts and Studio review links.
    draftReview: {
      title: 'Drafts saved in this turn',
      hint: 'Nothing is published yet. Review the drafts and publish them in App Studio.',
      package: 'Package {{name}}',
      reviewAndPublish: 'Review and publish',
      reviewAndPublishAria: 'Review and publish the drafts of package {{name}} in App Studio',
      review: 'Review',
      reviewAria: 'Review the draft {{name}} in App Studio',
      willPublish: 'Will publish',
      verdictWithheld: 'Verdict withheld',
      checkedAtSave: 'checked when saved',
      problems: '{{count}} problems',
      problems_one: '{{count}} problem',
      problems_other: '{{count}} problems',
      more: '+{{count}} more',
      more_one: '+{{count}} more',
      more_other: '+{{count}} more',
      hintPublish: 'Nothing is published yet. Publish a draft here, or review the drafts in App Studio.',
      publish: 'Publish',
      publishing: 'Publishing…',
      publishAria: 'Publish the draft {{name}}',
      published: 'Published',
      publishConflict: 'Changed since this turn, not published. Review it in App Studio.',
      publishInStudio: 'Publish this draft in App Studio.',
      publishNeedsVerdict: 'No verdict was read for this draft, so it cannot be published here.',
      publishBlocked: 'Fix the problems before publishing.',
      publishRefusedCode: 'Not published ({{code}}): {{message}}',
      publishRefused: 'Not published: {{message}}',
      publishRefusedBare: 'Not published.',
    },
    // The Continue control under an answer the server says may be carried on.
    continueTurn: {
      label: 'Continue',
      hint: 'Pick up where this answer stopped, keeping what it already read',
      left: '{{count}} more times',
      left_one: '{{count}} more time',
      left_other: '{{count}} more times',
    },
    turnStopped: {
      label: 'Stopped',
      note: 'Changes already made are not undone.',
    },
    // The line above the first message the assistant sees directly.
    conversationWindow: {
      start: 'The assistant sees the conversation from here on, and looks up earlier parts when needed',
    },
    // The question card the AI asks a clarifying question on, in the composer's place.
    questionCard: {
      aiAsks: 'AI asks:',
      progress: 'Question {{current}} of {{total}}',
      typeYourOwn: 'Type something else…',
      recommended: 'Recommended',
      skip: 'Skip',
      back: 'Back',
      next: 'Next',
      send: 'Send',
      pending: 'A question is waiting for your answer',
      answerLine: '{{header}}: {{answer}}',
    },
    tool: {
      aggregate_data: 'Aggregate the data',
      get_record: 'Read the record',
      get_record_context: 'Read the record context',
      cite_records: 'Check the cited passages',
      list_datasets: 'Check the available metrics',
      query_data: 'Query the data',
      query_dataset: 'Query by a metric',
      query_records: 'Look up the records',
      read_package_doc: 'Read the app guide',
      search_conversation: 'Look back in this conversation',
      search_knowledge: 'Search the knowledge base',
      search_package_docs: 'Search the app guides',
      visualize_data: 'Chart the data',
      add_field: 'Add a field',
      apply_blueprint: 'Build the app from the plan',
      apply_edit: 'Apply the change',
      ask_which: 'Clarify the question',
      create_metadata: 'Create a metadata item',
      create_object: 'Create an object',
      create_package: 'Create a package',
      create_record: 'Create the record',
      create_seed: 'Generate sample data',
      delete_field: 'Delete a field',
      delete_package: 'Delete a package',
      describe_flow: 'Read flow definition',
      describe_metadata: 'Look at the metadata',
      describe_object: 'Look at the object structure',
      get_active_package: 'Check the active package',
      get_authoring_rules: 'Read the authoring rules',
      get_metadata_schema: 'Read the metadata format',
      get_package: 'Look at the package',
      get_record_history: 'Read the record history',
      list_flow_runs: 'Check automation runs',
      list_metadata: 'List the existing metadata',
      list_my_approvals: 'Check my approvals',
      list_objects: 'List the existing objects',
      list_packages: 'List the existing packages',
      load_tools: 'Load more tools',
      modify_field: 'Change a field',
      open_record: 'Open the record',
      propose_blueprint: 'Draft the app plan',
      remove_sample_data: 'Remove the sample data',
      set_active_package: 'Switch to the target package',
      suggest_builder: 'Suggest building it with AI',
      test_flow: 'Try out the flow',
      todo_write: 'Note follow-up checks',
      toggle_flow: 'Turn the flow on or off',
      update_metadata: 'Update a metadata item',
      update_record: 'Change the record',
      validate_expression: 'Check the expression',
      verify_build: 'Check the build',
      start_app_building: 'Start building the app',
      read_skill: 'Read a building guide',
      list_metadata_items: 'List the metadata items',
      get_metadata_item: 'Read a metadata item',
      list_drafts: 'List the pending drafts',
      describe_object_access: 'Check who can do what on an object',
      save_metadata_draft: 'Save a draft',
      delete_metadata_draft: 'Discard a draft',
    },
    toolState: {
      agentActivity: 'Agent activity',
      pending: 'Pending',
      running: 'Running',
      awaitingApproval: 'Awaiting approval',
      awaitingForm: 'Waiting on a form',
      responded: 'Responded',
      completed: 'Completed',
      error: 'Error',
      denied: 'Denied',
      failed: 'Failed',
    },
    phase: {
      stepCount: '{{count}} steps',
      stepCount_one: '{{count}} step',
      stepCount_other: '{{count}} steps',
      expand: 'Show steps',
      collapse: 'Hide steps',
      // objectstack#39750 — under a turn's finished steps, until its answer starts.
      writing: 'Writing the answer…',
    },
    build: {
      issuesSummary: 'Some parts of this build need fixing before it is ready. Reply "fix the problems" and the assistant will repair them.',
      // objectstack#32984 — the publish-health line under a Published badge, which was English in every locale.
      health: {
        seedFailed: 'Sample data failed to load.',
      },
    },
  },
  chatbotError: {
    title: 'Response failed',
    fallbackDetail: 'Something went wrong. Please try again.',
    details: 'Details',
    hide: 'Hide',
    retry: 'Retry',
  },
  chatbotQuota: {
    title: 'Upgrade needed',
    limitTitle: 'AI credits used up',
    fallbackMessage: 'Your AI credits are used up.',
    buyCredits: 'Top up credits',
    upgradePlan: 'Upgrade plan',
    turnCreditExhausted: 'The AI credits ran out during this answer, so it was cut short.',
  },
  environment: {
    setUpProduction: 'Set up your system',
    // Capacity dialog (EnvironmentEntitlementDialog). It must read in the
    // user's language — cloud#959.
    entitlement: {
      productionLimitTitle: 'Your organization already has a system',
      productionLimitBody:
        'Each organization has exactly one system. Create a separate organization for another, or contact us about an Enterprise arrangement.',
      contactSalesCta: 'Contact sales',
    },
  },
  cloudConnection: {
    checking: 'Checking connection…',
    retry: 'Try again',
    errors: {
      expired: 'The request expired before it was approved. Start again.',
      accessDenied: 'The connection request was denied. Start again.',
      bindFailed: 'Binding failed.',
      deviceCodeFailed: 'Device code request failed.',
    },
    waiting: {
      popupOpened: 'Approve the connection in the window that just opened — this page updates by itself.',
      polling: 'Waiting for approval in the cloud console…',
      openApproval: 'Open the approval page',
      copy: 'Copy',
      copied: 'Copied',
      codePrefilled: 'The code is pre-filled on the approval page.',
      openItHere: 'Window did not appear? Open it here',
      cancel: 'Cancel',
    },
    bound: {
      title: 'Connected to ObjectOS Cloud',
      runtime: 'Runtime',
      organization: 'Organization',
      approvedBy: 'Approved by',
      runtimeId: 'Runtime ID',
      environment: 'System',
      since: 'Since',
      privatePackages: 'Your organization\'s private packages now appear in the Marketplace under “Your organization”.',
      disconnect: 'Disconnect',
    },
    unbound: {
      title: 'Not connected',
      body: 'This runtime is not connected to a control plane. Connect opens your cloud account in a new window, where one click approves the link — no ids or credentials are typed into this page.',
      connect: 'Connect',
    },
  },
  // The rest of `marketplace.*` is the lazy `marketplace` namespace
  // (`../namespaces/marketplace/en.ts`), fetched when a marketplace page
  // mounts. What stays here is read by a page outside the marketplace route:
  // Studio's packages page draws a marketplace install's row through
  // `MarketplaceRowActions` and `MarketplaceNotLoaded` (the Not loaded badge
  // and reason, Uninstall with its confirmation and result), and an import's
  // refusal and protocol note through `useDependencyMissingText` and
  // `useProtocolCheckSkippedText`.
  marketplace: {
      installedAdditiveNote: 'Uninstall removes the app from the running kernel at once, together with its permission sets and their grants, and deletes the cached manifest so the package does not load at the next start. Records stored in its objects stay in the database.',
      // objectui#11645 — an install-local entry this runtime refused to load at
      // startup (the listing's `notLoaded` marker), read on Installed Apps.
      notLoaded: {
        badge: 'Not loaded',
        protocolIncompatible: 'This runtime did not load this package: it targets protocol {{requiredRange}}, which this runtime does not support.',
        otherReason: 'This runtime did not load this package ({{code}}).',
      },
    action: {
        uninstall: 'Uninstall',
        uninstalling: 'Uninstalling…',
        details: 'Details',
    },
    uninstall: {
        confirm: 'Uninstall {{name}} v{{version}} from this runtime?\n\nThe app will leave the running kernel at once, together with its permission sets and their grants, and its cached manifest will be removed. Records stored in its objects stay in the database.',
        confirmNotLoaded: 'Uninstall {{name}} v{{version}} from this runtime?\n\nThe cached manifest will be removed. This runtime did not load the package, so none of it is running.',
        successInList: 'Removed {{manifestId}}: the app has left the running kernel, with its permission sets and their grants. Records stored in its objects stay in the database.',
        successNotLoaded: 'Removed {{manifestId}}. It was not loaded, so no restart is needed.',
    },
    install: {
        // ADR-0141 D2 — the install refusal DEPENDENCY_MISSING, one line per unmet entry.
        dependencyMissing: {
          heading: 'Install refused: a dependency this package declares is not satisfied in this system, so nothing was installed.',
          absent: 'Install {{dependency}} {{range}} first.',
          outOfRange: 'Install {{dependency}} {{range}} first. Version {{installedVersion}} is installed.',
          unreadableRange: '{{packageId}} declares {{dependency}} with the version range {{range}}, which cannot be read. Fix the range and republish the package.',
          unreadableVersion: 'Install a release version of {{dependency}} inside {{range}}. The installed version {{installedVersion}} is not MAJOR.MINOR.PATCH.',
          unreadableDeclaration: '{{packageId}} declares its dependencies in a shape install cannot read. Write them as a map from package ID to version range and republish the package.',
        },
        // objectstack#30326 — the install answer's data.protocolCheckSkipped: installed, the protocol range unchecked.
        protocolCheckSkipped: {
          noRange: '{{name}} does not say which platform version it supports, so it was installed without a compatibility check and may not work fully here. If something in it does not work, ask its publisher for an updated version.',
          unparsedRange: '{{name}} states the platform version it supports in a form this system cannot read ({{requiredRange}}), so it was installed without a compatibility check and may not work fully here. If something in it does not work, ask its publisher for an updated version.',
        },
    },
  },
  approvalsInbox: {
    // The quick-decision buttons' hint on a request whose step declares decision
    // outputs (#2829). It lived only as the call site's inline English default,
    // so no pack held it and every language read it in English.
    needsDecisionInputs: 'This approval collects decision outputs — open it to decide.',
    recordUnresolvable: 'This record cannot be opened',
    loadMore: 'Load more',
    loadingMore: 'Loading…',
    loadedOf: 'Loaded {{loaded}} of {{total}}',
    actEscalate: 'SLA escalated',
    systemSlaActor: 'System (SLA)',
    systemActor: 'System',
    reassignBtn: 'Reassign',
    reassignTitle: 'Hand this approval to someone else?',
    reassignBody: 'Your approver slot moves to the person you pick — they are notified and can act immediately.',
    reassignTo: 'New approver',
    reassignToPlaceholder: 'Pick a user or type an email / role:<name>',
    reassignSuccess: 'Handed to {{to}}',
    requestInfoBtn: 'Request info',
    requestInfoTitle: 'Ask the requester for more information?',
    requestInfoBody: 'The request stays pending; the requester is notified and can reply on the thread.',
    requestInfoPlaceholder: 'What do you need from the requester?',
    requestInfoSent: 'Sent back to the requester for more information',
    remindBtn: 'Send reminder',
    remindSuccess: 'Reminder sent to {{count}} approver(s)',
    remindSuccess_one: 'Reminder sent to {{count}} approver',
    remindSuccess_other: 'Reminder sent to {{count}} approvers',
    remindThrottled: 'A reminder was sent recently — try again later.',
    replyPlaceholder: 'Reply on this request…',
    slaRemaining: 'SLA {{dur}} left',
    slaOverdue: 'SLA overdue {{dur}}',
    slaCalendarNotFound: "Calendar can't compute: no calendar \"{{calendar}}\"",
    slaCalendarNoDefault: "Calendar can't compute: no default calendar",
    slaCalendarNotMaintained: "Calendar can't compute: not maintained for {{date}}",
    slaCalendarUnusable: "Calendar can't compute: fix the calendar in Setup",
    actReassign: 'Reassigned',
    reassignFromTo: 'from {{from}} to {{to}}',
    actRemind: 'Reminder sent',
    actRequestInfo: 'Requested more info',
    actComment: 'Commented',
    actSystemNote: 'System note',
    stepProgress: 'Approval steps',
    outcomeWaiting: 'Went on to {{step}}, waiting for a decision',
    outcomeNow: 'Went on to {{step}}: {{decision}}',
    outcomeEndedAt: 'Went on to {{step}}, then ended: {{decision}}',
    outcomeEndedHere: 'The approval ended here',
    prevRequest: 'Previous',
    nextRequest: 'Next',
    positionOf: 'Request {{index}} of {{total}}',
    progressApprovals: 'Approvals — {{got}} of {{need}}',
    progressGroups: 'Sign-off progress — {{got}} of {{need}} groups',
    progressEligible: '{{count}} eligible approver(s)',
    progressEligible_one: '{{count}} eligible approver',
    progressEligible_other: '{{count}} eligible approvers',
    // The chip beside an approver who holds several of the step's slots; the
    // eligible-approver count beside the tally counts that person once.
    approverSlots: 'holds {{count}} approver slot(s)',
    approverSlots_one: 'holds {{count}} approver slot',
    approverSlots_other: 'holds {{count}} approver slots',
    progressBar: 'Decision progress',
    declaredActions: 'Actions',
    decisionPanelOffRequestPage: 'The approval decision panel only works on approval request pages.',
    openNextAfterDecision: 'Open next after deciding',
    queueDone: 'No more pending requests in this list.',
    snapshotAsSubmitted: 'As submitted',
    snapshotChanged: 'Changed',
    snapshotCurrentValue: 'Current value',
    changedFieldsTitle: 'Changed in this request',
    changedFieldsBefore: 'Before',
    changedFieldsRequested: 'Requested',
    changedFieldsMore: '· {{count}} more changes',
    changedFieldsMore_one: '· {{count}} more change',
    changedFieldsMore_other: '· {{count}} more changes',
    snapshotOpenRecord: 'Open record',
    snapshotCurrentUnreadable: 'The current record cannot be read, so changes made after submission are not marked.',
    snapshotChildCurrent: 'Current rows: the submission does not keep child rows.',
    snapshotNoFieldAccess: "You don't have access to this object's fields; ask an administrator.",
    snapshotWithheld: 'The submitted values are temporarily unavailable; try again later.',
    progressTitle: 'Approval progress',
    attachmentsTitle: 'Attachments',
    attachmentChip: 'Attachment',
    attachmentOpenFailed: 'Could not open the attachment — please try again',
    approveOneTitle: 'Approve "{{title}}"?',
    approveOneBody: 'This approves the request with your identity. To add a comment or attachment, open the request instead.',
    flowOrigin: 'Flow-initiated',
    submittedByYou: 'You submitted this',
    // The approver band's status line and menu on a record under approval
    // (objectstack#34361): the task, the step number on the served route,
    // the submitter by name, and the menu holding every non-decision lever.
    awaitingYourDecision: 'Awaiting your approval',
    stepNumber: 'Step {{n}}',
    submittedByName: 'Submitted by {{name}}',
    moreDecisionActions: 'More approval actions',
    sortBy: 'Sort',
    sortRecent: 'Newest first',
    sortOldest: 'Oldest first',
    sortAmount: 'Amount (high→low)',
    quickPhrase1: 'Approved — meets requirements.',
    quickPhrase2: 'Approved with conditions — please monitor execution.',
    quickPhrase3: 'Please add supporting material and resubmit.',
    title: 'Approvals Inbox',
    subtitle: 'Review and act on approval requests.',
    refresh: 'Refresh',
    tabMyPending: 'My Pending',
    tabSubmitted: 'Submitted by me',
    tabAll: 'All',
    searchPlaceholder: 'Search record, process, requester…',
    clearSearch: 'Clear search',
    statusFilter: 'Status',
    allStatuses: 'All statuses',
    processFilter: 'Process',
    allProcesses: 'All processes',
    objectFilter: 'Object',
    allObjects: 'All objects',
    filterCount: '{{shown}} of {{total}}',
    selected: 'selected',
    actionableCount: '({{count}} actionable)',
    actionableCount_one: '({{count}} actionable)',
    actionableCount_other: '({{count}} actionable)',
    selectAll: 'Select all',
    selectRow: 'Select request',
    colRequest: 'Request',
    colRecord: 'Record',
    colRequester: 'Requester',
    colStatus: 'Status',
    colWaiting: 'Submitted',
    colActions: 'Actions',
    statusPending: 'Pending',
    statusApproved: 'Approved',
    statusRejected: 'Rejected',
    statusRecalled: 'Recalled',
    statusReturned: 'Returned for revision',
    statusCancelled: 'Cancelled',
    sendBackBtn: 'Send back',
    sendBackTitle: 'Send this request back for revision?',
    sendBackBody: 'This round ends and the record unlocks so the requester can fix the data. When they resubmit, a fresh approval round opens for all approvers.',
    sendBackPlaceholder: 'What needs to be fixed before this can be approved?',
    sendBackSuccess: 'Sent back for revision — the requester can now edit and resubmit',
    sendBackAutoRejected: 'Revision limit reached — the request was auto-rejected',
    actRevise: 'Sent back for revision',
    actResubmit: 'Resubmitted',
    actRestore: 'Restored to the values before submission',
    actRestoreRefused: 'The values before submission were not put back',
    actRestoreUnchanged: 'No value was put back to before submission',
    actCancel: 'Approval request cancelled',
    actOooSubstitute: 'Routed to an out-of-office cover',
    restoreRefusedCauseApp: 'A rule or hook of the app refused the write',
    restoreRefusedCauseAppRule: 'Rule \'{{rule}}\' of the app refused the write',
    restoreRefusedCauseUnreadable: 'The record could not be read',
    restoreRefusedCauseKeptChanging: 'The record kept changing',
    restoreRefusedCauseUnguarded: 'A value could not be written safely',
    roundChip: 'Round {{n}}',
    returnedHint: 'An approver sent this back to you. The record is unlocked — fix the data, then resubmit to start a new approval round.',
    resubmitBtn: 'Resubmit',
    resubmitting: 'Resubmitting…',
    resubmitSuccess: 'Resubmitted — a new approval round has opened',
    resubmitPlaceholder: 'What did you change?',
    editRecordBtn: 'Edit record',
    abandonTitle: 'Abandon this revision?',
    abandonBody: 'This withdraws the request instead of resubmitting it. The approval ends here.',
    emptyTitle: 'No requests',
    emptyPending: "You're all caught up — nothing is waiting on you.",
    emptyOther: 'Nothing here yet.',
    emptyViewAll: 'Browse all requests',
    waitingOnOthers: '{{count}} requests are waiting on other approvers',
    waitingOnOthers_one: '{{count}} request is waiting on other approvers',
    waitingOnOthers_other: '{{count}} requests are waiting on other approvers',
    noMatches: 'No matches for current filters.',
    keyboardHint: 'Keyboard: j/k move · Enter open · x select · a approve · r reject',
    drawerTitle: 'Approval Request',
    submittedAgo: 'Submitted {{when}}',
    completedAt: 'Completed {{when}}',
    waitingOn: 'Waiting on',
    adminRescueNotice: "No approver this step names could be found, so the request went to the organization's administrators. The activity below says why.",
    adminRescueHint: "Give the step its approvers (a holder for a position, for one) so later requests reach them, and hand this one to the right person with Reassign.",
    noApproverNotice: "No one can approve this request yet.",
    noApproverAsk: "Ask an administrator of your organization to reassign it to someone who can approve it.",
    noApproverHandOn: "Hand it to someone who can approve it with Reassign. If no member can, add one to the organization first.",
    approverNameSeparator: ', ',
    approverUnstaffed: '{{seat}} (no current holder)',
    history: 'Activity',
    noActions: 'No actions yet.',
    actSubmit: 'Submitted',
    actApprove: 'Approved',
    actReject: 'Rejected',
    actRecall: 'Recalled',
    overrideActionLabel: 'Override {{action}}',
    overrideNotice: 'You hold no approver slot on this step. Continuing uses your admin override: it finalises the step immediately, bypassing any approver who has not acted. The decision is recorded as an admin override.',
    overrideNoticeWho: 'You hold no approver slot on this step. Continuing uses your admin override: it finalises the step immediately and bypasses the approvers who have not acted — {{who}}. The decision is recorded as an admin override.',
    overrideReassignNotice: 'You hold no approver slot on this step. Continuing uses your admin override: the step moves to the new approver you pick, replacing any approver who has not acted. The request stays pending and waits on the new approver. The reassignment is recorded as an admin override.',
    overrideReassignNoticeWho: 'You hold no approver slot on this step. Continuing uses your admin override: the step moves to the new approver you pick, replacing the approvers who have not acted — {{who}}. The request stays pending and waits on the new approver. The reassignment is recorded as an admin override.',
    overrideRecallNotice: 'You did not submit this request. Continuing uses your admin override: the request is withdrawn, any approver who has not acted can no longer act on it, and the record is unlocked.',
    overrideRecallNoticeWho: 'You did not submit this request. Continuing uses your admin override: the request is withdrawn, the record is unlocked, and the approvers who have not acted can no longer act on it — {{who}}.',
    viaOverrideChip: 'Admin override',
    viaOverrideHint: 'The actor held no approver slot on this step — admitted by the admin-override path.',
    overrideActor: 'Act as another identity (admin)',
    actor: 'Actor',
    auto: 'Auto',
    overrideHint: 'e.g. role:sales_manager. Leave blank to use the auto-detected identity.',
    comment: 'Comment',
    approve: 'Approve',
    approving: 'Approving…',
    reject: 'Reject',
    rejecting: 'Rejecting…',
    recall: 'Recall',
    recalling: 'Recalling…',
    cancel: 'Cancel',
    clear: 'Clear',
    approveN: 'Approve {{count}}',
    rejectN: 'Reject {{count}}',
    bulkApproveTitle: 'Approve {{count}} requests?',
    bulkApproveTitle_one: 'Approve {{count}} request?',
    bulkApproveTitle_other: 'Approve {{count}} requests?',
    bulkApproveBody: 'Each request is approved with your identity and its flow continues down the approve branch.',
    bulkRejectTitle: 'Reject {{count}} requests?',
    bulkRejectTitle_one: 'Reject {{count}} request?',
    bulkRejectTitle_other: 'Reject {{count}} requests?',
    bulkRejectBody: 'This rejects the selected requests and notifies their submitters.',
    bulkApproved: 'Approved {{count}} requests',
    bulkApproved_one: 'Approved {{count}} request',
    bulkApproved_other: 'Approved {{count}} requests',
    bulkRejected: 'Rejected {{count}} requests',
    bulkRejected_one: 'Rejected {{count}} request',
    bulkRejected_other: 'Rejected {{count}} requests',
    bulkPartialSummary: '{{ok}} succeeded, {{fail}} failed',
    bulkFailureLine: '{{title}}: {{reason}}',
    bulkFailuresShowAll: 'Show all ({{n}})',
    bulkFailuresTitle: 'Not decided: {{n}}',
    bulkFailuresBody: 'These requests were left as they were. Each one says why.',
    close: 'Close',
    rejectOneTitle: 'Reject "{{title}}"?',
    rejectOneBody: 'This rejects the request and notifies the submitter.',
    rejectTitle: 'Reject this request?',
    rejectBody: 'This marks the request as rejected and notifies the submitter.',
    recallTitle: 'Recall this request?',
    recallBody: 'This withdraws your request. Approvers can no longer act on it, and the record is unlocked.',
    inlineApproved: 'Approved "{{title}}"',
    inlineRejected: 'Rejected "{{title}}"',
    approvedFinal: 'Approved',
    approvedWaiting: 'Approved — waiting on the remaining approvers',
    rejectedToast: 'Rejected',
    recalledToast: 'Request recalled',
    whyDisabled: 'Only the assigned approvers can act on this request. It is waiting on: {{who}}.',
    whyDisabledSubmitter: 'You submitted this request, so you can recall it — but only the assigned approvers can approve or reject.',
    noActor: 'Cannot determine the acting identity',
    actionFailed: 'Action failed',
    loadFailed: 'Failed to load request',
    recallUnavailable: 'Recall is not available on this deployment.',
    requestGone: 'This request no longer exists. Refresh the list.',
    notAllowed: 'You are not allowed to perform this action.',
    alreadyDecided: 'This request was already decided. Refresh the list.',
    justNow: 'just now',
    minutesAgo: '{{count}}m ago',
    minutesAgo_one: '{{count}}m ago',
    minutesAgo_other: '{{count}}m ago',
    hoursAgo: '{{count}}h ago',
    hoursAgo_one: '{{count}}h ago',
    hoursAgo_other: '{{count}}h ago',
    daysAgo: '{{count}}d ago',
    daysAgo_one: '{{count}}d ago',
    daysAgo_other: '{{count}}d ago',
  },
  filterBuilder: {
    currency: 'Currency',
    currencyNeedsAnd: 'A currency amount is compared within the chosen currency only when every condition must match (AND).',
    compareWithValue: 'Compare with a value',
    and: 'AND',
    or: 'OR',
    clearAll: 'Clear all',
    selectField: 'Select field',
    operator: 'Operator',
    selectValue: 'Select value',
    value: 'Value',
    addFilter: 'Add filter',
    removeCondition: 'Remove condition',
    trueLabel: 'True',
    falseLabel: 'False',
    noResults: 'No results',
    searchField: 'Search {{label}}…',
    enterId: 'Enter {{label}} id',
    addValue: 'Type a value, press Enter',
    removeValue: 'Remove {{value}}',
    rangeStart: 'From',
    rangeEnd: 'To',
    operators: {
      equals: 'Equals',
      not_equals: 'Does not equal',
      contains: 'Contains',
      icontains: 'Contains (ignore case)',
      not_contains: 'Does not contain',
      is_empty: 'Is empty',
      is_not_empty: 'Is not empty',
      greater_than: 'Greater than',
      less_than: 'Less than',
      greater_than_or_equal: 'Greater than or equal',
      less_than_or_equal: 'Less than or equal',
      before: 'Before',
      after: 'After',
      between: 'Between',
      in: 'In',
      not_in: 'Not in',
      starts_with: 'Starts with',
      ends_with: 'Ends with',
      is_null: 'Is null',
      is_not_null: 'Is not null',
      exists: 'Is set',
      notExists: 'Is not set',
    },
    emptyCheckHint: {
      text: '"{{isEmpty}}" also matches blank text; "{{isNull}}" matches only a missing value.',
      list: '"{{isEmpty}}" also matches an empty list; "{{isNull}}" matches only a missing value.',
    },
  },
  listConditions: {
    phone: {
      toolbar: 'List tools',
      sortCount: 'Sort, {{count}} levels',
      sortCount_one: 'Sort, {{count}} level',
      sortCount_other: 'Sort, {{count}} levels',
      filterCount: 'Filter, {{count}} in use',
      filterCount_one: 'Filter, {{count}} in use',
      filterCount_other: 'Filter, {{count}} in use',
      back: 'Back',
      discard: 'Discard changes',
      close: 'Close',
      apply: 'Apply',
      advancedNotice: 'This view uses an advanced filter. Change it on a computer.',
      filterEmpty: 'No filter yet. Add one to show only the records that match.',
      itemOptions: 'Options for {{label}}',
      edit: 'Edit',
      remove: 'Remove',
    },
    fieldList: {
      search: 'Search fields',
      shown: 'In this view',
      hidden: 'Hidden fields',
      empty: 'No field matches',
      addable: 'Not in the view yet',
      related: 'Fields of related records',
      openRelated: 'Fields of {{label}}',
      relatedLoading: 'Loading fields…',
      add: 'Add {{label}}',
      show: 'Show {{label}}',
      hide: 'Hide {{label}}',
      move: 'Move {{label}}',
      moveHint: 'Drag, or press the up and down arrow keys, to change the order',
    },
    filter: {
      advanced: 'Advanced filter',
      back: 'Back to fields',
      operator: 'Condition',
      searchOptions: 'Search options',
      noOptions: 'No options',
      textPlaceholder: 'Type to filter',
      numberPlaceholder: 'Enter a number',
      from: 'From',
      to: 'To',
      yes: 'Yes',
      no: 'No',
      customRange: 'Custom range',
    },
    operators: {
      in: 'is any of',
      not_in: 'is none of',
      is_empty: 'is empty',
      is_not_empty: 'is not empty',
      contains: 'contains',
      not_contains: 'does not contain',
      equals: 'equals',
      starts_with: 'starts with',
      greater_than_or_equal: '≥',
      less_than_or_equal: '≤',
      between: 'between',
      before: 'before',
      after: 'after',
    },
    related: {
      leavesOutEmpty: 'Records with no {{lookup}} are left out.',
      onlyEmpty: 'Show only records with no {{lookup}}',
      gone: 'Field not available',
      goneValue: 'not applied',
      goneHint: 'This field is not available, so the list leaves this condition out. You can remove it.',
    },
    sort: {
      advanced: 'All sort levels',
      direction: 'Direction',
      ascending: 'Ascending',
      descending: 'Descending',
      time_asc: 'Oldest → Newest',
      time_desc: 'Newest → Oldest',
      size_asc: 'Low → High',
      size_desc: 'High → Low',
      alphabet_asc: 'A → Z',
      alphabet_desc: 'Z → A',
    },
    chips: {
      region: 'Sort and filter conditions',
      pattern: '{{field}}: {{value}}',
      listJoiner: ', ',
      or: ' or ',
      addFilter: 'Add filter',
      sort: 'Sort',
      filter: 'Filter',
      sortedBy: 'Sorted by {{field}}',
      reset: 'Reset',
      resetHint: 'Back to the view as saved',
      discard: 'Discard',
      discardHint: 'Back to the default sort and filter',
      remove: 'Remove {{label}}',
      toggleSort: 'Reverse {{label}}',
      dragSort: 'Drag to change the sort priority',
      viewOwn: 'Part of this view; it cannot be removed here',
      viewFilter: 'View filter',
      relationPath: '{{lookup}} › {{field}}',
    },
  },
  sortBuilder: {
    sortBy: 'Sort by',
    thenBy: 'Then by',
    selectField: 'Select field',
    ascending: 'A → Z',
    descending: 'Z → A',
    oldestFirst: 'Oldest → Newest',
    newestFirst: 'Newest → Oldest',
    addSort: 'Add sort',
    removeSort: 'Remove sort',
    reorder: 'Drag to reorder',
    levelOptions: 'Options for {{label}}',
    changeField: 'Change field',
  },
  // `@object-ui/collaboration` — the comment thread's copy (objectstack#5506,
  // objectui#3424). The package used to carry every one of these as an English
  // literal, so a zh session read a Chinese console with an English comment
  // thread inside it. `COLLAB_DEFAULT_TRANSLATIONS` in that package mirrors
  // this namespace verbatim as its no-provider fallback; keep the two in step.
  //
  // The generic action words (Save / Cancel / Edit / Delete) are NOT repeated
  // here — the thread reads them from `common`.
  collaboration: {
    // Thread header. An i18next count family (objectui#11445): the component
    // passes `count` and i18next picks the slot each pack's CLDR rules select.
    commentCount: '{{count}} comments',
    commentCount_one: '{{count}} comment',
    commentCount_other: '{{count}} comments',
    // Appended to the count, separator included, so a translator owns the
    // whole phrase rather than inheriting an English-shaped ` · ` glue.
    resolvedSuffix: ' · Resolved',
    sortComments: 'Sort comments',
    sortOldest: 'Oldest',
    sortNewest: 'Newest',
    resolve: 'Resolve',
    reopen: 'Reopen',
    // Relative comment age. Word-level entries only — the component keeps its
    // existing minute/hour/day buckets and no date library was introduced.
    justNow: 'just now',
    minutesAgo: '{{count}}m ago',
    minutesAgo_one: '{{count}}m ago',
    minutesAgo_other: '{{count}}m ago',
    hoursAgo: '{{count}}h ago',
    hoursAgo_one: '{{count}}h ago',
    hoursAgo_other: '{{count}}h ago',
    daysAgo: '{{count}}d ago',
    daysAgo_one: '{{count}}d ago',
    daysAgo_other: '{{count}}d ago',
    edited: '(edited)',
    // Reaction-chip tooltip. A DEDICATED pair rather than `detail.reactionCount`:
    // that one interpolates `{{emoji}}`, and here the emoji is the chip's
    // visible label with nothing to hand the placeholder.
    reactionCount: '{{count}} reactions',
    reactionCount_one: '{{count}} reaction',
    reactionCount_other: '{{count}} reactions',
    addThumbsUp: 'Add thumbs up',
    reply: 'Reply',
    // Accessible names for the three emoji-only controls (objectui#3441).
    // A `button`'s accessible name is computed from its CONTENT before `title`
    // is ever consulted, so '👍' / '❤️' / '✕' named themselves — these keys are
    // wired as `aria-label`, which overrides content.
    //
    // `reactThumbsUp` stays distinct from `addThumbsUp` above even though both
    // dispatch the same reaction today: that one names the reaction-bar `+`
    // picker, and the two render side by side on a comment that already has
    // reactions.
    reactThumbsUp: 'React with thumbs up',
    reactHeart: 'React with heart',
    // Not `common.cancel`: an accessible name has to say what is cancelled.
    // Only the reply TARGET is dropped — the composer keeps whatever was typed.
    cancelReply: 'Cancel reply',
    replyingTo: 'Replying to {{name}}…',
    // The no-author-found half of the reply banner, as a whole sentence:
    // languages that inflect around the addressee cannot build it by
    // substituting a noun into the `{{name}}` form.
    replyingToComment: 'Replying to comment…',
    commentPlaceholder: 'Add a comment… (use @ to mention)',
    send: 'Send',
    // Presence avatar stack (objectui#3440). `presentUserCount*` is the avatar
    // group's `aria-label` — with only images and initials inside, that label
    // IS the control for a screen reader. Count families, like `commentCount`
    // above.
    presentUserCount: '{{count}} users present',
    presentUserCount_one: '{{count}} user present',
    presentUserCount_other: '{{count}} users present',
    moreUserCount: '{{count}} more users',
    moreUserCount_one: '{{count}} more user',
    moreUserCount_other: '{{count}} more users',
    // Avatar tooltip. The parentheses are part of the translation, spacing
    // included, so the CJK packs can drop the space English puts before `(`.
    userStatusTitle: '{{name}} ({{status}})',
    // Display copy for the `PresenceUser['status']` enum. The enum value
    // itself stays raw data — it is translated at the render exit only, and a
    // status outside the union falls back to the raw string.
    statusActive: 'active',
    statusIdle: 'idle',
    statusAway: 'away',
  },
  // Multi-step form (plugin-form's WizardForm). `{{fields}}` is a
  // comma-joined, already-truncated label list built at the call site.
  wizard: {
    missingRequired: 'Please complete the required fields: {{fields}}',
    // The wizard's footer and step chrome (objectui#10999). The generic verbs
    // it shows come from `common.cancel`, `common.next`, `form.create`,
    // `form.update` and `form.stepOf`; these five are the wizard's own.
    // The Previous-step button. Not `common.back`: some packs say a wizard's
    // step back with a different word from a page's back (zh reads "previous
    // step" here and "return" for `common.back`), and the wizard spelling is
    // the one `grid.import.back` and `grid.bulk.back` already use.
    back: 'Back',
    // The final button while the record is being written.
    submitting: 'Submitting…',
    // The step indicator's label for a step that declares no `label`.
    // `{{n}}` is the 1-based step number.
    stepFallback: 'Step {{n}}',
    // The step indicator's `aria-label` — what a screen reader calls the list
    // of steps.
    progressLabel: 'Progress',
    // Shown in place of the fields on a step that has none (a final review
    // step is the usual case).
    emptyStep: 'No fields configured for this step',
  },
  // The screen-flow runner dialog (`app-shell/views/FlowRunner`) — the modal a
  // `type: 'flow'` action opens when its run pauses at a `screen` node.
  //
  // What is deliberately NOT here: the sentence a refused resume shows. That is
  // the ADR-0112 envelope's own `error.message`, prose the automation engine
  // composed for a human ("Node 'create_quote' failed: … at most 2 decimal
  // places"), so it has no fixed catalogue to key against and is passed through
  // untranslated — the same division `appManagement` states above. The runner
  // borrows `common.{loading,cancel,close,submit}` for its chrome and
  // `validation.required` for the pre-submit check, drawn under each missing
  // field — the same message the record form draws there.
  flowRunner: {
    // Fallback dialog title, used only when the `screen` node declares none.
    title: 'Input',
    submitting: 'Submitting…',
    noDataSource: 'This step renders an object form but no data source is available.',
    // The submit label of an `object-form` step: it saves a record AND advances
    // the run, so it is not the plain `common.submit`.
    saveAndContinue: 'Save & Continue',
    // A multi-screen wizard advanced to the next step (not the end of the run).
    nextStep: 'Saved — next step',
    // Terminal success, used only when the flow declares no `successMessage`
    // of its own.
    completed: 'Flow "{{flow}}" completed',
    // The run paused with no screen to answer (a timer, a signal, an approval):
    // it is not completed, and no time or cause is promised (objectstack#44726).
    waiting: 'Flow "{{flow}}" is not finished yet. It is waiting, and will continue when the wait is over.',
    // A resume whose answer was lost had already gone through: the dialog now
    // shows the step the run waits on (objectstack#36831).
    alreadySubmitted: 'Your previous submission went through. The flow has moved on to this step.',
    // ...or the run waits on no screen any more, so Submit is withdrawn.
    noLongerWaiting: 'This step may already have been processed. Close this dialog and check the record before trying again.',
    // The run was restored and went on with the answers it already had (objectstack#45784).
    answerNotUsed: 'The flow went on, but what you entered here was not used.',
    // Beside the run's own toast: a step that creates a list of records was
    // refused some of them (objectstack#46716), then why.
    recordsNotCreated: 'Records not created: {{refused}} of {{total}}',
    firstRefusedRecord: 'The first one: {{reason}}',
    // An `object-form` step's record was saved, and the person cannot read it
    // (objectstack#43185): the run stays on this step, and Save is withdrawn.
    savedRecordHidden: "Your record was saved, but you don't have access to it, so this flow can't continue. Contact your administrator.",
    // The engine refused this step's values (objectstack#37526): the banner,
    // beside a message under each field it names. The engine's own sentence
    // names API field names and is never shown.
    invalidScreenInput: "Some values on this step weren't accepted. Check them and try again.",
    // Under a field the engine refused for a reason other than `required` or a
    // declared bound (a wrong value type, a value the field takes none of).
    fieldNotAccepted: "{{field}}: this value isn't accepted",
  },
  // Console › System › Applications (objectui#4307). The page's OWN chrome —
  // headings, controls, badges and the frames of its toasts.
  //
  // What is deliberately NOT here: the server's refusal text. Each failure
  // toast is a template with a `{{reason}}` hole, and what fills that hole is
  // whatever `PUT/DELETE /api/v1/meta/app/:name` answered (`forbidden:
  // manage_metadata required`, a 5xx body, an offline message), passed through
  // untranslated. The server does not promise a fixed catalogue of sentences,
  // so there is nothing here for those to key against — see PR #4300 and the
  // page's own header.
  appManagement: {
    title: 'Applications',
    subtitle: 'Manage all configured applications',
    newApp: 'New App',
    // `searchLabel` is the input's sr-only `<label>`; `searchPlaceholder` is
    // what a sighted user reads. Both, because a placeholder is not a label.
    searchLabel: 'Search apps',
    searchPlaceholder: 'Search apps…',
    selectedCount: '{{n}} selected',
    // The two bulk buttons. Bare verbs — the selection badge beside them is
    // what says how many rows they act on.
    bulkEnable: 'Enable',
    bulkDisable: 'Disable',
    selectAll: 'Select all ({{n}})',
    empty: 'No apps found.',
    defaultBadge: 'Default',
    active: 'Active',
    inactive: 'Inactive',
    // Row controls. Each is a pair: the `title` tooltip names the ACTION, the
    // `aria-label` names the action AND its target, because a screen reader
    // reaching an icon button has no row context to borrow from.
    selectApp: 'Select {{name}}',
    openApp: 'Open app',
    openAppNamed: 'Open {{name}}',
    editApp: 'Edit app',
    editAppNamed: 'Edit {{name}}',
    enableApp: 'Enable app',
    disableApp: 'Disable app',
    enableAppNamed: 'Enable {{name}}',
    disableAppNamed: 'Disable {{name}}',
    setDefault: 'Set as default',
    setDefaultNamed: 'Set {{name}} as default',
    // The disabled star's reason (its tooltip and accessible description)
    // when the app already is the default.
    alreadyDefault: 'Already the default app',
    deleteApp: 'Delete app',
    deleteAppNamed: 'Delete {{name}}',
    // Delete is a two-click control: the first click arms it and the label
    // becomes the confirmation prompt.
    confirmDelete: 'Click again to confirm delete',
    confirmDeleteNamed: 'Confirm delete {{name}}',
    toast: {
      noClient: 'Cannot reach the metadata service',
      // What `reason()` says when the failure carried no message at all. The
      // ONE localized part of an otherwise verbatim server string.
      unknownError: 'unknown error',
      appEnabled: '{{name}} enabled',
      appDisabled: '{{name}} disabled',
      toggleFailed: 'Failed to toggle app status: {{reason}}',
      setDefaultDone: '{{name}} set as default',
      setDefaultFailed: 'Failed to set default app: {{reason}}',
      restoreDefaultFailed: 'Could not restore {{name}} as the default app, so it is no longer the default: {{reason}}',
      appDeleted: '{{name}} deleted',
      deleteFailed: 'Failed to delete app: {{reason}}',
      // A `reset: false` answer: no customization row existed, so nothing was
      // removed. `{{reason}}` is the server's own sentence, passed through raw.
      nothingToDelete: 'Nothing to delete for {{name}}: {{reason}}',
      // `{{reason}}` above when that answer carried no sentence of its own.
      alreadyAtDefault: 'it is already at its package default',
      // The reason for an app its package keeps closed (`NOT_OVERRIDABLE`).
      fromPackage: '{{name}} comes with a package and can’t be changed here',
      // `{{n}}` is the count that actually LANDED, not the selection size — a
      // bulk toggle is N independent writes with no transaction behind them.
      bulkEnabled: '{{n}} apps enabled',
      bulkDisabled: '{{n}} apps disabled',
      bulkFailed: 'Failed for {{n}}: {{details}}',
      // One entry of `{{details}}`. The bracket pair and the space before it
      // are part of the translation, so the CJK packs can set their own — the
      // same reason `detail.userStatusTitle` is keyed rather than composed.
      bulkFailureEntry: '{{name}} ({{reason}})',
      // Separator between those entries. Per-locale because list punctuation
      // is a locale property, not a code constant — `validation.
      // formInvalidJoiner` is the same key for the same past defect.
      bulkFailureJoiner: '; ',
      bulkOperationFailed: 'Bulk operation failed: {{reason}}',
    },
  },
  // objectui#6301 — Setup › Packaged actions (ADR-0126 §7.4, §8 item 2): the
  // operational surface for the actions an installed package ships. Authoring
  // stays in Studio, so this group has no editing vocabulary at all; it is
  // on/off and the states that produces. The flows half of the page (its list
  // and its clone dialog) retired into Studio's Automations pillar (ADR-0146
  // D11), and its keys left every pack with it.
  //
  // ⛔ No drift or ancestry wording anywhere in this group (ADR-0126 §9). There
  // is deliberately no "customized", no "based on v3", no "out of date" — the
  // platform does not track that lineage, and a translatable string for it is
  // the cheapest way for the surface to grow one.
  //
  // ⛔ Server refusals are NOT in this group either. They arrive as
  // server-authored prose and are rendered verbatim; the `*Failed*` keys below
  // are the last-resort fallbacks for a response that carried no message at all.
  packagedAutomation: {
    refresh: 'Refresh',
    actionsHeading: 'Packaged actions',
    colActivation: 'Activation',
    on: 'On',
    off: 'Off',
    cancel: 'Cancel',
    // Two keys per action, not one: the response arm has an HTTP status to
    // name and the transport-exception arm does not, and a single key cannot
    // carry a hole only half its call sites can fill.
    toggleFailedHttp: 'Could not change activation (HTTP {{status}}).',
    toggleFailed: 'Could not change activation.',

    // ── Packaged ACTIONS section (ADR-0126 §8 item 2, ruling 3) ────────────
    // ⛔ No clone key here on purpose: the action-clone half is unchartered,
    // and a string is the cheapest way for an unchartered surface to appear.
    actionsSubtitle:
      'Actions shipped by installed packages. Turn one off for this deployment and it stops running everywhere it is offered. Authoring your own action alongside it stays open in App Studio.',
    colAction: 'Action',
    colObject: 'Object',
    // The object is part of the accessible name because it is part of the
    // identity — two objects may declare the same action name.
    actionToggleLabel: 'Activation for {{label}} on {{object}}',
    actionsEmptyTitle: 'No packaged actions',
    actionsEmptyBody:
      'No installed package declares an action on this deployment. Actions you author yourself live in App Studio.',
    actionsLoadFailed: 'Could not load packaged actions.',
    // The toast after a switch the server accepted, and
    // the confirm a packaged action's switch-off asks first (objectstack#27521).
    switchedOn: '"{{label}}" is switched on.',
    switchedOff: '"{{label}}" is switched off for this deployment.',
    actionOffTitle: 'Switch "{{label}}" off?',
    actionOffBody: 'It stops running everywhere it is offered on this deployment, for every user, until it is switched on again.',
    actionOffConfirm: 'Switch off',
  },
  // Setup → People & organization: Position Members and Permission Set
  // Grants (ADR-0146 D7; renamed with their Setup entries, #39204 / #40782).
  setupAssignments: {
    positionsTitle: 'Position Members',
    positionsSubtitle: 'Pick a position to see who holds it, and add or remove holders. What a position grants is defined on the position itself.',
    positionsList: 'Positions',
    positionsFilter: 'Filter positions',
    positionsEmptyTitle: 'No positions',
    positionsEmptyBody: 'No position is defined in this system yet.',
    positionsPick: 'Pick a position to see its holders.',
    positionsLoadFailed: 'Could not read the positions.',
    setsTitle: 'Permission Set Grants',
    setsSubtitle: 'Pick a permission set to see who holds it, directly or through a position, and assign or unassign users. What a set grants is defined on the set itself.',
    setsList: 'Permission sets',
    setsFilter: 'Filter permission sets',
    setsEmptyTitle: 'No permission sets',
    setsEmptyBody: 'No permission set is defined in this system yet.',
    setsPick: 'Pick a permission set to see its users.',
    setsLoadFailed: 'Could not read the permission sets.',
    // objectstack#32537 — a permission set more than one package holds is listed once per holder.
    setsHolderPackage: 'Package {{package}}',
    setsHolderEnvironment: 'This system’s own set',
    noMatch: 'Nothing matches the filter.',
    notFound: '"{{name}}" is not in this list.',
    retry: 'Try again',
    refresh: 'Refresh',
    // objectstack#39833 — PositionHoldersSection on a position's Setup page:
    // who holds the position, and adding or removing them.
    holders: {
      title: 'Position holders',
      add: 'Add holder',
      remove: 'Remove',
      empty: 'Nobody holds this position yet.',
      pickTitle: 'Select organization members to assign this position to (people who already hold it are not listed)',
      nameColumn: 'Name',
      emailColumn: 'Email',
      noMembers: 'This organization has no members to assign yet.',
      allMembersHold: 'Every member of this organization already holds this position.',
      membersFailed: 'Could not read the members of this organization.',
      removeTitle: 'Remove {{name}} from this position?',
      removeBody: '{{name}} will no longer hold this position or the permission sets it distributes. You can add them again later.',
      addFailed: 'Failed to assign. Please try again.',
      removeFailed: 'Failed to remove. Please try again.',
      loadFailed: 'Could not read the holders of this position.',
    },
  },
  element: {
    // objectui#10951 — `element:number` authored with an aggregate and no
    // `dataSource.object` (objectui#11880: the flat `object` is not read). Kept
    // terse: this pack is eager, and the console closure budget weighs it.
    number: {
      noObject: 'No object named: set dataSource.object.',
      // objectui#12910 — the title of the panel this block draws when its
      // `dataSource.view` names nothing.
      sourceUnresolved: 'This metric’s data source could not be resolved',
    },
    // objectui#12910 — `element:image` with no `src`.
    image: {
      noSource: 'No image source',
    },
    // objectui#12910 — `element:record_picker`'s panel title, same case.
    recordPicker: {
      sourceUnresolved: 'This record picker’s data source could not be resolved',
    },
    // objectui#12920 — the same panel title for every other data-bound block,
    // one key per block kind. `element:number` above also titles the
    // dashboard's `object-metric`; `component` is the @object-ui/react
    // panel's own default, for a block that passes no title.
    calendar: {
      sourceUnresolved: 'This calendar’s data source could not be resolved',
    },
    chart: {
      sourceUnresolved: 'This chart’s data source could not be resolved',
    },
    pivotTable: {
      sourceUnresolved: 'This pivot table’s data source could not be resolved',
    },
    detailView: {
      sourceUnresolved: 'This detail view’s data source could not be resolved',
    },
    relatedList: {
      sourceUnresolved: 'This related list’s data source could not be resolved',
      // The panel drawn when the list's `parentDataSource` read fails.
      parentUnreadable: 'This related list’s parent record could not be read',
      // The loud absence drawn when the list's `parentDataSource` answers no row (objectstack#40179).
      parentAbsent: 'No “{{object}}” record matches this related list’s parent binding, so there is no parent record to list related records for.',
    },
    form: {
      sourceUnresolved: 'This form’s data source could not be resolved',
    },
    lineItems: {
      sourceUnresolved: 'This line-items panel’s data source could not be resolved',
    },
    gantt: {
      sourceUnresolved: 'This gantt chart’s data source could not be resolved',
    },
    grid: {
      sourceUnresolved: 'This grid’s data source could not be resolved',
    },
    board: {
      sourceUnresolved: 'This board’s data source could not be resolved',
    },
    listView: {
      sourceUnresolved: 'This list view’s data source could not be resolved',
    },
    map: {
      sourceUnresolved: 'This map’s data source could not be resolved',
      // objectstack#25889 — the map view's own notices. The three style
      // failures (the view's own style, the deployment's default style —
      // objectstack#26163 — and the public default) fill `{{reason}}` with
      // MapLibre's message, or `styleFailedUnknownReason` when it gave none; the excluded count reads "Label: N" so no key needs
      // a plural family.
      invalidCoordinatesExcluded: 'Records excluded from the map for missing or invalid coordinates: {{excluded}}',
      styleFailedConfigured: 'Map failed to load ({{reason}}). The records are listed below; check the map style URL set on this view.',
      styleFailedDefault: 'Map failed to load ({{reason}}). The records are listed below; the public default map tiles could not be loaded here, so ask your administrator to set a map style for this view.',
      styleFailedDeployment: 'Map failed to load ({{reason}}). The records are listed below; the default map style set for this deployment could not be loaded here, so ask your administrator to check it.',
      styleFailedUnknownReason: 'the map style or tiles could not be loaded',
      webgl2Unavailable: 'Map failed to load (this browser does not provide WebGL2, which the map needs). The records are listed below; turn on hardware acceleration or use a browser with WebGL2 to see the map.',
      retry: 'Try the map again',
      listLabel: 'Locations',
      listEmpty: 'No locations to list.',
      // objectstack#44828 — the map's other words: MapLibre's own (`canvasLabel`,
      // `closePopup`, `resetBearing`, `toggleAttribution`) go in through its
      // `locale` option.
      loading: 'Loading map…',
      searchPlaceholder: 'Search locations…',
      showMyLocation: 'Show my location',
      yourLocation: 'Your location',
      geolocationUnavailable: 'Geolocation is not available in this browser.',
      locationFailed: 'Unable to retrieve location.',
      detailsTitle: 'Location Details',
      detailsLabel: 'Location details',
      closeDetails: 'Close details',
      untitledMarker: 'Marker',
      clusterCount: '{{count}} markers',
      clusterCount_one: '{{count}} marker',
      clusterCount_other: '{{count}} markers',
      canvasLabel: 'Map',
      closePopup: 'Close popup',
      resetBearing: 'Drag to rotate map, click to reset north',
      toggleAttribution: 'Toggle attribution',
    },
    timeline: {
      sourceUnresolved: 'This timeline’s data source could not be resolved',
    },
    component: {
      sourceUnresolved: 'This component’s data source could not be resolved',
      // The panel drawn when a block resolved no adapter at all.
      noDataSource: 'No data source resolved',
      // objectui#12197 — the two titles of a page element's API binding
      // (`dataSource: { provider: 'api', … }`): refused by the spec's schema,
      // or read and failed.
      apiRefused: 'This component’s API data source is refused',
      apiUnreadable: 'This component’s API data source could not be read',
      // objectstack#45350 — what the person reads under `apiUnreadable`, by why the
      // read failed, when the server marked no sentence for them.
      apiUnauthorized: 'Your session has expired or you are signed out. Sign in again to view this data.',
      apiForbidden: 'You don’t have permission to view this data.',
      apiNotFound: 'This data doesn’t exist, or you don’t have access to it.',
      apiUnreachable: 'This data can’t be reached right now. Check your connection and try again.',
      // objectstack#43572 — what the user of a published page reads where a
      // block of an unknown type stands.
      unavailable: 'This part of the page can’t be shown.',
      // objectstack#44828 — what the person who BUILDS the page reads there.
      // `{{type}}` and `{{suggestion}}` are drawn in bold.
      unknownType: 'Unknown component type: {{type}}',
      unknownTypeSuggestion: "Unknown component type: {{type}} — did you mean '{{suggestion}}'?",
      pluginLoadFailed: 'Failed to load plugin: {{message}}',
    },
    // objectui#12910 — `element:metadata_viewer` (the ```metadata doc fence).
    // A `{{name}}`-style slot that the renderer draws as a `<code>` chip is
    // filled with a private-use mark and split on, so each language places
    // the chip. Counts read as "Label: N" so no key needs a plural family.
    metadataViewer: {
      missingKey: 'Missing {{key}} for this view.',
      loading: 'Loading {{name}}…',
      loadFailed: 'Failed to load {{name}}: {{message}}',
      notFound: '{{name}} not found.',
      stateMachine: 'State machine',
      flow: 'Flow',
      permission: 'Permission',
      noStateMachine: 'No state machine on {{object}}.',
      noStateMachineNamed: 'No state machine named “{{name}}” on {{object}}.',
      lifecycle: 'Lifecycle of {{object}}',
      field: 'field {{field}}',
      initial: 'initial',
      final: 'final',
      steps: 'Steps: {{count}}',
      noSteps: 'No steps to show.',
      untitledStep: '(step)',
      hiddenSteps: 'Technical steps hidden: {{count}} · set {{setting}} to show all',
      objectAccess: 'Object access: {{count}}',
      noPermissions: 'No object permissions declared.',
      object: 'Object',
      unknownType: 'Unknown metadata view type. Expected {{a}}, {{b}} or {{c}}.',
      unknownTypeNamed: 'Unknown metadata view type “{{type}}”. Expected {{a}}, {{b}} or {{c}}.',
      condition: 'condition',
      otherwise: 'otherwise',
      conditionAnd: 'and',
      conditionOr: 'or',
      conditionMore: 'other conditions',
      runsWhen: 'Runs when {{condition}}',
    },
  },
  // `kind:'react'` page renderer's notices (`react-page.tsx`, #25916). A
  // `{{slot}}` is a `<code>` chip the renderer draws where the language put it.
  reactPage: {
    disabledTitle: 'React pages are disabled on this deployment',
    disabledBody: '{{kind}} pages execute author JavaScript directly in the application, so they are off unless the deployment turns them on. An operator whose page authors are trusted sets {{flag}} on the server (a host embedding the renderer calls {{call}}).',
    loadFailed: 'Failed to load the react runtime',
    sourceRequired: 'A {{kind}} page requires a non-empty {{source}}.',
    loading: 'Loading react runtime…',
    error: 'React page error',
  },
  // objectstack#40048 — a notification channel by its id, wherever one is
  // named to a person (the notification settings columns, the template
  // form's channel list). A channel with no row here shows its id.
  notificationChannels: {
    inbox: "In-app",
    email: "Email",
    sms: "SMS",
    push: "Push",
    slack: "Slack",
  },
} as const;

export default en;
export type TranslationKeys = typeof en;

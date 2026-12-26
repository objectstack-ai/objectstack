/**
 * English (en) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/en.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const en = { … }` and `export default en`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const en = {
  list: {
    newField: {
      entry: 'New field',
      forEveryone: 'For everyone',
      mark: 'Not saved',
      // Between the names of several new fields.
      separator: ', ',
      result: 'New field: {{fields}}',
      unsaved: 'Not saved: new field {{fields}}. Everyone sees it once you save.',
      unsavedOwn: 'Its column goes into your own view, {{view}}.',
      saved: 'Saved. Everyone now has the field {{fields}}.',
      savedOffRecordPage: 'Saved. Everyone now has the field {{fields}}. The record page has its own design: add the field there separately.',
      takenSince: 'The object now has a field named "{{name}}". Nothing was saved over it.',
      ownViewGone: 'Your view "{{view}}" no longer exists, so the column was not added to it.',
      name: 'Name',
      description: 'Description (optional)',
      descriptionPlaceholder: 'What belongs in this field',
      type: 'Type',
      options: 'Options',
      optionName: 'Option name',
      optionColor: 'Color of {{name}}',
      addOption: 'Add option',
      removeOption: 'Remove {{name}}',
      moveOption: 'Reorder {{name}}',
      add: 'Add',
      needsName: 'Enter a name.',
      needsOption: 'Add at least one option.',
      optionTwice: 'Two options are called "{{name}}".',
      exists: 'This list already shows a field called "{{name}}". Use another name.',
      existsHidden: 'There is already a field called "{{name}}". This list does not show it.',
      show: 'Show it in this list',
      systemName: 'Name in the system',
      systemNameHint: 'Use letters a to z, digits and _. It cannot be changed later.',
      systemNameTaken: 'The object already has a field with this system name.',
      moreTypes: 'Need a link to other records, or another type?',
      openSettings: 'Create it in the object settings',
      ownView: 'You have your own view open. Everyone gets the field; its column is added to your view.',
      checking: 'Checking whether this view can be changed…',
      objectNotWritable: 'This object\'s package cannot be changed, so no field can be created here.',
      objectPendingDraft: 'This object has unpublished changes in App Studio. Publish or discard them there, then create the field here.',
      types: {
        text: 'Text',
        textarea: 'Long text',
        number: 'Number',
        currency: 'Currency',
        percent: 'Percent',
        date: 'Date',
        datetime: 'Date and time',
        boolean: 'Checkbox',
        select: 'Single choice',
        multiselect: 'Multiple choice',
        user: 'Person',
        email: 'Email',
        phone: 'Phone',
        url: 'Link',
      },
      colors: {
        gray: 'Gray',
        red: 'Red',
        orange: 'Orange',
        yellow: 'Yellow',
        green: 'Green',
        blue: 'Blue',
        indigo: 'Indigo',
        purple: 'Purple',
        pink: 'Pink',
      },
    },
  },
};

export default en;

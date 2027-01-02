/**
 * English (en) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/en.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const en = { … }` and `export default en`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const en = {
  grid: {
    range: {
      stateTitle: 'Change {{fields}} on {{count}} records?',
      stateTitle_one: 'Change {{fields}} on {{count}} record?',
      stateTitle_other: 'Change {{fields}} on {{count}} records?',
      stateTo: '{{fields}} changes to {{to}}. Saving may trigger related automation. If you cancel, nothing changes.',
      stateEach: '{{fields}} changes to the pasted values. Saving may trigger related automation. If you cancel, nothing changes.',
      changed: '{{count}} records changed',
      changed_one: '{{count}} record changed',
      changed_other: '{{count}} records changed',
      changedSome: 'Records changed: {{count}}. Cells left as they were: {{left}}.',
      nothing: 'Nothing was changed',
      reasonCells: '{{reason}} (cells: {{count}})',
      reasonRecords: '{{reason}} (records: {{count}})',
      moreReasons: 'The other reasons are on the marked cells.',
      readOnlyColumns: 'Read-only columns, skipped: {{fields}}',
      outside: 'Copied cells that don\'t fit in the list were left out (rows: {{rows}}, columns: {{columns}})',
      view: 'View',
      changedMeanwhile: 'Someone else has just changed this record, so it was not overwritten.',
      notKnown: 'No answer came back for this record. Refresh the list to see whether it was saved.',
      keptByServer: 'The system kept the old value.',
      needsFields: 'Fill in {{fields}} first.',
      referenceText: 'Copy a cell from a list to paste here. A name alone can match several records.',
      takesNumber: 'This column takes a number, such as 2300.50.',
      takesPercent: 'This column takes a percent, such as 25%.',
      takesDate: 'This column takes a date with the year first, such as 2027-01-07.',
      takesDateTime: 'This column takes a date and time with the year first, such as 2027-01-07 09:30.',
      takesTime: 'This column takes a time, such as 09:30.',
      takesChoice: 'This column has no option with that name.',
      takesYesNo: 'This column takes yes or no.',
      undoneSome: 'Records undone: {{count}}. Not undone: {{left}}.',
      selectedMissing: '{{count}} of the {{total}} selected record(s) no longer exist, or you do not have access to them.',
      selectedMissing_one: '{{count}} of the {{total}} selected records no longer exists, or you do not have access to it.',
      selectedMissing_other: '{{count}} of the {{total}} selected records no longer exist, or you do not have access to them.',
      resultWaiting: ' \u00b7 Waiting {{count}}',
      waitingRecords: 'The flow is not finished for these records. It is waiting, and will continue when the wait is over:',
    },
  },
};

export default en;

/**
 * The English fallback translations of `ObjectGrid` (`./ObjectGrid.tsx`) and
 * the safe translation hook built on them, moved out of that file verbatim
 * (objectstack#25994, slice 1).
 */

import React from 'react';
import { createSafeTranslation } from '@object-ui/i18n';

// Default English fallback translations for the grid
export const GRID_DEFAULT_TRANSLATIONS: Record<string, string> = {
  'grid.actions': 'Actions',
  'grid.edit': 'Edit',
  'grid.delete': 'Delete',
  'grid.export': 'Export',
  'grid.exportAs': 'Export as {{format}}',
  // The export doors' refusal sentence, shared with `ListView` and
  // `RelatedList`. Byte-identical to the `en` pack.
  'view.exportNotPermitted': 'You don’t have permission to export these records. Contact your administrator if you think you should be able to.',
  'view.exportColumnsLeftOut': 'The exported file leaves out {{columns}}. You don’t have permission to export the records these columns come from. Contact your administrator if you think you should be able to.',
  'view.exportColumnsNotPermitted': 'You don’t have permission to export the records these columns come from: {{columns}}. Contact your administrator if you think you should be able to.',
  'view.exportColumnsSwitchedOff': 'These columns can’t be exported: {{columns}}. The records they come from are not open to export.',
  'view.exportColumnsNotServed': 'The exported file leaves out {{columns}}. The related record no longer holds this information, or information of this kind can’t be exported. Hide or remove these columns to stop seeing this message.',
  'view.exportColumnsNothingToWrite': 'These columns hold nothing that can be exported: {{columns}}. The related record no longer holds this information, or information of this kind can’t be exported. Hide or remove them, show at least one other column, and export again.',
  'view.exportNoFile': 'No file was exported. {{reasons}}',
  'view.exportFewerRecords': 'The exported file holds {{held}} of {{total}} records. To export the others, filter the list and export again.',
  'view.exportTooLarge': 'Filter the list or show fewer columns, then export again. No file was made, because it would be too large.',
  // Between the column names of the sentences above.
  'validation.formInvalidJoiner': ', ',
  'grid.loading': 'Loading grid…',
  'grid.errorLoading': 'Error loading grid',
  // objectui#9050 — the malformed-filter state, shared with `RelatedList`
  // and `LineItemsPanel` because it is one sentence about one authored
  // value, not three. Byte-identical to the `en` pack, which
  // `defaults-maps-mirror-en-pack` enforces.
  'view.malformedFilter': 'This view’s filter is malformed, so no records are shown: the {{subject}} condition cannot be applied.',
  'grid.pullToRefresh': 'Pull to refresh',
  'grid.refreshing': 'Refreshing…',
  'grid.openRecord': 'Open record',
  'grid.empty': 'Empty',
  'grid.yes': 'Yes',
  'grid.no': 'No',
  'grid.systemFields': 'System',
  // The toolbar button that steps through the row heights.
  'grid.rowHeight.current': 'Row height: {{mode}}',
  'grid.rowHeight.compact': 'Compact',
  'grid.rowHeight.short': 'Short',
  'grid.rowHeight.medium': 'Medium',
  'grid.rowHeight.tall': 'Tall',
  'grid.rowHeight.extraTall': 'Extra tall',
  // A column showing a field of the related record (`relatedColumns`).
  'grid.relatedColumn.noAccess': 'No access',
  'grid.relatedColumn.fieldGone': '{{column}} (field no longer exists)',
  'grid.relatedColumn.sortUnsupported': 'Sorting by a related field isn\'t supported yet',
  // The grouped grid's refusal over a data source that cannot answer the
  // group header query (objectui#10881, ruling F). It must exist HERE as well
  // as in the locale packs: a provider-less host (a standalone grid, this
  // package's own tests) never reaches them, and it is the only thing such a
  // grid draws.
  'grid.grouping.needsHeaderQuery':
    'This view is grouped, but its data source does not implement queryGroupHeaders, so the groups cannot be counted. Remove the grouping to show the records.',
  // …and over rows a host handed in while declaring them one page of more.
  'grid.grouping.needsWholeRows':
    'Grouping needs every record, but this grid was handed one page of them, so the groups cannot be counted. Hand in every record, or let the grid fetch them from a data source that implements queryGroupHeaders.',
  // …and the note over a grouping entry on a field only the draft declares,
  // dropped under the console's draft preview (objectstack#34898).
  // Byte-identical to the `en` pack.
  'grid.grouping.draftOnly': 'Not grouped by {{fields}}: it exists only in the draft until you publish.',
  // …and the note over a group list the server cut to its page size
  // (objectstack#37278). Byte-identical to the `en` pack.
  'grid.grouping.moreGroupsNotLoaded': 'More groups were not loaded: this view has more groups than the server returns in one read, so only some are listed.',
  // Reused by the grouped-view pager (falls back here when no I18nProvider).
  'table.rowsPerPage': 'Rows per page',
  'table.pageInfo': 'Page {{current}} of {{total}}',
  // The grouped-view pager's four icon buttons are named by these
  // (objectui#12143): the `data-table` pager's own keys, objectui#12124.
  'table.firstPage': 'First page',
  'table.previousPage': 'Previous page',
  'table.nextPage': 'Next page',
  'table.lastPage': 'Last page',
  // The default inline-edit saves' success toast (objectui#12303), counted in
  // the rows the server accepted.
  'table.saved': '{{count}} row saved',
  'table.saved_one': '{{count}} row saved',
  'table.saved_other': '{{count}} rows saved',
  // objectstack#35685 — a list cell save's Undo: the toast's button, the
  // toast once it has run, and the toast when the server refuses it. The
  // action runner's and the record page's own keys, byte-identical to the
  // `en` pack.
  'actions.undo': 'Undo',
  'actions.undone': 'Change undone',
  'table.saveFailed': 'Save failed',
  // The field rules an inline edit is checked against before it is sent
  // (objectstack-ai/objectstack#27520), worded as the record form words them.
  // Byte-identical to the `en` pack, which `defaults-maps-mirror-en-pack`
  // enforces.
  'validation.required': '{{field}} is required',
  'validation.minLength': '{{field}} must be at least {{min}} characters',
  'validation.maxLength': '{{field}} must be at most {{max}} characters',
  'validation.min': '{{field}} must be at least {{min}}',
  'validation.max': '{{field}} must be at most {{max}}',
  'validation.email': 'Please enter a valid email address',
  'validation.url': 'Please enter a valid URL',
  'validation.phone': 'Enter a phone number of at least 5 characters, using only digits, spaces and + ( ) - .',
  'validation.pattern': '{{field}} format is invalid',
  // The heading of an authored `emptyState` that declares no `title`
  // (objectui#11068): the words the table's own empty row shows, so leaving the
  // member out changes nothing a user reads.
  'table.noResults': 'No results found',
  // The empty state an empty grid draws when no authored `emptyState` and no
  // search term are in force (objectui#13142). Borrowed from the `list.*`
  // namespace `ListEmptyState` reads, so a grid and a list say the same thing
  // about the same empty object; the rows exist HERE too for a provider-less
  // host.
  'list.firstRunTitle': 'Nothing here yet',
  'list.firstRunMessage': 'Create your first record to get started.',
  'list.noMatches': 'No matching records',
  'list.viewFilterNoMatchesMessage': 'No records match this view’s filter.',
  // objectstack#25898 — a grid filtered to the signed-in user, and an
  // unfiltered grid for a caller who may not create (`ListEmptyState` says
  // both in the same words).
  'list.ownedNoneTitle': 'Nothing of yours yet',
  'list.ownedNoneMessage': 'This view lists only records that are yours, and you don’t have any yet.',
  'list.noneVisibleTitle': 'No records you can see',
  'list.noneVisibleMessage': 'There are no records here that you have access to. If you expected to see some, ask your administrator for access.',
  // Heading of the record-detail overlay this grid opens on row click
  // (objectui#3426). Borrowed from the `detail.*` namespace rather than minted
  // as `grid.recordDetail`: `NavigationOverlay` already resolves
  // `detail.recordDetail` for hosts that pass no title, and one heading on one
  // control should not get two translations that can drift apart. Both entries
  // must exist HERE too — a provider-less host (a standalone grid, this
  // package's own tests) never reaches the locale packs.
  'detail.recordDetail': 'Record Detail',
  'detail.recordDetailWithLabel': '{{label}} Detail',
  // objectstack#35548 — the summary row's lead, under the first column.
  'grid.summary.countLead': 'Count {{value}}',
  // objectstack#35684 — why a list cell opens no editor (`objectGridCellFacts`).
  'grid.readOnlyReason.readonly': 'This field is read-only.',
  'grid.readOnlyReason.computed': 'This value is calculated, so it can\'t be edited.',
  'grid.readOnlyReason.notInline': 'This field can\'t be edited in a list. Open the record to change it.',
  'grid.readOnlyReason.noFieldPermission': 'You don\'t have permission to edit this field.',
  'grid.readOnlyReason.viewOff': 'Editing in the list is turned off for this view.',
  'grid.readOnlyReason.preview': 'Cells can’t be edited in this preview.',
  'grid.readOnlyReason.designMode': 'Records can’t be changed in Design mode.',
  'grid.readOnlyReason.objectReadOnly': 'These records can\'t be edited here.',
  'grid.readOnlyReason.noPermission': 'You don\'t have permission to edit these records.',
  'grid.readOnlyReason.closedLocked': 'This record can\'t be changed or deleted in its current status.',
  'grid.readOnlyReason.approvalLocked': 'This record is locked while it\'s in approval.',
  'grid.readOnlyReason.checking': 'Checking whether this record can be edited…',
  'grid.readOnlyReason.noRecordPermission': 'You don\'t have permission to edit this record.',
  // objectstack#35685 — the confirm before a list cell moves a state-machine
  // field (`objectGridStateConfirm`). Byte-identical to the `en` pack.
  'grid.stateChange.title': 'Change {{field}}?',
  'grid.stateChange.description': '{{field}} changes from {{from}} to {{to}}. Saving may trigger related automation.',
  'grid.stateChange.confirm': 'Change',
  'grid.stateChange.cancel': 'Cancel',
  // objectstack#45404 — a block pasted into the list, or a range cleared
  // (`objectGridRangeSave`). Byte-identical to the lazy `grid-range` namespace's `en`.
  'grid.range.stateTitle': 'Change {{fields}} on {{count}} records?',
  'grid.range.stateTitle_one': 'Change {{fields}} on {{count}} record?',
  'grid.range.stateTitle_other': 'Change {{fields}} on {{count}} records?',
  'grid.range.stateTo': '{{fields}} changes to {{to}}. Saving may trigger related automation. If you cancel, nothing changes.',
  'grid.range.stateEach': '{{fields}} changes to the pasted values. Saving may trigger related automation. If you cancel, nothing changes.',
  'grid.range.changed': '{{count}} records changed',
  'grid.range.changed_one': '{{count}} record changed',
  'grid.range.changed_other': '{{count}} records changed',
  'grid.range.changedSome': 'Records changed: {{count}}. Cells left as they were: {{left}}.',
  'grid.range.nothing': 'Nothing was changed',
  'grid.range.reasonCells': '{{reason}} (cells: {{count}})',
  'grid.range.reasonRecords': '{{reason}} (records: {{count}})',
  'grid.range.moreReasons': 'The other reasons are on the marked cells.',
  'grid.range.readOnlyColumns': 'Read-only columns, skipped: {{fields}}',
  'grid.range.outside': 'Copied cells that don\'t fit in the list were left out (rows: {{rows}}, columns: {{columns}})',
  'grid.range.view': 'View',
  'grid.range.changedMeanwhile': 'Someone else has just changed this record, so it was not overwritten.',
  'grid.range.notKnown': 'No answer came back for this record. Refresh the list to see whether it was saved.',
  'grid.range.keptByServer': 'The system kept the old value.',
  'grid.range.needsFields': 'Fill in {{fields}} first.',
  'grid.range.referenceText': 'Copy a cell from a list to paste here. A name alone can match several records.',
  'grid.range.takesNumber': 'This column takes a number, such as 2300.50.',
  'grid.range.takesPercent': 'This column takes a percent, such as 25%.',
  'grid.range.takesDate': 'This column takes a date with the year first, such as 2027-01-07.',
  'grid.range.takesDateTime': 'This column takes a date and time with the year first, such as 2027-01-07 09:30.',
  'grid.range.takesTime': 'This column takes a time, such as 09:30.',
  'grid.range.takesChoice': 'This column has no option with that name.',
  'grid.range.takesYesNo': 'This column takes yes or no.',
  'grid.range.undoneSome': 'Records undone: {{count}}. Not undone: {{left}}.',
  // objectstack#45728 — a bulk action refused because selected records are gone (`BulkActionDialog`).
  'grid.range.selectedMissing': '{{count}} of the {{total}} selected record(s) no longer exist, or you do not have access to them.',
  'grid.range.selectedMissing_one': '{{count}} of the {{total}} selected records no longer exists, or you do not have access to it.',
  'grid.range.selectedMissing_other': '{{count}} of the {{total}} selected records no longer exist, or you do not have access to them.',
  // objectstack#48595 — a bulk flow action whose run waits for a timer or an approval (`BulkActionDialog`).
  'grid.range.resultWaiting': ' \u00b7 Waiting {{count}}',
  'grid.range.waitingRecords': 'The flow is not finished for these records. It is waiting, and will continue when the wait is over:',
};

/**
 * Safe wrapper for useObjectTranslation that falls back to English defaults
 * when I18nProvider is not available (e.g., standalone usage).
 *
 * Delegates to `@object-ui/i18n`'s `createSafeTranslation`; the local copy this
 * replaced wrapped the hook in try/catch (rules-of-hooks, objectui#2879).
 */
export const useGridTranslation = createSafeTranslation(GRID_DEFAULT_TRANSLATIONS, 'grid.actions');

/**
 * `t` for `grid.range.*`, a namespace the grid fetches on its own: until it has
 * landed, or when it could not be fetched, a sentence is its English default.
 */
export function useGridRangeTranslation() {
  const { t: translate } = useGridTranslation();
  const t = React.useCallback((key: string, options?: Record<string, unknown>): string => {
    const defaults: Record<string, unknown> = {};
    for (const form of ['', '_one', '_other']) {
      const text = GRID_DEFAULT_TRANSLATIONS[key + form];
      if (text !== undefined) defaults[`defaultValue${form}`] = text;
    }
    return translate(key, { ...defaults, ...options });
  }, [translate]);
  return { t };
}

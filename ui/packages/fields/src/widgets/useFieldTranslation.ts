/**
 * Safe translation hook for field widgets.
 * Falls back to English defaults when no I18nProvider is available.
 */
import { createSafeTranslation } from '@object-ui/i18n';

const FIELD_DEFAULTS: Record<string, string> = {
  'common.selectOption': 'Select an option',
  'common.select': 'Select…',
  'common.loading': 'Loading…',
  'common.noResults': 'No results found',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  // objectui#11689 — the word a read-only boolean value is drawn with
  // (`useBooleanValueLabel`). Same values as the `en` pack, so a provider-less
  // render still says what the literals it replaced said.
  'common.yes': 'Yes',
  'common.no': 'No',
  // objectui#11689 — `BooleanCellRenderer`'s own words: the status column's
  // "LABEL — Off" badge (`{{label}}` is the column label the face is handed)
  // and the completion indicator's two accessible names. Same values as the
  // `en` pack, so a provider-less render reads what the literals did.
  // ADR-0144 D2 — `CurrencyCodeField`, the record-currency code select.
  'fields.currencyCode.placeholder': 'Select currency',
  'fields.currencyCode.search': 'Search currency…',
  'fields.currencyCode.noResults': 'No currency found',
  'fields.currencyCode.available': 'Available',
  'fields.currencyCode.all': 'All currencies (ISO 4217)',
  // ADR-0144 D5 — the home field's read-only hint (`HomeAmountHint`).
  'fields.currencyHome.convertedAt': 'Converted at {{rate}} on {{date}}',
  'fields.currencyHome.homeCurrency': 'In the home currency (rate 1)',
  'fields.currencyHome.preview': '≈ {{amount}} at {{rate}} on {{date}}',
  'fields.currencyHome.previewSame': '≈ {{amount}} (home currency)',
  'fields.currencyHome.awaitingRate': 'No {{currency}} rate on or before {{date}}: saving is refused until one is added',
  'fields.currencyHome.awaitingDate': 'Set the document date to see the home amount',
  'fields.currencyHome.rateUnreadable': 'Converted to the home currency when you save',
  // objectstack#40331 — `WorkCalendarWeekField`'s button and the hours it fills.
  'fields.workCalendarWeek.fill': 'Fill standard week',
  'fields.workCalendarWeek.standard': 'Monday to Friday, 09:00-18:00',
  'fields.boolean.offBadge': '{{label}} — Off',
  'fields.boolean.completed': 'Completed',
  'fields.boolean.notCompleted': 'Not completed',
  'table.selected': '{{count}} selected',
  'table.search': 'Search…',
  'lookup.loading': 'Loading…',
  'lookup.noOptions': 'No options found',
  'lookup.noRecords': 'No records found',
  'lookup.recentlyUsed': 'Recently used',
  'lookup.allResults': 'All results',
  'lookup.createNew': 'Create new',
  'lookup.createNamed': 'Create new "{{name}}"',
  'lookup.showingResults': 'Showing {{shown}} of {{total}} results',
  'lookup.showAllResults': 'Show all results ({{count}})',
  'lookup.selectedBadge': 'Selected',
  'lookup.browseAll': 'Browse all records',
  'lookup.remove': 'Remove {{label}}',
  'lookup.selectFirst': 'Select {{fields}} first',
  'lookup.selectRecord': 'Select record',
  'lookup.multipleSelection': '(multiple selection)',
  'lookup.recordCount': '{{count}} records',
  // A count family (objectui#11445): `fallbackT` reads the `_one` / `_other`
  // row for a numeric `count`, as i18next reads the `en` pack.
  'lookup.recordCount_one': '{{count}} record',
  'lookup.recordCount_other': '{{count}} records',
  // objectstack#36249 — why a pick left an amount empty (`withheldAutofillMessage`).
  // Same values as the `en` pack.
  'lookup.autofillCurrencyDiffers': '{{field}} was not filled: the picked amount is {{amount}} in {{from}}, but {{field}} here is in {{to}}. Enter it in {{to}}.',
  'lookup.autofillSourceNoCurrency': '{{field}} was not filled: the picked amount {{amount}} names no currency, but {{field}} here is in {{to}}. Enter it in {{to}}.',
  'lookup.autofillNoCurrency': '{{field}} was not filled: the picked amount is {{amount}}, but no currency is chosen here yet. Choose the currency, then enter {{field}}.',
  'lookup.autofillCurrencyUnread': '{{field}} was not filled: the picked amount is {{amount}}, but the currency here could not be read. Check the currency, then enter {{field}}.',
  'lookup.autofillKept': '{{field}} still holds its earlier value.',
  'lookup.autofillNowSameCurrency': '{{field}} was not filled when it was picked. The record is now in {{to}}: pick again to fill {{amount}}.',
  'lookup.autofillNowSameCurrencyHeld': '{{field}} was not filled when it was picked and still holds its earlier value. The record is now in {{to}}: clear {{field}}, then pick again to fill {{amount}}.',
  'lookup.autofillCopiedUnder': '{{field}} was copied as {{amount}}, but the record is now in {{to}}. Enter {{field}} in {{to}} if it should change.',
  // objectstack#42936 — a held value whose record could not be read: the list
  // cell's words for a record this user may not read, and the grid's for a read
  // that failed. Shared keys, same values as the `en` pack.
  'detail.restrictedLookupReference': 'Restricted record',
  'grid.recordUnavailable': '{{object}} · record unavailable',
  'lookup.pageOf': 'Page {{current}} of {{total}}',
  'lookup.sortRefused': 'Cannot sort by {{field}}, so the order has not changed.',
  'lookup.filters': 'Filters',
  'lookup.clear': 'Clear',
  'lookup.yes': 'Yes',
  'lookup.filterPlaceholder': 'Filter {{label}}',
  'lookup.prevPage': 'Previous page',
  'lookup.nextPage': 'Next page',
  'lookup.jumpToPage': 'Jump to page',
  'lookup.retry': 'Retry',
  // objectstack#36865 — why a quick-created record was not selected: it fails
  // the field's `lookupFilters`. Same value as the `en` pack.
  'lookup.createdOutsideFilters': "The record was created, but it does not match this field's filters, so it cannot be chosen here.",
  // objectstack#36865 — the re-read that checks a quick-created record failed:
  // the record exists, so the line says so. Same value as the `en` pack.
  'lookup.createdUnchecked': "The record was created, but it could not be checked against this field's filters, so it was not chosen. Search for it here rather than creating it again.",
  // objectui#3231 — the empty / dependency-gated state of the fixed-option
  // widgets (select, multiselect, radio, checkboxes). Only used when the host
  // supplies no `emptyHint`; the gate sentence shares its key with the form
  // renderer so both cannot drift apart in a locale.
  'fields.options.empty': 'No options available',
  'fields.options.selectFirst': 'Select {{fields}} first',
  // objectstack#35688 — the grid cell editor's option list.
  'fields.options.search': 'Search…',
  'fields.options.noMatches': 'No matching options',
  // objectui#12145 — three widgets' accessible names: the crop dialog's
  // preview canvas, the percent slider, and the record picker's grid. The
  // grid borrows the command palette's `Records` key rather than adding a
  // second key for the same name. Same values as the `en` pack.
  'fields.image.cropPreview': 'Image crop preview',
  // objectstack#39752 — the crop dialog's own words.
  'fields.image.cropTitle': 'Crop & rotate image',
  'fields.image.cropDescription': 'Drag the highlighted box to reposition the crop. Use the rotate button to spin the image in 90° increments.',
  'fields.image.cropLoading': 'Loading image…',
  'fields.image.cropSize': 'Crop: {{width}} × {{height}} px',
  'fields.image.cropRotation': 'Rotation: {{degrees}}°',
  'fields.image.cropRotate': 'Rotate 90°',
  'fields.image.cropApply': 'Apply crop',
  'fields.percent.slider': 'Percentage',
  // The scan button text and lookup fields show inside the mobile shell.
  'fields.scan.button': 'Scan code',
  'fields.scan.failed': 'Could not scan',
  'console.commandPalette.records': 'Records',
  // objectui#4026 — the separator between the controlling-field names that
  // fill `{{fields}}` of the two gate sentences above/below (`lookup.
  // selectFirst`, `fields.options.selectFirst`). It is a LOCALE property, not
  // a code constant: the call sites hardcoded it, and not even to the same
  // value (`', '` in `LookupField`, `' / '` in `OptionsEmptyState` and the
  // form renderer), so one deliberately-shared sentence read differently
  // depending on which side produced it. Deliberately the SAME key
  // objectstack#5407 added for the invalid-submit toast's field list rather
  // than a gate-specific twin — it is the same class of truncated-name list,
  // and a second key would recreate exactly the divergence being removed.
  // The default here is the `en` pack's value, so a provider-less render is
  // byte-identical to what `LookupField` produced before.
  'validation.formInvalidJoiner': ', ',
  // objectstack#3821 — sharing-rule authoring widgets (object-ref /
  // recipient-picker / filter-condition). The recipient placeholder is keyed
  // PER TYPE rather than interpolating the enum value into an English
  // sentence, which no locale could translate.
  'fields.objectRef.loading': 'Loading objects…',
  'fields.objectRef.placeholder': 'Select an object',
  'fields.objectRef.search': 'Search objects…',
  'fields.objectRef.empty': 'No objects found',
  // objectui#7611 — the registry-name pickers (`position-ref` /
  // `permission-ref`). The failed-load sentence names no cause of its own (the
  // transport's message is shown beside it) and says what still works; the
  // flag marks a stored name the loaded registry does not list. Same values as
  // the `en` pack.
  'fields.registryRef.loadFailed': 'The list could not be loaded. You can still type the name.',
  'fields.registryRef.notFound': '{{name}} (not found)',
  // objectstack#32770 — a permission-set name more than one holder serves:
  // each option names its holder, a stored name that addresses none is said
  // so, and the note under a picker whose target names a set by its name
  // only. Same values as the `en` pack.
  'fields.registryRef.holderPackage': '{{item}} · package {{package}}',
  'fields.registryRef.holderEnvironment': '{{item}} · defined in this system',
  'fields.registryRef.holderUnresolved': '{{name}} (several packages provide it; none named)',
  'fields.registryRef.holderNeedsPackage': 'This form names a permission set by its name only. Where several packages provide a set of one name, only the one defined in this system can be picked here.',
  // #30208 row 6 — the fillable arm (`notification-topic` /
  // `notification-channel`): the `*` entry's two faces, a channel the
  // deployment cannot send on, a value the list does not hold, and the row
  // that commits the typed text as written. Same values as the `en` pack.
  'fields.preferenceOption.allTopics': 'All topics ({{value}})',
  'fields.preferenceOption.allChannels': 'All channels ({{value}})',
  'fields.preferenceOption.notConfigured': '{{value}} (not configured)',
  'fields.preferenceOption.notInList': '{{value}} (not in the list)',
  'fields.preferenceOption.useTyped': 'Use "{{value}}"',
  // objectstack#39651 — the chosen topic's template variables (`NotificationTopicVariables`).
  'fields.notificationTopicVariables.declared': 'Values this topic sends',
  'fields.notificationTopicVariables.none': 'This topic sends no values of its own.',
  'fields.notificationTopicVariables.alwaysToo': 'Every template can also use',
  'fields.notificationTopicVariables.generic': 'Values any template can use',
  'fields.notificationTopicVariables.genericTitle': "The notification's own title",
  'fields.notificationTopicVariables.genericBody': "The notification's own text",
  'fields.notificationTopicVariables.genericTopic': 'The topic it was sent under',
  'fields.notificationTopicVariables.genericPayload': 'Any other value its topic sends, by its key',
  // `quiet-hours`: the window's three part labels, its readonly line, the
  // two notes about what the window holds, the refusal of a half-entered
  // window, the unreadable-value note and its replace button, and the mark on
  // a stored zone the list does not hold. Same values as the `en` pack.
  'fields.quietHours.timeZone': 'Time zone',
  'fields.quietHours.start': 'Start',
  'fields.quietHours.end': 'End',
  'fields.quietHours.range': '{{start}} to {{end}} ({{zone}})',
  'fields.quietHours.pastMidnight': 'Runs past midnight and ends the next day.',
  'fields.quietHours.sameTimes': 'Start and end are the same, so nothing is held.',
  'fields.quietHours.incomplete': 'Enter both a start and an end time.',
  'fields.quietHours.unreadable': 'This value is not a time range this control can show. It is kept as stored.',
  'fields.quietHours.replace': 'Set a time range',
  'fields.quietHours.zoneNotInList': '{{zone}} (not in the list)',
  'fields.recipient.selectTypeFirst': 'Select a recipient type first.',
  'fields.recipient.loading': 'Loading…',
  'fields.recipient.search': 'Search…',
  'fields.recipient.empty': 'No matches',
  'fields.recipient.select': 'Select a recipient',
  'fields.recipient.selectUser': 'Select a user',
  'fields.recipient.selectTeam': 'Select a team',
  'fields.recipient.selectBusinessUnit': 'Select a business unit',
  'fields.recipient.selectPosition': 'Select a position',
  'fields.recipient.selectQueue': 'Select a queue',
  'fields.recipient.selectUnitAndSubordinates': 'Select a business unit',
  // objectui#7613 — the `field` recipient kind (maintainer ruling
  // objectstack#14103, executor objectstack#15072). It picks a user-valued
  // COLUMN of the shared object rather than a record, so its three sentences
  // are about columns and none of the per-type placeholders above fits.
  // `noUserFields` exists rather than reusing `fields.recipient.empty`
  // ("No matches") because an empty list here is not a failed search: it is
  // the object having no column the evaluator could read as users, and an
  // admin who is not told that has no way to act on it.
  'fields.recipient.selectField': 'Select a user field',
  'fields.recipient.noUserFields': 'No user fields on this object',
  'fields.recipient.fieldNotUserTyped': '{{name}} — not a user field',
  'fields.filterCondition.selectObjectFirst': 'Select an object first.',
  // objectstack#3896 — this used to be 'All records'. An empty criteria never
  // meant "share everything"; it meant the predicate was missing, and the
  // sharing evaluator failed open on it. Such a rule is now refused on save
  // and shares nothing, so say that rather than advertise the old bug.
  'fields.filterCondition.noCriteria': 'No criteria — this rule shares nothing',
  'fields.filterCondition.criteriaRequired':
    'Add at least one condition. A rule with no criteria would share every record, so it cannot be saved.',
  'fields.filterCondition.invalidJson': 'Invalid JSON — the rule will match no records until fixed.',
  'fields.filterCondition.jsonOnly': 'This criteria can only be edited as JSON',
  'fields.filterCondition.editAsJson': 'Edit as JSON',
  'fields.filterCondition.useVisualBuilder': 'Use visual builder',
  // objectui#6755 — the two widgets whose OWN refusal sentence was a string
  // literal: `ObjectField`'s unparsable draft and `LocationField`'s format and
  // range refusals (objectui#6716/#6714). Every one of them is what a person
  // reads to recover from an edit the widget declined, and none of them could
  // be reached by a locale — inside a package 11 of whose 55 widgets already
  // read this map.
  //
  // Values are byte-identical to the literals they replace, so English and
  // provider-less rendering are unchanged and the pins in
  // `LocationField.refusalDiagnostic.test.tsx` and `plugin-form`'s two refusal
  // suites keep asserting what they asserted.
  //
  // `refusedRange` carries the spec's OWN complaint in `{{detail}}`: the widget
  // refuses to restate `LocationValueSchema`'s bounds (a hand-copied range is a
  // second contract), so this key translates the frame and interpolates what
  // the schema said.
  'fields.object.invalidJson': 'Invalid JSON',
  'fields.location.refusedFormat':
    'Not saved: enter a latitude, longitude pair (example: 30.2741, 120.1551).',
  'fields.location.refusedRange': 'Not saved: {{detail}}',
  // `320374d2a` — the THIRD refusal arm (`12abc, 34`), added by objectui#6715
  // after #6755's ruling was written and therefore outside the three sentences
  // it named. All three arms share one `<p>`, so a literal here made ONE line
  // bilingual rather than one screen.
  //
  // Two SIBLING keys, not an i18next `_one`/`_other` family: the verb is
  // English grammar and cannot be a hole, and the two arities interpolate
  // different holes — a structural pair selected by which halves the residue
  // holds, not a count (see `refusedResidueMessage`). The coordinate
  // NOUNS are keyed once each and interpolated into both, so a locale spells
  // `latitude` in exactly one place. `{{text}}`/`{{otherText}}` are what the
  // person typed and stay untouched by every pack.
  //
  // Values are byte-identical to the literal they replace, in both arities:
  // `Not saved: latitude "12abc" is not a number. …` and
  // `… latitude "12abc" and longitude "34xyz" are not numbers. …`.
  'fields.location.latitude': 'latitude',
  'fields.location.longitude': 'longitude',
  'fields.location.useMyLocation': 'Use my location',
  'fields.location.refusedResidueOne':
    'Not saved: {{name}} "{{text}}" is not a number. Enter plain decimals (example: 30.2741, 120.1551).',
  'fields.location.refusedResidue':
    'Not saved: {{name}} "{{text}}" and {{otherName}} "{{otherText}}" are not numbers. Enter plain decimals (example: 30.2741, 120.1551).',
  // objectui#8148 — the FIFTH refusal sentence of objectui#6755's class, and
  // the only SHARED one: `numberBadInput.tsx` produces it for `NumberField`,
  // `CurrencyField`, `PercentField` and both of `GeolocationField`'s boxes.
  // `GeolocationField` sits beside `LocationField`, whose refusals are all
  // keyed above, so two adjacent coordinate widgets refused in two languages.
  //
  // `{{example}}` is a HOLE, not five per-widget keys: five different decimals
  // reach this one sentence, and a pack that spelled one of them could
  // legitimately write `1234,56`, which reads as the `latitude, longitude` pair
  // the widget above asks for. The widget fills the hole in ASCII instead.
  //
  // Byte-identical to the literal it replaces, so English and provider-less
  // rendering are unchanged.
  'fields.number.badInput':
    'Not saved: the text in this box is not a number. Enter a plain decimal (example: {{example}}).',
  // objectui#10567 — `DateField` and the sub-grid's `date` cell name a stored
  // value written on a nonexistent day beside their control, which can only
  // paint it blank. Same value as the `en` pack.
  'fields.date.impossibleDay':
    'The stored value "{{value}}" is not a real date. Pick a date to replace it.',
  // objectui#10474 — `DateTimeField` and the sub-grid's `datetime` cell name a
  // stored value written on a nonexistent day beside their control, which can
  // only paint it blank. Same value as the `en` pack.
  'fields.dateTime.impossibleDay':
    'The stored value "{{value}}" is not a real date. Pick a date and time to replace it.',
  // objectui#12622 — the record form's date picker (`DatePickerField`). Same
  // values as the `en` pack.
  'fields.datePicker.today': 'Today',
  'fields.datePicker.tomorrow': 'Tomorrow',
  // objectstack#35688 — the grid cell editor's two extra date picks.
  'fields.datePicker.nextWeek': 'Next week',
  'fields.datePicker.clearPick': 'Clear',
  'fields.datePicker.clear': 'Clear date',
  'fields.datePicker.openCalendar': 'Open calendar',
  'fields.datePicker.invalid':
    'Not saved: "{{value}}" is not a date. Type it as {{format}}, or pick one from the calendar.',
  // objectstack#40010 — the `time` picker's clock button and its refusal.
  'fields.timePicker.openClock': 'Open time picker',
  'fields.timePicker.invalid':
    'Not saved: "{{value}}" is not a time. Type it as {{format}}, or pick one from the clock.',
  // objectui#3342 — the tags widget's input hint. Used only when the field
  // author declared no `placeholder` of their own (author declaration wins).
  'fields.tags.placeholder': 'Type and press Enter to add…',
  // objectstack#35688 — the grid cell editor's tag list and colour swatches.
  // No quotes round the value: the list draws it as the badge it becomes
  // (objectstack#40007).
  'fields.tags.add': 'Add {{value}}',
  'fields.color.swatches': 'Colors',
  'fields.color.custom': 'Custom color',
  // objectui#4028 — `AddressField`'s five sub-labels. The parts of an address
  // are NOT fields on the object (`billing_address` is one column), so no
  // translation bundle could ever key them and an app had no workaround short
  // of abandoning `Field.address()`. Byte-identical to the literals they
  // replace, so English and provider-less rendering are unchanged.
  'validation.required': '{{field}} is required',
  'fields.address.street': 'Street Address',
  'fields.address.city': 'City',
  'fields.address.state': 'State / Province',
  'fields.address.postalCode': 'ZIP / Postal Code',
  'fields.address.country': 'Country',
  // The character counter's copy (objectui#3406 / #3408) is NOT declared here
  // any more, for exactly the reason the fullscreen copy below is not: it moved
  // with the implementation. `CharacterCount` is now a primitive in
  // `@object-ui/components` (objectui#3439, hoisted so the form renderer's
  // built-in `textarea` branch renders the same counter instead of a third
  // copy), and it carries its own `createSafeTranslation` defaults for the same
  // `fields.textarea.*` keys — still byte-identical English, so provider-less
  // rendering is unchanged and the ten locale packs need no edit.
  //
  // The fullscreen long-text dialog's copy (objectui#3404) is NOT declared
  // here any more. It moved with the implementation: `FullscreenFieldEditor` is
  // a thin wrapper over `FullscreenEditor` in `@object-ui/components`
  // (objectui#3398), and that primitive carries its own `createSafeTranslation`
  // defaults for the same `form.fullscreen.*` / `common.cancel` keys — still
  // the built-in branch's keys, still byte-identical English, so provider-less
  // rendering is unchanged and the ten locale packs need no edit. Leaving the
  // entries here would have re-created in the defaults map exactly the
  // duplication #3398 removed from the components, and this map's own
  // discipline is that a default is declared where it is read.
  //
  // `common.cancel` stays above: `RecordPickerDialog` and `PeoplePicker` read
  // it independently of anything fullscreen.
  // objectui#2600 B5 — capability picker scope group headers.
  'capability.group.platform': 'Platform',
  'capability.group.org': 'Organization',
  'capability.group.other': 'Other',
  // Shown before a grant that carries the metadata-authoring capability is saved.
  'capability.administratorNotice': 'Includes “{{capability}}”: a holder can change what every permission set and position grants. Give it only to people you would make administrators.',
  // objectui#2600 B5 — curated platform capability labels (registry serves
  // English; dots in the api-name become underscores in the key).
  'capability.label.manage_users': 'Manage Users',
  'capability.label.manage_org_users': 'Manage Organization Users',
  'capability.label.manage_metadata': 'Manage Metadata',
  'capability.label.manage_platform_settings': 'Manage Platform Settings',
  'capability.label.setup_access': 'Setup Access',
  'capability.label.setup_write': 'Write Settings',
  'capability.label.studio_access': 'App Studio Access',
  'capability.label.manage_sharing': 'Manage Sharing',
  'capability.label.view_all_audit_log': 'View All Audit Log',
  'capability.label.manage_mailboxes': 'Manage Mailboxes',
  'capability.label.manage_connector_connections': 'Manage Connector Connections',
  'capability.label.manage_knowledge_sources': 'Manage Knowledge Sources',
};

export const useFieldTranslation = createSafeTranslation(
  FIELD_DEFAULTS,
  'common.selectOption',
);

// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Validation Message Catalog
 *
 * The localized message templates for the write path's BUILT-IN field
 * constraints (`Field.required`, `min`/`max`, `maxLength`, format, options,
 * value shape). Rendered by the record validator into
 * `FieldValidationError.message`, which REST ships verbatim in a
 * `400 VALIDATION_FAILED` envelope and every generic surface — Console toast,
 * CSV-import row report, CLI, custom client — displays as-is.
 *
 * ## Why the catalog lives here
 *
 * Before #3957 each message was a hardcoded English template with the API field
 * name concatenated in, so a Chinese-locale user importing a bad row read
 * `penalty_amount must be ≥ 0` — an English sentence naming a column they have
 * never seen, for a field declared `label: '处罚金额'` with a full `zh-CN`
 * bundle. The form layer localized the SAME constraint correctly (the browser's
 * native `min`), so the language flipped depending on which layer caught it.
 *
 * These strings are platform text, not authored metadata: they exist for every
 * deployment whether or not anyone wrote a `translation`, so they ship as
 * constants (same shape as `SYSTEM_FIELD_LABELS` in `i18n-resolver.ts`) rather
 * than through the extract-and-gate bundle pipeline, which tracks *declared
 * metadata labels* and would read added keys as drift.
 *
 * A deployment can still override any of them: {@link renderValidationMessage}
 * consults the i18n service first under
 * `validation.field.<messageKey>` (see
 * {@link validationMessageTranslationKey}), so a `translation` metadata item
 * that defines that key wins over the built-in.
 *
 * ## Message keys are finer-grained than wire codes
 *
 * `FieldErrorCode` (ADR-0114) is the stable machine vocabulary and must not
 * split (clients match on it). But one code can need several sentences — an
 * `invalid_option` on a single select reads "must be one of …" while the same
 * code on a multiselect must name the offending element. So the catalog is
 * keyed by MESSAGE key, of which a code is the default; extra variants
 * (`invalid_option_value`, `invalid_datetime`, `invalid_type_array`, …) are
 * rendering detail and never appear on the wire.
 *
 * `invalid_date_range` / `invalid_datetime_range` (#20846) are two more
 * `invalid_date` sentences, for a value the kind's rule reads but whose year
 * falls outside the kind's supported years. "Must be a valid date (ISO-8601)"
 * is false for such a value — `0500-07-15T10:00:00Z` is valid ISO 8601 — and
 * sends its author to rewrite a spelling when the year is what is refused. The
 * years come from `{{firstYear}}` / `{{lastYear}}`, which the refusing door
 * fills from `@objectstack/core`'s `SUPPORTED_TEMPORAL_YEARS`, the range it
 * judges by; ⛔ no template spells the numbers, so the sentence cannot drift
 * from the range it names.
 *
 * The `import_*` keys are the CSV/XLSX importer's cell-coercion failures
 * (`rest/import-coerce.ts`) — "this cell is not a number" rather than "this
 * value violates a constraint". They live here because they land in the same
 * row report a user reads: leaving them behind would have localized half of it.
 * Their wording deliberately omits the referenced object's API name (the old
 * `no sys_user matches "…"`), since naming internal identifiers is the defect
 * this issue is about; the column and the offending value are what the importer
 * can act on.
 *
 * `import_reference_out_of_scope` is `reference_out_of_scope`'s sentence: a
 * scoped lookup cell whose value matches a record only outside the row's scope.
 * `{{scope}}` is the scoping columns as the row gave them, by LABEL and cell
 * (`Account = "Acme"`, several joined with `, `), composed by the importer from
 * labels, cells and punctuation only. The same columns ride on the cell error
 * as structured `scope` entries, so a client renders its own text from them
 * instead of parsing this one.
 *
 * `import_reference_scope_unqueryable` is `reference_not_found`'s sentence for a
 * scoped lookup that asked nothing: the engine's filter seam refused its reads
 * because the scope names a target field the engine cannot filter by (a
 * formula), as that refusal's declared `code` and `fields` say. A scoped
 * lookup none of whose reads answered for any other reason keeps the plain
 * sentence and is never asked again without the scope, so it cannot answer
 * `reference_out_of_scope` either. The remedy names the target field the
 * `dependsOn` entry filters by (its `param`), never a row column. `{{scope}}` is
 * the same composition as above.
 *
 * `import_reference_per_company` is `reference_not_found`'s sentence for a value
 * the target keeps `unique: 'company'`: records the caller reads hold it, and none
 * of them is certain to be the one of the row's company. `{{value}}` is the cell;
 * nothing says which company, because that is no answer for the caller.
 *
 * `import_duplicate_match_key` is the importer's ROW refusal for rows of one
 * file that share a match key (`DUPLICATE_MATCH_KEY`, `core/import-runner.ts`):
 * not a cell's failure, but a sentence in the same row report, so it is read in
 * the same language. `{{label}}` is the key set by field LABEL (`Email`,
 * `Supplier + Type`), never the API names, and `{{rows}}` the row numbers that
 * carry the key, both filled by the runner.
 * `import_match_key_already_written` has the same code and the same
 * `{{label}}`, and no `{{rows}}`: an earlier row of the import had written the
 * record before this one was matched with it, so that row stays written and this
 * one alone is refused.
 *
 * `import_blank_match_key` and `import_multi_value_match_key` are its two
 * other ROW refusals, in the same row report and read the same way. The first
 * is a row blank on every ordered key set (`BLANK_MATCH_KEY`): `{{label}}` is
 * the key sets by field LABEL, a set's fields joined with ` + ` and the sets
 * with `; `. The second fails every row of a run whose match key names a field
 * holding a list or a structured value (`VALIDATION_ERROR`, for a caller that
 * reaches the runner without the import door): `{{label}}` is those fields by
 * LABEL, joined with `, `. The API name stands in only for a field with no
 * label, and the row's `field` keeps the API name for a machine reader. For
 * all three, `{{field}}` carries the same names as API names, for a deployment
 * override that wants them; no built-in sentence prints them. The locale and
 * the override hook are the caller's: a caller with no locale reads `en`.
 *
 * `import_ambiguous_match` is the row refusal for a row whose match key finds
 * more than one stored record (`AMBIGUOUS_MATCH`), read the same way:
 * `{{label}}` is the key set the row was matched by, by field LABEL joined
 * with ` + `, and `{{field}}` the same names as API names.
 *
 * `import_non_scalar_match_key` is the row refusal for a row whose value for a
 * match key field is an object or an array (`NON_SCALAR_MATCH_KEY`, ruling
 * 7792937708 on #39764): such a value is no one value to compare, so the row
 * is never matched and never created. `{{label}}` is those fields by LABEL
 * joined with `, `, `{{field}}` the same names as API names. Both doors that
 * match by `matchFields` speak it: the import's row report and the batch
 * upsert's row error.
 *
 * `import_inexact_match_key` is its sibling for a row whose match key a number
 * field cannot hold exactly (`INEXACT_MATCH_KEY`, #42994): an integer past
 * 2^53, or a decimal with more digits than a double carries. Rounded, it would
 * match another record. Same two names, same two doors.
 * `import_inexact_match_key_sent_as_number` is the same refusal on a field that
 * could keep the digits but was sent a JSON number past 2^53: its way out is to
 * send a string, not to change the field.
 *
 * `import_outcome_unknown` is the row report's sentence for a new record the
 * database never confirmed, in a table whose keys the database makes
 * (`IMPORT_ROW_OUTCOME_UNKNOWN`, `core/import-runner.ts`): the row may be
 * stored, nothing can tell, and the import does not send it again. `{{label}}`
 * is the key field's.
 *
 * [#47113] Three are a dry run's answers about unique keys
 * (`core/import-duplicates.ts`), `{{label}}` naming the key's fields:
 * `import_duplicate_in_file` refuses a row whose key an earlier row takes;
 * `import_duplicates_among_visible` says that only records the caller can read
 * were compared, whether or not there are others; `import_duplicates_not_checked`
 * says that a key could not be compared before the write.
 *
 * The `import_document_*` sentences are for a mapping that brings a document
 * together with its lines (`children`, `core/import-documents.ts`): `_refused`
 * on the rows beside the row at fault (`{{rows}}`), `_judged_on_import` a dry
 * run's warning, `_outcome_unknown` a commit never confirmed, the others what
 * the file has wrong. The document's object is named by its label: `{{object}}`
 * where `{{label}}` names fields of it, `{{label}}` in the others.
 *
 * `public_form_file_refused` is the public form submit door's sentence for a
 * value in a file field (`POST /forms/:slug/submit`, wire code
 * `invalid_value`): an anonymous submission carries no file, so the door
 * refuses it before anything is written. It reads in the visitor's locale, the
 * one the door resolves for the submission, like the door's `required` and
 * `invalid_option` refusals beside it. The English wording is byte-identical to
 * the door's earlier hard-coded sentence.
 *
 * `anonymous_write_file_refused` is the same refusal at every other anonymous
 * write door (wire code `invalid_value`), judged by the storage service's file
 * reference hooks before the write runs: it reads in the caller's locale, and
 * its English wording is byte-identical to the hooks' earlier hard-coded
 * sentence.
 *
 * ## Interpolation
 *
 * `{{name}}` placeholders, matching `II18nService.t()`'s convention, filled from
 * the error's `constraint` values (`min`, `maxLength`, `actual`, `allowed`, …)
 * plus `{{value}}` (the offending value), `{{label}}` (the field's display name
 * in the caller's locale) and `{{field}}` (its API name). A few are filled from
 * the refusing door's message-only parameters, which name a fact of the
 * platform rather than a constraint of the field and are never shipped on the
 * error (`{{firstYear}}` / `{{lastYear}}` above). Whitespace inside the braces
 * is allowed (`{{ label }}`), as the Console's i18next and the server `t()`
 * read the same translation string, so a deployment override renders the same
 * on both sides. An unknown placeholder is left exactly as written (spaces
 * included) so a broken override is visible rather than silently blank.
 */

import { resolveBundleLocale } from './i18n-resolver';

/** Prefix under which a deployment can override a built-in message. */
export const VALIDATION_MESSAGE_KEY_PREFIX = 'validation.field';

/**
 * The i18n key a `messageKey` resolves under, e.g.
 * `validation.field.min_value`. A `translation` metadata item that defines this
 * key overrides the built-in catalog for its locale.
 */
export function validationMessageTranslationKey(messageKey: string): string {
  return `${VALIDATION_MESSAGE_KEY_PREFIX}.${messageKey}`;
}

/**
 * Built-in templates, `locale → messageKey → template`.
 *
 * Every language of the platform list (`PLATFORM_LOCALES`) has an entry, and
 * every entry defines every key with the English sentence's placeholders
 * (`validation-message.test.ts` reads the list). Locale keys match the platform
 * bundles: `zh-CN`, `ja-JP` and `es-ES` carry a region, the others are the
 * list's own tags. `en` is the last resort, for a language not on the list. The
 * English wording is byte-identical to the pre-#3957 hardcoded strings, so an
 * English deployment's messages do not change.
 */
export const BUILTIN_VALIDATION_MESSAGES: Record<string, Record<string, string>> = {
  en: {
    required: '{{label}} is required',
    required_cleared: '{{label}} is required and cannot be cleared',
    // `required`'s sentence for an address that lacks parts its field's
    // `requiredParts` lists. `{{parts}}` is those parts by the names below, the
    // words the address form labels their inputs with.
    required_parts: '{{label}} must include {{parts}}',
    address_part_street: 'Street Address',
    address_part_city: 'City',
    address_part_state: 'State / Province',
    address_part_postalCode: 'ZIP / Postal Code',
    address_part_country: 'Country',
    min_length: '{{label}} must be ≥ {{minLength}} characters (got {{actual}})',
    max_length: '{{label}} must be ≤ {{maxLength}} characters (got {{actual}})',
    min_value: '{{label}} must be ≥ {{min}}',
    max_value: '{{label}} must be ≤ {{max}}',
    max_scale: '{{label}} must have at most {{scale}} decimal places (got {{actual}})',
    // `max_precision` (#19992): two sentences, one wire code. The plain one when
    // the count is the value's own digits; `_scaled` when the field's scale
    // padded it, so `1234.5` at `scale: 2` reads as the 6 digits of `1234.50`.
    max_precision: '{{label}} must have at most {{precision}} digits in total (got {{actual}})',
    max_precision_scaled: '{{label}} must have at most {{precision}} digits in total, counting {{scale}} decimal places (got {{actual}})',
    invalid_email: '{{label}} must be a valid email address',
    invalid_url: '{{label}} must be a valid URL (scheme://...)',
    invalid_phone: '{{label}} must be a valid phone number',
    // A `color` field takes hex notation alone; one sentence for a value that is
    // no hex colour (`invalid_format`) and for one that is no string (`invalid_type`).
    invalid_color: '{{label}} must be a hex color such as #ff0000 (#rgb, #rgba, #rrggbb or #rrggbbaa)',
    // `invalid_shape`: a `vector` value whose length is not the field's `dimensions`.
    invalid_vector_length: '{{label}} must be a list of {{dimensions}} numbers (got {{actual}})',
    invalid_number: '{{label}} must be a number',
    // `invalid_number`'s second sentence (#27236): a `currency` field written
    // as an object, the retired `{ value, currency }` shape (ADR-0104 D1). The
    // sentence names no currency code: the field's `currencyConfig` or the
    // tenant default decides it (#27119 Q2 = X).
    invalid_number_currency_object: '{{label}} is a currency amount: write it as a bare number (ADR-0104), such as 10, not an object such as { value, currency }. A currency field declares its currency in currencyConfig: the fixed mode\'s defaultCurrency, or under the dynamic mode (the default) the tenant default currency',
    invalid_boolean: '{{label}} must be true or false',
    invalid_date: '{{label}} must be a valid date (ISO-8601)',
    invalid_datetime: '{{label}} must be a valid datetime (ISO-8601)',
    // `invalid_date`'s range sentences (#20846): a value the kind's rule reads,
    // in a year outside the kind's supported years. The years are parameters
    // the refusing door fills from the range it judges by, never literals here.
    invalid_date_range: '{{label}} must be a date in the years {{firstYear}} to {{lastYear}}',
    invalid_datetime_range: '{{label}} must be a datetime whose UTC year falls in the years {{firstYear}} to {{lastYear}}',
    invalid_time: '{{label}} must be a valid time (HH:MM or HH:MM:SS)',
    // `invalid_time`'s second sentence: a time of day written with a `Z` or an
    // offset. A `time` field is a zone-less wall clock, so the sentence says
    // what to do instead.
    invalid_time_zoned: '{{label}} is a time of day with no time zone: drop the Z or offset (HH:MM or HH:MM:SS), or use a datetime field for an instant',
    invalid_option: '{{label}} must be one of: {{allowed}}',
    reference_not_found: '{{label}}: no {{target}} record that you have permission to read has id "{{value}}"',
    reference_user_banned: '{{label}}: user "{{value}}" is banned and cannot be assigned new records; pick an active user',
    reference_owner_cannot_read: '{{label}}: user "{{value}}" may not view this kind of record, so it cannot be given to them; pick someone who can view it',
    invalid_option_value: '{{label}}: "{{value}}" is not one of: {{allowed}}',
    // `invalid_option`'s picklist sentences: the field takes its options from a
    // shared picklist, so the refusal names the list (`{{picklist}}`, a
    // message-only parameter). `_unresolved` is the field whose list no loaded
    // package declares, which accepts no value at all.
    invalid_option_picklist: '{{label}} must be one of the values of picklist "{{picklist}}": {{allowed}}',
    invalid_option_value_picklist: '{{label}}: "{{value}}" is not a value of picklist "{{picklist}}": {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}} takes its values from picklist "{{picklist}}", which no loaded package declares, so no value can be accepted',
    // `value_domain` (ADR-0114 member; the field-level `valueDomain` card's
    // spec half) — the code-named default names the domain by its machine
    // word; the three finer variants (one per vocabulary member, rendering
    // detail that never reaches the wire) spell the standard out for a human.
    value_domain: '{{label}} must be a member of the {{valueDomain}} value domain (got "{{value}}")',
    value_domain_iana_time_zone: '{{label}} must be a valid IANA time zone identifier, e.g. Europe/Zurich (got "{{value}}")',
    value_domain_iso_4217_currency: '{{label}} must be a valid ISO 4217 currency code, e.g. CHF (got "{{value}}")',
    value_domain_iso_3166_alpha2: '{{label}} must be a valid ISO 3166-1 alpha-2 country code, e.g. CH (got "{{value}}")',
    // `value_domain` for the code inside an address. Names the part by its key too:
    // an import column and an API body spell it so.
    address_country_code: '{{label}}: the country code (countryCode) must be a two-letter ISO 3166-1 alpha-2 code in capitals, e.g. CH (got "{{value}}")',
    option_unavailable: "{{label}}: option '{{value}}' is not available",
    // `invalid_value` on the platform's owning company column (ADR-0117).
    owning_company_invalid: '{{label}}: "{{value}}" is not a company of this organization; choose a business unit of kind Company other than the top unit of a group, or leave it empty',
    invalid_type_array: '{{label}} must be an array of values',
    invalid_value_shape: '{{label}} has an invalid {{type}} value: {{detail}}',
    invalid_initial_state: 'Invalid initial state for {{label}}: {{value}} (allowed: {{allowed}})',
    invalid_transition: 'Invalid transition for {{label}}: {{from}} → {{to}}',
    import_invalid_boolean: '{{label}}: "{{value}}" is not a boolean',
    import_invalid_number: '{{label}}: "{{value}}" is not a number',
    import_invalid_date: '{{label}}: "{{value}}" is not a valid date',
    import_invalid_datetime: '{{label}}: "{{value}}" is not a valid datetime',
    import_invalid_time: '{{label}}: "{{value}}" is not a valid time',
    import_unknown_option: '{{label}}: "{{value}}" is not a known option',
    import_reference_ambiguous: '{{label}}: "{{value}}" matches more than one record — use a unique value or the record id',
    import_unit_ambiguous: '{{label}}: "{{value}}" names more than one unit ({{codes}}): write the code of the one you mean',
    import_reference_not_found: '{{label}}: no record matches "{{value}}"',
    import_reference_out_of_scope: '{{label}}: no record matches "{{value}}" ({{scope}})',
    import_reference_per_company: '{{label}}: each company can have its own "{{value}}", and the company of this row does not settle which one is meant. Name the right company in the row, or use the record id',
    import_reference_scope_unqueryable: '{{label}}: "{{value}}" could not be looked up within {{scope}}: the target field this lookup\'s dependsOn filters by cannot be filtered on, so point that dependsOn entry at a stored field',
    import_duplicate_match_key: 'Rows {{rows}} of this import have the same match key ({{label}}), so none of them was written: keep one row per key and import again',
    import_match_key_already_written: 'An earlier row of this import already writes the record with this match key ({{label}}), so this row was not written: keep one row per key and import again',
    import_blank_match_key: 'The row has no match key: every key set ({{label}}) has a blank field on it',
    import_multi_value_match_key: 'The match key cannot use {{label}}: a match key compares one value per field, and a field holding a list or a structured value has no one value to compare — match on single-value fields (a code, a name, an email) instead',
    import_ambiguous_match: 'The match key ({{label}}) matches more than one record, so the row was not written: match on fields whose values identify one record',
    import_non_scalar_match_key: 'The row\'s value for {{label}} is a list or an object, so it cannot be a match key and the row was not written: give each match key field one plain value (a code, a number, a date)',
    import_inexact_match_key: 'The row\'s value for {{label}} has more digits than a number field holds exactly, so it could match another record and the row was not written: keep numbers this long in a text field and match on that field',
    import_inexact_match_key_sent_as_number: 'The row\'s value for {{label}} was sent as a number too long to keep all its digits, so it could match another record and the row was not written: send it as a string of its digits',
    import_outcome_unknown: 'The database makes the {{label}} of a new record itself, and it did not confirm that this row was stored, so it may be stored or not: look for the record before you import the row again',
    import_duplicate_in_file: 'An earlier row of this import already has the same {{label}}',
    import_duplicates_among_visible: '{{label}}: duplicates were looked for among the records you can see. The import also checks the others',
    import_duplicates_not_checked: '{{label}}: duplicates could not be checked here. The import checks them when it runs',
    import_document_refused: 'The {{label}} this row belongs to was not written, because of row {{rows}}: correct it and import the {{label}} again with all its rows',
    import_document_rows_disagree: 'Rows {{rows}} name the same {{object}} but do not agree in {{label}}, so it was not written: write the same value in each row, or leave it blank after the first',
    import_document_split: 'The {{object}} is in more than one place of the file (rows {{rows}}, same {{label}}), so it was not written: keep all its rows together',
    import_document_already_written: 'The {{object}} is already written from row {{rows}} of the file (same {{label}}), so it was not written again from here: keep all its rows together',
    import_document_no_head: 'The row belongs to no {{label}}: no row above it names one, so it was not written: fill the columns of the {{label}} in the first row',
    import_document_too_many_lines: 'The {{label}} has {{count}} lines, and an import writes at most {{max}} for one, so it was not written',
    import_document_judged_on_import: 'The lines of this {{label}} were checked cell by cell only: its totals, the rules that read the stored {{label}}, whether its lines may be changed, and a value that closes it are checked when the import runs',
    import_document_outcome_unknown: 'The database did not confirm that the {{label}} this row belongs to was stored, so it may be stored or not: look for it before you import it again',
    public_form_file_refused: '{{label}} cannot take a file here: an anonymous public-form submission carries no file. Leave it empty, or sign in and provide the file from your account.',
    anonymous_write_file_refused: '{{label}} cannot take a file here: an anonymous write carries no file. Leave it empty, or sign in and provide the file from your account.',
  },
  'zh-CN': {
    required: '{{label}}不能为空',
    required_cleared: '{{label}}是必填项,不能清空',
    required_parts: '{{label}}必须填写{{parts}}',
    address_part_street: '街道地址',
    address_part_city: '城市',
    address_part_state: '省 / 州',
    address_part_postalCode: '邮政编码',
    address_part_country: '国家 / 地区',
    min_length: '{{label}}长度不能少于 {{minLength}} 个字符(当前 {{actual}} 个)',
    max_length: '{{label}}长度不能超过 {{maxLength}} 个字符(当前 {{actual}} 个)',
    // Wording mirrors the browser's native range message ("值必须大于或等于 0。")
    // so the same constraint reads the same whether the form or the server
    // catches it — the inconsistency #3957 reported.
    min_value: '{{label}}必须大于或等于 {{min}}',
    max_value: '{{label}}必须小于或等于 {{max}}',
    max_scale: '{{label}}的小数位数不能超过 {{scale}} 位(当前 {{actual}} 位)',
    max_precision: '{{label}}的总位数不能超过 {{precision}} 位(当前 {{actual}} 位)',
    max_precision_scaled: '{{label}}的总位数不能超过 {{precision}} 位(按 {{scale}} 位小数计,当前 {{actual}} 位)',
    invalid_email: '{{label}}必须是有效的电子邮件地址',
    invalid_url: '{{label}}必须是有效的 URL(scheme://...)',
    invalid_phone: '{{label}}必须是有效的电话号码',
    invalid_color: '{{label}}必须是十六进制颜色,如 #ff0000(#rgb、#rgba、#rrggbb 或 #rrggbbaa)',
    invalid_vector_length: '{{label}}必须是 {{dimensions}} 个数字组成的列表(当前 {{actual}} 个)',
    invalid_number: '{{label}}必须是数字',
    invalid_number_currency_object: '{{label}}是货币金额:请直接写数字(ADR-0104),如 10,不要写成 { value, currency } 这样的对象。币种在字段的 currencyConfig 中声明:fixed 模式取 defaultCurrency,dynamic 模式(默认)取组织默认币种',
    invalid_boolean: '{{label}}必须是 true 或 false',
    invalid_date: '{{label}}必须是有效的日期(ISO-8601)',
    invalid_datetime: '{{label}}必须是有效的日期时间(ISO-8601)',
    invalid_date_range: '{{label}}必须是 {{firstYear}} 年至 {{lastYear}} 年之间的日期',
    invalid_datetime_range: '{{label}}必须是 UTC 年份在 {{firstYear}} 年至 {{lastYear}} 年之间的日期时间',
    invalid_time: '{{label}}必须是有效的时间(HH:MM 或 HH:MM:SS)',
    invalid_time_zoned: '{{label}}是不带时区的时刻:请去掉 Z 或时区偏移(HH:MM 或 HH:MM:SS),表示时间点请改用日期时间字段',
    invalid_option: '{{label}}必须是以下值之一:{{allowed}}',
    reference_not_found: '{{label}}:在你有权限读取的{{target}}记录中,没有 id 为“{{value}}”的记录',
    reference_user_banned: '{{label}}:用户“{{value}}”已被封禁,不能再指派新记录,请选择一位在用的用户',
    reference_owner_cannot_read: '{{label}}:用户“{{value}}”没有查看这类记录的权限,不能设为负责人,请选择能查看的人',
    invalid_option_value: '{{label}}:“{{value}}”不在允许的取值范围内:{{allowed}}',
    invalid_option_picklist: '{{label}}必须是选项列表“{{picklist}}”中的值之一:{{allowed}}',
    invalid_option_value_picklist: '{{label}}:“{{value}}”不是选项列表“{{picklist}}”中的值:{{allowed}}',
    invalid_option_picklist_unresolved: '{{label}}的取值来自选项列表“{{picklist}}”,但没有已加载的包声明该列表,因此无法接受任何值',
    value_domain: '{{label}}必须是 {{valueDomain}} 值域的成员(当前 “{{value}}”)',
    value_domain_iana_time_zone: '{{label}}必须是有效的 IANA 时区标识符,例如 Europe/Zurich(当前 “{{value}}”)',
    value_domain_iso_4217_currency: '{{label}}必须是有效的 ISO 4217 货币代码,例如 CHF(当前 “{{value}}”)',
    value_domain_iso_3166_alpha2: '{{label}}必须是有效的 ISO 3166-1 alpha-2 国家代码,例如 CH(当前 “{{value}}”)',
    address_country_code: '{{label}}：国家代码(countryCode)必须是两位大写的 ISO 3166-1 alpha-2 代码,例如 CH(当前 “{{value}}”)',
    option_unavailable: '{{label}}:选项“{{value}}”当前不可用',
    owning_company_invalid: '{{label}}:“{{value}}”不是本组织的公司,请选择类型为“公司”的业务单元(不能是集团的顶层单元),或留空',
    invalid_type_array: '{{label}}必须是数组',
    invalid_value_shape: '{{label}}的 {{type}} 值格式无效:{{detail}}',
    invalid_initial_state: '{{label}}的初始状态无效:{{value}}(允许:{{allowed}})',
    invalid_transition: '{{label}}不允许从 {{from}} 变更为 {{to}}',
    import_invalid_boolean: '{{label}}:“{{value}}”不是有效的布尔值',
    import_invalid_number: '{{label}}:“{{value}}”不是有效的数字',
    import_invalid_date: '{{label}}:“{{value}}”不是有效的日期',
    import_invalid_datetime: '{{label}}:“{{value}}”不是有效的日期时间',
    import_invalid_time: '{{label}}:“{{value}}”不是有效的时间',
    import_unknown_option: '{{label}}:“{{value}}”不是可选值之一',
    import_reference_ambiguous: '{{label}}:“{{value}}”匹配到多条记录,请改用唯一值或记录 ID',
    import_unit_ambiguous: '{{label}}:“{{value}}”对应多个单位({{codes}}),请直接填写所需单位的代码',
    import_reference_not_found: '{{label}}:未找到与“{{value}}”匹配的记录',
    import_reference_out_of_scope: '{{label}}:在 {{scope}} 下未找到与“{{value}}”匹配的记录',
    import_reference_per_company: '{{label}}:每家公司都可以有自己的“{{value}}”,按本行所属的公司无法确定指的是哪一条。请在本行写明正确的公司,或改用记录 ID',
    import_reference_scope_unqueryable: '{{label}}:无法在 {{scope}} 范围内查找“{{value}}”:该查找字段的 dependsOn 所筛选的目标字段无法用于筛选,请把这条 dependsOn 改为指向一个存储字段',
    import_duplicate_match_key: '本次导入的第 {{rows}} 行匹配键({{label}})相同,因此均未写入:每个匹配键只保留一行后重新导入',
    import_match_key_already_written: '本次导入中更早的一行已写入匹配键({{label}})相同的记录,因此本行未写入:每个匹配键只保留一行后重新导入',
    import_blank_match_key: '该行没有匹配键:每组匹配键({{label}})在该行都有空白字段',
    import_multi_value_match_key: '不能用{{label}}作为匹配键:匹配键每个字段只比较一个值,而列表或结构化值没有单一的值可比较,请改用单值字段(如编码、名称、邮箱)匹配',
    import_ambiguous_match: '匹配键({{label}})匹配到多条记录,因此该行未写入:请改用取值能唯一确定一条记录的字段匹配',
    import_non_scalar_match_key: '该行{{label}}的值是列表或对象,不能作为匹配键,因此该行未写入:每个匹配键字段请只提供一个普通值(如编码、数字、日期)',
    import_inexact_match_key: '该行{{label}}的值位数过多,数字字段无法精确保存,可能匹配到另一条记录,因此该行未写入:这么长的号码请用文本字段保存,并以该字段匹配',
    import_inexact_match_key_sent_as_number: '该行{{label}}的值以数字形式发送,位数过多,末尾几位已丢失,可能匹配到另一条记录,因此该行未写入:请以数字字符串的形式发送',
    import_outcome_unknown: '新记录的{{label}}由数据库生成,而数据库没有确认该行是否写入,它可能已经存入,也可能没有:重新导入该行之前,请先查看记录是否已存在',
    import_duplicate_in_file: '本次导入中更早的一行已使用相同的{{label}}',
    import_duplicates_among_visible: '{{label}}:只在当前用户可见的记录中查找了重复,正式导入时还会检查其他记录',
    import_duplicates_not_checked: '{{label}}:此处无法检查是否重复,正式导入时才会检查',
    import_document_refused: '该行所属的{{label}}未写入,原因在第 {{rows}} 行:修正后,请连同该{{label}}的所有行一起重新导入',
    import_document_rows_disagree: '第 {{rows}} 行是同一个{{object}},但{{label}}的内容不一致,因此未写入:请在每一行填写相同的值,或只在第一行填写',
    import_document_split: '同一个{{object}}出现在文件的不同位置(第 {{rows}} 行,{{label}}相同),因此未写入:请把它的所有行放在一起',
    import_document_already_written: '文件第 {{rows}} 行已写入同一个{{object}}({{label}}相同),因此这里未再次写入:请把它的所有行放在一起',
    import_document_no_head: '该行不属于任何{{label}}:它上面没有一行填写了{{label}},因此未写入:请在第一行填写{{label}}的各列',
    import_document_too_many_lines: '该{{label}}有 {{count}} 行明细,一次导入每个{{label}}最多写入 {{max}} 行,因此未写入',
    import_document_judged_on_import: '该{{label}}的明细只逐格检查过:合计、需要读取已存入的{{label}}的规则、现在能否改动它的明细,以及会使它不能再改动的状态值,都要到正式导入时才检查',
    import_document_outcome_unknown: '数据库没有确认该行所属的{{label}}是否写入,它可能已经存入,也可能没有:重新导入之前,请先查看它是否已存在',
    public_form_file_refused: '{{label}}不能在这里上传文件:匿名提交的公开表单不携带文件。请留空,或登录后从你的账户提供该文件。',
    anonymous_write_file_refused: '{{label}}不能在这里上传文件:匿名写入不携带文件。请留空,或登录后从你的账户提供该文件。',
  },
  'ja-JP': {
    required: '{{label}}は必須です',
    required_cleared: '{{label}}は必須項目のため、空にできません',
    required_parts: '{{label}}には{{parts}}の入力が必要です',
    address_part_street: '番地・建物名',
    address_part_city: '市区町村',
    address_part_state: '都道府県',
    address_part_postalCode: '郵便番号',
    address_part_country: '国',
    min_length: '{{label}}は {{minLength}} 文字以上で入力してください(現在 {{actual}} 文字)',
    max_length: '{{label}}は {{maxLength}} 文字以内で入力してください(現在 {{actual}} 文字)',
    min_value: '{{label}}は {{min}} 以上で入力してください',
    max_value: '{{label}}は {{max}} 以下で入力してください',
    max_scale: '{{label}}の小数点以下は {{scale}} 桁以内で入力してください(現在 {{actual}} 桁)',
    max_precision: '{{label}}は合計 {{precision}} 桁以内で入力してください(現在 {{actual}} 桁)',
    max_precision_scaled: '{{label}}は小数点以下 {{scale}} 桁を含めて合計 {{precision}} 桁以内で入力してください(現在 {{actual}} 桁)',
    invalid_email: '{{label}}は有効なメールアドレスを入力してください',
    invalid_url: '{{label}}は有効な URL(scheme://...)を入力してください',
    invalid_phone: '{{label}}は有効な電話番号を入力してください',
    invalid_color: '{{label}}は #ff0000 のような 16 進数カラー(#rgb、#rgba、#rrggbb、#rrggbbaa)で入力してください',
    invalid_vector_length: '{{label}}は {{dimensions}} 個の数値のリストで入力してください(現在 {{actual}} 個)',
    invalid_number: '{{label}}は数値で入力してください',
    invalid_number_currency_object: '{{label}}は通貨金額です。{ value, currency } のようなオブジェクトではなく、数値のみ(ADR-0104、例: 10)で入力してください。通貨はフィールドの currencyConfig で宣言します。fixed モードでは defaultCurrency、dynamic モード(既定)では組織の既定通貨です',
    invalid_boolean: '{{label}}は true または false で入力してください',
    invalid_date: '{{label}}は有効な日付(ISO-8601)を入力してください',
    invalid_datetime: '{{label}}は有効な日時(ISO-8601)を入力してください',
    invalid_date_range: '{{label}}は {{firstYear}} 年から {{lastYear}} 年までの日付を入力してください',
    invalid_datetime_range: '{{label}}は UTC の年が {{firstYear}} 年から {{lastYear}} 年までの日時を入力してください',
    invalid_time: '{{label}}は有効な時刻(HH:MM または HH:MM:SS)を入力してください',
    invalid_time_zoned: '{{label}}はタイムゾーンを持たない時刻です。Z やオフセットを外す(HH:MM または HH:MM:SS)か、時点を表すには日時フィールドを使ってください',
    invalid_option: '{{label}}は次のいずれかを指定してください:{{allowed}}',
    reference_not_found: '{{label}}:閲覧権限のある{{target}}レコードの中に、id が「{{value}}」のものはありません',
    reference_user_banned: '{{label}}:ユーザー「{{value}}」は利用停止中のため、新しいレコードを割り当てられません。有効なユーザーを選択してください',
    reference_owner_cannot_read: '{{label}}:ユーザー「{{value}}」にはこの種類のレコードを表示する権限がないため、所有者にできません。表示できるユーザーを選択してください',
    invalid_option_value: '{{label}}:「{{value}}」は指定できません(指定可能:{{allowed}})',
    invalid_option_picklist: '{{label}}は選択リスト「{{picklist}}」の値のいずれかを指定してください:{{allowed}}',
    invalid_option_value_picklist: '{{label}}:「{{value}}」は選択リスト「{{picklist}}」の値ではありません(指定可能:{{allowed}})',
    invalid_option_picklist_unresolved: '{{label}}の値は選択リスト「{{picklist}}」から取りますが、読み込まれたパッケージにこのリストがないため、値を受け付けられません',
    value_domain: '{{label}}は {{valueDomain}} 値ドメインのメンバーでなければなりません(現在「{{value}}」)',
    value_domain_iana_time_zone: '{{label}}は有効な IANA タイムゾーン識別子でなければなりません(例: Europe/Zurich、現在「{{value}}」)',
    value_domain_iso_4217_currency: '{{label}}は有効な ISO 4217 通貨コードでなければなりません(例: CHF、現在「{{value}}」)',
    value_domain_iso_3166_alpha2: '{{label}}は有効な ISO 3166-1 alpha-2 国コードでなければなりません(例: CH、現在「{{value}}」)',
    address_country_code: '{{label}}: 国コード(countryCode)は大文字 2 文字の ISO 3166-1 alpha-2 コードでなければなりません(例: CH、現在「{{value}}」)',
    option_unavailable: '{{label}}:選択肢「{{value}}」は現在利用できません',
    owning_company_invalid: '{{label}}:「{{value}}」はこの組織の会社ではありません。種別が「会社」のビジネスユニットを選択する(グループの最上位のユニットは選択できません)か、空欄にしてください',
    invalid_type_array: '{{label}}は配列で指定してください',
    invalid_value_shape: '{{label}}の {{type}} 値が不正です:{{detail}}',
    invalid_initial_state: '{{label}}の初期ステータスが不正です:{{value}}(許可:{{allowed}})',
    invalid_transition: '{{label}}は {{from}} から {{to}} へ変更できません',
    import_invalid_boolean: '{{label}}:「{{value}}」は真偽値として解釈できません',
    import_invalid_number: '{{label}}:「{{value}}」は数値として解釈できません',
    import_invalid_date: '{{label}}:「{{value}}」は日付として解釈できません',
    import_invalid_datetime: '{{label}}:「{{value}}」は日時として解釈できません',
    import_invalid_time: '{{label}}:「{{value}}」は時刻として解釈できません',
    import_unknown_option: '{{label}}:「{{value}}」は選択肢にありません',
    import_reference_ambiguous: '{{label}}:「{{value}}」に複数のレコードが一致します。一意の値かレコード ID を指定してください',
    import_unit_ambiguous: '{{label}}:「{{value}}」は複数の単位({{codes}})を指します。該当する単位のコードを入力してください',
    import_reference_not_found: '{{label}}:「{{value}}」に一致するレコードが見つかりません',
    import_reference_out_of_scope: '{{label}}:{{scope}} の範囲に「{{value}}」に一致するレコードが見つかりません',
    import_reference_per_company: '{{label}}:「{{value}}」は会社ごとに存在できるため、この行の会社からはどのレコードか確定できません。この行に正しい会社を指定するか、レコード ID を使用してください',
    import_reference_scope_unqueryable: '{{label}}:{{scope}} の範囲で「{{value}}」を検索できません。この参照項目の dependsOn が絞り込みに使う参照先の項目では絞り込めないため、その dependsOn を保存される項目に向けてください',
    import_duplicate_match_key: 'このインポートの {{rows}} 行目は一致キー({{label}})が同じため、いずれも書き込まれませんでした。キーごとに 1 行だけ残して、もう一度インポートしてください',
    import_match_key_already_written: 'このインポートの前の行が、一致キー({{label}})が同じレコードをすでに書き込むため、この行は書き込まれませんでした。キーごとに 1 行だけ残して、もう一度インポートしてください',
    import_blank_match_key: 'この行には一致キーがありません。どの一致キーの組み合わせ({{label}})にも空欄の項目があります',
    import_multi_value_match_key: '{{label}} は一致キーに使えません。一致キーは項目ごとに 1 つの値を比較しますが、リストや構造化された値を持つ項目には比較できる 1 つの値がありません。単一値の項目(コード、名前、メールアドレスなど)で照合してください',
    import_ambiguous_match: '一致キー({{label}})に一致するレコードが複数あるため、この行は書き込まれませんでした。値で 1 件のレコードを特定できる項目で照合してください',
    import_non_scalar_match_key: 'この行の {{label}} の値はリストまたはオブジェクトのため一致キーに使えず、この行は書き込まれませんでした。一致キーの各項目には単一の値(コード、数値、日付など)を指定してください',
    import_inexact_match_key: 'この行の {{label}} の値は桁数が多く、数値項目では正確に保持できません。別のレコードに一致するおそれがあるため、この行は書き込まれませんでした。このような長い番号はテキスト項目に保存し、その項目で照合してください',
    import_inexact_match_key_sent_as_number: 'この行の {{label}} の値は数値として送信されましたが、桁数が多く、すべての桁を保持できていません。別のレコードに一致するおそれがあるため、この行は書き込まれませんでした。数字の文字列として送信してください',
    import_outcome_unknown: '新しいレコードの {{label}} はデータベースが付番しますが、この行が保存されたことをデータベースから確認できなかったため、保存されている場合も、されていない場合もあります。この行をもう一度インポートする前に、レコードがあるか確認してください',
    import_duplicate_in_file: 'このインポートの前の行に同じ{{label}}があります',
    import_duplicates_among_visible: '{{label}}:重複は、閲覧できるレコードの中だけで確認しました。それ以外のレコードはインポートの実行時に確認されます',
    import_duplicates_not_checked: '{{label}}:重複はここでは確認できませんでした。インポートの実行時に確認されます',
    import_document_refused: 'この行が属する{{label}}は、{{rows}} 行目が原因で書き込まれませんでした。修正してから、その{{label}}のすべての行をもう一度インポートしてください',
    import_document_rows_disagree: '{{rows}} 行目は同じ{{object}}ですが、{{label}}の値が一致しないため、書き込まれませんでした。各行に同じ値を入力するか、最初の行だけに入力してください',
    import_document_split: '同じ{{object}}がファイル内の離れた場所にあるため({{rows}} 行目、{{label}}が同じ)、書き込まれませんでした。すべての行をまとめて並べてください',
    import_document_already_written: '同じ{{object}}はファイルの {{rows}} 行目からすでに書き込まれるため({{label}}が同じ)、ここからは書き込まれませんでした。すべての行をまとめて並べてください',
    import_document_no_head: 'この行が属する{{label}}がありません。これより上の行に{{label}}が入力されていないため、書き込まれませんでした。最初の行に{{label}}の列を入力してください',
    import_document_too_many_lines: 'この{{label}}には明細が {{count}} 行あり、1 件につきインポートできるのは {{max}} 行までのため、書き込まれませんでした',
    import_document_judged_on_import: 'この{{label}}の明細はセル単位でのみ確認されています。合計、保存済みの{{label}}を参照するルール、明細を変更できるかどうか、{{label}}を以後変更できなくする値は、インポートの実行時に確認されます',
    import_document_outcome_unknown: 'この行が属する{{label}}が保存されたことをデータベースから確認できなかったため、保存されている場合も、されていない場合もあります。もう一度インポートする前に、存在するか確認してください',
    public_form_file_refused: '{{label}}にはここでファイルを指定できません。匿名の公開フォーム送信はファイルを送れません。空欄のままにするか、サインインしてアカウントからファイルを指定してください。',
    anonymous_write_file_refused: '{{label}}にはここでファイルを指定できません。匿名の書き込みはファイルを送れません。空欄のままにするか、サインインしてアカウントからファイルを指定してください。',
  },
  'es-ES': {
    required: '{{label}} es obligatorio',
    required_cleared: '{{label}} es obligatorio y no puede vaciarse',
    required_parts: '{{label}} debe incluir {{parts}}',
    address_part_street: 'Dirección (calle)',
    address_part_city: 'Ciudad',
    address_part_state: 'Estado / Provincia',
    address_part_postalCode: 'Código postal',
    address_part_country: 'País',
    min_length: '{{label}} debe tener al menos {{minLength}} caracteres (actual: {{actual}})',
    max_length: '{{label}} no debe superar {{maxLength}} caracteres (actual: {{actual}})',
    min_value: '{{label}} debe ser mayor o igual que {{min}}',
    max_value: '{{label}} debe ser menor o igual que {{max}}',
    max_scale: '{{label}} no debe superar {{scale}} decimales (actual: {{actual}})',
    max_precision: '{{label}} no debe superar {{precision}} dígitos en total (actual: {{actual}})',
    max_precision_scaled: '{{label}} no debe superar {{precision}} dígitos en total, contando {{scale}} decimales (actual: {{actual}})',
    invalid_email: '{{label}} debe ser una dirección de correo electrónico válida',
    invalid_url: '{{label}} debe ser una URL válida (scheme://...)',
    invalid_phone: '{{label}} debe ser un número de teléfono válido',
    invalid_color: '{{label}} debe ser un color hexadecimal como #ff0000 (#rgb, #rgba, #rrggbb o #rrggbbaa)',
    invalid_vector_length: '{{label}} debe ser una lista de {{dimensions}} números (actual: {{actual}})',
    invalid_number: '{{label}} debe ser un número',
    invalid_number_currency_object: '{{label}} es un importe de moneda: escríbalo como un número sin más (ADR-0104), por ejemplo 10, no como un objeto del tipo { value, currency }. El campo declara su moneda en currencyConfig: el defaultCurrency del modo fixed o, en el modo dynamic (el predeterminado), la moneda predeterminada del inquilino',
    invalid_boolean: '{{label}} debe ser true o false',
    invalid_date: '{{label}} debe ser una fecha válida (ISO-8601)',
    invalid_datetime: '{{label}} debe ser una fecha y hora válidas (ISO-8601)',
    invalid_date_range: '{{label}} debe ser una fecha entre los años {{firstYear}} y {{lastYear}}',
    invalid_datetime_range: '{{label}} debe ser una fecha y hora cuyo año UTC esté entre los años {{firstYear}} y {{lastYear}}',
    invalid_time: '{{label}} debe ser una hora válida (HH:MM o HH:MM:SS)',
    invalid_time_zoned: '{{label}} es una hora del día sin zona horaria: quite la Z o el desfase (HH:MM o HH:MM:SS), o use un campo de fecha y hora para un instante',
    invalid_option: '{{label}} debe ser uno de: {{allowed}}',
    reference_not_found: '{{label}}: ningún registro de {{target}} que usted tenga permiso para leer tiene el id «{{value}}»',
    reference_user_banned: '{{label}}: el usuario «{{value}}» está bloqueado y no se le pueden asignar registros nuevos; elija un usuario activo',
    reference_owner_cannot_read: '{{label}}: el usuario «{{value}}» no puede ver este tipo de registro, por lo que no se le puede asignar; elija a alguien que pueda verlo',
    invalid_option_value: '{{label}}: «{{value}}» no es uno de: {{allowed}}',
    invalid_option_picklist: '{{label}} debe ser uno de los valores de la lista de selección «{{picklist}}»: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: «{{value}}» no es un valor de la lista de selección «{{picklist}}»: {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}} toma sus valores de la lista de selección «{{picklist}}», que ningún paquete cargado declara, así que no se puede aceptar ningún valor',
    value_domain: '{{label}} debe pertenecer al dominio de valores {{valueDomain}} (actual: «{{value}}»)',
    value_domain_iana_time_zone: '{{label}} debe ser un identificador de zona horaria IANA válido, p. ej. Europe/Zurich (actual: «{{value}}»)',
    value_domain_iso_4217_currency: '{{label}} debe ser un código de moneda ISO 4217 válido, p. ej. CHF (actual: «{{value}}»)',
    value_domain_iso_3166_alpha2: '{{label}} debe ser un código de país ISO 3166-1 alfa-2 válido, p. ej. CH (actual: «{{value}}»)',
    address_country_code: '{{label}}: el código de país (countryCode) debe ser un código ISO 3166-1 alfa-2 de dos letras mayúsculas, p. ej. CH (actual: «{{value}}»)',
    option_unavailable: '{{label}}: la opción «{{value}}» no está disponible',
    owning_company_invalid: '{{label}}: «{{value}}» no es una empresa de esta organización; elija una unidad de negocio de tipo Empresa que no sea la unidad superior de un grupo, o déjelo vacío',
    invalid_type_array: '{{label}} debe ser una lista de valores',
    invalid_value_shape: '{{label}} tiene un valor {{type}} no válido: {{detail}}',
    invalid_initial_state: 'Estado inicial no válido para {{label}}: {{value}} (permitidos: {{allowed}})',
    invalid_transition: 'Transición no válida para {{label}}: {{from}} → {{to}}',
    import_invalid_boolean: '{{label}}: «{{value}}» no es un booleano',
    import_invalid_number: '{{label}}: «{{value}}» no es un número',
    import_invalid_date: '{{label}}: «{{value}}» no es una fecha válida',
    import_invalid_datetime: '{{label}}: «{{value}}» no es una fecha y hora válidas',
    import_invalid_time: '{{label}}: «{{value}}» no es una hora válida',
    import_unknown_option: '{{label}}: «{{value}}» no es una opción conocida',
    import_reference_ambiguous: '{{label}}: «{{value}}» coincide con más de un registro; use un valor único o el id del registro',
    import_unit_ambiguous: '{{label}}: «{{value}}» corresponde a más de una unidad ({{codes}}); escriba el código de la que corresponda',
    import_reference_not_found: '{{label}}: ningún registro coincide con «{{value}}»',
    import_reference_out_of_scope: '{{label}}: ningún registro coincide con «{{value}}» ({{scope}})',
    import_reference_per_company: '{{label}}: cada empresa puede tener su propio «{{value}}», y la empresa de esta fila no determina a cuál se refiere. Indique la empresa correcta en la fila o use el id del registro',
    import_reference_scope_unqueryable: '{{label}}: no se pudo buscar «{{value}}» dentro de {{scope}}: el campo de destino por el que filtra el dependsOn de esta búsqueda no se puede usar como filtro, así que apunte esa entrada de dependsOn a un campo almacenado',
    import_duplicate_match_key: 'Las filas {{rows}} de esta importación tienen la misma clave de coincidencia ({{label}}), así que no se escribió ninguna: deje una sola fila por clave e importe de nuevo',
    import_match_key_already_written: 'Una fila anterior de esta importación ya escribe el registro con esta clave de coincidencia ({{label}}), así que esta fila no se escribió: deje una sola fila por clave e importe de nuevo',
    import_blank_match_key: 'La fila no tiene clave de coincidencia: cada conjunto de claves ({{label}}) tiene un campo vacío en ella',
    import_multi_value_match_key: 'La clave de coincidencia no puede usar {{label}}: una clave de coincidencia compara un valor por campo, y un campo que contiene una lista o un valor estructurado no tiene un único valor que comparar; use campos de un solo valor (un código, un nombre, un correo) en su lugar',
    import_ambiguous_match: 'La clave de coincidencia ({{label}}) coincide con más de un registro, así que la fila no se escribió: use campos cuyos valores identifiquen un solo registro',
    import_non_scalar_match_key: 'El valor de {{label}} en la fila es una lista o un objeto, así que no puede ser una clave de coincidencia y la fila no se escribió: dé a cada campo de la clave un único valor simple (un código, un número, una fecha)',
    import_inexact_match_key: 'El valor de {{label}} en la fila tiene más dígitos de los que un campo numérico guarda con exactitud, así que podría coincidir con otro registro y la fila no se escribió: guarde los números tan largos en un campo de texto y use ese campo como clave',
    import_inexact_match_key_sent_as_number: 'El valor de {{label}} en la fila se envió como un número demasiado largo para conservar todos sus dígitos, así que podría coincidir con otro registro y la fila no se escribió: envíelo como una cadena con sus dígitos',
    import_outcome_unknown: 'La base de datos asigna {{label}} a cada registro nuevo y no confirmó que esta fila se guardara, así que puede estar guardada o no: compruebe si existe el registro antes de importar la fila de nuevo',
    import_duplicate_in_file: 'Una fila anterior de esta importación ya tiene el mismo valor de {{label}}',
    import_duplicates_among_visible: '{{label}}: los duplicados se buscaron entre los registros que usted puede ver. La importación también comprueba los demás',
    import_duplicates_not_checked: '{{label}}: aquí no se pudieron comprobar los duplicados. Se comprueban al ejecutar la importación',
    import_document_refused: 'El registro de {{label}} al que pertenece esta fila no se escribió, a causa de la fila {{rows}}: corríjala e importe de nuevo el registro con todas sus filas',
    import_document_rows_disagree: 'Las filas {{rows}} nombran el mismo registro de {{object}} pero no coinciden en {{label}}, así que no se escribió: ponga el mismo valor en cada fila, o déjelo en blanco después de la primera',
    import_document_split: 'El mismo registro de {{object}} está en más de un lugar del archivo (filas {{rows}}, mismo valor en {{label}}), así que no se escribió: mantenga juntas todas sus filas',
    import_document_already_written: 'El registro de {{object}} ya se escribe desde la fila {{rows}} del archivo (mismo valor en {{label}}), así que no se volvió a escribir desde aquí: mantenga juntas todas sus filas',
    import_document_no_head: 'La fila no pertenece a ningún registro de {{label}}: ninguna fila anterior lo nombra, así que no se escribió: rellene las columnas de {{label}} en la primera fila',
    import_document_too_many_lines: 'El registro de {{label}} tiene {{count}} líneas, y una importación escribe como máximo {{max}} por registro, así que no se escribió',
    import_document_judged_on_import: 'Las líneas de este registro de {{label}} solo se comprobaron celda por celda: sus totales, las reglas que leen el registro guardado, si sus líneas se pueden cambiar y un valor que lo cierra se comprueban al ejecutar la importación',
    import_document_outcome_unknown: 'La base de datos no confirmó que el registro de {{label}} al que pertenece esta fila se guardara, así que puede estar guardado o no: compruebe si existe antes de importarlo de nuevo',
    public_form_file_refused: '{{label}} no puede recibir un archivo aquí: un envío anónimo de un formulario público no lleva archivos. Déjelo vacío, o inicie sesión y proporcione el archivo desde su cuenta.',
    anonymous_write_file_refused: '{{label}} no puede recibir un archivo aquí: una escritura anónima no lleva archivos. Déjelo vacío, o inicie sesión y proporcione el archivo desde su cuenta.',
  },
  'zh-Hant': {
    required: '{{label}}不能為空',
    required_cleared: '{{label}}為必填項，不能清空',
    required_parts: '{{label}}必須填寫{{parts}}',
    address_part_street: '街道地址',
    address_part_city: '城市',
    address_part_state: '省 / 州',
    address_part_postalCode: '郵政編碼',
    address_part_country: '國家 / 地區',
    min_length: '{{label}}至少需要 {{minLength}} 個字元（目前 {{actual}} 個）',
    max_length: '{{label}}最多 {{maxLength}} 個字元（目前 {{actual}} 個）',
    min_value: '{{label}}必須大於或等於 {{min}}',
    max_value: '{{label}}必須小於或等於 {{max}}',
    max_scale: '{{label}}最多可有 {{scale}} 位小數（目前 {{actual}} 位）',
    max_precision: '{{label}}的總位數不能超過 {{precision}} 位（目前 {{actual}} 位）',
    max_precision_scaled: '{{label}}的總位數不能超過 {{precision}} 位（以 {{scale}} 位小數計，目前 {{actual}} 位）',
    invalid_email: '{{label}}必須是有效的電子郵件地址',
    invalid_url: '{{label}}必須是有效的 URL（scheme://...）',
    invalid_phone: '{{label}}必須是有效的電話號碼',
    invalid_color: '{{label}}必須是十六進位顏色，例如 #ff0000（#rgb、#rgba、#rrggbb 或 #rrggbbaa）',
    invalid_vector_length: '{{label}}必須是由 {{dimensions}} 個數字組成的清單（目前 {{actual}} 個）',
    invalid_number: '{{label}}必須是數字',
    invalid_number_currency_object: '{{label}}是貨幣金額：請直接填寫數字（ADR-0104），例如 10，不要寫成 { value, currency } 這樣的物件。幣種在欄位的 currencyConfig 中宣告：fixed 模式使用 defaultCurrency，dynamic 模式（預設）使用組織的預設貨幣',
    invalid_boolean: '{{label}}必須是 true 或 false',
    invalid_date: '{{label}}必須是有效的日期（ISO-8601）',
    invalid_datetime: '{{label}}必須是有效的日期時間（ISO-8601）',
    invalid_date_range: '{{label}}必須是 {{firstYear}} 年至 {{lastYear}} 年之間的日期',
    invalid_datetime_range: '{{label}}必須是 UTC 年份介於 {{firstYear}} 年至 {{lastYear}} 年之間的日期時間',
    invalid_time: '{{label}}必須是有效的時間（HH:MM 或 HH:MM:SS）',
    invalid_time_zoned: '{{label}}是不含時區的時刻：請去掉 Z 或時區位移（HH:MM 或 HH:MM:SS）；若要表示某個時間點，請改用日期時間欄位',
    invalid_option: '{{label}}必須是下列值之一：{{allowed}}',
    reference_not_found: '{{label}}：在您有權讀取的{{target}}記錄中，沒有 ID 為「{{value}}」的記錄',
    reference_user_banned: '{{label}}：使用者「{{value}}」已被封禁，不能再指派新記錄，請選擇一位使用中的使用者',
    reference_owner_cannot_read: '{{label}}：使用者「{{value}}」沒有檢視這類記錄的權限，不能設為負責人，請選擇能檢視的人',
    invalid_option_value: '{{label}}：「{{value}}」不是下列值之一：{{allowed}}',
    invalid_option_picklist: '{{label}}必須是共用選項集「{{picklist}}」中的值之一：{{allowed}}',
    invalid_option_value_picklist: '{{label}}：「{{value}}」不是共用選項集「{{picklist}}」中的值：{{allowed}}',
    invalid_option_picklist_unresolved: '{{label}}的值取自共用選項集「{{picklist}}」，但已載入的軟體包都沒有宣告它，因此無法接受任何值',
    value_domain: '{{label}}必須是 {{valueDomain}} 值域的成員（目前為「{{value}}」）',
    value_domain_iana_time_zone: '{{label}}必須是有效的 IANA 時區識別碼，例如 Europe/Zurich（目前為「{{value}}」）',
    value_domain_iso_4217_currency: '{{label}}必須是有效的 ISO 4217 貨幣代碼，例如 CHF（目前為「{{value}}」）',
    value_domain_iso_3166_alpha2: '{{label}}必須是有效的 ISO 3166-1 alpha-2 國家代碼，例如 CH（目前為「{{value}}」）',
    address_country_code: '{{label}}：國家代碼（countryCode）必須是兩位大寫的 ISO 3166-1 alpha-2 代碼，例如 CH（目前為「{{value}}」）',
    option_unavailable: '{{label}}：選項「{{value}}」目前無法使用',
    owning_company_invalid: '{{label}}：「{{value}}」不是本組織的公司，請選擇類型為「公司」的業務單位（不能是集團的頂層單位），或留空',
    invalid_type_array: '{{label}}必須是由多個值組成的陣列',
    invalid_value_shape: '{{label}}的 {{type}} 值無效：{{detail}}',
    invalid_initial_state: '{{label}}的初始狀態無效：{{value}}（允許：{{allowed}}）',
    invalid_transition: '{{label}}不允許從 {{from}} 變更為 {{to}}',
    import_invalid_boolean: '{{label}}：「{{value}}」不是有效的布林值',
    import_invalid_number: '{{label}}：「{{value}}」不是有效的數字',
    import_invalid_date: '{{label}}：「{{value}}」不是有效的日期',
    import_invalid_datetime: '{{label}}：「{{value}}」不是有效的日期時間',
    import_invalid_time: '{{label}}：「{{value}}」不是有效的時間',
    import_unknown_option: '{{label}}：「{{value}}」不是可選的選項',
    import_reference_ambiguous: '{{label}}：「{{value}}」匹配到多條記錄，請使用唯一值或記錄 ID',
    import_unit_ambiguous: '{{label}}：「{{value}}」對應多個單位（{{codes}}），請直接填寫所需單位的代碼',
    import_reference_not_found: '{{label}}：找不到與「{{value}}」匹配的記錄',
    import_reference_out_of_scope: '{{label}}：在 {{scope}} 的範圍內找不到與「{{value}}」匹配的記錄',
    import_reference_per_company: '{{label}}：每家公司都可以有自己的「{{value}}」，而依本行所屬的公司無法確定指的是哪一條。請在本行寫明正確的公司，或改用記錄 ID',
    import_reference_scope_unqueryable: '{{label}}：無法在 {{scope}} 的範圍內查找「{{value}}」：此查找欄位的 dependsOn 所篩選的目標欄位不能用於篩選，請將該 dependsOn 項改為指向有儲存值的欄位',
    import_duplicate_match_key: '本次匯入的第 {{rows}} 行匹配鍵（{{label}}）相同，因此都沒有寫入：每個匹配鍵只保留一行，再重新匯入',
    import_match_key_already_written: '本次匯入中較前面的一行已寫入匹配鍵（{{label}}）相同的記錄，因此本行沒有寫入：每個匹配鍵只保留一行，再重新匯入',
    import_blank_match_key: '此行沒有匹配鍵：每一組匹配鍵（{{label}}）在此行都有空白欄位',
    import_multi_value_match_key: '不能用{{label}}作為匹配鍵：匹配鍵的每個欄位只比較一個值，而存放清單或結構化值的欄位沒有單一的值可以比較，請改用單值欄位（例如編號、名稱、電子郵件）',
    import_ambiguous_match: '匹配鍵（{{label}}）匹配到多條記錄，因此此行沒有寫入：請用能唯一識別一條記錄的欄位來匹配',
    import_non_scalar_match_key: '此行{{label}}的值是清單或物件，不能作為匹配鍵，因此此行沒有寫入：請為每個匹配鍵欄位提供一個單純的值（例如編號、數字、日期）',
    import_inexact_match_key: '此行{{label}}的值位數太多，數字欄位無法精確儲存，可能會匹配到另一條記錄，因此此行沒有寫入：這麼長的號碼請存放在文字欄位，並用該欄位匹配',
    import_inexact_match_key_sent_as_number: '此行{{label}}的值是以數字形式傳送的，位數太多而無法完整保留，可能會匹配到另一條記錄，因此此行沒有寫入：請改以數字字串的形式傳送',
    import_outcome_unknown: '新記錄的{{label}}由資料庫產生，而資料庫沒有確認此行是否已儲存，所以它可能已經儲存，也可能沒有：重新匯入此行之前，請先查看該記錄是否存在',
    import_duplicate_in_file: '本次匯入中較前面的一行已有相同的{{label}}',
    import_duplicates_among_visible: '{{label}}：只在您能看到的記錄中查找了重複，匯入時還會檢查其他記錄',
    import_duplicates_not_checked: '{{label}}：此處無法檢查是否重複，匯入時才會檢查',
    import_document_refused: '此行所屬的{{label}}沒有寫入，原因出在第 {{rows}} 行：請修正後，連同該{{label}}的所有行一起重新匯入',
    import_document_rows_disagree: '第 {{rows}} 行屬於同一個{{object}}，但{{label}}的內容不一致，因此沒有寫入：請在每一行填寫相同的值，或只在第一行填寫',
    import_document_split: '同一個{{object}}出現在檔案的不同位置（第 {{rows}} 行，{{label}}相同），因此沒有寫入：請把它的所有行放在一起',
    import_document_already_written: '檔案的第 {{rows}} 行已寫入這個{{object}}（{{label}}相同），因此這裡沒有再次寫入：請把它的所有行放在一起',
    import_document_no_head: '此行不屬於任何{{label}}：上方沒有任何一行寫明{{label}}，因此沒有寫入：請在第一行填寫{{label}}的各欄',
    import_document_too_many_lines: '此{{label}}有 {{count}} 行明細，而一次匯入最多為每個{{label}}寫入 {{max}} 行，因此沒有寫入',
    import_document_judged_on_import: '此{{label}}的明細只逐格檢查過：合計、需要讀取已儲存的{{label}}的規則、明細是否可以更改，以及會將它關閉的值，都要到匯入時才檢查',
    import_document_outcome_unknown: '資料庫沒有確認此行所屬的{{label}}是否已儲存，所以它可能已經儲存，也可能沒有：重新匯入之前，請先查看它是否存在',
    public_form_file_refused: '{{label}}在這裡不能接收檔案：匿名提交的公開表單不帶檔案。請留空，或登入後從您的帳戶提供檔案。',
    anonymous_write_file_refused: '{{label}}在這裡不能接收檔案：匿名寫入不帶檔案。請留空，或登入後從您的帳戶提供檔案。',
  },
  ar: {
    required: 'الحقل «{{label}}» مطلوب',
    required_cleared: 'الحقل «{{label}}» مطلوب ولا يمكن إفراغه',
    required_parts: 'يجب أن يتضمن الحقل «{{label}}»: {{parts}}',
    address_part_street: 'عنوان الشارع',
    address_part_city: 'المدينة',
    address_part_state: 'الولاية / المحافظة',
    address_part_postalCode: 'الرمز البريدي',
    address_part_country: 'الدولة',
    min_length: 'يجب ألا يقل عدد الأحرف في «{{label}}» عن {{minLength}} (الحالي: {{actual}})',
    max_length: 'يجب ألا يتجاوز عدد الأحرف في «{{label}}» الحد {{maxLength}} (الحالي: {{actual}})',
    min_value: 'يجب أن تكون قيمة «{{label}}» أكبر من أو تساوي {{min}}',
    max_value: 'يجب أن تكون قيمة «{{label}}» أصغر من أو تساوي {{max}}',
    max_scale: 'يجب ألا يتجاوز عدد المنازل العشرية في «{{label}}» الحد {{scale}} (الحالي: {{actual}})',
    max_precision: 'يجب ألا يتجاوز إجمالي عدد الأرقام في «{{label}}» الحد {{precision}} (الحالي: {{actual}})',
    max_precision_scaled: 'يجب ألا يتجاوز إجمالي عدد الأرقام في «{{label}}» الحد {{precision}}، مع احتساب المنازل العشرية وعددها {{scale}} (الحالي: {{actual}})',
    invalid_email: 'يجب أن يكون الحقل «{{label}}» عنوان بريد إلكتروني صالحًا',
    invalid_url: 'يجب أن يكون الحقل «{{label}}» عنوان URL صالحًا (scheme://...)',
    invalid_phone: 'يجب أن يكون الحقل «{{label}}» رقم هاتف صالحًا',
    invalid_color: 'يجب أن يكون الحقل «{{label}}» لونًا سداسيًا عشريًا مثل #ff0000 (#rgb أو #rgba أو #rrggbb أو #rrggbbaa)',
    invalid_vector_length: 'يجب أن يكون الحقل «{{label}}» قائمة أرقام عددها {{dimensions}} (الحالي: {{actual}})',
    invalid_number: 'يجب أن يكون الحقل «{{label}}» رقمًا',
    invalid_number_currency_object: 'الحقل «{{label}}» مبلغ بعملة: اكتبه رقمًا مجردًا (ADR-0104)، مثل 10، لا كائنًا مثل { value, currency }. يعلن الحقل عن عملته في currencyConfig: قيمة defaultCurrency في الوضع fixed، أو العملة الافتراضية للمؤسسة في الوضع dynamic (الافتراضي)',
    invalid_boolean: 'يجب أن تكون قيمة «{{label}}» هي true أو false',
    invalid_date: 'يجب أن يكون الحقل «{{label}}» تاريخًا صالحًا (ISO-8601)',
    invalid_datetime: 'يجب أن يكون الحقل «{{label}}» تاريخًا ووقتًا صالحين (ISO-8601)',
    invalid_date_range: 'يجب أن يكون الحقل «{{label}}» تاريخًا بين عامي {{firstYear}} و{{lastYear}}',
    invalid_datetime_range: 'يجب أن يكون الحقل «{{label}}» تاريخًا ووقتًا تقع سنته بتوقيت UTC بين عامي {{firstYear}} و{{lastYear}}',
    invalid_time: 'يجب أن يكون الحقل «{{label}}» وقتًا صالحًا (HH:MM أو HH:MM:SS)',
    invalid_time_zoned: 'الحقل «{{label}}» وقت من اليوم بلا منطقة زمنية: احذف Z أو فارق التوقيت (HH:MM أو HH:MM:SS)، أو استخدم حقل تاريخ ووقت للحظة محددة',
    invalid_option: 'يجب أن تكون قيمة «{{label}}» واحدة مما يلي: {{allowed}}',
    reference_not_found: '{{label}}: لا يوجد بين سجلات «{{target}}» التي لديك إذن بقراءتها سجل معرّفه «{{value}}»',
    reference_user_banned: '{{label}}: المستخدم «{{value}}» محظور ولا يمكن إسناد سجلات جديدة إليه؛ اختر مستخدمًا نشطًا',
    reference_owner_cannot_read: '{{label}}: لا يملك المستخدم «{{value}}» صلاحية عرض هذا النوع من السجلات، لذلك لا يمكن إسناده إليه؛ اختر شخصًا يمكنه عرضه',
    invalid_option_value: '{{label}}: القيمة «{{value}}» ليست مما يلي: {{allowed}}',
    invalid_option_picklist: 'يجب أن تكون قيمة «{{label}}» واحدة من قيم قائمة الاختيار «{{picklist}}»: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: القيمة «{{value}}» ليست من قيم قائمة الاختيار «{{picklist}}»: {{allowed}}',
    invalid_option_picklist_unresolved: 'يأخذ الحقل «{{label}}» قيمه من قائمة الاختيار «{{picklist}}» التي لا تعلن عنها أي حزمة محمّلة، لذلك لا يمكن قبول أي قيمة',
    value_domain: 'يجب أن تنتمي قيمة «{{label}}» إلى نطاق القيم {{valueDomain}} (الحالية: «{{value}}»)',
    value_domain_iana_time_zone: 'يجب أن يكون الحقل «{{label}}» معرّف منطقة زمنية صالحًا وفق IANA، مثل Europe/Zurich (القيمة الحالية: «{{value}}»)',
    value_domain_iso_4217_currency: 'يجب أن يكون الحقل «{{label}}» رمز عملة صالحًا وفق ISO 4217، مثل CHF (القيمة الحالية: «{{value}}»)',
    value_domain_iso_3166_alpha2: 'يجب أن يكون الحقل «{{label}}» رمز دولة صالحًا وفق ISO 3166-1 alpha-2، مثل CH (القيمة الحالية: «{{value}}»)',
    address_country_code: '{{label}}: يجب أن يكون رمز الدولة (countryCode) رمزًا من حرفين كبيرين وفق ISO 3166-1 alpha-2، مثل CH (القيمة الحالية: «{{value}}»)',
    option_unavailable: '{{label}}: الخيار «{{value}}» غير متاح',
    owning_company_invalid: '{{label}}: «{{value}}» ليست شركة في هذه المؤسسة؛ اختر وحدة أعمال من نوع «شركة» غير الوحدة العليا لمجموعة، أو اترك الحقل فارغًا',
    invalid_type_array: 'يجب أن يكون الحقل «{{label}}» مصفوفة من القيم',
    invalid_value_shape: 'يحتوي الحقل «{{label}}» على قيمة {{type}} غير صالحة: {{detail}}',
    invalid_initial_state: 'الحالة الأولية للحقل «{{label}}» غير صالحة: {{value}} (المسموح به: {{allowed}})',
    invalid_transition: 'لا يُسمح بتغيير «{{label}}» من {{from}} إلى {{to}}',
    import_invalid_boolean: '{{label}}: «{{value}}» ليست قيمة منطقية',
    import_invalid_number: '{{label}}: «{{value}}» ليست رقمًا صالحًا',
    import_invalid_date: '{{label}}: «{{value}}» ليست تاريخًا صالحًا',
    import_invalid_datetime: '{{label}}: «{{value}}» ليست تاريخًا ووقتًا صالحين',
    import_invalid_time: '{{label}}: «{{value}}» ليست وقتًا صالحًا',
    import_unknown_option: '{{label}}: «{{value}}» ليس خيارًا معروفًا',
    import_reference_ambiguous: '{{label}}: «{{value}}» يطابق أكثر من سجل؛ استخدم قيمة فريدة أو معرّف السجل',
    import_unit_ambiguous: '{{label}}: «{{value}}» يشير إلى أكثر من وحدة ({{codes}}): اكتب رمز الوحدة التي تقصدها',
    import_reference_not_found: '{{label}}: لا يوجد سجل يطابق «{{value}}»',
    import_reference_out_of_scope: '{{label}}: لا يوجد سجل يطابق «{{value}}» ({{scope}})',
    import_reference_per_company: '{{label}}: يمكن أن يكون لكل شركة «{{value}}» خاص بها، وشركة هذا الصف لا تحدد أيها المقصود. اذكر الشركة الصحيحة في الصف، أو استخدم معرّف السجل',
    import_reference_scope_unqueryable: '{{label}}: تعذّر البحث عن «{{value}}» ضمن {{scope}}: لا يمكن التصفية حسب الحقل الهدف الذي يستخدمه dependsOn لهذا البحث، لذلك وجّه إدخال dependsOn هذا إلى حقل مخزَّن',
    import_duplicate_match_key: 'للصفوف {{rows}} من هذا الاستيراد مفتاح المطابقة نفسه («{{label}}»)، لذلك لم يُكتب أي منها: أبقِ صفًا واحدًا لكل مفتاح ثم أعد الاستيراد',
    import_match_key_already_written: 'كتب صف سابق من هذا الاستيراد السجل الذي له مفتاح المطابقة هذا («{{label}}»)، لذلك لم يُكتب هذا الصف: أبقِ صفًا واحدًا لكل مفتاح ثم أعد الاستيراد',
    import_blank_match_key: 'ليس للصف مفتاح مطابقة: في كل مجموعة مفاتيح («{{label}}») حقل فارغ في هذا الصف',
    import_multi_value_match_key: 'لا يمكن استخدام «{{label}}» في مفتاح المطابقة: يقارن المفتاح قيمة واحدة لكل حقل، والحقل الذي يحتوي على قائمة أو قيمة مركّبة ليست له قيمة واحدة للمقارنة؛ طابق بدلًا من ذلك على حقول ذات قيمة واحدة (رمز أو اسم أو بريد إلكتروني)',
    import_ambiguous_match: 'يطابق مفتاح المطابقة («{{label}}») أكثر من سجل، لذلك لم يُكتب الصف: طابق على حقول تحدد قيمها سجلًا واحدًا',
    import_non_scalar_match_key: 'قيمة «{{label}}» في الصف قائمة أو كائن، فلا يمكن أن تكون مفتاح مطابقة ولم يُكتب الصف: أعطِ كل حقل في المفتاح قيمة بسيطة واحدة (رمزًا أو رقمًا أو تاريخًا)',
    import_inexact_match_key: 'عدد خانات قيمة «{{label}}» في الصف أكبر مما يحفظه حقل رقمي بدقة، فقد تطابق سجلًا آخر ولم يُكتب الصف: احفظ الأرقام بهذا الطول في حقل نصي وطابق على ذلك الحقل',
    import_inexact_match_key_sent_as_number: 'أُرسلت قيمة «{{label}}» في الصف كرقم أطول من أن تُحفظ كل خاناته، فقد تطابق سجلًا آخر ولم يُكتب الصف: أرسلها كسلسلة نصية من خاناتها',
    import_outcome_unknown: 'تُنشئ قاعدة البيانات بنفسها «{{label}}» لكل سجل جديد، ولم تؤكد حفظ هذا الصف، فقد يكون محفوظًا أو لا: ابحث عن السجل قبل استيراد الصف مرة أخرى',
    import_duplicate_in_file: 'في صف سابق من هذا الاستيراد القيمة نفسها للحقل «{{label}}»',
    import_duplicates_among_visible: '{{label}}: جرى البحث عن التكرارات بين السجلات التي يمكنك رؤيتها. ويتحقق الاستيراد من السجلات الأخرى أيضًا',
    import_duplicates_not_checked: '{{label}}: تعذّر التحقق من التكرارات هنا. يتحقق منها الاستيراد عند تشغيله',
    import_document_refused: 'لم يُكتب سجل «{{label}}» الذي ينتمي إليه هذا الصف، بسبب الصف {{rows}}: صحّحه ثم أعد استيراد السجل بكل صفوفه',
    import_document_rows_disagree: 'تشير الصفوف {{rows}} إلى سجل «{{object}}» نفسه لكنها لا تتفق في «{{label}}»، لذلك لم يُكتب: اكتب القيمة نفسها في كل صف، أو اتركها فارغة بعد الصف الأول',
    import_document_split: 'يوجد سجل «{{object}}» نفسه في أكثر من موضع في الملف (الصفوف {{rows}}، والقيمة نفسها في «{{label}}»)، لذلك لم يُكتب: أبقِ كل صفوفه معًا',
    import_document_already_written: 'سبق أن كُتب سجل «{{object}}» من الصف {{rows}} في الملف (القيمة نفسها في «{{label}}»)، لذلك لم يُكتب مرة أخرى من هنا: أبقِ كل صفوفه معًا',
    import_document_no_head: 'لا ينتمي الصف إلى أي سجل «{{label}}»: لا يذكره أي صف فوقه، لذلك لم يُكتب: املأ أعمدة «{{label}}» في الصف الأول',
    import_document_too_many_lines: 'عدد بنود سجل «{{label}}» هو {{count}}، ولا يكتب الاستيراد أكثر من {{max}} لكل سجل، لذلك لم يُكتب',
    import_document_judged_on_import: 'جرى التحقق من بنود سجل «{{label}}» هذا خلية بخلية فقط: أما مجاميعه، والقواعد التي تقرأ السجل المحفوظ، وإمكانية تغيير بنوده، والقيمة التي تغلقه، فيُتحقق منها عند تشغيل الاستيراد',
    import_document_outcome_unknown: 'لم تؤكد قاعدة البيانات حفظ سجل «{{label}}» الذي ينتمي إليه هذا الصف، فقد يكون محفوظًا أو لا: ابحث عنه قبل استيراده مرة أخرى',
    public_form_file_refused: 'لا يمكن للحقل «{{label}}» استلام ملف هنا: الإرسال المجهول لنموذج عام لا يحمل ملفات. اتركه فارغًا، أو سجّل الدخول وقدّم الملف من حسابك.',
    anonymous_write_file_refused: 'لا يمكن للحقل «{{label}}» استلام ملف هنا: الكتابة المجهولة لا تحمل ملفات. اتركه فارغًا، أو سجّل الدخول وقدّم الملف من حسابك.',
  },
  fr: {
    required: '{{label}} est obligatoire',
    required_cleared: '{{label}} est obligatoire et ne peut pas être vidé',
    required_parts: '{{label}} doit inclure {{parts}}',
    address_part_street: 'Adresse (rue)',
    address_part_city: 'Ville',
    address_part_state: 'État / Province',
    address_part_postalCode: 'Code postal',
    address_part_country: 'Pays',
    min_length: '{{label}} doit contenir au moins {{minLength}} caractères (actuellement : {{actual}})',
    max_length: '{{label}} doit contenir au plus {{maxLength}} caractères (actuellement : {{actual}})',
    min_value: '{{label}} doit être supérieur ou égal à {{min}}',
    max_value: '{{label}} doit être inférieur ou égal à {{max}}',
    max_scale: 'Nombre de décimales de {{label}} : {{scale}} au maximum (actuellement : {{actual}})',
    max_precision: 'Nombre total de chiffres de {{label}} : {{precision}} au maximum (actuellement : {{actual}})',
    max_precision_scaled: 'Nombre total de chiffres de {{label}} : {{precision}} au maximum, décimales comprises ({{scale}}) (actuellement : {{actual}})',
    invalid_email: '{{label}} doit être une adresse e-mail valide',
    invalid_url: '{{label}} doit être une URL valide (scheme://...)',
    invalid_phone: '{{label}} doit être un numéro de téléphone valide',
    invalid_color: '{{label}} doit être une couleur hexadécimale, par exemple #ff0000 (#rgb, #rgba, #rrggbb ou #rrggbbaa)',
    invalid_vector_length: '{{label}} doit être une liste de {{dimensions}} nombres (actuellement : {{actual}})',
    invalid_number: '{{label}} doit être un nombre',
    invalid_number_currency_object: '{{label}} est un montant en devise : saisissez-le comme un simple nombre (ADR-0104), par exemple 10, et non comme un objet du type { value, currency }. Le champ déclare sa devise dans currencyConfig : le defaultCurrency du mode fixed ou, en mode dynamic (par défaut), la devise par défaut de l’organisation',
    invalid_boolean: '{{label}} doit être true ou false',
    invalid_date: '{{label}} doit être une date valide (ISO-8601)',
    invalid_datetime: '{{label}} doit être une date et heure valide (ISO-8601)',
    invalid_date_range: '{{label}} doit être une date comprise entre les années {{firstYear}} et {{lastYear}}',
    invalid_datetime_range: '{{label}} doit être une date et heure dont l’année UTC est comprise entre {{firstYear}} et {{lastYear}}',
    invalid_time: '{{label}} doit être une heure valide (HH:MM ou HH:MM:SS)',
    invalid_time_zoned: '{{label}} est une heure de la journée sans fuseau horaire : supprimez le Z ou le décalage (HH:MM ou HH:MM:SS), ou utilisez un champ date et heure pour un instant précis',
    invalid_option: '{{label}} doit être l’une des valeurs suivantes : {{allowed}}',
    reference_not_found: '{{label}} : aucun enregistrement de {{target}} que vous êtes autorisé à lire n’a l’identifiant « {{value}} »',
    reference_user_banned: '{{label}} : l’utilisateur « {{value}} » est banni et ne peut pas recevoir de nouveaux enregistrements ; choisissez un utilisateur actif',
    reference_owner_cannot_read: '{{label}} : l’utilisateur « {{value}} » n’a pas le droit de consulter ce type d’enregistrement et ne peut donc pas en devenir le propriétaire ; choisissez une personne qui peut le consulter',
    invalid_option_value: '{{label}} : « {{value}} » ne fait pas partie des valeurs suivantes : {{allowed}}',
    invalid_option_picklist: '{{label}} doit être l’une des valeurs de la liste de sélection « {{picklist}} » : {{allowed}}',
    invalid_option_value_picklist: '{{label}} : « {{value}} » n’est pas une valeur de la liste de sélection « {{picklist}} » : {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}} prend ses valeurs dans la liste de sélection « {{picklist}} », qu’aucun package chargé ne déclare ; aucune valeur ne peut donc être acceptée',
    value_domain: '{{label}} doit appartenir au domaine de valeurs {{valueDomain}} (valeur reçue : « {{value}} »)',
    value_domain_iana_time_zone: '{{label}} doit être un identifiant de fuseau horaire IANA valide, par exemple Europe/Zurich (valeur reçue : « {{value}} »)',
    value_domain_iso_4217_currency: '{{label}} doit être un code de devise ISO 4217 valide, par exemple CHF (valeur reçue : « {{value}} »)',
    value_domain_iso_3166_alpha2: '{{label}} doit être un code pays ISO 3166-1 alpha-2 valide, par exemple CH (valeur reçue : « {{value}} »)',
    address_country_code: '{{label}} : le code pays (countryCode) doit être un code ISO 3166-1 alpha-2 de deux lettres majuscules, par exemple CH (valeur reçue : « {{value}} »)',
    option_unavailable: '{{label}} : l’option « {{value}} » n’est pas disponible',
    owning_company_invalid: '{{label}} : « {{value}} » n’est pas une entreprise de cette organisation ; choisissez une unité commerciale de nature « Entreprise » autre que l’unité de premier niveau d’un groupe, ou laissez le champ vide',
    invalid_type_array: '{{label}} doit être un tableau de valeurs',
    invalid_value_shape: '{{label}} contient une valeur {{type}} non valide : {{detail}}',
    invalid_initial_state: 'État initial non valide pour {{label}} : {{value}} (autorisés : {{allowed}})',
    invalid_transition: 'Transition non valide pour {{label}} : {{from}} → {{to}}',
    import_invalid_boolean: '{{label}} : « {{value}} » n’est pas une valeur booléenne',
    import_invalid_number: '{{label}} : « {{value}} » n’est pas un nombre valide',
    import_invalid_date: '{{label}} : « {{value}} » n’est pas une date valide',
    import_invalid_datetime: '{{label}} : « {{value}} » n’est pas une date et heure valide',
    import_invalid_time: '{{label}} : « {{value}} » n’est pas une heure valide',
    import_unknown_option: '{{label}} : « {{value}} » n’est pas une option connue',
    import_reference_ambiguous: '{{label}} : « {{value}} » correspond à plusieurs enregistrements ; utilisez une valeur unique ou l’identifiant de l’enregistrement',
    import_unit_ambiguous: '{{label}} : « {{value}} » désigne plusieurs unités ({{codes}}) : indiquez le code de celle que vous voulez',
    import_reference_not_found: '{{label}} : aucun enregistrement ne correspond à « {{value}} »',
    import_reference_out_of_scope: '{{label}} : aucun enregistrement ne correspond à « {{value}} » ({{scope}})',
    import_reference_per_company: '{{label}} : chaque entreprise peut avoir son propre « {{value}} », et l’entreprise de cette ligne ne permet pas de savoir lequel est visé. Indiquez la bonne entreprise dans la ligne, ou utilisez l’identifiant de l’enregistrement',
    import_reference_scope_unqueryable: '{{label}} : impossible de rechercher « {{value}} » dans {{scope}} : le champ cible utilisé par le dependsOn de cette recherche ne peut pas servir de filtre ; faites pointer cette entrée dependsOn vers un champ stocké',
    import_duplicate_match_key: 'Les lignes {{rows}} de cet import ont la même clé de correspondance ({{label}}) ; aucune n’a donc été écrite : gardez une seule ligne par clé et relancez l’import',
    import_match_key_already_written: 'Une ligne précédente de cet import écrit déjà l’enregistrement ayant cette clé de correspondance ({{label}}) ; cette ligne n’a donc pas été écrite : gardez une seule ligne par clé et relancez l’import',
    import_blank_match_key: 'La ligne n’a pas de clé de correspondance : chaque jeu de clés ({{label}}) y comporte un champ vide',
    import_multi_value_match_key: 'La clé de correspondance ne peut pas utiliser {{label}} : elle compare une valeur par champ, et un champ qui contient une liste ou une valeur structurée n’a pas de valeur unique à comparer ; utilisez plutôt des champs à valeur unique (un code, un nom, une adresse e-mail)',
    import_ambiguous_match: 'La clé de correspondance ({{label}}) correspond à plusieurs enregistrements ; la ligne n’a donc pas été écrite : utilisez des champs dont les valeurs identifient un seul enregistrement',
    import_non_scalar_match_key: 'La valeur de {{label}} dans la ligne est une liste ou un objet ; elle ne peut pas servir de clé de correspondance et la ligne n’a pas été écrite : donnez à chaque champ de la clé une seule valeur simple (un code, un nombre, une date)',
    import_inexact_match_key: 'La valeur de {{label}} dans la ligne comporte plus de chiffres qu’un champ numérique ne peut en conserver exactement ; elle pourrait correspondre à un autre enregistrement et la ligne n’a pas été écrite : conservez les nombres aussi longs dans un champ texte et utilisez ce champ comme clé',
    import_inexact_match_key_sent_as_number: 'La valeur de {{label}} dans la ligne a été envoyée comme un nombre trop long pour garder tous ses chiffres ; elle pourrait correspondre à un autre enregistrement et la ligne n’a pas été écrite : envoyez-la comme une chaîne de chiffres',
    import_outcome_unknown: 'La base de données attribue elle-même {{label}} à chaque nouvel enregistrement et n’a pas confirmé que cette ligne a été enregistrée ; elle l’est peut-être, ou non : cherchez l’enregistrement avant d’importer à nouveau la ligne',
    import_duplicate_in_file: 'Une ligne précédente de cet import a déjà la même valeur pour {{label}}',
    import_duplicates_among_visible: '{{label}} : les doublons ont été recherchés parmi les enregistrements que vous pouvez voir. L’import vérifie aussi les autres',
    import_duplicates_not_checked: '{{label}} : les doublons n’ont pas pu être vérifiés ici. L’import les vérifie lors de son exécution',
    import_document_refused: 'L’enregistrement « {{label}} » auquel appartient cette ligne n’a pas été écrit, à cause de la ligne {{rows}} : corrigez-la et importez à nouveau l’enregistrement avec toutes ses lignes',
    import_document_rows_disagree: 'Les lignes {{rows}} désignent le même enregistrement « {{object}} » mais ne concordent pas pour {{label}} ; il n’a donc pas été écrit : indiquez la même valeur dans chaque ligne, ou laissez-la vide après la première',
    import_document_split: 'Le même enregistrement « {{object}} » figure à plusieurs endroits du fichier (lignes {{rows}}, même valeur pour {{label}}) ; il n’a donc pas été écrit : gardez toutes ses lignes ensemble',
    import_document_already_written: 'L’enregistrement « {{object}} » est déjà écrit à partir de la ligne {{rows}} du fichier (même valeur pour {{label}}) ; il n’a donc pas été réécrit à partir d’ici : gardez toutes ses lignes ensemble',
    import_document_no_head: 'La ligne n’appartient à aucun enregistrement « {{label}} » : aucune ligne au-dessus n’en désigne un ; elle n’a donc pas été écrite : remplissez les colonnes de « {{label}} » dans la première ligne',
    import_document_too_many_lines: 'L’enregistrement « {{label}} » compte {{count}} lignes de détail, et un import en écrit au plus {{max}} par enregistrement ; il n’a donc pas été écrit',
    import_document_judged_on_import: 'Les lignes de détail de cet enregistrement « {{label}} » n’ont été vérifiées que cellule par cellule : ses totaux, les règles qui lisent l’enregistrement stocké, la possibilité de modifier ses lignes et une valeur qui le clôture sont vérifiés lors de l’exécution de l’import',
    import_document_outcome_unknown: 'La base de données n’a pas confirmé que l’enregistrement « {{label}} » auquel appartient cette ligne a été enregistré ; il l’est peut-être, ou non : cherchez-le avant de l’importer à nouveau',
    public_form_file_refused: '{{label}} ne peut pas recevoir de fichier ici : un envoi anonyme de formulaire public ne transporte aucun fichier. Laissez le champ vide, ou connectez-vous et fournissez le fichier depuis votre compte.',
    anonymous_write_file_refused: '{{label}} ne peut pas recevoir de fichier ici : une écriture anonyme ne transporte aucun fichier. Laissez le champ vide, ou connectez-vous et fournissez le fichier depuis votre compte.',
  },
  'pt-BR': {
    required: '{{label}} é obrigatório',
    required_cleared: '{{label}} é obrigatório e não pode ser esvaziado',
    required_parts: '{{label}} deve incluir {{parts}}',
    address_part_street: 'Endereço (rua)',
    address_part_city: 'Cidade',
    address_part_state: 'Estado / Província',
    address_part_postalCode: 'Código postal',
    address_part_country: 'País',
    min_length: '{{label}} deve ter pelo menos {{minLength}} caracteres (atual: {{actual}})',
    max_length: '{{label}} deve ter no máximo {{maxLength}} caracteres (atual: {{actual}})',
    min_value: '{{label}} deve ser maior ou igual a {{min}}',
    max_value: '{{label}} deve ser menor ou igual a {{max}}',
    max_scale: 'Casas decimais de {{label}}: no máximo {{scale}} (atual: {{actual}})',
    max_precision: 'Total de dígitos de {{label}}: no máximo {{precision}} (atual: {{actual}})',
    max_precision_scaled: 'Total de dígitos de {{label}}: no máximo {{precision}}, contando as casas decimais ({{scale}}) (atual: {{actual}})',
    invalid_email: '{{label}} deve ser um endereço de e-mail válido',
    invalid_url: '{{label}} deve ser uma URL válida (scheme://...)',
    invalid_phone: '{{label}} deve ser um número de telefone válido',
    invalid_color: '{{label}} deve ser uma cor hexadecimal, como #ff0000 (#rgb, #rgba, #rrggbb ou #rrggbbaa)',
    invalid_vector_length: '{{label}} deve ser uma lista de {{dimensions}} números (atual: {{actual}})',
    invalid_number: '{{label}} deve ser um número',
    invalid_number_currency_object: '{{label}} é um valor em moeda: escreva-o como um número simples (ADR-0104), por exemplo 10, e não como um objeto do tipo { value, currency }. O campo declara a moeda em currencyConfig: o defaultCurrency do modo fixed ou, no modo dynamic (o padrão), a moeda padrão da organização',
    invalid_boolean: '{{label}} deve ser true ou false',
    invalid_date: '{{label}} deve ser uma data válida (ISO-8601)',
    invalid_datetime: '{{label}} deve ser uma data e hora válida (ISO-8601)',
    invalid_date_range: '{{label}} deve ser uma data entre os anos {{firstYear}} e {{lastYear}}',
    invalid_datetime_range: '{{label}} deve ser uma data e hora cujo ano em UTC esteja entre {{firstYear}} e {{lastYear}}',
    invalid_time: '{{label}} deve ser um horário válido (HH:MM ou HH:MM:SS)',
    invalid_time_zoned: '{{label}} é um horário do dia sem fuso horário: remova o Z ou o deslocamento (HH:MM ou HH:MM:SS), ou use um campo de data e hora para um instante',
    invalid_option: '{{label}} deve ser um destes valores: {{allowed}}',
    reference_not_found: '{{label}}: nenhum registro de {{target}} que você tem permissão para ler tem o id “{{value}}”',
    reference_user_banned: '{{label}}: o usuário “{{value}}” está banido e não pode receber novos registros; escolha um usuário ativo',
    reference_owner_cannot_read: '{{label}}: o usuário “{{value}}” não pode ver este tipo de registro e, por isso, não pode recebê-lo; escolha alguém que possa vê-lo',
    invalid_option_value: '{{label}}: “{{value}}” não é um destes valores: {{allowed}}',
    invalid_option_picklist: '{{label}} deve ser um dos valores da lista de opções “{{picklist}}”: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: “{{value}}” não é um valor da lista de opções “{{picklist}}”: {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}} usa os valores da lista de opções “{{picklist}}”, que nenhum pacote carregado declara, portanto nenhum valor pode ser aceito',
    value_domain: '{{label}} deve pertencer ao domínio de valores {{valueDomain}} (recebido: “{{value}}”)',
    value_domain_iana_time_zone: '{{label}} deve ser um identificador de fuso horário IANA válido, por exemplo Europe/Zurich (recebido: “{{value}}”)',
    value_domain_iso_4217_currency: '{{label}} deve ser um código de moeda ISO 4217 válido, por exemplo CHF (recebido: “{{value}}”)',
    value_domain_iso_3166_alpha2: '{{label}} deve ser um código de país ISO 3166-1 alfa-2 válido, por exemplo CH (recebido: “{{value}}”)',
    address_country_code: '{{label}}: o código do país (countryCode) deve ser um código ISO 3166-1 alfa-2 de duas letras maiúsculas, por exemplo CH (recebido: “{{value}}”)',
    option_unavailable: '{{label}}: a opção “{{value}}” não está disponível',
    owning_company_invalid: '{{label}}: “{{value}}” não é uma empresa desta organização; escolha uma unidade de negócios do tipo Empresa que não seja a unidade de topo de um grupo, ou deixe em branco',
    invalid_type_array: '{{label}} deve ser uma lista de valores',
    invalid_value_shape: '{{label}} tem um valor {{type}} inválido: {{detail}}',
    invalid_initial_state: 'Estado inicial inválido para {{label}}: {{value}} (permitidos: {{allowed}})',
    invalid_transition: 'Transição inválida para {{label}}: {{from}} → {{to}}',
    import_invalid_boolean: '{{label}}: “{{value}}” não é um valor booleano',
    import_invalid_number: '{{label}}: “{{value}}” não é um número válido',
    import_invalid_date: '{{label}}: “{{value}}” não é uma data válida',
    import_invalid_datetime: '{{label}}: “{{value}}” não é uma data e hora válida',
    import_invalid_time: '{{label}}: “{{value}}” não é um horário válido',
    import_unknown_option: '{{label}}: “{{value}}” não é uma opção conhecida',
    import_reference_ambiguous: '{{label}}: “{{value}}” corresponde a mais de um registro; use um valor único ou o id do registro',
    import_unit_ambiguous: '{{label}}: “{{value}}” corresponde a mais de uma unidade ({{codes}}): escreva o código da que você quer',
    import_reference_not_found: '{{label}}: nenhum registro corresponde a “{{value}}”',
    import_reference_out_of_scope: '{{label}}: nenhum registro corresponde a “{{value}}” ({{scope}})',
    import_reference_per_company: '{{label}}: cada empresa pode ter seu próprio “{{value}}”, e a empresa desta linha não define a qual se refere. Informe a empresa correta na linha ou use o id do registro',
    import_reference_scope_unqueryable: '{{label}}: não foi possível procurar “{{value}}” em {{scope}}: o campo de destino pelo qual o dependsOn desta busca filtra não pode ser usado como filtro, portanto aponte essa entrada de dependsOn para um campo armazenado',
    import_duplicate_match_key: 'As linhas {{rows}} desta importação têm a mesma chave de correspondência ({{label}}), portanto nenhuma foi gravada: mantenha uma linha por chave e importe novamente',
    import_match_key_already_written: 'Uma linha anterior desta importação já grava o registro com esta chave de correspondência ({{label}}), portanto esta linha não foi gravada: mantenha uma linha por chave e importe novamente',
    import_blank_match_key: 'A linha não tem chave de correspondência: cada conjunto de chaves ({{label}}) tem um campo em branco nela',
    import_multi_value_match_key: 'A chave de correspondência não pode usar {{label}}: ela compara um valor por campo, e um campo que contém uma lista ou um valor estruturado não tem um valor único para comparar; use campos de valor único (um código, um nome, um e-mail)',
    import_ambiguous_match: 'A chave de correspondência ({{label}}) corresponde a mais de um registro, portanto a linha não foi gravada: use campos cujos valores identifiquem um único registro',
    import_non_scalar_match_key: 'O valor de {{label}} na linha é uma lista ou um objeto, portanto não pode ser chave de correspondência e a linha não foi gravada: dê a cada campo da chave um único valor simples (um código, um número, uma data)',
    import_inexact_match_key: 'O valor de {{label}} na linha tem mais dígitos do que um campo numérico guarda com exatidão, portanto poderia corresponder a outro registro e a linha não foi gravada: guarde números tão longos em um campo de texto e use esse campo como chave',
    import_inexact_match_key_sent_as_number: 'O valor de {{label}} na linha foi enviado como um número longo demais para manter todos os dígitos, portanto poderia corresponder a outro registro e a linha não foi gravada: envie-o como um texto com os seus dígitos',
    import_outcome_unknown: 'O próprio banco de dados gera {{label}} de um registro novo e não confirmou que esta linha foi salva, portanto ela pode ter sido salva ou não: procure o registro antes de importar a linha novamente',
    import_duplicate_in_file: 'Uma linha anterior desta importação já tem o mesmo valor em {{label}}',
    import_duplicates_among_visible: '{{label}}: as duplicatas foram procuradas entre os registros que você pode ver. A importação também verifica os demais',
    import_duplicates_not_checked: '{{label}}: não foi possível verificar duplicatas aqui. A importação as verifica quando é executada',
    import_document_refused: 'O registro de “{{label}}” a que esta linha pertence não foi gravado, por causa da linha {{rows}}: corrija-a e importe o registro novamente com todas as suas linhas',
    import_document_rows_disagree: 'As linhas {{rows}} indicam o mesmo registro de “{{object}}”, mas não coincidem em {{label}}, portanto ele não foi gravado: escreva o mesmo valor em cada linha ou deixe-o em branco depois da primeira',
    import_document_split: 'O mesmo registro de “{{object}}” está em mais de um lugar do arquivo (linhas {{rows}}, mesmo valor em {{label}}), portanto não foi gravado: mantenha todas as suas linhas juntas',
    import_document_already_written: 'O registro de “{{object}}” já foi gravado a partir da linha {{rows}} do arquivo (mesmo valor em {{label}}), portanto não foi gravado de novo a partir daqui: mantenha todas as suas linhas juntas',
    import_document_no_head: 'A linha não pertence a nenhum registro de “{{label}}”: nenhuma linha acima indica um, portanto ela não foi gravada: preencha as colunas de “{{label}}” na primeira linha',
    import_document_too_many_lines: 'O registro de “{{label}}” tem {{count}} itens, e uma importação grava no máximo {{max}} por registro, portanto ele não foi gravado',
    import_document_judged_on_import: 'Os itens deste registro de “{{label}}” foram verificados apenas célula por célula: seus totais, as regras que leem o registro salvo, se os itens podem ser alterados e um valor que o encerre são verificados quando a importação é executada',
    import_document_outcome_unknown: 'O banco de dados não confirmou que o registro de “{{label}}” a que esta linha pertence foi salvo, portanto ele pode ter sido salvo ou não: procure-o antes de importá-lo novamente',
    public_form_file_refused: '{{label}} não pode receber um arquivo aqui: um envio anônimo de formulário público não leva arquivos. Deixe em branco ou faça login e envie o arquivo pela sua conta.',
    anonymous_write_file_refused: '{{label}} não pode receber um arquivo aqui: uma gravação anônima não leva arquivos. Deixe em branco ou faça login e envie o arquivo pela sua conta.',
  },
  ru: {
    required: 'Поле «{{label}}» обязательно для заполнения',
    required_cleared: 'Поле «{{label}}» обязательно для заполнения, его нельзя очистить',
    required_parts: 'Поле «{{label}}» должно включать: {{parts}}',
    address_part_street: 'Улица и дом',
    address_part_city: 'Город',
    address_part_state: 'Область / штат',
    address_part_postalCode: 'Почтовый индекс',
    address_part_country: 'Страна',
    min_length: 'Число символов в поле «{{label}}» должно быть не меньше {{minLength}} (сейчас: {{actual}})',
    max_length: 'Число символов в поле «{{label}}» должно быть не больше {{maxLength}} (сейчас: {{actual}})',
    min_value: 'Значение поля «{{label}}» должно быть больше или равно {{min}}',
    max_value: 'Значение поля «{{label}}» должно быть меньше или равно {{max}}',
    max_scale: 'Число знаков после запятой в поле «{{label}}» должно быть не больше {{scale}} (сейчас: {{actual}})',
    max_precision: 'Общее число цифр в поле «{{label}}» должно быть не больше {{precision}} (сейчас: {{actual}})',
    max_precision_scaled: 'Общее число цифр в поле «{{label}}» должно быть не больше {{precision}}, включая знаки после запятой ({{scale}}) (сейчас: {{actual}})',
    invalid_email: 'Значение поля «{{label}}» должно быть корректным адресом электронной почты',
    invalid_url: 'Значение поля «{{label}}» должно быть корректным URL (scheme://...)',
    invalid_phone: 'Значение поля «{{label}}» должно быть корректным номером телефона',
    invalid_color: 'Значение поля «{{label}}» должно быть цветом в шестнадцатеричном формате, например #ff0000 (#rgb, #rgba, #rrggbb или #rrggbbaa)',
    invalid_vector_length: 'Значение поля «{{label}}» должно быть списком чисел длиной {{dimensions}} (сейчас: {{actual}})',
    invalid_number: 'Значение поля «{{label}}» должно быть числом',
    invalid_number_currency_object: 'Поле «{{label}}» содержит денежную сумму: укажите её просто числом (ADR-0104), например 10, а не объектом вида { value, currency }. Валюта поля задаётся в currencyConfig: в режиме fixed это defaultCurrency, а в режиме dynamic (по умолчанию) — валюта организации по умолчанию',
    invalid_boolean: 'Значение поля «{{label}}» должно быть true или false',
    invalid_date: 'Значение поля «{{label}}» должно быть корректной датой (ISO-8601)',
    invalid_datetime: 'Значение поля «{{label}}» должно быть корректной датой и временем (ISO-8601)',
    invalid_date_range: 'Значение поля «{{label}}» должно быть датой, год которой от {{firstYear}} до {{lastYear}}',
    invalid_datetime_range: 'Значение поля «{{label}}» должно быть датой и временем, год которых по UTC от {{firstYear}} до {{lastYear}}',
    invalid_time: 'Значение поля «{{label}}» должно быть корректным временем (HH:MM или HH:MM:SS)',
    invalid_time_zoned: 'Поле «{{label}}» содержит время суток без часового пояса: уберите Z или смещение (HH:MM или HH:MM:SS), а для момента времени используйте поле даты и времени',
    invalid_option: 'Значение поля «{{label}}» должно быть одним из следующих: {{allowed}}',
    reference_not_found: '{{label}}: среди записей «{{target}}», которые вам разрешено читать, нет записи с идентификатором «{{value}}»',
    reference_user_banned: '{{label}}: пользователь «{{value}}» заблокирован, назначать ему новые записи нельзя; выберите активного пользователя',
    reference_owner_cannot_read: '{{label}}: у пользователя «{{value}}» нет права просматривать записи этого типа, поэтому передать ему запись нельзя; выберите того, кто может их просматривать',
    invalid_option_value: '{{label}}: «{{value}}» не входит в число допустимых значений: {{allowed}}',
    invalid_option_picklist: 'Значение поля «{{label}}» должно быть одним из значений списка вариантов «{{picklist}}»: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: «{{value}}» не входит в список вариантов «{{picklist}}»: {{allowed}}',
    invalid_option_picklist_unresolved: 'Поле «{{label}}» берёт значения из списка вариантов «{{picklist}}», который не объявлен ни в одном загруженном пакете, поэтому никакое значение не может быть принято',
    value_domain: 'Значение поля «{{label}}» должно принадлежать домену значений {{valueDomain}} (получено: «{{value}}»)',
    value_domain_iana_time_zone: 'Значение поля «{{label}}» должно быть корректным идентификатором часового пояса IANA, например Europe/Zurich (получено: «{{value}}»)',
    value_domain_iso_4217_currency: 'Значение поля «{{label}}» должно быть корректным кодом валюты ISO 4217, например CHF (получено: «{{value}}»)',
    value_domain_iso_3166_alpha2: 'Значение поля «{{label}}» должно быть корректным кодом страны ISO 3166-1 alpha-2, например CH (получено: «{{value}}»)',
    address_country_code: '{{label}}: код страны (countryCode) должен быть кодом ISO 3166-1 alpha-2 из двух заглавных букв, например CH (получено: «{{value}}»)',
    option_unavailable: '{{label}}: вариант «{{value}}» недоступен',
    owning_company_invalid: '{{label}}: «{{value}}» не является компанией этой организации; выберите бизнес-подразделение типа «Компания», кроме верхнего подразделения группы, или оставьте поле пустым',
    invalid_type_array: 'Значение поля «{{label}}» должно быть массивом значений',
    invalid_value_shape: 'Поле «{{label}}» содержит недопустимое значение типа {{type}}: {{detail}}',
    invalid_initial_state: 'Недопустимое начальное состояние поля «{{label}}»: {{value}} (допустимые: {{allowed}})',
    invalid_transition: 'Недопустимый переход для поля «{{label}}»: {{from}} → {{to}}',
    import_invalid_boolean: '{{label}}: «{{value}}» не является логическим значением',
    import_invalid_number: '{{label}}: «{{value}}» не является допустимым числом',
    import_invalid_date: '{{label}}: «{{value}}» не является допустимой датой',
    import_invalid_datetime: '{{label}}: «{{value}}» не является допустимыми датой и временем',
    import_invalid_time: '{{label}}: «{{value}}» не является допустимым временем',
    import_unknown_option: '{{label}}: варианта «{{value}}» нет в списке',
    import_reference_ambiguous: '{{label}}: «{{value}}» соответствует нескольким записям; используйте уникальное значение или идентификатор записи',
    import_unit_ambiguous: '{{label}}: «{{value}}» соответствует нескольким единицам измерения ({{codes}}): укажите код нужной',
    import_reference_not_found: '{{label}}: нет записи, соответствующей «{{value}}»',
    import_reference_out_of_scope: '{{label}}: нет записи, соответствующей «{{value}}» ({{scope}})',
    import_reference_per_company: '{{label}}: у каждой компании может быть свой вариант «{{value}}», и по компании этой строки нельзя понять, какой имеется в виду. Укажите в строке нужную компанию или используйте идентификатор записи',
    import_reference_scope_unqueryable: '{{label}}: не удалось найти «{{value}}» в пределах {{scope}}: по целевому полю, которое использует dependsOn этого поиска, нельзя фильтровать, поэтому укажите в этом элементе dependsOn хранимое поле',
    import_duplicate_match_key: 'У строк {{rows}} этого импорта одинаковый ключ сопоставления ({{label}}), поэтому ни одна из них не записана: оставьте по одной строке на ключ и повторите импорт',
    import_match_key_already_written: 'Более ранняя строка этого импорта уже записывает запись с этим ключом сопоставления ({{label}}), поэтому эта строка не записана: оставьте по одной строке на ключ и повторите импорт',
    import_blank_match_key: 'У строки нет ключа сопоставления: в каждом наборе ключей ({{label}}) есть поле, пустое в этой строке',
    import_multi_value_match_key: 'В ключе сопоставления нельзя использовать {{label}}: ключ сравнивает по одному значению на поле, а у поля со списком или структурированным значением нет единственного значения для сравнения; используйте поля с одним значением (код, имя, адрес электронной почты)',
    import_ambiguous_match: 'Ключ сопоставления ({{label}}) соответствует нескольким записям, поэтому строка не записана: сопоставляйте по полям, значения которых определяют одну запись',
    import_non_scalar_match_key: 'Значение {{label}} в строке — список или объект, оно не может быть ключом сопоставления, поэтому строка не записана: укажите для каждого поля ключа одно простое значение (код, число, дату)',
    import_inexact_match_key: 'В значении {{label}} в строке больше цифр, чем числовое поле хранит точно, оно могло бы совпасть с другой записью, поэтому строка не записана: храните такие длинные номера в текстовом поле и сопоставляйте по нему',
    import_inexact_match_key_sent_as_number: 'Значение {{label}} в строке передано числом, слишком длинным, чтобы сохранить все цифры, оно могло бы совпасть с другой записью, поэтому строка не записана: передайте его строкой из цифр',
    import_outcome_unknown: 'База данных сама создаёт {{label}} новой записи и не подтвердила, что эта строка сохранена, поэтому она могла сохраниться, а могла и нет: найдите запись, прежде чем импортировать строку ещё раз',
    import_duplicate_in_file: 'В более ранней строке этого импорта уже есть такое же значение поля «{{label}}»',
    import_duplicates_among_visible: '{{label}}: дубликаты искали среди записей, которые вы видите. Импорт проверяет и остальные',
    import_duplicates_not_checked: '{{label}}: здесь не удалось проверить дубликаты. Импорт проверяет их при выполнении',
    import_document_refused: 'Запись «{{label}}», к которой относится эта строка, не записана из-за строки {{rows}}: исправьте её и снова импортируйте запись со всеми её строками',
    import_document_rows_disagree: 'Строки {{rows}} указывают на одну и ту же запись «{{object}}», но расходятся в {{label}}, поэтому она не записана: укажите одно и то же значение в каждой строке или оставьте его пустым после первой',
    import_document_split: 'Одна и та же запись «{{object}}» находится в нескольких местах файла (строки {{rows}}, одинаковое значение {{label}}), поэтому она не записана: держите все её строки вместе',
    import_document_already_written: 'Запись «{{object}}» уже записана из строки {{rows}} файла (одинаковое значение {{label}}), поэтому отсюда она повторно не записана: держите все её строки вместе',
    import_document_no_head: 'Строка не относится ни к одной записи «{{label}}»: ни одна строка выше её не указывает, поэтому строка не записана: заполните столбцы «{{label}}» в первой строке',
    import_document_too_many_lines: 'В записи «{{label}}» позиций: {{count}}, а импорт записывает для одной не больше {{max}}, поэтому она не записана',
    import_document_judged_on_import: 'Позиции этой записи «{{label}}» проверены только по ячейкам: её итоги, правила, которые читают сохранённую запись, возможность менять её позиции и значение, которое её закрывает, проверяются при выполнении импорта',
    import_document_outcome_unknown: 'База данных не подтвердила, что запись «{{label}}», к которой относится эта строка, сохранена, поэтому она могла сохраниться, а могла и нет: найдите её, прежде чем импортировать ещё раз',
    public_form_file_refused: 'Поле «{{label}}» не может принять файл здесь: анонимная отправка публичной формы не передаёт файлы. Оставьте поле пустым или войдите в систему и добавьте файл из своей учётной записи.',
    anonymous_write_file_refused: 'Поле «{{label}}» не может принять файл здесь: анонимная запись не передаёт файлы. Оставьте поле пустым или войдите в систему и добавьте файл из своей учётной записи.',
  },
  de: {
    required: '{{label}} ist erforderlich',
    required_cleared: '{{label}} ist erforderlich und kann nicht geleert werden',
    required_parts: '{{label}} muss {{parts}} enthalten',
    address_part_street: 'Straße und Hausnummer',
    address_part_city: 'Stadt',
    address_part_state: 'Bundesland / Provinz',
    address_part_postalCode: 'Postleitzahl',
    address_part_country: 'Land',
    min_length: '{{label}} muss mindestens {{minLength}} Zeichen lang sein (aktuell: {{actual}})',
    max_length: '{{label}} darf höchstens {{maxLength}} Zeichen lang sein (aktuell: {{actual}})',
    min_value: '{{label}} muss größer oder gleich {{min}} sein',
    max_value: '{{label}} muss kleiner oder gleich {{max}} sein',
    max_scale: 'Nachkommastellen in {{label}}: höchstens {{scale}} (aktuell: {{actual}})',
    max_precision: 'Ziffern insgesamt in {{label}}: höchstens {{precision}} (aktuell: {{actual}})',
    max_precision_scaled: 'Ziffern insgesamt in {{label}}: höchstens {{precision}}, Nachkommastellen ({{scale}}) mitgezählt (aktuell: {{actual}})',
    invalid_email: '{{label}} muss eine gültige E-Mail-Adresse sein',
    invalid_url: '{{label}} muss eine gültige URL sein (scheme://...)',
    invalid_phone: '{{label}} muss eine gültige Telefonnummer sein',
    invalid_color: '{{label}} muss eine Hex-Farbe sein, z. B. #ff0000 (#rgb, #rgba, #rrggbb oder #rrggbbaa)',
    invalid_vector_length: '{{label}} muss eine Liste von {{dimensions}} Zahlen sein (aktuell: {{actual}})',
    invalid_number: '{{label}} muss eine Zahl sein',
    invalid_number_currency_object: '{{label}} ist ein Währungsbetrag: Geben Sie ihn als einfache Zahl an (ADR-0104), z. B. 10, nicht als Objekt wie { value, currency }. Das Feld legt seine Währung in currencyConfig fest: die defaultCurrency im Modus fixed oder im Modus dynamic (Standard) die Standardwährung der Organisation',
    invalid_boolean: '{{label}} muss true oder false sein',
    invalid_date: '{{label}} muss ein gültiges Datum sein (ISO-8601)',
    invalid_datetime: '{{label}} muss ein gültiges Datum mit Uhrzeit sein (ISO-8601)',
    invalid_date_range: '{{label}} muss ein Datum in den Jahren {{firstYear}} bis {{lastYear}} sein',
    invalid_datetime_range: '{{label}} muss ein Datum mit Uhrzeit sein, dessen UTC-Jahr zwischen {{firstYear}} und {{lastYear}} liegt',
    invalid_time: '{{label}} muss eine gültige Uhrzeit sein (HH:MM oder HH:MM:SS)',
    invalid_time_zoned: '{{label}} ist eine Uhrzeit ohne Zeitzone: Entfernen Sie das Z oder den Versatz (HH:MM oder HH:MM:SS), oder verwenden Sie für einen Zeitpunkt ein Feld für Datum und Uhrzeit',
    invalid_option: '{{label}} muss einer dieser Werte sein: {{allowed}}',
    reference_not_found: '{{label}}: Unter den Datensätzen von {{target}}, die Sie lesen dürfen, hat keiner die ID „{{value}}“',
    reference_user_banned: '{{label}}: Der Benutzer „{{value}}“ ist gesperrt und kann keine neuen Datensätze zugewiesen bekommen. Wählen Sie einen aktiven Benutzer',
    reference_owner_cannot_read: '{{label}}: Der Benutzer „{{value}}“ darf Datensätze dieser Art nicht ansehen und kann daher nicht Besitzer werden. Wählen Sie jemanden, der sie ansehen darf',
    invalid_option_value: '{{label}}: „{{value}}“ ist keiner dieser Werte: {{allowed}}',
    invalid_option_picklist: '{{label}} muss einer der Werte der Auswahlliste „{{picklist}}“ sein: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: „{{value}}“ ist kein Wert der Auswahlliste „{{picklist}}“: {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}} bezieht seine Werte aus der Auswahlliste „{{picklist}}“, die kein geladenes Paket deklariert. Daher kann kein Wert angenommen werden',
    value_domain: '{{label}} muss zum Wertebereich {{valueDomain}} gehören (erhalten: „{{value}}“)',
    value_domain_iana_time_zone: '{{label}} muss ein gültiger IANA-Zeitzonenbezeichner sein, z. B. Europe/Zurich (erhalten: „{{value}}“)',
    value_domain_iso_4217_currency: '{{label}} muss ein gültiger Währungscode nach ISO 4217 sein, z. B. CHF (erhalten: „{{value}}“)',
    value_domain_iso_3166_alpha2: '{{label}} muss ein gültiger Ländercode nach ISO 3166-1 alpha-2 sein, z. B. CH (erhalten: „{{value}}“)',
    address_country_code: '{{label}}: Der Ländercode (countryCode) muss ein Code nach ISO 3166-1 alpha-2 aus zwei Großbuchstaben sein, z. B. CH (erhalten: „{{value}}“)',
    option_unavailable: '{{label}}: Die Option „{{value}}“ ist nicht verfügbar',
    owning_company_invalid: '{{label}}: „{{value}}“ ist kein Unternehmen dieser Organisation. Wählen Sie eine Geschäftseinheit der Art „Unternehmen“, die nicht die oberste Einheit einer Gruppe ist, oder lassen Sie das Feld leer',
    invalid_type_array: '{{label}} muss ein Array von Werten sein',
    invalid_value_shape: '{{label}} enthält einen ungültigen Wert vom Typ {{type}}: {{detail}}',
    invalid_initial_state: 'Ungültiger Anfangsstatus für {{label}}: {{value}} (zulässig: {{allowed}})',
    invalid_transition: 'Ungültiger Statuswechsel für {{label}}: {{from}} → {{to}}',
    import_invalid_boolean: '{{label}}: „{{value}}“ ist kein Wahrheitswert',
    import_invalid_number: '{{label}}: „{{value}}“ ist keine gültige Zahl',
    import_invalid_date: '{{label}}: „{{value}}“ ist kein gültiges Datum',
    import_invalid_datetime: '{{label}}: „{{value}}“ ist kein gültiges Datum mit Uhrzeit',
    import_invalid_time: '{{label}}: „{{value}}“ ist keine gültige Uhrzeit',
    import_unknown_option: '{{label}}: „{{value}}“ ist keine bekannte Option',
    import_reference_ambiguous: '{{label}}: „{{value}}“ passt zu mehreren Datensätzen. Verwenden Sie einen eindeutigen Wert oder die Datensatz-ID',
    import_unit_ambiguous: '{{label}}: „{{value}}“ bezeichnet mehrere Einheiten ({{codes}}): Geben Sie den Code der gemeinten Einheit an',
    import_reference_not_found: '{{label}}: Kein Datensatz passt zu „{{value}}“',
    import_reference_out_of_scope: '{{label}}: Kein Datensatz passt zu „{{value}}“ ({{scope}})',
    import_reference_per_company: '{{label}}: Jedes Unternehmen kann ein eigenes „{{value}}“ haben, und aus dem Unternehmen dieser Zeile geht nicht hervor, welches gemeint ist. Geben Sie in der Zeile das richtige Unternehmen an, oder verwenden Sie die Datensatz-ID',
    import_reference_scope_unqueryable: '{{label}}: „{{value}}“ konnte innerhalb von {{scope}} nicht gesucht werden: Nach dem Zielfeld, das dependsOn für diese Suche verwendet, kann nicht gefiltert werden. Verweisen Sie mit diesem dependsOn-Eintrag auf ein gespeichertes Feld',
    import_duplicate_match_key: 'Die Zeilen {{rows}} dieses Imports haben denselben Abgleichsschlüssel ({{label}}), daher wurde keine davon geschrieben: Behalten Sie eine Zeile pro Schlüssel und importieren Sie erneut',
    import_match_key_already_written: 'Eine frühere Zeile dieses Imports schreibt bereits den Datensatz mit diesem Abgleichsschlüssel ({{label}}), daher wurde diese Zeile nicht geschrieben: Behalten Sie eine Zeile pro Schlüssel und importieren Sie erneut',
    import_blank_match_key: 'Die Zeile hat keinen Abgleichsschlüssel: In jedem Schlüsselsatz ({{label}}) ist in dieser Zeile ein Feld leer',
    import_multi_value_match_key: 'Der Abgleichsschlüssel kann {{label}} nicht verwenden: Er vergleicht einen Wert pro Feld, und ein Feld mit einer Liste oder einem strukturierten Wert hat keinen einzelnen Wert zum Vergleichen. Verwenden Sie stattdessen Felder mit genau einem Wert (einen Code, einen Namen, eine E-Mail-Adresse)',
    import_ambiguous_match: 'Der Abgleichsschlüssel ({{label}}) passt zu mehreren Datensätzen, daher wurde die Zeile nicht geschrieben: Verwenden Sie Felder, deren Werte genau einen Datensatz bestimmen',
    import_non_scalar_match_key: 'Der Wert für {{label}} in der Zeile ist eine Liste oder ein Objekt und kann daher kein Abgleichsschlüssel sein. Die Zeile wurde nicht geschrieben: Geben Sie jedem Schlüsselfeld einen einzelnen einfachen Wert (einen Code, eine Zahl, ein Datum)',
    import_inexact_match_key: 'Der Wert für {{label}} in der Zeile hat mehr Ziffern, als ein Zahlenfeld genau speichert, und könnte daher zu einem anderen Datensatz passen. Die Zeile wurde nicht geschrieben: Speichern Sie so lange Nummern in einem Textfeld und gleichen Sie über dieses Feld ab',
    import_inexact_match_key_sent_as_number: 'Der Wert für {{label}} in der Zeile wurde als Zahl gesendet, die zu lang ist, um alle Ziffern zu behalten, und könnte daher zu einem anderen Datensatz passen. Die Zeile wurde nicht geschrieben: Senden Sie ihn als Zeichenfolge aus seinen Ziffern',
    import_outcome_unknown: 'Die Datenbank vergibt {{label}} eines neuen Datensatzes selbst und hat nicht bestätigt, dass diese Zeile gespeichert wurde. Sie kann also gespeichert sein oder nicht: Suchen Sie den Datensatz, bevor Sie die Zeile erneut importieren',
    import_duplicate_in_file: 'Eine frühere Zeile dieses Imports hat bereits denselben Wert für {{label}}',
    import_duplicates_among_visible: '{{label}}: Duplikate wurden unter den Datensätzen gesucht, die Sie sehen können. Der Import prüft auch die übrigen',
    import_duplicates_not_checked: '{{label}}: Duplikate konnten hier nicht geprüft werden. Der Import prüft sie bei der Ausführung',
    import_document_refused: 'Der Datensatz „{{label}}“, zu dem diese Zeile gehört, wurde wegen Zeile {{rows}} nicht geschrieben: Korrigieren Sie sie und importieren Sie den Datensatz mit allen seinen Zeilen erneut',
    import_document_rows_disagree: 'Die Zeilen {{rows}} nennen denselben Datensatz „{{object}}“, stimmen aber bei {{label}} nicht überein, daher wurde er nicht geschrieben: Tragen Sie in jeder Zeile denselben Wert ein, oder lassen Sie ihn nach der ersten leer',
    import_document_split: 'Derselbe Datensatz „{{object}}“ steht an mehreren Stellen der Datei (Zeilen {{rows}}, gleicher Wert für {{label}}), daher wurde er nicht geschrieben: Lassen Sie alle seine Zeilen zusammen',
    import_document_already_written: 'Der Datensatz „{{object}}“ wird bereits aus Zeile {{rows}} der Datei geschrieben (gleicher Wert für {{label}}), daher wurde er von hier aus nicht noch einmal geschrieben: Lassen Sie alle seine Zeilen zusammen',
    import_document_no_head: 'Die Zeile gehört zu keinem Datensatz „{{label}}“: Keine Zeile darüber nennt einen, daher wurde sie nicht geschrieben: Füllen Sie die Spalten von „{{label}}“ in der ersten Zeile aus',
    import_document_too_many_lines: 'Der Datensatz „{{label}}“ hat {{count}} Positionen, und ein Import schreibt höchstens {{max}} pro Datensatz, daher wurde er nicht geschrieben',
    import_document_judged_on_import: 'Die Positionen dieses Datensatzes „{{label}}“ wurden nur Zelle für Zelle geprüft: Seine Summen, die Regeln, die den gespeicherten Datensatz lesen, ob seine Positionen geändert werden dürfen und ein Wert, der ihn abschließt, werden bei der Ausführung des Imports geprüft',
    import_document_outcome_unknown: 'Die Datenbank hat nicht bestätigt, dass der Datensatz „{{label}}“, zu dem diese Zeile gehört, gespeichert wurde. Er kann also gespeichert sein oder nicht: Suchen Sie ihn, bevor Sie ihn erneut importieren',
    public_form_file_refused: '{{label}} kann hier keine Datei aufnehmen: Eine anonyme Übermittlung eines öffentlichen Formulars enthält keine Datei. Lassen Sie das Feld leer, oder melden Sie sich an und stellen Sie die Datei über Ihr Konto bereit.',
    anonymous_write_file_refused: '{{label}} kann hier keine Datei aufnehmen: Ein anonymer Schreibvorgang enthält keine Datei. Lassen Sie das Feld leer, oder melden Sie sich an und stellen Sie die Datei über Ihr Konto bereit.',
  },
  ko: {
    required: '{{label}}은(는) 필수입니다',
    required_cleared: '{{label}}은(는) 필수이므로 비울 수 없습니다',
    required_parts: '{{label}}에는 {{parts}}을(를) 입력해야 합니다',
    address_part_street: '도로명 주소',
    address_part_city: '시/군/구',
    address_part_state: '시/도',
    address_part_postalCode: '우편번호',
    address_part_country: '국가',
    min_length: '{{label}}은(는) 최소 {{minLength}}자 이상이어야 합니다(현재 {{actual}}자)',
    max_length: '{{label}}은(는) 최대 {{maxLength}}자까지 가능합니다(현재 {{actual}}자)',
    min_value: '{{label}}은(는) {{min}} 이상이어야 합니다',
    max_value: '{{label}}은(는) {{max}} 이하여야 합니다',
    max_scale: '{{label}}의 소수 자릿수는 최대 {{scale}}자리입니다(현재 {{actual}}자리)',
    max_precision: '{{label}}의 전체 자릿수는 최대 {{precision}}자리입니다(현재 {{actual}}자리)',
    max_precision_scaled: '{{label}}의 전체 자릿수는 소수 {{scale}}자리를 포함하여 최대 {{precision}}자리입니다(현재 {{actual}}자리)',
    invalid_email: '{{label}}은(는) 유효한 이메일 주소여야 합니다',
    invalid_url: '{{label}}은(는) 유효한 URL이어야 합니다(scheme://...)',
    invalid_phone: '{{label}}은(는) 유효한 전화번호여야 합니다',
    invalid_color: '{{label}}은(는) #ff0000과 같은 16진수 색상이어야 합니다(#rgb, #rgba, #rrggbb 또는 #rrggbbaa)',
    invalid_vector_length: '{{label}}은(는) 숫자 {{dimensions}}개로 이루어진 목록이어야 합니다(현재 {{actual}}개)',
    invalid_number: '{{label}}은(는) 숫자여야 합니다',
    invalid_number_currency_object: '{{label}}은(는) 통화 금액입니다. { value, currency } 같은 객체가 아니라 10처럼 숫자만 입력하세요(ADR-0104). 통화는 필드의 currencyConfig에서 선언합니다. fixed 모드에서는 defaultCurrency를, dynamic 모드(기본값)에서는 조직의 기본 통화를 사용합니다',
    invalid_boolean: '{{label}}은(는) true 또는 false여야 합니다',
    invalid_date: '{{label}}은(는) 유효한 날짜여야 합니다(ISO-8601)',
    invalid_datetime: '{{label}}은(는) 유효한 날짜 및 시간이어야 합니다(ISO-8601)',
    invalid_date_range: '{{label}}은(는) {{firstYear}}년부터 {{lastYear}}년 사이의 날짜여야 합니다',
    invalid_datetime_range: '{{label}}은(는) UTC 기준 연도가 {{firstYear}}년부터 {{lastYear}}년 사이인 날짜 및 시간이어야 합니다',
    invalid_time: '{{label}}은(는) 유효한 시간이어야 합니다(HH:MM 또는 HH:MM:SS)',
    invalid_time_zoned: '{{label}}은(는) 시간대가 없는 시각입니다. Z나 오프셋을 빼거나(HH:MM 또는 HH:MM:SS), 특정 시점을 나타내려면 날짜 및 시간 필드를 사용하세요',
    invalid_option: '{{label}}은(는) 다음 값 중 하나여야 합니다: {{allowed}}',
    reference_not_found: '{{label}}: 읽기 권한이 있는 {{target}} 레코드 중에 ID가 “{{value}}”인 레코드가 없습니다',
    reference_user_banned: '{{label}}: 사용자 “{{value}}”은(는) 차단되어 새 레코드를 할당할 수 없습니다. 활성 사용자를 선택하세요',
    reference_owner_cannot_read: '{{label}}: 사용자 “{{value}}”은(는) 이 종류의 레코드를 볼 권한이 없어 소유자로 지정할 수 없습니다. 볼 수 있는 사용자를 선택하세요',
    invalid_option_value: '{{label}}: “{{value}}”은(는) 다음 값 중 하나가 아닙니다: {{allowed}}',
    invalid_option_picklist: '{{label}}은(는) 선택 목록 “{{picklist}}”의 값 중 하나여야 합니다: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: “{{value}}”은(는) 선택 목록 “{{picklist}}”의 값이 아닙니다: {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}}은(는) 선택 목록 “{{picklist}}”의 값을 사용하지만, 로드된 패키지 중 이 목록을 선언한 것이 없어 어떤 값도 받을 수 없습니다',
    value_domain: '{{label}}은(는) {{valueDomain}} 값 도메인에 속해야 합니다(입력값: “{{value}}”)',
    value_domain_iana_time_zone: '{{label}}은(는) Europe/Zurich와 같은 유효한 IANA 시간대 식별자여야 합니다(입력값: “{{value}}”)',
    value_domain_iso_4217_currency: '{{label}}은(는) CHF와 같은 유효한 ISO 4217 통화 코드여야 합니다(입력값: “{{value}}”)',
    value_domain_iso_3166_alpha2: '{{label}}은(는) CH와 같은 유효한 ISO 3166-1 alpha-2 국가 코드여야 합니다(입력값: “{{value}}”)',
    address_country_code: '{{label}}: 국가 코드(countryCode)는 CH와 같은 대문자 두 글자의 ISO 3166-1 alpha-2 코드여야 합니다(입력값: “{{value}}”)',
    option_unavailable: '{{label}}: 옵션 “{{value}}”은(는) 사용할 수 없습니다',
    owning_company_invalid: '{{label}}: “{{value}}”은(는) 이 조직의 회사가 아닙니다. 그룹의 최상위 사업부가 아니면서 유형이 “회사”인 사업부를 선택하거나 비워 두세요',
    invalid_type_array: '{{label}}은(는) 값의 배열이어야 합니다',
    invalid_value_shape: '{{label}}의 {{type}} 값이 유효하지 않습니다: {{detail}}',
    invalid_initial_state: '{{label}}의 초기 상태가 유효하지 않습니다: {{value}}(허용: {{allowed}})',
    invalid_transition: '{{label}}은(는) 다음과 같이 변경할 수 없습니다: {{from}} → {{to}}',
    import_invalid_boolean: '{{label}}: “{{value}}”은(는) 유효한 참/거짓 값이 아닙니다',
    import_invalid_number: '{{label}}: “{{value}}”은(는) 유효한 숫자가 아닙니다',
    import_invalid_date: '{{label}}: “{{value}}”은(는) 유효한 날짜가 아닙니다',
    import_invalid_datetime: '{{label}}: “{{value}}”은(는) 유효한 날짜 및 시간이 아닙니다',
    import_invalid_time: '{{label}}: “{{value}}”은(는) 유효한 시간이 아닙니다',
    import_unknown_option: '{{label}}: “{{value}}”은(는) 알 수 없는 옵션입니다',
    import_reference_ambiguous: '{{label}}: “{{value}}”이(가) 여러 레코드와 일치합니다. 고유한 값이나 레코드 ID를 사용하세요',
    import_unit_ambiguous: '{{label}}: “{{value}}”에 해당하는 단위가 여러 개입니다({{codes}}). 원하는 단위의 코드를 입력하세요',
    import_reference_not_found: '{{label}}: “{{value}}”과(와) 일치하는 레코드가 없습니다',
    import_reference_out_of_scope: '{{label}}: “{{value}}”과(와) 일치하는 레코드가 없습니다({{scope}})',
    import_reference_per_company: '{{label}}: 회사마다 고유한 “{{value}}”이(가) 있을 수 있는데, 이 행의 회사만으로는 어느 것을 가리키는지 알 수 없습니다. 행에 올바른 회사를 입력하거나 레코드 ID를 사용하세요',
    import_reference_scope_unqueryable: '{{label}}: {{scope}} 범위에서 “{{value}}”을(를) 찾을 수 없었습니다. 이 조회의 dependsOn이 필터로 사용하는 대상 필드는 필터링할 수 없으므로, 해당 dependsOn 항목이 저장된 필드를 가리키게 하세요',
    import_duplicate_match_key: '이 가져오기의 {{rows}}행은 일치 키({{label}})가 같아 모두 기록되지 않았습니다. 키마다 한 행만 남기고 다시 가져오세요',
    import_match_key_already_written: '이 가져오기의 앞선 행이 이 일치 키({{label}})의 레코드를 이미 기록하므로 이 행은 기록되지 않았습니다. 키마다 한 행만 남기고 다시 가져오세요',
    import_blank_match_key: '이 행에는 일치 키가 없습니다. 모든 키 집합({{label}})에 이 행에서 비어 있는 필드가 있습니다',
    import_multi_value_match_key: '일치 키에는 {{label}}을(를) 사용할 수 없습니다. 일치 키는 필드마다 값 하나를 비교하는데, 목록이나 구조화된 값을 담은 필드에는 비교할 단일 값이 없습니다. 대신 코드, 이름, 이메일처럼 값이 하나인 필드를 사용하세요',
    import_ambiguous_match: '일치 키({{label}})가 여러 레코드와 일치하여 이 행은 기록되지 않았습니다. 값으로 레코드 하나를 식별할 수 있는 필드를 사용하세요',
    import_non_scalar_match_key: '이 행의 {{label}} 값은 목록이나 객체여서 일치 키가 될 수 없으므로 행이 기록되지 않았습니다. 일치 키의 각 필드에 코드, 숫자, 날짜처럼 단순한 값 하나를 입력하세요',
    import_inexact_match_key: '이 행의 {{label}} 값은 숫자 필드가 정확히 저장할 수 있는 자릿수보다 길어 다른 레코드와 일치할 수 있으므로 행이 기록되지 않았습니다. 이렇게 긴 번호는 텍스트 필드에 저장하고 그 필드로 일치시키세요',
    import_inexact_match_key_sent_as_number: '이 행의 {{label}} 값은 모든 자릿수를 유지하기에 너무 긴 숫자로 전송되어 다른 레코드와 일치할 수 있으므로 행이 기록되지 않았습니다. 숫자로 된 문자열로 보내세요',
    import_outcome_unknown: '새 레코드의 {{label}}은(는) 데이터베이스가 직접 만드는데, 이 행이 저장되었다는 확인이 없어 저장되었을 수도 있고 아닐 수도 있습니다. 행을 다시 가져오기 전에 레코드가 있는지 확인하세요',
    import_duplicate_in_file: '이 가져오기의 앞선 행에 이미 같은 {{label}} 값이 있습니다',
    import_duplicates_among_visible: '{{label}}: 볼 수 있는 레코드 중에서만 중복을 찾았습니다. 가져올 때는 나머지 레코드도 확인합니다',
    import_duplicates_not_checked: '{{label}}: 여기서는 중복을 확인할 수 없었습니다. 가져올 때 확인합니다',
    import_document_refused: '{{rows}}행 때문에 이 행이 속한 “{{label}}” 레코드가 기록되지 않았습니다. 해당 행을 고친 뒤 모든 행과 함께 레코드를 다시 가져오세요',
    import_document_rows_disagree: '{{rows}}행은 같은 “{{object}}” 레코드를 가리키지만 {{label}} 값이 서로 달라 레코드가 기록되지 않았습니다. 각 행에 같은 값을 입력하거나 첫 행 다음부터는 비워 두세요',
    import_document_split: '같은 “{{object}}” 레코드가 파일의 여러 곳에 있어({{rows}}행, {{label}} 값이 같음) 기록되지 않았습니다. 모든 행을 한데 모아 두세요',
    import_document_already_written: '“{{object}}” 레코드는 파일의 {{rows}}행에서 이미 기록되어({{label}} 값이 같음) 여기서 다시 기록되지 않았습니다. 모든 행을 한데 모아 두세요',
    import_document_no_head: '이 행은 어떤 “{{label}}” 레코드에도 속하지 않습니다. 위에 레코드를 지정한 행이 없어 기록되지 않았습니다. 첫 행에 “{{label}}” 열을 입력하세요',
    import_document_too_many_lines: '“{{label}}” 레코드의 명세가 {{count}}건인데, 가져오기는 레코드마다 최대 {{max}}건만 기록하므로 기록되지 않았습니다',
    import_document_judged_on_import: '이 “{{label}}” 레코드의 명세는 셀 단위로만 확인했습니다. 합계, 저장된 레코드를 읽는 규칙, 명세를 변경할 수 있는지 여부, 레코드를 마감하는 값은 가져올 때 확인합니다',
    import_document_outcome_unknown: '이 행이 속한 “{{label}}” 레코드가 저장되었다고 데이터베이스가 확인하지 않아 저장되었을 수도 있고 아닐 수도 있습니다. 다시 가져오기 전에 레코드가 있는지 확인하세요',
    public_form_file_refused: '{{label}}에는 여기서 파일을 넣을 수 없습니다. 공개 양식을 익명으로 제출할 때는 파일을 보낼 수 없습니다. 비워 두거나, 로그인한 뒤 내 계정에서 파일을 제공하세요.',
    anonymous_write_file_refused: '{{label}}에는 여기서 파일을 넣을 수 없습니다. 익명으로 기록할 때는 파일을 보낼 수 없습니다. 비워 두거나, 로그인한 뒤 내 계정에서 파일을 제공하세요.',
  },
};

/** Locale whose catalog is guaranteed complete and used as the last resort. */
export const VALIDATION_MESSAGE_FALLBACK_LOCALE = 'en';

/**
 * Fill `{{name}}` placeholders from `params`. Whitespace inside the braces is
 * allowed (`{{ name }}`), matching the Console's i18next and the server `t()`;
 * single braces (`{name}`) are not a placeholder. An unresolved placeholder is
 * left exactly as written (`{{min}}`, `{{ min }}`) rather than blanked, so a
 * malformed override or a missing param is visible in the message instead of
 * producing "must be ≥ .".
 */
export function interpolateValidationMessage(
  template: string,
  params: Record<string, unknown> | undefined,
): string {
  if (!params) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? whole : String(value);
  });
}

/** Translation lookup, shaped after `II18nService.t` (key returned on a miss). */
export type ValidationMessageTranslator = (
  key: string,
  locale: string,
  params?: Record<string, unknown>,
) => string;

export interface RenderValidationMessageInput {
  /** Catalog key — a `FieldValidationCode` or one of the finer variants. */
  messageKey: string;
  /** Field display label in the caller's locale; falls back to the API name. */
  label: string;
  /** API field name, exposed to templates as `{{field}}`. */
  field?: string;
  /** Discrete constraint values (`FieldValidationParams`). */
  params?: Record<string, unknown>;
}

export interface RenderValidationMessageOptions {
  /** BCP-47 locale; defaults to `en`. */
  locale?: string;
  /**
   * Deployment override hook — an `II18nService.t`-compatible lookup. It is
   * asked for the override TEMPLATE with no params (`translate(key, locale)`);
   * the renderer fills the placeholders once.
   */
  translate?: ValidationMessageTranslator;
}

/**
 * Render one built-in validation message in the caller's locale.
 *
 * Resolution order:
 *   1. `translate('validation.field.<messageKey>', locale)` — a deployment's
 *      `translation` override. A miss is detected by the II18nService contract
 *      of echoing the key back.
 *   2. the built-in catalog for the locale (BCP-47 matched by
 *      `resolveBundleLocale`: exact → case-insensitive → platform table
 *      language → base language → variant).
 *   3. the built-in catalog for `en`.
 *   4. `<label> (<messageKey>)` — only reachable for a messageKey absent from
 *      even the English catalog, i.e. a coding error; still returns something a
 *      human can act on rather than an empty string.
 */
export function renderValidationMessage(
  input: RenderValidationMessageInput,
  opts: RenderValidationMessageOptions = {},
): string {
  const locale = opts.locale ?? VALIDATION_MESSAGE_FALLBACK_LOCALE;
  const params: Record<string, unknown> = {
    ...(input.params ?? {}),
    label: input.label,
    ...(input.field !== undefined ? { field: input.field } : {}),
  };

  if (opts.translate) {
    const key = validationMessageTranslationKey(input.messageKey);
    let override: string | undefined;
    try {
      // The override TEMPLATE is asked for, without `params`, and interpolated
      // once below. An `II18nService.t` handed `params` interpolates them
      // itself, and a second pass here would then expand a placeholder that
      // arrived inside a VALUE (a written `{{label}}` echoed as `{{value}}`)
      // instead of printing it as written — the shape `renderOperationMessage`
      // already has.
      override = opts.translate(key, locale);
    } catch {
      // A misbehaving i18n service must never turn a 400 into a 500.
      override = undefined;
    }
    // The contract is "returns the key itself if not found" — anything else is
    // a real translation, filled here exactly once.
    if (typeof override === 'string' && override.length > 0 && override !== key) {
      return interpolateValidationMessage(override, params);
    }
  }

  const matched = resolveBundleLocale(BUILTIN_VALIDATION_MESSAGES, locale);
  const template = (matched !== undefined
    ? BUILTIN_VALIDATION_MESSAGES[matched][input.messageKey]
    : undefined)
    ?? BUILTIN_VALIDATION_MESSAGES[VALIDATION_MESSAGE_FALLBACK_LOCALE][input.messageKey];

  if (template === undefined) return `${input.label} (${input.messageKey})`;
  return interpolateValidationMessage(template, params);
}

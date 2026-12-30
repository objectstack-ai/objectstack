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
 * Locale keys match the platform bundles (`en`, `zh-CN`, `ja-JP`, `es-ES`);
 * `en` is the last-resort fallback and is therefore the one locale that MUST
 * define every key. The English wording is byte-identical to the pre-#3957
 * hardcoded strings, so an English deployment's messages do not change.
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
    invalid_option_value: '{{label}}:“{{value}}”不在允许的取值范围内:{{allowed}}',
    invalid_option_picklist: '{{label}}必须是选项列表“{{picklist}}”中的值之一:{{allowed}}',
    invalid_option_value_picklist: '{{label}}:“{{value}}”不是选项列表“{{picklist}}”中的值:{{allowed}}',
    invalid_option_picklist_unresolved: '{{label}}的取值来自选项列表“{{picklist}}”,但没有已加载的包声明该列表,因此无法接受任何值',
    value_domain: '{{label}}必须是 {{valueDomain}} 值域的成员(当前 “{{value}}”)',
    value_domain_iana_time_zone: '{{label}}必须是有效的 IANA 时区标识符,例如 Europe/Zurich(当前 “{{value}}”)',
    value_domain_iso_4217_currency: '{{label}}必须是有效的 ISO 4217 货币代码,例如 CHF(当前 “{{value}}”)',
    value_domain_iso_3166_alpha2: '{{label}}必须是有效的 ISO 3166-1 alpha-2 国家代码,例如 CH(当前 “{{value}}”)',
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
    invalid_option_value: '{{label}}:「{{value}}」は指定できません(指定可能:{{allowed}})',
    invalid_option_picklist: '{{label}}は選択リスト「{{picklist}}」の値のいずれかを指定してください:{{allowed}}',
    invalid_option_value_picklist: '{{label}}:「{{value}}」は選択リスト「{{picklist}}」の値ではありません(指定可能:{{allowed}})',
    invalid_option_picklist_unresolved: '{{label}}の値は選択リスト「{{picklist}}」から取りますが、読み込まれたパッケージにこのリストがないため、値を受け付けられません',
    value_domain: '{{label}}は {{valueDomain}} 値ドメインのメンバーでなければなりません(現在「{{value}}」)',
    value_domain_iana_time_zone: '{{label}}は有効な IANA タイムゾーン識別子でなければなりません(例: Europe/Zurich、現在「{{value}}」)',
    value_domain_iso_4217_currency: '{{label}}は有効な ISO 4217 通貨コードでなければなりません(例: CHF、現在「{{value}}」)',
    value_domain_iso_3166_alpha2: '{{label}}は有効な ISO 3166-1 alpha-2 国コードでなければなりません(例: CH、現在「{{value}}」)',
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
    invalid_option_value: '{{label}}: «{{value}}» no es uno de: {{allowed}}',
    invalid_option_picklist: '{{label}} debe ser uno de los valores de la lista de selección «{{picklist}}»: {{allowed}}',
    invalid_option_value_picklist: '{{label}}: «{{value}}» no es un valor de la lista de selección «{{picklist}}»: {{allowed}}',
    invalid_option_picklist_unresolved: '{{label}} toma sus valores de la lista de selección «{{picklist}}», que ningún paquete cargado declara, así que no se puede aceptar ningún valor',
    value_domain: '{{label}} debe pertenecer al dominio de valores {{valueDomain}} (actual: «{{value}}»)',
    value_domain_iana_time_zone: '{{label}} debe ser un identificador de zona horaria IANA válido, p. ej. Europe/Zurich (actual: «{{value}}»)',
    value_domain_iso_4217_currency: '{{label}} debe ser un código de moneda ISO 4217 válido, p. ej. CHF (actual: «{{value}}»)',
    value_domain_iso_3166_alpha2: '{{label}} debe ser un código de país ISO 3166-1 alfa-2 válido, p. ej. CH (actual: «{{value}}»)',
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

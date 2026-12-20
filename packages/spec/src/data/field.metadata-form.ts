// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Field Metadata Form
 * 
 * Form layout for creating/editing field metadata definitions.
 */
export const fieldForm = defineMetadataForm({
  schemaId: 'field',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'Core field identity and constraints.',
      columns: 2,
      fields: [
        { field: 'name', required: true, immutable: true, colSpan: 1, helpText: 'Unique identifier (snake_case, immutable after creation)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Display name for users' },
        { field: 'type', required: true, colSpan: 1, helpText: 'Data type of this field' },
        { field: 'group', colSpan: 1, helpText: 'Group name for form layout' },
        { field: 'description', widget: 'textarea', colSpan: 2, helpText: 'Help text shown to users' },
        { field: 'required', colSpan: 1, helpText: 'User must provide a value' },
        { field: 'unique', colSpan: 1, helpText: 'No two records can have the same value' },
        { field: 'multiple', colSpan: 1, helpText: 'Allow multiple values (for select/lookup)' },
      ],
    },
    {
      name: 'configuration',
      label: 'Configuration',
      description: 'Field-type specific settings (visible blocks depend on the chosen type).',
      fields: [
        { field: 'defaultValue', helpText: 'Default value for new records' },
        { field: 'placeholder', helpText: 'Hint text shown inside the empty input (disappears once a value is entered); use inlineHelpText for always-visible help' },
        // #19331 — nineteen scalars FieldSchema declares had no control on this
        // form, so the per-field editor sent an author to the Source tab's
        // free-text JSON for every one of them. The row beside `placeholder` is
        // the key that row's own help text already names.
        { field: 'inlineHelpText', helpText: 'Always-visible help shown below the input, unlike `placeholder`, which disappears once a value is entered.' },
        // Text field options
        // #11949 — `minLength` converges on the same bounded-string types as
        // `maxLength` below (BOUNDED_STRING_FIELD_TYPES; maintainer ruling
        // 2026-08-25: the #11566 template applies in full). This row used to
        // show the key for 3 types while the schema accepted it on every
        // type; it moves with the set, exactly like the row below.
        { field: 'minLength', visibleWhen: "data.type in ['text','textarea','email','url','phone','password','markdown','html','richtext','code','signature','qrcode']", helpText: 'Minimum character length' },
        // #11566 — `maxLength` is shown for exactly the bounded-string types
        // the schema accepts it on and the write-time validator enforces it
        // for (BOUNDED_STRING_FIELD_TYPES; maintainer ruling 2026-08-24).
        // This list used to be a third opinion (3 types here, 9 in
        // object.form, 10 at the validator); it converged to the validator's.
        // #11875 added `signature`/`qrcode` to the set (the write seam now
        // enforces their declared bound); this visibleWhen moves with it.
        { field: 'maxLength', visibleWhen: "data.type in ['text','textarea','email','url','phone','password','markdown','html','richtext','code','signature','qrcode']", helpText: 'Maximum character length' },
        // #14168 (maintainer ruling 2026-09-02, option A) — `valueDomain` is
        // shown for exactly the types the schema accepts it on
        // (VALUE_DOMAIN_FIELD_TYPES in field.zod.ts — `text` alone, the one
        // type whose stored value is a single plain string naming the member);
        // this visibleWhen moves with the set, like the two rows above. The
        // `in [...]` form rather than `== 'text'` for that reason: the row
        // mirrors a SET, and a widening edits the list in place.
        //
        // Shown in the same stroke that the record validator starts refusing a
        // non-member (`value_domain`) and the liveness row flips `live` —
        // declared = enforced = shown. A key offered in Studio before any write
        // path enforces it is the ADR-0078 shape.
        { field: 'valueDomain', visibleWhen: "data.type in ['text']", helpText: 'Standard the written value must belong to: iana_time_zone, iso_4217_currency or iso_3166_alpha2. A write carrying a non-member is refused' },
        // objectui#6140 (maintainer ruling 2026-08-25, Option A) — `rows` is
        // shown for exactly the multiline editor types the schema accepts it
        // on (MULTILINE_EDITOR_FIELD_TYPES in field.zod.ts); this visibleWhen
        // moves with the set.
        { field: 'rows', visibleWhen: "data.type in ['textarea','markdown','html','richtext']", helpText: 'Inline editor height in text rows' },
        // Number field options
        { field: 'min', visibleWhen: "data.type == 'number' || data.type == 'currency'", helpText: 'Minimum value' },
        { field: 'max', visibleWhen: "data.type == 'number' || data.type == 'currency'", helpText: 'Maximum value' },
        // #19992 — the help text follows the key's describe ("Total digits")
        // and the object designer's quick-add row (`object.metadata-form.ts`): the old
        // "Decimal places (e.g., 2 for $10.50)" taught the one reading the
        // contract refuses. A currency's decimal places are its CLDR fraction
        // digits and are declared nowhere.
        { field: 'precision', visibleWhen: "data.type == 'currency' || data.type == 'number'", helpText: 'Total digits' },
        { field: 'scale', visibleWhen: "data.type == 'number'", helpText: 'Number of decimal digits' },
        // `useGrouping` is shown once it is enforced (ruling 5916202706: offer
        // it) — objectui's `shouldGroupDisplayNumber` answers an authored value
        // first, so the order is the `valueDomain` row's: declared = enforced =
        // shown. A plain boolean row, the face of the `allowCreate` row below
        // (the same `z.boolean().optional()` node, no default): the switch
        // writes nothing until toggled, so an untouched field stays unset and
        // the renderer decides. It reads off meanwhile, even where the renderer
        // groups, and the help text says so in the words of the `object.metadata-form.ts`
        // `userActions` row. Gated like `scale`, a `number`-only hint.
        { field: 'useGrouping', visibleWhen: "data.type == 'number'", helpText: 'Digit grouping (thousands separators) in displayed values. Unset: the renderer decides; an untouched switch writes nothing, so it reads off even where the renderer groups. Off: never grouped, e.g. a year or an ID. On: always grouped.' },
        // `percentDisplay` is shown once it is enforced, the `useGrouping`
        // row's order: the console's percent face reads it on every read-only
        // host, so declared = enforced = shown. A select over the schema's two
        // members with no default: an untouched row writes nothing and the
        // field keeps the renderer's default face, the bar. Gated to `percent`,
        // the one type the key describes, and to a formula returning `percent`
        // (#35047), which the console draws through the same percent face.
        { field: 'percentDisplay', type: 'select', visibleWhen: "data.type == 'percent' || (data.type == 'formula' && data.returnType == 'percent')", helpText: 'How the value is shown read-only, in list cells and on the record page. Unset: a progress bar beside the percentage. Bar: always the progress bar, for progress. Plain: the percentage alone, for a rate or a probability.', options: [
          { label: 'Bar', value: 'bar' },
          { label: 'Plain', value: 'plain' },
        ] },
        // #19332 G1b (ruling 5861442317, G1) — `currencyConfig` is a strict object
        // with two keys, and both members of its one enum are spellable option
        // values, so it takes the `object.metadata-form.ts` `access` / `lifecycle` face: a
        // composite whose sub-rows are DECLARED, so their labels and help text
        // reach the translation catalogs (a schema-derived sub-field never does).
        // The schema default (`dynamic`) is a placeholder the renderer never
        // writes on mount, so an untouched composite stays absent. A code has no
        // default (#27157): `fixed` without one is refused, not filled in.
        // #22727 — a formula returning `currency` carries its currency in this
        // same key, so the row shows for it too; the gate is the returnType
        // row's own value, not a second control.
        {
          field: 'currencyConfig',
          type: 'composite',
          visibleWhen: "data.type == 'currency' || (data.type == 'formula' && data.returnType == 'currency')",
          helpText: 'Which currency this field is in — a currency field, or a formula whose return type is Currency. Unset: dynamic mode. The value is a bare number in every mode.',
          fields: [
            { field: 'currencyMode', type: 'select', helpText: 'dynamic (the default): the field has no currency of its own, and amounts display in the tenant default currency (the localization.currency setting). fixed: the field has one currency, defaultCurrency. record: each record has its own currency, stored in the field currencyField names.', options: [
              { label: 'Dynamic — the tenant default currency', value: 'dynamic' },
              { label: 'Fixed — one currency for this field', value: 'fixed' },
              { label: 'Record — each record names its currency', value: 'record' },
            ] },
            // ADR-0144 D2 — the record-mode pointer, a sibling field or (as amended) a parent path.
            { field: 'currencyField', type: 'text', helpText: 'Record mode only, and required there: the field on this object holding each record\'s ISO 4217 code — a text field with valueDomain iso_4217_currency, conventionally currency_code. On a master-detail child it may instead name the parent\'s code field as <master_detail field>.<parent code field> (e.g. invoice.currency_code): the record then follows its parent\'s currency, and a change of the parent\'s code is refused while such a child exists.' },
            { field: 'defaultCurrency', type: 'text', helpText: 'The one currency of a fixed-mode field, as a three-character ISO 4217 code (e.g. USD, EUR). Required in fixed mode; nothing fills one in. Not read in dynamic mode; refused in record mode.' },
          ],
        },
        // Every `visibleWhen` below is a MEANINGFULNESS gate, not a parse gate:
        // `FieldSchema` accepts each key on any type, and each is mirrored from
        // the key's own contract text and from the same row in the object
        // designer's quick-add grid (`object.metadata-form.ts`), so the two surfaces
        // cannot disagree about when a knob applies.
        { field: 'step', visibleWhen: "data.type == 'slider'", helpText: 'Step increment for the slider (default 1). Renderer-only: the write path does not reject a value off the step grid.' },
        { field: 'maxSize', visibleWhen: "data.type in ['image','file','avatar','video','audio']", helpText: 'Maximum permitted file size in BYTES (positive integer). Enforced server-side on write against the stored file size — a file with no recorded size cannot fail it.' },
        // #19332 G1b — `accept` is `string[]`, not a union, so it takes the
        // `app.metadata-form.ts` `requiredPermissions` face (`string-tags`, a chip input
        // over `string[]`). Its gate is `maxSize`'s: both are checked by the same
        // server-side file-constraint pass, on the same five media types.
        { field: 'accept', widget: 'string-tags', visibleWhen: "data.type in ['image','file','avatar','video','audio']", helpText: 'Permitted upload types, as MIME types, type/* wildcards or .ext suffixes (e.g. image/*, .pdf). Offered to the file picker and re-checked server-side on write against the stored file. Unset: any type.' },
        { field: 'dimensions', visibleWhen: "data.type == 'vector'", helpText: 'Vector dimensionality — an integer from 1 to 10000 (e.g. 1536 for OpenAI embeddings).' },
        { field: 'language', visibleWhen: "data.type == 'code'", helpText: 'Editor language for syntax highlighting (e.g. javascript, python, sql).' },
        { field: 'autonumberFormat', visibleWhen: "data.type == 'autonumber'", helpText: 'Literal text plus a {0000} counter, {YYYY}/{MM}/{DD}/{YYYYMMDD} date tokens in the business time zone, and {field_name} interpolation. The counter resets per rendered prefix. Omitted on an autonumber field it defaults to {0000}.' },
        { field: 'referenceVia', visibleWhen: "data.type == 'text'", helpText: 'Makes this text field the id half of a polymorphic pointer: names the SIBLING field on the same object that holds the target object name, per row (ADR-0052 §5). snake_case; text fields only, and mutually exclusive with `reference`.' },
        // objectui#12489 ruling 6203737086, letter A — the platform-deleted
        // predicate that rides beside `referenceVia`. A strict two-key object,
        // so it takes the `currencyConfig` composite face (declared sub-rows
        // reach the translation catalogs). Gated like `referenceVia`; the parse
        // refuses it without one, and refuses a sibling that is not a declared
        // single-value `select` or a value that is not one of its options.
        {
          field: 'referenceDeletedWhen',
          type: 'composite',
          visibleWhen: "data.type == 'text'",
          helpText: 'Only beside referenceVia: on rows where a sibling select field holds one of its options, the record this pointer names was deleted by the platform, and the pointer is shown as a tombstone labelled by that option. Unset: no row is marked deleted.',
          fields: [
            { field: 'field', type: 'text', helpText: 'The sibling select field on this object (snake_case), e.g. cancel_reason. It must be a single-value select declaring inline options.' },
            { field: 'value', type: 'text', helpText: 'The option value of that select field meaning the target was deleted, e.g. record_deleted. It must be one of its declared option values.' },
          ],
        },
        // #22870 (ruling 6116489638, Q1 → A) — inbound mail association. A
        // PARSE gate like the deadline pair below: `FieldSchema` refuses the
        // key on every type but `email`, so the row shows exactly where it
        // parses. Its reader is the mailbox service's ingest, which lands
        // after this declaration; the help text says where it takes effect
        // rather than when, and the liveness row's author warning carries the
        // "not read yet" until that reader lands.
        { field: 'mailAssociation', label: 'Match Inbound Mail', visibleWhen: "data.type == 'email'", helpText: "Links inbound mail to records of this object whose value in this field matches the message's sender or a recipient (case-insensitive; the mailbox's own address excluded). Email fields only. Takes effect only where a mailbox service is set up." },
        // #22227 (objectui#11815 ruling D) — the deadline semantic. Unlike the
        // meaningfulness gates above, these two ARE parse gates: `FieldSchema`
        // refuses both keys outside date / datetime (DEADLINE_FIELD_TYPES in
        // field.zod.ts) and `settledWhen` without `dueLike: true`, so each row
        // shows exactly where its key parses. `settledWhen` copies the
        // field-level predicate rows' face below (`type: 'code'`,
        // `language: 'expression'`) — it is the same CEL family.
        { field: 'dueLike', label: 'Deadline', visibleWhen: "data.type in ['date','datetime']", helpText: "Marks this date as a deadline: once it has passed, views may show it as overdue (relative wording and an overdue colour). Off or unset: not a deadline, and nothing is guessed from the field's name." },
        { field: 'settledWhen', label: 'Settled When', type: 'code', language: 'expression', visibleWhen: "data.type in ['date','datetime'] && data.dueLike == true", helpText: "CEL predicate over the record (e.g. record.status == 'done') — while it is TRUE the deadline is settled, and no overdue wording or colour applies to that record. Display only." },
        // Select field options
        {
          field: 'options',
          type: 'repeater',
          visibleWhen: "data.type == 'select' || data.type == 'multiselect'",
          helpText: 'Available options (label/value pairs)',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'label', label: 'Label' },
            { field: 'value', label: 'Value' },
            { field: 'description', label: 'Description' },
            { field: 'color', label: 'Color' },
            { field: 'default', label: 'Default', helpText: 'Select this option on new records.' },
            { field: 'visibleWhen', label: 'Visible When', helpText: 'Offer this option only while the condition is true; a save that picks it otherwise is refused.' },
            { field: 'kind', label: 'Kind', helpText: 'Lifecycle category (single-value select / radio only): a step on the way, the successful end, or the unsuccessful end. Required on every option of the stage field.' },
          ],
        },
        // Reference field options
        { field: 'reference', widget: 'ref:object', visibleWhen: "data.type == 'lookup' || data.type == 'master_detail'", helpText: 'Referenced object name' },
        // Two declarations of one key, with disjoint `visibleWhen` (#11410) —
        // the same split `object.metadata-form.ts` carries, and for the same reason:
        // #9689 made `set_null` on a `master_detail` a parse-time rejection, so
        // one shared control offered a choice publish refuses.
        //
        // This file reached that defect by the OTHER route. It declares no
        // `options`, which is not a narrower offer but the renderer's DERIVED
        // source: with no inline list the metadata-admin form falls through to
        // the JSON Schema `enum` — `['set_null','cascade','restrict']`, which
        // additionally advertises `default: 'set_null'`. A Zod enum has no
        // per-type narrowing to give, so `master_detail` can only be served by
        // an EXPLICIT list; omitting one re-offers the refused value.
        //
        // `lookup` keeps deriving from that enum, untouched: all three outcomes
        // are legal there, and leaving the source alone keeps its labels and
        // their translation exactly as they are today. The two branches are
        // mutually exclusive, so no author ever sees both spellings at once.
        //
        // `user` shares the `lookup` branch (#29415): since #29253 a declared
        // `deleteBehavior` on a `user` field takes effect when the user is
        // deleted, with all three outcomes legal, so the designer offers the
        // key it honours. A `user` field has NO default — declaring nothing
        // keeps it out of the delete walk — so the control writes a value only
        // when the author picks one; the enum's advertised `default` is a
        // `lookup` fact the select does not prefill.
        //
        // `helpText` is identical on both — they share one i18n key
        // (`metadataForms.field.fields.deleteBehavior`), so divergent text would
        // collide silently.
        // #29171 (director ruling 6574398310, letter B) — the declared name
        // exposure, now that it is served (`$expand` answers
        // `{ id, name, readRefused: true }` for a target the reader is refused)
        // and drawn (the console's lookup and user cells show that name as
        // text, with no link). `visibleWhen` is the key's PARSE gate, not only
        // a meaningfulness gate: `FieldSchema` refuses the key on every other
        // type, an authored `false` included, so the row is offered exactly
        // where a value can be saved. `user` has no `reference` row (its
        // target is always `sys_user`), which is why this row is not grouped
        // under that one's visibility.
        { field: 'referenceNameVisible', label: 'Show Name When Unreadable', visibleWhen: "data.type in ['lookup','user']", helpText: "Lets a reader of this record see the referenced record's name, as plain text with no link, even when they may not open that record. Nothing else of it is shown, and a field-level rule on the name still holds (the name then reads Record # and the id). Unset: such a reference shows as a restricted record." },
        { field: 'deleteBehavior', visibleWhen: "data.type in ['lookup','user']", helpText: 'What happens when referenced record is deleted' },
        { field: 'deleteBehavior', type: 'select', visibleWhen: "data.type == 'master_detail'", helpText: 'What happens when referenced record is deleted', options: [
          { label: 'Cascade (delete children)', value: 'cascade' },
          { label: 'Restrict (block the delete)', value: 'restrict' },
        ] },
        // #35315 — the Change Owner cascade (ruling 7000907189 point 4), beside
        // `deleteBehavior`. `visibleWhen` is the key's parse gate: `FieldSchema`
        // refuses `transferBehavior` on every type but these two.
        { field: 'transferBehavior', type: 'select', visibleWhen: "data.type in ['lookup','master_detail']", helpText: 'Whether Change Owner on the referenced record can also move the records that point at it through this field', options: [
          { label: 'None (stay with their owner)', value: 'none' },
          { label: 'Cascade (offer to move with the referenced record)', value: 'cascade' },
        ] },
        // #19085 — `relatedListFilter` gets the row its declaration always
        // implied. The served schema DECLARED the key and no form offered it,
        // so an author's only door was the Source tab's free-text JSON, where
        // nothing validates the sibling key they invent until the runtime
        // refuses it.
        //
        // The face is `filter-condition`, ⛔ NOT `filter-builder`: the two
        // widgets speak different wires. `filter-builder` consumes a rule
        // ARRAY (what `view.filter`, `dataset.filter` and `page.filterBy`
        // store); this key is a canonical Query-DSL `FilterCondition` — an
        // object keyed by field, with `$and`/`$or`/`$not`. Routing it to the
        // array widget would write metadata the runtime refuses, which is the
        // authoring trap this row exists to close, re-created one layer up.
        // `filter-condition` names the FilterCondition wire, and this file
        // already uses it one section down for `summaryOperations.filter`, the
        // sibling FilterConditionSchema key.
        //
        // ⚠ What the hint renders as TODAY (read points recorded in
        // `liveness/field.json`, row `relatedListFilter`) is the announced
        // raw-JSON editor carrying the hint —
        // ⛔ NOT a criteria builder. The renderer that consumes this registry is
        // the metadata-admin `SchemaForm`, whose own `WIDGETS` map registers no
        // `filter-condition` (the `FilterConditionField` of that name lives in
        // `@object-ui/fields`, on the ComponentRegistry path `ObjectForm` uses,
        // not this one), and its `resolveFieldFace` falls past the registry,
        // past both structural fallbacks — the served node is
        // `{ $ref: '#/$defs/…' }` onto the recursive FilterCondition, an
        // `allOf: [open record, { $and/$or/$not }]` with NO top-level `type`,
        // so neither an object form nor an array-of-objects can be derived
        // (objectui#9912 measured the same for 12 of the 14 served pointer
        // rows) — and lands on `{ kind: 'raw-json', hint }`. That is the same
        // face `summaryOperations.filter` gets, it hands `JSON.parse` output
        // through verbatim, and the save door judges it, so the wire is exact
        // either way. The hint is the forward-looking half: it is what a
        // renderer resolves when it can, and it is ⛔ never `filter-builder`.
        //
        // `visibleWhen` mirrors the key's own contract text — "it is
        // meaningful on a child's `master_detail`/`lookup` field" — and the
        // `reference` row above. The schema accepts the key on every type, so
        // this is a MEANINGFULNESS gate, not a parse gate: on a non-reference
        // field the related-list derivation never reads it, and offering a
        // knob the runtime does not deliver is what Prime Directive #10
        // forbids.
        { field: 'relatedListFilter', widget: 'filter-condition', visibleWhen: "data.type in ['lookup','master_detail']", helpText: "Default filter for this relationship's related list on the parent's detail page — AND-composed with the parent-record match, and the tab badge counts the same set" },
        // The record-picker knobs. All four are read by the lookup renderer and
        // none had a control, so the picker could only be configured from the
        // Source tab.
        { field: 'displayField', visibleWhen: "data.type in ['lookup','master_detail']", helpText: "Field shown as each candidate's label in the picker. Omitted, the referenced object's own title field is used." },
        { field: 'descriptionField', visibleWhen: "data.type in ['lookup','master_detail']", helpText: 'Secondary field shown under the label in the quick-select popover.' },
        { field: 'allowCreate', visibleWhen: "data.type in ['lookup','master_detail']", helpText: 'Let the user create a record from the typed text when the picker finds no match. Best for objects whose only required field is the display field.' },
        { field: 'lookupPageSize', visibleWhen: "data.type in ['lookup','master_detail']", helpText: 'Rows per page in the record-picker dialog — a positive integer; default 10.' },
        // #19332 G1b (ruling 5861442317, G1) — the picker's two structured knobs.
        //
        // `lookupFilters` is the same key on the same node as the object
        // designer's per-field row (`object.metadata-form.ts`, `fields.lookupFilters`), so
        // it copies that row: `json`, no inline `options` (`notIn` carries a
        // capital, which `FormSelectOptionSchema.value` cannot spell).
        //
        // `lookupColumns` is an array of a UNION (a field name, or a
        // `{field, label, width, type}` entry), so the ruling's union rule
        // applies: `json`, ⛔ never `string-tags`, a chip input for strings only
        // that renders each entry as chip text, so it cannot show or edit a
        // stored object entry. `json` is not a registered widget: the renderer
        // derives the face from the stored value, so an object-entry list edits
        // as rows and anything else opens the raw JSON editor.
        { field: 'lookupColumns', widget: 'json', visibleWhen: "data.type in ['lookup','master_detail']", helpText: 'Columns of the record-picker table: field names of the referenced object, or {field, label, width, type} entries (e.g. ["name", {"field": "status", "label": "Stage"}]). Unset: derived from the referenced object.' },
        { field: 'lookupFilters', widget: 'json', visibleWhen: "data.type in ['lookup','master_detail']", helpText: 'Base filter on the picker\'s candidates, as {field, operator, value} rules on the referenced object — operator one of eq, ne, gt, lt, gte, lte, contains, in, notIn (e.g. [{"field": "status", "operator": "eq", "value": "active"}]). Applied to every picker surface, ANDed with any dependsOn filter.' },
        // `dependsOn` is an array of a union too (a field name, or `{field, param}`),
        // so it takes `json` for the same reason. Its gate is the six types
        // whose renderer reads it at the pin: the lookup picker (`lookup`,
        // `master_detail`) and the four option widgets.
        { field: 'dependsOn', widget: 'json', visibleWhen: "data.type in ['lookup','master_detail','select','multiselect','radio','checkboxes']", helpText: 'Fields on the same record this field\'s choices depend on: the form holds this field until each is set, and re-evaluates it when one changes. A lookup filters its candidates by them — a name filters the same-named field of the referenced object, {field, param} names a different one. On an option field list the parent field names; the per-option rule lives in each option\'s visibleWhen.' },
        { field: 'relatedListTitle', visibleWhen: "data.type in ['lookup','master_detail']", helpText: "Title for this relationship's related list on the parent's detail page." },
        // `relatedListColumns` is `string[]` by ruling (an object entry is
        // refused at parse), so it takes `string-tags`, the `app.metadata-form.ts`
        // `requiredPermissions` face. A field picker is not offered: the names
        // are the CHILD object's (this field's own object), and no widget here
        // reads a catalog from the field draft.
        { field: 'relatedListColumns', widget: 'string-tags', visibleWhen: "data.type in ['lookup','master_detail']", helpText: "Columns of this relationship's related list on the parent's detail page, as field names of this (the child) object, e.g. name, status. Unset: derived from the child object. Names only — labels, cell types and formatting come from the child's field definitions." },
        // #35926 — `inlineEdit` is `'grid' | 'form'` since its boolean arm was
        // retired, so a select now spells every value: the union that kept it
        // off this form (ruling record 5861442317, "no registered widget spells
        // this union") is gone. Same gate as the relationship keys above;
        // unset is `'grid'`, whatever the child's fields.
        { field: 'inlineEdit', type: 'select', visibleWhen: "data.type in ['lookup','master_detail']", helpText: "How the parent's form edits this child's rows when a field group of the parent names this child (fieldGroups[].relatedList). Unset: Grid, whatever this object's fields.", options: [
          { label: 'Grid (edit rows in a table)', value: 'grid' },
          { label: 'Form (open each row in its full form)', value: 'form' },
        ] },
        { field: 'inlineTitle', visibleWhen: "data.type == 'master_detail'", helpText: 'Title for the inline master-detail grid on the parent record.' },
        // #19332 (flight G2b of ruling record 5861442317) — the inline grid's
        // explicit columns, between the grid's title and its total and behind the
        // same gate. A repeater with declared sub-rows, the `object.metadata-form.ts`
        // `fieldGroups` repeater's face, over a CURATED SUBSET of the twenty
        // keys `InlineGridColumnSchema` accepts; the reconciliation ledger
        // records the `subset` row and names what is left out and why.
        //
        // The subset is the entry the key's own contract recommends: `name`
        // alone, which objectui's `hydrateColumns` completes from the child
        // field (type, options, lookup target, rules, computed expression), plus
        // the three keys that apply to a column of any type (`label`, `width`,
        // `defaultHidden`). `type` is not offered because declaring it opts the
        // column out of that hydration. The keys that apply to one cell type
        // only are not offered because a column takes its type from the child
        // field at render, which no sub-row `visibleWhen` here can see, so each
        // would be offered on every column. The rules (`required`,
        // `readonlyWhen`, `requiredWhen`) are copies of the child field's own.
        //
        // `name` names a field of THIS (the child) object, like
        // `relatedListColumns` above, and no authoring door judges it: not the
        // parse, not the publish door, not `os validate`. At render an unknown
        // name is left unhydrated, a plain text column, which is what the help
        // text claims.
        {
          field: 'inlineColumns',
          type: 'repeater',
          visibleWhen: "data.type == 'master_detail'",
          helpText: 'Columns of the inline grid on the parent\'s form, in display order; used only when a field group of the parent names this child (fieldGroups[].relatedList). Unset: derived from this object\'s editable fields, and past six the rest start in the grid\'s column chooser. An entry that names only a field takes its type, options and rules from that field; the other column keys, type first, are written in source.',
          fields: [
            { field: 'name', label: 'Name', type: 'text', required: true, helpText: 'Field of this (the child) object that the column shows and edits (e.g. quantity). Nothing checks it when you save or publish: a name that is not a field of this object renders a plain text column.' },
            { field: 'label', label: 'Label', type: 'text', helpText: 'Column header. Unset: the field\'s own label.' },
            { field: 'width', label: 'Width', type: 'number', helpText: 'Fixed column width in pixels. Unset: sized by the cell type, with text columns flexing and number, date and select columns staying narrow.' },
            { field: 'defaultHidden', label: 'Default Hidden', type: 'boolean', helpText: 'Start the column in the grid\'s column chooser instead of on screen; the user can show it. A column whose field is required is always shown.' },
          ],
        },
        { field: 'inlineAmountField', visibleWhen: "data.type == 'master_detail'", helpText: 'Numeric child field summed for the inline grid total.' },
      ],
    },
    {
      name: 'formula',
      label: 'Formula & Computed',
      description: 'Calculated values and roll-up summaries.',
      collapsible: true,
      collapsed: true,
      fields: [
        { field: 'expression', widget: 'textarea', helpText: 'CEL expression the field\'s value is computed from. On a formula field: computed on read, no stored column. On any other field: computed by the engine from the row each write stores, and stored, so a client-sent value never stands.' },
        // The six members are what FieldSchema declares — an explicit list, not
        // the derived enum, so this row cannot pick up a member the formula
        // return type does not have. `currency` joined with #22727; its currency
        // is the `currencyConfig` row above, shown for a currency formula too.
        // `percent` joined with #35047; its face is the `percentDisplay` row.
        { field: 'returnType', type: 'select', visibleWhen: "data.type == 'formula'", helpText: 'Declared value type of the formula, stamped from the inferred CEL type. Consumers read it instead of re-parsing the expression. Currency: an amount of money, in the currency the Currency Config of this field declares (dynamic when unset). Percent: a ratio, shown as a percent field shows it — a fraction, so 0.25 reads 25%.', options: [
          { label: 'Text', value: 'text' },
          { label: 'Number', value: 'number' },
          { label: 'Boolean', value: 'boolean' },
          { label: 'Date', value: 'date' },
          { label: 'Currency', value: 'currency' },
          { label: 'Percent', value: 'percent' },
        ] },
        {
          field: 'summaryOperations',
          type: 'composite',
          visibleWhen: "data.type == 'summary'",
          helpText: 'Roll-up summary configuration (for parent-child relationships)',
          // Declare the composite's inner shape so the protocol-driven form
          // renders structured sub-fields (not a raw JSON blob). Mirrors the
          // `summaryOperations` Zod schema in field.zod.ts; `filter` is bound to
          // the FilterCondition widget so only matching child rows aggregate.
          fields: [
            { field: 'object', widget: 'ref:object', required: true, helpText: 'Child object to aggregate' },
            {
              field: 'function',
              type: 'select',
              required: true,
              options: [
                { label: 'Count', value: 'count' },
                { label: 'Sum', value: 'sum' },
                { label: 'Min', value: 'min' },
                { label: 'Max', value: 'max' },
                { label: 'Average', value: 'avg' },
              ],
              helpText: 'Aggregation function',
            },
            // Not `required`: a `count` reads no child field and saves without one
            // (`summaryFunctionReadsField` in field.zod.ts); the schema refuses a
            // missing `field` on every other function, naming it.
            { field: 'field', helpText: 'Child field to aggregate (ignored for count)' },
            { field: 'relationshipField', helpText: 'Child FK back to this parent (auto-detected when omitted)' },
            { field: 'filter', widget: 'filter-condition', helpText: 'Only child rows matching this predicate are aggregated (e.g. status == received)' },
          ],
        },
      ],
    },
    {
      name: 'advanced',
      label: 'Advanced',
      description: 'Database, UI, audit, and security settings.',
      collapsible: true,
      collapsed: true,
      columns: 2,
      fields: [
        // Database & Performance
        // No `externalId` row (#26674). `field.externalId` is graded `dead`
        // (liveness/field.json): no upsert, import or seed reads it, so a
        // switch here only invited an author to rely on it. The schema still
        // parses the key; upsert matching lives on a seed dataset's
        // `externalId` and an import mapping's `upsertKey`.
        // #19332 G1b — `storage` is a strict object with one boolean, so it takes
        // the same declared-composite face as `currencyConfig` above. The one
        // contradiction the schema refuses (`notNull` beside `requiredWhen`) is
        // refused at parse, loudly, so the help text names it rather than hiding
        // either control.
        {
          field: 'storage',
          type: 'composite',
          colSpan: 2,
          helpText: 'Physical storage constraints (ADR-0113): the DDL the write contract deliberately does not imply. Unset: none requested.',
          fields: [
            { field: 'notNull', type: 'boolean', helpText: 'Emit a database NOT NULL on the column. Unset, the column stays nullable even under required — the engine enforces required on write. Declaring it over existing null rows is a destructive migration gated by schema drift (backfill first). Refused beside requiredWhen.' },
          ],
        },
        // UI & Visibility
        { field: 'readonly', colSpan: 1, helpText: 'Field is read-only in forms' },
        // #36806 — the hand lock: read by every console surface a person edits
        // through, never by the engine. The parse refuses it beside `readonly`.
        { field: 'uiReadonly', colSpan: 1, helpText: 'People cannot edit this field anywhere in the console (dialogs, the record page, grids, kanban, calendar and Gantt drag, the timesheet), while actions, imports, the API and flows still write it, each write judged by the object\'s validations. Leave it off when Read-only is on: that one already keeps every client write out. The in-app assistant acting for a person honours it too.' },
        { field: 'hidden', colSpan: 1, helpText: 'Hide field from default UI views' },
        // #36425 — whether a create asks for the field; read by every create
        // surface of the Console (the create dialog, the full-page create, an
        // action-opened create). The parse refuses it off on a required field.
        { field: 'showOnCreate', colSpan: 1, helpText: 'Ask for this field when a record is created. Off: the create dialog, the full-page create and an action-opened create leave it out; editing, the record page and lists still show it. A required field is always asked for, so it cannot be turned off.' },
        { field: 'searchable', colSpan: 1, helpText: 'Include in global search results' },
        { field: 'sortable', colSpan: 1, helpText: 'Allow sorting lists by this field' },
        // #19332 G1b — the three field-level predicates. Same keys, same node, as
        // the object designer's per-field rows (`object.metadata-form.ts`,
        // `fields.visibleWhen` / `readonlyWhen` / `requiredWhen`), so they copy
        // that row: `type: 'code'`, `language: 'expression'`.
        { field: 'visibleWhen', type: 'code', language: 'expression', colSpan: 2, helpText: "CEL predicate over the record (e.g. record.type == 'invoice') — the form shows this field only while it is TRUE." },
        { field: 'readonlyWhen', type: 'code', language: 'expression', colSpan: 2, helpText: "CEL predicate over the record (e.g. record.status == 'paid') — the field is read-only while it is TRUE, enforced server-side: an update's change to a locked field is dropped and the stored value kept. Reads the record's own columns; objectstack validate refuses a read through a reference field." },
        // #36806 — the hand lock's predicate: the console locks the field while it
        // is TRUE; writes from actions, imports, the API and flows keep it.
        { field: 'uiReadonlyWhen', type: 'code', language: 'expression', colSpan: 2, helpText: "CEL predicate over the record (e.g. record.status != 'draft') — while it is TRUE, people cannot edit the field of an existing record anywhere in the console (the edit dialog, the record page, grids, kanban, calendar and Gantt drag, the timesheet); a new record's create dialog is not judged. Actions, imports, the API and flows still write it, judged by the object's validations. Reads the record's own columns, as Read-only when does. The in-app assistant acting for a person honours it too." },
        { field: 'requiredWhen', type: 'code', language: 'expression', colSpan: 2, helpText: "CEL predicate over the record — the field is required while it is TRUE, enforced server-side as a transition gate: a write that leaves the value missing is refused when the record complied before it, so a row already missing the value keeps passing unrelated edits. For a rule every write must meet, use a validations script rule. Refused beside storage.notNull." },
        // Partial masking (#8993): a preset name or a {keepHead, keepTail} JSON
        // object; the runtime FieldMasker enforces it on read AND export.
        { field: 'maskingRule', colSpan: 2, helpText: "Partial masking: preset ('phone', 'id_card', 'bank_account', 'email', 'name') or {\"keepHead\": n, \"keepTail\": m}. Masked for callers not holding this field's requiredPermissions" },
        // #19332 G1b — the capability gate `maskingRule` above already names.
        // `string[]`, so the `app.metadata-form.ts` `requiredPermissions` face.
        { field: 'requiredPermissions', widget: 'string-tags', colSpan: 2, helpText: "Capabilities (permission-set systemPermissions) a caller must hold — every one listed — to read or edit this field (ADR-0066 D3). Without them the value is masked on read (partially, when a maskingRule is set) and edits are denied. Empty or unset: no capability gate." },
        { field: 'internal', colSpan: 1, helpText: "Never return this field's value on the generic data path: the engine omits the key from find/findOne results and from the create and update response bodies, on the default projection and when a client names the field in ?select=. Storage, filtering and indexing are untouched." },
        // [#36290] The off switch is `fieldHistory` (no default); `trackHistory`
        // only opts a no-line type in. [#36482] `field-history` is a three-way
        // choice, so unset is a state of its own: "Default" removes the key and
        // names what it resolves to for this field's type (`resolveFieldHistory`).
        { field: 'fieldHistory', widget: 'field-history', colSpan: 1, helpText: "Old → new values for this field on the record activity timeline. Default follows the platform: on for most types, off for a media, JSON or credential field. Off names the change by label only; On also shows a media or JSON field's values. A credential field never shows values, and the object's own Field History off wins." },
        { field: 'trackHistory', colSpan: 1, helpText: "Opt a media or JSON field (image, file, json, …) into old → new values on the activity timeline. Every other field shows them already, and off does not hide them: use Field History." },
        { field: 'widget', colSpan: 2, helpText: 'Form widget override — names a registered field component, looked up as `field:` plus this name, to render the field instead of the type default. An unregistered name degrades to the type renderer.' },
        { field: 'ackPlaintextMasking', label: 'Acknowledge plaintext at rest', colSpan: 2, visibleWhen: "data.type == 'password'", helpText: "Affirm that this generic password field's plaintext-at-rest, masked-on-read contract is intended, silencing the author-time warning (ADR-0100). No effect on any other type." },
      ],
    },
  ],
});

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Report runtime filter (`validate-report-runtime-filter.ts`) ─────────────

export const REPORT_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'report-filter-field-unknown',
  covers: 'what an unresolved report filter key does',
  paragraphs: [
    'A report\'s `runtimeFilter` is ANDed into its dataset query, exactly as a dashboard widget\'s own ' +
      '`filter` is. The dataset query refuses a key it cannot bind, so a report whose filter names a ' +
      'field its dataset\'s object lacks shows every reader a "Dataset query failed" panel instead of ' +
      'numbers. On a `joined` report the report-level `runtimeFilter` is merged into every block\'s ' +
      'query, so it is judged against each block\'s dataset, and each block\'s own filter against its ' +
      'own.',
    'Each key is judged as `widget-filter-field-unknown` judges a widget filter key — a dotted ' +
      '`relationship.field` path hop by hop, a bare name against the authored and registry-injected ' +
      'columns, then against the dimensions of the bound dataset, which the dataset query binds ' +
      'through each dimension\'s field; a bare key naming a measure of the dataset is refused with its ' +
      'own message, as the twin refuses it. Not reported: a `dataset` that resolves to ' +
      'nothing (`chart-dataset-unknown` reports that once), an object this stack does not define, or ' +
      'one with no readable field map.',
    'To fix it, filter on a field of the dataset\'s object, on a dimension of the dataset, or on a ' +
      '`relationship[.relationship].field` path whose prefix the dataset\'s `include` declares. The ' +
      'verdict\'s "Did you mean" names the nearest field of the object the miss landed on.',
  ],
};

export const REPORT_FILTER_FIELD_VIRTUAL_EXPLANATION: RuleExplanation = {
  rule: 'report-filter-field-virtual',
  covers: 'why a report cannot filter on a formula field',
  paragraphs: [
    'A `formula` field is computed when a record is read and has no stored column, so the dataset query ' +
      'refuses a filter that names one (`400 INVALID_FIELD`). A report\'s `runtimeFilter` is part of that ' +
      'query on every open, so every reader sees the error and no numbers.',
    'An error at `os validate`, `os build` and the runtime publish door. Judged wherever ' +
      '`report-filter-field-unknown` judges a key that resolves: the report\'s own `runtimeFilter` and each ' +
      'joined block\'s, a bare key and a dotted path ending on a related object\'s formula. A bare key names ' +
      'the object\'s field first, so a dimension of the same name does not make it filterable. An object of ' +
      'another package that this stack does not carry is not judged.',
    'To fix it, filter on the stored fields the formula reads, or keep the value in a stored field written ' +
      'when its sources change and filter on that. When a dimension of the same name reads a stored field, ' +
      'write that field\'s path as the key (`batch.expires_on`).',
  ],
};

// The pairing rule lives in `@objectstack/spec/kernel`'s `customization-package.ts`
// (`customizationNamespace`, `MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH`,
// `CUSTOMIZATION_NAMESPACE_SUFFIX`); `rule-explanations.test.ts` holds the
// numbers and the suffix written below to those constants.
export const NAMESPACE_NO_CUSTOMIZATION_PAIR_EXPLANATION: RuleExplanation = {
  rule: 'namespace-no-customization-pair',
  covers: 'why a long namespace leaves a package uncustomizable',
  paragraphs: [
    'A package\'s paired customization package holds its installers\' changes to it (ADR-0146). The ' +
      'first time an installer customizes an installed package, the platform creates `<id>.custom` ' +
      'beside it, with the package\'s namespace followed by `_custom` as its namespace. A manifest ' +
      'namespace is at most 20 characters and `_custom` takes 7, so a namespace of 14 characters or more ' +
      'has no pair namespace: the door that creates the pair refuses the package, and its installers can ' +
      'never customize it. (A package an installer authored in Studio is writable and is customized ' +
      'directly; the pair exists for a package provided by code or installed as an app.)',
    'The pair namespace is never shortened to fit. Truncating or hashing it would be a second spelling ' +
      'of the pair\'s namespace that nothing could check the pair\'s declarations against, so the only ' +
      'remedy is the package\'s own namespace.',
    'Nothing fails when such a package is built or installed: the refusal arrives on an installer\'s ' +
      'first customization, long after the namespace has shipped. By then shortening it is no small ' +
      'edit, because the namespace is the prefix of every object name, so every table name and REST path ' +
      'of the package carries it. The warning is printed while renaming is still a source edit.',
    'Judged: the namespace of each package one install delivers, which is each `packages[]` body of a ' +
      'multi-package artifact, or the top-level `manifest` of a single package (an artifact\'s own ' +
      'wrapper manifest is not a package). Not judged: a package that is itself a pair (an id ending in ' +
      '`.custom`), whose namespace is a pair namespace and is never paired again; a package that declares ' +
      'no namespace; and a namespace the manifest grammar refuses for another reason (an uppercase ' +
      'letter, a leading digit), which `os validate` refuses with the grammar\'s own sentence.',
    'It stays a warning: the package builds, installs and runs, and only its customization is refused, ' +
      'so a package nobody is meant to customize may keep its namespace. To fix it, shorten ' +
      '`manifest.namespace` to 13 characters or fewer and rename the object names it prefixes to match.',
  ],
};

// The verdict is `validateControlFlow` from `@objectstack/spec/automation`, the
// call the automation engine's `registerFlow` makes; the rule file holds no copy.
export const FLOW_REGION_SHAPE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'flow-region-shape-invalid',
  covers: 'what makes a flow region one the engine registers',
  paragraphs: [
    'A `loop` body, each `parallel` branch and a `try_catch` try or catch region is a small graph of its ' +
      'own (ADR-0031). The automation engine runs it from its one entry node to its one exit node, so when ' +
      'it registers a flow it refuses a region that has more than one entry or exit, or a cycle, at any ' +
      'depth, and a `parallel` with fewer than two branches. A refused flow is not registered: the server ' +
      'logs a warning at boot and runs without it, so its trigger never fires.',
    'The rule asks the engine\'s own question: each flow is parsed with the flow schema and handed to the ' +
      'same region check the engine runs when it registers the flow, and the message is the engine\'s ' +
      'refusal behind the flow\'s name. Like the engine it reports a flow\'s first malformed region, so a ' +
      'flow with two may need two fixes. A flow the flow schema refuses cannot be judged and is reported ' +
      'as such, with the schema\'s issues. The server asks it too, when a flow is saved active or a draft ' +
      'is published, of the flow with its legacy spellings converted to the current ones: the body the ' +
      'engine registers.',
    'Not judged: a cycle in the flow\'s top-level graph, outside any region. The engine refuses that too, ' +
      'with a check this rule cannot reach.',
    'To fix a multi-exit region, add one node every exit of the region leads to; to fix a cycle, remove ' +
      'the edge that leads back; give a `parallel` a second branch or replace it with its one branch.',
  ],
};

export const STORED_EXPRESSION_CROSS_RECORD_INPUT_EXPLANATION: RuleExplanation = {
  rule: 'stored-expression-cross-record-input',
  covers: 'why a stored expression that reads another record drifts',
  paragraphs: [
    'A field that is not a `formula` and declares an `expression` is a stored computed field: the engine ' +
      'computes the expression from the row each write stores, on every insert and every update by id, and ' +
      'stores the result in the column, which is what lets a `summary`, a dataset or a report total it, and ' +
      'an import match a record by it. A `formula` field is the other kind: it has no column and is computed ' +
      'on every read.',
    'A stored expression may read one relationship hop, `record.employee.daily_hours`, and the write reads ' +
      'that value from the related record when it computes, with the platform\'s rights whoever saves: the ' +
      'stored value is a fact of the record and does not depend on what the person saving may read. A link ' +
      'the save itself sets counts only when the person saving may read the linked record, and a value read ' +
      'through a `tree` parent that is not shared with the person saving is stored blank. Whoever ' +
      'may read the stored field and the fields it reads is served the stored copy, also for a related record ' +
      'that is not shared with them, so hide the stored field from a permission set that must not see it. ' +
      'Nothing computes the row again ' +
      'when the related record changes: there is no list of the rows that read it, and the platform does not ' +
      'recompute rows across records. The stored value keeps what the related record held at this record\'s ' +
      'last write, and every total over it drifts, with no fault and no log. So the build and the object save ' +
      'door warn where the expression is written. A warning, not a refusal: a stored title that reads the ' +
      'owner\'s name is sometimes meant (an import matches a record by its stored title), and the drift can be ' +
      'repaired. A `--strict` run (`os lint --strict`, `os validate --strict`) fails on every warning, this ' +
      'one included; there is no per-rule switch, so a strict CI step fails until the field takes one of the ' +
      'ways forward below.',
    'Counted: a read through a reference field of the object as the registry serves it, at one hop or more, ' +
      'by any spelling the engine resolves (`record.a.b`, `record.?a.?b`, `record[\'a\'].b`): a `lookup`, ' +
      '`master_detail`, `user` or `tree` field the object declares, one an object extension adds, and a ' +
      'reference column the registry injects (`owner_id`, `created_by`, `updated_by`, each a `lookup` to ' +
      '`sys_user`). Not counted: a read of the reference itself (`record.employee`) or of its `id` ' +
      '(`record.employee.id`), which is the value this row stores, and a read through a field that is not a ' +
      'reference (an object or JSON value is part of this row). A `formula` field reading the same hop is not ' +
      'judged: it is computed on every read, so it never goes stale.',
    'Three ways forward. To read the current value, make the field a `formula`: it is current on every read, ' +
      'but a `formula` cannot be totalled. To keep a stored copy current, make it a snapshot field written by a ' +
      'flow on the related object that runs when the value changes and updates the records that point at it. ' +
      'To repair stored values that have drifted, run `os migrate stored-expressions --object OBJECT --field ' +
      'FIELD --changed --apply`, which writes every row of that object whose stored value of that field ' +
      'differs from its expression (it needs the database URL). The scope picks the rows, not the fields: ' +
      'the apply is a write, so each row it writes recomputes every stored field of that row, and a field ' +
      'of the same object reading the clock moves to the time of the run on those rows. Unscoped, ' +
      '`--changed` writes every row in the database whose stored value differs, and one reading the clock ' +
      'always differs. Without `--apply` the command is a dry run: it counts those rows and writes nothing.',
  ],
};

export const STORED_EXPRESSION_VOLATILE_INPUT_EXPLANATION: RuleExplanation = {
  rule: 'stored-expression-volatile-input',
  covers: 'which inputs a stored expression keeps from the write',
  paragraphs: [
    'A field that is not a `formula` and declares an `expression` is computed when the record is written, ' +
      'and the result is stored until the next write of that record. A `formula` field carrying the same ' +
      'expression is computed again on every read. For an expression over the record\'s own fields the two ' +
      'agree; for one that reads an input that changes without a write, they do not.',
    'Counted, as the engine binds them for a stored expression: the clock, through `now()`, `today()`, ' +
      '`daysFromNow()` and `daysAgo()`, so the stored value is the date or time of the last write; the acting ' +
      'user, under any of its four spellings `current_user`, `user`, `ctx.user` and `os.user` (an index ' +
      'spelling such as `os[\'user\']` included), so the stored ' +
      'value is about the user who last wrote the record, not the one reading it; and the acting user\'s ' +
      'permissions, through `can()` and `hasCapability()`, so it holds the writer\'s permission at that write. ' +
      'Not counted: `os.org`, the writer\'s organization, which is the record\'s own; and `label()`, which ' +
      'reads the declared option labels for a stored value, never the reader\'s locale.',
    'A warning, as a read of another record is: a value of the moment of the write is sometimes what is meant (who last ' +
      'changed the record), and the build and the save door both pass it. A `--strict` run (`os lint ' +
      '--strict`, `os validate --strict`) fails on every warning, this one included. A `formula` field reading ' +
      'the same inputs is not judged.',
    'To show the current value, make the field a `formula` (current on every read, but not summable). To keep ' +
      'a stored value current as time passes, recompute it with a scheduled flow that updates the records. ' +
      '`os migrate stored-expressions --changed --apply` recomputes such a value to the time of the run: ' +
      'unscoped, on every row; scoped with `--object` and `--field` to another field, on every row of that ' +
      'object the repair writes, since a write recomputes every stored field of its row.',
  ],
};

export const FIELD_LABEL_DUPLICATE_EXPLANATION: RuleExplanation = {
  rule: 'field-label-duplicate',
  covers: 'which fields and which labels are compared',
  paragraphs: [
    'Every surface that draws an object\'s fields names a column by its label: the list grid\'s header, the ' +
      'kanban card\'s field line, the form\'s caption, the export and import columns. Two visible fields with one ' +
      'label are two columns a person cannot tell apart, and editing one reads as editing the other. The common ' +
      'case is a field added beside a platform field it duplicates, such as a `user` field labelled like the ' +
      '`owner_id` column the platform adds to every user-owned object (served as "Owner" in English and under ' +
      'its translated label in other languages).',
    'Compared: the fields the object serves, that is its own fields plus every `objectExtensions` field of the ' +
      'same stack, each under the label an extension\'s `fieldPatches` leave it with, and the columns the platform ' +
      'injects on it (`owner_id` and the `created_*` / `updated_*` ' +
      'audit columns; the organization, business-unit and queue columns are hidden). A field you declare under ' +
      'one of those names replaces the injected column. A field with `hidden: true` is not compared, and a field ' +
      'with no label is drawn under its unique name and is not compared either.',
    'Labels are compared as a reader is served them, trimmed, otherwise exactly: once as written, and once per ' +
      'locale, for every locale a `translations` bundle of the stack carries and every locale the platform ' +
      'translates the injected columns into (`en`, `zh-CN`, `zh-Hant`, `ja-JP`, `ko`, `es-ES`, `fr`, `de`, `pt-BR`, ' +
      '`ru`, `ar`). The second set needs no bundle: ' +
      'a reader in one of those languages sees the injected columns translated while your untranslated field ' +
      'keeps the label you wrote, so a field labelled "负责人" clashes with `owner_id` for a `zh-CN` reader only, ' +
      'and the finding names that locale.',
    'An error at `os build`, `os validate`, `os lint` and the metadata publish door. At the door a write of ' +
      'another object is never refused for a clash a stored object carries, while saving the object itself is ' +
      'refused until its clash is fixed. An `object_extension` publish is refused for a clash the fields it ' +
      'adds or the labels it patches create on the object it extends, two of its own fields included, judged on that object as it will be served, and never for one ' +
      'the object already carried, nor for what is left of one after the extension took a field out of it. ' +
      'Nothing on the boot path runs the rule, so an installed app keeps ' +
      'loading. To fix it, give each ' +
      'visible field its own label (a patched one in the `fieldPatches` entry that sets it; in the translation bundle too, when only a translation clashes, with that language listed in ' +
      '`i18n.supportedLocales`, or the translation is not served; the publish ' +
      'door reads no bundle, the build does), set ' +
      '`hidden: true` on the field readers should not see, or drop the duplicate and use the platform\'s column.',
  ],
};

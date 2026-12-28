// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Mappings that name a source (`validate-sourced-mapping.ts`) ────────────

export const SOURCED_MAPPING_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'sourced-mapping-refused',
  covers: 'what a mapping that names a source must declare',
  paragraphs: [
    'A mapping with a `connectorSource` or a `datasourceSource` is pulled by a `job` (ADR-0153). It is refused ' +
      'when no run of it could be honoured, in the same words by `defineStack` (so `os validate` and `os build`) ' +
      'and by every metadata door: save, publish, package publish, rollback and move-in.',
    'What the mapping alone decides: one source; `mode: \'upsert\'` with an `upsertKey` that a `fieldMapping` ' +
      'entry, or the pull itself, writes; a delete policy the source can honour; no `javascript` transform; two ' +
      'different query parameters for the connector\'s watermark and its paging; a source object that is not the target; ' +
      'at most one of `watermark.rereadSeconds` and `watermark.rereadAmount`, and neither beside `full: true`.',
    'What its objects decide: the target is `managedBy: \'synced\'` and has no `external` binding. A ' +
      '`datasourceSource` names a federated object (one with an `external` binding) whose `columnMap` maps a column onto `id`, of a string type or ' +
      'an exact integer one; its `watermark.field` is a `datetime`, a `date` or an exact integer; and an entry ' +
      'copies that field unchanged onto a target field of the same type. `rereadSeconds` needs a read position that is a ' +
      '`datetime` or a `date`, and `rereadAmount` one that is a number: for a `connectorSource` the position is a value of ' +
      'the target field `watermark.field` is copied onto.',
    'An exact integer is a `number` field with `scale: 0` and a `precision` of 15 or fewer digits. A number key, or ' +
      'an integer watermark with no `precision`, may still pull correctly while its values are small, so only the ' +
      'build refuses it, and a metadata door answers the warning `sourced-mapping-not-exact`. A number watermark ' +
      'with no `scale: 0` is refused by both, because every run refuses it.',
  ],
};

export const SOURCED_MAPPING_NOT_EXACT_EXPLANATION: RuleExplanation = {
  rule: 'sourced-mapping-not-exact',
  covers: 'why a pull declares the size of its number key',
  paragraphs: [
    'A warning at the metadata door only: the mapping is stored and its pulls run. The build refuses the same ' +
      'declaration, as `sourced-mapping-refused`.',
    'The `id` of the source object is a number that does not declare `scale: 0` and a `precision` of 15 or fewer ' +
      'digits, or is of a type that is not a key; or the watermark is an integer that declares no such `precision`. ' +
      'A larger integer can read back rounded. The run judges every value, copies the rows while each is exact, and ' +
      'stops with `source_key_not_exact` or `watermark_not_exact` at the first that is not.',
    'Declare `scale: 0` and the `precision` on the field of the source object, or key the source on a string column.',
  ],
};

export const SOURCED_MAPPING_RUN_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'sourced-mapping-run-refused',
  covers: 'why a saved mapping with a source would not run yet',
  paragraphs: [
    'A warning at the metadata door only: the mapping is stored, and as things stand every pull of it is refused.',
    'Its target or its source object is not among the objects the door sees. It may be published later. Under a ' +
      'package, the door sees that package, the packages its manifest declares in `dependencies`, and platform ' +
      'objects, so an object of any other package reads as missing until the dependency is declared. The build ' +
      'refuses the same name, because it holds every object of the stack.',
    'Or the declaration is one the build accepts and the pull refuses: a connector `watermark.field` no entry ' +
      'copies unchanged, an entry that writes a `_sync_` column, or a target with `systemFields: false` while ' +
      'the source marks deleted rows.',
  ],
};

export const SOURCED_MAPPING_DELETIONS_UNMARKED_EXPLANATION: RuleExplanation = {
  rule: 'sourced-mapping-deletions-unmarked',
  covers: 'why a mapping keyed on a `_sync_` column marks no deletion',
  paragraphs: [
    'A warning at the metadata door only: the mapping is stored and its pulls write their rows, but a record the ' +
      'source deleted is never marked, although `deletePolicy` is `mark` (the default).',
    'The delete mark compares `_sync_external_id`, the text of the `upsertKey` values. The pull spells it before it ' +
      'fills its own columns, so a key that names one of them (`_sync_source`, `_sync_source_package`, ' +
      '`_sync_pulled_at`, `_sync_run_id`) leaves it empty on every row.',
    'Write `deletePolicy: \'ignore\'` on the source, or name in `upsertKey` only fields a `fieldMapping` entry writes.',
  ],
};

export const SOURCED_MAPPING_OVERRIDE_NOT_PULLED_EXPLANATION: RuleExplanation = {
  rule: 'sourced-mapping-override-not-pulled',
  covers: 'why customizing a packaged mapping does not change its pull',
  paragraphs: [
    'A mapping saved with `overrides` customizes a mapping a package ships. A job that belongs to a package reads ' +
      'its mapping from that package, so its pull keeps the packaged mapping, and the customization changes only ' +
      'what a read of the mapping by its bare name answers.',
    'To pull from another place or into another shape, save a mapping under a name of its own and a job that ' +
      'pulls it.',
  ],
};

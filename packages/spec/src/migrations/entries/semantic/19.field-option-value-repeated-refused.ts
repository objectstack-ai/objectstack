// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A field's inline `options` that declare one `value` twice are refused at
// the field's schema door (`data/option-values-distinct.ts`), the rule a
// shared `picklist` was already held to at registration. It narrows what the
// metadata save, publish, `os build` and `os validate` accept; no key is
// removed, so there is no tombstone. Measured first-party exposure at this
// change: zero — no example app or platform object repeats an option value.
// Not converted: which of the two labels the author meant is a judgement.
export const entry: SemanticMigration = {
  id: 'field-option-value-repeated-refused',
  surface:
    'objects[].fields[].options and objectExtensions[].fields[].options, on any field type that takes '
    + 'options, when two entries declare the same `value`; also the `field` a `FieldWidgetPropsSchema` '
    + 'parse carries, which is the same field schema.',
  replacement:
    'One entry per value: remove the repeated entry, or give it a value of its own. The refusal names the '
    + 'value and the positions of both entries.',
  reason:
    'A record stores an option\'s value, and every reader that shows the record (lists, chips, reports, '
    + 'a stage renderer) maps that value back to one option. Two entries for one value left its label '
    + 'and colour ambiguous. A shared picklist with a repeated value was already refused at registration; '
    + 'the same list written inline on the field passed every door. No rewrite can choose between the two '
    + 'labels, so the author decides.',
  acceptanceCriteria:
    'Every option list in the stack declares each value once, and `os validate` passes. A field whose '
    + '`options` repeat a value is refused at parse with an issue at `fields.NAME.options.INDEX.value` that '
    + 'names the value, and the metadata save and publish of such an object are refused. A stored object '
    + 'whose body carries the repeat still registers at boot and is served badged invalid, and is refused at '
    + 'its next save or publish until the repeat is removed. A stored object extension row carrying the '
    + 'repeat also registers at boot with the field as stored, so every field it adds stays served; the boot '
    + 'logs one error-level `[metadata_spec_invalid]` line naming the row, the path and this entry, and the '
    + 'row is refused at its next save or publish until the repeat is removed.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};

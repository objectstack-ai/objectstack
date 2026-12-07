---
'@objectstack/spec': minor
---

fix(spec)!: a field whose inline `options` declare one value twice is refused at every author door, as a shared picklist with a repeated value already was

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-data/references/examples-objects.md` teaches inline select options and already declares each value once; the refusal names the value, both entries and the fix

<!-- adr-0087: registered field-option-value-repeated-refused -->

**BREAKING** accept-set narrowing. FROM a field (on an object or an object extension, any type that takes `options`) whose `options` declare the same `value` in two entries saving, publishing and passing `os validate` / `os build`, TO that field refused by the field schema at every door: the metadata save (draft or active) and publish answer `422 INVALID_METADATA` with an issue at `fields.NAME.options.INDEX.value`, and `os validate` / `os build` report the same issue. The message reads `This field's \`options\` would carry the value 'a' twice: it is declared by option 0 and again by option 1.`, worded as the shared-picklist refusal is.

Why. A record stores an option's value, and every reader that shows the record maps the stored value back to one option, so a repeated value left its label and colour ambiguous in lists, chips and reports. A shared `picklist` whose options repeat a value was refused at registration; the same list written inline on the field passed every door silently. The `Field.select(['In Progress', 'in progress'])` string form, whose two labels derive one value, is refused the same way.

A stored object whose body carries the repeat still registers at boot and is served badged invalid; it is refused at its next save or publish until the repeat is removed. A stored object extension row carrying the repeat is not registered at boot (the loader logs and skips it), so the fields it adds are absent until the row is fixed: before upgrading, run `os validate` for packaged extensions and read each runtime-authored extension's `_diagnostics` on the metadata read. No conversion rewrites it (which label the author meant is not recorded); the ADR-0087 semantic entry `field-option-value-repeated-refused` carries the rewrite to the upgrade guide.

## FROM → TO

| FROM | TO |
|:---|:---|
| `options: [{ value: 'a', label: 'A' }, { value: 'a', label: 'A2' }]` | `options: [{ value: 'a', label: 'A' }, { value: 'a2', label: 'A2' }]` |

One-line fix: declare each option value once; remove the repeated entry, or give it a value of its own.

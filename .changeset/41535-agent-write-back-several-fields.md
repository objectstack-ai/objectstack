---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/trigger-record-change': minor
'@objectstack/platform-objects': patch
'@object-ui/i18n': patch
---

feat(spec): an agent's write-back can name up to five fields of its object

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #42580

`writeBack` takes `fields` beside the single `field` it took before: one to five entries of `{ field, allowedValues? }`, one value written into each. A target names exactly one of the two spellings. Every agent written with `writeBack: { object, field }` parses, publishes and runs as before.

```ts
writeBack: {
  object: 'support_case',
  fields: [
    { field: 'ai_summary' },
    { field: 'category', allowedValues: ['billing', 'bug'] },
    { field: 'risk_score' },
    { field: 'needs_callback' },
  ],
},
```

- **Field types.** A write-back field may be `text`, `textarea`, `markdown`, `number`, `boolean` or `select`, for both spellings. `AGENT_WRITE_BACK_FIELD_TYPES` lists the six.
- **Refused at publish, and by `os validate` / `os build` for an object they can see.** A field named twice (`agent-write-back-field-duplicate`), a `select` with `multiple: true` (`agent-write-back-select-multiple`), a `select` that takes its options from a picklist instead of declaring its own (`agent-write-back-select-no-inline-options`), a `number` without both `min` and `max`, or with `min` above `max` (`agent-write-back-number-unbounded`), and `allowedValues` that are not option values of the field (a number or boolean option is matched by its string form) or sit on a field that is not a `select` (`agent-write-back-allowed-values`). A sixth entry, or `field` and `fields` together, is refused when the definition parses. The existing rule ids keep their meaning.
- **`agentWriteBackTargets(writeBack)`**, exported from `@objectstack/spec/ai`, reads either spelling as a list of `{ field, allowedValues? }`. The lint rules, the record trigger and Studio all read targets through it; a host runner should too.
- **Background trigger.** An edit that changes only write-back fields, any of them, starts no run. `agentTriggerBindingOf` keeps `field` (the first write-back field) and adds `fields` when there are several; `agentTriggerBindingFields(binding)` reads the whole set either way.
- **Run contract.** `POST /api/v1/ai/agents/:name/run` answers may carry `run.fields` (every write-back field, in order; `run.field` stays the first) and `values` (one value per field: string, number or boolean). Both are additive and optional.
- **Studio.** The agent form's Write-back section lists Fields as rows, each with a field picker and optional allowed values. An agent saved with the older single `field` keeps that row until it is cleared. The test panel shows one value per field when the run answers `values`, and its write warnings and the background panel name every field.

The open edition still runs no agent. A hosted runner that writes several fields ships separately; until then a runner that reads only `writeBack.field` will not see the `fields` of a new definition.

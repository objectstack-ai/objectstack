---
'@objectstack/lint': minor
'@objectstack/cli': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(lint,cli,metadata-protocol)!: `os validate` and `os build` refuse a roll-up over a column the platform never returns

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered roll-up-over-unreturned-column-refused) the same roll-ups, refused one step earlier; the entry now names the build -->

A `summary` field that names a column the platform never returns (a field declared `internal: true`, or a `secret` or `password` field) is not computed: its total stays empty. The build now says so, where before only the server log did.

**BREAKING** for `os validate`, `os build` and `os lint` on a project that holds such a field, its child object and each object its `filter` reaches: the command reports the error `rollup/unreturned-column` at `summaryOperations.relationshipField`, `summaryOperations.field` or `summaryOperations.filter`, names the column, and fails. A roll-up the engine cannot judge, such as one whose `filter` reaches through more than 8 related objects, is reported under the same id. The runtime computed none of these roll-ups before.

Migration — FROM: `summaryOperations: { object: 'device', function: 'count', filter: { internal_note: 'x' } }`, where `internal_note` is `internal: true`. TO: `summaryOperations: { object: 'device', function: 'count', filter: { status: 'active' } }`. Fix: name a column that reads return, or remove the field.

Saving or publishing an object, or an object extension, that makes a column internal still succeeds, alone or with its whole package, and the answer's `advisories` now name each roll-up in reach that stops being computed because of it. A draft save names none; its publish does.

Unchanged: a `filter` that asks only whether a `secret` or `password` field holds a value (`{ api_token: { $null: false } }`), a roll-up whose child object, or an object its `filter` reaches, is in another package the build does not see, and a name no field declares, which the build does not report.

New in `@objectstack/lint`: `AuthoringRuleContext.summaryReadRefusal`, the engine's answer the rule is judged with; without it the rule is silent.

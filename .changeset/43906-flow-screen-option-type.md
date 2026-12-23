---
'@objectstack/lint': patch
---

feat(lint): warn when a screen field lists options its `type` does not take

Clause-②: yes (widening)
Metadata-protocol: none

A `screen` field that lists `options` is drawn as a picker whatever its `type` says, and the picker submits the option's own `value`. The resume then checks that value against the `type`, so a `number` field offering `'low'` and `'high'`, or a `text` field offering `1` and `2`, refused every choice: the flow validated, saved and published, and nobody could get past the screen.

`os validate`, `os build`, `os lint` and the publish door's advisories now report it as `flow-screen-option-type-mismatch`, a **warning**: one per field, naming the field, its type and the option values that do not fit. Fix it with `type: 'select'`, which accepts any option value, or by giving every option a value of the field's kind: a number for `number`, `currency` and `percent`; a string for `text`, `textarea`, `email`, `url` and `phone`.

Nothing is refused that was accepted before. A field whose options all fit its type stays quiet, and so does every other type. Like every warning, it makes `os validate --strict` exit 1.

The package exports the rule's id as `FLOW_SCREEN_OPTION_TYPE_MISMATCH`.

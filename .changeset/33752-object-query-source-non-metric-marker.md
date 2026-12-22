---
'@objectstack/spec': minor
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

feat(spec): an answer's `source` block can say its figures are a non-metric reading, and the chat labels it

Clause-②: yes (widening)
Metadata-protocol: added

`ObjectQuerySourceSchema` gains the optional `nonMetricReading: true`. A producer sets it when a question about a business metric was answered from an object query instead of a governed dataset metric (ADR-0149 D3 rule 4). Until now only the text of `source.line` said so.

The chat's "How this was computed" block shows a "Non-metric reading" label for a source that carries the marker, in every console language. A source without it, such as a plain record read, looks as before.

Nothing to change on upgrade: a block without the key still parses. The key is `true` or absent; `false` and `null` are refused.

---
'@objectstack/spec': patch
'@objectstack/core': patch
---

Clause-②: no
Metadata-protocol: none

The refusal of a key retired after 19.0.0 now names `os migrate meta --from 19.0` instead of `--from 18`. The hint names a start version that replays nothing the app has already applied: an app on 19.0.0 has taken the protocol-19 step, so its run lists only the edits retired since. This covers the refusals of `agent.access` and `agent.permissions`, a form's `sharing.password` and `sharing.allowedDomains`, a relationship field's `relatedList: 'primary'` or `true`, `relatedListTitle`, `relatedListColumns`, `inlineTitle`, `inlineEdit`, `inlineColumns` and `inlineAmountField`, the two translation keys that followed them, and a `totalField` without `amountField`. The boot warning for a stored translation that still carries one of those two translation keys names the same start.

An app still on 18.x keeps starting from its own release, `os migrate meta --from 18`, and each of these refusals now says so. A boolean `inlineEdit`, which 19.0.0 already refused, keeps naming `--from 18`. What is accepted and what is refused does not change, and neither does any conversion.

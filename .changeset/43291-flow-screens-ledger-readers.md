---
'@objectstack/spec': patch
---

docs(spec): the liveness ledger's `flows.screens` row names every current reader of a screen's copy

Clause-②: no
Metadata-protocol: none

The `flows.screens` row of `liveness/translation.json` said that no console code reads a screen field's translated option labels, and that the screen `description` stays untranslated. Neither is so: the flow runner translates the option labels through `resolveFlowScreenFieldOptions`, and the automation engine picks the translated heading and body text before it renders them. The row's evidence now names those readers and the ones that show a screen's heading in a drawing of the flow, and the `flows` row above it agrees. No status changes, and no schema or runtime behaviour moves.

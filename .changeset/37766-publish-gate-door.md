---
'@objectstack/metadata-protocol': patch
---

feat(metadata-protocol): a plugin can add an authoring gate beside a type's owner gate, and an added gate also judges a draft's promotion

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `ObjectStackProtocolImplementation` gains `addAuthoringGate(type, gate)`, and `MetadataAuthoringGateContext` gains an optional `pending`.

`registerAuthoringGate` keeps one gate per type, and a second registration still replaces the first. A plugin that needs to judge a type another plugin owns now adds its gate with `addAuthoringGate` instead. plugin-security owns `object`, for example.

- An added gate runs after the owner gate, in the order gates were added, on every write the owner gate runs on: a save in either mode, and a restore.
- An added gate also runs when a draft is promoted to `active` (`publishMetaItem`, a package publish, a judge-only call), with `state: 'active'`. The owner gate still does not run there.
- At a package publish's promotion, an added gate is handed `pending`: the `object` and `flow` bodies of the batch's drafts, which go `active` with this one. A gate that reads other items reads these in place of the live ones of the same name, so a batch is judged as it will be live. `pending` is absent on a save, a restore and a single publish.
- A declared `package-author` channel runs no added gate, as it runs no owner gate.
- A throw from an added gate refuses the write before it is stored, as an owner gate's does.

---
'@objectstack/scenarios': patch
---

docs(scenarios): the packed checklist no longer lists the agent rate window as a known gap

Clause-②: no
Metadata-protocol: none

`@objectstack/scenarios` packs a copy of the platform checklist's area files (`docs/qa/platform-checklist/areas/*.json`) into `dist/library/`. The text of two items of the `ai` area changes in that copy. The scenario cards, the runner and the CLI are not touched.

- `ai.agent-chain-bounds`: the `fixtures.knownGaps` line that said ADR-0165 proposes a 15-minute rate window where the cloud host ships 60 minutes is removed. ADR-0165 now carries dated Notes that name the cloud host's window (5 started runs per agent per record in any 60 minutes) and its total per agent (100 record-triggered runs in any 60 minutes). The item's last `source` line now points at those Notes.
- `ai.agent-chain-fan-out`: the `fixtures.knownGaps` line on the host's cap per agent points at the same Notes and no longer says that ADR-0165 does not name that total.

Both items move to revision 3 with a `history` row. No `acceptance` clause, `steps` entry, `negative` entry or `fixtures.requires` entry of either item changes.

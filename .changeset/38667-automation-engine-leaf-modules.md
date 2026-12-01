---
'@objectstack/service-automation': patch
---

refactor(service-automation): the automation engine's top-level declarations move out of `engine.ts` into eight leaf modules, unchanged

Clause-②: no
Metadata-protocol: none

Internal only: no behaviour changes and nothing is added to or removed from the package entry. The 100 declarations ahead of the `AutomationEngine` class (the node executor contract, the trigger and connector contracts, the run log, the run trigger, the signals, the resume and suspension shapes, the dispatch stores and the flow registration helpers) now live in `engine-*.ts` modules, each one byte for byte as it stood; `engine.ts` re-exports every name it exported before. The published declaration carries the same 156 declarations and the same export list; the built files differ only in the order the bundler lays them out.

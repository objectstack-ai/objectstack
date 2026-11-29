---
'@objectstack/scenarios': patch
---

feat(scenarios): a gallery app exports only when it also installs as a trial copy, with its sample data, and answers there

Clause-②: no
Metadata-protocol: none

`gallery-refresh` now runs `run-scenarios --modes scratch,template --template-sample-data`. The new `--template-sample-data` flag makes template mode install the passing scratch build unmanaged with the card's seed rows as the package's sample data (the same rows the export writes into `source/src/sample-data.json`) and the install door's seed copy on (`seedSampleData: true`). Its Run half then seeds nothing itself: it reads the card's rows back from the copy, binds the copied rows to the persona users it creates afterwards (`owner_id`, a persona record's `user` field, a user-handle field), and asks every question and operation over those rows. A card row the copy does not hold is refused by name, so every turn that reads it is not measured. The record keeps the door's report (`seed.copied`) and the bound fields (`seed.bound`), `template.seedSampleData` says the install asked for the copy, and the scorecard's Seed cell reads `N/M copied by the install`. Without the flag, template mode seeds as before. The flag is refused when `--modes` leaves template out.

The exporter's pass rule now owes the template mode run that way, beside scratch mode's six halves. A record without it, a template mode run without the sample data copied, a refused unmanaged install (the door's status, code and message are the reason) or a failed template half keeps the card out of the gallery. The reason shows in the refresh PR body under `Refused`.

The exported `source/` now installs as the customer's own editable copy. `objectstack.config.ts`'s `manifest` gains `installModes: ['unmanaged']` and `objectstack.manifest.json` gains `solutionType: 'template'`. A build that carries code `plugins` is refused, because `defineStack` refuses that install mode beside code. Install modes the build already declares with `'unmanaged'` are kept as they are.

`export-gallery --check` gains the `app-install-modes` finding: an app whose `source/objectstack.config.ts` `manifest:` literal, read as written, declares no `installModes` containing `'unmanaged'`. A gallery tree exported before this release carries that finding until the next refresh rewrites it.

---
'@objectstack/lint': patch
---

fix(lint)!: os i18n extract and os i18n check propose the heading of a field group an extension places on another package's object

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now expects the _sections key os validate already accepts for a placed group, and a translator fills it by adding one bundle entry, which no metadata migration writes -->

A package can place a field group on another package's object (`objectExtensions[].place[].group`), and since #40925 `os validate` accepts a translation for its heading under `objects.<object>._sections.<key>.label`. `os i18n extract` and `os i18n check` read only the object's own `fieldGroups`, so they never proposed that key and never reported it missing: the heading stayed in the source language unless the author already knew the key.

Both commands now read the object's sections as the registry serves them: the owner's groups, then the groups extensions place (top-level `objectExtensions` and `packages[]` alike), or a `.custom` arrangement that replaces them. A placement the registry does not apply (the target declares no `fieldGroups`, or the owner already declares the key) adds no key. A field placement (`{ field, group }`) counts toward its group only where the registry applies it: a field the extension owns, into a group present before any `.custom` arrangement that places no related list.

**BREAKING** for a stack that runs `os i18n check --strict` (or `--threshold`) and places a field group on another package's object. The coverage gate now expects `objects.<object>._sections.<key>.label` for that group's heading, with the group's `label` as the source text, so a stack that passed before without that translation now reports it missing. Two more moves of the expected set follow from reading the object as served: an owner group whose only visible members are fields an extension adds is now expected, and under a paired `.custom` package's `fieldGroups` arrangement the arrangement's groups are expected and the owner groups it drops are not. Add the translation to clear a new report.

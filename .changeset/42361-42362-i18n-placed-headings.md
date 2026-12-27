---
'@objectstack/lint': patch
---

fix(lint)!: `os i18n extract` and `os i18n check` ask for the headings a placed field group draws

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the coverage report, which now expects the heading keys of placed field groups it missed, and a translator fills them by adding bundle entries, which no metadata migration writes -->

Two cases where the translation tools and the record page disagreed about section headings:

- A field group that an object extension places on an object the project does not define (a module adding a group to another package's object) had no translation key, so its heading stayed in the source language with no warning. The tools now ask for `objects.<target>._sections.<group>.label`, as they already ask for the fields the extension adds there. Only the groups the project places are asked for, never the target's own.
- A field that a group's `fields` list already names is not moved by a `{ field, group }` placement at run time, but the tools moved it. Where a `.custom` package then arranged the groups, they could ask for a heading the page does not draw, or miss the one it does. They now follow the page.

**BREAKING** for a project in one of these cases that runs `os i18n check --strict`, `os i18n check --threshold`, `os lint --i18n-strict` or `os i18n extract --check`: a run that passed before can now fail. The first three name the missing heading; `os i18n extract --check` fails because the generated bundles are out of date, either because a heading is missing from them or because they still hold one that is no longer expected. The remedy is to run `os i18n extract`, then translate the new `_sections` entries. `os i18n check` without those flags still exits 0 and lists the gap as a warning; `os validate` is unchanged.

Three limits, all because the tools cannot see an object outside the project. They ask for the heading of a placed group that the page may not draw where that object declares no `fieldGroups` (the platform then does not apply the placed group, and the boot log says so), already declares a group with the placed key, or already declares a field that the extension declares again. Translate the heading, or remove the group from the extension.

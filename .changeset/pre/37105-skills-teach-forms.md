---
'@objectstack/skills': patch
---

docs(skills): `objectstack-ui` teaches a form as a `form` item in `forms:`, and `views:` as lists only

Clause-②: no
Metadata-protocol: none

ADR-0159 makes a form a metadata type of its own. The published skill now teaches that one shape and no other.

`skills/objectstack-ui/rules/list-views.md`: the section *Form Views* is now *Forms*. A form is a `form` item in the stack's `forms:`, written with `defineForm` in a `*.form.ts`: `name` (`OBJECT.KEY`, its prefix equal to `object`), `object`, and the form body at the top level. It is a form something opens, either a public form (it declares `sharing.publicLink`) or one an action of `type: 'form'` opens by its `target`; `os validate` warns `form-consumer-less` on a form with neither. The record's New and Edit forms stay the object's `fieldGroups` and are never a `form` item. The section carries one type-checked `defineForm` example and teaches:

- `viewKind`, `config` and `data` are refused on a `form` item: a form is bound with `object`.
- A form left open on a public address another form holds is refused, naming both forms (`form-public-address-taken` from `os validate`, `409 FORM_ADDRESS_TAKEN` from a save). A form holds its address while its `publicLink` names it, switched on or off.
- Translations sit under `forms.NAME` (`.label`, `.title`, `.description`, `.submitBehavior.*`, `.sections.SECTION.*`); a section with no key there reads `objects.OBJECT._sections.SECTION`.

No example authors a form inside a view any more: the `defineView` container example lists `list` and `listViews` only, and one sentence says never to author a form inside a view (a container's `form:` or `formViews`, a `viewKind: 'form'` item): one an action opens, or that declares a `publicLink` or `overrides`, moves to `forms:`, and only the rest is deleted, since New and Edit never loaded it.

`skills/objectstack-ui/SKILL.md`: Trap 1, the routing table's form row (`*.form.ts`) and the Action Types `form` row name the `form` item. `rules/navigation.md` says `form` item and links the renamed heading.

A reader who linked `rules/list-views.md#form-views` or `#field-conditional-rules-in-forms` finds those headings gone: the first is `#forms`, and the second is one clause of the Forms paragraph that points at objectstack-data's Conditional Field Rules.

The words are paid for in the same file, and the three token ceilings follow their files down: `rules/list-views.md` 4510 to 4509, `SKILL.md` 2228 to 2227, `rules/navigation.md` 2559 to 2556. Cut from `rules/list-views.md`: the *Field Conditional Rules in Forms* section, the third copy of the `defineView` scaffold (the `userActions: { search: false }` example, now its one key inline), and a sentence of Master-Detail item 1 that `SKILL.md` Trap 2 states word for word.

`evals/views-apps-actions-pages.json`: case 25 now expects a `form` item an action opens, with its sections' `columns`; new case 28 expects a public `form` item and the answer that the address is held by a switched-off form that keeps its link. Cases 1, 6 and 19 keep their prompts and no longer name a form authored inside a view.

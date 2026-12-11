---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui and objectstack-data teach a field group's `columns`

Clause-②: no
Metadata-protocol: none

A field group may declare `columns: 1` or `2`, the ceiling on how many columns its fields take on the record page. The skills did not name the key, so an agent could not learn it from them. Two places now teach it, with no file growing:

- **`objectstack-ui/SKILL.md`, trap 5 (the object declares its record page).** A group's `columns: 2` sets its section to at most two columns: a narrow surface draws one, a wide field takes the row, the forms ignore it, and it is refused beside `relatedList`.
- **`objectstack-data/references/examples-objects.md`, Field Groups.** One bullet for the key, and the example's first group declares `columns: 2`. The section's heading drops its "(MVP)" suffix, so its anchor is now `#field-groups`.

Nothing an author can write changes. The bundle's eval cases are not shipped.

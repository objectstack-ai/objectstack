---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(spec,platform-objects,app-shell): the view form's layout settings read in the author's language

The settings of the kanban, calendar, Gantt, gallery, timeline and chart
layouts had no words of their own, so Studio showed the schema's developer
texts, in English in every language. Each row now has a name and a help line
that say what the setting does, and all eleven languages carry them. The
view's Data row, its label and its description have them too.

**Four rows leave the view form.** User actions no longer shows Buttons, and
Timeline no longer shows Scale: nothing reads either. Data no longer shows the
two rows of the schema source, which a person cannot fill in there. The
schemas still accept all four, and a stored value is kept.

The object form's Action layout says what it does in plain words. Three
settings that were wider than their one-column section squeezed the other
settings on an object's Details tab to a strip, and now fit it. The Field
History setting stands under its name, which it had pushed into a strip too.

"More fields" of the hook inspector no longer offers `capabilities` and
`memoryMb`. They need an exported handler function, which Studio cannot store,
so the save was refused. A hook that already holds one still shows it.

No schema accepts or refuses anything new. `GanttQuickFilterSchema` and the
bands of `GanttConfigSchema`'s time segments gain JSON Schema titles.

Clause-②: yes (widening)
Metadata-protocol: none

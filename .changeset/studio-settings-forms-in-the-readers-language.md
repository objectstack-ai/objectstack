---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(spec,platform-objects,app-shell): Studio's nested settings read in the author's language

The nested settings of the agent, app, dashboard, flow, hook, object, page and
report forms had no words of their own, so Studio showed the schema's developer
texts, in English in every language: an app's Branding, a list page's Empty
state, a flow's Error handling, a report's Chart. Each row now has a name and a
help line, and all eleven languages carry them.

**The agent form offers three settings again.** Under Model it had offered the
model's name alone. Temperature, the longest answer and Top P are back; the
schema always accepted them.

The list, record and selection rows of an object's Action layout are now two
lists of names each, in place of a JSON box. A list page's User actions no
longer show Refresh, Add Record Form and Buttons, which a page never applied.
A chart type is shown by its name
in every language. "More fields" of the hook inspector shows the same names and
help as the rest of the form. The background job preview says Time limit and
Import, the words the job form uses.

No schema accepts or refuses anything new. `ChartSeriesSchema` and
`ChartAnnotationSchema` gain JSON Schema titles.

Clause-②: yes (widening)
Metadata-protocol: none

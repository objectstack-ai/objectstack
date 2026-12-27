---
'@object-ui/components': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/i18n': patch
---

feat(ui): the Console shows a filter that compares two fields by both labels

Clause-②: yes (widening) — widened face: one new key, `filterBuilder.compareWithValue`, in `@object-ui/i18n` (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

A view's filter can compare a field with another field of the record, `value: { $field: 'on_order' }`. The Console's condition row and filter panels drew such a value as `[object Object]`, or left the condition unnamed. They now read it.

- **The condition row, on a computer and on a phone.** A chip names both fields by their labels, "Left to deliver: Greater than On order", for the view's own condition and for the reader's. The operator is always named, so on a choice field the second label does not read as a choice. Pointing at a condition's chip now shows its full text, which a narrow chip cuts.
- **The filter builder and the quick filter panel.** The second field is shown by its label. The operator list holds only the operators that compare two fields; an edit of the other conditions keeps the comparison. "Compare with a value" takes the second field out and leaves the row an empty value, and the condition can be removed. When the first field is changed, the second one stays if the two still compare, else the row starts empty.
- **The list behind a dashboard or report number.** A widget filter that compares two fields is a chip the reader can change or remove, like the widget's other conditions. It was an unnamed one.
- **`@object-ui/i18n`.** A new key `filterBuilder.compareWithValue` in every locale pack.

No control picks a second field: such a rule is written in the view's source.

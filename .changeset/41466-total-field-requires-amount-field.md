---
'@objectstack/spec': minor
'@object-ui/plugin-form': minor
---

feat(spec, plugin-form)!: a master-detail entry that sets `totalField` must name the child column it sums in `amountField`

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered master-detail-amount-field-defaulted -->

**BREAKING** accept-set narrowing of the `record:line_items` props and of an `object-master-detail-form` detail entry (`details[]`). `totalField` is the PARENT field the line sum is saved to and `amountField` the CHILD column summed. An entry that set `totalField` with no `amountField` used to sum the child column named `amount`, a column chosen by its name: a child with no such column saved 0 to the parent, with nothing to say so. Only a total the metadata states is summed now, so both entries refuse `totalField` without `amountField` at parse, with a prescription naming `amountField`, and the published JSON Schema carries the same rule (`dependentRequired`). The renderers (`LineItemsPanel`, `MasterDetailForm`) read `amountField` alone: given an entry without it, they save the lines, write no parent total, draw no grid footer for it, and say so in the console. On a detail entry the child's `inlineAmountField` does not stand in for `amountField` when the entry sets `totalField`.

- **Upgrade impact.** A page source that sets `totalField` alone fails `os validate` / `os build` / `os lint` with the prescription. Stored and built pages are rewritten on load by the conversion `master-detail-amount-field-defaulted`, which writes the column the renderer summed, so totals are unchanged: `amount` on a `record:line_items`, and on a detail entry `amount` or the `inlineAmountField` the child's relationship field declares. A detail entry whose column depends on a child object the converted document does not carry is left as stored and reported as a TODO, because writing `amount` there could move a total off a declared column. A stored page row converts with the stored object and `object_extension` rows of its state beside it, so such an entry stays a TODO there only where its child is not one of those rows (a code-defined object, among others) or the rows do not prove the column. The React `ObjectForm` block's `subforms` prop is JSX, which no parse judges: an entry there that sets `totalField` alone now writes no parent total.

Fix: add `amountField` naming the numeric child column to sum, or delete `totalField` to save the lines without a parent total. To keep today's total:

```ts
// FROM
{ type: 'record:line_items', properties: { childObject: 'invoice_line', relationshipField: 'invoice', columns: [{ name: 'amount' }], totalField: 'total_amount' } }
// TO
{ type: 'record:line_items', properties: { childObject: 'invoice_line', relationshipField: 'invoice', columns: [{ name: 'amount' }], totalField: 'total_amount', amountField: 'amount' } }
```

On a detail entry whose child's relationship field declares `inlineAmountField`, name that column instead of `amount`. `os migrate meta --from 19.0` lists the entry `master-detail-amount-field-defaulted`.

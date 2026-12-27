---
'@objectstack/lint': patch
'@object-ui/plugin-form': patch
---

feat(lint): a line table that saves its own total over an amount some people cannot read is reported, and the author is told to use a roll-up summary

Clause-②: yes (widening)
Metadata-protocol: none

A line table with `totalField` and `amountField` saves the parent total in the browser. A person who may not read the amount is not sent it, so the form leaves the total out and the parent keeps the old one after that person changes a line. Everyone who reads the parent later reads that old total.

`os build`, `os validate` and `os lint` now give the warning `form-total-amount-unreadable` where a permission set may change the lines but may not read the amount, or a field the amount is computed from. It covers `record:line_items`, the `details` of an `object-master-detail-form`, and `<ObjectForm subforms>` in a page source. The publish check of a `page` gives it for the first two.

To clear it, make the parent field a roll-up `summary` over the child amount and remove `totalField` from the page:

```ts
total: { type: 'summary', label: 'Total', summaryOperations: { object: 'quote_line', function: 'sum', field: 'amount' } },
```

The server then computes the total over every line, whoever saves. An amount that is itself a `formula` field must first be a stored number with the same `expression`. An amount that reads a linked record is not yet safe to roll up: a save by a person who may not read the linked field empties it (#46116). Copy the value into a field of the line first.

It is a warning, so nothing is refused that was accepted before. `os validate --strict` and `os lint --strict` exit 1 on it, as on any other warning.

A form no longer writes 0 over the stored total for an administrator without the app's capability. Whoever may open Setup or Studio is sent the whole object definition, so the form took an amount closed by `requiredPermissions` for readable, though the lines came without it. It now shows and writes no total for them, as for any other reader who may not read the amount.

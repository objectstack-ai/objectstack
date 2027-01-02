---
'@object-ui/fields': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-timesheet': patch
---

fix(console): a line table, a dialog and a timesheet no longer send an amount with too many decimal places

Clause-②: yes
Metadata-protocol: none

- An amount typed with more decimal places than its currency has (10.999 dollars) was still sent from a line table, from the dialog of an action, from the dialog that asks for required fields and from a timesheet. Each now says how many places the amount takes, keeps what was typed and sends nothing.
- In a line table the sentence stands under the line, and no line is saved until that one is corrected or removed: on a form with lines, in the lines of a record page, and in the page's own edit state.
- An amount stored with more places is never refused while it is left as it is, and neither is a dialog's default or the default of a new line nobody has edited. An amount whose record names no currency is not limited. Nothing is rounded.
- A form that pins its section navigation to the top no longer hides the reason a save was refused behind it.
- `@object-ui/fields` exports `lineAmountRefusals` and `refusedLinesText`, the same rule over the lines of a table. `BodyTableEditHandle` of `@object-ui/plugin-form` gains `refusedAmounts()`.

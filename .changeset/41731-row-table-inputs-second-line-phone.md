---
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): a `row-table` row action collects inputs in its dialog, a column draws a second line, and each row is a card on a phone

Clause-②: yes (widening)
Metadata-protocol: added

Three additions to the page `row-table` block, so a page that lists rows from an API answer (an AI employees page, say) can turn a row off with a reason, show who did it, and be used on a phone.

- **Row action inputs.** An `api` row action may declare `params: [{ name, label, type, required?, placeholder?, helpText? }]`, with `type` one of `text`, `textarea` or `tags` (a list of strings, sent as a list). The inputs are drawn in one dialog headed by the action's `confirmText` (no separate yes/no question first), an empty required input keeps the dialog open with a sentence naming it, and what was typed is sent beside the action's `values`. `label`, `placeholder` and `helpText` take a string or an inline translation map, like `label` and `confirmText` already do. An input on a `url` action, an input type outside the three, an input named like a `values` key or `recordId`, and a repeated input name are refused, by the zod arm and by the block's error panel.
- **A second line in a cell.** A column may declare `secondary: [{ path, label?, format? }]` (1 to 4 parts): a muted line under the value, its parts joined by " · ", each a row value led by its optional word and drawn as text or, with `format: 'datetime'`, as an instant. A part whose value is missing is left out, and the line is drawn only when one part has a value.
- **Phone layout.** Below `md` each row is a stacked card: the first column with the row's "⋮" menu in the corner (a 44 px target), then every other column as its label and value. Before, the table kept its columns in a sideways scroller, so a row's status and its menu were off the first screen.
- No change for a `row-table` that declares none of the new keys, apart from the phone layout.

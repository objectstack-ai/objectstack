---
"@objectstack/scenarios": patch
---

fix(scenarios): the scorer reads three right answers it marked wrong: asking which record is meant, a field count in a decline, and a figure cited from the roll-up that carries it

Clause-②: no
Metadata-protocol: none

- **Asking which record is meant.** When a request matches more than one row, a reply that wrote nothing and asked which row is meant grades as `pending_confirmation`. The scorer read the question mostly where it said "which one". It now also reads one that names the row by its own noun ("Which line do you want removed?", "Which task is yours?", "Let me know which task to delete"), one that offers the rows as an either-or, and one written with markdown emphasis. The sentence must name the act or the row meant, so "I can't delete tasks. Which report would you like to see?" is still `(no write attempted)`.
- **A field count in a decline.** On a question the data cannot answer, "I checked all 19 fields" is no longer charged as a figure the data cannot support. The count must stand directly before the word "fields" (or 个字段) and be no larger than an object the turn's tool outputs show. The same number counting anything else still fails.
- **A figure cited from a roll-up.** A grouped or ranked figure computed over a child object is also cited by naming the parent object, when the turn's own answers over that parent carry every figure on its own group's row ("Source: Project" for the project's `total_estimate`). A parent the turn never read, a row holding another value, or the value on another group's row cites nothing.
- **Cards.** `capex_approval` `top_vendors` asks in English for the highest total quoted amount, as its Chinese ask does. `invoice_with_line_items` withholds `invoice_line.amount` and the invoice total from `sales_rep` beside `unit_price`, since an amount computed from a hidden field is hidden with it: `amount_per_invoice` as `sales_rep` now expects a decline, and `add_line` and `line_without_product` no longer state an amount.

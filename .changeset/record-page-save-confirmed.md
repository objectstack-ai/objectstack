---
'@object-ui/app-shell': patch
'@object-ui/plugin-form': patch
---

fix(app-shell): lines saved from a record page over a lost connection are not saved twice

Clause-②: yes (widening)
Metadata-protocol: none

- **The edit state of a record page** is one save until it is confirmed, as a form is. Where discovery declares `idempotentBatch`, a Save whose answer was lost goes out again under the same key, also after an edit, and each line is stored once. The page says where the save stands in the reader's language, as a notice and not as a refusal, and the header's Save reads "Check again".
- **Already saved.** When an earlier attempt turns out to be stored without the latest changes, the page says so and the button reads "Open saved version": it reads the record again and saves nothing. Cancel after an attempt nobody could confirm reads the record again too.
- **The dialog of positions nobody holds** says to check the list when an assignment could not be confirmed.
- **For a person who uses a screen reader**, "Confirming whether it was saved" can be read out, in the forms too: its live region is in the accessibility tree before the text is.
- On a server without `idempotentBatch` nothing is repeated, as before.
- **For authors of a form.** `useRepeatableSave()`, `SaveConfirming` and the type `SaveStep` are exported from `@object-ui/plugin-form`.

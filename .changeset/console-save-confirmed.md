---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

feat(console): a document saved over a lost connection is not saved twice, and the form says where the save stands

Clause-②: yes (widening)
Metadata-protocol: none

- **A lost answer.** Where discovery declares `idempotentBatch`, the console asks once more by itself under the same key and shows "Confirming whether it was saved". If there is still no answer, the form stays filled and its button reads "Check again". The same save goes out again, also after an edit, and one document is stored. If every edit was taken back, the form reads the document again instead. Closing a dialog or drawer form before that, with Cancel too, first says that the document may already be saved. That stays so when the next attempt is refused, for example because it is too large: a refusal does not say what became of the attempt before it. On any other server nothing is repeated, as before.
- **Already saved.** When an earlier attempt turns out to be stored without the latest changes, the form says so and offers "Open saved version", which opens that record.
- **Not now, or too much.** A save refused because others are saving is sent once more after the time the server names (10 seconds at most), then says so. A save that is too large for one transaction says that it was not saved, and to save it with fewer lines first.
- **Everywhere a batch is saved:** forms with line items, the line items panel, adding to a related list, a position's members and the personal exceptions of a permission set. The last three close or re-read after an attempt, so they get a new key each time, read their list again and say to look there.
- **For authors of a data source or a form.** `DataSource.batchTransaction(operations, { save, onConfirming })`, `newRepeatableSave()`, `isSaveNotConfirmed()` and `isSaveAlreadyStored()` in `@object-ui/core`, and `saveOutcomeMessage()` in `@object-ui/react`. `SaveNotConfirmedError.canAskAgain` is `false` when the server stopped storing one save per key, so that sending again can no longer tell. A data source that ignores the options works as before. A form's `onSuccess` gets `{ openSaved: true }` as its second argument when the person asked for the saved version.
- A `501` from a server that had declared atomic batches makes the console read discovery again. It saves row by row only when the server no longer declares them, and never a save that may already be stored.

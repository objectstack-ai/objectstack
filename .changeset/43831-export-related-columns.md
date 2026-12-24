---
'@objectstack/rest': patch
'@object-ui/core': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
---

feat(rest, ui)!: the export of a list carries its related columns

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key or stored row changes; what narrows is the `fields` parameter of one request door, and the names it refuses now gave a column that was empty in every row, so there is no rewritten form to prescribe -->

**BREAKING** `/data/:object/export` refuses a dotted name in `fields` that is no related column, such as a misspelt field, a lookup of several records or a path of two relationships: `400 INVALID_FIELD`, which names it. It answered 200 with a column that was empty in every row. For a name that is not declared, the 400 goes to a caller who may read every field of the object it is looked up on (the related object for a field, the exported one for a lookup); everybody else gets an empty column. No switch restores the old behaviour. Fix: leave the name out of `fields`, or correct it to `<lookup>.<field>`.

`GET` and `POST /data/:object/export` take `<lookup>.<field>` in `fields`: one field of the related record, such as `fields=name,account.industry`. The form is the one a list column takes: a `lookup` or `master_detail` that holds one record and does not point at a user, then a declared field of that record which is not itself a reference.

- **csv and xlsx** head the column with both labels in the language of the request (`Account › Industry`) and write the value as the related field's own type is written: option labels, dates, yes / no words, and the option colour in xlsx. **json** carries it under its dotted name.
- **A related record the caller may not read leaves the cell empty**, exactly as an empty value does (`null` in json).
- **Any other dotted name answers `400 INVALID_FIELD`**, as above, before any row is written, and names it in `error.details.column`. So does `<lookup>.id`, unless the related object declares an `id` field of its own.
- **A name this caller may not see is answered like a name that is not there** (ADR-0106), a lookup and a related field alike: with an empty column. In csv and xlsx it is headed by the lookup's label, or its name in words where the caller may not read the lookup, then by the field's name in words (`account.tax_no` gives `Account › Tax no`); json carries the name as written. Where the security service gives no answer on what the caller may read, the name counts as one the caller may not see. Where the service raises a fault instead, the request fails, with `503 SERVICE_UNAVAILABLE` and no file; a fault that the service itself answers as a no gives the empty column.
- **A related column needs the export permission of its own object.** A caller who may read the related object but not export it is refused the whole file, before the first byte, with the door's own `403 EXPORT_NOT_PERMITTED`; the answer names the object and the column (`object`, `column`). The column it names is always one the caller may read. The lookup column itself, which writes the related record's name, needs nothing more than before.
- **An object whose own API settings switch its export off gives no related column either.** With `enable.apiEnabled: false`, or `enable.apiMethods` that leave the export out, the file is refused with the answer a direct export of that object gives (`404 OBJECT_API_DISABLED`, `405 OBJECT_API_METHOD_NOT_ALLOWED`), and the answer names the column.

The data routes ask the API key rule of every object name in the address.

The export button of a list and of a grid sends the related columns the list shows; before, the file carried the lookup in their place. An export that names no related column is unchanged. These columns are left out of the file, and a notice names them:

- columns of an object the user may read but not export, or whose export is switched off;
- a column whose field the related object no longer declares, or whose field is a reference itself;
- a dotted column that is no related one: its first half is not declared, holds several records or points at a user, or it crosses two relationships. Such a column was sent and came back empty, or was dropped without a word.

When no column is left, no file is made and the list says why. A column whose related object the list has not read yet is sent; the file then has it, empty when there is nothing to show, or a refusal of it is said in the reader's language.

An export that fails after being run from the "Import / Export" menu of a list is now said on a toast: the menu has closed by then, so its message was not seen.

`@object-ui/core` exports `columnExportFields`, the columns a list hands the export door and the ones it leaves out, by why; `columnsLeftOutText`, which says that in the reader's words; `relatedColumnRefused`, which reads it off the door's refusal; `EXPORT_NOTICE_MS`, how long the notice stays; and the types `RelatedExportPermissions`, `RelatedFieldKnown` and `RelatedColumnsLeftOut`.

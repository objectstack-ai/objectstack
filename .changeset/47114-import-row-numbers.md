---
"@object-ui/plugin-grid": patch
"@object-ui/fields": patch
---

fix(plugin-grid): the import wizard names a row by its number in the file

Clause-②: no
Metadata-protocol: none

The wizard counted the data rows only, so "Row 1" in a message was row 2 in Excel, and a blank line in the file moved the rows below it by one more. The preview, the list of errors, the validation and the result now show the number Excel shows beside the row: the header counts, and so does a blank line. The rows a message names inside its sentence, such as "Rows 2, 4 of this import have the same match key", and the reasons in the downloaded file of failed rows follow the same numbers. Data pasted from a sheet is counted from the first row pasted.

The numbers in the server's answer do not change, nor does `ImportResult.errors[].row`, which the wizard hands to its host: both are still the position among the data rows, from 1.

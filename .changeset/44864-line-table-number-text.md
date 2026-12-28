---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): a line table shows a number with the decimals of its field and a percent with its sign

Clause-②: no
Metadata-protocol: none

A line table (`record:line_items`, the lines of a parent form, the line table of a record page) wrote every number with three decimals at most and a percent without its sign. A printed order showed the price `1,234.568` for a stored `1234.56789`, and the discount `2`. The table now writes the text a list writes for the same field, on the page, on paper and in an editable cell that is not being typed in.

- **Decimals.** The `scale` of the field decides: `1,234.56789` with `scale: 5`. A field with `scale: 0` is written without a thousands separator (`1234`), as in a list; `useGrouping: true` on the field brings it back. A number field without a `scale` shows every decimal it holds.
- **Percent.** `2%` for a field with `max: 100`, `7.5%` for a share stored as `0.075`. A share is typed in percent points in the table too (`7.5`), as in the record form; the stored value stays a share. Before, `0.075` was typed.
- **Total.** The total under a number column has the decimals of that column.
- **Typing a zero after the point.** `1.05` typed into a number or money cell of a line became `15`. It stays `1.05`.

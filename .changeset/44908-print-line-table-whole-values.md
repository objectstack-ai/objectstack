---
'@object-ui/fields': patch
---

fix(ui): a printed line table keeps its dates, numbers and headings in one piece

Clause-②: no
Metadata-protocol: none

On paper every cell of a line table (`record:line_items` on a page with `print`) could break anywhere. In Chinese, Japanese and Korean every character is a place to break, so `2027年1月15日` stood on three lines, short headings stood upright, and an order of 60 lines took 7 sheets.

- **While the table fits**, the columns of headings, dates, numbers and select values are as wide as their widest text, and the text columns share the rest. The same order takes 4 sheets.
- **When it does not fit**, the cells first stand closer together, then the headings wrap again, then the values. No cell is forbidden to wrap, so a value that is wider than expected wraps and does not push the table out of its frame.

Which columns that is follows the type of the column's field. The table on the screen is unchanged.

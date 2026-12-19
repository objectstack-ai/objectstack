---
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): a `row-table` column draws its value as a status badge — `format: 'badge'` with a `tones` map

Clause-②: yes (widening)
Metadata-protocol: added

A `row-table` column can now set `format: 'badge'`: each cell is drawn as a status chip in one of the five badge tones (neutral, info, success, warning, danger), so a status column such as an invitation's state no longer needs hand-assembled colour classes.

- `tones: { value: tone }` picks each value's colour; a value the map does not name is drawn `neutral`.
- The chip's text is the value's label from the column's optional `enum` map (a string or an inline translation map), else the value as written. A missing, `null` or empty value draws "—" and no chip.
- A tone outside the five words, `error` included, is refused at the parse; `tones` on a column that is not `badge` is refused too.

---
"@object-ui/plugin-grid": patch
---

A grouped list's group header reads its figures as the column footer does (#42846).

- A sum, average, minimum or maximum over a progress, percent, currency or fixed-decimals column is drawn in the column's own form and the reader's locale: "Avg: 50%" and "Sum: US$200,000.00", where the header said "avg: 50" and "sum: 200000". An amount whose currency is a field of the record is drawn in the currency of the group it stands in.
- The calculation's name is the footer's word in the reader's language, "Earliest" and "Latest" over dates included.
- Over rows the grid holds whole, an empty cell is no value, as it already was in the footer and in the server's figures: it does not lower an average or win a minimum, and a group with no value shows a dash and not 0. `useGroupedData` answers `null` there.
- On a phone, figures that do not fit beside the group's name go below it, each one whole.

Clause-②: no
Metadata-protocol: none

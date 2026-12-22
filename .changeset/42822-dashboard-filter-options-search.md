---
'@object-ui/plugin-dashboard': patch
'@object-ui/console': patch
'@objectstack/console': patch
---

fix(console): a dashboard filter whose options come from data can be searched past the first 1,000 values

Clause-②: no
Metadata-protocol: none

A dashboard filter with `optionsFrom` reads at most 1,000 distinct values. An object with more offered the first 1,000 and said nothing about the rest, so those values could not be picked.

- **A list that fills its 1,000 options now opens with a search box that asks the server.** The search stays within the filter's own `optionsFrom.filter`. It matches the text the list shows: a text field anywhere in the text, a lookup or a user by the related record's name, a select by its options' labels, a number exactly, a date by year, month or day.
- **A list whose text the server cannot search says that it is cut.** That is a `labelField` that is a formula, a time, a structured value or a field with several values. Its search box covers the options it loaded.
- A value picked from the search, or one that comes from a default, keeps its label when it is outside the first 1,000.
- A list that fits in one read is unchanged: the same control and the same single request.

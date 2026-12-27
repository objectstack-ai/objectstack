---
"@objectstack/service-analytics": patch
"@object-ui/plugin-dashboard": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(service-analytics): charts, reports and dashboard filters grouped by a lookup show the related record's name when that name is a formula.

Clause-②: no
Metadata-protocol: none

A dataset grouped by a lookup to an object titled by a formula (a contact's full name, for example) labelled each group with the stored record id. The analytics service now reads the title from the related records, once for all the groups, as the person asking. A title that person may not read on the record is still not shown: the group keeps the id. A record whose title is blank keeps its id too.

`pickDisplayField` answers the record's title field by the same rule as every other screen (`resolveDisplayField` in `@objectstack/spec/data`), and never the platform's own `queue` column. Its answer can now be a `formula` field, which an aggregate cannot group by.

A dashboard filter over such a lookup lists the names as well. When it holds more options than one read brings back, the search box covers the options that were loaded and says that there may be more, because the server cannot search a formula.

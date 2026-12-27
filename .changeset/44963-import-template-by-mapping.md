---
'@objectstack/rest': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The import template can be asked for by mapping: `GET /data/:object/export?template=true&mappingName=<name>` (objectstack#44963).

- The `xlsx` file has one column for each column the mapping reads, under the header the mapping expects, with an example, dropdowns and a sheet that says how to fill each column.
- For a mapping with `children` it shows the columns of the document and of its lines in two colours, and one document with two lines as the example.
- `mappingName` without `template=true`, or beside `fields`, is refused with `400 VALIDATION_ERROR`. Without `mappingName` the template is what it was.

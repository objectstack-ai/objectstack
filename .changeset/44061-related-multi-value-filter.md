---
'@object-ui/plugin-dashboard': patch
---

fix(plugin-dashboard): a dashboard filter on a related record's multi-value field no longer fails every chart

Clause-②: no
Metadata-protocol: none

A dashboard filter bound to a field of a related record that holds several values (`project.labels`, a multi-select, or a `multiple` user or lookup field) made every widget it reaches show an error as soon as an option was picked. It happened to a `select` with its own `options` or `optionsFrom`, and to a `lookup`. Each now sends the member test the server takes (`$contains`), as a `select` without options and a filter on the widget's own multi-value field already did.

The dashboard reads the related object's definition to know this, one cached read per related object, and only when it has such a filter. A related single-value field is still compared with `=`. If the definition cannot be read, the filter is sent as before and the console names the filter's field and the reason. No metadata changed. Nothing to migrate.

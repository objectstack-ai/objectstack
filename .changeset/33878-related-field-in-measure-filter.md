---
'@objectstack/service-analytics': minor
---

feat(service-analytics): a dashboard or report measure can be filtered by a field of a related object on every query path

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #33878 (`skills/objectstack-ui/rules/dashboards.md`)

A dataset measure whose own `filter` names a field of a related object, such as `filter: { 'stock_movement.movement_type': 'issue' }` or the nested form `filter: { stock_movement: { movement_type: 'issue' } }`, is now answered on the engine path as well as on the native SQL path, with the rules and limits of the query's own filter.

- **Before:** it was answered only where the native SQL path served the query. Grouped by day, month or another date granularity, over an object whose access is controlled by its parent, or over a federated object, the query was refused (`400 INVALID_FIELD`), and the nested form was refused on every path (`400 INVALID_FILTER`). A dashboard could not show "taken less brought back" as one number when the parent record tells the two apart.
- **After:** the filter follows the rules of the query's own filter: up to three relationships, each read as the caller, so a row with no related record, or with one the caller may not read, is not counted. The nested form under `$not` is the opposite, as in the query's filter: `filter: { $not: { stock_movement: { movement_type: 'issue' } } }` counts every row the inner condition does not select, a row with no related record or with one the caller may not read included. Derived measures, subtotals and `compareTo` use the same number. It needs no change to a dataset that already works. On the engine path the echoed `sql` of a filtered measure now shows its filter once, in `WHERE`, instead of as a conditional aggregate.
- **Still refused:** a dotted related field under `$not`, a related field compared with another field, and a path of four or more relationships, as in the query's filter (`400 INVALID_FIELD`). The other limits of the query's filter apply too; the Dashboards page lists them under "Filtering on a Related Record's Field". A direct call to `/analytics/query`, or to the engine's `aggregate`, still refuses a related field in a measure's own filter on the engine path.

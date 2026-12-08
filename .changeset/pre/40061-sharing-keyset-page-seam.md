---
'@objectstack/plugin-sharing': patch
---

test(plugin-sharing): the sharing rule service's keyset reads take a page size a test can set

Clause-②: yes (widening)
Metadata-protocol: none

- `SharingRuleServiceOptions` gains an optional `keysetPageSize`: the rows per page of every keyset read the
  sharing rule service makes (the criteria read, the grant reads and purges, the orphaned-grant sweep, the
  declared-rule reconcile). It is a test seam, not configuration: the plugin never sets it, and unset the
  service reads at 1,000 rows per page as before. A page size that is not a positive whole number is refused.
- No behaviour changes for a host: the plugin builds the service without the option, so every read is the
  same query it was.

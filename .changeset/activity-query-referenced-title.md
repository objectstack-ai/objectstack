---
'@objectstack/plugin-audit': patch
---

fix(audit)!: an activity query answers as if a referenced record's title were absent wherever the reader is not served that title

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or metadata shape changes; what narrows is which queries a reader may run, and a refused query has no rewritten form -->

**BREAKING** (a query now answers less than the last release did for some readers):

- FROM: a query over the activity stream's text that named its parent object was judged only by the fields of that parent the reader is served.
- TO: it is also judged by the titles that text can name. A non-system reader is refused a filter, count, sort, grouping or named search over `summary`, `record_label` or `metadata` (`403 PERMISSION_DENIED`) unless they are served the title of every record the parent's reference fields can name, and admitted to that record's object, by the answer that already decides which of those titles an activity row serves them; a query naming no parent asks it of every registered object. A server-chosen search leaves those columns out of its set for such a reader instead of refusing.

A reference into an object the deployment does not register serves no title to anyone, so a query that can reach such a reference is refused for every non-system reader, except a reference into an object only the cloud runtime provides (`CLOUD_PROVIDED_OBJECT_NAMES`), which names no title here: on a stock boot a reader served every field and title, such as the platform admin, still filters and sorts the activity text with no parent named. A system read, a reader served every title the text can name, a column that holds no title (`changed_fields`, `milestone_key`), the compliance ledger's snapshots, and a deployment with no field-visibility service are unchanged.

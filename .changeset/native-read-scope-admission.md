---
'@objectstack/service-analytics': patch
---

fix(analytics): the native-SQL face's read scope passes the engine's admission judge, and a read-scope leaf on a multi-value field is membership or refused

Clause-②: no (narrowing: mis-authored read scopes are now refused)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a read scope is computed at request time from sharing rules and permission sets; no authored key, schema or stored row changes, so there is nothing for the ledger to convert -->

Who sees it: an operator whose row-level read scope reaches the analytics native-SQL face.

- **The native face's read-scope merge passes the same engine admission judge as every other engine-bound merge.** A read scope the engine's own `where` admission refuses is refused on the native face too, with `READ_SCOPE_COMPILE_FAILED` / 500 and the policy withheld, before any statement runs. A host that wires no judge keeps the behaviour it had.
- **A read-scope leaf on a field declared multi-valued or JSON-stored compiles with membership semantics (`$contains`, `$notContains`, `$empty`) or is refused with `READ_SCOPE_COMPILE_FAILED` / 500. It never compiles as a plain scalar comparison.** The null tests and an empty `$in` keep compiling. The engine path already refuses the same leaf.

Fix: write a read scope over a multi-value field as a membership test.

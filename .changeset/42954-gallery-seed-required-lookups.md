---
"@objectstack/scenarios": patch
---

fix(scenarios): the gallery's screenshot boot tells the seed which lookups the build requires

Clause-②: no
Metadata-protocol: none

When a card's lookups close a reference cycle (`department.manager` and `employee.department` in `requisition_to_receipt`), the seed loads one side without its lookup and sets it in a second pass. The gallery exporter's screenshot step did not tell the seed which lookups the build declares `required`, so the seed could leave out the required one and send rows a required field was missing from. The step now passes the same set the runner's own seed uses: such a cycle is broken on a lookup the build left optional, when it has one.

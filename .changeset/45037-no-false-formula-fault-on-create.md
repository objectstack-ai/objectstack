---
"@objectstack/objectql": patch
---

Creating a record no longer logs that a stored field reading its record number "could not be evaluated" (#45037).

Clause-②: no
Metadata-protocol: none

A stored field whose `expression` reads an `autonumber`, such as a title `record.case_number + " - " + record.subject`, is computed before the number exists and again once it does. The first computation's fault was logged as `formula field … could not be evaluated, so it reads null`, although the record was stored with the right value. The line also used up the one report a field gets per engine instance, so a later real fault on the same field was not logged.

Now a fault is reported only when it is the row's final one: once the number exists, or on a row that arrived with its number. An expression that reads no record number is reported as before. No stored value changes.

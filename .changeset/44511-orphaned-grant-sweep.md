---
'@objectstack/plugin-sharing': patch
---

fix(sharing): a start with millions of sharing grants no longer reads every one of them to find the leftovers of deleted rules

Clause-②: no
Metadata-protocol: none

At every start the server withdraws the access that a deleted sharing rule left behind. It read every rule-made grant to do so: with 50 million grants on PostgreSQL that was 26.5 of the 27 minutes the start took.

It now asks the database which rules the stored grants name and reads only the grants of the rules that are gone. What is withdrawn, and when, does not change.

On MySQL, tables created before the exact text collation still read every grant, because there one rule name can answer for another that differs only by case. `os migrate plan` names those tables and the statement that converts them. If the database cancels the new query, for example at a statement timeout, the server logs a warning and reads every grant as before.

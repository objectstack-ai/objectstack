---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule whose criteria name a field its object no longer has is reported when a record is saved.

Clause-②: no
Metadata-protocol: none

Removing a field from an object leaves the sharing rules that filter on it in place. Such a rule matches no record: saving a record withdraws what the rule had shared of it. For a rule that shares with people one by one (a user, a team, a position, a queue, a field), that save said nothing, so access was lost with no trace in the log.

The server log now has one error line for each such rule. It names the rule, the object, the fields the criteria use and the remedy: change the criteria to fields the object has, with values of their type, then evaluate the rule again. Criteria refused for another reason, such as text compared with a number field or a filter on a formula field, are now reported for these person-by-person rules too. The line leaves out the values the criteria compare with. A rule for a business unit was reported already, and its line now lists the fields too.

The save itself is stored, on PostgreSQL inside a transaction as well, and the object's other sharing rules are applied in the same save.

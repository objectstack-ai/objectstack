---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a failed read while a record is saved no longer withdraws what a sharing rule granted.

Clause-②: no
Metadata-protocol: none

When a record is saved, each sharing rule of its object reads the record to see whether it still matches. If that read failed, because the database timed out or the connection dropped, a rule for a user, a team, a position, a queue or a user field took it as "does not match". The people it shared the record with lost access, and nothing was logged.

Now such a failure leaves the rule's grants on that record as they are, and one warning names the rule, the object and the record. The save is stored and the object's other sharing rules are applied in the same save. In a transaction the rule is tried once more after the commit if it still has a grant on the record. A rule for a business unit already worked this way.

Two things to know:

- A record that stopped matching during the outage stays shared until the rule reads it again: at the next save of the record, or when the rule is evaluated.
- Criteria that can never be read, because they name a field the object does not have or compare it with a value its type cannot hold, still withdraw the rule's grants and are reported as an error. A refusal the sharing service cannot confirm for itself, such as text compared with a date field, now counts as a failed read here too, as it already did when a whole rule is evaluated. The rule keeps its grants, and each save logs the warning until the criteria are fixed.

The log lines of these failed reads no longer quote the values a rule's criteria compare with, which may be personal data. This also holds when a whole rule is evaluated. Where the original message quotes such a value, the line gives the rule, the object, the error code and the fields instead, and so does the error the evaluate endpoint answers with.

---
'@objectstack/objectql': patch
---

fix(objectql): `today()` in a validation rule names the day in the business time zone, not the UTC day

Clause-②: yes (widening)
Metadata-protocol: none

The widening: the exported `EvaluateRulesOptions` takes an optional `timezone`, the zone `evaluateValidationRules` names the day in. A caller that leaves it out gets the UTC day, as before.

A deployment or organization with a time zone set computed `today()` in a formula field and in a default as the day in that zone, and `today()` in a rule as the UTC day. For some hours of every day the two disagreed. With the rule `record.close_date < today()`, a user in Los Angeles was refused their own today in the evening, and a user in Shanghai could save yesterday's date before eight in the morning.

A rule now names the same day as the formula field beside it: the day in the time zone of the request that writes the record. This applies to `today()`, `daysFromNow(n)` and `daysAgo(n)` in:

- an object's validation rules, with a `conditional` rule's `when` and its branches;
- a field's `readonlyWhen` and `requiredWhen`, and the `visibleWhen` of a required field, which decides whether its value is asked for;
- an option's `visibleWhen`;
- a hook's `condition`;
- the `criteria` of an assignment rule, one an app declares or one an organization writes in Setup.

It holds for an insert, an update by id, an update of several rows and the validation preview, which answers what the save answers. An assignment rule is read on an insert only, as before.

What changes for an app with a time zone set: near midnight a rule may accept or refuse a date it judged the other way before, always in line with the calendar of that zone, and an assignment rule may route a new record it left alone before, or leave alone one it routed. A rule that added a day to make up for the UTC reading, for example `record.close_date < daysAgo(1)`, can go back to `today()`. Nothing changes where no time zone is set, or for a write whose request carries none, such as a background job: the day stays the UTC day.

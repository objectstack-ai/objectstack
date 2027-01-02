---
"@objectstack/formula": minor
"@objectstack/lint": minor
"@objectstack/plugin-sharing": minor
"@objectstack/plugin-security": minor
"@objectstack/cli": patch
---

Clause-②: yes
Metadata-protocol: added

The condition of a sharing rule and of a row-level rule may be a yes/no field alone.

`record.active` and `!record.active` were refused by `os validate` and enforced nothing at run time, although the same condition works in a validation rule and in an assignment rule. They are now accepted in a declared sharing rule's `condition`, in `using` and `check` of a row-level rule, in an object's `defaultRowScope`, in the `when` of a field permission and in the `filter` of a membership key, also under `&&`, `||` and `!( … )`. This replaces the sentence "Sharing rules and row-level rules still refuse a field that stands alone" in this release's entry on the open work of an assignment rule.

| Condition | Means | A record with no answer |
|---|---|---|
| `record.active` | `record.active == true` | does not match |
| `!record.active` | `record.active == false` | does not match |
| `record.active != true` | as before | matches |

Inside a negated group the field keeps that meaning: `!(record.active || record.score > 1)` never matches a record where either one is empty, while `!(record.active == true || record.score > 1)` can, as before.

A rule that is already written with a comparison answers as before.

Only a field declared `boolean` or `toggle` may stand alone. A text, number or lookup field, a field the object does not declare and a path through a lookup (`record.account.active`) are refused as before. The type is read from the object as the server serves it now. When the field is removed or changed to another type, the rule gives no access: a sharing rule is skipped and logged, and the access it gave is withdrawn soon after the change, without a restart; a row-level rule matches no row and admits no write.

`os validate` refuses a field alone where it cannot see the type: on an object that is not in the project, and in a policy on `object: '*'`. Compare the field with `true` or `false` there.

For code that calls these functions: `isSupportedRlsExpression` takes `{ fields }` as an optional second argument, and `translateDeclaredSharingRule` takes the object's declared columns as one. Without them a field alone is refused as before.

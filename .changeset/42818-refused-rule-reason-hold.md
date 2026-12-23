---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a Save the server refuses over a rule shows the reason at that rule and is not sent again until the rule changes

Clause-②: yes (widening)
Metadata-protocol: none

- **The reason is where the rule is written.** When Studio's Save is refused over a permission set's record scope rule or the condition of an object's validation rule, the server's sentence is now drawn under that expression, in place of "Valid CEL". This holds on an object of your own and on the rules you add to an installed object. The edits stay on the page and nothing is left half-saved, as before.
- **The same refused rule is not sent twice.** Until that rule changes, pressing Save again sends nothing and says that an expression has an error to fix. Changing its text, its name or its switch, or what it is judged against (the policy's object or operation, the rule's type, the object's fields), releases it, and Save asks the server again. So does Cancel. Studio adds no copy of the server's rules: it repeats only what the server just answered.
- **The refusal names the rule.** The strip at the top of the page says "Check the rule …" or "Check USING … on the policy …", with the server's full text under Details. On a permission set, "Show me" opens the Record scope rules tab when another tab is shown.
- For a finding on another part of a validation rule (a pattern, a JSON schema, a rule inside a conditional one), the reason is in that strip only, and the next Save is held in the same way.
- `@object-ui/i18n`: new English and Chinese texts for those sentences (`engine.studio.refusal.rule`, `.policy`, `.policyClause`, `engine.studio.held.celInvalidSet`).

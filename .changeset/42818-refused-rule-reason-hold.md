---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a Save the server refuses over a rule shows the reason at that rule and is not sent again until the rule changes

Clause-②: no
Metadata-protocol: none

- **The reason is where the rule is written.** When Studio's Save is refused over a permission set's record scope rule or an object's validation rule, the server's sentence is now drawn under that expression, in place of "Valid CEL". The edits stay on the page and nothing is left half-saved, as before.
- **The same refused text is not sent twice.** Until that expression changes, pressing Save again sends nothing and says which expression needs fixing. Changing the text, or what it is judged against (the policy's object or operation, the rule's type, the object's fields), releases it, and Save asks the server again. Studio adds no copy of the server's rules: it repeats only what the server just answered.
- **The refusal names the rule.** The strip at the top of the page says "Check the rule …" or "Check USING … on the policy …" with the server's full text under Details, and on a permission set it opens the Record scope rules tab when another tab is shown.
- `@object-ui/i18n`: English and Chinese texts for those sentences.

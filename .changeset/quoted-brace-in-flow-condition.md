---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Studio no longer reports a template brace for a flow condition that compares a field with text holding `{x}`, such as `notes == '{x}'`. A quoted brace is still reported when it names a path the platform binds (`'{record.status}' == 'open'`) or when the condition reads nothing outside its quoted text (`'{status}' == 'open'`), because such a condition never changes its answer.

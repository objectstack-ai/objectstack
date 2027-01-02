---
'@object-ui/app-shell': patch
---

fix(studio): a flow condition that compares with a text holding a bracket is no longer marked as unbalanced

Clause-②: no
Metadata-protocol: none

A condition such as `notes == '('` is correct, and Studio still said "Unbalanced parentheses" under it, in the start condition, on a connection and in the Problems panel. Brackets inside quoted text are now read as text. A bracket that is really missing is reported as before.

When a quote is never closed, as in `notes == '(`, the message now names the unclosed text and no longer a missing bracket.

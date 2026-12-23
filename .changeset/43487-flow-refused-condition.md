---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a flow Save the server refuses over a condition shows the reason at that condition and is not sent again until it changes

Clause-②: no
Metadata-protocol: none

- **The reason is where the condition is written.** When Studio's Save of a flow is refused over the start step's entry condition or over the condition of a connection, the server's sentence is now shown at that condition and in the flow's Problems list. The entry condition no longer says "Valid CEL" there. The edits stay on the page and nothing is left half-saved, as before.
- **The same refused condition is not sent twice.** Pressing Save again sends nothing and says that an expression in the flow has an error to fix, until that condition changes, or what it is judged against does: the start step, another step, the flow's variables or its other settings. New labels and a moved step do not count. Cancel releases it too.
- A refusal that names neither place keeps its message, and Save can be pressed again as before.
- `@object-ui/i18n`: one new text in English and Chinese, `engine.studio.held.celInvalidFlow`.

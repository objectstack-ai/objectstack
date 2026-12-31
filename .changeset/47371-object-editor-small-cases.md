---
"@object-ui/app-shell": patch
"@object-ui/plugin-form": patch
"@object-ui/i18n": patch
---

fix(studio): six small cases in the object editor and record forms

Clause-②: no
Metadata-protocol: none

- **Validation rules.** A new rule's API name follows its display name, or its message when it has no display name, until someone edits the API name. The example in the message box fits the rule's type.
- **Layout designer.** A field that is hidden on every form carries a **Hidden** badge and is dimmed on the canvas.
- **Section columns.** The column setting of a section says that it applies to the record page, and that create and edit forms choose their own width.
- **Dataset save.** Saving a dataset no longer opens a notice about a missing description or synonyms for AI questions. The tip is beside the inputs it is about.
- **Save conflict.** When someone else saved the record first, the dialog names the fields they changed. Record forms and the record page also offer **Load their version** beside keeping your own.

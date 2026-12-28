---
'@objectstack/service-automation': patch
'@objectstack/plugin-security': patch
---

fix(service-automation): the automation run and flow dispatch objects read in the reader's language

Clause-②: no
Metadata-protocol: none

The permission matrix and Studio's object pickers list every system object by name, and `sys_automation_run` and `sys_flow_dispatch` were English there in every language. Their names, fields, options and help texts are now in Arabic, German, Spanish, French, Japanese, Korean, Brazilian Portuguese, Russian, Simplified Chinese and Traditional Chinese.

Two corrections of wording. In Japanese, a dismissed audience binding suggestion (`sys_audience_binding_suggestion`) read as "rejected"; it now reads as "closed", the word of the Console's button. In French, a help text of `sys_connector_credential` uses the same word for a package as its label.

---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): a flow's Run as is set in the flow editor

Studio's flow editor showed whose rights a flow runs with, but only its Source tab could change it. With no step selected, the Configuration panel now has a Run as select, User or System, and says what the chosen value means. It writes the flow's existing `runAs` key and goes out with the same Save.

This is the setting an approval flow needs when an approver may read the record but not edit it. Under User, the steps after the approval run with the approver's rights, so the step that writes the decision back is refused and the flow stops there.

`@object-ui/i18n` gains four `studio` keys in English and Chinese: `engine.inspector.flow.runAs.user`, `.userHelp`, `.system` and `.systemHelp`.

Clause-②: yes (widening)
Metadata-protocol: none

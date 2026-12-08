---
'@object-ui/i18n': patch
---

fix(i18n): the Approvals Inbox's decision-inputs hint is translated in every built-in language

Clause-②: no
Metadata-protocol: none

The hint on the inbox's quick-decision buttons ("This approval collects decision outputs — open it to decide.") existed only as the call site's inline English default, so members in every language read it in English. Every built-in pack now carries `approvalsInbox.needsDecisionInputs`.

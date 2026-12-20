---
'@objectstack/spec': minor
'@objectstack/types': patch
'@objectstack/rest': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): an agent save or publish a host refuses for its plan is said in the user's language

Clause-②: yes
Metadata-protocol: added

A host that refuses to save or publish a customer-built agent for its plan (the Free plan, on a hosted stack) can now name the reason instead of only an English sentence. `@objectstack/spec` exports `AiAgentSaveRefusalReasonSchema` (today `free_plan`, spelled as the background switch's refusal spells it) and `AiAgentSaveRefusalErrorSchema`, the 403 `PERMISSION_DENIED` envelope with `details.reason`.

A host throws an error that declares `status: 403`, `code: 'PERMISSION_DENIED'` and `reason`; every metadata door now answers that reason as `details.reason` (`agentSaveRefusalReason` in `@objectstack/types`, read by the dispatcher's `resolveThrownHttpError` and the REST door alike). A reason outside the list stays off the wire. `MetadataClient` errors carry it as `reason`, and Studio's agent page words it in the reader's language (English and Chinese) on both the save and the publish, with the host's own sentence behind Details on the publish. A refusal that names no reason still shows the host's message. Nothing to migrate.

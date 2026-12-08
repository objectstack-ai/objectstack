---
'@objectstack/service-automation': patch
---

fix(service-automation): the audit trail names the agent on the writes of a flow run an OAuth-connected agent started for a person

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: administrators reading the audit trail of a deployment where people connect AI agents over OAuth (MCP) and those agents start flows for them.

- **Before:** a write the agent made directly recorded the person as `user_id` and `on_behalf_of` and the agent's OAuth client as `performed_by` in the row's `metadata`. A write made by a flow the agent started for the same person recorded only the person. That row looked the same as one the person wrote herself.
- **Now:** every write such a run makes records the same pair as the agent's direct write: the person, and the agent's client as `performed_by`. This holds on `runAs: 'user'` and `runAs: 'system'` runs, through a pause the agent resumes, and in the segment after a decision the agent makes (which names the deciding agent's client). A pause the person resumes herself keeps the same pair: a resumed segment runs on the context the run stored, so its writes still name the agent's client beside her, as the delegation that started the run persists.
- **Unchanged:** a run a person starts herself, and a run an AI service account starts, record no performer. No new audit field or value: `performed_by` / `on_behalf_of` are the keys the agent's direct write already uses. This is attribution only and changes no permission check.
- For hosts building custom data nodes: the exported `RunIdentityContext` type (and so `resolveRunDataContext`'s result) gains the optional `performedBy?: { clientId: string }`, set only on a delegated run.

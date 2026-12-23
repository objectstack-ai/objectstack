---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): Add to Organization Directly explains every refusal about the invitation in the administrator's language

Clause-②: no
Metadata-protocol: none

`POST /api/v1/auth/organization/admit-invitation` now sends a `userMessage` in the request's language (`Accept-Language`; English for a language it is not written in) when the invitation is no longer pending, has expired, names more than one team, or names someone who is already a member. The Console shows it in place of the English `message`. Each sentence says what happened and which button comes next, by the label that language's Console uses; an invitation that is no longer pending is described by its state (accepted, declined, canceled, expired or gone) instead of by the stored status word. The HTTP status, `code` and English `message` of every refusal are unchanged.

---
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
'@objectstack/setup': patch
---

fix(platform-objects): a suspended AI service account's record offers Resume AI Service Account, not an Unban the server refuses

Clause-②: no
Metadata-protocol: none

An AI service account suspended from its user record (Ban User, or a suspension by its owner, its organization's administrator or the platform) could not be resumed from the Console. The record offered **Unban User**, whose door refuses every AI service account, so the click answered a 409 in English naming an API route, and no action posted to the resume door.

- **`sys_user` offers `resume_service_account`** (Resume AI Service Account) on a suspended AI service account's record. It posts the record's id as `userId` to `POST /api/v1/auth/service-account/resume`, and is offered to a platform administrator and to an owner or admin of the current organization, the callers the door admits. It carries a confirmation, a success message and no `ai` block, like the account's registration and key actions. Its label, confirmation and success message are translated in every locale pack.
- **Unban User is no longer offered on an AI service account's record.** A person's record keeps it as before.
- **The resume door's refusals reach the person in their language.** A retired account, an account with no accountable owner in its organization, an account whose owner is disabled, and an account a platform administrator stopped (asked by an organization administrator) each answer with a `userMessage` in the request's `Accept-Language`, which the Console shows in place of the English `message`. `code`, `status` and `message` are unchanged.
- **The Unban User AI description and the Setup manual's going-live page** name the new action.

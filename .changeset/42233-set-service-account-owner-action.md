---
'@objectstack/platform-objects': patch
'@objectstack/setup': patch
---

feat(platform-objects): an AI service account's record offers Set Accountable Owner

Clause-②: no
Metadata-protocol: none

An administrator could name a new accountable owner for an AI service account only by calling `POST /api/v1/auth/service-account/set-owner`: no action in the Console posted to it.

- **`sys_user` offers `set_service_account_owner`** (Set Accountable Owner) on an AI service account's record, suspended or not. Its dialog opens on the current owner when the administrator can read that person, asks for one required person, and posts the record's id as `userId` and the person as `ownerId` to that door. It is offered to a platform administrator and to an owner or admin of the current organization, and not to a member or to the accountable owner by ownership alone; the door judges the caller itself. It carries no `ai` block, like the account's other actions.
- **The person picker** leaves out AI service accounts and banned people. Whether the person belongs to the account's organization is judged by the door, which refuses anyone who does not.
- A suspended account stays suspended: the dialog says so, and **Resume AI Service Account** resumes it.
- The label, the dialog's texts and the success message are translated in every locale pack, and the Setup manual's going-live page (en and zh) names the action as the step before resuming an account whose owner has left or stays banned.

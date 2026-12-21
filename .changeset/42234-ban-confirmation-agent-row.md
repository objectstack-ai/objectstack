---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the Ban User confirmation describes the ban, also on an AI service account's row

Clause-②: no
Metadata-protocol: none

Ban User is offered on an AI service account's row as well as on a person's, but Unban User is not offered there: an AI service account is resumed with Resume AI Service Account. The confirmation question said the user's API keys were refused "until unbanned" and that "the keys work again after the unban", which on that row described a step the administrator is never offered. It now says what the ban does: the user is signed out and cannot sign in, and their API keys, OAuth access tokens and token refreshes are refused while the ban lasts; the AI service accounts, OAuth applications and SCIM credentials the ban turns off do not come back when it ends. The tool description the AI agent reads for Ban User says the same. The question is updated in all eleven shipped languages. Nothing about what a ban does changes.

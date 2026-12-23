---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the ban dialog names an AI service account as one, not as a person

Clause-②: yes (widening)
Metadata-protocol: none

Banning a user from Setup → Users shows the records the user holds. On an AI service-account row the panel said "Records this person holds" (此人手上的记录). It now says "Records this AI service account holds" (此 AI 服务账号手上的记录), and its loading, failed-count, no-client, none and cut-short sentences name the account the same way. A person row reads as before. New keys under `console.assignedWork.agent` in every language pack; no existing key changes.

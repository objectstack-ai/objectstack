---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the ban dialog names an AI service account as one, not as a person

Clause-②: yes (widening)
Metadata-protocol: none

Banning a user from Setup → Users shows the records the user holds. On an AI service-account row the panel said "Records this person holds" (此人手上的记录). It now says "Records this AI service account holds" (此 AI 服务账号手上的记录), and the panel's other seven sentences name the account the same way: loading, failed count, no client, the count of records it holds (你可读取的记录中有 N 条在此 AI 服务账号手上), none, cut short, and the report after a hand-over (仍有 N 条在此 AI 服务账号手上). A person row reads as before. Eight new keys under `console.assignedWork.agent` in every language pack, the same eight in each; no existing key changes.

---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): an AI employee's entry in a record's history shows an AI mark as its avatar

Clause-②: no
Metadata-protocol: none

In a record's history (`record:history`), the avatar beside an AI employee's write showed initials taken from the whole line "AI employee X (as Y) · run N", such as "AR", which belong to nobody. When the user the agent ran as has a photo, it showed that person's photo. Such an entry now shows a robot icon, the AI mark the Console already uses. An entry a person, an MCP client or an app wrote keeps the person's photo or initials, and a system write keeps its cog.

---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(console): AI usage panel — this month's credits by source, by member and web searches (objectstack#41633)

When `GET /api/v1/ai/usage` carries this environment's month split under
`credits` (`environmentUsedThisMonth`, `bySource`, `webSearches`,
`byMemberScope`, `byMember`, `byMemberOther`; cloud#6014), the chat window's
「···」 menu offers "Usage this month", which opens a panel: the environment's
total, a row per source (chat, agent runs, background, batch, tests, web search
with its search count, other) and a row per member (an administrator sees the
five largest by name and everyone else as one line; anyone else sees their own
line only). The figures are the server's; the console does not add or scale
them. With no split on the answer there is no menu item, as before. Credits
only, never a token count or a model id.

Clause-②: no
Metadata-protocol: none

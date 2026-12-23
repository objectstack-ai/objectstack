---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a field's change history and the record's history list name an AI employee's write in the reader's language

Clause-②: no
Metadata-protocol: none

When an AI employee wrote a field, the field's change history card read 「AI employee Ticket Summarizer (as Dev Admin) · run run_7」 in English whatever the reader's language, and the record's history list named only the user the agent ran as, 「Dev Admin」. Both now fill the same translated `detail.agentActor` / `detail.agentRun` templates the record's activity feed fills, so a Chinese reader sees 「AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_7」: in the field history's change lines and 「created by」 line, and on the history list's row. A person's own write, and a write from an MCP client, read as before.

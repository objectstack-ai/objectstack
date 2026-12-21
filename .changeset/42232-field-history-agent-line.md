---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a field's change history names an AI employee's write in the reader's language

Clause-②: no
Metadata-protocol: none

When an AI employee wrote a field, the field's change history card read 「AI employee Ticket Summarizer (as Dev Admin) · run run_7」 in English whatever the reader's language. The card now fills the same translated `detail.agentActor` / `detail.agentRun` templates the record's activity feed fills, so a Chinese reader sees 「AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_7」, in the change lines and in the 「created by」 line alike. A person's own write reads as before.

---
'@objectstack/spec': minor
'@object-ui/i18n': patch
---

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered tool-record-binding-required) that entry's surface already names a tool record named like a platform tool as refused at parse, and this change grows the platform tool list it reads by two names -->

List the cloud `service-ai-studio` ask tools `list_my_approvals` and `describe_flow` in `PLATFORM_TOOLS_BY_PACKAGE`, and give each a `chatbot.tool.*` label in every locale pack, so the chat steps read "Check my approvals" (「查看待我审批」) and "Read flow definition" (「查看流程配置」) instead of the English sentence-cased title ("List my approvals", "Describe flow").

**BREAKING** accept-set narrowing for anyone who authors tool records (`stack.tools`, `*.tool.ts`, a `defineTool` call, a `tool` item saved in an environment): every name in the platform tool list is a reserved tool-record name, so an authored tool record named `describe_flow` or `list_my_approvals` is now refused at parse, at `name`. Fix: rename a tool record named `describe_flow` or `list_my_approvals`.

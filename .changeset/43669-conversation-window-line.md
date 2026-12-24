---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@object-ui/i18n': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

feat(spec,ui)!: the chat draws where the assistant's view of a conversation starts, and `search_conversation` is a platform tool name

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered tool-record-binding-required) that entry's surface already names a tool record named like a platform tool as refused at parse, and this change grows the platform tool list it reads by one name -->

The console's chat draws one line above the first message the assistant sees directly: "The assistant sees the conversation from here on, and looks up earlier parts when needed" (「从这里往后助手直接看得到，更早的内容需要时会去翻查」). It reads the window from a turn's stream (the `data-conversation-window` part) and from the read of the conversation (`conversationWindow`). The newest turn that ran decides: its window replaces the earlier one, and a turn that cut nothing takes the line away. What a turn's stream said stands until a read holds that turn's end, so the line does not jump back after a Stop while the store is still behind. A conversation without a window looks as before, and a shared conversation never shows the line. No server sends the window yet.

`useObjectChat` takes the host's last read as the new option `conversationRead`. A chat message may carry two new fields: `rowIds`, the ids of the stored rows it was folded from, and `windowStart`, which marks the message the line is drawn above.

The platform tool list (`PLATFORM_TOOLS_BY_PACKAGE`) gains `search_conversation`, the tool the assistant looks earlier parts up with, and every locale pack labels its step: "Look back in this conversation" (「翻查这个对话」).

`os validate`, `os lint` and `os build` now warn about a skill offered over MCP that binds `search_conversation`, because no MCP connection serves the tool.

**BREAKING** accept-set narrowing for anyone who authors tool records (`stack.tools`, `*.tool.ts`, a `defineTool` call, a `tool` item saved in an environment): every name in the platform tool list is a reserved tool-record name, so an authored tool record named `search_conversation` is now refused at parse, at `name`. Fix: rename that tool record, and the name in every skill that grants it.

---
'@object-ui/app-shell': patch
---

fix(console): a chat the console starts records the agent it runs on

Clause-②: no
Metadata-protocol: none

The full-page AI chat and the chat drawer now send `agentId` when they create a conversation: the agent the chat's turns are posted to (`/agents/NAME/chat`), as `CreateAiConversationRequestSchema.agentId` ("Agent to bind the conversation to") declares. Before, the create named no agent, so every console chat was stored with no agent: each agent's history listed every agent's chats, and a per-agent usage reading could not tell the ask chats from the build chats.

`useChatConversation` takes a new optional `agentId` option and sends it only when it is set; a caller that passes none sends no `agentId`, as before. The option is not the hook's `scope`, which is a conversation key (`ask`, `build`, `app:PKG:ask`), not an agent name. Conversations created before this change keep no agent; nothing is backfilled, and the history keeps listing them on every agent's surface. Nothing to migrate.

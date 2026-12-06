---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench home's ask-AI box — a question typed under the greeting opens the right-side AI drawer and is sent there

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens the built-in workbench app's home, on a runtime that deploys the `ask` agent.

- **New:** under the greeting, a full-width box, 「问问你的数据，或让 AI 帮你做事…」 / "Ask about your data, or have AI do something for you…". Enter (or the send button) opens the right-side AI drawer on a new conversation whose first message is the question; the workbench page stays where it is. Shift+Enter breaks the line, and an Enter that ends an input-method composition (pinyin, kana) sends nothing. The question is asked across every app: the conversation is filed under no app, so it shows under 「All」 in the drawer's history. Where the runtime deploys no `ask` agent the box is not drawn. It replaces the 「Ask AI」 button the slot held until now.
- **Fixed:** the drawer handle's `open(target, handoff)` documented that a handoff's prompt is sent once as the target thread's first message, but nothing delivered it: the drawer body never received the handoff. The prompt is now sent as the first message of the fresh thread it was opened with, once that thread is in view with no conversation yet — never into a thread that already exists — and the body moving its own thread afterwards (its first send, a history row, ＋) spends it, so reopening the drawer never sends it twice.

---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@objectstack/console': patch
---

perf(console): the chat UI, the sign-in pages and the QR encoder leave the Console's first load

Clause-②: no (load order only)
Metadata-protocol: none

The chunks every Console page fetches before it can draw are about 326 KB smaller gzipped. Nothing a user sees or saves changes; some code now loads when it is first needed instead of on every page.

- **`@object-ui/console`, `@objectstack/console`.** The chat UI (the `plugin-chatbot` chunk and the markdown highlighter behind it) had come back into every first load, because two helpers the chat package's side-effect-free entry re-exports were missing from the chunk group that keeps that entry apart from the chat UI. They are listed now, so the chat UI loads when a chat panel first opens. The sign-in, sign-up, password, e-mail verification, OAuth consent and device sign-in pages, and the four developer harness pages, load with their own routes; a visitor who opens `/login` sees the loading screen for a moment while that page's chunk arrives.
- **`@object-ui/app-shell`.** The QR encoder used by the two-factor setup and the action result dialog loads when a QR code is first drawn. If it cannot load, the message shows in place of the code, as an encoding error already did.

Nothing to migrate.

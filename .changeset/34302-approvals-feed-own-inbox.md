---
'@object-ui/app-shell': patch
---

fix(console): the pending-approvals feed asks for the signed-in user's own inbox

Clause-②: no
Metadata-protocol: none

The bell badge, the bell's Approvals tab, Home's To-do card and the full-page inbox now ask the approvals list for the signed-in user's own id alone. The server reads that id as every address the user acts under: their email, each position they hold, and the platform administrators' slot while they hold platform standing, in whichever organization the request lives.

Before, the console built its own list of identities (id, email, one entry per position) and sent it. The list could name only what the session carried, never the platform administrators' slot, so whether a platform administrator saw those requests depended on the server reading the list a particular way. The console no longer builds a list, and the exported `approverIdentities` helper is replaced by `approverInboxId`. `fetchPendingApprovalPage` now takes that one id instead of a list. No metadata changed. Nothing to migrate.

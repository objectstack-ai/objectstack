---
'@object-ui/app-shell': patch
---

fix(app-shell): Ask AI draws the sparkles icon, so it no longer looks like the comments button

Clause-②: no
Metadata-protocol: none

The comments button and Ask AI stood side by side as two chat bubbles, and in a narrow header, where the words fold away, only the bubbles were left. Every control that opens the assistant now draws the sparkles icon the console already uses for AI: the button in the page's top right corner, on Home's bar and on a phone, the one on an open record's side pane or drawer, Home's own Ask AI button, and the workbench's ask box. The comments button keeps its bubble.

From 768 px up, the comments, help and Ask AI buttons are all 28 px high. Help and Ask AI were 32 px. Phone targets stay 44 px, and the words, the order, the pressed state, the waiting-for-approval dot and the shortcut do not change.

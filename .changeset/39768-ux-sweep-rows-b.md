---
"@objectstack/knowledge-pgvector": patch
"@object-ui/i18n": patch
"@object-ui/app-shell": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The pgvector knowledge store's no-embedder refusal named "Settings → AI & Embedder", a page that left the Setup menu when Setup was regrouped. It now names the entry as the menu shows it, Setup → Apps & AI → AI Model Service. The error code and status are unchanged.

The Console packs gain `setupAssignments.holders.*`, the words of the holders section on a position's Setup page, in every shipped language. The section used to carry its own copy: Simplified Chinese for any Chinese locale and English for the rest, so a Traditional Chinese admin read Simplified text. It now reads the pack the console serves, Traditional Chinese included. Nothing existing changes.

On the form designer canvas, a file or image field that declares `multiple: true` now takes the whole row, as it does on the runtime form. Before, it took one cell on the canvas.

---
'@objectstack/mcp': patch
---

fix(mcp): the Connect an AI Assistant page fills the content area again instead of a 720px column

Clause-②: no
Metadata-protocol: none

An `app` page is drawn in a 720px centred column unless its `main` region declares `width: 'full'` (ADR-0167). The Connect an AI Assistant page did not, and its widget lays out the steps beside a 22rem Connected rail, so on a desktop the six assistant tiles were squeezed to a few letters a line. The page's `main` region now declares `width: 'full'`: on a desktop it fills the content area, with the title and description at the body's left edge; below 768px it is unchanged.

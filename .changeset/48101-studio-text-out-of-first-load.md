---
'@object-ui/app-shell': patch
---

The console's first load is about 114 KB smaller: Studio's English text loads with the pages that show it

Clause-②: no
Metadata-protocol: none

A module the console registers at startup imported Studio's whole text catalogue for two type names, so every page downloaded it. Those names now live in a module without text. Studio's own pages are unchanged.

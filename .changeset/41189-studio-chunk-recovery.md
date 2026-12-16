---
'@object-ui/console': patch
---

fix(console): a Studio page whose builder chunk fails to load no longer leaves a blank screen

Clause-②: no
Metadata-protocol: none

The `/studio` pages load their builder on demand. When the browser aborted that download, the page went blank and stayed blank until a manual reload. Studio now reloads the page once by itself in that case; if the builder still cannot load, or anything else goes wrong while Studio renders, it shows the Console's usual "something went wrong" screen with Try again and Go home, instead of an empty page.

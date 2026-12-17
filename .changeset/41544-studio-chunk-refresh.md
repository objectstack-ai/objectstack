---
'@object-ui/console': patch
---

fix(console): a Studio page whose builder could not load offers Refresh instead of a Try again that cannot work

Clause-②: no
Metadata-protocol: none

When a Studio page's builder still could not be downloaded after its one automatic reload, the "something went wrong" screen offered Try again, which could never succeed: the failed download is remembered until the page reloads, so the same error came straight back. For a failed download that screen now offers Refresh, which reloads the page and lets it retry the download once more by itself. Any other error keeps Try again and Go home.

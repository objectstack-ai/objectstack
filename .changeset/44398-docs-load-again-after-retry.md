---
'@object-ui/console': patch
---

fix(console): documentation that failed to load opens by itself after Retry (#44398)

Clause-②: no
Metadata-protocol: none

When a system took more than a minute to wake up, a documentation page said "Failed to load documentation". Pressing Retry in the notice above it took the notice away once the system answered, but the page kept the failure until it was reloaded. An article, a manual, the list of all documentation and its search now read again by themselves after Retry. Only what had failed is read again: an article that had loaded stays as it is.

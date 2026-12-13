---
'@objectstack/skills': patch
---

fix(skills): objectstack-data says a losing queue claim gets 409, 404 or 403, not 409 alone

Clause-②: no
Metadata-protocol: none

The Claim paragraph now states the promise (one claimant ends up the owner) and that a loser gets `409 CONCURRENT_UPDATE`, `404` or `403` by timing, all meaning reload; a transfer-grant holder's write is a transfer and the last writer wins. The skill taught `409` alone, so code written from it could treat the other two as errors.

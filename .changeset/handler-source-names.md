---
'@objectstack/cli': patch
---

fix(cli): a handler file with Chinese letters in its path is named as its author wrote it

Clause-②: no
Metadata-protocol: none

A handler in `src/logic/订单/bad.ts` that could not be bundled was refused as `src/logic/%E8%AE%A2%E5%8D%95/bad.ts`, and the source map stored with a good handler had the same spelling. Both now have the real path.

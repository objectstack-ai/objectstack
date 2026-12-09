---
'@objectstack/driver-mongodb': patch
---

fix(driver-mongodb): require the MongoDB Node.js driver 7.8 or later, which fixes two upstream security advisories

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who installs `@objectstack/driver-mongodb`.

- **Before:** the package accepted `mongodb` from 7.6.0, so an install could resolve a driver release affected by GHSA-qmhq-mh7j-xr7c (critical) and GHSA-77w5-j825-v4qm (high).
- **Now:** the package requires `mongodb` ^7.8.0, the first release that fixes both advisories. No ObjectStack API or behaviour changes; if your project pins `mongodb` itself, raise that pin to 7.8.0 or later too.

---
"create-objectstack": patch
---

Clause-②: no
Metadata-protocol: none

The Starter's every-member permission set (`biz_member`, `isDefault`: read, add and edit companies, contacts and help articles) is now part of the Starter app itself (`examples/app-starter`), not something only `npm create objectstack` adds. An environment that installs the Starter as a package — a hosted ObjectOS system installing it from the marketplace — now gets the set too, so a colleague the owner invites opens the companies and contacts instead of being told they do not exist. A project made by `npm create objectstack` gets the same two permission sets as before; its `src/security/index.ts` now carries the Starter's copyright line.

---
'@object-ui/i18n': patch
'@object-ui/console': patch
---

perf(i18n, console)!: the organization management pages' strings load on demand, off the English pack every page load pays for

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only ui/packages/i18n/src/locales/en.ts#TranslationKeys) the key type of the console's own translation catalogue: no Zod schema, no spec declaration and no stored metadata reads it, so the compiler is the channel that reaches every caller -->

The keys only the organization management pages read left the language packs (all eleven) for a new lazy namespace, `@object-ui/i18n/namespaces/organization`: `organization.tabs.*`, `organization.members.*`, `organization.invitations.*` (bar `expiresAt`), `organization.settings.*`, `organization.accept.*`, `organization.backToList`, `organization.notFound` and `organization.notFoundDescription`. One partial pack per platform locale table tag, fetched when one of those pages mounts (one organization's Members, Invitations and Settings pages, their layout, and the invitation page) and merged into the page's i18next instance. Call sites are unchanged. Each page renders under a frame that shows a skeleton until its strings are in, never English in a translated console nor a raw key.

The rest of `organization.*` is read outside those pages and stays in the packs: `roles`, `errors`, `viewPlans`, `pendingInvitations`, `invitations.expiresAt`, `current` and `switcher` (the workspace switcher, role labels, the create dialog and the organizations list).

Every string is still in every language and no text changed: `@object-ui/i18n/locales` (the all-packs door) hands out each language complete, its pack merged with every namespace catalogue.

**BREAKING** (`@object-ui/i18n`, TypeScript and the pack modules): the package entry's `en`, the exported `TranslationKeys` (`typeof en`) and the pack modules `@object-ui/i18n/locales/<code>` no longer hold the moved keys. A `t()` call that names one still compiles, since its key is a `string`. A component outside the console's organization management pages that reads one of those keys calls `useOrganizationNamespace()` (from `@object-ui/i18n/namespaces/organization`) and renders it once the answer is `ready`; code that reads the catalogue objects directly reads them from `@object-ui/i18n/locales`, whose languages are complete.

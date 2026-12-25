---
"@objectstack/spec": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): an AI employee's account, background switch and monthly limit belong to its own app

Clause-②: no
Metadata-protocol: none

When two apps each have an AI employee of the same name, for example after you copy an app, each one has its own service account, background switch and monthly credit limit. Changing one does not change the other. The AI employees of a copied app start with none of the three: bind an account to each one you want to run in the background. An account runs one AI employee, so choose one that is still free, or register a new one.

Studio no longer says on the Background tab, or in the dialog that binds an account, that the two share one account and one switch. It also no longer says that their batches take turns. The API reference for the background and batch routes now says the same.

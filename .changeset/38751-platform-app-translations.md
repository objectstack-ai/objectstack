---
'@objectstack/spec': minor
'@objectstack/lint': minor
---

fix(lint): a translation keyed to a platform app the runtime serves is no longer refused

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up #38793

`os validate`, `os compile` and every other author-time door refused, with `translation-target-unknown` at `error`, an `apps.setup` or `apps.account` key in a stack's translation bundle: the rule knew only the apps the stack declares or contributes into. The runtime serves the platform's Setup and Account apps beside the stack's own and folds the stack's key over them, so the stack's label is the one the menu shows; a bundle the server boots and applies failed validation with exit 1.

An `apps.APP` key now resolves when `APP` is a platform app a stock runtime serves and the stack does not declare it itself. The navigation ids under it are not judged: that app's menu is assembled from the capability plugins the deployment composes, which a static check cannot see, the same reason a platform object's fields are not judged. `apps.studio` is still an orphan, because a stock boot does not serve the Studio app. A stack that declares its own app under one of these names is judged against its own declaration, as before. At the metadata save door nothing changes: there the served apps themselves are judged.

`@objectstack/spec/system` gains `PLATFORM_PROVIDED_APP_NAMES`, the set of app names a stock boot serves (`account`, `setup`), held equal to what the app packages of both stock boot loops register by a pin in `@objectstack/cli` (`os serve`, which `os dev` runs) and one in `@objectstack/plugin-dev`.

Nothing to migrate: a bundle that validated before still validates.

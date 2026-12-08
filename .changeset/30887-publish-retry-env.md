---
'@objectstack/cli': patch
---

fix(cli): `os package publish --install`'s schema-upgrade retry names the environment that refused

Clause-②: no
Metadata-protocol: none

Who sees it: a developer whose `os package publish --install` to ObjectOS Cloud is stopped for an undeclared rename or a type change, when the install environment was not typed as `--env` (it came from `$OS_ENVIRONMENT_ID`, the environment `os environments switch` recorded, or the organization's only environment).

- **Before:** the printed retry was `os package publish … --install --confirm-upgrade TOKEN` with no environment. The token names no environment, so re-running it after the active environment changed could confirm the install into a different one.
- **Now:** the retry always ends `--env <the environment that refused> --confirm-upgrade TOKEN`, as `os deploy`'s retry already does. A typed `--env` is named once, in that position. The API key is still never printed.

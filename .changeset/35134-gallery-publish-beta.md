---
'@objectstack/scenarios': patch
---

fix(scenarios): `gallery-publish` publishes every gallery listing with the Beta marker

Clause-②: no
Metadata-protocol: none

Gallery templates are listed publicly in the marketplace, but they are not mature yet. `gallery-publish` now sets `"maturity": "beta"` in the work copy's `objectstack.manifest.json` after the build, whatever the source declares, so `os package publish` sends it with the listing. The gallery checkout is not written.

An app whose `objectstack.manifest.json` is missing or is not a JSON object now fails, named, before anything runs with the API key: `os package publish` ignores such a file, so the app would have been listed without the marker. `--dry-run` names the step.

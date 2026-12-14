---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): install-local judges a composed artifact's package entries as converted, so an older entry with a retired key installs

Clause-②: no
Metadata-protocol: none

`POST /api/v1/marketplace/install-local` converts the posted artifact forward once (ADR-0087 D2), and that conversion reaches every `packages[i].manifest` body of a composed artifact (ADR-0130 D4). Three of its pre-write steps still read the entries as posted, through the artifact reader, which parses each entry whole: the unrunnable-code judgements, the datasource-name check and the installation-wide unique gate of an `isolated` deployment. An older composed artifact whose entry still carried a key a later release retired, such as an agent's `access` or `permissions`, was refused `422 INVALID_ARTIFACT_PACKAGE_ENTRY` before it could install, although the same body as a single-package artifact installed.

Those three steps now read the converted artifact, the body that registers. Such an artifact installs managed, with the retired keys removed by the conversion. The install ledger keeps the artifact as posted, and the sample-data count, the sample-data purge and the installed-apps listing now read that entry converted, as the reseed and every boot already do; before, an entry carrying a retired key answered the count and the purge `500 MARKETPLACE_STORAGE_FAILED` and the listing `withSampleData: false`. With `installMode: 'unmanaged'` a composed artifact is still refused `422 UNMANAGED_INSTALL_UNCOPYABLE`, as every composed artifact already is: install each package body on its own, or install it managed. An entry that is malformed after the conversion is still refused `422 INVALID_ARTIFACT_PACKAGE_ENTRY`, and an artifact that declares no protocol range, or a floor past the retirement, is not converted and is judged as before.

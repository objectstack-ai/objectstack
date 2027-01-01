---
'@objectstack/service-automation': patch
---

fix(service-automation): a flow made in Studio reaches its own package's connector when two packages hold the name

Clause-②: no
Metadata-protocol: none

A connector whose name does not start with its package's prefix keeps that name when the package is duplicated, so two packages then hold it. A flow made in Studio that calls it failed in both packages, the original included: "The connector ... is held by 2 packages in this environment and the caller names no package".

Such a flow now calls the connector of the package it is stored in, or the one its package's dependencies hold. A name only one package holds resolves as before. A flow that belongs to no package is still refused while two packages hold the name.

Nothing has to be changed or saved again: flows that were refused for this reason run after the upgrade.

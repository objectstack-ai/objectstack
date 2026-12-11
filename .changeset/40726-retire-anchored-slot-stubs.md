---
'@objectstack/service-automation': patch
---

refactor(automation): retire the engine's last two slot stubs

Clause-②: no
Metadata-protocol: none

Internal refactor. The engine no longer keeps private forwarders for the packaged-flow default reader and the unpackaged `defaultActive` refusal; the modules that use them reach the flow slot module directly. Behaviour, public members and the published declaration's public surface are unchanged.

---
'@object-ui/app-shell': patch
---

fix(console): a flow screen refused for a record it names keeps Submit, so another record can be picked

Clause-②: no
Metadata-protocol: none

The server answers `404 RECORD_NOT_FOUND` when a flow screen's answer names a record the person cannot read, and the run stays paused on that screen. The dialog now shows the refusal and keeps the values and Submit, so the person can pick another record and send again. Before, every `404` was read as "the run is gone" and Submit was withdrawn. An object form step withdraws it, because its record is saved already and a second save would write a duplicate. Any other `404` still withdraws it.

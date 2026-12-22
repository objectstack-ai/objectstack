---
'@objectstack/runtime': patch
---

fix(runtime): switching an agent no longer takes over a name-wide switch-off that a disabled package's agent of the same name still shares

Clause-②: no
Metadata-protocol: none

An agent switch-off stored before agent switches were addressed by package names no package. The activation door hands that row to a package's agent only while that package is the name's one holder (ADR-0150 D8). The door counted only the holders the registry serves, so a disabled package's agent of the same name was not counted. Switching package A's agent while package B was disabled made the row A's, and B's agent came back on when B was re-enabled.

The door now counts every holder of the name, a disabled package's included, as the webhook switch already does. In that sequence A gets a row of its own, the name-wide row stays as it is, and B's agent is still off after B is re-enabled. Nothing an author can write changes.

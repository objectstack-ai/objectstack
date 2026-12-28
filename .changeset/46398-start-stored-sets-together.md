---
'@objectstack/plugin-security': patch
---

perf(plugin-security): a start reads the environment's own permission sets and positions side by side

A kernel start puts every permission set and position the environment saved itself into the security catalog. It read them one after another, three requests each, so an environment with nine of them waited for 27 requests in a row at every start. Different names are now read side by side, at most 16 at once. One that cannot be read still costs only itself, and the packages that hold one name stay in order.

Clause-②: no
Metadata-protocol: none

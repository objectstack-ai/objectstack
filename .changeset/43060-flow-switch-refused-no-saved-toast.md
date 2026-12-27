---
'@object-ui/app-shell': patch
---

fix(studio): switching a flow on or off no longer shows a "Saved" toast when the publish is refused

Clause-②: no
Metadata-protocol: none

The on/off switch of a flow in Studio writes a draft and then publishes it. The draft write can carry advisory findings, and they were announced as "Saved" before the publish had answered. When the publish was then refused, the author saw both "Saved" and the refusal.

Those findings now wait for the publish, as they do for Studio's Save. When it is refused, only the refusal is shown and the switch goes back. When it lands, each finding is told once, under "Published". No metadata changed. Nothing to migrate.

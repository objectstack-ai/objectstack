---
'@object-ui/app-shell': patch
---

fix(studio): a Save or a create whose publish is refused no longer shows a "Saved" toast

Clause-②: no
Metadata-protocol: none

Studio's Save writes a draft and then publishes it, and so do the creates that go live at once: the new-app step of the create-package dialog, the console's create-app page, and Studio's new object and new flow. The draft write can carry advisory findings, and they were announced as "Saved" before the publish had answered. When the publish was then refused, the author saw both "Saved" and the refusal.

Those findings now wait for the publish. When it is refused, only the refusal is shown. When it lands, each finding is told once, under "Published". This also holds for a save sent again from a destructive-change confirm, and for one Save over several items: each item's findings follow that item's own publish.

The on/off switch of a flow in Studio still announces a draft finding at once. No metadata changed. Nothing to migrate.

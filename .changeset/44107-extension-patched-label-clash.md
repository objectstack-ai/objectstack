---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(lint)!: `field-label-duplicate` compares the labels an extension's `fieldPatches` leave on the object

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill text names this rule; the two docs pages are updated here

**BREAKING** accept-set narrowing of `os validate`, `os lint`, `os build` and the `object_extension` publish door. An object extension whose `fieldPatches` give a field of the object it extends a label that another visible field of that object already shows is now refused as `field-label-duplicate`. Before, it was accepted, and the object was served with two fields of one name. No switch restores the old behaviour.

- **Newly accepted.** An extension that adds a field under a label and patches the field that held the label away from it, in the same entry, was refused although the object it leaves has no clash. It now validates, builds and publishes.
- **Which label counts.** The one the object is served with: patches apply in `priority` order, a patch reaches the owner's own fields only, and a patched label is read in the patching package's own translation. A label that two packages patch at the deciding priority is not judged.
- **At the publish door** a write is refused only for a clash its own entry creates. Another package's patch that outranks the entry's decides there too.
- An extension already installed or stored keeps being served; its next build or publish is judged.

FROM → TO:

- `fieldPatches: { stage: { label: 'Status' } }` on an object whose `status` field reads "Status" → `fieldPatches: { stage: { label: 'Lead status' } }`, or patch both: `fieldPatches: { stage: { label: 'Status' }, status: { label: 'Vendor status' } }`

Fix: give the patched field a label no other visible field of the object shows.

<!-- adr-0087: registered object-extension-patched-label-clash-judged -->

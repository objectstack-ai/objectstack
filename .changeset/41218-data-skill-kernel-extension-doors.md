---
'@objectstack/skills': patch
---

docs(skills): objectstack-data trap 3 names the doors that refuse a kernel-object extension

Clause-②: no
Metadata-protocol: none

Trap 3 of the `objectstack-data` skill said a kernel object (`sys_user`) is not extended, "`400` at `extend`", with no door named, so a reader of `SKILL.md` alone learned that every extension of a kernel object is refused. The refusal is asked only where an `object_extension` item is saved, published or restored, and a pair's install is such a save (it writes each of the pair's items through the save door); a package shipped as code that lists such an extension in `objectExtensions` is registered at boot and is not judged there. Trap 3 now says "`400` at `extend` on save, publish, restore and pair install"; § Object Extension Model of `references/examples-objects.md`, which the trap links, keeps the full qualifier.

Paid inside the same file: the first row of § Where to go no longer lists "an extension", which trap 3 links by anchor, and the `sharingModel` bullet no longer says a `controlled_by_parent` child is "inherited from its master", which the value's name and `rules/relationships.md` state. The entry is 9000 bytes, its token row unchanged. Nothing in the platform changes.

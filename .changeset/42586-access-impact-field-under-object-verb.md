---
'@objectstack/core': patch
---

fix(core): the access-impact preview no longer lists a person who loses edit on an object as gaining edit on its fields

Clause-②: no
Metadata-protocol: none

Before saving a position, permission-set or default-visibility change, Setup shows who loses and gains what. A field cell was compared before and after on its own, without the object's own grant, so removing a set that gave object edit and kept some fields read-only listed its holders as losing edit on the object and, in the same line, gaining edit on those fields, although they could no longer edit the object at all.

A field cell now counts only under its object's verb, read through the same fold the enforcement door uses (`allowEdit` for `editable`, `allowRead` for `readable`, with View All and Modify All counted as the door counts them):

- a field cell is gained only when the person can reach the object after the change;
- a field cell is lost only when the person could reach the object before the change and still can after it. When the object's verb is lost too, the object line already says so.

A person who keeps the object's edit through another set still sees the field edit the change opens.

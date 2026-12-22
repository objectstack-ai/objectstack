---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

feat(lint)!: a Studio, `/meta` or MCP save of a Change Owner cascade that can never run is refused, as `os validate` refuses it

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered transfer-cascade-publish-door-refused -->

**BREAKING** accept-set narrowing of the runtime publish gate, for `object` and `object_extension` writes. The rule behind `transfer-cascade-parent-without-change-owner`, `transfer-cascade-extension-child-ineligible` and `transfer-cascade-child-update-unexposed` ran in `os validate`, `os build` and `os lint` only, so the same `transferBehavior: 'cascade'` saved in Studio, over `/api/v1/meta` or by an MCP author was stored, and Change Owner silently never offered it. Such a save now answers `422 INVALID_METADATA` with the same rule id, message and fix.

Refused at the door:

- a cascade to a parent that does not offer Change Owner;
- a cascade an object extension adds to an object that cannot take one, and an object save that leaves its own package's extension in that state;
- a cascade on an object whose `enable` block does not serve `update`;
- a save that makes a cascade stored on another object unable to run, such as turning `userActions.transfer` off on the parent it points at. That object is one of the same package, of a package it depends on, of the platform or of no package, and the cascade may be a field any package's extension adds to it, a package that depends on the saved one included. The refusal names the stored field. Publishing a package's drafts together answers the same.

Not refused: a save of any other object while such a conflict is already stored, a cascade to an object of a package outside the saved package's declared dependencies, a cascade on an object of a package that depends on the saved one, and an object save that leaves a cascade another package's extension adds to it unable to run. The door cannot see the last three.

Fix: set the field's `transferBehavior` to `none` or remove it, or change the object the message names. To turn Change Owner off on a parent, first set the fields that cascade to it to `none`. Stored metadata is not rewritten and keeps being served; its next publish is judged. Nothing Change Owner does at run time changes.

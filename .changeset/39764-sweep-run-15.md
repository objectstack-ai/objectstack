---
"@objectstack/lint": patch
---

Clause-②: no
Metadata-protocol: none

Two refusals at the metadata save and publish doors now speak to the author of the write that was refused. Both concern a field with `transferBehavior: 'cascade'` that the write stops from working:

- Saving a parent object, or an extension of it, so that it no longer offers Change Owner: the message said the parent does not offer it, as if it never had. It now says that this change causes it, and the hint says to change the field first, or to draft both and publish them together.
- Saving an extension that makes the owner of an object read-only, when that object declares the cascade itself: the message said the field came from an extension. It no longer does, and the hint names both places the field can be declared.

What is refused, the rule ids and the paths are unchanged, and so are the messages of `os validate` and `os build`.

---
'@objectstack/lint': patch
'@objectstack/cli': patch
---

fix(lint,cli): a field an extension adds to another package's object is no longer refused as unknown

Clause-②: no
Metadata-protocol: none

In an app split into `packages[]`, a package may add a field to another package's object with `objectExtensions`, and so may the top level of the stack. The running app has the field. `os validate`, `os build`, `os lint` and `os verify` still refused a right app that used it, and told the author that the object does not define it:

- a knowledge source or a mapping with a source, on another package's object, that names a field any package or the top level adds (`knowledge-source-field-unknown`, `knowledge-source-where-field-unknown`, `sourced-mapping-refused`);
- an agent `writeBack`, or a mapping's `target`, that names a field the top level adds (`agent-write-back-field-unknown`, `mapping-target-field-unknown`).

All of them now count those fields. A field that nothing in the app defines is refused with the same message as before, and no app that passed is refused: a field that an extension declares a second time is still judged as before.

If you removed a source or a mapping, or copied the field into the owner's object, only to pass this check, you can write it as you meant it.

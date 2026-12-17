---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: refuse a validation rule that reads through a nullable reference with no guard the engine honours

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the dev reports a skill that teaches the affected shape and the seat files it

<!-- adr-0087: registered validation-rule-nullable-reference-hop-refused -->

A validation rule whose `condition` or `when` (nested `conditional` branches and `objectExtensions` rules included) reads through a reference the object does not declare `required` — `record.parent.name`, or an injected reference a write can leave empty such as `record.owner_id.name` or `record.organization_id.name` — is now refused as `expression-invalid` unless an enclosing `conditional` rule's `when` proves the reference set on that branch: in `os validate` / `build`, at the runtime publish gate on an `object` write and on an `object_extension` write, and by the MCP `validate_expression` tool at a validation site. Until now all of them accepted the rule, and every write that left the reference empty was refused at run time: the engine resolves each one-hop read before it evaluates the predicate, so with the reference empty there is no related record to read and the write is refused ("no single related record") whichever operator reads it, `==` included (an advisory rule is skipped instead).

Fix: make the rule the `then` of a `conditional` rule whose `when` is `record.parent != null`, which skips it while `parent` is empty, or make the reference `required: true`, which refuses an empty one at the field. A test inside the same predicate is no guard: `record.parent != null && record.parent.name > 'a'` reads `parent` both as a value and through the relationship, which is refused on every write. A field rule (`requiredWhen` and its siblings) is not affected: a read through a reference there was already refused. Stored metadata is not rewritten or refused at boot; the next publish of an object carrying such a rule is refused with the fix named. No example app or first-party object is affected.

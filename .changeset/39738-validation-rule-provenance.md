---
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/metadata-core': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat: the served object read reports each validation rule's package and whether it runs, and Studio reads it

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an admin editing the validation rules of an installed object in Studio, and any client that reads an object through `GET /api/v1/meta/object/NAME` or the object list.

- **New read decoration:** a served object that some package extends carries `_validationRuleProvenance`: each served validation rule with the package the registry fold took it from (`{ name, packageId, state: 'active' }`), then each paired `.custom` copy the fold holds because a package ships a rule under its name (`{ name, packageId, state: 'held', heldBy }`). A held copy does not run; `heldBy` is the package whose rule runs instead. An object no package extends carries no decoration: every served rule is then the owner's. The execution face and every read of a pending draft's body (including `?preview=draft` and the MCP item read's draft preview) carry none.
- **Field security:** a caller whose field permissions hide part of the object is served only the entries that match the `validations` they are served: a rule the field mask drops is not named, and held `.custom` copies are not named once any of the object's own fields is denied. The ETag of such a read varies with what was dropped.
- `METADATA_READ_DECORATIONS` (`@objectstack/spec/kernel`) lists the new key, so the write path strips it from a body saved back and a re-parse of a served body does not refuse it.
- `@objectstack/metadata-protocol` exports `servedValidationRuleProvenanceOf(body)`, the `ValidationRuleProvenance` type and the `SERVED_VALIDATION_RULE_PROVENANCE` symbol under which the registry fold leaves the same list on the object `SchemaRegistry#getObject` serves (non-enumerable: no spread or serialisation of the body carries it).
- Studio's Validations tab of an installed object reads this instead of comparing rule bodies, so a customer copy identical to the package's rule, or an extender's rule, is no longer listed as the customer's. A customer rule the server holds is marked "Does not run", naming the package whose rule runs in its place.
- Unchanged: which rules run. A rule that runs today runs the same way.

Migration: none. A client that saves a served object body back has the new key stripped, as with the other read decorations.

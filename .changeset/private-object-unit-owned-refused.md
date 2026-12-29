---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/plugin-sharing': minor
---

feat(lint)!: a private object owned by a business unit is refused at save and publish

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the published skills name `ownership: 'business_unit'` once, in a list of the four values, and teach no pairing with `sharingModel`; `content/docs/permissions/sharing-rules.mdx` carries the rule

<!-- adr-0087: registered private-object-unit-owned-refused -->

**BREAKING** accept-set narrowing: a private object needs an owner the platform can read, and the unit that owns a record is not one (ADR-0117 D1). An object that declares `sharingModel: 'private'` together with `ownership: 'business_unit'` is now an error, `security-private-no-readable-owner`:

- in `os validate`, `os build` and `os lint`;
- where an object is saved live or published at runtime (Studio, `PUT /api/v1/meta/object/NAME`, a package publish, MCP), as `422 INVALID_METADATA`. The value itself is refused first there, in a draft too, so the answer names `ownership` and its retirement and not the rule.

The value `ownership: 'business_unit'` itself is retired in the same release, on every object: see `object-ownership-business-unit-retired`. The fix line of `security-owd-unset` offers a unit-owned object the same choices.

An object already stored or installed with the pair still loads, and the server names it in one warning at start; its next publish is refused.

Fix: change `ownership: 'business_unit'` to `ownership: 'user'` to keep the object private to each record's owner, or change it to `'org'` and `sharingModel: 'private'` to `'public_read'`, `'public_read_write'` or `'controlled_by_parent'` (a master-detail child). `os explain security-private-no-readable-owner` says how to choose, and `os migrate meta --from 18` lists the entry `private-object-unit-owned-refused`.

`@objectstack/spec/data` exports the test, `isPrivateObjectWithoutReadableOwner`, and the fix sentence, `PRIVATE_OBJECT_OWNER_WAY_OUT`.

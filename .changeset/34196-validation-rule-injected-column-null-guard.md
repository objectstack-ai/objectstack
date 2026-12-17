---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: judge validation rules and requiredWhen over the injected system columns a write holds null in

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #41003 — skills/objectstack-formula/SKILL.md

<!-- adr-0087: registered validation-rule-required-when-injected-column-null-guard -->

A validation rule (every predicate it carries, nested branches and `objectExtensions` rules included) and the `requiredWhen` of a field an object declares that apply an ordering or arithmetic operator to an injected system column the object does not declare (`organization_id`, `owner_id`, `created_by`, `updated_by`, `owning_business_unit_id`, `queue`) with no `!= null` guard are now refused as `expression-invalid`: in `os validate` / `build`, at the runtime publish gate on an `object` write and on an `object_extension` write (a rule the extension adds is judged against its target's injected columns), and by the MCP `validate_expression` tool at a validation site. On a `managedBy: 'synced'` object the five `_sync_` provenance columns (`_sync_source`, `_sync_external_id`, `_sync_pulled_at`, `_sync_run_id`, `_sync_deleted_at`) are judged at these two sites too. Until now both judged only the declared fields there, so the predicate published and then failed the write it guards: the rules run before the SQL driver fills `organization_id`, so it is null on every create (data API, REST, import, flow), and a system write (an `isSystem` data-API write, a flow running as system) stores null in `owner_id` and `created_by`, which an update of that row still reads. CEL has no ordering over null, so the rule aborted and the write was refused (an advisory rule was skipped instead).

Fix: guard the column in the same branch, `record.owner_id != null && record.owner_id > 'a'`. `has()` is no guard. `created_at` / `updated_at` are stamped before the rules run and are not judged. Stored metadata is not rewritten or refused at boot; the next publish of an object carrying such a predicate is refused with the fix named. No example app or first-party object is affected.

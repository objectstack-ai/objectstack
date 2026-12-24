---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/runtime': minor
'@objectstack/service-automation': minor
---

feat(spec)!: a mapping that names a source is refused when it is saved, in the words the build refuses it with

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none owed — no skill states the rule; `content/docs/automation/jobs.mdx` is updated here

<!-- adr-0087: registered sourced-mapping-judged-at-the-door -->

**BREAKING** what a mapping with a `connectorSource` or a `datasourceSource` may declare (ADR-0153 D1–D4). `PUT /api/v1/meta/mapping/<name>`, a publish, a package publish, a rollback and a move into a package answered `200` to a pull no run could honour, and the job's first run failed.

- **At every one of those doors: FROM `200` TO `422 INVALID_METADATA`** for what `defineStack` already refuses: a target that is not `managedBy: 'synced'`, a source object that is not federated, `source_key_missing`, a watermark field no window can be halved on, `watermark_field_unmapped`, a `javascript` transform, and a `fieldMapping` target that is no field. A rollback also refuses a stored version whose `mode` is not `upsert` or that has no `upsertKey`.
- **A number key or watermark not declared exact is still saved, now with an advisory.** The build refuses `source_key_not_exact` and `watermark_not_exact` as before. A door answers `200` with `sourced-mapping-not-exact`, because such a pull copies correctly while its values are small, and a run stops at the first value that does not read back exactly. To clear it, declare `scale: 0` and a `precision` of 15 or fewer digits on the field of the source object.
- **New at the build as well, FROM accepted TO refused:** an `upsertKey` neither a `fieldMapping` entry nor the pull itself writes (every row of every run was refused), one query parameter for both `watermark.param` and `paging.param`, a source object that is the target, and a target with an `external` binding.
- **A pull never writes an `external` object.** The build, the doors and the run refuse it (`mapping_target_refused`). FROM rows written into the other system's database TO nothing written. FIX: pull into an object the platform stores.

A stored mapping is not rewritten, and a package built before this still boots and installs. No switch restores the old behaviour.

A door answers an advisory, not a refusal, for what it cannot settle: a target or source object that is not published yet or is outside the package's dependencies, and three declarations the build accepts and every run refuses. It also says when a delete mark cannot work because the `upsertKey` names a `_sync_` column. Saving a customization of a packaged mapping says that the package's own job keeps pulling through the packaged mapping. Saving a `job` names what is wrong with the mapping it pulls, a connector nothing registers included.

`@objectstack/spec/data` exports `sourcedMappingFindings`, `sourcedMappingShapeRefusals` and `externalPullTargetRefusal`; `@objectstack/lint` exports `validateSourcedMapping` and its five rule ids.

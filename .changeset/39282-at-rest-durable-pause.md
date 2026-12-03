---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/service-automation': minor
'@objectstack/objectql': minor
'@objectstack/metadata': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cli': minor
'@objectstack/verify': minor
'@objectstack/plugin-security': minor
'@objectstack/plugin-dev': minor
---

fix(automation)!: a flow already published or stored that carries a durable-pause shape loads with a warning instead of being refused; new saves still refuse it (#39282)

Clause-②: yes (widening)
Metadata-protocol: semantic
Skills-docs: none — `skills/` describes the two durable-pause rules as authoring refusals, which they still are on every save and publish; what changes is only how an already-published or stored body is read on load

The two rules that refuse a durable pause where the run cannot continue as written — `flow-sequential-branch-durable-pause-refused` (#38875) and `flow-concurrent-branch-durable-pause-refused` (#38838) — now judge a body differently by where it comes from:

- **A save or a publish** (create, re-save, Studio draft, MCP `save_metadata_draft`, `registerFlow` from a write door, `os validate`, `defineFlow`) still refuses it, `422 INVALID_METADATA`, anchored at the edge, exactly as before.
- **A load** of a body already published or stored — an installed package's artifact (through the objectql plugin, or the metadata plugin's artifact source that `createStandaloneStack`, `os serve` and the verify harness boot through, whether the flow sits in a package, in a single-package artifact's top-level `flows`, or inside the environment-artifact envelope), a marketplace install of a published version, a stored `sys_metadata` row the engine arms at boot or on sync — loads it. The flow is armed and runs, and the load logs a finding (`[artifact_at_rest_finding]` on the artifact read, `[flow_at_rest_finding]` on arming) naming the rule, the node and the edge. The engine's registration status serves the same finding as `atRestFindings` on the `registered` state. The run-time guard still fails a run that would really drop a branch; a run whose conditions are complementary parks and resumes as written. The concurrent guard's watch lives in process memory, which the warning says.
- **`os migrate meta --stored`** previews such a stored row as pending, with its other conversions, and lists the rule as a TODO naming the node and the edge (it previously reported the row failed and skipped its other conversions). `--apply` still goes through the save door, so that row's rewrite is refused until it is rewritten by hand.
- **Copying a package (`duplicatePackage`) and an `unmanaged` import** write through the save door and stay strict: a package carrying the shape (HotCRM 7.0.1 among them) cannot be duplicated or imported unmanaged until the flow is rewritten. Installing it, from the marketplace too, and booting it are loads and are unaffected.

Before this change one such flow (HotCRM 7.0.1's `quote_generation`) made the whole artifact fail its all-or-nothing read, so a framework pin move dropped every package of the installed app.

New in `@objectstack/spec/automation`: `parseAtRest`, `parseWithPosture`, `ParsePosture`, `AtRestFinding`, `describeAtRestFinding`, `AT_REST_TOLERATED_RULES` and the two rule-id constants. `FlowRegistration`'s `registered` arm gains the optional `atRestFindings`.

**BREAKING** for TypeScript callers of `@objectstack/core`'s `resolveArtifactPackageEntries` and `resolveArtifactPackageOrder`: the read posture is now a required second argument. FROM `resolveArtifactPackageEntries(artifact)` TO `resolveArtifactPackageEntries(artifact, { posture: 'at-rest' })` on a load path (an artifact already built and published) or `{ posture: 'strict' }` on a build, publish or CLI check, which behaves as before. A returned entry carries `findings` only when the at-rest read loaded past a tolerated rule. `AutomationEngine.registerFlow` and `canonicalizeStoredFlow` take an optional `{ posture }` that defaults to strict, so existing callers are unchanged. No metadata changes and no stored metadata is refused.

<!-- adr-0087: not-required (no-migration-prescription) no key, value or metadata type is removed or renamed: an exported function gains a required argument, and a stored body is accepted on load where it was refused, which no metadata rewrite migrates -->

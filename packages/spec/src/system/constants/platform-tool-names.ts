// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Canonical registry of PLATFORM-PROVIDED AI tool names (issue #3820, ADR-0109).
 *
 * A skill legitimately references tools its stack does not declare: the
 * executable tool set is RUNTIME-REGISTERED by the cloud AI runtime
 * (`../cloud/service-ai` for the `ask` data product, `service-ai-studio` for
 * the `build` authoring product), not read from `stack.tools`. Until this
 * module existed, no static check could tell `describe_object` (real,
 * registered at boot) from `forecast_revenue` (fictional — the HotCRM audit's
 * "11 tools with no definitions", shipping through `validate`/`lint` clean).
 *
 * Structure mirrors {@link PLATFORM_PROVIDED_OBJECT_NAMES} exactly: the
 * contract package owns the curated list; the OWNING packages carry
 * conformance tests asserting the list matches what they actually register.
 * The tools live in the separate `cloud` repository, so — like
 * `CLOUD_PROVIDED_OBJECT_NAMES` — the conformance half of the contract lives
 * there (`service-ai` / `service-ai-studio` test suites), not here.
 *
 * ADR-0109's authoring model makes this list the load-bearing half of
 * reference integrity for `skill.tools[]`: the DEFAULT third-party path
 * declares no tool records at all — a skill names either a platform tool
 * (this registry) or an auto-materialised action tool (the
 * {@link PLATFORM_TOOL_FAMILY_PREFIXES} families, e.g. `action_<name>` from
 * the stack's own declarative actions).
 *
 * Maintenance contract: registering a new tool in a cloud AI package means
 * adding its name here. The owning package's conformance test fails
 * otherwise — an out-of-date registry is worse than no registry, because
 * consumers now trust it. A new name also needs its `chatbot.tool.<name>`
 * label in every pack under `ui/packages/i18n/src/locales/` — the ui
 * plugin-chatbot label-parity tests read this registry. And a new name is a
 * reserved tool-record name from that release on: `ToolSchema` refuses an
 * authored tool record under any name in {@link PLATFORM_PROVIDED_TOOL_NAMES}
 * (`reservedToolNameReason` in `../../ai/tool.zod`), so adding one narrows
 * what an author can write and its changeset declares the narrowing.
 *
 * Tools the MCP door in THIS repository registers (`@objectstack/mcp`) are not
 * cloud registrations, so they never join {@link PLATFORM_TOOLS_BY_PACKAGE}:
 * a group there is the exact set one cloud package registers, and the MCP
 * bridge reads {@link PLATFORM_PROVIDED_TOOL_NAMES} to annotate the tools it
 * bridges from the cloud runtime. The door's own tools have their own
 * constant, {@link MCP_DOOR_TOOL_NAMES} (its file pair also
 * {@link MCP_FILE_TOOL_NAMES}), which the `skill.tools[]` lint rule resolves
 * against beside this registry for a skill offered over MCP.
 */

/**
 * Statically-named tools registered by the cloud AI runtime, grouped by
 * owning package. Each group is the exact set that package registers.
 */
export const PLATFORM_TOOLS_BY_PACKAGE: Readonly<Record<string, readonly string[]>> = {
  /**
   * `@objectstack/service-ai` (cloud) — the `ask` data product's shared
   * data/knowledge/visualization tools, the package-doc pair that reads the
   * installed packages' `doc` items behind the `/meta/doc` audience gate
   * (cloud#3335), and the dataset pair (cloud#4551): `list_datasets` reads
   * the installed datasets and the metrics each defines, and `query_dataset`
   * answers a question through one governed metric instead of an ad-hoc
   * aggregate. Their names and shapes are declared once in
   * `../../ai/dataset-tools.zod` (ADR-0149 D2), which MCP registers too. And
   * `get_record_context` (ADR-0160 D4): one record read through its context
   * pack, as the caller, from the definition in
   * `../../ai/record-context-tools.zod` and delegated to the open
   * `record-context` service's executor — the same one the MCP door serves.
   * And `search_conversation` (cloud#5248): the asker's own earlier turns of
   * the conversation in progress, for a chat whose start the assistant no
   * longer sees directly. It is read-only and touches no record.
   */
  'service-ai': [
    'aggregate_data',
    'get_record',
    'get_record_context',
    'list_datasets',
    'query_data',
    'query_dataset',
    'query_records',
    'read_package_doc',
    'search_conversation',
    'search_knowledge',
    'search_package_docs',
    'visualize_data',
  ],
  /**
   * `@objectstack/service-ai-studio` (cloud) — the shared schema-reader pair
   * (`describe_object`/`list_objects`), the `build` authoring product's
   * metadata/blueprint/package/verify tools, the chat agents' hand-off
   * signals (`suggest_builder`, `open_record`), which write nothing, and the
   * two record-write proposals (`create_record`, `update_record`) and the
   * sample-data cleanup (`remove_sample_data`), which write ONE record or the
   * seeded rows only after the user confirms a card and as that user
   * (cloud#3565; they replaced `draft_record`), and the package removal
   * (`delete_package`), which only stages the removal of a package built in
   * the environment — a person confirms before anything is deleted
   * (cloud#3656), and the `ask` agent's read-only `get_record_history`, which
   * reads one record's change history the user may see so a chat can undo the
   * last edit — the restore itself still goes through a confirm card
   * (cloud#4347), the `ask` agent's `ask_which`, which writes nothing:
   * when a data question has 2–3 plausible readings it returns them to the
   * user as a question and ends the turn (cloud#4773), and the build agent's
   * read-only `list_flow_runs`, which reads one flow's recent runs as the
   * caller so the agent can answer "did my automation work?" from a run's own
   * outcome, and two more read-only `ask` tools that write nothing:
   * `list_my_approvals`, which lists the approval requests waiting on the
   * signed-in user, read as them through the approval engine's own inbox door
   * (cloud#5438), and `describe_flow`, which reads the flow definitions the
   * environment actually runs, as the caller through the `/meta/flow` checks,
   * with each flow's `runtimeState` beside it (cloud#4892).
   */
  'service-ai-studio': [
    'add_field',
    'apply_blueprint',
    'apply_edit',
    'ask_which',
    'create_metadata',
    'create_object',
    'create_package',
    'create_record',
    'create_seed',
    'delete_field',
    'delete_package',
    'describe_flow',
    'describe_metadata',
    'describe_object',
    'get_active_package',
    'get_authoring_rules',
    'get_metadata_schema',
    'get_package',
    'get_record_history',
    'list_flow_runs',
    'list_metadata',
    'list_my_approvals',
    'list_objects',
    'list_packages',
    'load_tools',
    'modify_field',
    'open_record',
    'propose_blueprint',
    'remove_sample_data',
    'set_active_package',
    'suggest_builder',
    'test_flow',
    'todo_write',
    'toggle_flow',
    'update_metadata',
    'update_record',
    'validate_expression',
    'verify_build',
  ],
} as const;

/**
 * Every statically-named platform tool, for fast membership checks in lint
 * rules and cross-reference validation.
 */
export const PLATFORM_PROVIDED_TOOL_NAMES: ReadonlySet<string> = new Set(
  Object.values(PLATFORM_TOOLS_BY_PACKAGE).flat(),
);

/**
 * Every tool the MCP door registers (`wireBridgeTools` in `@objectstack/mcp`,
 * the one composition its HTTP and stdio transports share), on a bridge
 * carrying every optional member under a grant naming every scope: the
 * record reads and writes (`delete_record` and `delete_records` delete only
 * on a confirmed call), `aggregate_records`, the file pair
 * ({@link MCP_FILE_TOOL_NAMES}), the action family (`list_actions`,
 * `run_action`, `resume_run`), the federation pair (`list_remote_tables`,
 * `import_object`, under `metadata:write` only), the dataset pair, the
 * app-docs pair (`search_package_docs`, `read_package_doc`: the same names the
 * cloud `service-ai` group registers, served at the door over the docs-audience
 * gate), `search_knowledge` (where the kernel holds a `knowledge` service: the
 * knowledge service's one definition and executor, searching only the sources
 * whose `aiExposed` is not `false`, as the caller), `get_record_context` (where
 * the kernel holds a `record-context` service: one record read through its
 * context pack, as the caller — ADR-0160 D4) and `validate_expression`.
 *
 * Some names are also cloud registrations (`get_record`, `query_records`,
 * `describe_object`, …) and are in {@link PLATFORM_PROVIDED_TOOL_NAMES} as
 * well; the rest are served by the door alone. The `skill.tools[]` lint rule
 * resolves every name here for a skill offered over MCP, since the door serves
 * it there. A skill kept out of MCP (`mcpPrompt: false`) runs only in the
 * in-product agents, so a name served by the door alone is still reported for
 * it, and the finding says why. A skill that runs an app action binds
 * `action_<name>` rather than `run_action`: the door serves that entry through
 * `run_action`, and the in-product agents call the action tool itself.
 *
 * Maintenance contract: this is the exact set `wireBridgeTools` registers on
 * such a bridge. `@objectstack/mcp` carries the conformance test that holds
 * the two equal, so a tool added to or renamed at the door fails there until
 * this list follows it.
 */
export const MCP_DOOR_TOOL_NAMES: readonly string[] = [
  'aggregate_records',
  'create_record',
  'create_upload_link',
  'delete_record',
  'delete_records',
  'describe_object',
  'get_record',
  // [ADR-0160 D4] One record through its context pack (`@objectstack/service-record-context`).
  'get_record_context',
  'import_object',
  'list_actions',
  'list_datasets',
  'list_objects',
  'list_remote_tables',
  'query_dataset',
  'query_records',
  'read_file',
  'read_package_doc',
  'resume_run',
  'run_action',
  'search_knowledge',
  'search_package_docs',
  'update_record',
  'validate_expression',
];

/**
 * The file tools the MCP door registers (`registerFileTools` in
 * `@objectstack/mcp`): `read_file` reads a file a record carries, and
 * `create_upload_link` mints a single-use link to upload a file onto a record.
 * No cloud AI package registers either, so neither is in
 * {@link PLATFORM_PROVIDED_TOOL_NAMES}. Both are members of
 * {@link MCP_DOOR_TOOL_NAMES}, the list the `skill.tools[]` lint rule reads.
 *
 * Maintenance contract: this is the exact set `registerFileTools` registers on
 * a bridge carrying every file member. `@objectstack/mcp` carries the
 * conformance test that holds the two equal, so a file tool added to or
 * renamed at the door fails there until this list follows it.
 */
export const MCP_FILE_TOOL_NAMES: readonly string[] = ['create_upload_link', 'read_file'];

/**
 * Name prefixes of tool FAMILIES the runtime materialises dynamically — names
 * that are real without being statically enumerable. Today that is exactly
 * one family: `action_<name>`, one tool per declarative Action
 * (`service-ai`'s action-tools generator; the built-in `actions_executor`
 * skill subscribes via the `action_*` wildcard).
 *
 * A `skill.tools[]` entry under one of these prefixes resolves against the
 * stack's own actions (`action_` + the action's name), not this registry.
 */
export const PLATFORM_TOOL_FAMILY_PREFIXES: readonly string[] = ['action_'];

/**
 * Is `name` a KNOWN platform-provided tool (statically registered by a cloud
 * AI package)?
 *
 * `false` does NOT mean fictional on its own: the name may be a materialised
 * family member (check {@link PLATFORM_TOOL_FAMILY_PREFIXES} against the
 * stack's actions) or contributed by a third-party runtime plugin the
 * registry cannot know about — the reason the R7 lint rule reports misses at
 * ADVISORY severity (ADR-0078 ratchet).
 */
export function isPlatformProvidedToolName(name: string): boolean {
  return PLATFORM_PROVIDED_TOOL_NAMES.has(name);
}

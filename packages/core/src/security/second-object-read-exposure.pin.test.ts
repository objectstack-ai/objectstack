// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#22661] Every read that reaches a SECOND object — the record a lookup
 * points at, rather than the object a request addresses — asks that object's
 * own declared exposure through the spec's one decision
 * (`apiExposureDenialReason` or its boolean face `canServeApiOperation`,
 * `@objectstack/spec/data`, ADR-0049), or is named here as a read that does
 * not yet, with the reason.
 *
 * The data routes judge the ADDRESSED object. A read that follows a lookup
 * reaches an object nobody addressed: the data door's `$expand` served the row
 * fields of a target every data route refuses, the dataset door's label
 * passes rendered its display names, the import door matched cells against
 * it (#22739), and the data door's nested-relation filter condition evaluated
 * a predicate on it (#22737). Each read classified `decided` below now asks the
 * target (behaviour-pinned in its own package). This
 * file is the ENUMERATION: it names the census of such reads, holds each
 * decided one to the decision, and goes red when a new one appears without
 * being classified here.
 *
 * ## How a second-object read is found, mechanically
 *
 * Following a lookup means asking which object the reference field points at,
 * and the spec declares ONE arbiter of that answer, `referenceTargetOf`
 * (`@objectstack/spec/data`; a raw `field.reference` read gets `user` wrong,
 * cloud#983). A CALL of it is the discriminator: every non-test `.ts` source
 * under `packages/` that calls it must be classified in {@link CALLERS} below —
 * as a read that asks the decision (where, for which operation, and the
 * behaviour pin), as the executor of a read another file decides, as a census
 * read that does not ask yet (with what was measured and who carries it), or
 * as something that serves no field of the target (with the reason). An
 * unclassified caller, or a classified file that no longer calls it, turns
 * this red.
 *
 * ⛔ What the discriminator does NOT see, stated rather than discovered later:
 * a read whose target is not resolved through `referenceTargetOf`. Read on
 * `origin/main` at eae3368a, those are the analytics relationship hop
 * (`service-analytics/src/hop-object.ts` — its target comes from the host's
 * relationship resolver; the analytics door already judges every hop's object
 * for `aggregate` over `queryObjects`); and the reads whose target is a FIXED
 * platform object rather than an authored one (a file field's `sys_file`
 * hydration, the `sys_user` display names the approvals and audit surfaces
 * resolve). They are named here, not held. Nor does it see a door that reaches a
 * classified read through the shared condition walk rather than calling the
 * arbiter itself: the MCP stdio data bridge hands a caller's filter to the
 * engine's relation lowering (the `relation-filter-lowering.ts` row), and its
 * targets are resolved inside `relationConditionSites` (`@objectstack/core`),
 * which is the caller classified below. The bridge asks each target the
 * decision for `list` (`enforceRelationTargetExposure`, #22777), held by its
 * own package's pin rather than by a row here. The runtime's `callData` is a
 * third such door: its `query` fallback (no protocol service resolved) and its
 * `aggregate` arm hand a caller's `where` to the same engine lowering, and
 * `refuseUnservedRelationTargets` (`runtime/src/action-execution.ts`) asks each
 * target the gate the addressed object is asked, for `list`, through the same
 * walk (#22823, census row 10), held by its own package's pin
 * (`runtime/src/action-execution-calldata-relation-target-exposure.test.ts`)
 * rather than by a row here. Nor, for the same reason, a
 * door that drives `runImport` with a protocol of its own: plugin-auth's
 * identity import takes its cells' targets from the `import-field-meta.ts` map
 * classified below, and its run protocol carries the declaration reader the
 * import already holds, so `servesReferenceTarget` asks each target the
 * decision for `list` there too (#22800), held by its own package's pin
 * (`plugin-auth/src/admin-import-users.test.ts`, its `[#22800]` block) rather
 * than by a row here.
 *
 * The scan surface and its prefilter follow `row-serving-door-exposure.pin.test.ts`
 * in this directory: git's authored-file list, never a directory crawl, and `.ts`
 * only, the radius this package declares in the cross-package test-inputs table.
 * That is also why this file is listed in this package's `repo` vitest project.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, it, expect } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
/** …/packages/core/src/security → repo root */
const REPO_ROOT = resolve(HERE, '../../../..');

/** The reference-target arbiter, as data. */
const ARBITER = 'referenceTargetOf';

/** A CALL of the arbiter. Its own declaration (`function referenceTargetOf(`) is not one. */
const arbiterCall = (line: string): boolean =>
  new RegExp(`\\b${ARBITER}\\s*\\(`).test(line) && !new RegExp(`function\\s+${ARBITER}\\b`).test(line);

/** A CALL of the spec's exposure decision, either face. */
const DECISION_CALL = /\b(?:apiExposureDenialReason|canServeApiOperation)\s*\(/;

type Classification =
  | {
      kind: 'decided';
      /** The read, in words. */
      read: string;
      /** The operation the target is judged as. */
      operation: 'get' | 'list' | 'aggregate';
      /** The function that asks the decision, and the file it lives in. */
      decision: { file: string; fn: string };
      /** Where the read takes its answer from that function: a call site that must exist. */
      wiring: { file: string; call: string };
      /** The behaviour pin that holds the read to it. */
      pin: string;
    }
  | {
      kind: 'executes';
      read: string;
      /** The classified file whose door decides this read. */
      decidedIn: string;
      /** What else in this file calls the arbiter, and why it serves no field. */
      also: string;
    }
  | {
      kind: 'open';
      read: string;
      /** What the census measured, on a real stack. */
      measured: string;
      /** Why it is not decided in the card that took the census, and who carries it. */
      carrier: string;
    }
  | { kind: 'not-a-served-read'; reason: string };

/** Every non-test caller of the arbiter, classified. */
const CALLERS: Record<string, Classification> = {
  'packages/metadata-protocol/src/protocol-query-validation.ts': {
    kind: 'decided',
    read: "the data door's `$expand` (the list, single-record, query and export routes, every level of the tree)",
    operation: 'get',
    decision: { file: 'packages/metadata-protocol/src/protocol-query-validation.ts', fn: 'servesExpansionTarget' },
    wiring: { file: 'packages/metadata-protocol/src/protocol.ts', call: 'this.servedExpand(' },
    pin: 'packages/metadata-protocol/src/protocol.expand-target-exposure.test.ts',
  },
  // [#43835] The field names inside an `expand` entry, judged on the related object's declaration.
  'packages/metadata-protocol/src/protocol-expand-projections.ts': {
    kind: 'executes',
    read: "the check of each `expand` entry's `fields`, made on the tree the data door's `servedExpand` returned",
    decidedIn: 'packages/metadata-protocol/src/protocol-query-validation.ts',
    also:
      'reads no record: `referenceTargetOf` names the object an entry points at, whose declared field names the ' +
      'refusal may suggest; an entry whose target is withheld is no longer in that tree, so it is not judged or named.',
  },
  // [#29986] The codemod split moved the body of `ObjectQL.expandRelatedRecords` out of engine.ts.
  'packages/objectql/src/engine-summaries-and-expansion.ts': {
    kind: 'executes',
    read: "the expansion sub-read (`ObjectQL.expandRelatedRecords`), for the data door's `$expand`",
    decidedIn: 'packages/metadata-protocol/src/protocol-query-validation.ts',
    also:
      // [#25522 cut 14] The validation-predicate reads moved to `engine-master-detail-related.ts` (its row).
      "The engine's privileged callers (a flow's `config.expand`, a hook's read) never pass the door, by design.",
  },
  'packages/services/service-analytics/src/dimension-labels.ts': {
    kind: 'decided',
    read: "the dataset door's dimension-label passes (display and sort-key)",
    operation: 'get',
    decision: { file: 'packages/services/service-analytics/src/api-exposure-door.ts', fn: 'servesLabelTarget' },
    wiring: { file: 'packages/services/service-analytics/src/analytics-service.ts', call: 'servesLabelTarget(' },
    pin: 'packages/services/service-analytics/src/__tests__/dimension-label-exposure.test.ts',
  },
  // [#47764] The values a dataset filter compares a reference field with, read through the label face.
  'packages/services/service-analytics/src/filter-reference-values.ts': {
    kind: 'decided',
    read:
      "the dataset door's note on a filter value that is no record's id (`answerReferenceValues`: which values are ids of " +
      'the target; then, only when the target serves `list` too, the id of the one record a value names)',
    operation: 'get',
    decision: { file: 'packages/services/service-analytics/src/api-exposure-door.ts', fn: 'servesLabelTarget' },
    wiring: { file: 'packages/services/service-analytics/src/analytics-service.ts', call: 'servesLabelTarget(target, declarations, this.logger, operation)' },
    pin: 'packages/services/service-analytics/src/__tests__/filter-reference-values.test.ts',
  },
  'packages/core/src/utils/import-field-meta.ts': {
    kind: 'decided',
    read: "the import door's reference resolution (`resolveRef` matches a cell against the target; the export and template doors read the same map, the export's expansion decided in protocol.ts)",
    operation: 'list',
    decision: { file: 'packages/core/src/utils/import-runner.ts', fn: 'servesReferenceTarget' },
    wiring: { file: 'packages/core/src/utils/import-runner.ts', call: 'servesReferenceTarget(p, referenceObject' },
    pin: 'packages/core/src/utils/import-runner-reference-exposure.test.ts',
  },
  // [#33523] `mastersOf` reads which master each `master_detail` field of a served lookup target points at,
  // so a detail cell is resolved within the row's own master. It runs only inside `servesReferenceTarget`,
  // after the target's exposure is asked; the master's own record is read by the master column's
  // `resolveRef`, which asks that object's exposure through the same decision.
  'packages/core/src/utils/import-runner.ts': {
    kind: 'executes',
    read: "the import door's master-scoped reference resolution (a detail cell is matched within the master the same row sets)",
    decidedIn: 'packages/core/src/utils/import-field-meta.ts',
    also:
      '`mastersOf` reads which object a served target\'s `master_detail` field names, inside `servesReferenceTarget` '
      + "after the target's exposure is asked; it reads no record. The master's record is read by the master column's "
      + 'own `resolveRef`, which asks that object through the same decision.',
  },
  'packages/objectql/src/relation-filter-lowering.ts': {
    kind: 'decided',
    read: "the data door's nested-relation filter condition (`ObjectQL.lowerRelationConditions` reads the related object to lower it), refused rather than withheld",
    operation: 'list',
    decision: { file: 'packages/metadata-protocol/src/protocol-query-validation.ts', fn: 'refuseUnservedRelationTarget' },
    wiring: { file: 'packages/metadata-protocol/src/protocol-query-validation.ts', call: 'this.refuseUnservedRelationTarget(' },
    pin: 'packages/metadata-protocol/src/protocol.relation-condition-target-exposure.test.ts',
  },
  'packages/plugins/plugin-approvals/src/approval-service/approval-display.ts': {
    kind: 'decided',
    read: "the approvals inbox's `payload_display` (`ApprovalDisplay.enrichRows` reads referenced records' titles under a system context)",
    operation: 'get',
    decision: { file: 'packages/plugins/plugin-approvals/src/approval-service/approval-display.ts', fn: 'servesPayloadDisplayTarget' },
    wiring: { file: 'packages/plugins/plugin-approvals/src/approval-service/approval-display.ts', call: 'this.servesPayloadDisplayTarget(' },
    pin: 'packages/plugins/plugin-approvals/src/payload-display-target-exposure.test.ts',
  },
  'packages/metadata-protocol/src/protocol-record-reads.ts': {
    kind: 'decided',
    read: "global search's hit title for an object whose `nameField` is a reference field (`searchAll` reads the target records' titles as the searcher)",
    operation: 'get',
    decision: { file: 'packages/metadata-protocol/src/protocol-record-reads.ts', fn: 'servesSearchTitleTarget' },
    wiring: { file: 'packages/metadata-protocol/src/protocol-record-reads.ts', call: 'servesSearchTitleTarget(targetObj' },
    pin: 'packages/metadata-protocol/src/protocol.search-title-lookup.test.ts',
  },
  'packages/plugins/plugin-audit/src/audit-writers.ts': {
    kind: 'decided',
    read: "the activity timeline's tracked-change and milestone summaries (`resolveLookupTitles` writes referenced records' titles at write time)",
    operation: 'get',
    decision: { file: 'packages/plugins/plugin-audit/src/audit-writers.ts', fn: 'servesSummaryTitleTarget' },
    wiring: { file: 'packages/plugins/plugin-audit/src/audit-writers.ts', call: 'servesSummaryTitleTarget(objectName' },
    pin: 'packages/plugins/plugin-audit/src/audit-lookup-summary.test.ts',
  },
  // The calendar feed's condition on a field of a related record, lowered as the list lowers it.
  'packages/plugins/plugin-auth/src/calendar-feed-source.ts': {
    kind: 'decided',
    read:
      "the calendar feed's condition on a field of a related record (`viewFilterToAst` asks a saved view's " +
      "`account.industry` in the nested form, and the engine reads the related object as the link's owner to lower it), " +
      'refused rather than withheld: the link then serves nothing. The same file reads the name of the record an ' +
      "event's title field points at (`titleReader` asks the target for `get` before the engine expands it as the " +
      "link's owner), withheld: the event then has its own record's name. Pinned in " +
      '`calendar-feed-lookup-title-47981.test.ts`',
    operation: 'list',
    decision: { file: 'packages/plugins/plugin-auth/src/calendar-feed-source.ts', fn: 'comparisonReader' },
    wiring: { file: 'packages/plugins/plugin-auth/src/calendar-feed-source.ts', call: 'comparisonReader(engine.registry, view.objectName)' },
    pin: 'packages/plugins/plugin-auth/src/calendar-feed-related-filter-44702.test.ts',
  },
  'packages/plugins/plugin-audit/src/activity-field-redaction.ts': {
    kind: 'executes',
    read:
      "the activity timeline's read redaction, serving per reader the referenced records' titles the mirror's " +
      '`resolveLookupTitles` wrote (`referenceTitlesPerRead` judges each reader against the title field and the object ' +
      'of every reference a text names)',
    decidedIn: 'packages/plugins/plugin-audit/src/audit-writers.ts',
    also:
      'reads no record of the target and no title: `referenceTargetOf` names the object whose title field and read ' +
      'admission a reader is judged against; the title was read at write time, only from a target whose exposure ' +
      'serves `get` (`servesSummaryTitleTarget`). Pinned in `activity-field-redaction.test.ts`',
  },
  // [#46823] Whether a comment notice may name its record by the record's title field.
  'packages/plugins/plugin-audit/src/mention-recipient-gate.ts': {
    kind: 'not-a-served-read',
    reason:
      'the comment notice names the record it opens by that record\'s title field, and asks the arbiter only to turn away ' +
      'a title field that is a reference, whose value is an id: it reads no record of the target and serves nothing of it. ' +
      'Pinned in `mention-recipient-gate.integration.test.ts`',
  },
  // The activity query guard's referenced-title judgement: the query side of the redaction row above.
  'packages/plugins/plugin-audit/src/parent-field-query-guard.ts': {
    kind: 'not-a-served-read',
    reason:
      "the activity query guard names the object a parent's reference field points at only to decide whether a " +
      "reader may filter, sort, group or search the activity stream's own text columns: it asks the redaction's " +
      '`referenceTitlesPerRead` (the target\'s title field and read admission) and, for an unregistered target, whether ' +
      'it is a cloud-only object. It reads no record of the target and serves nothing of it; the rows it admits are ' +
      "the activity stream's, whose stored titles were read at write time only from a target whose exposure serves " +
      '`get` (`servesSummaryTitleTarget`). Pinned in `activity-reference-title-query.integration.test.ts`',
  },
  // The engine's relation group join: an analytics cross-object dimension as one `LEFT JOIN … GROUP BY`.
  'packages/objectql/src/relation-group-join.ts': {
    kind: 'decided',
    read:
      "the engine's relation group join (an analytics dimension through a lookup grouped by the related record's " +
      'attribute in one statement; `referenceTargetOf` checks that the relation points at the object the request names)',
    operation: 'aggregate',
    decision: { file: 'packages/services/service-analytics/src/api-exposure-door.ts', fn: 'assertObjectsExposed' },
    wiring: { file: 'packages/services/service-analytics/src/analytics-service.ts', call: 'assertObjectsExposed(objects, provider' },
    pin: 'packages/services/service-analytics/src/__tests__/cross-object-relation-group-join.test.ts',
  },
  // The analytics doors' own nested-relation filter condition, lowered by the engine as the data door's is.
  'packages/services/service-analytics/src/analytics-service.ts': {
    kind: 'decided',
    read:
      "the analytics doors' nested-relation filter condition (a query's or a dataset's `where`; the engine reads the " +
      'related object to lower it), refused rather than withheld',
    operation: 'aggregate',
    decision: { file: 'packages/services/service-analytics/src/api-exposure-door.ts', fn: 'assertObjectsExposed' },
    wiring: { file: 'packages/services/service-analytics/src/analytics-service.ts', call: 'this.assertQueryObjectsExposed(targets)' },
    pin: 'packages/services/service-analytics/src/__tests__/api-exposure-door.test.ts',
  },
  // [#46553] The join a dataset's `include` makes, resolved here for all four reference types.
  'packages/services/service-analytics/src/plugin.ts': {
    kind: 'decided',
    read:
      "a dataset's joined object (the relationship resolver names the table an `include` joins; its fields are grouped " +
      'by, filtered on and added up), judged with every other object the query reads, refused rather than withheld',
    operation: 'aggregate',
    decision: { file: 'packages/services/service-analytics/src/api-exposure-door.ts', fn: 'assertObjectsExposed' },
    wiring: { file: 'packages/services/service-analytics/src/analytics-service.ts', call: 'assertObjectsExposed(objects, provider' },
    pin: 'packages/services/service-analytics/src/__tests__/include-every-relation-type.test.ts',
  },
  // [#35145] The MCP stdio bridge's `expand` (`query_records`), built as the data door builds it.
  'packages/mcp/src/stdio-data-bridge.ts': {
    kind: 'decided',
    read: "the MCP stdio bridge's `expand` on `query_records` (the engine's expansion sub-read, entered from an engine-only bridge)",
    operation: 'get',
    decision: { file: 'packages/mcp/src/stdio-data-bridge.ts', fn: 'stdioExpandMap' },
    wiring: { file: 'packages/mcp/src/stdio-data-bridge.ts', call: 'stdioExpandMap(reads, object' },
    pin: 'packages/mcp/src/mcp-relation-reads.test.ts',
  },
  // [#35145] The MCP tools' relation judging for `expand` and `related`.
  'packages/mcp/src/mcp-relation-reads.ts': {
    kind: 'executes',
    read:
      "the MCP tools' `expand` (`query_records`) and `related` (`get_record`): the targets are judged here by the MCP " +
      "read guard, then read through the data door, whose `servedExpand` decides each expansion target",
    decidedIn: 'packages/metadata-protocol/src/protocol-query-validation.ts',
    also:
      'reads no record: `referenceTargetOf` names the object an `expand` field points at (asked of the MCP read guard, ' +
      'then expanded by `findData`, which asks its exposure) and checks that a `related` link field points at the parent ' +
      'record; each related list is a `findData` read of the child it names, judged by that door as any list.',
  },
  // [#48181] The order of the deletes a person confirms over MCP.
  'packages/mcp/src/delete-confirmation.ts': {
    kind: 'not-a-served-read',
    reason:
      "keeps only the fields of the object a delete tool ADDRESSES that point at that same object, to delete a record " +
      'before the one of the list it refers to. A field that points at another object is no such field, and no ' +
      "record of a second object is read. The addressed object's own records are read as the caller, behind each door's exposure " +
      'gate for reads (`enforceApiExposure` in the stdio bridge, `refuseUnexposedDataAction` under the HTTP one), its ' +
      'exposure for `delete` is asked in `McpDeleteDoor.admit`, and the value of such a field is never served. Pinned by ' +
      '`packages/mcp/src/mcp-delete-person-confirms.test.ts` (the fields that are kept, one that points elsewhere that is not, and the order)',
  },
  // [#47902] The values an object tool's filter compares a reference field with.
  'packages/mcp/src/option-value-labels.ts': {
    kind: 'executes',
    read:
      "the MCP object tools' note on a filter value that is no record's id (`query_records`, `aggregate_records`, a `delete_records` preview: " +
      'which values are ids of the target, then the id of the one record a value names), read by `McpDataBridge.aggregate`',
    decidedIn: 'packages/mcp/src/stdio-data-bridge.ts',
    also:
      'the target is the ADDRESSED object of an ordinary `aggregate` of the door, behind the MCP read guard, so each door ' +
      'asks its exposure for `aggregate` before it reads, as for a call that names it: the stdio bridge in `runAggregate` ' +
      '(`enforceApiExposure`), the HTTP bridge in `callData` (`refuseUnexposedDataAction`, `packages/runtime`). A refusal ' +
      'is one note for every value, with the target not named. Pinned by `packages/mcp/src/mcp-not-an-option.test.ts` and, ' +
      'over both doors, `packages/qa/dogfood/test/dataset-filter-by-record-name-47764.dogfood.test.ts`',
  },
  // [#37140] `get_record_context` (ADR-0160 D4): the read set and the executor's lookups.
  'packages/services/service-record-context/src/read-set.ts': {
    kind: 'executes',
    read:
      "`get_record_context`'s lookup display names: each lookup the pack lists is read as an `expand` of the caller's " +
      "own `query` on the record's object, through the data door, whose `servedExpand` decides each expansion target",
    decidedIn: 'packages/metadata-protocol/src/protocol-query-validation.ts',
    also:
      'reads no record: `lookupTargetOf` names the object a listed lookup points at, for the read set and so the ' +
      'executor asks that target of the read guard before any read, and checks that a `related` link field points at ' +
      'the root; each related list is a `query` of the child it names, judged by that door as any list.',
  },
  // [#40212] The action door's `checkAsCaller` (an action's reference-param ids read as the caller).
  'packages/runtime/src/action-execution.ts': {
    kind: 'not-a-served-read',
    reason:
      "the action door's reference-param check (`actionParamCallerReads`) names the object a lookup, master_detail, " +
      "user or tree param points at, so the door can read each id the caller passed, as the caller, before the action " +
      'runs, through the runtime `callData(\'get\')`, which asks the target\'s exposure (`refuseUnexposedDataAction`) ' +
      'before any row, as the data door does. It serves nothing of the target: no field, no title, no order and no match reaches the caller, and the ' +
      'only outcome is whether the action runs. A row the caller cannot read and a row that does not exist get the same ' +
      '404 RECORD_NOT_FOUND, so the read is no existence oracle; before the check the action ran on any id. It narrows ' +
      'the door and widens no read. Pinned by `packages/runtime/src/action-param-check-as-caller-40212.test.ts`',
  },
  'packages/core/src/utils/relation-condition-sites.ts': {
    kind: 'not-a-served-read',
    reason:
      "finds a filter's nested-relation conditions and each one's target; reads no record. Every door that calls it asks " +
      "each target the decision before the engine reads it: the data door's `refuseUnservedRelationTarget`, the MCP " +
      "stdio data bridge's `enforceRelationTargetExposure` and the runtime `callData`'s `refuseUnservedRelationTargets`",
  },
  // [#44081] The company of a new record (ADR-0117).
  'packages/objectql/src/owning-company-stamp.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object a declared source lookup points at, to read one column of the source record, the company it " +
      'belongs to (`owning_company_id`), and write it on the record being created. It serves no field, no title, no order ' +
      'and no match of the target. The reference check runs first, so a source the caller cannot read refuses the insert ' +
      'as one that does not exist, before anything is stored. Pinned by `packages/objectql/src/owning-company-stamp.test.ts`',
  },
  // [#44290] Whether the entries of an `updateEach` may be read together.
  'packages/objectql/src/engine-update-each.ts': {
    kind: 'not-a-served-read',
    reason:
      '`updateEach` asks whether a field refers to the object being updated, and whether an entry\'s condition reads a ' +
      'referenced record, only to choose between one shared read and a run for each entry; it reads no record of the ' +
      'target and serves nothing of it. A condition on a referenced record is lowered by the update itself ' +
      '(`relation-filter-lowering.ts`), as for a single call',
  },
  // [#37308] A knowledge search's record scope (ADR-0161 K8, item 17).
  'packages/services/service-knowledge/src/knowledge-search-scope.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object a knowledge source's listed lookup points at, only to turn a search scope entry that names " +
      "that parent into a filter on the source's own stored lookup value; it reads no record of the parent and serves " +
      "nothing of it. The hits are the source's own documents, each re-read as the caller (`applyPermissionFilter`). " +
      'Pinned by `packages/services/service-knowledge/src/__tests__/knowledge-service.test.ts` (a parent-scoped ' +
      'search makes no engine call naming the parent object) and `knowledge-search-scope.test.ts`',
  },
  // [#38503] A knowledge source's `affinity` (ADR-0161, the dated note of 2026-11-29 under K1).
  'packages/services/service-knowledge/src/knowledge-source-admission.ts': {
    kind: 'not-a-served-read',
    reason:
      "the save door's affinity arm (`affinityTargetRefusalText`) names the object an entry's field points at only to " +
      "compare that name with the fixed platform object its `caller` names (`sys_user` or `sys_business_unit`); it " +
      'reads no record of the target and serves nothing of it. The feature does read rows of those two objects, and no ' +
      "other: `resolveAffinityFacts` (`knowledge-affinity.ts`) reads the caller's own `sys_user` row and each " +
      "`sys_business_unit` row up their chain, by id, as the caller through `engine.find` with the search's " +
      'ExecutionContext, only when an entry reads `business_unit`. Those targets are FIXED platform objects, never the ' +
      'authored target this pin holds (its header names fixed-object reads as outside it); the reads serve nothing to ' +
      'the caller but an order among hits that each passed their own re-check. What keeps the reads to those two ' +
      "objects for every source, saved through the door or not, is the reader itself: it never follows an entry's " +
      "field. The target refusal keeps a source saved through this door from naming another object, and the lint rule " +
      '`knowledge-source-affinity-field-not-caller-target` keeps a source a package ships from it, in `os validate` and ' +
      'the publish gate; a source registered in code meets neither. Pinned by ' +
      '`packages/services/service-knowledge/src/__tests__/affinity-38503.test.ts` (a refused save makes no engine call; ' +
      'a `user`-only source reads no row; a `business_unit` source reads its user row and units alone, as the caller)',
  },
  // [#38505] A knowledge source's `expand.follow` (ADR-0161, the dated note of 2026-11-29 under K1).
  'packages/services/service-knowledge/src/knowledge-expand.ts': {
    kind: 'decided',
    read:
      "a knowledge search's `expand.follow` (`relatedOfAnswer` reads, as the caller, the record each followed lookup " +
      "of an answered hit points at, projected to `id` and the target's display field)",
    operation: 'get',
    decision: { file: 'packages/services/service-knowledge/src/knowledge-expand.ts', fn: 'relatedReadOf' },
    wiring: { file: 'packages/services/service-knowledge/src/knowledge-expand.ts', call: 'relatedReadOf(object, ctx, deps)' },
    pin: 'packages/services/service-knowledge/src/__tests__/expand-follow-38505.test.ts',
  },
  'packages/qa/scenarios/src/score/scenario-graph.ts': {
    kind: 'not-a-served-read',
    reason:
      "the scenario scorer's artifact reader (`artifactToEvalGraph`): it reads a field's declared target out of a " +
      'built metadata artifact offline, only to score whether the reference resolves to an object the build carries; ' +
      'it reads no record and serves nothing of the target to any caller',
  },
  'packages/cli/src/utils/app-object-types.ts': {
    kind: 'not-a-served-read',
    reason:
      '`os generate types` writes each reference field of the app as the name of the object it points at, from the ' +
      "app's own config, into a declaration file; it opens no database and reads no record",
  },
  'packages/qa/scenarios/src/score/scenario-tags.ts': {
    kind: 'not-a-served-read',
    reason:
      "the scenario scorer's capability-tag checks: they read a field's declared target out of a built metadata " +
      "artifact offline (whether an approver's field holds a user, a controlled-by-parent detail's master), only to " +
      'judge a capability check; they read no record and serve nothing of the target to any caller',
  },
  'packages/lint/src/object-graph.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  'packages/lint/src/validate-field-consumers.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  'packages/lint/src/validate-object-references.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#37140] A context pack's `related` link judged against the child's declared references.
  'packages/lint/src/validate-ai-context.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#24410] A formula's one-hop read judged against its target's declared fields.
  'packages/lint/src/validate-expressions.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#41833] A validation rule's hop through a nullable reference: asks only whether a field is a reference.
  'packages/lint/src/validate-null-guards.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#44742] A reference a delete clears, beside a rule that reads through a reference: asks which fields are
  // references and names the target in the message only.
  'packages/lint/src/validate-cleared-reference-rule-reads.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#32529] A stored expression's hop judged as a warning: names the target in the message only.
  'packages/lint/src/stored-expression-inputs.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#36714] A `transferBehavior: 'cascade'` judged against the parent's declared Change Owner switch.
  'packages/lint/src/validate-transfer-cascades.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#38537] A knowledge source's `documentBy` judged as a parent link: asks only whether a target is declared.
  'packages/lint/src/validate-knowledge-source.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#39792] A `parent.F` option-label comparand judged against the master_detail header's declared options.
  'packages/lint/src/validate-validation-rule-option-labels.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#42077] An action param's `lookupFilters[].field` judged against the picker target's declared fields.
  'packages/lint/src/validate-object-field-refs.action-params.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#46178] A related list's `recordLink.recordId` judged as a single reference of the child: asks only whether a
  // target is declared.
  'packages/lint/src/related-list-record-link.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#45942] A form total's line amount, followed through a reference to the field that closes it: judged on the
  // declared permissions, and names the target's field in the message only.
  'packages/lint/src/validate-form-total-visibility.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#48059] A reference value in a `sample: false` seed record judged against the stack's own seed records.
  'packages/lint/src/validate-seed-needed-links.ts': {
    kind: 'not-a-served-read',
    reason: 'authoring-time static analysis of metadata; reads no record',
  },
  // [#44086] A record moved to another company: which objects are details of it.
  'packages/core/src/security/move-record-company.ts': {
    kind: 'not-a-served-read',
    reason:
      'names the object a `master_detail` field points at, to find the details of a record; the details are counted and ' +
      'moved as the caller, on an object whose own exposure serves `update` (asked here), and the answer carries counts, ' +
      'ids and company names, never a field of the target',
  },
  // [#44086] The company a new record would be given: the source document or master the form names.
  'packages/objectql/src/owning-company-default.ts': {
    kind: 'not-a-served-read',
    reason:
      "asks whether the caller can read the record a declared source or the master points at, projected to `id`; the " +
      "answer is the company the insert itself would write, never a field of that record",
  },
  // [#35146] The post-publish build probes' two landed-data checks.
  'packages/metadata-protocol/src/build-probes.ts': {
    kind: 'not-a-served-read',
    reason:
      "the post-publish build probes (`runBuildProbes`) name the object a reference column or a roll-up's foreign key " +
      "points at, under the system identity kept inside an organization the way `inspectDanglingReferences` keeps its " +
      "probe (#19837: the publishing organization, else the referencing row's own), only to report whether a landed " +
      "reference resolves (`seed_reference_unresolved`, the target read projected to `id`) or a parent's roll-up was " +
      "ever computed (`rollup_never_computed`, projected to `id` and the roll-up field); the finding carries counts " +
      "and the referencing column's own values, never a field of the target, and is returned to the publisher on the " +
      'publish receipt, not served to a caller',
  },
  'packages/metadata-protocol/src/seed-loader.ts': {
    kind: 'not-a-served-read',
    reason: "resolves a seed's references at install, under the system identity; serves nothing to a caller",
  },
  // [#46507] The stored metadata tables' rule, asked of a query that reaches them through a reference field.
  'packages/metadata-protocol/src/protocol-list-query-params.ts': {
    kind: 'not-a-served-read',
    reason:
      "`storedMetadataRelationEvaluateRefusal` names the object an `expand` entry's reference field points at, only " +
      "to ask whether the query evaluates a stored metadata table's body or content-hash column there; it answers a " +
      'refusal of the whole query or nothing, reads no row, and serves no field, name, order or match of the target',
  },
  // [#44613] The upgrade preview's seed keys: which records the seeds of the new version name.
  'packages/objectql/src/package-upgrade-seed-keys.ts': {
    kind: 'not-a-served-read',
    reason:
      "resolves the references a package's seed rows are keyed on, by the seed loader's own rule and under the " +
      "upgrade preview's system identity, only to match a seed row to its record; the preview answers counts of " +
      'rows, never a field of the target',
  },
  // [#33795] The batch scope's rule-read test (ruling 6928862195 B).
  'packages/objectql/src/summary-rule-reads.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object a validation rule's or a computed field's one hop reaches, from the declarations in the " +
      'registry, only to decide whether a roll-up recompute inside a bulk update runs at once or at the end of the ' +
      'batch; it reads no record and serves nothing of the target to any caller',
  },
  // [#44447] The judge of a roll-up an administrator declares.
  'packages/objectql/src/roll-up-refusal.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object a roll-up's written `relationshipField` refers to, only to refuse at the metadata save a field " +
      'that is no reference to the object declaring the roll-up; it reads declarations from the registry, no record, ' +
      'and serves nothing of the target. Pinned by `packages/objectql/src/roll-up-refusal.test.ts`',
  },
  // ADR-0100: the credential-column guard's filter / sort half.
  'packages/objectql/src/credential-evaluation-guard.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object an `expand` entry the caller wrote targets, or (for a roll-up's filter) one a nested-relation " +
      "condition reaches, only to read that object's DECLARED credential " +
      'fields from the registry and refuse (`INVALID_FIELD` / 400) a filter or sort key on one; it reads no record and ' +
      "serves nothing of the target — the expanded read itself is the engine's `expandRelatedRecords`. Pinned by " +
      '`packages/objectql/src/credential-evaluation-guard.test.ts` (the expand refusals assert the driver was never asked)',
  },
  // The `internal: true` evaluate refusal's expand half (QueryEvaluationGate).
  'packages/objectql/src/internal-field-evaluation-guard.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object an `expand` entry the caller wrote targets, only to read that object's DECLARED `internal: true` " +
      'fields from the registry and refuse (`INVALID_FIELD` / 400) a filter or sort key on one; it reads no record and ' +
      "serves nothing of the target. A door's own exposure question runs first at each hop, through the gate's " +
      '`beforeRelationTarget` hook (the data door hands it `refuseUnservedRelationTarget`). Pinned by ' +
      '`packages/objectql/src/internal-field-evaluation-guard.test.ts` (the refusals assert the driver was never asked)',
  },
  // Field-level security over a computed field that reads through a reference.
  'packages/plugins/plugin-security/src/field-masker.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object a computed field's reference points at (`computedHopTargetsOf`), only so the security posture " +
      "can ask the caller's own read projection of that object which fields it may read there, and WITHHOLD the " +
      'computed field when one it reads is not among them; it reads no record and serves nothing of the target — the ' +
      "hop itself is the engine's `resolveFormulaRelated` (its row). Pinned by " +
      '`packages/plugins/plugin-security/src/formula-reads-hidden-field-masking.test.ts`',
  },
  // [#29986] The codemod split of engine.ts moved two arbiter callers out of it.
  'packages/objectql/src/engine-security-resolvers.ts': {
    kind: 'not-a-served-read',
    reason:
      "a formula field's relation hop (`resolveFormulaRelated`): it judges the formula's own path against the " +
      "target's DECLARED field map and loads through `resolveOneHopRelated` (its row), serving nothing of the target here",
  },
  'packages/objectql/src/engine-top-level.ts': {
    kind: 'not-a-served-read',
    reason:
      'the delete walk names the object a relation points at (`deleteWalkTargetOf`: a `user` field answers `sys_user`) ' +
      'to plan a cascade or a restrict; it reads no record and serves nothing of the target',
  },
  // [#25522 cut 10] The write-path reference check, moved out of engine.ts.
  'packages/objectql/src/engine-referential-integrity.ts': {
    kind: 'not-a-served-read',
    reason:
      'the write-path reference-existence check (`assertReferencesResolve`): it asks whether a caller-supplied id ' +
      "resolves on the target (the engine's `referenceExists` probe) and answers `reference_not_found` or nothing, " +
      'never a field of the target',
  },
  // [#44795] The save's holds: the records its links name, and the parent whose total it moves.
  'packages/objectql/src/reference-row-lock.ts': {
    kind: 'not-a-served-read',
    reason:
      'a save holds other records until its transaction ends, in three places: those its links name, at the write ' +
      '(`writeHoldingReferences`) and before an update locks its own row (`holdReferencesFirst`), and the parent whose ' +
      'total the write moves (`rollsUpInto`). A link is checked before the record it names is held. All three read ' +
      'through `holdAll`, which asks for the `id` alone. The first ' +
      'answers what the reference check answers (`engine-referential-integrity.ts`, its row), `reference_not_found` with ' +
      "the caller's own value; the other two answer nothing; a wait that fails is `LOCK_CONFLICT`. No field of the target " +
      'is in any of them. Pinned by `packages/objectql/src/reference-row-lock.test.ts` (each hold that asks for more than the `id` fails)',
  },
  // The grant-holder membership refusal's hand-off to that check.
  'packages/plugins/plugin-security/src/grant-holder-membership-refusal.ts': {
    kind: 'not-a-served-read',
    reason:
      "the grant-holder membership refusal (`referenceCheckAsksCaller`, `callerReadsHolder`) asks whether a grant's `user_id` is a reference " +
      "the write-path reference check judges. Its one read of the target is the CALLER's own read door, projected to " +
      '`id`, and its answer only decides whether that check (`engine-referential-integrity.ts`, its row) answers the ' +
      'holder; it reads no field of the target and serves nothing of it. Pinned by ' +
      '`packages/plugins/plugin-security/src/grant-holder-membership-refusal.test.ts` (a holder the caller cannot read ' +
      "is read only through the caller's own door, projected to `id`, and the answer served is the same whatever the " +
      'target holds)',
  },
  // [#25522 cut 14] The validation-predicate reads, moved out of engine.ts.
  'packages/objectql/src/engine-master-detail-related.ts': {
    kind: 'not-a-served-read',
    reason:
      'the validation-predicate reads (`resolvePredicateRelated`: a pass/fail verdict, the value never served), and ' +
      "`resolveOneHopRelated`, the one-hop loader they and the formula fields read through, as the caller's own `find`",
  },
  // [#30205] A user's assigned work: which fields hold work for a user.
  'packages/core/src/security/user-assigned-work.ts': {
    kind: 'not-a-served-read',
    reason:
      'picks the fields whose target is the user object, then counts and updates rows of the object that DECLARES ' +
      'them, under the caller\'s own context; the only read of the target is the hand-over recipient\'s ban state ' +
      '(a fixed platform object), and no field of it is served',
  },
  // [#35315] The Change Owner cascade (ruling 7000907189 point 4).
  'packages/core/src/security/change-record-owner.ts': {
    kind: 'not-a-served-read',
    reason:
      "`transferCascadeRelations` asks only whether a child's `transferBehavior: 'cascade'` field points at the object " +
      'the Change Owner request ADDRESSES (judged by the route as that object, for `update`); it reads no record of ' +
      "that target beyond the request's own records. The rows it reads and moves are the CHILD's, the object that " +
      "DECLARES the field, under the caller's own context, and the child is asked its own exposure for `update` " +
      '(`canServeApiOperation`) before it is offered or cascaded. Pinned by ' +
      '`packages/core/src/security/change-record-owner.test.ts` (a child whose exposure does not serve update is no ' +
      'candidate, and a request naming it is refused before any read)',
  },
  'packages/objectql/src/integrity/dangling-reference-audit.ts': {
    kind: 'not-a-served-read',
    reason: 'an integrity audit: it probes whether a stored id resolves and reports ids, never a field of the target',
  },
  'packages/objectql/src/no-operator-object-door.ts': {
    kind: 'not-a-served-read',
    reason: "names the related object in a refusal's wording; reads no record",
  },
  // [#42913] A relation's comparand names a record of the target, so how the target is keyed decides how it is read.
  'packages/objectql/src/number-comparand-declared-type-door.ts': {
    kind: 'not-a-served-read',
    reason:
      "names the object a relation column in the caller's filter points at, only to read from the registry its DECLARED " +
      '`id` type and whether it is an external object. That judges the comparand held against the relation value the ' +
      'ADDRESSED object stores: one a database would round onto another key is refused (`INVALID_FILTER` / 400). It ' +
      'reads no record of the target and serves nothing of the target to the caller. Pinned by ' +
      '`packages/objectql/src/exact-key-comparand.test.ts` (the refusals assert the driver was never asked)',
  },
  'packages/objectql/src/record-title.ts': {
    kind: 'not-a-served-read',
    reason: "the hook-body title accessor: author code inside a hook reads it, privileged like any engine call, not an API door",
  },
  'packages/objectql/src/validation/rule-validator.ts': {
    kind: 'not-a-served-read',
    reason: 'validation-rule analysis and evaluation on the write path; the verdict is pass/fail and no target field is served',
  },
  'packages/verify/src/reference-shape.ts': {
    kind: 'not-a-served-read',
    reason:
      "the verification harness's reference-value shape family: the target only picks, from the ids of records the " +
      'family itself created through the REST door, the id its embedded-record probe carries. It writes probe values ' +
      "to the SOURCE object (the REST data routes, which judge that object's exposure, and the engine's system write) " +
      'and reads no record of the target',
  },
  'packages/verify/src/delete-behavior.ts': {
    kind: 'not-a-served-read',
    reason:
      "the verification harness's delete-behaviour family: the target names the object whose records the family " +
      'itself creates and then deletes, through the REST data routes (where that object is the ADDRESSED one, ' +
      "judged as such) and the engine's system delete. It reads those records back only through the harness's " +
      'system read, to see whether the delete removed them, and serves no field of the target to any caller',
  },
  // [#29946] The record page's related-list check.
  'packages/rest/src/record-page-routes.ts': {
    kind: 'not-a-served-read',
    reason:
      "compares a related list's field target with the page's own object, only to admit the entry or refuse it " +
      '(`invalid_relationship` / 400) before anything is read; it reads no record of the target. The target is the ' +
      "ADDRESSED object, whose record is `getData` behind the route's own `get` exposure gate, and the related rows " +
      "are the child's `findData` behind the child's `list` exposure. Pinned by `packages/rest/src/record-page-routes.test.ts`",
  },
  // [#32872] MCP `validate_expression`'s run of the publish gate's own passes.
  'packages/lint/src/authored-site-expression.ts': {
    kind: 'not-a-served-read',
    reason:
      "`authoredExpressionHopTargets` names the object each `record.REF.FIELD` hop of the caller's expression points " +
      "at, so the MCP tool can hand the gate that object's DEFINITION: the bridge's `servedObjectDefinitionOf`, the " +
      "caller's ADR-0106 view of the same declaration `describe_object` serves (an `enable.apiEnabled: false` object " +
      "is described on every MCP transport, `mcp-server-runtime.merged-object-resources.test.ts`). The gate then " +
      "judges whether FIELD is declared there. It reads no record of the target and serves none of its values. " +
      "Pinned by `packages/mcp/src/mcp-validate-expression.test.ts` (a target the data API does not serve is judged " +
      "on its described schema with no record read; a system-object target is not read at all)",
  },
  // [#30379] The package disable door's dependent-rule scan.
  'packages/runtime/src/domains/packages.ts': {
    kind: 'not-a-served-read',
    reason:
      "the package disable door's dependent-rule scan (`readDisableDependentRules`, also asked by the install door's " +
      '`enableOnInstall: false` arm): a rule\'s `record.REF.FIELD` hop names the object REF points at, only to ask ' +
      'whether FIELD is one the disable would withhold from it, from the registry\'s DECLARED metadata. It reads no ' +
      'record of the target and serves none of its fields; the door answers a `409` naming the rule, or proceeds',
  },
  // [#43160] The sample-data purge's guard: which sample rows stay because a record still needs them.
  'packages/cloud-connection/src/marketplace-install-local-purge-guard.ts': {
    kind: 'not-a-served-read',
    reason:
      "the sample-data purge's guard (`refusingReferences`) names the object a reference field points at only to find " +
      'the records whose reference refuses the delete of a sample row. As the system, it reads the `id` and the ' +
      'reference value of the record that HOLDS the reference, and no field of the target; the purge and the count ' +
      'before it answer what the guard found as numbers only (`kept: { count, holdingRecords, needed, unclear? }`)',
  },
};

const SCAN_TIMEOUT_MS = 60_000;

function git(args: string[]): string[] {
  let stdout: string;
  try {
    stdout = execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    // `git grep` exits 1 for "found nothing", which is data. Anything else is a
    // broken scan and must not read as "no callers".
    if (failure.status === 1) return [];
    throw new Error(`git ${args.join(' ')} failed with status ${String(failure.status)}: ${failure.stderr ?? ''}`);
  }
  return stdout.split('\0').filter((line) => line.length > 0);
}

const isScannedSource = (path: string) =>
  path.endsWith('.ts') && !path.endsWith('.d.ts') && !/\.(test|spec)\.ts$/.test(path);

/** Code lines only: a docblock or line comment that names a call is not one. */
const codeLines = (file: string) =>
  readFileSync(join(REPO_ROOT, file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line));

const callsArbiter = (file: string) => codeLines(file).some(arbiterCall);

/** Fixed-string prefilter over tracked plus untracked sources; the matcher decides. */
function scanTree(): string[] {
  return git(['grep', '--files-with-matches', '-z', '--untracked', '--fixed-strings', '-e', ARBITER, '--', ':(glob)packages/**/*.ts'])
    .filter(isScannedSource);
}

function arbiterCallers(): string[] {
  return filesMentioningTheArbiter().filter(callsArbiter).sort();
}

/**
 * The code lines of one named function or method, from its declaration to the
 * line its braces close on. Enough for the small decision functions this pin
 * reads; it refuses (throws) rather than guessing when the name is not declared.
 */
function functionBody(file: string, fn: string): string[] {
  const lines = codeLines(file);
  const start = lines.findIndex((line) =>
    new RegExp(`^\\s*(?:export\\s+)?(?:async\\s+)?(?:function\\s+|private\\s+|public\\s+|protected\\s+)?${fn}\\s*\\(`).test(line),
  );
  if (start < 0) throw new Error(`${fn} is not declared in ${file}`);
  let depth = 0;
  let opened = false;
  const body: string[] = [];
  for (const line of lines.slice(start)) {
    body.push(line);
    for (const ch of line) {
      if (ch === '{') { depth += 1; opened = true; }
      if (ch === '}') depth -= 1;
    }
    if (opened && depth <= 0) break;
  }
  return body;
}

/** Shared by the census and its reach control; each file pays for one grep. */
let treeMentions: string[];

function filesMentioningTheArbiter(): string[] {
  return treeMentions;
}

describe('[#22661] every read that reaches a second object asks that object its exposure, or is named', () => {
  beforeAll(() => {
    treeMentions = scanTree();
  }, SCAN_TIMEOUT_MS);

  it(
    'every caller of the reference-target arbiter is classified, and every classified file still calls it',
    () => {
      const found = arbiterCallers();
      const unclassified = found.filter((file) => !(file in CALLERS));
      const stale = Object.keys(CALLERS).filter((file) => !found.includes(file));

      expect(
        unclassified,
        [
          'These sources resolve which object a reference field points at, which is how a read that',
          'reaches a SECOND object starts, and this pin does not know them:',
          ...unclassified.map((f) => `  - ${f}`),
          '',
          'Classify each in CALLERS. A read that serves anything of the target (a field, a display name,',
          'an order or a match) must ask `canServeApiOperation` / `apiExposureDenialReason`',
          "(`@objectstack/spec/data`) of the TARGET's `enable` block before reading it, and carry a",
          'behaviour pin in its own package.',
        ].join('\n'),
      ).toEqual([]);
      expect(stale, 'These classified files no longer call the arbiter; re-classify or remove them.').toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    'each decided read asks the decision in its decision function, takes its answer from it, and is pinned',
    () => {
      const decided = Object.values(CALLERS).filter(
        (c): c is Extract<Classification, { kind: 'decided' }> => c.kind === 'decided',
      );
      expect(decided.map((d) => d.decision.fn).sort()).toEqual([
        'assertObjectsExposed',
        'assertObjectsExposed',
        'assertObjectsExposed',
        'comparisonReader',
        'refuseUnservedRelationTarget',
        'relatedReadOf',
        'servesExpansionTarget',
        'servesLabelTarget',
        'servesLabelTarget',
        'servesPayloadDisplayTarget',
        'servesReferenceTarget',
        'servesSearchTitleTarget',
        'servesSummaryTitleTarget',
        'stdioExpandMap',
      ]);

      for (const d of decided) {
        const body = functionBody(d.decision.file, d.decision.fn);
        expect(body.some((line) => DECISION_CALL.test(line)), `${d.decision.fn} (${d.decision.file}) does not ask the exposure decision`).toBe(true);
        expect(
          readFileSync(join(REPO_ROOT, d.decision.file), 'utf8'),
          `${d.decision.file} does not import the decision from the spec`,
        ).toMatch(/from '@objectstack\/spec\/data'/);
        expect(
          codeLines(d.wiring.file).some((line) => line.includes(d.wiring.call)),
          `${d.read}: no call site \`${d.wiring.call}\` in ${d.wiring.file}`,
        ).toBe(true);
        expect(existsSync(join(REPO_ROOT, d.pin)), `the behaviour pin of ${d.read} is missing: ${d.pin}`).toBe(true);
      }
    },
    SCAN_TIMEOUT_MS,
  );

  it('each executed read names the classified door that decides it', () => {
    for (const [file, c] of Object.entries(CALLERS)) {
      if (c.kind !== 'executes') continue;
      expect(CALLERS[c.decidedIn]?.kind, `${file}: ${c.decidedIn} is not a decided door`).toBe('decided');
    }
  });

  it(
    'the scan cannot pass vacuously: the prefilter reaches every classified file and the matcher fires on each',
    () => {
      const mentioning = filesMentioningTheArbiter();
      for (const file of Object.keys(CALLERS)) {
        expect(mentioning, `the prefilter did not reach ${file}`).toContain(file);
        expect(callsArbiter(file), `the call matcher does not fire on ${file}`).toBe(true);
      }
      // The arbiter's own declaration names it, and is not a call of it.
      const declaration = 'packages/spec/src/data/field-value.zod.ts';
      expect(mentioning).toContain(declaration);
      expect(callsArbiter(declaration)).toBe(false);
      // The body reader reads the right function: the decision lives in it, not beside it.
      expect(functionBody('packages/metadata-protocol/src/protocol-query-validation.ts', 'servedExpand').some((line) => DECISION_CALL.test(line))).toBe(false);
    },
    SCAN_TIMEOUT_MS,
  );
});

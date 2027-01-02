// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21918] The closing pin of the federated injected-anchor family: every
 * engine reader of an injected column, each with its disposition toward a
 * federated object, and a failure the day a reader appears without one.
 *
 * ## The family
 *
 * The registry injects the platform's columns into every object, ADR-0015
 * `external` ones included (the #7865 ruling, direction B), and the platform
 * provisions no storage for a federated object. Each engine reader that read
 * one of those columns as real storage failed on a federated object, one at a
 * time: the read path (#7738), the cascade scan on the tenant anchor (#21910),
 * then the cascade scan on every other anchor (#21918). Each fix found the
 * next face only when a door refused. This file turns the remaining faces
 * into a table, so the next one is a review question instead of an outage.
 *
 * ## The mechanism: a source scan over named seams
 *
 * An engine reader reaches an injected column of an arbitrary registered
 * object through a small, closed set of seams, and this file scans every
 * non-test source of `@objectstack/objectql` for each use of one:
 *
 *  1. the federated decisions and the provenance they read:
 *     `isFederatedObject`, `isFederatedUnprovisionedInjectedColumn`,
 *     `resolveInjectedColumnProvenance`, `unprovisionedInjectedColumns`,
 *     `platformProvisionsStorage`;
 *  2. the relation-carrier arbiters, which are how engine code finds a relation
 *     field, and so how it reaches an injected lookup: `referenceCarrierOf`,
 *     `referenceTargetOf`;
 *  3. the tenant-column resolver, `resolveTenantFieldName`, and the constant
 *     it resolves to, `DEFAULT_TENANT_FIELD` (both, and `isFederatedObject`,
 *     are defined in `@objectstack/core` and re-exported here, so their
 *     definitions are outside this scan and only their readers are in it);
 *  4. every spelling of an injected column's NAME: a string literal, an object
 *     literal key, or a `SystemFieldName` member. The names are not listed
 *     here. They are `injectedSystemColumnDefs` (`@objectstack/spec/data`)
 *     answered for a federated document, the same table the registry spreads.
 *
 * Each use is keyed `<file>#<enclosing function> :: <seam>`, which survives line
 * churn and moves only when the code that reads moves. Every key the scan finds
 * must have a row in {@link READERS}, and every row must still be found. A row
 * whose disposition says the site ASKS a federated predicate is checked against
 * the source: the site's own function calls it, or calls the one same-file
 * helper the row names, which calls it.
 *
 * Why a scan and not a registry the readers call into: a registry only lists
 * the readers that remembered to register, which is the population that was
 * never the problem. The failures in this family were readers that did not
 * know the question existed. A scan finds them by the seam they cannot avoid.
 *
 * What it cannot see, stated rather than implied: a reader that reaches an
 * injected column through none of these seams, such as a column name built
 * from a template or read out of a field map without a carrier arbiter. Such a
 * reader is also one no other check in this package can find, and it adds no
 * hole this file pretends to close.
 *
 * ## The dispositions
 *
 * Closed, in {@link Disposition}. Only the first three say what the site does
 * on a federated object by asking a predicate, and they are the ones checked
 * against the source. The rest say why the seam is not a storage read of a
 * federated object's injected column at all, and their `why` is the claim a
 * reviewer checks.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import ts from 'typescript';
import { injectedSystemColumnDefs, ObjectSchema } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';

type Disposition =
  /** Asks `isFederatedUnprovisionedInjectedColumn` and does not read the column on a federated object. */
  | 'skips'
  /** Asks `isFederatedObject` and issues no injected-column predicate against a federated object. */
  | 'exempt'
  /** Asks the provenance (`unprovisionedInjectedColumns`) and leaves unprovisioned columns out. */
  | 'excludes'
  /** A column VALUE read off a row in hand selects the TARGET object's rows by id. */
  | 'target-by-id'
  /** Reads the column's value off a row already in hand. No storage read. */
  | 'row-value'
  /** Lowers, validates or evaluates a predicate the caller or the author wrote. */
  | 'caller-predicate'
  /** Reads a relation an author's own declaration names (and infers from it). */
  | 'author-declared'
  /** The column is the declared lifecycle policy's own subject, not a partition of it. */
  | 'policy-subject'
  /** Stamps the column onto a record the caller writes. */
  | 'writer'
  /** Names the column without reading any row: a vocabulary, an injection, a sync route, refusal text. */
  | 'not-a-read'
  /** The predicate or resolver itself. */
  | 'definition';

/** The dispositions whose claim is a call in the source, and the calls that satisfy it. */
const ASKS: Partial<Record<Disposition, readonly string[]>> = {
  skips: ['isFederatedUnprovisionedInjectedColumn'],
  exempt: ['isFederatedObject'],
  excludes: ['unprovisionedInjectedColumns', 'resolveInjectedColumnProvenance'],
};

interface Row {
  disposition: Disposition;
  why: string;
  /** For an ASKS disposition: the same-file function the site calls, which asks (across {@link ENGINE_SPLIT_FILES} for the engine). */
  via?: string;
}

/**
 * engine.ts and the modules split by #30012 (the #29986 codemod)
 * out of it. A method there may keep its signature in engine.ts and its body in
 * one of these, so a {@link Row.via} helper is looked up across the set.
 */
const ENGINE_SPLIT_FILES: ReadonlySet<string> = new Set([
  'engine.ts',
  'engine-actions.ts',
  'engine-cascade-planning.ts',
  'engine-compatibility-section.ts',
  'engine-defaults-and-autonumbers.ts',
  'engine-delete-and-aggregate.ts',
  'engine-find.ts',
  'engine-hooks-and-functions.ts',
  'engine-insert.ts',
  'engine-middleware-and-context.ts',
  'engine-migration-state.ts',
  'engine-references-and-master-detail.ts',
  'engine-registration.ts',
  'engine-secrets-and-routing.ts',
  'engine-security-resolvers.ts',
  'engine-summaries-and-expansion.ts',
  'engine-top-level.ts',
  'engine-transactions-section.ts',
]);

/** The calls that are seams by name. */
const SEAM_CALLS = new Set([
  'isFederatedObject',
  'isFederatedUnprovisionedInjectedColumn',
  'resolveInjectedColumnProvenance',
  'unprovisionedInjectedColumns',
  'platformProvisionsStorage',
  'referenceCarrierOf',
  'referenceTargetOf',
  'resolveTenantFieldName',
  'summaryRelationOf',
]);

const VOCABULARY = 'names the column in a name vocabulary; it reads no row';
const SYNC_ROUTE = 'routes a federated object to the DDL-free binding; it reads no row';
const PLATFORM_ROW = 'stamps a row of a platform table the engine itself writes';
const UNNAMED_ROLL_UP =
  "infers the foreign key of a roll-up an author declared with no relationshipField, from the child's links to the " +
  'parent. It answers an injected anchor only for a roll-up on sys_organization, sys_business_unit or sys_user over ' +
  'a child with no link of its own to it, which the publish check warns about';
const VALIDATION_RULE = "a validation rule's own relation path, which the author wrote";
const VALIDATION_FORMULA = "a validation rule's or a formula field's own relation path, which the author wrote";

const READERS: Record<string, Row> = {
  // ── The readers this family fixed, and the one decision they ask ─────────
  'engine-cascade-planning.ts#cascadeRelationBehavior :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the dependents probe never filters a federated object on a column it does not provision (both phases of the cascade read relations here)',
  },
  'engine-cascade-planning.ts#planCascadeAtomicity :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: "the participant test is the scan's own, so the plan and the scan agree",
  },
  // [#29253] Both readers above find a relation's target through this one
  // helper; each asks the skip itself, after the reference match (the two
  // `isFederatedUnprovisionedInjectedColumn()` rows above).
  'engine-top-level.ts#deleteWalkTargetOf :: referenceCarrierOf()': {
    disposition: 'not-a-read',
    why: 'answers the object a delete-walk relation names, from the field declaration; its callers cascadeRelationBehavior and planCascadeAtomicity skip after the reference match; it reads no row',
  },
  'engine-top-level.ts#deleteWalkTargetOf :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: "answers sys_user, the target a user field's type fixes, for the same two callers; it reads no row",
  },
  // [#24948] The organization-delete refusal reads the tenant column of every
  // relation the cascade follows into `sys_organization`.
  'engine-cascade-planning.ts#organizationOwnedRowCounts :: resolveTenantFieldName()': {
    disposition: 'skips',
    via: 'cascadeRelationBehavior',
    why: "counts a tenant column only once the cascade's own relation reading admits it, so a federated object's unprovisioned injected column is never counted",
  },
  // [ADR-0153 D4] The kinds of synced row the refusal names a purge for.
  'engine-cascade-planning.ts#syncedRowKinds :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a purge refuses a federated object, so none is named for it, and its rows are never counted by the provenance columns its remote table does not have',
  },
  // [#46524] The reference check's second look, left out where the caller's read
  // door shows the referenced row in the caller's own organization.
  // [#48252] Which table a delete of the object drops.
  'engine-compatibility-section.ts#objectStorageOf :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: "says the table is the remote's, so a delete of the object never drops it; it reads no row",
  },
  'engine-references-and-master-detail.ts#organizationTheDoorMustShow :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a federated reference target keeps the second look, so its tenant column is never asked for and never judged',
  },
  'engine-references-and-master-detail.ts#organizationTheDoorMustShow :: resolveTenantFieldName()': {
    disposition: 'exempt',
    why: 'asked only after the federated target has been let through to the second look; the column it names is projected, never filtered on',
  },
  // [#46593] A create in an external object that declares `id` required.
  'validation/record-validator.ts#callerOwesId :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'asks whether the object is external before it holds the declared `required` of `id`, the key and never an injected column; it judges the row a create sends and reads no row',
  },
  // [#47219] Which fields a refused company key holds, found by the index name the store states.
  'duplicate-record-error.ts#declaredCompanyKey :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: "answers nothing for an external object, whose indexes the platform does not name; it judges the declarations and reads no row",
  },
  'duplicate-record-error.ts#declaredCompanyKey :: owning_company_id': {
    disposition: 'not-a-read',
    why: "leaves the company out of a declared key's own fields, after an external object has been let go; it reads no row",
  },
  'duplicate-record-error.ts#declaredCompanyKey :: resolveTenantFieldName()': {
    disposition: 'not-a-read',
    why: "builds the index name of a declared key and leaves the organization out of the key's own fields, after an external object has been let go; it reads no row",
  },
  'package-datasource-placement.ts#authoredPackageRoute :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: "says which datasource serves an object of a package created at runtime, and lets an external object go; it reads no row",
  },
  'package-datasource-placement.ts#objectsByDefault :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: "leaves an external object out of those a package's default datasource places; of the others only the key is read, to see whether there is a record",
  },
  // [#46908] A roll-up over an external object is recomputed after every line of a hook's loop.
  'summary-hook-scope.ts#mayRefuseToCompute :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'asks whether an object of the roll-up is external, and then does not defer it; it judges the declarations and reads no row',
  },
  // [ruling 7035627429, option B] The organization delete removes its units.
  'engine-cascade-planning.ts#removeOrganizationUnits :: resolveTenantFieldName()': {
    disposition: 'not-a-read',
    why: "keys an organization's sys_unit rows, a platform table platform-objects owns (ADR-0158 U3), never a federated object's column",
  },
  'engine-cascade-planning.ts#keepsOrganizationReference :: organization_id': {
    disposition: 'not-a-read',
    why: "names the attribution column a tenancy-disabled object keeps through an organization delete; the walk reads its relation through cascadeRelationBehavior; it reads no row",
  },
  'engine-cascade-planning.ts#keepsOrganizationReference :: resolveTenantFieldName()': {
    disposition: 'not-a-read',
    why: 'asks whether the object has a tenant column at all, on a relation the walk already read; it reads no row',
  },
  'engine-cascade-planning.ts#isTenantColumnSetNull :: resolveTenantFieldName()': {
    disposition: 'not-a-read',
    why: "compares a field name with the object's tenant column, on a relation its callers already read through cascadeRelationBehavior; it reads no row",
  },
  'lifecycle/lifecycle-service.ts#tenantWindowsFor :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'a federated object whose organization_id is the injection has no tenant partition',
  },
  'lifecycle/lifecycle-service.ts#tenantWindowsFor :: organization_id': {
    disposition: 'skips',
    why:
      'the column the partition predicates name, asked about before any partition is built; the reap and ' +
      'archive passes name only the column this decision returns (#15207), so they hold no seam of their own',
  },
  'lifecycle/lifecycle-service.ts#tenantWindowsFor :: resolveInjectedColumnProvenance()': {
    disposition: 'skips',
    why:
      "an object with no organization_id at all (provenance 'absent': no injection, no declaration), " +
      'federated or local, has no tenant partition either',
  },

  // ── Readers that already asked whether the object is federated ──────────
  'engine-driver-options.ts#buildDriverOptions :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'the organization wall a read carries is withheld from a federated object',
  },
  'engine-driver-options.ts#buildDriverOptions :: resolveTenantFieldName()': {
    disposition: 'exempt',
    why: 'resolves the wall column only after the federated exemption',
  },
  'engine-driver-options.ts#withRecordedWallOnUnscopedRead :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: "selects the reads whose driver is handed no tenant scope, so the recorded wall's own filter goes on their final query; it reads no row",
  },
  'engine-driver-options.ts#withRecordedWallOnUnscopedRead :: organization_id': {
    disposition: 'author-declared',
    why:
      "re-applies the organization wall's own filter, which names organization_id on a federated object only where the object " +
      'declares its organization scope (ADR-0015 §10): an undeclared scope is denied, and a denied read is answered before this',
  },
  'engine-driver-options.ts#isDriverTenantScopedSchema :: isFederatedObject()': {
    disposition: 'exempt',
    why: "the tenancy class a read's driver options follow: a federated object is handed no organization wall; it reads no row",
  },
  'relation-semi-join.ts#relationSemiJoinServes :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a federated related object keeps the id read, so no subquery is compiled against it; it reads no row',
  },
  // The relation group join: a federated base object declines (its caller
  // keeps the FK-expand), and a federated related object declines through
  // `relationSemiJoinServes`, so no join is compiled against either.
  'relation-group-join.ts#relationGroupRegistryDecline :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a federated base object declines the join, so no statement is compiled against it; it reads no row',
  },
  'relation-group-join.ts#relationGroupRegistryDecline :: referenceTargetOf()': {
    disposition: 'exempt',
    why: 'names the related object only to judge the join beside the federated test; it reads no row',
  },
  // [ADR-0162 D4] The closed-state lock's line probe: a federated master
  // declines the composed semi-join, and the lock reads the matched lines
  // and their masters by id instead, so no subquery runs against it.
  'closed-state-lock.ts#lineProbeServes :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a federated master declines the line probe, so no subquery is compiled against it; it reads no row',
  },
  // [#45182] The references of a multi-row insert, read in batches.
  'reference-check-batch.ts#readBatches :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a federated target is not read in a batch, so each reference to it is asked by the single check; it reads no row',
  },
  // [latest per group] A federated object refuses the one-row-per-group read
  // before anything is read, so no window is compiled against its remote table.
  'latest-per.ts#latestPerRegistryRefusal :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a federated object refuses the latest-per read before anything is read; it reads no row',
  },
  // [#24197] The one-hop loader moved out of `resolvePredicateRelated` so
  // validation predicates and formula fields share it; a formula's hop is read
  // as the caller outright, so its federated answer is the caller's own read.
  'engine-master-detail-related.ts#resolveOneHopRelated :: isFederatedObject()': {
    disposition: 'exempt',
    why: "a federated related object is read through the caller's own read, never through a wall",
  },
  'engine-master-detail-related.ts#resolveOneHopRelated :: referenceTargetOf()': {
    disposition: 'exempt',
    why: 'reads the related object by id; a federated one is routed through the caller',
  },
  'engine-master-detail-related.ts#resolveOneHopRelated :: resolveTenantFieldName()': {
    disposition: 'exempt',
    why: 'decides the routing beside the federated test, on the related object, never as a filter',
  },
  // [#24410] The formula read names each reference's target to judge, per
  // formula, the related fields that target does not declare.
  'engine-security-resolvers.ts#resolveFormulaRelated :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "judges a formula's own hop against the target's declared field map; no row is read here",
  },
  // [#24468] The predicate read names each reference's target to judge, per
  // validation rule, the related fields that target does not declare.
  'engine-master-detail-related.ts#resolvePredicateRelated :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "judges a validation rule's own hop against the target's declared field map; no row is read here",
  },
  'engine-middleware-and-context.ts#resolveSystemInsertOrganization :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a system insert into a federated object is never stamped with an organization',
  },
  'engine-middleware-and-context.ts#resolveSystemInsertOrganization :: resolveTenantFieldName()': {
    disposition: 'exempt',
    why: 'resolves the stamp column only after the federated exemption',
  },

  // ── Readers that read the provenance directly ───────────────────────────
  'integrity/dangling-reference-audit.ts#auditableReferenceFields :: referenceTargetOf()': {
    disposition: 'excludes',
    why: 'the audit never counts an unprovisioned injected lookup as a reference',
  },
  'integrity/dangling-reference-audit.ts#auditableReferenceFields :: unprovisionedInjectedColumns()': {
    disposition: 'excludes',
    why: 'the provenance the exclusion reads',
  },
  'integrity/dangling-reference-audit.ts#organizationFieldOf :: resolveTenantFieldName()': {
    disposition: 'excludes',
    why: 'the audit partitions by organization only on a provisioned tenant column',
  },
  'integrity/dangling-reference-audit.ts#organizationFieldOf :: unprovisionedInjectedColumns()': {
    disposition: 'excludes',
    why: 'the provenance the exclusion reads',
  },
  'declared-read-columns.ts#selectedStoredColumns :: unprovisionedInjectedColumns()': {
    disposition: 'excludes',
    why: 'a read never answers an unprovisioned injected column as null: no storage stands behind it',
  },
  'declared-read-columns.ts#selectedStoredColumns :: isFederatedObject()': {
    disposition: 'excludes',
    why: 'a read never answers a platform timestamp a federated object does not declare as null: the platform builds no table for it',
  },
  'declared-fields.ts#insertRowBlanks :: isFederatedObject()': {
    disposition: 'exempt',
    why: "a stored expression on a federated insert reads no column as blank: the table and its column defaults are the remote's",
  },
  'declared-fields.ts#insertRowBlanks :: resolveTenantFieldName()': {
    disposition: 'exempt',
    why: 'names the tenant column to leave it out of the blanks, on rows in hand, and answers none before that on a federated object',
  },

  // ── Seams that are not a storage read of a federated object's column ─────
  'engine-referential-integrity.ts#referencesTheCallerNames :: referenceTargetOf()': {
    disposition: 'target-by-id',
    why: "the id a caller wrote into a reference field is looked up on the TARGET object",
  },
  'engine-summaries-and-expansion.ts#expandRelatedRecords :: referenceTargetOf()': {
    disposition: 'target-by-id',
    why: 'the ids read off the rows in hand load the TARGET rows; a federated row carries none',
  },
  'engine-summaries-and-expansion.ts#referencesLeadBack :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'asks whether the references of the parent objects of a recompute lead back to one of them, by declared fields; it reads no row',
  },
  'credential-evaluation-guard.ts#judge :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "names the object an expand entry the caller wrote is judged against, by its declared fields; it reads no row",
  },
  'internal-field-evaluation-guard.ts#judgeExpand :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "names the object an expand entry the caller wrote is judged against, by its declared fields; it reads no row",
  },
  'record-title.ts#resolveRelatedTitleTarget :: referenceTargetOf()': {
    disposition: 'target-by-id',
    why: "resolves which object a related record's title is read from",
  },
  'engine-realtime-publish.ts#eventOrganizationId :: resolveTenantFieldName()': {
    disposition: 'row-value',
    why: 'reads the tenant column off the written row; a federated row has none, so the event omits it',
  },
  'engine-realtime-publish.ts#eventOwningCompanyId :: owning_company_id': {
    disposition: 'row-value',
    why: 'reads the company off the written row where the object carries one (`carriesOwningCompany`); a federated object carries none, so the event omits it',
  },
  'engine-realtime-publish.ts#soleInstallOrganizationId :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'a bulk event of a federated object names no organization of this install: the rows are the remote\'s; it reads no row',
  },
  'engine-realtime-publish.ts#soleInstallOrganizationId :: resolveTenantFieldName()': {
    disposition: 'exempt',
    why: 'asks whether the object is scoped to an organization at all, after the federated test has returned; it reads no row',
  },
  // [#30237] A recycle-bin entry belongs to the organization of the record it holds.
  'recycle-bin/capture.ts#organizationOf :: resolveTenantFieldName()': {
    disposition: 'row-value',
    why: "reads the tenant column off the snapshotted root row; a federated row has none, so the entry takes the deleting context's organization",
  },
  // [#40588] The delete of a record the person owns (`allowDeleteOwn`): its owner is compared twice more.
  'own-delete-set-judge.ts#<module> :: owner_id': {
    disposition: 'row-value',
    why: 'reads the owner off the snapshotted root row and compares it with the owner the delete was admitted on; a row without one refuses the delete',
  },
  'engine-delete-and-aggregate.ts#delete :: owner_id': {
    disposition: 'row-value',
    why: 'names the owner the security middleware read off the stored row and admitted the delete on, in the statement that removes that row; it admits no delete where the owner column of a federated object is unprovisioned (`isOwnerAnchorUnprovable`), so the statement never names such a column',
  },
  // [#42991] An empty removes and counts its entries one organization at a time.
  'recycle-bin/purge.ts#emptyRecycleBin :: resolveTenantFieldName()': {
    disposition: 'row-value',
    why: "groups and filters the recycle bin's own entries by their tenant column, rows of a platform table the engine provisions, never of the federated object the entries came from",
  },
  // [#42681] A purge says which organization the entry it removes belongs to, so the audit row lands there.
  'recycle-bin/purge.ts#purgeRecycleBinEntry :: resolveTenantFieldName()': {
    disposition: 'row-value',
    why: "reads the tenant column off the recycle bin's own entry, a row of a platform table the engine provisions, never of the federated object the entry came from",
  },
  // [#30237] A restore's unique probe scopes a per-organization value to the snapshotted row's own organization.
  'recycle-bin/restore.ts#judgeRestore :: resolveTenantFieldName()': {
    disposition: 'row-value',
    why: 'reads the tenant column off the snapshotted row to scope the unique probe; a federated row has none, so the probe matches the value alone',
  },
  // [#47088] A restore empties an optional link whose record is gone, never the organization column.
  'recycle-bin/restore-gone-references.ts#emptyGoneReferences :: resolveTenantFieldName()': {
    disposition: 'not-a-read',
    why: 'names the tenant column in order to pass it by; no value of it is read, on a federated object either',
  },
  // [ADR-0120, note of 2026-12-27] …and a per-company value to the row's own company.
  'recycle-bin/restore.ts#<module> :: owning_company_id': {
    disposition: 'row-value',
    why: "reads the mark off the snapshotted row for a `unique: 'company'` field, which the spec refuses on a federated object; the probe then asks a column the object has",
  },
  'relation-filter-lowering.ts#admitRelationCondition :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "lowers a relation condition the caller wrote; it names an injected column only when the caller did",
  },
  'validation/rule-validator.ts#addReferenceTraversals :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: VALIDATION_FORMULA,
  },
  'validation/rule-validator.ts#referenceTraversalConflicts :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: VALIDATION_FORMULA,
  },
  'validation/rule-validator.ts#readsAnOwnColumnItLacks :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: VALIDATION_RULE,
  },
  'validation/rule-validator.ts#referentialClearRefusal :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: VALIDATION_RULE,
  },
  'validation/rule-validator.ts#resolveTraversalScope :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: VALIDATION_RULE,
  },
  'validation/rule-validator.ts#referenceReadThrough :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: VALIDATION_RULE,
  },
  // [#33795] A batch scope keeps a roll-up a rule reads out of the deferral;
  // the test names the object a rule's one hop reaches, from the declaration.
  'summary-rule-reads.ts#summaryFieldsReadByRules :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "names the object a validation rule's own one-hop relation path reaches, to judge whether it reads a summary field; it reads no row",
  },
  'summary-rule-reads.ts#keysReadFrom :: referenceTargetOf()': {
    disposition: 'caller-predicate',
    why: "names the object a computed field's own one-hop expression reaches, to judge whether a rule reads a summary through it; it reads no row",
  },
  // [#44309] Which roll-ups an update can move, judged on the payload's names.
  'summary-batch-accumulation.ts#summaryKeysMoved :: isFederatedObject()': {
    disposition: 'exempt',
    why: 'an update of a federated object recomputes every roll-up over it: its database may compute a column no payload names',
  },
  'summary-batch-accumulation.ts#<module> :: updated_at': { disposition: 'not-a-read', why: VOCABULARY },
  // [#44353] The stamps a recompute writes, held against what a grant depends on.
  'summary-batch-current-reads.ts#<module> :: updated_at': { disposition: 'not-a-read', why: VOCABULARY },
  'summary-batch-current-reads.ts#<module> :: updated_by': { disposition: 'not-a-read', why: VOCABULARY },
  'engine-summaries-and-expansion.ts#buildSummaryIndex :: summaryRelationOf()': {
    disposition: 'author-declared',
    why: UNNAMED_ROLL_UP,
  },
  'summary-read-guard.ts#summaryReadRefusal :: summaryRelationOf()': {
    disposition: 'author-declared',
    why: UNNAMED_ROLL_UP,
  },
  'record-currency-aggregate-door.ts#rollupRelationOf :: summaryRelationOf()': {
    disposition: 'author-declared',
    why: UNNAMED_ROLL_UP,
  },
  'lifecycle/lifecycle-service.ts#reapObject :: created_at': {
    disposition: 'policy-subject',
    why:
      'the age a declared retention reaps by. On a federated object the registry injects it, so a remote ' +
      "without it refuses the filter and the sweep reports the object in its errors, loudly, every sweep",
  },
  'lifecycle/lifecycle-service.ts#archiveObject :: created_at': {
    disposition: 'policy-subject',
    why: "the age a declared archive selects by (when no ttl names another column), and the cold store's keep prune",
  },
  'plugin.ts#registerAuditHooks :: created_by': {
    disposition: 'writer',
    why: 'stamps the acting user onto a record the caller writes, where the object has the column (`isStampableColumn`); it reads nothing',
  },
  'plugin.ts#registerAuditHooks :: updated_by': {
    disposition: 'writer',
    why: 'stamps the acting user onto a record the caller writes, where the object has the column (`isStampableColumn`); it reads nothing',
  },
  'plugin.ts#registerAuditHooks :: created_at': {
    disposition: 'writer',
    why: 'stamps the write instant onto a record the caller writes, where the object has the column (`isStampableColumn`); it reads nothing',
  },
  'plugin.ts#registerAuditHooks :: updated_at': {
    disposition: 'writer',
    why: 'stamps the write instant onto a record the caller writes, where the object has the column (`isStampableColumn`); it reads nothing',
  },
  'engine-referential-integrity.ts#suppliedOwningCompanyKeptOnCreate :: owning_company_id': {
    disposition: 'row-value',
    why: 'compares the value on the row in hand with the one the caller sent, and only where `carriesOwningCompany` answers, which is never on a federated object',
  },
  'engine-top-level.ts#insertStaticReadonlySubject :: owning_company_id': {
    disposition: 'not-a-read',
    why: 'leaves the column out of the create-side read-only strip where `carriesOwningCompany` answers, which is never on a federated object',
  },
  'owning-company-declaration.ts#<module> :: owning_company_id': {
    disposition: 'not-a-read',
    why: 'names the column the injection writes and whose own declaration is refused; reads the definition, no row',
  },
  'owning-company-declaration.ts#currentOwningCompanyColumn :: platformProvisionsStorage()': {
    disposition: 'not-a-read',
    why: 'gives the platform column definition of a schema in hand, and none on a federated object',
  },
  'owning-company-declaration.ts#writesCompany :: platformProvisionsStorage()': {
    disposition: 'not-a-read',
    why: "asks of a schema in hand whether an extension's field of the name is dropped and its lookups are listed; neither on a federated object, whose columns are the remote's",
  },
  'first-owner-company.ts#<module> :: owning_company_id': {
    disposition: 'writer',
    why: 'writes the company of a record that has none beside the owner an update gives it, only where `carriesOwningCompany` answers, which is never on a federated object',
  },
  'first-owner-company.ts#<module> :: owner_id': {
    disposition: 'row-value',
    why: 'compares the owner the update writes with the one on the row in hand, on the same condition; never a federated object',
  },
  'first-owner-company.ts#waiting :: organization_id': {
    disposition: 'row-value',
    why: 'the organization of the row in hand, whose units answer for it; on the same condition, never a federated object',
  },
  'owning-company-backfill.ts#<module> :: owning_company_id': {
    disposition: 'writer',
    why: 'fills the company of stored records, only on the objects where `carriesOwningCompany` answers, which a federated one is not; it reads the same objects for their empty records',
  },
  'owning-company-backfill.ts#<module> :: owner_id': {
    disposition: 'row-value',
    why: 'the owner is read on the walked objects only, the ones where `carriesOwningCompany` answers; never a federated one',
  },
  'owning-company-backfill.ts#<module> :: organization_id': {
    disposition: 'not-a-read',
    why: 'scopes the walk of those same objects, and the read of `sys_business_unit`, a platform object; never a federated one',
  },
  'owning-company-backfill.ts#<module> :: created_at': {
    disposition: 'row-value',
    why: 'the age of a record of those same objects, read where the object has the field; never a federated one',
  },
  'owning-company-backfill.ts#<module> :: updated_at': {
    disposition: 'row-value',
    why: 'read and written back unchanged on those same objects, where the object has the field; never a federated one',
  },
  'hook-run-as.ts#recordFiringHook :: owning_company_id': {
    disposition: 'row-value',
    why: 'the company on the pre-image of the delete in hand; the stamp asks it only for an object that carries the mark',
  },
  // [#48372] The person a write hands the record to, and the organization they are asked in.
  'owner-object-read-check.ts#namesAnotherOwner :: owner_id': {
    disposition: 'row-value',
    why: 'the owner on the payload of the write, compared with the one the caller sent; no row is read',
  },
  'owner-object-read-check.ts#organizationsOfOwnedRows :: organization_id': {
    disposition: 'row-value',
    why: "the organization on the payload or the stored row in hand, for a federated row (which carries none) the caller's",
  },
  'owning-company-default.ts#<module> :: owning_company_id': {
    disposition: 'row-value',
    why: 'the company `stampOwningCompanies` put on a copy in hand, or the one a candidate row names for it to judge; the copy is never stored',
  },
  'owning-company-default.ts#defaultOwningCompany :: organization_id': {
    disposition: 'row-value',
    why: 'the organization on the values a form holds',
  },
  'owning-company-default.ts#defaultOwningCompany :: owner_id': {
    disposition: 'row-value',
    why: 'the owner on the values a form holds',
  },
  'owning-company-default.ts#defaultOwningCompany :: referenceTargetOf()': {
    disposition: 'author-declared',
    why: "the target of a lookup the object's own `owningCompany.inheritFrom` names, or of its one master; only the record's `id` is read",
  },
  'owning-company-default.ts#owningCompanyTargets :: organization_id': {
    disposition: 'not-a-read',
    why: 'scopes the read of `sys_business_unit`, a platform object, to the organization of the write; never a federated object',
  },
  'owning-company-of-new-rows.ts#owningCompaniesOfNewRows :: organization_id': {
    disposition: 'row-value',
    why: 'the organization on the previewed row in hand; asked only where `carriesOwningCompany` answers, so never for a federated object',
  },
  'owning-company-of-new-rows.ts#owningCompaniesOfNewRows :: owning_company_id': {
    disposition: 'row-value',
    why: 'the company `stampOwningCompanies` put on a preview row in hand; the row is never stored',
  },
  'owning-company-stamp.ts#<module> :: owning_company_id': {
    disposition: 'writer',
    why: 'stamps the company onto a record the caller writes, only where `carriesOwningCompany` answers; a source, a master or the record an automation runs for is read for its mark on the same condition, so a federated one is not',
  },
  'owning-company-stamp.ts#carriesOwningCompany :: resolveInjectedColumnProvenance()': {
    disposition: 'excludes',
    why: "the condition of every read and write of the mark: `injected-provisioned`, which a federated object's column is not",
  },
  'owning-company-stamp.ts#derive :: owner_id': {
    disposition: 'row-value',
    why: 'the owner on the new row in hand',
  },
  'owning-company-stamp.ts#judgeNamedOwningCompany :: organization_id': {
    disposition: 'row-value',
    why: 'the organization on the previewed row in hand',
  },
  'owning-company-stamp.ts#assertOwningCompanyOnUpdate :: organization_id': {
    disposition: 'row-value',
    why: 'the organization on the stored rows the update has already read',
  },
  'owning-company-stamp.ts#sourcesOf :: referenceTargetOf()': {
    disposition: 'author-declared',
    why: "the target of a lookup the object's own `owningCompany.inheritFrom` names",
  },
  'owning-company-stamp.ts#unitScope :: organization_id': {
    disposition: 'not-a-read',
    why: 'scopes the read of `sys_business_unit`, a platform object, to the organization of the write; never a federated object',
  },
  'seed-owner-fill.ts#fillSeedOwner :: owner_id': {
    disposition: 'writer',
    why: "stamps a sample row a package's own seed load inserts, after returning on a federated (`external`) object; it reads nothing",
  },
  'seed-owner-fill.ts#fillSeedOwner :: created_by': {
    disposition: 'writer',
    why: "stamps a sample row a package's own seed load inserts, after returning on a federated (`external`) object; it reads nothing",
  },
  'seed-owner-fill.ts#fillSeedOwner :: organization_id': {
    disposition: 'row-value',
    why: 'the wall: the organization of the row in hand, not a storage read',
  },
  'plugin.ts#registerAuditHooks :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: '[#42787] picks which timestamps a write may stamp: a table the platform makes has both, a federated one is asked per column; it reads no row',
  },
  'engine-compatibility-api.ts#applyPublishedColumnChanges :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: "[#32590] leaves a federated object's columns to the remote that owns its schema; it reads no row",
  },
  'engine-compatibility-api.ts#syncObjectSchema :: isFederatedObject()': { disposition: 'not-a-read', why: SYNC_ROUTE },
  'engine-compatibility-api.ts#syncSchemas :: isFederatedObject()': { disposition: 'not-a-read', why: SYNC_ROUTE },
  'engine-secret-internal-fields.ts#encryptSecretFields :: created_at': { disposition: 'not-a-read', why: PLATFORM_ROW },
  // [ADR-0158 U7 R2] The base quantity recompute picks its columns in `resolveRun`, and the walk uses only those.
  'base-quantity-recompute.ts#resolveRun :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the recompute never selects an injected column a federated object does not provision',
  },
  'base-quantity-recompute.ts#resolveRun :: organization_id': {
    disposition: 'skips',
    why: 'leaves the column out of the read on a federated object, and refuses a run limited to one organization there',
  },
  'base-quantity-recompute.ts#resolveRun :: updated_at': {
    disposition: 'skips',
    why: 'leaves the stamp out of the read on a federated object',
  },
  'base-quantity-recompute.ts#recomputeBaseQuantities :: organization_id': {
    disposition: 'skips',
    via: 'resolveRun',
    why: 'filters the walk only for a run limited to one organization, which resolveRun refuses where the column is not stored',
  },
  'base-quantity-recompute.ts#recomputeBaseQuantities :: updated_at': {
    disposition: 'skips',
    via: 'resolveRun',
    why: 'keeps the stamp of a row it writes only when resolveRun put the column in the read',
  },
  'held-unique-indexes.ts#<module> :: organization_id': {
    disposition: 'not-a-read',
    why: "names the column in a statement over the database's own catalog, about tables this boot's schema sync alters; a federated object is never in that sync, and no row is read",
  },
  'home-amount-projection.ts#namedAmountOf :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the read of a record whose rate is taken over never selects an injected column a federated object does not provision',
  },
  'home-amount-projection.ts#namedAmountOf :: organization_id': {
    disposition: 'skips',
    why: 'the taken-over rate is refused across organizations, and the column is left out of the read on a federated object',
  },
  'home-amount-recompute.ts#recomputeHomeAmounts :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the recompute never selects an injected column a federated object does not provision',
  },
  'home-amount-recompute.ts#recomputeHomeAmounts :: organization_id': {
    disposition: 'skips',
    why: 'the recompute reads the organization a write converts a row under, and leaves the column out of its read on a federated object',
  },
  'home-amount-recompute.ts#recomputeHomeAmounts :: updated_at': {
    disposition: 'skips',
    why: 'the recompute reads the stamp its apply keeps, and leaves the column out of its read (and its write) on a federated object',
  },
  'record-currency-backfill.ts#resolveScope :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the code backfill never selects an injected column a federated object does not provision',
  },
  'record-currency-backfill.ts#resolveScope :: organization_id': {
    disposition: 'skips',
    why: 'the code backfill reads the organization it counts and scopes a row by, and leaves the column out of its read on a federated object',
  },
  // [ADR-0158 U7 R1] The unit code backfill scopes its walk exactly as its currency twin does.
  'unit-code-backfill.ts#resolveScope :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the unit code backfill never selects an injected column a federated object does not provision',
  },
  'unit-code-backfill.ts#resolveScope :: organization_id': {
    disposition: 'skips',
    why: 'the unit code backfill reads the organization it counts, scopes a row by and judges its unit codes in, and leaves the column out of its read on a federated object',
  },
  'stored-expression-backfill.ts#backfillStoredExpressions :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the backfill never sends an injected column a federated object does not provision',
  },
  'stored-expression-backfill.ts#backfillStoredExpressions :: updated_at': {
    disposition: 'skips',
    why: 'the backfill keeps the stamp of the row it writes, and sends none on a federated object',
  },
  // [#32527] The write keeps the stamp its caller hands it, and is conditional on it; the caller
  // (`backfillStoredExpressions`, the row above) asks the federated predicate and hands a federated
  // object's row no stamp, so the write then names no `updated_at` and issues no predicate on it.
  'stored-expression-backfill.ts#writeUnlessMovedSince :: updated_at': {
    disposition: 'writer',
    why: 'keeps the stamp the backfill read on the row it writes, conditional on it; handed none on a federated object, it names no updated_at',
  },
  'engine-migration-state.ts#recordObservedDeviation :: updated_at': { disposition: 'not-a-read', why: PLATFORM_ROW },
  'engine-migration-state.ts#retractCreationAttestation :: updated_at': { disposition: 'not-a-read', why: PLATFORM_ROW },
  'plugin.ts#acquireBootSchemaMigrationLock :: isFederatedObject()': { disposition: 'not-a-read', why: SYNC_ROUTE },
  'plugin.ts#reconcileFederatedBindings :: isFederatedObject()': { disposition: 'not-a-read', why: SYNC_ROUTE },
  'plugin.ts#registerSchemasWithoutDdl :: isFederatedObject()': { disposition: 'not-a-read', why: SYNC_ROUTE },
  'plugin.ts#syncRegisteredSchemas :: isFederatedObject()': { disposition: 'not-a-read', why: SYNC_ROUTE },
  'search-companion.ts#isDdlManaged :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'declines to declare the __search companion column on an object the sync seam issues no DDL for; it reads no row',
  },
  // The update stamps an all-dropped update leaves unwritten: a set of payload KEYS, judged
  // against the payload in hand, never a column read.
  'engine-update-payload-id.ts#isFederatedNumberKeyed :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'keeps the row address out of the SET payload of an external table, and writes nothing when only the address is left; it reads and names no injected column',
  },
  'exact-key-comparand.ts#mayBeKeyedByNumber :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'asks whether the remote key may be a number where the object declares no id; it reads and names no injected column',
  },
  'held-read.ts#holdRecords :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'refuses to hold records of a remote table, which no transaction covers; it reads and names no injected column',
  },
  'predicate-write-rows.ts#reachOf :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'leaves the condition of a write alone on a remote table; it reads and names no injected column',
  },
  'predicate-write-rows.ts#writeMatchedRows :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'keeps the locked read of the ids off a remote table; it reads and names no injected column',
  },
  'reference-row-lock.ts#readBeforeDelete :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'keeps the lock off a remote table before a delete looks for dependants; it reads and names no injected column',
  },
  'reference-row-lock.ts#namedReferences :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'holds nothing for a write to a remote table; it reads and names no injected column',
  },
  'reference-row-lock.ts#holdOf :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'keeps the lock off a remote table that a link names; it reads and names no injected column',
  },
  'reference-row-lock.ts#missingReferences :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'names the target in the refusal of a link whose record is gone; it reads no row',
  },
  'stored-expression-fresh-row.ts#onFreshRow :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'keeps the lock off a remote table when a row is read again; it reads and names no injected column',
  },
  'engine-delete-and-aggregate.ts#delete :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'says whether the rows a delete walks from are held, so their links are not read again; it reads and names no injected column',
  },
  'summary-moved-parent.ts#writeNotingParents :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'keeps the lock off a remote table when the parents of a moved row are read again; it reads and names no injected column',
  },
  'summary-unmoved-parent.ts#proofFor :: isFederatedObject()': {
    disposition: 'not-a-read',
    why: 'has the parent of a roll-up on a remote table written without a locked read first; it reads and names no injected column',
  },
  'number-comparand-declared-type-door.ts#declaredFactsOf :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'asks how the related record is keyed, to judge the comparand the caller wrote; it reads no row and names no column of its own',
  },
  'engine-update-each.ts#isReferenceTo :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'asks whether a field refers to its own object, to decide if the entries of an updateEach run one by one; it reads no row',
  },
  'engine-update-each.ts#readsRelated :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'asks whether a condition the caller wrote reads a referenced record, for the same decision; it reads no row',
  },
  'engine-update.ts#update :: owning_company_id': {
    disposition: 'row-value',
    why: 'asks whether the row in hand has no company, and counts only with `companyItMayWrite`, which answers nothing on a federated object',
  },
  'engine-update.ts#withoutOwningCompanyColumn :: owning_company_id': {
    disposition: 'not-a-read',
    why: 'leaves the column out of the update-side read-only strip for a move, where `carriesOwningCompany` answers, which is never on a federated object',
  },
  'engine-update.ts#<module> :: updated_at': { disposition: 'not-a-read', why: VOCABULARY },
  'engine-update.ts#<module> :: updated_by': { disposition: 'not-a-read', why: VOCABULARY },
  'declared-read-columns.ts#<module> :: created_at': { disposition: 'not-a-read', why: VOCABULARY },
  'declared-read-columns.ts#<module> :: updated_at': { disposition: 'not-a-read', why: VOCABULARY },
  'having-filter.ts#declaredReferenceNames :: created_at': { disposition: 'not-a-read', why: VOCABULARY },
  'having-filter.ts#declaredReferenceNames :: updated_at': { disposition: 'not-a-read', why: VOCABULARY },
  'no-operator-object-door.ts#<module> :: created_at': { disposition: 'not-a-read', why: VOCABULARY },
  'no-operator-object-door.ts#<module> :: updated_at': { disposition: 'not-a-read', why: VOCABULARY },
  'util.ts#convertIntrospectedSchemaToObjects :: created_at': {
    disposition: 'not-a-read',
    why: "drafts objects from a datasource's introspected tables, skipping the platform's own columns",
  },
  'util.ts#convertIntrospectedSchemaToObjects :: updated_at': {
    disposition: 'not-a-read',
    why: "drafts objects from a datasource's introspected tables, skipping the platform's own columns",
  },
  'no-operator-object-door.ts#relationWords :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'names the related object in refusal text',
  },
  'roll-up-refusal.ts#referencedBy :: referenceTargetOf()': {
    disposition: 'not-a-read',
    why: 'asks which object a written relationshipField refers to, when a declaration is judged; it reads no row',
  },
  'roll-up-refusal.ts#rollUpRefusal :: summaryRelationOf()': {
    disposition: 'not-a-read',
    why: 'asks which reference the engine would read through where none is written, when a declaration is judged; it reads no row',
  },
  'roll-up-refusal.ts#comparableFieldsOf :: resolveTenantFieldName()': {
    disposition: 'not-a-read',
    why: 'leaves the tenant column out of the columns a filter may compare with one another, when a declaration is judged; it reads no row',
  },
  'registry.ts#<module> :: organization_id': {
    disposition: 'not-a-read',
    why: 'the tenant index the registry declares on a provisioned tenant column',
  },
  // [ADR-0153 D4] The provenance index's leading column.
  'sync-provenance-index.ts#<module> :: organization_id': {
    disposition: 'not-a-read',
    why: 'leads the provenance index the registry declares on a synced object, a local copy whose columns the platform provisions; it reads no row',
  },
  'registry-top-level.ts#<module> :: queue': {
    disposition: 'not-a-read',
    why: 'the name the injection writes the ADR-0142 D3 ownership-queue column under',
  },
  'assignment-rules.ts#<module> :: owner_id': { disposition: 'not-a-read', why: VOCABULARY },
  'namespace-co-owner-names.ts#<module> :: queue': {
    disposition: 'not-a-read',
    why: 'names the `queue` metadata TYPE in the namespace name rule\'s type list (ADR-0150 D2); it reads no row and no column',
  },
  'assignment-rules.ts#<module> :: queue': { disposition: 'not-a-read', why: VOCABULARY },
  'assignment-rules.ts#carriesQueueColumn :: resolveInjectedColumnProvenance()': {
    disposition: 'excludes',
    why: 'an object whose queue column is unprovisioned (federated) evaluates no assignment rule',
  },
  'assignment-rules.ts#emptyColumns :: owning_company_id': {
    disposition: 'not-a-read',
    why: 'names a column a condition may not read as empty, only where `carriesOwningCompany` answers, which is never on a federated object',
  },
  'assignment-rules.ts#leastLoaded :: organization_id': {
    disposition: 'excludes',
    via: 'carriesQueueColumn',
    why: "counts a member's load only on an object whose platform columns have storage behind them",
  },
  'assignment-rules.ts#roundRobin :: organization_id': {
    disposition: 'not-a-read',
    why: 'keys the sys_assignment_cursor row, a platform table the engine itself reads and writes',
  },
  'assignment-rules.ts#authoredRules :: organization_id': {
    disposition: 'not-a-read',
    why: "keys an organization's sys_assignment_rule rows, a platform table plugin-sharing owns",
  },
  'validation/unit-code-membership.ts#organizationUnitRowsOf :: organization_id': {
    disposition: 'not-a-read',
    why: "keys an organization's sys_unit rows, a platform table platform-objects owns (ADR-0158 U3), never a federated object's column",
  },
  'assignment-rules.ts#organizationMemberStanding :: organization_id': {
    disposition: 'not-a-read',
    why: 'keys the sys_member row a user target is a member by, a platform table',
  },
  'assignment-rules.ts#route :: queue': {
    disposition: 'not-a-read',
    why: 'names the queue in a log entry; the row written is the one in hand',
  },
  'assignment-rules.ts#ruleOf :: queue': {
    disposition: 'not-a-read',
    why: "compares an assignment target's kind, not the column; it reads no row",
  },
  'plugin.ts#assertOwnershipQueueServicePresent :: queue': {
    disposition: 'not-a-read',
    why: 'names the metadata type the boot refusal lists; it reads no row',
  },
  'registry-top-level.ts#declaresTenantIndex :: organization_id': {
    disposition: 'not-a-read',
    why: 'reads an index declaration, not a row',
  },
  'registry-platform-global.ts#applyDeploymentTenancy :: organization_id': {
    disposition: 'not-a-read',
    why:
      "drops the platform's own injected definition from a declared object's schema (ADR-0131 D7); " +
      'it reads a definition, never a row',
  },
  'registry-platform-global.ts#setDeploymentPlatformGlobalObjects :: organization_id': {
    disposition: 'not-a-read',
    why:
      'tells an authored organization_id from the injection while re-planning registered schemas ' +
      '(ADR-0131 D7); it reads definitions, never a row',
  },
  // Whether a non-system create's supplied tenant column, which no readonly
  // strip removed, is checked as the caller's reference.
  'engine-referential-integrity.ts#suppliedTenantColumnKeptOnCreate :: resolveInjectedColumnProvenance()': {
    disposition: 'excludes',
    why:
      "judges a supplied organization_id only on the platform's provisioned tenant column; " +
      "a federated object's unprovisioned one stores nothing",
  },
  'engine-referential-integrity.ts#suppliedTenantColumnKeptOnCreate :: organization_id': {
    disposition: 'not-a-read',
    why:
      "asks whether the insert strip's subject holds the column and whether the row keeps the caller's value; " +
      'it reads a schema view and the row in hand, never storage',
  },
  // [#24822] Whether a write's static-`readonly` passes spare the tenant column
  // where the Layer 0 wall's seam declares it judges the write's organization,
  // and the insert's and the update's subjects built from that one answer.
  'engine-top-level.ts#staticReadonlySparesOrganization :: resolveInjectedColumnProvenance()': {
    disposition: 'not-a-read',
    why:
      "asks whether the write's organization_id is the platform's injected column or the author's; " +
      'it reads a registered definition, never storage',
  },
  'engine-top-level.ts#staticReadonlySparesOrganization :: organization_id': {
    disposition: 'not-a-read',
    why:
      "asks whether the insert strip's subject holds the column; it reads a schema view, never storage",
  },
  'engine-top-level.ts#insertStaticReadonlySubject :: organization_id': {
    disposition: 'not-a-read',
    why:
      "leaves the column out of an insert's static-readonly subject where the wall's seam judges it; " +
      'it reads a schema view and the caller row in hand, never storage',
  },
  'engine-top-level.ts#updateStaticReadonlySubject :: organization_id': {
    disposition: 'not-a-read',
    why:
      "leaves the column out of an update's static-readonly schema view where the wall's seam judges it; " +
      'it reads a registered definition and the payload in hand, never storage',
  },
  'tenancy/system-write-organization.ts#buildRefusalMessage :: organization_id': {
    disposition: 'not-a-read',
    why: 'names the column in refusal text',
  },
  // ADR-0157 D2: a calendar or exception update may not change the row's organization.
  'work-calendar-service.ts#refuseOrganizationChange :: organization_id': {
    disposition: 'row-value',
    why:
      'compares the update payload in hand with the stored row the engine passed the hook, and names the column ' +
      'in the refusal; it reads no storage, and its objects, sys_work_calendar and sys_work_calendar_exception, ' +
      'are platform objects, never federated',
  },
  'federated-object.ts#isFederatedUnprovisionedInjectedColumn :: isFederatedObject()': {
    disposition: 'definition',
    why: 'the general predicate',
  },
  'federated-object.ts#isFederatedUnprovisionedInjectedColumn :: resolveInjectedColumnProvenance()': {
    disposition: 'definition',
    why: 'the general predicate reads the registry provenance and names no column',
  },
  'federated-object.ts#isStampableColumn :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'definition',
    why: '[#42787] the write-side question: the general predicate, or a columnMap entry that names the remote column',
  },

  // [#44613] The upgrade plan resolves the references of a seed's match key.
  'package-upgrade-seed-keys.ts#readSeedKeyReferences :: referenceTargetOf()': {
    disposition: 'author-declared',
    why: "answers the target of a relation the seed dataset's own externalId names, from the field declaration; it reads no row",
  },
  'package-upgrade-seed-keys.ts#readTargets :: isFederatedUnprovisionedInjectedColumn()': {
    disposition: 'skips',
    why: 'the plan never reads an injected organization column a federated target does not provision',
  },
  'package-upgrade-seed-keys.ts#readTargets :: resolveTenantFieldName()': {
    disposition: 'skips',
    why: 'the organization column of a target row is read only where the platform provisions it',
  },
};

// ── The scan ─────────────────────────────────────────────────────────────

interface Scan {
  /** Every seam use, keyed `<file>#<site> :: <seam>`. */
  seams: Set<string>;
  /** Every callee name each `<file>#<site>` calls. */
  calls: Map<string, Set<string>>;
  files: string[];
  columns: ReadonlySet<string>;
}

/**
 * The injected column names, read from the spec's own definition table for a
 * federated document: the same table `applySystemFields` spreads, so a column
 * the registry starts injecting tomorrow is scanned for tomorrow.
 */
function injectedColumnNames(): ReadonlySet<string> {
  return new Set(Object.keys(injectedSystemColumnDefs({ name: 'probe', external: { remoteName: 'probe' }, fields: {} })));
}

/**
 * The name a node gives the code inside it when it is a function-like
 * container, or `undefined` when it is not. A node's site is the name of its
 * NEAREST such ancestor, or `<module>` for top-level code. The walk below
 * hands that name down as it descends, so each node's site costs nothing.
 * The first version asked for every node by climbing to the root: O(nodes x
 * depth) over 2.8 MB of source, about 1.5 s a scan and three scans a run.
 * Under the CPU contention a Test Core shard runs at (four suites of three
 * workers on four cores), two of those scans measured past vitest's 5 s
 * default timeout.
 */
function containerName(p: ts.Node, sf: ts.SourceFile): string | undefined {
  if (
    (ts.isMethodDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) &&
    p.name
  ) {
    return p.name.getText(sf);
  }
  if (ts.isConstructorDeclaration(p)) return 'constructor';
  const fnInit = (init: ts.Expression | undefined) => !!init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
  if (ts.isPropertyDeclaration(p) && fnInit(p.initializer)) return p.name.getText(sf);
  if (
    ts.isVariableDeclaration(p) &&
    fnInit(p.initializer) &&
    ts.isVariableDeclarationList(p.parent) &&
    ts.isVariableStatement(p.parent.parent) &&
    ts.isSourceFile(p.parent.parent.parent)
  ) {
    return p.name.getText(sf);
  }
  return undefined;
}

function calleeName(call: ts.CallExpression): string | undefined {
  const c = call.expression;
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return undefined;
}

/** The one scan this file makes: every test reads the same answer. */
let scanned: Scan | undefined;

/**
 * Parsing the package source is the one costly step in this file, so a test
 * that may be the first to call this declares {@link SCAN_BUDGET_MS} rather
 * than borrowing vitest's 5 s default, which is a budget for a unit, not for a
 * parse of the whole package on a shared runner.
 */
const SCAN_BUDGET_MS = 30_000;

function scanObjectqlSources(): Scan {
  if (scanned) return scanned;
  // Located from THIS test file's own path, as `engine-middleware-operation-vocabulary.test.ts`
  // does: the package's build config targets CommonJS, where `import.meta` is TS1470.
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error('vitest reported no testPath, so the reader scan cannot locate src/.');
  const srcDir = dirname(testPath);
  const columns = injectedColumnNames();
  const fieldNameOf = SystemFieldName as unknown as Record<string, string>;

  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (path.endsWith('.ts') && !path.endsWith('.test.ts') && !path.endsWith('.d.ts')) files.push(path);
    }
  };
  walk(srcDir);

  const seams = new Set<string>();
  const calls = new Map<string, Set<string>>();
  for (const file of files) {
    const rel = relative(srcDir, file).split(sep).join('/');
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node, siteName: string): void => {
      const site = `${rel}#${siteName}`;
      if (ts.isCallExpression(n)) {
        const name = calleeName(n);
        if (name) {
          if (!calls.has(site)) calls.set(site, new Set());
          calls.get(site)!.add(name);
          if (SEAM_CALLS.has(name)) seams.add(`${site} :: ${name}()`);
        }
      }
      if (
        (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) &&
        columns.has(n.text) &&
        !ts.isImportDeclaration(n.parent) &&
        !ts.isExportDeclaration(n.parent)
      ) {
        seams.add(`${site} :: ${n.text}`);
      }
      if (ts.isIdentifier(n) && columns.has(n.text) && ts.isPropertyAssignment(n.parent) && n.parent.name === n) {
        seams.add(`${site} :: ${n.text}`);
      }
      if (
        ts.isPropertyAccessExpression(n) &&
        ts.isIdentifier(n.expression) &&
        n.expression.text === 'SystemFieldName' &&
        columns.has(fieldNameOf[n.name.text])
      ) {
        seams.add(`${site} :: ${fieldNameOf[n.name.text]}`);
      }
      if (
        ts.isIdentifier(n) &&
        n.text === 'DEFAULT_TENANT_FIELD' &&
        !ts.isImportSpecifier(n.parent) &&
        !ts.isExportSpecifier(n.parent) &&
        !(ts.isVariableDeclaration(n.parent) && n.parent.name === n)
      ) {
        seams.add(`${site} :: organization_id`);
      }
      const inner = containerName(n, sf) ?? siteName;
      ts.forEachChild(n, (child) => visit(child, inner));
    };
    visit(sf, '<module>');
  }
  scanned = { seams, calls, files: files.map((f) => relative(srcDir, f).split(sep).join('/')), columns };
  return scanned;
}

const siteKeyOf = (seamKey: string): string => seamKey.slice(0, seamKey.indexOf(' :: '));

describe('[#21918] every engine reader of an injected column has a disposition toward a federated object', () => {
  it('scans the population it claims: the whole package source, for the injected columns the spec declares', () => {
    const scan = scanObjectqlSources();
    expect(scan.files).toEqual(
      expect.arrayContaining(['engine.ts', 'federated-object.ts', 'lifecycle/lifecycle-service.ts', 'registry.ts']),
    );
    expect(scan.files.some((f) => f.endsWith('.test.ts'))).toBe(false);
    // The column names come from the spec, so a vacuous answer would be empty or tenant-only.
    expect([...scan.columns]).toEqual(
      expect.arrayContaining(['organization_id', 'owning_company_id', 'owner_id', 'created_by', 'updated_by']),
    );
  }, SCAN_BUDGET_MS);

  it('has a row for every seam use in the source, and no row for a use that is gone', () => {
    const scan = scanObjectqlSources();
    const unlisted = [...scan.seams].filter((k) => !(k in READERS)).sort();
    const stale = Object.keys(READERS).filter((k) => !scan.seams.has(k)).sort();
    expect(
      unlisted,
      'An engine reader of an injected column has no disposition. Decide what it does on a federated object ' +
        '(ADR-0015 `external`), whose injected columns the platform does not provision: ask ' +
        '`isFederatedUnprovisionedInjectedColumn` and skip, or record why the seam reads no such column. Then add ' +
        'its row to READERS in this file.',
    ).toEqual([]);
    expect(stale, 'A READERS row names a seam use the source no longer has: delete or re-key the row.').toEqual([]);
  }, SCAN_BUDGET_MS);

  it('a disposition that says the site asks a federated predicate is true of the source', () => {
    const scan = scanObjectqlSources();
    for (const [key, row] of Object.entries(READERS)) {
      const asks = ASKS[row.disposition];
      if (!asks) {
        expect(row.via, `${key}: only an asking disposition names a via`).toBeUndefined();
        continue;
      }
      const site = siteKeyOf(key);
      const own = scan.calls.get(site) ?? new Set<string>();
      if (row.via) {
        const file = site.slice(0, site.indexOf('#'));
        // [#29986] engine.ts and the modules its codemod split wrote are one
        // class: a host method's body may live in a sibling `engine-*.ts`
        // module while engine.ts keeps a stub that calls it, so a via named
        // from one of them resolves across all of them (ruling 6597555122 A).
        const helperFiles = ENGINE_SPLIT_FILES.has(file) ? [...ENGINE_SPLIT_FILES] : [file];
        const helper = new Set<string>(
          helperFiles.flatMap((f) => [...(scan.calls.get(`${f}#${row.via}`) ?? [])]),
        );
        expect(own.has(row.via), `${key}: the site does not call ${row.via}`).toBe(true);
        expect(asks.some((p) => helper.has(p)), `${key}: ${row.via} asks none of ${asks.join(', ')}`).toBe(true);
      } else {
        expect(asks.some((p) => own.has(p)), `${key}: the site asks none of ${asks.join(', ')}`).toBe(true);
      }
    }
  }, SCAN_BUDGET_MS);

  it('the sites that skip are exactly the cascade scan, its plan, the organization-delete count, the lifecycle tenant partition, the base quantity recompute, the read of a taken-over rate, the home-amount recompute, the seed keys of the upgrade plan, the record-currency backfill, the stored-expression backfill and the unit code backfill', () => {
    const skipping = new Set(
      Object.entries(READERS)
        .filter(([, row]) => row.disposition === 'skips')
        .map(([key]) => siteKeyOf(key)),
    );
    expect([...skipping].sort()).toEqual([
      'base-quantity-recompute.ts#recomputeBaseQuantities',
      'base-quantity-recompute.ts#resolveRun',
      'engine-cascade-planning.ts#cascadeRelationBehavior',
      'engine-cascade-planning.ts#organizationOwnedRowCounts',
      'engine-cascade-planning.ts#planCascadeAtomicity',
      'home-amount-projection.ts#namedAmountOf',
      'home-amount-recompute.ts#recomputeHomeAmounts',
      'lifecycle/lifecycle-service.ts#tenantWindowsFor',
      'package-upgrade-seed-keys.ts#readTargets',
      'record-currency-backfill.ts#resolveScope',
      'stored-expression-backfill.ts#backfillStoredExpressions',
      'unit-code-backfill.ts#resolveScope',
    ]);
  });

  it('records why the lifecycle passes are in scope: the spec accepts a lifecycle policy on a federated object', () => {
    // The lifecycle rows above are readers only because this parse succeeds. If
    // the spec ever refuses `lifecycle` beside `external`, this fails and the
    // rows can be re-judged as unreachable.
    const federated = {
      name: 'ext_event',
      label: 'External Event',
      datasource: 'remote_ds',
      external: { remoteName: 'events' },
      fields: { expires_at: { type: 'datetime' as const, label: 'Expires At' } },
    };
    for (const lifecycle of [
      { class: 'telemetry', retention: { maxAge: '30d' } },
      { class: 'transient', ttl: { field: 'expires_at', expireAfter: '1d' } },
      { class: 'audit', retention: { maxAge: '90d' }, archive: { after: '90d', to: 'cold' } },
    ]) {
      const parsed = ObjectSchema.safeParse({ ...federated, lifecycle });
      expect(parsed.success, JSON.stringify(parsed.error?.issues ?? [])).toBe(true);
    }
  });
});

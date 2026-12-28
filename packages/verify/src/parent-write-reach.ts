// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The parent-derived write reach family: for every object a stack declares
// `controlled_by_parent`, a principal's write on a detail record is what
// ADR-0055 §3 says it is.
//
// ## The promise, and where each half of it is read from
//
// ADR-0055 §3: "editing/deleting/creating a detail requires **edit** access to
// its master", and its 2026-09-07 amendment: the write gate walks the chain hop
// by hop to the first master that governs its own rows. The detail's OWN
// object permission is the first door. So for a principal P, a detail record D
// under a master record M, and a verb (edit, delete, create), the expected
// answer is a conjunction:
//
//   - P holds the verb on D's object — read from the server's effective object
//     permissions for P (`GET /auth/me/permissions`, the one merge of the sets
//     P holds, ADR-0124 D4), folded by the spec's `objectPermissionGrants`;
//   - P can edit M — MEASURED, never re-derived: an empty update of M as P,
//     which runs every write gate M has (the object gate, the record gate and,
//     for a master that is itself controlled by its parent, the master gate
//     above it) and changes no business value.
//
// Expected `allowed` iff both hold. ⛔ Nothing here resolves sharing,
// ownership, hierarchy or a chain: the master half is the engine's own answer
// on M, and the family's subject is that D's answer agrees with it.
//
// ## A detail that declares `writeRequiresMasterRead`
//
// ADR-0055 §3 as amended (ruling A+): a detail whose
// `sharing.controlledByParent.writeRequiresMasterRead` is `true` is written by
// anyone who can READ its master, under the detail's own permissions. For such
// a detail the second half of the conjunction is
//
//   - P can read M — MEASURED too: the read of M as P, which answers by M's
//     object gate and row scope and, for a master that is itself controlled by
//     its parent, by the chain above it.
//
// The declaration is the spec's own reading of it
// (`controlledByParentWriteRequiresMasterRead`), and only the detail's OWN
// declaration changes its half. Where a master up the chain declares the key
// and the detail does not, the half stays "P can edit M": the empty update of
// M meets M's own rule, which is what the write gate asks at that hop.
//
// So an unreadable master is a REFUSAL here, not a record outside the
// family's reach, and it is probed: a create that names it is the platform's
// `403` on the detail; an edit or a delete is that `403` where P reads the
// detail record, and the platform's `404 RECORD_NOT_FOUND` where P's own read
// of the record returned no row. An admitted write is a contradiction.
//
// ## A detail that declares `ownerMayEdit`
//
// ADR-0055 §3 as amended (ruling 6398566164): on a detail whose
// `sharing.controlledByParent.ownerMayEdit` is `true`, the OWNER of a record
// (its `owner_id`) edits it with READ on the master. The key covers that one
// write. By operation:
//
//   - an edit by id of a record the persona owns: the second half is "P can
//     read M", measured as above. The edit probed is an empty update, so it
//     moves neither the owner nor the master;
//   - an edit of a record another principal owns, every delete (the owner's
//     too) and every create: "P can edit M", as for a detail without the key;
//   - not probed, with or without the key: an update that re-points the
//     master (the gate asks edit on the new one), one that empties an
//     optional master (edit on the one it leaves), one that moves `owner_id`
//     (the detail's `allowTransfer`), a predicate update and an on-behalf-of
//     write (edit on the master). The key relaxes none of them.
//
// An unreadable master is therefore a refusal of the owner's edit, and that
// one write is probed under it, answered as described above; the other writes
// there stay outside the family's reach. On an object with no owner column the
// key names nobody, at run time and here.
//
// The key does not travel down a chain. A write on a detail BELOW such a
// master asks edit at every hop, and the walk never asks who owns the master
// record; but the empty update of that master, made by its owner, is admitted
// on read. So for a detail under a master that declares the key, "P can edit
// M" is that empty update AND the same question of M's own master.
//
// The parse refuses the two keys together, so an object that declares both is
// `excluded` with the parse's reason.
//
// Which objects are in the population, and through which field, is the spec's
// own parse of the object (`ObjectSchema`): `sharingModel:
// 'controlled_by_parent'` and exactly one `master_detail` field (ADR-0055 §1).
//
// ## An optional master, and the record that names none
//
// ADR-0055 §1 and §3 as amended (maintainer ruling A on #30905): a detail whose
// one `master_detail` is declared `required: false` has an OPTIONAL master, and
// a detail record that names none belongs to no master. Such a record is its
// owner's: the write gate admits its edit and delete for its owner and for a
// holder of Modify All on the detail's object, and its create for anyone the
// detail's own `create` grant admits. So for that population the family proves
// both cases: the EXPLICIT-master case, exactly as for every detail, and the
// NULL-master case, where the expected answer is
//
//   - edit / delete: P holds the verb on D's object AND (P owns D — its
//     `owner_id` — OR P holds `modifyAllRecords` on D's object, read from the
//     same effective permissions);
//   - create (naming no master): P holds create on D's object.
//
// Ownership is the fixture's own fact (the seed writes `owner_id`), never
// resolved. A null-master record the persona cannot READ (it owns it not and
// holds no View All on the object) is outside its reach and is not probed, as
// an unreadable master is not.
//
// ## The door, and who walks through it
//
// The engine's write as the signed-in principal: the handle's `hooks.run` with
// `{ as: token }`, which makes the three calls the REST data ingress makes
// (`insert`, `update` by id, `delete` by id) with the caller's resolved
// context, the security middleware and the bound hooks included. It is the
// door, rather than the REST route itself, because only it keeps the refusal's
// own identity: the REST envelope names the ROUTE's object on every refusal
// (measured: a hook refusal naming another object comes back naming the
// route's) and carries no operation, so a hook's nested refusal on another
// object would read there as the detail's own. The engine's own write as the
// system principal bypasses authorization by design, so it is not in this
// family's population.
//
// The principals: three verifier personas whose permission sets this module
// authors from the app's own objects (registered at boot by
// `parentWriteReachSecurity`, granted by name, ADR-0131 D3/D4 — the RLS
// family's probe-persona path), a fourth where a detail declares
// `writeRequiresMasterRead` or `ownerMayEdit` (it is granted nothing on the
// root master, and writes those details only), and one persona per position the app declares
// (`provisionRlsPositionPersona`, whose whole capability is what the app binds
// to the position). Each persona meets two master chains: one another
// principal owns (so an all-records grant, not ownership, is what is
// exercised) and one the persona owns; and under each, a detail another
// principal owns and one the persona owns.
//
// ## Attribution is the control
//
// A refusal proves the conjunction held only when it is the platform's
// authorization refusal for this write: `PERMISSION_DENIED` with status 403
// whose `details` name the detail's object and the probed operation
// (`update`, `delete`, `insert`). Any other refusal (validation, a hook's own
// code, a refusal on another object, a uniqueness collision, a missing field)
// is `unattributed`, never proven. The one exception is the `404` named above,
// for a record the persona was just measured not to read.
//
// Run it on a fresh stack of its own, booted with
// `parentWriteReachSecurity(config)`: it writes, deletes and signs up.

import {
  ObjectSchema,
  controlledByParentMasterOf,
  controlledByParentOwnerMayEdit,
  controlledByParentWriteRequiresMasterRead,
  referenceCarrierOf,
} from '@objectstack/spec/data';
import { objectPermissionGrants, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { declaredCollection } from './artifact-collections.js';
import { USER_OBJECT, deriveCrudCases, fillRelationalRefs, fixtureBody, requiredWhenNote, type CrudCase } from './derive.js';
import type { VerifyStack } from './harness.js';
import { declaredPositionNames, joinAdminOrganization, provisionRlsPositionPersona } from './rls.js';

/**
 * ADR-0055's amendment: the write gate walks at most `CBP_MAX_CHAIN_DEPTH`
 * (currently 8) controlled-by-parent masters and DENIES at the bound — a cost
 * ceiling, not a supported chain length. A detail with that many
 * controlled-by-parent masters above it is excluded: the engine refuses it by
 * design there, whatever its master answers.
 */
const CHAIN_DEPTH_BOUND = 8;

/** One `master_detail` link a write on a detail walks. */
export interface ParentWriteReachHop {
  /** The object holding the link. */
  object: string;
  /** Its `master_detail` field (the field key is the FK column). */
  field: string;
  /** The object that field references. */
  master: string;
}

/** One object the app declares `controlled_by_parent`, and the masters a write on it walks. */
export interface ParentWriteReachCase {
  object: string;
  /**
   * The detail's own link first, then each master's own link while that
   * master is itself `controlled_by_parent`. The last hop's master governs
   * its own rows.
   */
  hops: ParentWriteReachHop[];
  /**
   * `true` when the detail's own master is OPTIONAL — its one `master_detail`
   * declared `required: false` (ADR-0055 §1 as amended), as the spec's
   * `controlledByParentMasterOf` reads the parse — so a record of it may name
   * no master, and the family probes that null-master case beside the
   * explicit-master one. Absent otherwise.
   */
  optionalMaster?: true;
  /**
   * `true` when the detail declares
   * `sharing.controlledByParent.writeRequiresMasterRead: true` (ADR-0055 §3 as
   * amended): the master half of its expectation is READ on the master, not
   * edit. The detail's own declaration alone; a master's is measured through
   * the edit of that master. Absent otherwise.
   */
  writeRequiresMasterRead?: true;
  /**
   * `true` when the detail declares
   * `sharing.controlledByParent.ownerMayEdit: true` (ADR-0055 §3 as amended):
   * the master half of an EDIT of a record the persona owns is READ on the
   * master; every other write's stays edit. Absent otherwise.
   */
  ownerMayEdit?: true;
  /**
   * The masters of the chain that declare `ownerMayEdit` themselves: the
   * owner's own edit of such a master is admitted on read, so it does not by
   * itself measure the edit a detail below it needs. Absent when none does.
   */
  ownerMayEditMasters?: string[];
  /** Why the declaration states no master this family can compare against. */
  excluded?: string;
  /** Why no detail under its master chain can be built from the app's metadata. */
  notDerivable?: string;
}

/** The verbs a detail write is probed with. */
export type ParentWriteReachVerb = 'edit' | 'delete' | 'create';

/** Who owns a fixture record: another principal, or the probing persona. */
export type ParentWriteReachOwner = 'other' | 'own';

/** What one write answered. */
export interface ParentWriteReachAnswer {
  /** `written` — the engine wrote; `refused` — a coded refusal; `faulted` — a 5xx, or a throw with no code. */
  kind: 'written' | 'refused' | 'faulted';
  status?: number;
  code?: string;
  /** The object and the operation the refusal's `details` name. */
  object?: string;
  operation?: string;
  detail?: string;
}

/** What one detail write found. */
export interface ParentWriteReachProbeResult {
  verb: ParentWriteReachVerb;
  /** Who owns the detail record written (a create writes a new one, owned by the persona). */
  detailOwner?: ParentWriteReachOwner;
  /**
   * The conjunction: the persona holds the verb on the detail's object AND
   * edited the master — or read it, for a detail that declares
   * `writeRequiresMasterRead` and for the edit of a record the persona owns on
   * one that declares `ownerMayEdit`.
   */
  expected: 'allowed' | 'refused';
  /**
   * - `held`         — the write met the conjunction;
   * - `contradicted` — it met the other answer (a hard failure; see `detail`);
   * - `unattributed` — refused, but not by the platform's authorization refusal for this detail;
   * - `failed`       — the door faulted;
   * - `not-run`      — a fixture could not be written, or the record does not show what the door answered.
   */
  outcome: 'held' | 'contradicted' | 'unattributed' | 'failed' | 'not-run';
  answer?: ParentWriteReachAnswer;
  detail?: string;
}

/** One persona against one master chain of one detail object — or, for an optional master, against none. */
export interface ParentWriteReachReach {
  persona: string;
  /**
   * Who owns the master chain; `none` — the detail records written name no
   * master (an OPTIONAL master left empty), so no master is read or edited and
   * the expectation is the null-master record's owner rule.
   */
  masters: ParentWriteReachOwner | 'none';
  /**
   * `unreadable` — the persona cannot read the master, so the detail is outside its reach (not probed) — or,
   * for a detail that declares `writeRequiresMasterRead`, every write of it is probed and expected refused, and for
   * one that declares `ownerMayEdit`, the edit of the record the persona owns, alone;
   * `none` — there is no master to read (`masters: 'none'`).
   */
  masterRead: 'readable' | 'unreadable' | 'unmeasured' | 'none';
  /**
   * `masters: 'none'` only: the null-master records the persona cannot READ —
   * by who owns them — and so did not probe (a write to a record the caller
   * cannot read is the RLS family's subject).
   */
  unreadableDetails?: ParentWriteReachOwner[];
  /**
   * The measured half: an empty update of the master as the persona, and, for
   * a master that declares `ownerMayEdit`, of its own master too. Absent for a
   * detail that declares `writeRequiresMasterRead`, whose measured half is
   * `masterRead`, and where the master is unreadable.
   */
  masterEdit?: 'editable' | 'not-editable' | 'unmeasured';
  /** What the last of those updates answered. */
  masterAnswer?: ParentWriteReachAnswer;
  /** The detail object's effective grants for the persona (`/auth/me/permissions`). */
  grants?: Record<ParentWriteReachVerb, boolean>;
  /** Why this reach has no probe. */
  reason?: string;
  probes: ParentWriteReachProbeResult[];
}

/**
 * - `proven`        — every probe held;
 * - `contradicted`  — some probe met the other answer (a hard failure);
 * - `failed`        — a door faulted and none contradicted (a hard failure);
 * - `inconclusive`  — some probe was unattributed or could not run, a master's edit reach could not be measured, or no probe ran;
 * - `excluded`      — the declaration names no master this family can compare against (see `reason`);
 * - `not-derivable` — no detail under its master chain can be built from the app's metadata (see `reason`).
 */
export type ParentWriteReachObjectStatus = 'proven' | 'contradicted' | 'failed' | 'inconclusive' | 'excluded' | 'not-derivable';

export interface ParentWriteReachObjectResult {
  object: string;
  hops: ParentWriteReachHop[];
  /** The rule its writes were judged by: read on the master, as {@link ParentWriteReachCase.writeRequiresMasterRead}. Absent: edit. */
  writeRequiresMasterRead?: true;
  /**
   * An edit of a record the persona owns was judged by read on the master, as
   * {@link ParentWriteReachCase.ownerMayEdit}. Absent too where the object
   * carries no owner column, so the key names nobody.
   */
  ownerMayEdit?: true;
  status: ParentWriteReachObjectStatus;
  reason?: string;
  reaches: ParentWriteReachReach[];
}

/** A principal the family writes as. */
export interface ParentWriteReachPersona {
  /**
   * `master-all-records`, `detail-only`, `master-all-records-no-delete`,
   * `master-unreadable` (only where a detail declares
   * `writeRequiresMasterRead` or `ownerMayEdit`), or `position:<name>`.
   */
  name: string;
  kind: 'verifier' | 'position';
  label: string;
  status: 'run' | 'not-run';
  reason?: string;
  /** The permission sets the server resolved for it (`/auth/me/permissions`). */
  permissionSets?: string[];
}

export interface ParentWriteReachReport {
  app: string;
  /** The one door asked: the engine's write as the signed-in principal. The system door bypasses authorization by design and is not. */
  door: 'user';
  personas: ParentWriteReachPersona[];
  results: ParentWriteReachObjectResult[];
  summary: {
    objects: number;
    /** Objects probed (neither excluded nor not-derivable). */
    probed: number;
    proven: number;
    contradicted: number;
    failed: number;
    inconclusive: number;
    excluded: number;
    notDerivable: number;
    personas: { run: number; notRun: number };
    /**
     * Persona × master chain pairs (and, for an optional master, persona ×
     * null-master reaches): probed, outside the persona's read reach (and so
     * not probed), or with an unmeasured master.
     */
    reaches: { probed: number; unreadable: number; unmeasured: number };
    /** Probes per verb. */
    probes: Record<ParentWriteReachVerb, number>;
    held: number;
    contradictions: number;
    unattributed: number;
    faults: number;
    notRun: number;
    /** `contradicted + failed` objects, plus personas that could not be provisioned — the count a CI gate reads. */
    hardFailures: number;
  };
}

const clip = (s: unknown, n = 200): string => String(s ?? '').slice(0, n);

// ── The population ──────────────────────────────────────────────────────────

/** The spec's parse of an object, or the reason it does not parse. */
function parseObject(obj: any): { data?: any; reason?: string } {
  const parsed = ObjectSchema.safeParse(obj);
  if (parsed.success) return { data: parsed.data };
  const issue = parsed.error.issues[0];
  return { reason: `the object does not parse under the spec's ObjectSchema (${issue?.path.join('.') || 'object'}: ${clip(issue?.message, 120)})` };
}

/** A parsed object's one `master_detail` link, or why it states none. */
function masterLinkOf(name: string, parsed: any): { hop?: ParentWriteReachHop; reason?: string } {
  const links = Object.entries<any>(parsed?.fields ?? {}).filter(([, f]) => f?.type === 'master_detail');
  if (links.length === 0) {
    return {
      reason:
        `${name} declares no master_detail field, so its declaration names no master (ADR-0055 §1: exactly one); ` +
        "a master the runtime would derive through a required lookup is the runtime's own precedence, not compared here",
    };
  }
  if (links.length > 1) {
    return {
      reason:
        `${name} declares ${links.length} master_detail fields (${links.map(([k]) => k).join(', ')}), so which master ` +
        'governs it is not a fact the declaration states (ADR-0055 §1: exactly one)',
    };
  }
  const [field, def] = links[0]!;
  let master: string | undefined;
  try {
    master = referenceCarrierOf({ reference: def?.reference }, 'verify parent write reach') ?? undefined;
  } catch (e) {
    return { reason: `${name}.${field}: ${clip((e as Error)?.message, 160)}` };
  }
  return master ? { hop: { object: name, field, master } } : { reason: `${name}.${field} names no master object` };
}

/**
 * Derive one case per object the app declares `controlled_by_parent`, as the
 * spec's parse of the object states it, with the chain of masters a write on
 * it walks. An object the family cannot compare is still returned,
 * `excluded` or `notDerivable`, with the reason, so the report counts it.
 */
export function deriveParentWriteReachCases(config: any): ParentWriteReachCase[] {
  const crud = new Map<string, CrudCase>(deriveCrudCases(config).map((c) => [c.object, c]));
  const byName = new Map<string, any>();
  for (const obj of declaredCollection(config, 'objects')) if (obj?.name) byName.set(obj.name, obj);
  const parsed = new Map<string, { data?: any; reason?: string }>();
  const parse = (name: string) => {
    if (!parsed.has(name)) parsed.set(name, parseObject(byName.get(name)));
    return parsed.get(name)!;
  };

  const cases: ParentWriteReachCase[] = [];
  for (const [name, obj] of byName) {
    const own = parse(name);
    if (own.reason) {
      if (obj?.sharingModel === 'controlled_by_parent') cases.push({ object: name, hops: [], excluded: own.reason });
      continue;
    }
    if (own.data.sharingModel !== 'controlled_by_parent') continue;

    const c: ParentWriteReachCase = { object: name, hops: [] };
    // [ADR-0055 §1 as amended] The spec's own reading of which field is the
    // master and whether it is optional, on the parsed field map.
    if (controlledByParentMasterOf(own.data.fields)?.optional === true) c.optionalMaster = true;
    if (controlledByParentWriteRequiresMasterRead(own.data)) c.writeRequiresMasterRead = true;
    if (controlledByParentOwnerMayEdit(own.data)) c.ownerMayEdit = true;
    const visited = new Set<string>([name]);
    let current = name;
    let currentParsed = own.data;
    for (;;) {
      const link = masterLinkOf(current, currentParsed);
      if (!link.hop) {
        c.excluded = current === name ? link.reason : `its master ${current} is controlled_by_parent, and ${link.reason}`;
        break;
      }
      c.hops.push(link.hop);
      const master = link.hop.master;
      if (!byName.has(master)) {
        c.excluded = `the master ${master} is not an object this app declares, so no master record can be built from its metadata`;
        break;
      }
      const m = parse(master);
      if (m.reason) {
        c.excluded = `the master ${master}: ${m.reason}`;
        break;
      }
      if (m.data.sharingModel !== 'controlled_by_parent') break;
      if (visited.has(master)) {
        c.excluded = `the master chain re-enters ${master} (a cycle): the engine's write gate refuses by its cycle guard, whatever a master answers`;
        break;
      }
      visited.add(master);
      if (c.hops.length >= CHAIN_DEPTH_BOUND) {
        c.excluded =
          `the master chain reaches ${CHAIN_DEPTH_BOUND} controlled_by_parent masters, the write gate's depth bound ` +
          "(ADR-0055's amendment), where it refuses by design whatever a master answers";
        break;
      }
      if (controlledByParentOwnerMayEdit(m.data)) (c.ownerMayEditMasters ??= []).push(master);
      current = master;
      currentParsed = m.data;
    }
    if (!c.excluded) {
      for (const objectName of [name, ...c.hops.map((h) => h.master)]) {
        const blocked = crud.get(objectName)?.blocked;
        if (blocked) {
          c.notDerivable = objectName === name
            ? `the detail cannot be synthesized: ${blocked}`
            : `the master ${objectName} cannot be synthesized: ${blocked}`;
          break;
        }
      }
    }
    cases.push(c);
  }
  return cases;
}

// ── The verifier personas ───────────────────────────────────────────────────

/** The three verifier personas every run has: the set each holds, and the email it signs up with. */
const VERIFIER_PERSONAS = [
  { name: 'master-all-records', set: 'verify_parent_write_master_all', email: 'verify-parent-write-master-all@objectstack.test' },
  { name: 'detail-only', set: 'verify_parent_write_detail_only', email: 'verify-parent-write-detail-only@objectstack.test' },
  { name: 'master-all-records-no-delete', set: 'verify_parent_write_no_delete', email: 'verify-parent-write-no-delete@objectstack.test' },
] as const;
/**
 * The fourth verifier persona, present only where a probed detail declares
 * `writeRequiresMasterRead` or `ownerMayEdit`. The three above all READ every
 * root master, so none of them would be refused by a master half that asks
 * read; this one is granted nothing on the root, so every write that half
 * judges is expected refused, by the master. It writes those details only.
 */
const MASTER_UNREADABLE_PERSONA = {
  name: 'master-unreadable',
  set: 'verify_parent_write_no_master_read',
  email: 'verify-parent-write-no-master-read@objectstack.test',
} as const;
const VERIFIER_PASSWORD = 'Parent-Write-Probe-123';
const OWNER_EMAIL = 'verify-parent-write-owner@objectstack.test';

/**
 * The verifier personas' permission sets, authored from the app's own
 * objects. A DETAIL is every probed object and every master above it that is
 * itself controlled by its parent (its rows' access is derived, so it is a
 * detail of the next master); a ROOT is the master each chain ends at, which
 * governs its own rows.
 *
 * - `verify_parent_write_master_all` — the root by the all-records grant
 *   (`modifyAllRecords`), the details read / create / edit / delete: every
 *   write is expected allowed.
 * - `verify_parent_write_detail_only` — the root readable (`viewAllRecords`)
 *   but not editable, the details read / create / edit / delete: every write
 *   is expected refused, by the master.
 * - `verify_parent_write_no_delete` — the root by the all-records grant, the
 *   details read / create / edit: an edit and a create are expected allowed,
 *   and a delete refused by the detail's own permission (the master's
 *   all-records grant widens which rows, never which verbs).
 * - `verify_parent_write_no_master_read` — only where a detail declares
 *   `writeRequiresMasterRead` or `ownerMayEdit`: those details and the details above them read /
 *   create / edit / delete, and nothing on the root: every write is expected
 *   refused, by the master the persona cannot read.
 *
 * Under `writeRequiresMasterRead`, `verify_parent_write_detail_only` is
 * expected ALLOWED: it reads the root; under `ownerMayEdit` it is, for the
 * edit of a record it owns. What a set is for never decides a probe's expectation; the
 * measured halves do.
 *
 * Every set also reads every record of each object a probed detail's
 * required reference names outside its master chain: a write may name, in a
 * `lookup` or `user` field, only a record the writer can read (#29029), and
 * the create probe fills those references with records another principal
 * owns. A reference to a user needs no grant: the create names the persona
 * itself, which it can read.
 */
function parentWriteReachPermissionSets(config: any): PermissionSet[] {
  const cases = deriveParentWriteReachCases(config).filter((c) => !c.excluded && !c.notDerivable);
  const crud = new Map<string, CrudCase>(deriveCrudCases(config).map((c) => [c.object, c]));
  const set = (
    name: string,
    label: string,
    detail: Record<string, boolean>,
    root: Record<string, boolean> | undefined,
    of: readonly ParentWriteReachCase[] = cases,
  ) => {
    const details = new Set<string>();
    const roots = new Set<string>();
    for (const c of of) {
      details.add(c.object);
      c.hops.forEach((h, i) => (i === c.hops.length - 1 ? roots.add(h.master) : details.add(h.master)));
    }
    const referenced = new Set<string>();
    for (const c of of) {
      for (const ref of crud.get(c.object)?.relationalRefs ?? []) {
        if (ref.required && ref.target !== USER_OBJECT && ref.field !== c.hops[0]!.field && !details.has(ref.target) && !roots.has(ref.target)) referenced.add(ref.target);
      }
    }
    return {
      name,
      label,
      objects: {
        ...Object.fromEntries([...referenced].map((o) => [o, { allowRead: true, viewAllRecords: true }])),
        ...Object.fromEntries([...details].map((o) => [o, { ...detail }])),
        ...(root ? Object.fromEntries([...roots].map((o) => [o, { ...root }])) : {}),
      },
    } as unknown as PermissionSet;
  };
  const byMasterRead = cases.filter((c) => c.writeRequiresMasterRead || c.ownerMayEdit);
  const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
  const modifyAll = { allowRead: true, allowEdit: true, modifyAllRecords: true };
  return [
    set(VERIFIER_PERSONAS[0].set, 'Verify parent write: master by all-records grant', all, modifyAll),
    set(VERIFIER_PERSONAS[1].set, 'Verify parent write: detail only', all, { allowRead: true, viewAllRecords: true }),
    set(VERIFIER_PERSONAS[2].set, 'Verify parent write: master by all-records grant, no detail delete', {
      allowRead: true, allowCreate: true, allowEdit: true,
    }, modifyAll),
    ...(byMasterRead.length > 0
      ? [set(MASTER_UNREADABLE_PERSONA.set, 'Verify parent write: master not readable', all, undefined, byMasterRead)]
      : []),
  ];
}

/**
 * The `SecurityPlugin` a parent-write-reach boot needs: the platform defaults,
 * the app's own declared default profile, and the verifier personas'
 * sets. Registered at boot because a set's definition comes from the registry
 * alone (ADR-0131 D3/D4), exactly as `rlsProbeSecurity` registers the RLS
 * probe's set; a stack booted without it runs the position personas only and
 * reports the verifier personas not run.
 */
export function parentWriteReachSecurity(config: any): SecurityPlugin {
  return new SecurityPlugin({
    ...(appSecurityPluginOptions(config) ?? {}),
    defaultPermissionSets: [...securityDefaultPermissionSets, ...parentWriteReachPermissionSets(config)],
  });
}

// ── The door ────────────────────────────────────────────────────────────────

/** The server's effective permissions for the caller: `GET /auth/me/permissions`, or why it gave none. */
async function effectivePermissions(stack: VerifyStack, token: string): Promise<{ objects?: Record<string, any>; sets: string[]; reason?: string }> {
  try {
    const res = await stack.apiAs(token, 'GET', '/auth/me/permissions');
    const payload = (await res.json().catch(() => undefined)) as { objects?: unknown; permissionSets?: unknown } | undefined;
    const sets = Array.isArray(payload?.permissionSets) ? payload!.permissionSets.map(String) : [];
    if (res.status !== 200 || !payload?.objects || typeof payload.objects !== 'object') {
      return { sets, reason: `GET /auth/me/permissions answered ${res.status}: no effective grants to read` };
    }
    // The endpoint answers this same empty body when it could not compute the
    // caller's grants, so "no set at all" is not read as "no grant anywhere".
    if (sets.length === 0) {
      return { sets, reason: 'GET /auth/me/permissions resolved no permission set for the persona, which is also its answer when it could not compute one: no effective grants to read' };
    }
    return { objects: payload.objects as Record<string, any>, sets };
  } catch (e) {
    return { sets: [], reason: `GET /auth/me/permissions faulted: ${clip((e as Error)?.message ?? e)}` };
  }
}

/** One write through the engine as the signed-in principal, and what it answered. */
async function write(
  stack: VerifyStack,
  token: string,
  object: string,
  operation: 'insert' | 'update' | 'delete',
  input: Record<string, unknown>,
): Promise<ParentWriteReachAnswer & { id?: string }> {
  try {
    const answered = (await stack.hooks.run(object, operation, input, { as: token })) as { id?: unknown } | boolean | undefined;
    const id = typeof answered === 'object' && answered?.id != null ? String(answered.id) : undefined;
    return { kind: 'written', ...(id ? { id } : {}) };
  } catch (e) {
    const err = e as { code?: unknown; status?: unknown; statusCode?: unknown; details?: any; message?: unknown };
    const status = typeof err?.status === 'number' ? err.status : typeof err?.statusCode === 'number' ? err.statusCode : undefined;
    if (typeof err?.code !== 'string' || (status !== undefined && status >= 500)) {
      return { kind: 'faulted', ...(status !== undefined ? { status } : {}), detail: clip(err?.message ?? e) };
    }
    return {
      kind: 'refused',
      code: err.code,
      ...(status !== undefined ? { status } : {}),
      ...(typeof err.details?.object === 'string' ? { object: err.details.object } : {}),
      ...(typeof err.details?.operation === 'string' ? { operation: err.details.operation } : {}),
      detail: clip(err.message),
    };
  }
}

/** The platform's authorization refusal of `operation` on `object`. */
const deniedFor = (answer: ParentWriteReachAnswer, object: string, operation: string): boolean =>
  answer.kind === 'refused' && answer.code === 'PERMISSION_DENIED' && answer.status === 403
  && answer.object === object && answer.operation === operation;

const plain = (a: ParentWriteReachAnswer): ParentWriteReachAnswer => ({
  kind: a.kind,
  ...(a.status !== undefined ? { status: a.status } : {}),
  ...(a.code !== undefined ? { code: a.code } : {}),
  ...(a.object !== undefined ? { object: a.object } : {}),
  ...(a.operation !== undefined ? { operation: a.operation } : {}),
  ...(a.detail !== undefined && a.kind !== 'written' ? { detail: a.detail } : {}),
});

// ── Fixtures ────────────────────────────────────────────────────────────────

/**
 * This family's letter on every string value it varies. A fixture is the
 * smallest record the CRUD derivation can offer (`derive.ts`'s `fixtureBody`,
 * the unique-scope family's shape).
 */
const FIXTURE_TAG = 'p';

// ── The verdict ─────────────────────────────────────────────────────────────

/** The grant key a verb is read from on the detail's effective permission. */
const GRANT: Record<ParentWriteReachVerb, 'allowEdit' | 'allowDelete' | 'allowCreate'> = {
  edit: 'allowEdit',
  delete: 'allowDelete',
  create: 'allowCreate',
};

/** The engine operation each verb is written as, and named by in a refusal's `details`. */
const OPERATION: Record<ParentWriteReachVerb, 'update' | 'delete' | 'insert'> = {
  edit: 'update',
  delete: 'delete',
  create: 'insert',
};

/**
 * Compare one detail write against the conjunction. The whole verdict of the
 * family is this function: it reads the expectation, the door's answer and
 * whether the record shows the write, and nothing else.
 */
function judge(
  c: ParentWriteReachCase,
  probe: { verb: ParentWriteReachVerb; expected: 'allowed' | 'refused'; why: string },
  answer: ParentWriteReachAnswer,
  /** Whether the record shows the write (`undefined` when it cannot say). */
  landed: boolean | undefined,
  /** The persona's own read of the record returned no row, so a refused write of it may answer that it is not found. */
  hidden = false,
): Pick<ParentWriteReachProbeResult, 'outcome' | 'detail'> {
  if (answer.kind === 'faulted') return { outcome: 'failed', detail: `the door faulted: ${answer.status ?? ''} ${answer.detail ?? ''}` };
  if (answer.kind === 'refused') {
    const notFound = hidden && answer.code === 'RECORD_NOT_FOUND' && answer.status === 404;
    if (!notFound && !deniedFor(answer, c.object, OPERATION[probe.verb])) {
      return {
        outcome: 'unattributed',
        detail:
          `refused for another reason: ${answer.code}${answer.status ? ` (${answer.status})` : ''}` +
          `${answer.object || answer.operation ? ` naming ${answer.operation ?? '?'} on ${answer.object ?? '?'}` : ''} ${answer.detail ?? ''}`,
      };
    }
    if (landed === true) return { outcome: 'contradicted', detail: `the ${probe.verb} was refused, yet the record shows it landed` };
    if (probe.expected === 'refused') return { outcome: 'held' };
    return { outcome: 'contradicted', detail: `${probe.why}, and the ${probe.verb} was refused (403 PERMISSION_DENIED)` };
  }
  if (landed === false) return { outcome: 'not-run', detail: `the engine answered the ${probe.verb} written, but the record does not show it` };
  if (probe.expected === 'allowed') return { outcome: 'held' };
  return { outcome: 'contradicted', detail: `${probe.why}, and the ${probe.verb} was admitted` };
}

function objectStatus(reaches: ParentWriteReachReach[]): { status: ParentWriteReachObjectStatus; reason?: string } {
  const probes = reaches.flatMap((r) => r.probes);
  if (probes.some((p) => p.outcome === 'contradicted')) return { status: 'contradicted' };
  if (probes.some((p) => p.outcome === 'failed')) return { status: 'failed' };
  const open = probes.filter((p) => p.outcome === 'unattributed' || p.outcome === 'not-run');
  const unmeasured = reaches.filter((r) => r.masterRead === 'unmeasured' || r.masterEdit === 'unmeasured');
  if (open.length > 0 || unmeasured.length > 0 || probes.length === 0) {
    const first = open[0]?.detail ?? unmeasured[0]?.reason;
    return {
      status: 'inconclusive',
      reason: probes.length === 0 && unmeasured.length === 0
        ? 'no probe could be run: no persona reads a master of this object'
        : `${open.length} of ${probes.length} write(s) unattributed or not run, ${unmeasured.length} master(s) unmeasured: ${clip(first, 160)}`,
    };
  }
  return { status: 'proven' };
}

// ── The run ─────────────────────────────────────────────────────────────────

interface RunningPersona extends ParentWriteReachPersona {
  token: string;
  userId: string;
  /** The effective object permissions the server answered for it. */
  objects: Record<string, any>;
}

/**
 * Run the parent-derived write reach family against a live stack: every
 * persona (the verifier personas, then one per declared position)
 * writes every probed detail object's records through the engine as itself —
 * edit, delete and create — under a master chain another principal owns and
 * one it owns, and each answer is compared with the conjunction. Returns a
 * structured report; a per-object failure is collected, not thrown.
 */
export async function runParentWriteReachProofs(stack: VerifyStack, config: any): Promise<ParentWriteReachReport> {
  const cases = deriveParentWriteReachCases(config);
  const crud = new Map<string, CrudCase>(deriveCrudCases(config).map((c) => [c.object, c]));
  const objectDefs = new Map<string, any>();
  for (const o of declaredCollection(config, 'objects')) if (o?.name) objectDefs.set(o.name, o);
  const hasColumn = (object: string, column: string): boolean => {
    try {
      return column in ((stack.metadata.object(object) as any)?.fields ?? {});
    } catch {
      return false;
    }
  };
  const hasOwnerColumn = (object: string): boolean => hasColumn(object, 'owner_id');

  // ── The principals ────────────────────────────────────────────────────────
  const ownerToken = await stack.signUp(OWNER_EMAIL);
  const ownerId = String((await stack.contextFor(ownerToken)).userId);
  // The owner and the verifier personas are members of the admin's
  // organization, by the RLS family's own step, and every system write below
  // names that organization on its record: behind an organization wall the
  // engine derives none for a system write, and refuses one that names none.
  const ql = await stack.kernel.getServiceAsync<any>('objectql');
  const organization = await joinAdminOrganization(stack, ql, ownerId);
  const personas: RunningPersona[] = [];
  const notRun: ParentWriteReachPersona[] = [];

  const admit = async (base: ParentWriteReachPersona, token: string): Promise<void> => {
    const userId = String((await stack.contextFor(token)).userId);
    const me = await effectivePermissions(stack, token);
    if (!me.objects) {
      notRun.push({ ...base, status: 'not-run', reason: me.reason });
      return;
    }
    personas.push({ ...base, status: 'run', permissionSets: me.sets, token, userId, objects: me.objects });
  };

  /**
   * Is the owner's own edit of this detail judged by read on its master? The
   * key, where the object carries the owner column it names.
   */
  const ownerEditsByRead = (c: ParentWriteReachCase): boolean => c.ownerMayEdit === true && hasOwnerColumn(c.object);
  // Only the cases it is probed on call for the persona that reads no root
  // master, so a run over an app without either key is the run it always was.
  const verifiers = cases.some((c) => (c.writeRequiresMasterRead || ownerEditsByRead(c)) && !c.excluded && !c.notDerivable)
    ? [...VERIFIER_PERSONAS, MASTER_UNREADABLE_PERSONA]
    : VERIFIER_PERSONAS;
  for (const v of verifiers) {
    const base: ParentWriteReachPersona = { name: v.name, kind: 'verifier', label: v.email, status: 'run' };
    try {
      const first = await stack.signUp(v.email, VERIFIER_PASSWORD);
      const userId = String((await stack.contextFor(first)).userId);
      // [ADR-0131 D4] The grant names its set; the set itself is registered at
      // boot by `parentWriteReachSecurity`, never written as a row.
      const membership = await joinAdminOrganization(stack, ql, userId);
      await stack.seed('sys_user_permission_set', [{ user_id: userId, permission_set: v.set, ...membership }]);
      const token = await stack.signIn(v.email, VERIFIER_PASSWORD);
      const me = await effectivePermissions(stack, token);
      if (!me.sets.includes(v.set)) {
        notRun.push({
          ...base,
          status: 'not-run',
          reason:
            `the grant names ${v.set}, and the server does not resolve it for the persona: boot the stack with ` +
            '`parentWriteReachSecurity(config)`, which registers it (a grant naming an unregistered set confers nothing)',
        });
        continue;
      }
      await admit(base, token);
    } catch (e) {
      notRun.push({ ...base, status: 'not-run', reason: clip((e as Error)?.message ?? e) });
    }
  }
  for (const position of declaredPositionNames(config)) {
    const email = `verify-parent-write-pos-${position.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}@objectstack.test`;
    const base: ParentWriteReachPersona = { name: `position:${position}`, kind: 'position', label: email, status: 'run' };
    try {
      const p = await provisionRlsPositionPersona(stack, position, { email });
      await admit(base, p.token);
    } catch (e) {
      notRun.push({ ...base, status: 'not-run', reason: clip((e as Error)?.message ?? e) });
    }
  }

  // ── Fixtures: through the seed door, as system, owned as each probe needs ──
  let counter = 0;
  // A seeded record that must name a user names the family's owner, whoever
  // owns the record: `owner_id` alone then says whose it is, and an app rule
  // that admits the user a record names admits no persona by it.
  const bases = new Map<string, { id?: string; reason?: string }>([[USER_OBJECT, { id: ownerId }]]);

  async function seedRecord(object: string, overrides: Record<string, unknown>, owner: string): Promise<{ id?: string; reason?: string }> {
    const c = crud.get(object);
    if (!c || c.blocked) return { reason: c?.blocked ?? `object ${object} is not derived` };
    const ids = new Map<string, string>();
    for (const ref of c.relationalRefs ?? []) {
      if (!ref.required || ref.field in overrides) continue;
      const dep = await baseRecord(ref.target);
      if (!dep.id) return { reason: `required relation ${ref.field} → ${ref.target}: ${dep.reason}` };
      ids.set(ref.target, dep.id);
    }
    const refs = (c.relationalRefs ?? []).filter((r) => !(r.field in overrides));
    const { body, missing } = fillRelationalRefs({ ...c, relationalRefs: refs }, ids);
    if (missing) return { reason: missing };
    const row = {
      ...fixtureBody(body, objectDefs.get(object), ++counter, FIXTURE_TAG),
      ...overrides,
      ...(hasOwnerColumn(object) ? { owner_id: owner } : {}),
      ...(hasColumn(object, 'organization_id') ? organization : {}),
    };
    try {
      const [written] = await stack.seed(object, [row]);
      return written?.id != null ? { id: String(written.id) } : { reason: `the seed of ${object} returned no id` };
    } catch (e) {
      const err = e as { code?: unknown; message?: unknown };
      return {
        reason:
          `the seed of ${object} was refused: ${typeof err?.code === 'string' ? `${err.code} ` : ''}` +
          `${requiredWhenNote(objectDefs.get(object), err) ?? clip(err?.message, 160)}`,
      };
    }
  }

  async function baseRecord(object: string): Promise<{ id?: string; reason?: string }> {
    const known = bases.get(object);
    if (known) return known;
    bases.set(object, { reason: `the base ${object} record is being created` });
    const made = await seedRecord(object, {}, ownerId);
    bases.set(object, made);
    return made;
  }

  /** The master chain, root first, every record owned by `owner`; returns the masters' ids in hop order, the immediate one first. */
  async function seedChain(c: ParentWriteReachCase, owner: string): Promise<{ ids?: string[]; reason?: string }> {
    const ids: string[] = [];
    let parent: string | undefined;
    for (let i = c.hops.length - 1; i >= 0; i--) {
      const object = c.hops[i]!.master;
      const above = c.hops[i + 1];
      const made = await seedRecord(object, above ? { [above.field]: parent } : {}, owner);
      if (!made.id) return { reason: `the master chain's ${object} record: ${made.reason}` };
      parent = made.id;
      ids.unshift(made.id);
    }
    return { ids };
  }

  /**
   * Can the persona edit the master of a detail? An empty update of it, whose
   * own write gate asks every hop above it. A master that declares
   * `ownerMayEdit` answers its owner by read there, and the walk a write on
   * the detail takes does not, so its own master is asked the same question,
   * and so on up to the first master that does not declare the key.
   */
  async function editMaster(
    c: ParentWriteReachCase,
    masterIds: readonly string[],
    token: string,
  ): Promise<{ edit: NonNullable<ParentWriteReachReach['masterEdit']>; answer: ParentWriteReachAnswer; object: string }> {
    for (let i = 0; ; i++) {
      const object = c.hops[i]!.master;
      const answer = await write(stack, token, object, 'update', { id: masterIds[i]! });
      const edit = answer.kind === 'written' ? 'editable' : deniedFor(answer, object, 'update') ? 'not-editable' : 'unmeasured';
      if (edit !== 'editable' || !c.ownerMayEditMasters?.includes(object)) return { edit, answer: plain(answer), object };
    }
  }

  const row = async (object: string, id: string) => (await stack.rows(object, { id }))[0];

  /** Does the persona's own read of the record return it? `readable` absent, with the reason, when the read faulted. */
  async function readAs(token: string, object: string, id: string, what: string): Promise<{ readable?: boolean; reason?: string }> {
    try {
      return { readable: (await stack.rows(object, { id }, { as: token })).length > 0 };
    } catch (e) {
      const err = e as { code?: unknown; message?: unknown };
      if (err?.code === 'PERMISSION_DENIED') return { readable: false };
      return { reason: `the read of ${what} as the persona faulted: ${clip(err?.message ?? e, 160)}` };
    }
  }

  /**
   * [ADR-0055 §3 as amended] One persona against the NULL-master records of
   * an optional-master detail: a record another principal owns and one the
   * persona owns, each naming no master, edited and deleted where the persona
   * reads it; then a create that names none. The expectation is the owner
   * rule (see the module header): the verb on the detail's object, and for an
   * edit or a delete, ownership of the record or Modify All on the object.
   */
  async function nullMasterReach(
    c: ParentWriteReachCase,
    p: RunningPersona,
    grants: Record<ParentWriteReachVerb, boolean>,
  ): Promise<ParentWriteReachReach> {
    const { field } = c.hops[0]!;
    const reach: ParentWriteReachReach = { persona: p.name, masters: 'none', masterRead: 'none', grants, probes: [] };
    const modifyAll = p.objects?.[c.object]?.modifyAllRecords === true;
    const unreadable: ParentWriteReachOwner[] = [];
    const expectNull = (verb: ParentWriteReachVerb, owns: boolean) => {
      const holds = grants[verb];
      const admitted = holds && (verb === 'create' || owns || modifyAll);
      return {
        verb,
        expected: admitted ? ('allowed' as const) : ('refused' as const),
        why:
          `the persona ${holds ? 'holds' : 'lacks'} ${GRANT[verb]} on ${c.object}` +
          (verb === 'create'
            ? ', and the record it creates names no master'
            : `, the record names no master, and the persona ${owns ? 'owns it' : 'does not own it'} and ` +
              `${modifyAll ? 'holds' : 'lacks'} Modify All on ${c.object}`),
      };
    };

    for (const detailOwner of hasOwnerColumn(c.object) ? (['other', 'own'] as const) : (['other'] as const)) {
      const owns = detailOwner === 'own';
      const d = await seedRecord(c.object, { [field]: null }, owns ? p.userId : ownerId);
      if (!d.id) {
        for (const verb of ['edit', 'delete'] as const) {
          reach.probes.push({ verb, detailOwner, expected: expectNull(verb, owns).expected, outcome: 'not-run', detail: `the detail record: ${d.reason}` });
        }
        continue;
      }
      const { readable, reason: readFault } = await readAs(p.token, c.object, d.id, `the ${c.object} record`);
      if (readable === undefined) {
        for (const verb of ['edit', 'delete'] as const) {
          reach.probes.push({ verb, detailOwner, expected: expectNull(verb, owns).expected, outcome: 'not-run', detail: readFault });
        }
        continue;
      }
      if (!readable) {
        unreadable.push(detailOwner);
        continue;
      }
      {
        const e = expectNull('edit', owns);
        const before = await row(c.object, d.id);
        const answer = await write(stack, p.token, c.object, 'update', { id: d.id });
        const after = await row(c.object, d.id);
        const stamp = before && 'updated_at' in before ? after?.updated_at !== before.updated_at : undefined;
        reach.probes.push({ verb: 'edit', detailOwner, expected: e.expected, answer: plain(answer), ...judge(c, e, answer, stamp) });
      }
      {
        const e = expectNull('delete', owns);
        const answer = await write(stack, p.token, c.object, 'delete', { id: d.id });
        const gone = !(await row(c.object, d.id));
        reach.probes.push({ verb: 'delete', detailOwner, expected: e.expected, answer: plain(answer), ...judge(c, e, answer, gone) });
      }
    }
    if (unreadable.length > 0) reach.unreadableDetails = unreadable;
    {
      const e = expectNull('create', true);
      const cc = crud.get(c.object)!;
      // Written as the persona, which may name only a user it can read: itself.
      const ids = new Map<string, string>([[USER_OBJECT, p.userId]]);
      let reason: string | undefined;
      for (const ref of cc.relationalRefs ?? []) {
        if (!ref.required || ref.field === field || ids.has(ref.target)) continue;
        const dep = await baseRecord(ref.target);
        if (!dep.id) {
          reason = `required relation ${ref.field} → ${ref.target}: ${dep.reason}`;
          break;
        }
        ids.set(ref.target, dep.id);
      }
      if (reason) {
        reach.probes.push({ verb: 'create', expected: e.expected, outcome: 'not-run', detail: reason });
      } else {
        const refs = (cc.relationalRefs ?? []).filter((r) => r.field !== field);
        const { body } = fillRelationalRefs({ ...cc, relationalRefs: refs }, ids);
        const answer = await write(stack, p.token, c.object, 'insert', fixtureBody(body, objectDefs.get(c.object), ++counter, FIXTURE_TAG));
        const made = answer.kind === 'written' && answer.id ? await row(c.object, answer.id) : undefined;
        const landed = answer.kind === 'written' ? made !== undefined && made?.[field] == null : undefined;
        reach.probes.push({ verb: 'create', expected: e.expected, answer: plain(answer), ...judge(c, e, answer, landed) });
      }
    }
    return reach;
  }

  // ── Probes ────────────────────────────────────────────────────────────────
  const results: ParentWriteReachObjectResult[] = [];
  for (const c of cases) {
    const byRead = c.writeRequiresMasterRead === true;
    const ownEditByRead = ownerEditsByRead(c);
    const ruled = {
      object: c.object,
      hops: c.hops,
      ...(byRead ? { writeRequiresMasterRead: true as const } : {}),
      ...(ownEditByRead ? { ownerMayEdit: true as const } : {}),
    };
    if (c.excluded) {
      results.push({ ...ruled, status: 'excluded', reason: c.excluded, reaches: [] });
      continue;
    }
    if (c.notDerivable) {
      results.push({ ...ruled, status: 'not-derivable', reason: c.notDerivable, reaches: [] });
      continue;
    }
    const { field, master } = c.hops[0]!;
    const root = c.hops[c.hops.length - 1]!.master;
    const detailOwnerColumn = hasOwnerColumn(c.object);
    const reaches: ParentWriteReachReach[] = [];
    const othersChain = await seedChain(c, ownerId);

    for (const p of personas) {
      if (p.name === MASTER_UNREADABLE_PERSONA.name && !byRead && !ownEditByRead) continue;
      const entry = p.objects?.[c.object];
      const grants: Record<ParentWriteReachVerb, boolean> = {
        edit: objectPermissionGrants(entry, GRANT.edit),
        delete: objectPermissionGrants(entry, GRANT.delete),
        create: objectPermissionGrants(entry, GRANT.create),
      };
      for (const masters of ['other', 'own'] as const) {
        const reach: ParentWriteReachReach = { persona: p.name, masters, masterRead: 'unmeasured', probes: [] };
        reaches.push(reach);
        if (masters === 'own' && !hasOwnerColumn(root)) {
          reach.reason = `${root} has no owner column, so no principal owns a master chain of ${c.object}`;
          reach.masterRead = 'unreadable';
          continue;
        }
        const chain = masters === 'other' ? othersChain : await seedChain(c, p.userId);
        if (!chain.ids) {
          reach.reason = chain.reason;
          continue;
        }
        const masterId = chain.ids[0]!;

        // The measured half: can this persona read the master, and, unless the
        // detail declares that reading it is enough, edit it?
        const { readable, reason: readFault } = await readAs(p.token, master, masterId, master);
        if (readable === undefined) {
          reach.reason = readFault;
          continue;
        }
        if (!readable && !byRead && !ownEditByRead) {
          reach.masterRead = 'unreadable';
          reach.reason =
            `the persona's read of ${master} returns no row: the master is outside its read reach, so its details are ` +
            "too (a write to a record the caller cannot read is the RLS family's subject)";
          continue;
        }
        reach.masterRead = readable ? 'readable' : 'unreadable';
        reach.grants = grants;
        // Under a master the persona cannot read, only a write judged by that
        // read is in the family's reach: every write under
        // `writeRequiresMasterRead`, the owner's own edit under `ownerMayEdit`.
        const ownEditOnly = !readable && !byRead;
        let editedMaster = master;
        if (!byRead && readable) {
          const measured = await editMaster(c, chain.ids, p.token);
          reach.masterAnswer = measured.answer;
          reach.masterEdit = measured.edit;
          editedMaster = measured.object;
          if (measured.edit === 'unmeasured') {
            reach.reason = `the empty update of ${measured.object} answered ${measured.answer.code ?? measured.answer.kind}, not a write gate's verdict on it: its edit reach could not be measured`;
            continue;
          }
        }

        const expect = (verb: ParentWriteReachVerb, detailOwner?: ParentWriteReachOwner) => {
          const holds = grants[verb];
          const ownersEdit = ownEditByRead && verb === 'edit' && detailOwner === 'own';
          const reached = byRead || ownersEdit ? readable : reach.masterEdit === 'editable';
          return {
            verb,
            expected: holds && reached ? ('allowed' as const) : ('refused' as const),
            why:
              `the persona ${holds ? 'holds' : 'lacks'} ${GRANT[verb]} on ${c.object} and ` +
              (byRead || ownersEdit
                ? `${reached ? 'reads' : 'cannot read'} its master ${master} ` +
                  `(${byRead ? 'the detail declares writeRequiresMasterRead' : 'it owns the record, and the detail declares ownerMayEdit'})`
                : `${reached ? 'edited' : 'was refused an edit of'} its master ${reached ? master : editedMaster}`),
          };
        };

        const detailOwners: readonly ParentWriteReachOwner[] = ownEditOnly ? ['own'] : detailOwnerColumn ? ['other', 'own'] : ['other'];
        for (const detailOwner of detailOwners) {
          const d = await seedRecord(c.object, { [field]: masterId }, detailOwner === 'own' ? p.userId : ownerId);
          if (!d.id) {
            for (const verb of ownEditOnly ? (['edit'] as const) : (['edit', 'delete'] as const)) {
              const e = expect(verb, detailOwner);
              reach.probes.push({ verb, detailOwner, expected: e.expected, outcome: 'not-run', detail: `the detail record: ${d.reason}` });
            }
            continue;
          }
          // Under a master the persona cannot read, a record its own read does
          // not return answers a write as not found, the platform's one answer
          // for it; one it does read must meet the authorization refusal.
          const hidden = !readable && (await readAs(p.token, c.object, d.id, c.object)).readable === false;
          {
            const e = expect('edit', detailOwner);
            const before = await row(c.object, d.id);
            const answer = await write(stack, p.token, c.object, 'update', { id: d.id });
            const after = await row(c.object, d.id);
            const stamp = before && 'updated_at' in before ? after?.updated_at !== before.updated_at : undefined;
            reach.probes.push({ verb: 'edit', detailOwner, expected: e.expected, answer: plain(answer), ...judge(c, e, answer, stamp, hidden) });
          }
          if (!ownEditOnly) {
            const e = expect('delete', detailOwner);
            const answer = await write(stack, p.token, c.object, 'delete', { id: d.id });
            const gone = !(await row(c.object, d.id));
            reach.probes.push({ verb: 'delete', detailOwner, expected: e.expected, answer: plain(answer), ...judge(c, e, answer, gone, hidden) });
          }
        }
        if (!ownEditOnly) {
          const e = expect('create');
          const cc = crud.get(c.object)!;
          // Written as the persona, which may name only a user it can read: itself.
          const ids = new Map<string, string>([[USER_OBJECT, p.userId]]);
          let reason: string | undefined;
          for (const ref of cc.relationalRefs ?? []) {
            if (!ref.required || ref.field === field || ids.has(ref.target)) continue;
            const dep = await baseRecord(ref.target);
            if (!dep.id) {
              reason = `required relation ${ref.field} → ${ref.target}: ${dep.reason}`;
              break;
            }
            ids.set(ref.target, dep.id);
          }
          if (reason) {
            reach.probes.push({ verb: 'create', expected: e.expected, outcome: 'not-run', detail: reason });
          } else {
            const refs = (cc.relationalRefs ?? []).filter((r) => r.field !== field);
            const { body } = fillRelationalRefs({ ...cc, relationalRefs: refs }, ids);
            const answer = await write(stack, p.token, c.object, 'insert', {
              ...fixtureBody(body, objectDefs.get(c.object), ++counter, FIXTURE_TAG),
              [field]: masterId,
            });
            const made = answer.kind === 'written' && answer.id ? await row(c.object, answer.id) : undefined;
            const landed = answer.kind === 'written' ? made !== undefined && String(made?.[field]) === masterId : undefined;
            reach.probes.push({ verb: 'create', expected: e.expected, answer: plain(answer), ...judge(c, e, answer, landed) });
          }
        }
      }
      if (c.optionalMaster) reaches.push(await nullMasterReach(c, p, grants));
    }
    results.push({ ...ruled, ...objectStatus(reaches), reaches });
  }

  const all = results.flatMap((r) => r.reaches.flatMap((x) => x.probes));
  const allReaches = results.flatMap((r) => r.reaches);
  const count = (s: ParentWriteReachObjectStatus) => results.filter((r) => r.status === s).length;
  const reported: ParentWriteReachPersona[] = [
    ...personas.map((p) => ({
      name: p.name,
      kind: p.kind,
      label: p.label,
      status: p.status,
      ...(p.permissionSets ? { permissionSets: p.permissionSets } : {}),
    })),
    ...notRun,
  ];
  return {
    app: config?.manifest?.id ?? config?.manifest?.namespace ?? 'app',
    door: 'user',
    personas: reported,
    results,
    summary: {
      objects: results.length,
      probed: results.filter((r) => r.status !== 'excluded' && r.status !== 'not-derivable').length,
      proven: count('proven'),
      contradicted: count('contradicted'),
      failed: count('failed'),
      inconclusive: count('inconclusive'),
      excluded: count('excluded'),
      notDerivable: count('not-derivable'),
      personas: { run: personas.length, notRun: notRun.length },
      reaches: {
        probed: allReaches.filter((r) => r.probes.length > 0).length,
        unreadable: allReaches.filter((r) => r.masterRead === 'unreadable' && r.probes.length === 0).length,
        unmeasured: allReaches.filter((r) => r.masterRead === 'unmeasured' || r.masterEdit === 'unmeasured').length,
      },
      probes: {
        edit: all.filter((p) => p.verb === 'edit').length,
        delete: all.filter((p) => p.verb === 'delete').length,
        create: all.filter((p) => p.verb === 'create').length,
      },
      held: all.filter((p) => p.outcome === 'held').length,
      contradictions: all.filter((p) => p.outcome === 'contradicted').length,
      unattributed: all.filter((p) => p.outcome === 'unattributed').length,
      faults: all.filter((p) => p.outcome === 'failed').length,
      notRun: all.filter((p) => p.outcome === 'not-run').length,
      hardFailures: count('contradicted') + count('failed') + notRun.length,
    },
  };
}

/** Pretty one-line-per-object summary for logs. */
export function formatParentWriteReachReport(report: ParentWriteReachReport): string {
  const lines: string[] = [`\n=== objectstack verify — parent-derived write reach — ${report.app} ===`];
  lines.push('  door: the engine write as each persona (insert, update and delete by id); the system door bypasses authorization and is not asked');
  const ran = report.personas.filter((p) => p.status === 'run');
  lines.push(`  personas: ${ran.map((p) => p.name).join(', ') || 'none'}`);
  for (const p of report.personas.filter((x) => x.status === 'not-run')) {
    lines.push(`  ⛔ persona ${p.name} NOT RUN — ${p.reason ?? ''}`);
  }
  for (const r of report.results) {
    const chain =
      (r.hops.length > 0 ? ` (${r.hops.map((h) => `${h.object}.${h.field} → ${h.master}`).join(', ')})` : '') +
      (r.writeRequiresMasterRead ? ' [writeRequiresMasterRead: judged by read on the master, not edit]' : '') +
      (r.ownerMayEdit ? " [ownerMayEdit: the owner's edit judged by read on the master, every other write by edit]" : '');
    const probes = r.reaches.flatMap((x) => x.probes.map((p) => ({ ...p, persona: x.persona, masters: x.masters })));
    if (r.status === 'proven') {
      lines.push(`  ✓ ${r.object}${chain}  held on ${probes.length} write(s)`);
    } else if (r.status === 'contradicted' || r.status === 'failed') {
      const bad = probes.filter((p) => p.outcome === (r.status === 'contradicted' ? 'contradicted' : 'failed'));
      lines.push(`  ✗ ${r.object}${chain}  ${r.status === 'contradicted' ? 'CONTRADICTED' : 'FAULTED'} on ${bad.length} of ${probes.length} write(s):`);
      for (const p of bad.slice(0, 12)) {
        lines.push(
          `      ${p.persona}, masters ${p.masters === 'own' ? 'its own' : p.masters === 'none' ? 'none (the record names no master)' : "another's"}, ${p.verb}` +
            `${p.detailOwner ? ` (detail ${p.detailOwner === 'own' ? 'its own' : "another's"})` : ''}: ${clip(p.detail, 220)}`,
        );
      }
      if (bad.length > 12) lines.push(`      … and ${bad.length - 12} more`);
    } else if (r.status === 'inconclusive') {
      lines.push(`  ~ ${r.object}${chain}  inconclusive: ${r.reason ?? ''}`);
    } else {
      lines.push(`  – ${r.object}${chain}  ${r.status}: ${r.reason ?? ''}`);
    }
  }
  const s = report.summary;
  lines.push(
    `  ── ${s.proven} proven, ${s.contradicted} CONTRADICTED, ${s.failed} FAILED, ${s.inconclusive} inconclusive, ` +
      `${s.excluded} excluded, ${s.notDerivable} not derivable ` +
      `(${s.personas.run} persona(s) run, ${s.personas.notRun} not run; ${s.reaches.probed} reach(es) probed, ` +
      `${s.reaches.unreadable} outside read reach, ${s.reaches.unmeasured} unmeasured; ` +
      `writes: ${s.probes.edit} edit, ${s.probes.delete} delete, ${s.probes.create} create — ${s.held} held, ` +
      `${s.contradictions} contradicted, ${s.unattributed} unattributed, ${s.faults} faulted, ${s.notRun} not run)`,
  );
  return lines.join('\n');
}

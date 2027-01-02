// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access-class upgrade check at the marketplace door (ADR-0126 §6 wall 3:
 * no upgrade un-makes a customer's choice) — the pre-write half of
 * `access-upgrade-report.ts`.
 *
 * ## What it answers
 *
 * "If package P were replaced by this incoming manifest, which access-class
 * findings would the upgrade CREATE?" It runs the boot report's comparison
 * ({@link collectAccessUpgradeFindings}) unchanged, twice, and restates none
 * of its rules:
 *
 * 1. over the registry as it stands;
 * 2. over a PROJECTION of that registry in which P's items are the incoming
 *    manifest's: the security catalog (permission sets, positions,
 *    capabilities), the declared sharing rules, and P's objects and fields.
 *
 * The customer's state — the activation ledger and the `sys_sharing_rule`
 * rows — is read through the engine as it stands in both runs: it is what an
 * upgrade must not un-make, so it is never projected.
 *
 * The answer is the DELTA: what run 2 finds that run 1 does not. A finding
 * that predates this upgrade, or that another package caused, is the boot
 * report's to raise; refusing on it would block every re-install of every
 * package until it was cleared.
 *
 * ## The projection
 *
 * - **Catalog**: an entry whose `packageId` is P is dropped; the incoming
 *   `permissions`, `positions` and `capabilities` are entries with
 *   `packageId: P`.
 * - **Declared sharing rules**: the same, from the incoming `sharingRules`.
 * - **Objects**: an object the incoming manifest declares answers the
 *   registry's field set (which carries the fields the registry injects) less
 *   the fields P's previous version declared, plus the incoming declaration's.
 *   An object P's previous version declared and the incoming one does not
 *   answers "absent". "P's previous version" is the manifest the caller hands
 *   in (the door's ledger entry) or, without one, the registry's own record of
 *   the package.
 *
 * ## The access adjustments: every one listed, the changed ones acknowledged
 *
 * The boot report's item 6 (the customer's access adjustments, ADR-0168 D2) is
 * left out of both runs above. It is read once, on its own
 * ({@link readDoorAdjustments}): every adjustment row of the pairs of the
 * packages the upgrade carries (every member of a multi-package artifact, as
 * the plan reads them), each cell judged against its base's INCOMING body and
 * the fields its objects carry beside it (`fieldsBesideApp`), with
 * that base's previous body as the installed version — the classification the
 * upgrade plan reads
 * (`classifyAccessUpgradeAdjustments`, `@objectstack/core`), so the door lists what
 * the plan lists, `vendor_added_set` included, and leaves out what the plan
 * leaves out: a permission cell on an object the pair itself created. It answers every standing
 * adjustment, not only those this upgrade moved, the fail-open classes
 * (`orphan_tightening_lost`, `in_force_wider_than_app`) first, each with the
 * boot notice's sentence ({@link DoorAccessAdjustment}); `null` when the
 * registry holds no adjustment rows to read (as the boot report reads it:
 * absent, not judged). A read that threw stops the check. The door records
 * the `vendor_added_set` ones in its ledger entry, and the boot report replays
 * them from there (S32, ruling 7877990623).
 *
 * [ruling 7882563871, option A 「全部列出,只确认有变化的」] Of those, the
 * upgrade asks an acknowledgement only for the fail-open findings it CHANGES
 * against the installed version (the comparison lives in `@objectstack/core`,
 * where the upgrade plan reads it too: `accessAdjustmentsToAcknowledge`):
 *
 * - the same rows are classified a second time against the installed version
 *   alone — what the boot report found while that version was installed;
 * - a finding is identified by its package, row type, row name, cell and set;
 *   it is compared on its class, the customer's value, the app's value, and
 *   what the orphan misses, is renamed to, or why (`missing`, `renamedTo`,
 *   `reason`);
 * - a fail-open finding needs the acknowledgement when no finding with its
 *   identity was there before (new), or when one was but differs on any of
 *   those (changed: its class moved, or the app's value moved);
 * - a fail-open finding identical to the one before is unchanged: listed,
 *   never asked. No other class is ever asked;
 * - with no installed version to compare (neither the door's ledger entry nor
 *   the registry's record holds one), nothing can be shown unchanged, so every
 *   fail-open finding is asked.
 *
 * That subset joins the delta as its `adjustments`, so it makes the answer
 * `findings` and is in `findingSet` — the one token the door's confirmation
 * reads. A token issued for another subset no longer matches. Each listed
 * fail-open finding says which it is (`acknowledgement`). Every unchanged
 * finding, of any class, carries `unchanged`, its row's `basedOn` and the
 * `installedVersion` it was compared with: the door records from them which
 * cells Setup's upgrade notices need not list
 * (`marketplace-install-local-adjustment-record.ts`).
 *
 * ## Never: a set above the AI ceiling
 *
 * The boot report's item 7 (a package-shipped set above the agent ceiling an
 * AI service account holds) is left unread here too, in both runs, for good:
 * the maintainer's ruling (7880044818, option B) is that such an upgrade is
 * neither refused nor held for confirmation, and this check's findings are
 * what the door refuses on. The boot report and its notice carry it.
 *
 * ## The reader's language
 *
 * [#42711] Handed a `locale`, the check says each finding with the boot
 * notice's sentence in that language, as the finding's `describe`
 * (`access-upgrade-sentences.ts`). The `findingSet` token is taken from the
 * English answer first, so it is the same whoever reads the findings: a token
 * read in one language confirms the same findings in any other. With no
 * locale, English, or a language this package has no pack for, the answer is
 * the English one.
 *
 * ## What it does not do
 *
 * It writes nothing and refuses nothing: the door decides. A read that did not
 * happen is `stopped`, never "no finding".
 */

import type { II18nService } from '@objectstack/spec/contracts';
import {
  appAccessSideOf,
  classifyAccessUpgradeAdjustments,
  createSecurityCatalogReader,
  fieldsBesideApp,
  objectsOwnedByPair,
  readAccessAdjustmentRows,
  stackPackageBodies,
  type AccessAdjustmentFinding,
  type AccessAdjustmentRegistry,
  type AppAccessSide,
  type FieldsBesideApp,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
} from '@objectstack/core';
import {
  accessAdjustmentSentence,
  accessUpgradeDedupKey,
  collectAccessUpgradeFindings,
  hasAccessUpgradeFindings,
  type AccessUpgradeReport,
  type AccessUpgradeReportEngine,
  type AccessUpgradeReportStop,
  type DeclaredRuleLike,
  type DeclaredSharingRuleReader,
} from './access-upgrade-report.js';
import { accessSentencesFor, type DescribedAccessUpgradeReport } from './access-upgrade-sentences.js';
import { enUpgradeReportTopicMessages as EN } from './translations/upgrade-report-topics.js';

/** The service name the check is registered under. */
export const ACCESS_UPGRADE_CHECK_SERVICE = 'security.accessUpgradeCheck';

/** What the door hands the check. */
export interface AccessUpgradeCheckRequest {
  /** The package being replaced — the manifest id, the registry's `_packageId`. */
  packageId: string;
  /** The incoming package body, flat and converted forward (what the door registers). */
  manifest: unknown;
  /** P's previous body, when the door holds it (its ledger entry). */
  previousManifest?: unknown;
  /** [#42711] The reader's locale, as a BCP-47 tag; absent ⇒ the findings are worded in English. */
  locale?: string;
}

/**
 * [ruling 7882563871] Whether a listed fail-open finding needs this upgrade's
 * acknowledgement — `required`: this upgrade changes it against the installed
 * version — with the sentence that says so and its catalog key (`messages.<id>`,
 * every locale of the access upgrade notice).
 */
export interface AccessAdjustmentAcknowledgement {
  required: boolean;
  key: string;
  describe: string;
}

/**
 * One access adjustment as the door lists it: the finding, and the sentence
 * that says it; a fail-open one also says whether it needs acknowledging. An
 * `unchanged` one also carries the version its row was written or kept under
 * (`basedOn`) and the installed version it was compared with, where known.
 */
export type DoorAccessAdjustment = AccessAdjustmentFinding & {
  describe: string;
  acknowledgement?: AccessAdjustmentAcknowledgement;
  basedOn?: string;
  installedVersion?: string;
};

export type AccessUpgradeCheckResult =
  /** `adjustments`: every standing adjustment of the pairs of the packages the upgrade carries; `null` when they could not be read. */
  | { outcome: 'clean'; adjustments: DoorAccessAdjustment[] | null }
  /**
   * `findings` holds only what this upgrade would create, and in `adjustments`
   * the listed findings it asks an acknowledgement for; `findingSet` is its
   * digest, taken from the English wording whatever the `locale` asked.
   */
  | { outcome: 'findings'; findings: DescribedAccessUpgradeReport; findingSet: string; adjustments: DoorAccessAdjustment[] | null }
  | { outcome: 'stopped'; stop: AccessUpgradeReportStop | 'unbound'; reading: string; error?: string };

/** The service the door reaches. */
export interface AccessUpgradeCheck {
  check(request: AccessUpgradeCheckRequest): Promise<AccessUpgradeCheckResult>;
}

/** The engine surface the check reads: the report's, plus the registry the catalog is read from. */
export interface AccessUpgradeCheckEngine extends AccessUpgradeReportEngine {
  registry?: unknown;
}

/** Where the check finds what it reads, resolved at every call: the boot fills them after registration. */
export interface AccessUpgradeCheckSources {
  engine(): AccessUpgradeCheckEngine | undefined;
  metadata(): unknown;
  sharingRules(): DeclaredSharingRuleReader | undefined;
  /** [#42711] The `i18n` service, which holds the translated labels; absent ⇒ the authored ones. */
  i18n?(): Partial<II18nService> | undefined;
}

type Definition = Record<string, unknown>;

function isRecord(value: unknown): value is Definition {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function named(items: unknown): Definition[] {
  if (!Array.isArray(items)) return [];
  return items.filter((i): i is Definition => isRecord(i) && typeof i.name === 'string' && i.name !== '');
}

/** The objects a body declares: name → declared field names. */
function declaredObjects(body: unknown): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!isRecord(body)) return out;
  for (const object of named(body.objects)) {
    out.set(object.name as string, new Set(isRecord(object.fields) ? Object.keys(object.fields) : []));
  }
  return out;
}

const CATALOG_KEYS = { permission: 'permissions', position: 'positions', capability: 'capabilities' } as const;

function incomingEntries(body: unknown, type: keyof typeof CATALOG_KEYS, packageId: string): SecurityCatalogEntry[] {
  if (!isRecord(body)) return [];
  return named(body[CATALOG_KEYS[type]]).map((definition) => ({
    type,
    name: definition.name as string,
    definition: { ...definition, _packageId: packageId },
    source: 'registry' as const,
    packageId,
  }));
}

/** The catalog with P's entries replaced by the incoming manifest's. */
function projectCatalog(base: SecurityCatalogReader, body: unknown, packageId: string): SecurityCatalogReader {
  return {
    async list(type) {
      const incoming = incomingEntries(body, type, packageId);
      const names = new Set(incoming.map((e) => e.name));
      const kept = (await base.list(type)).filter((e) => e.packageId !== packageId && !names.has(e.name));
      return [...kept, ...incoming];
    },
    async resolve(type, name, scope) {
      const incoming = incomingEntries(body, type, packageId).find((e) => e.name === name);
      if (incoming) return incoming;
      const held = await base.resolve(type, name, scope);
      return held && held.packageId === packageId ? undefined : held;
    },
  };
}

/** The declared sharing rules with P's replaced; `null` (no declarations read) stays `null`. */
function projectSharingRules(base: DeclaredSharingRuleReader, body: unknown, packageId: string): DeclaredSharingRuleReader {
  return {
    async listDeclaredRules() {
      const held = await base.listDeclaredRules();
      if (held === null) return null;
      const incoming: DeclaredRuleLike[] = isRecord(body)
        ? named(body.sharingRules).map((r) => ({
          name: r.name as string,
          ...(typeof r.object === 'string' ? { object: r.object } : {}),
          packageId,
        }))
        : [];
      const names = new Set(incoming.map((r) => r.name));
      return [...held.filter((r) => r.packageId !== packageId && !names.has(r.name)), ...incoming];
    },
  };
}

/** The engine with P's objects and fields replaced; `find` (the customer's state) passes through. */
function projectEngine(base: AccessUpgradeReportEngine, body: unknown, previous: unknown): AccessUpgradeReportEngine {
  const incoming = declaredObjects(body);
  const before = declaredObjects(previous);
  return {
    find: (object, options) => base.find(object, options),
    getObject(name) {
      const declared = incoming.get(name);
      if (!declared) return before.has(name) ? undefined : base.getObject(name);
      const held = base.getObject(name) as { fields?: unknown } | undefined | null;
      const fields: Definition = {};
      if (held && isRecord(held.fields)) {
        const dropped = before.get(name) ?? new Set<string>();
        for (const field of Object.keys(held.fields)) if (!dropped.has(field)) fields[field] = held.fields[field];
      }
      for (const field of declared) fields[field] = true;
      return { ...(isRecord(held) ? held : {}), name, fields };
    },
  };
}

const key = (value: unknown): string => JSON.stringify(value);

/**
 * A report as `accessUpgradeDelta` takes it: `adjustments` may be left out (a
 * report a caller builds by hand, written before item 6 existed). Absent reads
 * as no adjustment finding; the delta never computes them either way: the
 * check sets the subset to acknowledge on it afterwards (module doc).
 */
type AccessUpgradeDeltaInput = Omit<AccessUpgradeReport, 'adjustments' | 'agentCeilingClamps'> & {
  adjustments?: AccessUpgradeReport['adjustments'];
  agentCeilingClamps?: AccessUpgradeReport['agentCeilingClamps'];
};

/**
 * What `after` finds that `before` does not. A finding that only GREW — a new
 * re-enablement candidate, a new missing name in an item that already had
 * one, a new uncovered field — is kept with its new parts only. The answer
 * always carries `adjustments` and `agentCeilingClamps`, empty; the check
 * fills `adjustments`.
 */
export function accessUpgradeDelta(before: AccessUpgradeDeltaInput, after: AccessUpgradeDeltaInput): AccessUpgradeReport {
  const orphans = new Set(before.orphans.map(key));
  const collisions = new Set(before.collisions.map(key));
  const candidates = new Map(before.reEnablements.map((r) => [key([r.type, r.name]), new Set(r.candidates.map(key))]));
  const missing = new Map(before.brokenReferences.map((b) => [key([b.type, b.name, b.rowId ?? null]), new Set(b.missing.map(key))]));
  const denies = new Map(before.uncoveredDenies.map((u) => [key([u.managedSet, u.customerSet, u.object]), new Set(u.fields.map(key))]));
  const report: AccessUpgradeReport = {
    orphans: after.orphans.filter((o) => !orphans.has(key(o))),
    reEnablements: [],
    collisions: after.collisions.filter((c) => !collisions.has(key(c))),
    brokenReferences: [],
    uncoveredDenies: [],
    adjustments: [],
    agentCeilingClamps: [],
    absent: after.absent,
  };
  for (const r of after.reEnablements) {
    const had = candidates.get(key([r.type, r.name])) ?? new Set<string>();
    const fresh = r.candidates.filter((c) => !had.has(key(c)));
    if (fresh.length > 0) report.reEnablements.push({ ...r, candidates: fresh });
  }
  for (const b of after.brokenReferences) {
    const had = missing.get(key([b.type, b.name, b.rowId ?? null])) ?? new Set<string>();
    const fresh = b.missing.filter((m) => !had.has(key(m)));
    if (fresh.length > 0) report.brokenReferences.push({ ...b, missing: fresh });
  }
  for (const u of after.uncoveredDenies) {
    const had = denies.get(key([u.managedSet, u.customerSet, u.object])) ?? new Set<string>();
    const fresh = u.fields.filter((f) => !had.has(key(f)));
    if (fresh.length > 0) report.uncoveredDenies.push({ ...u, fields: fresh });
  }
  return report;
}

/** The registry's own record of a package's manifest, when it keeps one. */
function registeredManifest(engine: AccessUpgradeCheckEngine, packageId: string): unknown {
  const registry = engine.registry as { getPackage?: (id: string) => { manifest?: unknown } | undefined } | undefined;
  return typeof registry?.getPackage === 'function' ? registry.getPackage(packageId)?.manifest : undefined;
}

/** The comparison, where the upgrade plan reads it too (module doc). */
export { accessAdjustmentsToAcknowledge } from '@objectstack/core';

/** The acknowledgement a listed fail-open finding carries (module doc). */
export function accessAdjustmentAcknowledgement(required: boolean): AccessAdjustmentAcknowledgement {
  const id = required ? 'securityAccessUpgradeAdjustmentAcknowledgeRequired' : 'securityAccessUpgradeAdjustmentAcknowledgeUnchanged';
  return { required, key: `messages.${id}`, describe: EN[id] };
}

/** The listing, and the part of it this upgrade asks an acknowledgement for. */
interface DoorAdjustments {
  listed: DoorAccessAdjustment[];
  acknowledge: DoorAccessAdjustment[];
}

/**
 * Each package body of an artifact by its id, for the bases the door reads:
 * every member of a `packages[]` bundle (the upgrade plan's reading,
 * `package-upgrade-environment.ts`), and the artifact's own id. A one-package
 * body is the artifact's own id's body whatever id it carries, and an artifact
 * id no member carries is judged against the whole artifact, as before.
 */
function packageBodiesById(artifact: unknown, packageId: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (artifact === undefined) return out;
  for (const body of stackPackageBodies(artifact)) {
    if (typeof body.id === 'string' && body.id !== '' && !out.has(body.id)) out.set(body.id, body);
  }
  if (!out.has(packageId)) out.set(packageId, artifact);
  return out;
}

/**
 * The adjustment rows of the pairs of every package the upgrade carries, each
 * judged against its own base's incoming body, with that base's installed body
 * as the previous version, and the subset to acknowledge (module doc). A
 * multi-package artifact's members are read as the upgrade plan reads them
 * (`package-upgrade-environment.ts`): the union of the installed and incoming
 * artifacts' package ids, each base against its own body on both sides. A
 * member's installed body is the stored artifact's, else the registry's
 * record (the door refuses an artifact delivering a package another install
 * holds, so the two agree); a member the upgrade removes is judged against an
 * empty app. A base with no installed body (neither the artifact's nor the
 * registry's record) has every fail-open finding asked. `null` when the registry holds no
 * rows to read; a read that threw throws: an unread row is never "no
 * adjustment".
 */
function readDoorAdjustments(
  engine: AccessUpgradeCheckEngine,
  packageId: string,
  incoming: unknown,
  previous: unknown,
): DoorAdjustments | null {
  const registry = engine.registry as AccessAdjustmentRegistry | undefined;
  if (typeof registry?.listItems !== 'function') return null;
  const after = packageBodiesById(incoming, packageId);
  const before = packageBodiesById(previous, packageId);
  const bases = new Set([packageId, ...after.keys(), ...before.keys()]);
  // The upgrade replaces every package of the artifact at once: the incoming side reads them all from it.
  const incomingBodies = new Map([...bases].map((id) => [id, after.get(id)] as const));
  const sides = new Map<string, AppAccessSide | undefined>();
  const sideOf = (key: string, body: () => unknown, beside: () => FieldsBesideApp): AppAccessSide | undefined => {
    if (!sides.has(key)) {
      const read = body();
      sides.set(key, read === undefined ? undefined : appAccessSideOf(read, beside()));
    }
    return sides.get(key);
  };
  const currentOf = (base: string) => sideOf(`after\u0000${base}`, () => after.get(base), () => fieldsBesideApp(registry, base, incomingBodies));
  const previousOf = (base: string) => sideOf(`before\u0000${base}`, () => before.get(base) ?? registeredManifest(engine, base), () => fieldsBesideApp(registry, base));
  const rows = readAccessAdjustmentRows(registry, bases);
  // [ruling 7882563871] Each finding the installed version of its base already
  // gave is marked `unchanged`; with no installed version, none is.
  const findings = classifyAccessUpgradeAdjustments(rows, { current: currentOf, previous: previousOf, ownedByPair: objectsOwnedByPair(registry) });
  const versionOf = (base: string): string | undefined => {
    const body = (before.get(base) ?? registeredManifest(engine, base)) as { version?: unknown } | undefined;
    return typeof body?.version === 'string' && body.version !== '' ? body.version : undefined;
  };
  const basedOnOf = new Map(rows.map((row) => [key([row.base, row.type, row.name]), row.body?.basedOn]));
  const listed = findings.map((f): DoorAccessAdjustment => {
    const basedOn = f.unchanged ? basedOnOf.get(key([f.package, f.type, f.name])) : undefined;
    const installedVersion = f.unchanged ? versionOf(f.package) : undefined;
    return {
      ...f,
      describe: accessAdjustmentSentence(f),
      ...(f.requiresAcknowledgement ? { acknowledgement: accessAdjustmentAcknowledgement(f.unchanged !== true) } : {}),
      ...(typeof basedOn === 'string' && basedOn !== '' ? { basedOn } : {}),
      ...(installedVersion !== undefined ? { installedVersion } : {}),
    };
  });
  return { listed, acknowledge: listed.filter((f) => f.acknowledgement?.required === true) };
}

const stoppedBy = (report: AccessUpgradeReport): AccessUpgradeCheckResult => ({
  outcome: 'stopped',
  stop: report.stopped as AccessUpgradeReportStop,
  reading: report.stoppedReading ?? 'a store the comparison reads',
  ...(report.stoppedError !== undefined ? { error: report.stoppedError } : {}),
});

/** Build the check over sources resolved at every call. */
export function createAccessUpgradeCheck(sources: AccessUpgradeCheckSources): AccessUpgradeCheck {
  return {
    async check(request) {
      const engine = sources.engine();
      const metadata = sources.metadata();
      if (!engine?.registry || !metadata) {
        return {
          outcome: 'stopped',
          stop: 'unbound',
          reading: "the security plugin's data engine and metadata service, which are not bound yet",
        };
      }
      let catalog: SecurityCatalogReader;
      try {
        catalog = createSecurityCatalogReader({ registry: engine.registry as never, metadata: metadata as never });
      } catch (e) {
        return { outcome: 'stopped', stop: 'catalog-unreadable', reading: 'the security catalog', error: (e as Error)?.message };
      }
      const sharingRules = sources.sharingRules();
      const before = await collectAccessUpgradeFindings(engine, {
        catalog, sharingRules, accessAdjustments: false, agentCeiling: false,
      });
      if (before.stopped) return stoppedBy(before);
      const previous = request.previousManifest ?? registeredManifest(engine, request.packageId);
      const after = await collectAccessUpgradeFindings(projectEngine(engine, request.manifest, previous), {
        catalog: projectCatalog(catalog, request.manifest, request.packageId),
        sharingRules: sharingRules ? projectSharingRules(sharingRules, request.manifest, request.packageId) : undefined,
        accessAdjustments: false,
        agentCeiling: false,
      });
      if (after.stopped) return stoppedBy(after);
      const delta = accessUpgradeDelta(before, after);
      let read: DoorAdjustments | null;
      try {
        read = readDoorAdjustments(engine, request.packageId, request.manifest, previous);
      } catch (e) {
        return { outcome: 'stopped', stop: 'adjustments-unreadable', reading: 'the access adjustments in the registry', error: (e as Error)?.message };
      }
      const listed = read?.listed ?? null;
      const acknowledge = read?.acknowledge ?? [];
      const sentences = accessSentencesFor(request.locale, {
        i18n: sources.i18n?.(),
        engine,
        bodiesOf: (base) => [
          packageBodiesById(request.manifest, request.packageId).get(base),
          packageBodiesById(previous, request.packageId).get(base) ?? registeredManifest(engine, base),
        ],
      });
      const adjustments = sentences && listed ? listed.map(sentences.adjustment) : listed;
      // [ruling 7882563871] The subset to acknowledge joins the delta, and so its token.
      delta.adjustments = acknowledge;
      if (!hasAccessUpgradeFindings(delta)) return { outcome: 'clean', adjustments };
      // [#42711] The token first, over the English wording: it digests each
      // adjustment's `describe`, and must not depend on who reads it.
      const findingSet = accessUpgradeDedupKey(delta);
      return { outcome: 'findings', findings: sentences ? sentences.report(delta) : delta, findingSet, adjustments };
    },
  };
}

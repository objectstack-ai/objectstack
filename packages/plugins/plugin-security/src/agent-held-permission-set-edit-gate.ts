// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3] A permission set an AI service account holds is never saved
 * above the agent ceiling: the metadata door's refusal of a `permission` save
 * whose body carries View All, Modify All, View All Fields, the destructive
 * class, a system permission or an admin scope while an account holds the set.
 *
 * ## Why a refusal at the save, when the clamp already holds
 *
 * The guarantee is the clamp at evaluation (`agent-ceiling-clamp.ts`): every
 * set an agent principal holds is read under the ceiling. The assignment
 * refusal (`agent-account-grant-refusal.ts`) is the loud, early answer when a
 * breaching set is given to an account; ADR-0151 D3 says a set "can be edited
 * after it was assigned" and left that edit to the clamp alone. That is the
 * gap this gate closes: an administrator who ticks View All on a set an
 * account holds, meaning to widen it, was answered with a save that took the
 * set's `readScope` away (the spec refuses the two together), so the account
 * fell back to reading its own records only, and every background run on
 * other people's records then skipped. The maintainer's ruling for that edit
 * is a refusal that explains itself: it names the accounts that hold the set
 * and the items that breach, and says how to reach the intent —
 * `readScope: 'org'` on the object, which the clamp keeps (it clears the
 * bypass bits and never the depth), so an account reads every record that
 * way. A set people and accounts hold alike is refused the same way: it has
 * to be split, or the account's assignment removed, first.
 *
 * ## Which saves it judges
 *
 * Every save the protocol runs its authoring gate for on `permission`: a draft
 * save, an active save and a restore (the seam's own contract; the
 * `package-author` channel never meets it). It judges the body as it would be
 * stored, not the difference from the stored one: a held set that already
 * breaches is refused on any save until the breaching items are removed.
 * A body within the ceiling is never read further, so a save that removes the
 * last breaching item is admitted.
 *
 * Permission-set changes a package upgrade brings do not pass through this
 * door; they stay on the clamp alone (refusing them would block the upgrade).
 *
 * ## Who holds the set
 *
 * Read the way `agent-account-grant-refusal.ts` reads holders, from the other
 * end, starting from the AI service accounts: every `sys_user` row reading
 * `principal_kind = agent` (`isAgentAccountRow`), then only those accounts'
 * rows naming the set. An account holds the set directly (a
 * `sys_user_permission_set` row naming it) or through a position whose
 * granted sets name it (a `sys_user_position` row naming such a position;
 * the position's sets as `positionGrantedSets` gives them, the read every
 * resolver of a held position makes). Every read walks keyset pages by id to
 * the end, so no number of other rows can hide an account; people's rows are
 * never read. Each reference is resolved through the security catalog the
 * way the authorization resolver resolves it (ADR-0150 D3/D8), and it holds
 * the set being saved when it resolves to the same holder — the package the
 * save is addressed to, or the environment's own set when it is addressed to
 * none, or the package whose customization pair the save is addressed to
 * (ADR-0146).
 *
 * ## Reads, and what a failed one does
 *
 * Every read is a system read (the gate has no caller session). One rule,
 * the assignment refusal's: what was read is judged, whatever failed.
 *
 *  - An AI account in hand refuses. A reference on an AI account's own row
 *    that the catalog refuses to place (two holders, none named) or cannot
 *    resolve is taken as holding the set: the account is known, only where
 *    its reference points is not, so the save fails closed for it. An AI
 *    account read as a holder (directly, or through a position whose
 *    assignment was read) refuses the save even when another read failed:
 *    a later failure never discards a holder already in hand.
 *  - Only when nothing read shows an AI holder does a failed read (the
 *    accounts, a grant or assignment page, the position catalog, one
 *    position's sets) stand the gate down: one `warn`, and the save proceeds
 *    unjudged. The clamp at evaluation still holds, so an AI account gains
 *    nothing beyond the ceiling either way; the stand-down loses only the
 *    early explanation.
 *
 * ## The envelope
 *
 * `400 VALIDATION_FAILED` (`validationFailure`) with one `fields[]` entry per
 * breaching item, `code: 'invalid_value'`, at the item's path in the body
 * (`objects.<object>.<key>`, `systemPermissions`, `adminScope`), each
 * carrying the holding accounts in `constraint`. No new error code
 * (ADR-0112). `message` is the diagnostic, naming set, accounts and items;
 * `userMessage` (`declaredUserMessage`) is the same refusal composed in the
 * caller's language ladder (`MetadataAuthoringGateContext.userTextLocales`),
 * naming the accounts by their display names and the items in words, each
 * object by its label in the sentence's language (the request's locale, read
 * through the deployment's translations by the metadata route's rule when the
 * plugin hands the gate a {@link LabelsIn}), else its declared label. An
 * account with no display name is named by its id, and an object with no
 * label by its name: the only machine names it can carry.
 */

import {
  isAgentAccountRow,
  positionGrantedSets,
  resolveCatalogReference,
  securityCatalogReaderOf,
  storedPermissionSetScope,
  type SecurityCatalogReader,
  type SecurityCatalogReferenceScope,
} from '@objectstack/core';
import { installedManifestsOf, isPairOf, type InstalledPackageSource } from '@objectstack/metadata-core';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { isPlainRecord } from '@objectstack/spec/data';
import type { ObjectLike } from '@objectstack/spec/system';
import { resolveBundleLocale } from '@objectstack/spec/system';
import { validationFailure } from '@objectstack/types';
import { agentCeilingBreaches } from './agent-ceiling-clamp.js';
import { packagedPermissionSetLockGate, type PermissionSetLockGateContext } from './packaged-permission-set-lock-gate.js';
import { GRANT_OBJECT, GRANT_SET_NAME_FIELD, grantSetNameOf } from './grant-permission-set-name.js';
import { POSITION_ASSIGNMENT_OBJECT, POSITION_FIELD } from './position-catalog-refusal.js';

const USER_OBJECT = 'sys_user';
const HOLDER_FIELD = 'user_id';
/** [ADR-0150 D8 R1] The grant's package column, which the resolver reads the set by. */
const GRANT_PACKAGE_FIELD = 'permission_set_package';
/** The `_packageId` a row rehydrated from `sys_metadata` carries: the environment's own set, not a package. */
const OVERLAY_PROVENANCE_SENTINEL = 'sys_metadata';
/** `sys_user.principal_kind` of an AI service account (`isAgentAccountRow`). */
const AGENT_PRINCIPAL_KIND = 'agent';
/** Rows per keyset page, and ids per `$in` chunk, of the holder reads. Never a bound: every page is read. */
const HOLDER_PAGE_SIZE = 500;
const SYSTEM_CONTEXT = Object.freeze({ isSystem: true });

/** One AI service account that holds the set, and how. */
export interface AgentHolderOfSet {
  id: string;
  /** The account's display name (`sys_user.name`), when it has one. */
  displayName?: string;
  /** Holds the set through a `sys_user_permission_set` row. */
  direct: boolean;
  /** The positions through which it holds the set, by name. */
  positions: string[];
}

/** Context subset of the protocol's `MetadataAuthoringGateContext` this gate consumes. */
export interface AgentHeldPermissionSetGateContext {
  type?: string;
  name: string;
  body: unknown;
  /** [#32656] The caller's language ladder, stated by the write door. */
  userTextLocales?: readonly string[];
  /** [ADR-0150 D2] The package the write is addressed to; absent or `null` for none. */
  packageId?: string | null;
}

interface HolderEngine {
  find?: (object: string, query: any) => Promise<any[]>;
  getSchema?: (object: string) => unknown;
  registry?: unknown;
}

type Logger = { warn?: (msg: string, meta?: any) => void } | undefined;

/**
 * An object document with its labels in `locale`, read through the
 * deployment's translations (the plugin passes `denialLabels`, the metadata
 * route's rule). Absent, or when it answers no label, the declared label
 * names the object.
 */
export type LabelsIn = <T extends ObjectLike>(doc: T, locale: string) => T;

/** One `fields[]` entry of the refusal, typed to the closed ADR-0114 catalog. */
interface AgentHeldFieldError {
  field: string;
  code: FieldErrorCode;
  message: string;
  value: true;
  constraint: { principalKind: 'agent'; accounts: string[]; remedy: { readScope: 'org' } };
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

const accountPhrase = (h: AgentHolderOfSet): string => {
  const how = [
    ...(h.direct ? ['directly'] : []),
    ...h.positions.map((p) => `through position '${p}'`),
  ].join(' and ');
  const who = h.displayName && h.displayName !== h.id ? `'${h.displayName}' (${h.id})` : `'${h.id}'`;
  return `${who} ${how}`;
};

/** The diagnostic an administrator, a log or an AI client reads: set, accounts, items, way through. */
export function agentHeldPermissionSetEditMessage(
  setName: string,
  holders: readonly AgentHolderOfSet[],
  breaches: readonly string[],
): string {
  return (
    `Permission set '${setName}' cannot be saved with ${breaches.join(', ')}: AI service accounts hold it — ` +
    `${holders.map(accountPhrase).join('; ')}. An AI service account never holds View All, Modify All, ` +
    `View All Fields, transfer, restore or purge, a system permission or an admin scope, whatever its ` +
    `permission sets say, so this save would leave the account with less than the set says. To let an AI ` +
    `service account read every record of an object, set that object's readScope to 'org' instead and leave ` +
    `View All off. If people hold this set too and need these items, split it first: give the people a ` +
    `separate set, or remove the account's assignment, then save.`
  );
}

type UserText = Readonly<Record<string, (accounts: string, items: string) => string>>;

/**
 * The refusal addressed to the END USER, in the console's friendly-copy form:
 * the accounts by display name, the items in words, each object by its label
 * (an id or object name only where no display name or label exists). One
 * sentence per locale, picked by the platform's one locale ladder; `en` when
 * none of the caller's locales has one.
 */
const USER_TEXT: UserText = {
  en: (accounts, items) =>
    `This permission set can't be saved with ${items}, because AI service accounts hold it (${accounts}). ` +
    `An AI service account never receives these permissions, so saving would quietly give it less than the set ` +
    `says. To let an AI service account read every record, set the object's read scope to "Entire organization" ` +
    `instead and leave View All off. If people also hold this set and need these permissions, split it first: ` +
    `give the people a separate permission set, or remove the AI account's assignment, then save.`,
  'zh-Hans': (accounts, items) =>
    `此权限集无法保存「${items}」，因为有 AI 服务账号持有它（${accounts}）。AI 服务账号永远不会获得这些权限，` +
    `保存后它实际得到的会比权限集写的少。若要让 AI 服务账号读取全部记录，请把该对象的读取范围设为「全组织」，` +
    `并保持「查看全部」关闭。如果人员也持有此权限集且需要这些权限，请先拆分：为人员另建一个权限集，` +
    `或移除 AI 账号的分配，然后再保存。`,
  'zh-Hant': (accounts, items) =>
    `此權限集無法儲存「${items}」，因為有 AI 服務帳號持有它（${accounts}）。AI 服務帳號永遠不會獲得這些權限，` +
    `儲存後它實際得到的會比權限集寫的少。若要讓 AI 服務帳號讀取全部記錄，請把該物件的讀取範圍設為「全組織」，` +
    `並保持「檢視全部」關閉。如果人員也持有此權限集且需要這些權限，請先拆分：為人員另建一個權限集，` +
    `或移除 AI 帳號的指派，然後再儲存。`,
  ja: (accounts, items) =>
    `AI サービスアカウントが保持しているため（${accounts}）、この権限セットは「${items}」を付けて保存できません。` +
    `AI サービスアカウントはこれらの権限を受け取らないので、保存すると権限セットの記載より少ない権限しか与えられません。` +
    `AI サービスアカウントにすべてのレコードを読ませるには、オブジェクトの読み取り範囲を「組織全体」に設定し、` +
    `「すべて表示」はオフのままにしてください。ユーザーもこの権限セットを保持していてこれらの権限が必要な場合は、` +
    `先に分割してください（ユーザー用に別の権限セットを作るか、AI アカウントの割り当てを外す）。その後で保存してください。`,
};

/** Each item, in words, for the end user. */
const ITEM_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  viewAllRecords: { en: 'View All', 'zh-Hans': '查看全部', 'zh-Hant': '檢視全部', ja: 'すべて表示' },
  modifyAllRecords: { en: 'Modify All', 'zh-Hans': '修改全部', 'zh-Hant': '修改全部', ja: 'すべて変更' },
  viewAllFields: { en: 'View All Fields', 'zh-Hans': '查看全部字段', 'zh-Hant': '檢視全部欄位', ja: 'すべての項目を表示' },
  allowTransfer: { en: 'Transfer', 'zh-Hans': '转移', 'zh-Hant': '轉移', ja: '移管' },
  allowRestoreOwnDeleted: { en: 'Restore', 'zh-Hans': '恢复', 'zh-Hant': '還原', ja: '復元' },
  manageRecycleBin: { en: 'Manage Recycle Bin', 'zh-Hans': '管理回收站', 'zh-Hant': '管理資源回收筒', ja: 'ごみ箱の管理' },
  systemPermissions: { en: 'system permissions', 'zh-Hans': '系统权限', 'zh-Hant': '系統權限', ja: 'システム権限' },
  adminScope: { en: 'an admin scope', 'zh-Hans': '管理范围', 'zh-Hant': '管理範圍', ja: '管理範囲' },
};
const ALL_OBJECTS: Readonly<Record<string, string>> = {
  en: 'all objects', 'zh-Hans': '所有对象', 'zh-Hant': '所有物件', ja: 'すべてのオブジェクト',
};
const ON: Readonly<Record<string, (key: string, object: string) => string>> = {
  en: (key, object) => `${key} on ${object}`,
  'zh-Hans': (key, object) => `${object}的${key}`,
  'zh-Hant': (key, object) => `${object}的${key}`,
  ja: (key, object) => `${object}の${key}`,
};
const LIST_SEPARATOR: Readonly<Record<string, string>> = { en: ', ', 'zh-Hans': '、', 'zh-Hant': '、', ja: '、' };

/**
 * The sentence's language: `text`, the `USER_TEXT` entry the caller's ladder
 * picks, and `requested`, the ladder's own tag that picked it (`zh-CN`), which
 * the object labels are translated in. `en` for both when no entry matches.
 */
function userLocale(locales: readonly (string | null | undefined)[] | undefined): { text: string; requested: string } {
  for (const locale of locales ?? []) {
    if (typeof locale !== 'string' || locale.length === 0) continue;
    const matched = resolveBundleLocale(USER_TEXT, locale);
    if (matched !== undefined) return { text: matched, requested: locale };
  }
  return { text: 'en', requested: 'en' };
}

const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** The object's label in `locale` when `labelsIn` answers one, else its declared label, else its name. */
function objectLabel(engine: HolderEngine, object: string, locale: string, labelsIn?: LabelsIn): string {
  const schema = typeof engine.getSchema === 'function' ? (engine.getSchema(object) as any) : undefined;
  const declared = nonEmpty(schema?.label);
  if (labelsIn) {
    try {
      const translated = nonEmpty(labelsIn({ name: object, ...(declared !== undefined ? { label: declared } : {}) }, locale).label);
      if (translated !== undefined) return translated;
    } catch {
      // A misbehaving translator must not turn the refusal into a 500: the declared label names it.
    }
  }
  return declared ?? object;
}

function itemInWords(
  engine: HolderEngine,
  item: string,
  locale: { text: string; requested: string },
  labelsIn?: LabelsIn,
): string {
  const match = /^objects\.(.+)\.([^.]+)$/.exec(item);
  if (!match) return ITEM_WORDS[item]?.[locale.text] ?? item;
  const [, object, key] = match as unknown as [string, string, string];
  const words = ITEM_WORDS[key]?.[locale.text] ?? key;
  const where = object === '*' ? ALL_OBJECTS[locale.text]! : objectLabel(engine, object, locale.requested, labelsIn);
  return ON[locale.text]!(words, where);
}

/** The refusal's `userMessage`, composed in the caller's language ladder. */
export function agentHeldPermissionSetEditUserMessage(
  holders: readonly AgentHolderOfSet[],
  breaches: readonly string[],
  locales?: readonly (string | null | undefined)[],
  engine: HolderEngine = {},
  labelsIn?: LabelsIn,
): string {
  const locale = userLocale(locales);
  const sep = LIST_SEPARATOR[locale.text]!;
  const accounts = holders.map((h) => h.displayName ?? h.id).join(sep);
  const items = breaches.map((b) => itemInWords(engine, b, locale, labelsIn)).join(sep);
  return USER_TEXT[locale.text]!(accounts, items);
}

/** The refusal: `VALIDATION_FAILED` (400), one `invalid_value` entry per breaching item, with `userMessage`. */
export function agentHeldPermissionSetEditError(
  setName: string,
  holders: readonly AgentHolderOfSet[],
  breaches: readonly string[],
  locales?: readonly (string | null | undefined)[],
  engine?: HolderEngine,
  labelsIn?: LabelsIn,
): Error {
  const message = agentHeldPermissionSetEditMessage(setName, holders, breaches);
  const accounts = holders.map((h) => h.id);
  const fields: AgentHeldFieldError[] = breaches.map((item) => ({
    field: item,
    code: 'invalid_value',
    message,
    value: true,
    constraint: { principalKind: 'agent', accounts, remedy: { readScope: 'org' } },
  }));
  const error = validationFailure(message, fields) as Error & { userMessage?: string };
  error.userMessage = agentHeldPermissionSetEditUserMessage(holders, breaches, locales, engine, labelsIn);
  return error;
}

// ---------------------------------------------------------------------------
// The holders
// ---------------------------------------------------------------------------

/** The holder address of a catalog definition: its package, or `undefined` for the environment's own set. */
function holderAddress(packageId: unknown): string | undefined {
  return typeof packageId === 'string' && packageId !== '' && packageId !== OVERLAY_PROVENANCE_SENTINEL
    ? packageId
    : undefined;
}

/**
 * Does a reference to `name` in `scope` resolve to the set being saved (held
 * by `target`)? See the module note, "Who holds the set".
 */
async function referenceHoldsSavedSet(
  catalog: SecurityCatalogReader,
  engine: HolderEngine,
  name: string,
  scope: SecurityCatalogReferenceScope | undefined,
  target: string | undefined,
): Promise<boolean> {
  let answer;
  try {
    answer = await resolveCatalogReference(catalog, 'permission', name, scope);
  } catch {
    return true;
  }
  if (answer.status === 'refused') return true;
  if (answer.status === 'not-found') {
    // A set the catalog does not serve yet (its first save): the reference
    // names it when its package column names the same holder, or none.
    const column = holderAddress(scope?.packageId);
    return column === undefined || column === target;
  }
  const holder = holderAddress(answer.entry.packageId);
  if (holder === target) return true;
  if (target === undefined || holder === undefined) return false;
  return isPairOf(target, holder, installedManifestsOf(engine.registry as InstalledPackageSource | undefined));
}

const stringId = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;

const messageOf = (e: unknown): string => (e as Error)?.message ?? String(e);

/**
 * Every row of `object` matching `where`, in keyset pages by id (the walk the
 * service-account sweeps take): no bound, so no holder is ever cut off behind
 * a page of others. A page that fails ends the walk with what was read and
 * the failure, for the caller to judge.
 */
async function readAllRows(
  engine: HolderEngine,
  object: string,
  where: Record<string, unknown>,
): Promise<{ rows: any[]; failed?: string }> {
  const rows: any[] = [];
  let after: string | undefined;
  for (;;) {
    let page: any[];
    try {
      const found = await engine.find!(object, {
        where: { ...where, ...(after !== undefined ? { id: { $gt: after } } : {}) },
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: HOLDER_PAGE_SIZE,
        context: SYSTEM_CONTEXT,
      });
      page = Array.isArray(found) ? found : [];
    } catch (e) {
      return { rows, failed: `${object}: ${messageOf(e)}` };
    }
    rows.push(...page);
    if (page.length < HOLDER_PAGE_SIZE) return { rows };
    const last = stringId(page[page.length - 1]?.id);
    if (last === undefined || last === after) return { rows, failed: `${object}: a full page carries no id to page on` };
    after = last;
  }
}

/** `ids` in `$in` chunks of one page each. */
const chunksOf = (ids: readonly string[]): string[][] => {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += HOLDER_PAGE_SIZE) out.push(ids.slice(i, i + HOLDER_PAGE_SIZE));
  return out;
};

/**
 * What the holder read found: the AI service accounts that hold the set, and,
 * when a read failed, which one. The holders are everything the reads that
 * succeeded show; the gate judges them whatever failed (module note, "Reads,
 * and what a failed one does").
 */
export interface AgentHoldersRead {
  holders: AgentHolderOfSet[];
  /** The first read that failed, when one did. */
  degraded?: string;
}

/**
 * The AI service accounts that hold the set `name` (as addressed to
 * `target`), directly or through a position, in id order. The AI service
 * accounts are read first (`sys_user` where `principal_kind = agent`), then
 * only their grant and position rows naming the set, so people's rows are
 * never read and no count of them can hide an account. Never throws for a
 * failed read: it reports it in `degraded`, beside what the other reads found.
 */
export async function agentHoldersOfPermissionSet(
  engine: HolderEngine,
  catalog: SecurityCatalogReader,
  name: string,
  target: string | undefined,
): Promise<AgentHoldersRead> {
  if (typeof engine.find !== 'function') return { holders: [] };
  if (typeof engine.getSchema === 'function' && !engine.getSchema(USER_OBJECT)) return { holders: [] };
  let degraded: string | undefined;
  const fail = (reason: string) => {
    degraded ??= reason;
  };

  // The AI service accounts, first.
  const agents = new Map<string, { displayName?: string; direct: boolean; positions: Set<string> }>();
  const users = await readAllRows(engine, USER_OBJECT, { principal_kind: AGENT_PRINCIPAL_KIND });
  if (users.failed) fail(users.failed);
  for (const user of users.rows) {
    const id = stringId(user?.id);
    if (id === undefined || !isAgentAccountRow(user)) continue;
    const displayName = typeof user?.name === 'string' && user.name.trim() !== '' ? user.name.trim() : undefined;
    agents.set(id, { ...(displayName !== undefined ? { displayName } : {}), direct: false, positions: new Set() });
  }
  if (agents.size === 0) return { holders: [], ...(degraded ? { degraded } : {}) };
  const agentIds = [...agents.keys()];

  // Directly: an account's grant row naming the set, read at the package it stores.
  for (const ids of chunksOf(agentIds)) {
    const grants = await readAllRows(engine, GRANT_OBJECT, { [GRANT_SET_NAME_FIELD]: name, [HOLDER_FIELD]: { $in: ids } });
    if (grants.failed) fail(grants.failed);
    for (const row of grants.rows) {
      if (grantSetNameOf(row) !== name) continue;
      const held = agents.get(stringId(row?.[HOLDER_FIELD]) ?? '');
      if (!held || held.direct) continue;
      const scope = storedPermissionSetScope(row?.[GRANT_PACKAGE_FIELD]);
      if (await referenceHoldsSavedSet(catalog, engine, name, scope, target)) held.direct = true;
    }
  }

  // Through a position: every position whose granted sets name it.
  const positions: string[] = [];
  let catalogPositions: Awaited<ReturnType<SecurityCatalogReader['list']>> = [];
  try {
    catalogPositions = await catalog.list('position');
  } catch (e) {
    fail(`position catalog: ${messageOf(e)}`);
  }
  for (const position of catalogPositions) {
    let sets;
    try {
      ({ sets } = await positionGrantedSets(catalog, position));
    } catch (e) {
      fail(`position '${position.name}': ${messageOf(e)}`);
      continue;
    }
    for (const set of sets) {
      if (set.name !== name) continue;
      if (await referenceHoldsSavedSet(catalog, engine, name, set.scope, target)) {
        positions.push(position.name);
        break;
      }
    }
  }
  if (positions.length > 0) {
    const named = [...new Set(positions)];
    for (const ids of chunksOf(agentIds)) {
      const assignments = await readAllRows(engine, POSITION_ASSIGNMENT_OBJECT, {
        [POSITION_FIELD]: { $in: named },
        [HOLDER_FIELD]: { $in: ids },
      });
      if (assignments.failed) fail(assignments.failed);
      for (const row of assignments.rows) {
        const held = agents.get(stringId(row?.[HOLDER_FIELD]) ?? '');
        const position = typeof row?.[POSITION_FIELD] === 'string' ? row[POSITION_FIELD] : undefined;
        if (!held || position === undefined || !named.includes(position)) continue;
        held.positions.add(position);
      }
    }
  }

  const holders: AgentHolderOfSet[] = [];
  for (const [id, held] of agents) {
    if (!held.direct && held.positions.size === 0) continue;
    holders.push({
      id,
      ...(held.displayName !== undefined ? { displayName: held.displayName } : {}),
      direct: held.direct,
      positions: [...held.positions].sort(),
    });
  }
  holders.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { holders, ...(degraded ? { degraded } : {}) };
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

/**
 * The second half of every agent-held refusal: `breaches` (non-empty) is what
 * the set `name` would carry above the agent ceiling once saved; read who
 * holds the set as addressed to `target` and throw the refusal when an AI
 * service account does. One rule for a failed read (module note, "Reads, and
 * what a failed one does"): an AI account in hand refuses; with none in hand
 * a failed read stands the judgement down at `warn`. Shared by the
 * `permission` gate below and the `permission_extension` gate
 * (`permission-extension-agent-ceiling-gate.ts`), so the two doors read
 * holders and refuse in one way.
 */
export async function refuseAgentHeldBreaches(
  engine: HolderEngine,
  subject: {
    name: string;
    target: string | undefined;
    breaches: readonly string[];
    userTextLocales?: readonly string[];
  },
  logger?: Logger,
  labelsIn?: LabelsIn,
): Promise<void> {
  const { name, target, breaches } = subject;
  if (breaches.length === 0) return;
  const catalog = securityCatalogReaderOf(engine);
  if (!catalog) return;
  let read: AgentHoldersRead;
  try {
    read = await agentHoldersOfPermissionSet(engine, catalog, name, target);
  } catch (e) {
    // A throw the read does not report itself (a defect, not a failed read): nothing is in hand.
    read = { holders: [], degraded: messageOf(e) };
  }
  const { holders, degraded } = read;
  // What was read is judged, whatever failed: an AI account in hand refuses.
  if (holders.length === 0) {
    if (degraded !== undefined) {
      logger?.warn?.(
        `[security] the holders of permission set '${name}' could not all be read, and none read is an AI ` +
          'service account, so its save was NOT checked against the agent ceiling for AI service accounts — it ' +
          "proceeds; the ceiling is still held when an account's sets are evaluated",
        { name, error: degraded },
      );
    }
    return;
  }
  throw agentHeldPermissionSetEditError(name, holders, breaches, subject.userTextLocales, engine, labelsIn);
}

/**
 * The gate for `permission` saves: refuse a body above the agent ceiling when
 * an AI service account holds the set (module note). Composed with the
 * packaged-permission-set lock by `registerPermissionSetSaveGates`, because
 * the protocol keeps one authoring gate per type.
 */
export function agentHeldPermissionSetEditGate(engine: HolderEngine | null | undefined, logger?: Logger, labelsIn?: LabelsIn) {
  return async (ctx: AgentHeldPermissionSetGateContext): Promise<void> => {
    if (!engine || !isPlainRecord(ctx?.body) || typeof ctx?.name !== 'string' || ctx.name === '') return;
    await refuseAgentHeldBreaches(engine, {
      name: ctx.name,
      target: holderAddress(ctx.packageId ?? undefined),
      breaches: agentCeilingBreaches(ctx.body),
      ...(ctx.userTextLocales !== undefined ? { userTextLocales: ctx.userTextLocales } : {}),
    }, logger, labelsIn);
  };
}

/**
 * Wire the `permission` authoring gates onto the metadata protocol's
 * pre-persistence seam, in order: the packaged-permission-set lock
 * (`packaged-permission-set-lock-gate.ts`), then this gate. One registration,
 * because the protocol keeps one authoring gate per type and a second
 * registration replaces the first. Feature-detected, as the sibling gates
 * are: a protocol without the seam keeps its behavior, and the call answers
 * `false`.
 */
export function registerPermissionSetSaveGates(protocol: any, ql: any, logger?: Logger, labelsIn?: LabelsIn): boolean {
  if (!protocol || typeof protocol.registerAuthoringGate !== 'function') return false;
  const lock = packagedPermissionSetLockGate(protocol, ql);
  const agentHeld = agentHeldPermissionSetEditGate(ql, logger, labelsIn);
  protocol.registerAuthoringGate('permission', async (ctx: PermissionSetLockGateContext) => {
    await lock(ctx);
    await agentHeld(ctx as AgentHeldPermissionSetGateContext);
  });
  return true;
}

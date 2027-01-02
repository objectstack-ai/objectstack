// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The vendor ids whose binding was removed here (ADR-0166 D8 rules 5 and 11).
 *
 * A directory sync creates an account for every vendor id bound to no one. A
 * binding that was unlinked, ended by a password reset or deleted with its
 * person leaves exactly that, and the next run would undo the act. So every
 * removal of a binding of a bind-only provider leaves the vendor's id behind,
 * and the directory door creates nobody for it.
 *
 * ## One seam
 *
 * A `beforeDelete` hook on `sys_account`: the person's unlink, an
 * administrator's, both password resets, the vendor's user deletion (which
 * deletes the bindings before the person) and a cascade all delete the row
 * through the engine, so none of them can forget it. The operator's reset
 * (`os user set-password`) does so in a process that mounts no auth plugin, so
 * `setOperatorPassword` registers the hook for the time it runs. The record is written before the row goes,
 * in whatever unit of work the deletion runs in: a record the store refuses
 * refuses the deletion, and a deletion that is rolled back takes its record with
 * it. Where no unit of work is open and the delete then fails, the record stands
 * beside a binding that is still there. The door asks for the binding first, so
 * a record of that id is inert; one under no key stops the provider's creations
 * until it is dropped, as any other.
 *
 * ## What is kept
 *
 * One `sys_verification` row per id, as the unlink record is kept
 * (`implicit-account-linking.ts`): the provider, a keyed digest of the vendor's
 * id and the time. The vendor's administrators choose these ids, and one may be
 * a name or a staff number, so the id itself is never stored, and nothing says
 * whose it was. The digest's key is the platform's secret-store key
 * (`ICryptoProvider.keyedDigest`), which does not change with the deployment's
 * auth secret.
 *
 * Where that key is replaced all the same, no record of the old one can match
 * again, and "no record" would read as "never removed here". So the identifier
 * also carries a mark of the key, and while a provider has a record under
 * another mark its ids cannot be read: the door creates nobody until a platform
 * administrator drops the records that mark cannot answer for. Those under the
 * present key stay.
 *
 * Where the id cannot be digested at all (no crypto provider, or one that does
 * not answer), the binding goes all the same: a reset or an unlink may be what
 * cuts a stranger off, and is not refused for the sake of a later sync. It
 * leaves one record under no key, with that same effect (ADR-0166 D8 rule 11,
 * the note of 2027-01-01).
 *
 * ## What ends it
 *
 * The id bound again: the person's own explicit link, or a creation a platform
 * administrator allowed. A platform administrator may also drop the records of
 * one provider, those the present key cannot compare or every one. Nothing else
 * does, a provider entry that is missing included. What is dropped is forgotten,
 * so the drop leaves a mark that the sync's list is owed: it creates nobody
 * unasked until a platform administrator has confirmed a list
 * ({@link owedList}).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { SystemObjectName } from '@objectstack/spec/system';
import { resolveAttributedUserId } from './auth-actor-attribution.js';

const ACCOUNT = SystemObjectName.ACCOUNT;
const VERIFICATION = SystemObjectName.VERIFICATION;
const AUDIT = 'sys_audit_log';
const SYSTEM = { context: { isSystem: true, positions: [], permissions: [] } } as const;

/** The `sys_verification.identifier` namespace of these records. */
const PREFIX = 'directory-id-removed';

/** As the unlink record's: the vendor library's sweep deletes by expiry, so it has to be finite. */
const TTL_MS = 100 * 365 * 24 * 60 * 60 * 1000;

/**
 * The mark a drop leaves. This identifier and that of a record under no key say
 * nothing secret, so each ends in random characters.
 */
const LIST_OWED = 'directory-list-owed';

/** How long the crypto provider has for one digest. A removal and the door's turn wait for it. */
export const DIGEST_TIME_LIMIT_MS = 10_000;

/** How many ids one read asks for. */
const ID_PAGE = 500;

/** The engine surface this module uses. */
export interface RememberedIdEngine {
  find(object: string, query?: unknown, options?: unknown): Promise<unknown>;
  insert(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  delete(object: string, options?: unknown): Promise<unknown>;
  getKeyedDigest?(): ((plain: string) => Promise<string>) | undefined;
  getSchema?(object: string): unknown;
  /** `ObjectQL.runAwaitedAfterOpenUnitsCommit`. */
  runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>): Promise<void>;
}

const providerPrefix = (providerId: string): string => `${PREFIX}:${encodeURIComponent(providerId)}:`;

const NO_CRYPTO_PROVIDER =
  '[auth] the ids of removed sign-in methods can be neither recorded nor compared: no crypto provider is wired on the data engine '
  + '(engine.setCryptoProvider), so there is no key to digest them with';

/**
 * The crypto provider's digest, which counts as not answering after
 * {@link DIGEST_TIME_LIMIT_MS}. An error is said in this module's words: the
 * provider's own could repeat the id.
 */
function digestOf(engine: RememberedIdEngine): ((plain: string) => Promise<string>) | undefined {
  const digest = engine.getKeyedDigest?.();
  if (!digest) return undefined;
  return async (plain) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('the crypto provider did not answer in time')), DIGEST_TIME_LIMIT_MS);
    });
    try {
      return await Promise.race([
        Promise.resolve().then(() => digest(plain)).catch((error: unknown) => {
          throw new Error(`the crypto provider could not make a digest (${(error as Error)?.name ?? 'error'})`);
        }),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The record's identifier. Throws when the deployment has no key to digest the id with. */
async function identifierFor(engine: RememberedIdEngine, providerId: string, accountId: string): Promise<string> {
  const digest = digestOf(engine);
  if (!digest) {
    throw new Error(NO_CRYPTO_PROVIDER);
  }
  return `${providerPrefix(providerId)}${await keyMark(digest)}:${await digest(JSON.stringify([PREFIX, providerId, accountId]))}`;
}

/** Stands where the mark of the key stands in a record of a removal made with no key. No key's mark has a hyphen. */
const NO_KEY = 'no-key';

/**
 * What tells one digest key from another: the end of the digest of a fixed
 * text. Its start names the algorithm (`ICryptoProvider.keyedDigest`) and is
 * the same under every key.
 */
const keyMark = async (digest: (plain: string) => Promise<string>): Promise<string> => (await digest(`${PREFIX}:key`)).slice(-12);

/** The records of this provider that the present key did not make. */
const underAnotherKey = async (digest: (plain: string) => Promise<string>, providerId: string): Promise<Record<string, unknown>> => ({
  identifier: { $startsWith: providerPrefix(providerId), $notContains: `:${await keyMark(digest)}:` },
});

/** Throws while the provider has a record another key wrote; see the head of this file. */
async function assertOneKey(engine: RememberedIdEngine, providerId: string): Promise<void> {
  const digest = digestOf(engine);
  // With no key at all, `identifierFor` says so.
  if (!digest) return;
  const other = rows(await engine.find(VERIFICATION, { where: await underAnotherKey(digest, providerId), fields: ['id'], limit: 1 }, SYSTEM));
  if (other.length > 0) {
    throw new Error(
      `the ids removed from '${providerId}' were recorded under another crypto key, or under none, and cannot be compared any more; `
        + 'a platform administrator has to drop these records (dropRemovedIds, which: unreadable) and to confirm the list of the sync\'s next run',
    );
  }
}

const rows = (found: unknown): Array<Record<string, unknown>> =>
  Array.isArray(found) ? (found as Array<Record<string, unknown>>) : [];

/** When the binding of this id was removed here, or `null` when no record stands. Throws when it cannot be read. */
export async function readRememberedId(engine: RememberedIdEngine, providerId: string, accountId: string): Promise<Date | null> {
  await assertOneKey(engine, providerId);
  const identifier = await identifierFor(engine, providerId, accountId);
  const [row] = rows(await engine.find(VERIFICATION, { where: { identifier }, fields: ['id', 'created_at'], limit: 1 }, SYSTEM));
  return row ? new Date(row.created_at as string | number | Date) : null;
}

/**
 * Of these ids, the ones whose binding was removed here, with the time. Throws
 * when they cannot be read. `identifier` is never read back (the object keeps it
 * internal), so an answer does not say which id it is for: a page with an answer
 * is halved until it is one id. Few ids are ever removed, so most pages are one read.
 */
export async function readRememberedIds(engine: RememberedIdEngine, providerId: string, accountIds: readonly string[]): Promise<Map<string, Date>> {
  await assertOneKey(engine, providerId);
  const removed = new Map<string, Date>();
  const ask = async (page: ReadonlyArray<readonly [accountId: string, identifier: string]>): Promise<void> => {
    if (page.length === 0) return;
    const found = rows(await engine.find(
      VERIFICATION,
      { where: { identifier: { $in: page.map(([, identifier]) => identifier) } }, fields: ['id', 'created_at'], limit: 1 },
      SYSTEM,
    ));
    if (found.length === 0) return;
    if (page.length === 1) {
      removed.set(page[0]![0], new Date(found[0]!.created_at as string | number | Date));
      return;
    }
    const half = page.length >> 1;
    await ask(page.slice(0, half));
    await ask(page.slice(half));
  };
  for (let from = 0; from < accountIds.length; from += ID_PAGE) {
    const ids = accountIds.slice(from, from + ID_PAGE);
    await ask(await Promise.all(ids.map(async (id) => [id, await identifierFor(engine, providerId, id)] as const)));
  }
  return removed;
}

/** Record the id, or, where it cannot be digested, that one was removed. Throws when the store takes neither. */
async function rememberId(engine: RememberedIdEngine, providerId: string, accountId: string, logger: RememberedIdHookOptions['logger']): Promise<void> {
  let identifier: string;
  let unreadable = false;
  try {
    identifier = await identifierFor(engine, providerId, accountId);
  } catch (error) {
    unreadable = true;
    identifier = `${providerPrefix(providerId)}${NO_KEY}:`;
    const named = encodeURIComponent(providerId);
    logger?.warn(
      `[auth] a sign-in method of '${named}' was removed and its id could not be recorded: there is no crypto key to digest it with, or the crypto provider did not answer. A directory sync of '${named}' creates nobody until a platform administrator drops the records it cannot read.`,
      { providerId, error: (error as Error)?.message },
    );
  }
  if ((await writeRecord(engine, providerId, identifier)) && unreadable) await auditUnreadable(engine, providerId, logger);
}

/**
 * The record that stops a provider's creations, in the audit log: when the
 * first one came, for whoever has to drop it. Written once the removal's unit
 * of work is committed, because a refused insert inside it would undo the
 * removal on PostgreSQL, whoever catches it.
 */
async function auditUnreadable(engine: RememberedIdEngine, providerId: string, logger: RememberedIdHookOptions['logger']): Promise<void> {
  if (!engine.getSchema?.(AUDIT)) return;
  const userId = await resolveAttributedUserId();
  const write = async (): Promise<void> => {
    try {
      await engine.insert(
        AUDIT,
        {
          action: 'create',
          user_id: userId ?? null,
          ...(userId ? { actor: userId } : {}),
          object_name: VERIFICATION,
          record_id: null,
          metadata: JSON.stringify({ event: 'directory.removed_id_unreadable', provider_id: providerId }),
        },
        SYSTEM,
      );
    } catch (error) {
      logger?.warn(`[auth] the ${AUDIT} row 'directory.removed_id_unreadable' was NOT written; treat this line as the record`, {
        providerId,
        error: (error as Error)?.message,
      });
    }
  };
  await (engine.runAwaitedAfterOpenUnitsCommit ? engine.runAwaitedAfterOpenUnitsCommit(write) : write());
}

/** Answers whether the record is new. An identifier that names no id gets its random end here. */
async function writeRecord(engine: RememberedIdEngine, providerId: string, identifier: string): Promise<boolean> {
  const open = identifier.endsWith(':');
  const standing = rows(await engine.find(VERIFICATION, { where: { identifier: open ? { $startsWith: identifier } : identifier }, fields: ['id'], limit: 1 }, SYSTEM));
  if (standing.length > 0) return false;
  const now = new Date();
  await engine.insert(
    VERIFICATION,
    {
      identifier: open ? `${identifier}${randomUUID()}` : identifier,
      value: JSON.stringify({ providerId, removedAt: now.toISOString() }),
      expires_at: new Date(now.getTime() + TTL_MS),
      created_at: now,
      updated_at: now,
    },
    SYSTEM,
  );
  return true;
}

/** Drop the record of one id. */
export async function forgetId(engine: RememberedIdEngine, providerId: string, accountId: string): Promise<void> {
  const identifier = await identifierFor(engine, providerId, accountId);
  await engine.delete(VERIFICATION, { where: { identifier }, multi: true, ...SYSTEM });
}

const listOwed = (providerId: string): string => `${LIST_OWED}:${encodeURIComponent(providerId)}:`;

/**
 * The name of the last drop of this provider's records, when no platform
 * administrator has confirmed a list since; `null` when no list is owed.
 */
export async function owedList(engine: RememberedIdEngine, providerId: string): Promise<string | null> {
  const [row] = rows(await engine.find(VERIFICATION, { where: { identifier: { $startsWith: listOwed(providerId) } }, fields: ['id'], limit: 1 }, SYSTEM));
  return row ? String(row.id) : null;
}

/** Part of a drop, in its unit of work. A later drop takes the place of an earlier one. */
export async function oweList(engine: RememberedIdEngine, providerId: string): Promise<string | null> {
  await settleList(engine, providerId);
  await writeRecord(engine, providerId, listOwed(providerId));
  return owedList(engine, providerId);
}

/** A platform administrator confirmed a list. */
export async function settleList(engine: RememberedIdEngine, providerId: string): Promise<void> {
  await engine.delete(VERIFICATION, { where: { identifier: { $startsWith: listOwed(providerId) } }, multi: true, ...SYSTEM });
}

/** How many rows a delete of many took, where the store says so. */
const countOf = (deleted: unknown): number | null => (typeof deleted === 'number' ? deleted : null);

/** Drop what the present key cannot compare, and keep the rest. Throws when there is no key to tell them apart. */
export async function forgetUnreadableIds(engine: RememberedIdEngine, providerId: string): Promise<number | null> {
  const digest = digestOf(engine);
  if (!digest) throw new Error(NO_CRYPTO_PROVIDER);
  return countOf(await engine.delete(VERIFICATION, { where: await underAnotherKey(digest, providerId), multi: true, ...SYSTEM }));
}

/** Drop every record of one provider. */
export async function forgetProvidersIds(engine: RememberedIdEngine, providerId: string): Promise<number | null> {
  return countOf(await engine.delete(VERIFICATION, { where: { identifier: { $startsWith: providerPrefix(providerId) } }, multi: true, ...SYSTEM }));
}

const silent = new AsyncLocalStorage<true>();

/**
 * Run `fn` with its removed bindings left unrecorded: the one removal that says
 * the id is someone else's now (ADR-0166 D8 rule 10, the answer "no").
 */
export function withoutRememberingIds<T>(fn: () => Promise<T>): Promise<T> {
  return silent.run(true, fn);
}

interface HookContext {
  object?: string;
  previous?: unknown;
  result?: unknown;
}

export interface RememberedIdHookOptions {
  packageId: string;
  /**
   * The bind-only providers as they stand now; an id of any other provider is
   * never recorded. Left out by a process that reads no sign-in configuration:
   * it records every linked provider's, and the door reads only its own.
   */
  bindOnlyProviderIds?(): ReadonlySet<string>;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
}

/** The engine these hooks are registered on. */
export interface RememberedIdHost extends RememberedIdEngine {
  registerHook(event: string, handler: (ctx: unknown) => Promise<void>, options?: { object?: string; packageId?: string }): void;
}

/** Register the record and its end on an ObjectQL engine. */
export function registerRememberedIds(
  engine: RememberedIdHost,
  opts: RememberedIdHookOptions,
): void {
  const bindingOf = (row: unknown): { providerId: string; accountId: string } | undefined => {
    const r = (row ?? {}) as Record<string, unknown>;
    const providerId = r.provider_id;
    const accountId = r.account_id;
    if (typeof providerId !== 'string' || typeof accountId !== 'string' || !accountId) return undefined;
    const recorded = opts.bindOnlyProviderIds ? opts.bindOnlyProviderIds().has(providerId) : providerId !== 'credential';
    return recorded ? { providerId, accountId } : undefined;
  };
  const options = { object: ACCOUNT, packageId: opts.packageId };

  engine.registerHook(
    'beforeDelete',
    async (raw) => {
      const ctx = raw as HookContext;
      if (ctx.object !== ACCOUNT || silent.getStore()) return;
      const binding = bindingOf(ctx.previous);
      if (binding) await rememberId(engine, binding.providerId, binding.accountId, opts.logger);
    },
    options,
  );

  engine.registerHook(
    'afterInsert',
    async (raw) => {
      const ctx = raw as HookContext;
      if (ctx.object !== ACCOUNT) return;
      const binding = bindingOf(ctx.result);
      if (!binding) return;
      try {
        await forgetId(engine, binding.providerId, binding.accountId);
      } catch (error) {
        // Inert while the binding stands, and written anew when it goes.
        opts.logger?.warn('[auth] could not clear the record of a removed sign-in method after it was linked again', {
          providerId: binding.providerId,
          error: (error as Error)?.message,
        });
      }
    },
    options,
  );
}

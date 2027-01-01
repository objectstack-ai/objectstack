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
 * through the engine, so none of them can forget it. The record is written
 * before the row goes, in whatever unit of work the deletion runs in: a record
 * that cannot be written refuses the deletion, and a deletion that is rolled
 * back takes its record with it. Where no unit of work is open and the delete
 * then fails, the record stands beside a binding that is still there; the door
 * asks for the binding first, so that is inert.
 *
 * The operator's reset (`os user set-password`) deletes the rows in a process of
 * its own, which mounts no auth plugin and so no hook: the command registers the
 * record itself ({@link recordOperatorRemovals}).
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
 * administrator drops that provider's records.
 *
 * A removal by the operator's reset where no key can be resolved leaves one
 * record under no key, which has the same effect. It is what a locked-out
 * deployment gets in place of a refused reset.
 *
 * ## What ends it
 *
 * The id bound again: the person's own explicit link, or a creation a platform
 * administrator allowed. A platform administrator may also drop every record of
 * one provider. Nothing else does, a provider entry that is missing included.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { SystemObjectName } from '@objectstack/spec/system';

const ACCOUNT = SystemObjectName.ACCOUNT;
const VERIFICATION = SystemObjectName.VERIFICATION;
const SYSTEM = { context: { isSystem: true, positions: [], permissions: [] } } as const;

/** The `sys_verification.identifier` namespace of these records. */
const PREFIX = 'directory-id-removed';

/** As the unlink record's: the vendor library's sweep deletes by expiry, so it has to be finite. */
const TTL_MS = 100 * 365 * 24 * 60 * 60 * 1000;

/** How many ids one read asks for. */
const ID_PAGE = 500;

/** The engine surface this module uses. */
export interface RememberedIdEngine {
  find(object: string, query?: unknown, options?: unknown): Promise<unknown>;
  insert(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  delete(object: string, options?: unknown): Promise<unknown>;
  getKeyedDigest?(): ((plain: string) => Promise<string>) | undefined;
}

const providerPrefix = (providerId: string): string => `${PREFIX}:${encodeURIComponent(providerId)}:`;

/** The record's identifier. Throws when the deployment has no key to digest the id with. */
async function identifierFor(engine: RememberedIdEngine, providerId: string, accountId: string): Promise<string> {
  const digest = engine.getKeyedDigest?.();
  if (!digest) {
    throw new Error(
      '[auth] the id of a removed sign-in method cannot be recorded: no crypto provider is wired on the data engine '
        + '(engine.setCryptoProvider), so there is no key to digest it with',
    );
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

/** Throws while the provider has a record another key wrote; see the head of this file. */
async function assertOneKey(engine: RememberedIdEngine, providerId: string): Promise<void> {
  const digest = engine.getKeyedDigest?.();
  // With no key at all, `identifierFor` says so.
  if (!digest) return;
  const mark = `:${await keyMark(digest)}:`;
  const other = rows(await engine.find(
    VERIFICATION,
    { where: { identifier: { $startsWith: providerPrefix(providerId), $notContains: mark } }, fields: ['id'], limit: 1 },
    SYSTEM,
  ));
  if (other.length > 0) {
    throw new Error(
      `the ids removed from '${providerId}' were recorded under another crypto key, or under none, and cannot be compared any more; `
        + 'a platform administrator has to drop these records (dropRemovedIds) and confirm the next list of people',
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

/** Record the id, unless it is recorded already. Throws when it cannot. */
export async function rememberId(engine: RememberedIdEngine, providerId: string, accountId: string): Promise<void> {
  await writeRecord(engine, providerId, await identifierFor(engine, providerId, accountId));
}

/** Record that an id of this provider was removed with no key to say which; see the head of this file. */
async function rememberWithoutKey(engine: RememberedIdEngine, providerId: string): Promise<void> {
  await writeRecord(engine, providerId, `${providerPrefix(providerId)}${NO_KEY}:`);
}

async function writeRecord(engine: RememberedIdEngine, providerId: string, identifier: string): Promise<void> {
  const standing = rows(await engine.find(VERIFICATION, { where: { identifier }, fields: ['id'], limit: 1 }, SYSTEM));
  if (standing.length > 0) return;
  const now = new Date();
  await engine.insert(
    VERIFICATION,
    {
      identifier,
      value: JSON.stringify({ providerId, removedAt: now.toISOString() }),
      expires_at: new Date(now.getTime() + TTL_MS),
      created_at: now,
      updated_at: now,
    },
    SYSTEM,
  );
}

/** Drop the record of one id. */
export async function forgetId(engine: RememberedIdEngine, providerId: string, accountId: string): Promise<void> {
  const identifier = await identifierFor(engine, providerId, accountId);
  await engine.delete(VERIFICATION, { where: { identifier }, multi: true, ...SYSTEM });
}

/** Drop every record of one provider. */
export async function forgetProvidersIds(engine: RememberedIdEngine, providerId: string): Promise<void> {
  await engine.delete(VERIFICATION, { where: { identifier: { $startsWith: providerPrefix(providerId) } }, multi: true, ...SYSTEM });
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
  /** The bind-only providers as they stand now; an id of any other provider is never recorded. */
  bindOnlyProviderIds(): ReadonlySet<string>;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
}

/** What a person is told when a removal is refused because its record cannot be written. */
export const REMOVAL_NOT_RECORDED_MESSAGE =
  'This sign-in method was not removed, because the system could not record the removal. Ask whoever runs this system to read its log.';

/**
 * The refusal of a removal, as the vendor's own error, so that both unlink doors
 * and a deletion of the person answer 503 with a sentence. A reset has set the
 * password by then: the person's own answers this error and ends no further
 * link, an administrator's reports itself incomplete. What to do is in the log:
 * the person who asked can rarely do it.
 */
async function unrecorded(
  engine: RememberedIdEngine,
  providerId: string,
  cause: unknown,
  logger: RememberedIdHookOptions['logger'],
): Promise<Error> {
  logger?.warn(
    engine.getKeyedDigest?.()
      ? '[auth] a sign-in method was not removed: its record could not be written. Check that the auth store (sys_verification) is writable and that the crypto provider answers, then remove it again.'
      : '[auth] a sign-in method was not removed: no crypto provider is wired on the data engine, so there is no key to record its id with. Hand the engine one with `engine.setCryptoProvider(provider)`, then remove it again.',
    { providerId, error: (cause as Error)?.message ?? String(cause) },
  );
  const { APIError } = await import('better-auth/api');
  return new APIError('SERVICE_UNAVAILABLE', { code: 'SERVICE_UNAVAILABLE', message: REMOVAL_NOT_RECORDED_MESSAGE });
}

/** Register the record and its end on an ObjectQL engine. */
export function registerRememberedIds(
  engine: RememberedIdEngine & {
    registerHook(event: string, handler: (ctx: unknown) => Promise<void>, options?: { object?: string; packageId?: string }): void;
  },
  opts: RememberedIdHookOptions,
): void {
  const bindingOf = (row: unknown): { providerId: string; accountId: string } | undefined => {
    const r = (row ?? {}) as Record<string, unknown>;
    const providerId = r.provider_id;
    const accountId = r.account_id;
    if (typeof providerId !== 'string' || typeof accountId !== 'string' || !accountId) return undefined;
    return opts.bindOnlyProviderIds().has(providerId) ? { providerId, accountId } : undefined;
  };
  const options = { object: ACCOUNT, packageId: opts.packageId };

  engine.registerHook(
    'beforeDelete',
    async (raw) => {
      const ctx = raw as HookContext;
      if (ctx.object !== ACCOUNT || silent.getStore()) return;
      const binding = bindingOf(ctx.previous);
      if (!binding) return;
      try {
        await rememberId(engine, binding.providerId, binding.accountId);
      } catch (error) {
        throw await unrecorded(engine, binding.providerId, error, opts.logger);
      }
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

/**
 * The same record for the operator's reset, in a process that runs no server.
 *
 * That process reads no sign-in configuration, so it cannot tell which
 * providers are bind-only and records every link it removes; the door reads
 * only those of the provider it serves. Nor may a missing key keep the operator
 * from cutting a link off, so without one the record is the one under no key.
 */
export function recordOperatorRemovals(engine: {
  registerHook(event: string, handler: (ctx: unknown) => Promise<void>, options?: { object?: string; packageId?: string }): void;
}): void {
  const store = engine as typeof engine & RememberedIdEngine;
  store.registerHook(
    'beforeDelete',
    async (raw) => {
      const ctx = raw as HookContext;
      if (ctx.object !== ACCOUNT) return;
      const { provider_id: providerId, account_id: accountId } = (ctx.previous ?? {}) as Record<string, unknown>;
      if (typeof providerId !== 'string' || typeof accountId !== 'string' || !accountId || providerId === 'credential') return;
      if (store.getKeyedDigest?.()) await rememberId(store, providerId, accountId);
      else await rememberWithoutKey(store, providerId);
    },
    { object: ACCOUNT, packageId: 'com.objectstack.plugin-auth.operator-removed-ids' },
  );
}

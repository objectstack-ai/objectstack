// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The names a declared refusal prints its units by: what `{{ unit | unit }}`
 * reads in a sentence of a hook's or an action's `refusals`.
 *
 * A code is named as every screen names it (ADR-0158 L2,
 * `ui/packages/core/src/utils/unit-display.ts`):
 *
 *  1. a standard code: the platform's name in the reader's language, else the
 *     English one (`importUnitName`, `@objectstack/core`, the lookup the import
 *     names a unit by);
 *  2. a code of the organization's own: the one label of its `sys_unit` row,
 *     read as the person who is refused and picked in their organization;
 *  3. anything else is the code: a retired unit, a code no row names, a unit
 *     the reader may not read, a read that failed or took too long.
 *
 * The sentence renders at once and a label is a read, so {@link withUnitNames}
 * renders first and looks at what was asked. A sentence without the formatter
 * asks nothing, and one that names only standard units needs no read: both are
 * answered as they are rendered. Otherwise the labels are read once for the
 * whole refusal, every reason of it, and it is rendered again with them.
 *
 * The read never fails the refusal and never changes its code or its status.
 * That includes a slow one. The refusal waits for it at most
 * {@link UNIT_LABEL_READ_LIMIT_MS}, and never past the `timeoutMs` of its hook:
 * the engine would answer the time-out instead of the refusal. Then it leaves
 * with the codes, and the read ends by itself. When the process stands still,
 * the engine's time-out can still come first: it is handed the refusal as the
 * read starts, and leaves with the codes itself. A statement under way on the
 * write's transaction ends before the rollback, which its connection runs after
 * it. A statement that starts later runs outside the closed transaction, as the
 * engine runs all work that a unit started and did not wait for.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { ORGANIZATION_UNIT_CODE_PATTERN, standardUnitOf } from '@objectstack/spec/data';
import { importUnitName } from '@objectstack/core';
import { deriveHookApi, seedHookUserGrants } from '@objectstack/objectql';

/** The object an organization's own units are rows of (ADR-0158 U3). */
const ORGANIZATION_UNIT_OBJECT = 'sys_unit';

const ORGANIZATION_UNIT_CODE = new RegExp(ORGANIZATION_UNIT_CODE_PATTERN);

/**
 * How long a refusal waits for the labels of its units. The read is one lookup,
 * for a hook after the few that find the user's rights: some milliseconds, and
 * still well inside a second when each goes to a remote database. A person
 * waits for the answer meanwhile, and the write holds its transaction.
 */
export const UNIT_LABEL_READ_LIMIT_MS = 1_000;

/** What is kept of a hook's `timeoutMs` for the refusal to leave the hook before the limit ends it. */
const ANSWER_MARGIN_MS = 10;

/**
 * The most codes of an organization's own units that one refusal looks up. The
 * others print as they are. The data door cuts a sentence at 500 characters
 * (`mapDataError`, `@objectstack/types`), so a longer list is not read anyway.
 */
export const UNIT_LABEL_CODES_MAX = 100;

/** The name of a unit code, or `undefined` for one that has none to show. */
export type UnitNames = (code: string) => string | undefined;

/** What the organization's own units are read through: the refused person's access, in their organization. */
export interface UnitLabelDoor {
  organizationId: string | undefined;
  /** `wait.over` is set once nobody waits for the rows. */
  find(query: { where: Record<string, unknown>; fields: string[] }, wait: { readonly over: boolean }): Promise<unknown>;
}

/** When a hook that starts now must have answered, by its own `timeoutMs` (`hook-wrappers.ts`, objectql); `undefined` for none. */
export function hookAnswerBy(hook: unknown): number | undefined {
  const timeoutMs = (hook as { timeoutMs?: unknown } | null | undefined)?.timeoutMs;
  return typeof timeoutMs === 'number' && timeoutMs > 0 ? performance.now() + timeoutMs : undefined;
}

/** Set while the labels are read: a hook that refuses inside that read names its units by code, so no read waits for another. */
const READING_LABELS = new AsyncLocalStorage<true>();

type Logger = { warn?: (...args: any[]) => void };

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * A hook's door: its own `ctx.api`, on the write's connection, as the user who
 * made the write, so a hook that runs as the system does not lend its rights.
 * A write no user made (an anonymous one, a job of the system) reads nothing,
 * and names the organization's own units by code.
 *
 * `api` and `session` are taken off the context now: the engine may move on
 * under a hook it does not wait for.
 */
export function hookUnitLabelDoor(engineCtx: any, hookName: string): UnitLabelDoor | undefined {
  const { api, session, event } = engineCtx ?? {};
  const userId = nonEmpty(session?.userId);
  if (!userId || typeof api?.object !== 'function') return undefined;
  const object = nonEmpty(engineCtx.object);
  return {
    organizationId: nonEmpty(session.organizationId),
    find: async (query, wait) => {
      const scoped: any = await seedHookUserGrants(deriveHookApi(api, 'user', { hook: hookName, object, event }));
      if (wait.over) return [];
      return scoped.object(ORGANIZATION_UNIT_OBJECT).find(query);
    },
  };
}

/**
 * An action's door: the engine, in the caller's own scope (`actionDoorCaller`,
 * `body-runner.ts`), without the body's elevation. As for a hook, an action no
 * user called reads nothing. Its scope there is the system's, or that of an
 * anonymous request, and neither is a person who may read the units.
 */
export function actionUnitLabelDoor(
  ql: any,
  caller: { organizationId: string | undefined; readContext?: Record<string | symbol, unknown> } | undefined,
): UnitLabelDoor | undefined {
  const context = caller?.readContext;
  if (typeof ql?.find !== 'function' || !caller || !nonEmpty(context?.userId)) return undefined;
  return {
    organizationId: caller.organizationId,
    find: async (query) => ql.find(ORGANIZATION_UNIT_OBJECT, { ...query, context }),
  };
}

/**
 * The labels of `codes`, by code. Of the rows a person of several
 * organizations reads, the one of their own organization answers, or the one
 * that carries none (a deployment with a single organization stamps no row).
 */
async function readUnitLabels(
  door: UnitLabelDoor,
  codes: readonly string[],
  wait: { readonly over: boolean },
  logger: Logger | undefined,
): Promise<ReadonlyMap<string, string>> {
  const labels = new Map<string, string>();
  try {
    const rows = await READING_LABELS.run(true, () =>
      door.find({ where: { code: { $in: codes } }, fields: ['code', 'label', 'retired', 'organization_id'] }, wait));
    const readable: any[] = Array.isArray(rows) ? rows.filter((row) => row !== null && typeof row === 'object') : [];
    for (const code of codes) {
      const candidates = readable.filter((row) => row.code === code);
      const own = candidates.find((row) => door.organizationId !== undefined && row.organization_id === door.organizationId)
        ?? candidates.find((row) => nonEmpty(row.organization_id) === undefined);
      // SQLite answers a boolean column as 0 or 1.
      if (!own || own.retired === true || own.retired === 1) continue;
      const label = nonEmpty(own.label);
      if (label !== undefined && label.trim() !== '') labels.set(code, label);
    }
  } catch (err: unknown) {
    // A reader who may not read the units is an ordinary case. Any other
    // failure prints the codes too, and is reported. One that comes after the
    // refusal left has no one to tell: its time-out was reported.
    if (!wait.over && (err as { status?: unknown } | null)?.status !== 403) {
      logger?.warn?.(
        `[BodyRunner] the organization's units of measure could not be read (${err instanceof Error ? err.message : String(err)}), `
          + 'so the refusal names them by code.',
      );
    }
  }
  return labels;
}

/**
 * {@link readUnitLabels}, given up after `limitMs`, or before by the function
 * handed to `onWait`: no labels then, and the read ends unheard.
 */
async function readUnitLabelsWithin(
  limitMs: number,
  door: UnitLabelDoor,
  codes: readonly string[],
  logger: Logger | undefined,
  onWait: (giveUp: () => void) => void,
): Promise<ReadonlyMap<string, string>> {
  const wait = { over: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      readUnitLabels(door, codes, wait, logger),
      new Promise<ReadonlyMap<string, string>>((resolve) => {
        const giveUp = () => {
          if (wait.over) return;
          wait.over = true;
          logger?.warn?.(
            `[BodyRunner] the organization's units of measure were not read within ${Math.round(limitMs)}ms, so the refusal names them by code.`,
          );
          resolve(new Map());
        };
        timer = setTimeout(giveUp, limitMs);
        onWait(giveUp);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What `render` answers with its units named; see the module header. A promise
 * only when a label has to be read. The second render is handed no logger:
 * what there is to say about the sentence was said by the first.
 */
export function withUnitNames<T>(
  render: (names: UnitNames, logger: Logger | undefined) => T,
  opts: {
    /** The reader's language and the served names in it, asked at the first standard unit; `undefined` names in English. */
    language: () => { locale: string; translate: (key: string, locale: string) => string } | undefined;
    door: () => UnitLabelDoor | undefined;
    /** When the answer must be out, on the clock of `performance.now()`; see {@link hookAnswerBy}. */
    answerBy?: number;
    /** Handed, as the read starts, what a time-out that comes before the labels answers with: it ends the read, and names the units by code. */
    whileReading?: (answerNow: () => T) => void;
    logger?: Logger;
  },
): T | Promise<T> {
  let language: { reader: ReturnType<typeof opts.language> } | undefined;
  const standardName = (code: string) => {
    language ??= { reader: opts.language() };
    return importUnitName(code, language.reader?.locale, language.reader?.translate);
  };
  const own = new Set<string>();
  const first = render((code) => {
    if (standardUnitOf(code)) return standardName(code);
    if (own.size < UNIT_LABEL_CODES_MAX && ORGANIZATION_UNIT_CODE.test(code)) own.add(code);
    return undefined;
  }, opts.logger);
  if (own.size === 0 || READING_LABELS.getStore()) return first;
  const limitMs = Math.min(UNIT_LABEL_READ_LIMIT_MS, (opts.answerBy ?? Infinity) - performance.now() - ANSWER_MARGIN_MS);
  if (limitMs <= 0) return first;
  const door = opts.door();
  if (!door) return first;
  const onWait = (giveUp: () => void) => opts.whileReading?.(() => { giveUp(); return first; });
  return readUnitLabelsWithin(limitMs, door, [...own], opts.logger, onWait).then((labels) =>
    labels.size === 0 ? first : render((code) => (standardUnitOf(code) ? standardName(code) : labels.get(code)), undefined));
}

/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The last few list answers the adapter holds, so a list the reader returns to
 * shows its rows at once while the read behind them is out (objectstack#43826).
 *
 * In memory only: {@link HELD_LIST_READS} answers for {@link HELD_LIST_READ_MS},
 * each taken only by the same request under the same `scope` (the reader's
 * permissions value: one object per user, organization and grants).
 *
 * A held row must never show a value from before a write made in this tab, so
 * a write settles here before any listener hears of it:
 *
 * - an update whose answer carries the record gives the held row its values;
 * - a delete takes the row out;
 * - a create leaves its object's lists alone: whether the record belongs in
 *   one, and where, is the read behind's to say;
 * - whatever cannot be tied to the rows drops them: a write that names no
 *   record or carries none, a value the answer does not state, a changed
 *   lookup whose record the answer does not name, a record that points at
 *   another row in hand (its parent may roll it up), a delete of a record not
 *   in hand, and any write to ANOTHER object, whose names and roll-ups a row
 *   may show;
 * - an answer with no rows, before the write or after it, is dropped: drawn, it
 *   would say there are no records beside the one just saved.
 *
 * One case stays open: a record moved from one parent to another, or deleted
 * from a list that does not show its parent, names the parent it left nowhere,
 * so a roll-up on that parent's row is the read behind's to correct.
 *
 * A write that goes past the adapter (a server action, a flow) is heard of from
 * the host, on its change bus and from its action runner, so nothing is held
 * until a list has passed them in ({@link HeldListReadStore.follow}). An import
 * and a restore from the recycle bin drop everything in the adapter itself.
 *
 * The per-user UI state store is the one exception to the last rule, as it is
 * for a held record page (`./recordPageStaleness`): opening a record writes
 * the reader's recent items there, and no row shows them.
 */
import { carriesRelatedFields } from '@object-ui/core';
import type {
  DataSourceMutationEvent,
  HeldListAnswer,
  HeldListAsk,
  HeldListMark,
  HeldListReads,
  QueryParams,
} from '@object-ui/types';
import { RECORD_PAGE_INDEPENDENT_RESOURCES } from './recordPageStaleness';

/** How many answers are held: five lists, each with its footer figures. */
export const HELD_LIST_READS = 10;
/** How long an answer is held: five minutes. */
export const HELD_LIST_READ_MS = 300_000;

type Row = Record<string, unknown>;

interface HeldEntry {
  ask: HeldListAsk;
  answer: HeldListAnswer;
}

function isObject(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The id of a record a read expanded in place of its stored id, or `undefined`. */
function expandedId(value: unknown): string | undefined {
  return isObject(value) && value.id != null ? String(value.id) : undefined;
}

/** Does this row show the record `id` through one of its lookups? */
function rowShowsRecord(row: Row, id: string): boolean {
  return Object.values(row).some((value) =>
    Array.isArray(value) ? value.some((one) => expandedId(one) === id) : expandedId(value) === id);
}

/** Does this record point at another row in hand, whose roll-ups it may move? */
function namesHeldRow(record: Row, rows: readonly Row[]): boolean {
  const others = new Set(rows.map((row) => String(row.id)));
  others.delete(String(record.id));
  const names = (value: unknown) => others.has(expandedId(value) ?? String(value));
  return Object.entries(record).some(([field, value]) =>
    field !== 'id' && value != null && (Array.isArray(value) ? value.some(names) : names(value)));
}

/** The lookups this request expands: `$expand` entries, by their first segment. */
function expandedFields(request: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const expand = Array.isArray(request.$expand) ? request.$expand : [];
  return new Set(expand.filter((name): name is string => typeof name === 'string').map((name) => name.split('.')[0]));
}

/**
 * How much of the related records the rows were asked for. A list asks for
 * them whole until it knows what they are made of; whole ones serve every ask.
 */
const relatedAsked = (ask: HeldListAsk) => (ask.request as QueryParams).$expandFields;

const NOT_STATED = Symbol('not stated');

/** What a row shows for a field after a write answered `written` for it. */
function valueAfterWrite(shown: unknown, written: unknown, expanded: boolean): unknown {
  if (written === undefined) return NOT_STATED;
  if (written === null || isObject(written)) return written;
  const members = Array.isArray(shown) ? shown.map(expandedId) : undefined;
  const lookup = expanded || expandedId(shown) !== undefined || members?.some((id) => id !== undefined);
  if (!lookup) return written;
  // The answer states a lookup by its id; the name on screen stays only when
  // it names the same record or records.
  if (Array.isArray(written)) {
    if (written.length === 0) return written;
    return members && members.length === written.length && members.every((id, i) => id !== undefined && id === String(written[i]))
      ? shown
      : NOT_STATED;
  }
  return expandedId(shown) === String(written) ? shown : NOT_STATED;
}

/** The row with the written record's values, or `undefined` when one is not stated. */
function rowAfterWrite(row: Row, record: Row, expanded: ReadonlySet<string>): Row | undefined {
  const next: Row = {};
  for (const [field, shown] of Object.entries(row)) {
    const value = field === 'id' ? shown : valueAfterWrite(shown, record[field], expanded.has(field));
    if (value === NOT_STATED) return undefined;
    next[field] = value;
  }
  return next;
}

/** The answer after a write to its own object, or `undefined` when it must go. */
function answerAfterWrite(entry: HeldEntry, event: DataSourceMutationEvent): HeldListAnswer | undefined {
  const { ask, answer } = entry;
  const rows = answer.rows as readonly Row[];
  // Rows that name no record are figures over the set: any write moves them.
  // No rows at all: a list drawn from them would say there are no records.
  if (rows.length === 0 || rows.some((row) => !isObject(row) || row.id == null)) return undefined;
  if (event.type === 'create') return isObject(event.record) && !namesHeldRow(event.record, rows) ? answer : undefined;
  if (event.id == null) return undefined;
  const id = String(event.id);
  const at = rows.findIndex((row) => String(row.id) === id);
  if (rows.some((row, i) => i !== at && rowShowsRecord(row, id))) return undefined;
  if (event.type === 'delete') {
    // Not in hand: neither the total nor a parent's roll-up can be settled.
    if (at < 0 || rows.length === 1 || namesHeldRow(rows[at], rows)) return undefined;
    return {
      ...answer,
      rows: rows.filter((_, i) => i !== at),
      total: answer.total === null ? null : Math.max(0, answer.total - 1),
    };
  }
  if (!isObject(event.record) || namesHeldRow(event.record, rows)) return undefined;
  if (at < 0) return answer;
  const row = rowAfterWrite(rows[at], event.record, expandedFields(ask.request));
  if (!row) return undefined;
  return { ...answer, rows: rows.map((held, i) => (i === at ? row : held)) };
}

/**
 * See the module note. `keyOf` serializes a request, the adapter's own way.
 * `onWrite` runs with every write counted here: a read still on the wire was
 * asked before it, so nobody asking after it may be handed that answer.
 */
export class HeldListReadStore implements HeldListReads {
  private entries = new Map<string, HeldEntry>();
  /** Moves with every write that can leave an answer still on the wire behind. */
  private writes = 0;
  /** The write whose listeners are being told right now. */
  private announcing: { resource: string; id: string | undefined } | null = null;
  private following = false;

  constructor(
    private readonly keyOf: (request: unknown) => string,
    private readonly onWrite: () => void = () => {},
  ) {}

  mark(): HeldListMark {
    return { at: Date.now(), writes: this.writes };
  }

  follow(subscribe: Parameters<HeldListReads['follow']>[0]): void {
    if (this.following) return;
    this.following = true;
    subscribe((change) => this.changed(change));
  }

  hold(ask: HeldListAsk, answer: HeldListAnswer): void {
    if (!this.following) return;
    // Asked before a write that has landed since: it may lack that write.
    if (answer.mark.writes !== this.writes) return;
    // Its own writes are not counted (`wrote`), so none of its lists is held.
    if (RECORD_PAGE_INDEPENDENT_RESOURCES.has(ask.resource)) return;
    const key = this.key(ask);
    this.entries.delete(key);
    this.entries.set(key, { ask, answer });
    while (this.entries.size > HELD_LIST_READS) {
      this.entries.delete(this.entries.keys().next().value as string);
    }
  }

  take(ask: HeldListAsk): HeldListAnswer | undefined {
    const now = Date.now();
    for (const [key, entry] of Array.from(this.entries)) {
      if (now - entry.answer.mark.at >= HELD_LIST_READ_MS) this.entries.delete(key);
    }
    const key = this.key(ask);
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.ask.scope !== ask.scope || !carriesRelatedFields(relatedAsked(entry.ask), relatedAsked(ask))) {
      this.entries.delete(key);
      return undefined;
    }
    return { ...entry.answer, mark: { at: entry.answer.mark.at, writes: this.writes } };
  }

  /** Records changed by a write that went past the adapter; `'*'` is any object. */
  private changed(change: { objectName: string; recordId?: string }): void {
    const { announcing } = this;
    // The console repeats each of the adapter's own writes on its bus, without
    // the record; that write has been settled here already (`wrote`).
    if (announcing && announcing.resource === change.objectName && announcing.id === change.recordId) return;
    this.wrote({ type: 'update', resource: change.objectName });
  }

  drop(ask: HeldListAsk): void {
    this.entries.delete(this.key(ask));
  }

  clear(): void {
    this.countWrite();
    this.entries.clear();
  }

  /** A write through this adapter landed. Called before its listeners run. */
  wrote(event: DataSourceMutationEvent): void {
    if (RECORD_PAGE_INDEPENDENT_RESOURCES.has(event.resource)) return;
    this.countWrite();
    for (const [key, entry] of Array.from(this.entries)) {
      const answer = entry.ask.resource === event.resource ? answerAfterWrite(entry, event) : undefined;
      if (answer) entry.answer = answer;
      else this.entries.delete(key);
    }
  }

  /** Run the listeners of a write already settled by {@link wrote}. */
  announce(event: DataSourceMutationEvent, tell: () => void): void {
    const outer = this.announcing;
    this.announcing = { resource: event.resource, id: event.id != null ? String(event.id) : undefined };
    try {
      tell();
    } finally {
      this.announcing = outer;
    }
  }

  private countWrite(): void {
    this.writes += 1;
    this.onWrite();
  }

  private key(ask: HeldListAsk): string {
    // Judged apart, by `carriesRelatedFields` (`@object-ui/core`).
    const { $expandFields: _judgedApart, ...request } = ask.request as QueryParams;
    return `${ask.resource}::${this.keyOf(request)}`;
  }
}

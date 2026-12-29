/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The tool-result parsers the eager `@object-ui/plugin-chatbot/core` entry
 * shares with the chat's message mapper (`./mapMessages`): the result envelope
 * peel, the pending-approval envelope and the chart readers. Kept apart from
 * `./mapMessages` so the console's first load reaches only these, not the
 * mapper and the schemas it parses with. Side-effect free; its one import back
 * into the chat UI is `import type`, which is erased.
 */
import type { ChatChart, ChatTable } from './ChatbotEnhanced';

export interface AnyPart {
  type?: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  id?: string;
  input?: unknown;
  output?: unknown;
  args?: unknown;
  result?: unknown;
  errorText?: string;
  /**
   * Free-form on purpose. `AnyPart` absorbs whatever a producer hands the
   * mapper, and `state` is NOT one namespace: a tool part carries the
   * tool-invocation lifecycle, while `@ai-sdk/react`'s text and reasoning
   * parts carry `'streaming' | 'done'`. Typing this member against the
   * OUTPUT contract made the deliberately-permissive input interface
   * stricter than the union it exists to absorb, so the SDK's own
   * `UIMessage[]` — the documented input of the exported mappers — was
   * refused outright (objectui#8214). `isToolState` below is what keeps the
   * output checked; this stays open.
   */
  state?: string;
  /**
   * The chat runtime's approval envelope, as it arrives on a tool part.
   *
   * `unknown`, like every other absorbing member here, and deliberately NOT
   * the envelope's declared shape: this interface exists to take whatever a
   * producer hands the mapper, and the one time a member was typed against the
   * OUTPUT contract it made the permissive input interface stricter than the
   * union it absorbs (objectui#8214, the `state` member). `liftApproval` (`./mapMessages`)
   * is what keeps the OUTPUT checked; this stays open.
   */
  approval?: unknown;
  url?: string;
  href?: string;
  title?: string;
  /** Payload of a Vercel custom data part (`data-*`). */
  data?: unknown;
}

/**
 * Parse a tool result into the framework's JSON envelope object, if it is one.
 * The Vercel SDK wraps tool outputs as `{ type: 'text', value: string }`, so we
 * peel one layer if present, then fall back to the raw value. Returns the first
 * candidate that parses to a plain object.
 *
 * Exported so every result detector shares the exact same envelope-peeling
 * logic — otherwise a wrapped `{type:'text', value:'…'}` result slips past a
 * detector's `.status` check.
 */
export function parseResultEnvelope(result: unknown): Record<string, unknown> | undefined {
  const tryParse = (value: unknown): Record<string, unknown> | undefined => {
    if (value && typeof value === 'object') return value as Record<string, unknown>;
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed.startsWith('{')) return undefined;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  };
  const candidates: unknown[] = [result];
  if (result && typeof result === 'object' && 'value' in (result as Record<string, unknown>)) {
    candidates.push((result as Record<string, unknown>).value);
  }
  // Prefer a candidate that carries the framework's `status` discriminator —
  // this peels the Vercel `{ type:'text', value:'…json…' }` wrapper, whose
  // outer object has no `status`, to the inner envelope that does. The
  // wrapper itself is only ever a LAST-resort fallback: a status-less inner
  // envelope (e.g. a bare `{error: …}` replay dispatch failure, #5695) must
  // still win over the wrapper it rode in on, or the error is invisible to
  // every detector on the rehydration path.
  let fallback: Record<string, unknown> | undefined;
  let wrapperFallback: Record<string, unknown> | undefined;
  for (const candidate of candidates) {
    const obj = tryParse(candidate);
    if (!obj) continue;
    if (typeof obj.status === 'string') return obj;
    const isTextWrapper = obj.type === 'text' && 'value' in obj;
    if (isTextWrapper) wrapperFallback ??= obj;
    else fallback ??= obj;
  }
  return fallback ?? wrapperFallback;
}

/**
 * The pending-confirmation answer a tool result carries when the in-app
 * assistant hands a gated call off to the host's pending-confirmation service
 * (`ActionConfirmationPending`, `@objectstack/spec/contracts`):
 * `{ status: 'pending_confirmation', pendingId: 'pa_…', … }`.
 *
 * It is ALSO the one reader of the answer that service replaced,
 * `{ status: 'pending_approval', pendingActionId: 'pa_…', … }`: no door gives
 * that answer any more, but conversations stored before the merge still carry
 * it, and the contract (`AI_ACTION_CONFIRMATION_CAPABILITY`, "A stored
 * `pending_approval` answer") reads it through the SAME recogniser, taking
 * `pendingActionId` as the `pendingId`. ⛔ So there is no second reader of the
 * retired literal anywhere in the console: every surface that draws an
 * approval card from a tool result asks this function.
 *
 * Each literal pairs with its own id key and with no other: a
 * `pending_confirmation` answer carrying only `pendingActionId`, or a
 * `pending_approval` answer carrying only `pendingId`, is neither shape and is
 * not read as one (one strict contract, never a dialect of it).
 *
 * The id is returned as `pendingActionId` whichever shape answered: that is
 * the name the console's invocation field (`ChatToolInvocation.pendingActionId`)
 * already carries, and the approve/reject routes take that id unchanged.
 *
 * Exported (objectui#8442) so the app-shell's HYDRATION mapper derives the id
 * from the same parse the live mapper uses. The id is never persisted as a part
 * key — it exists in rehydrated history only inside this envelope — so a second
 * hand-rolled reader there would be a second dialect of one contract, which is
 * exactly what AGENTS.md Commandment #0.1 refuses.
 */
export function detectPendingApproval(
  result: unknown,
): { pendingActionId: string; raw: Record<string, unknown> } | undefined {
  const obj = parseResultEnvelope(result);
  if (!obj) return undefined;
  const idKey = pendingAnswerIdKey(obj.status);
  if (!idKey) return undefined;
  const id = obj[idKey];
  if (typeof id === 'string' && id.length > 0) {
    return { pendingActionId: id, raw: obj };
  }
  return undefined;
}

/**
 * The pending answer's literal → the key its item id rides under. The current
 * answer first; the retired one stays readable for stored conversations only.
 */
function pendingAnswerIdKey(status: unknown): 'pendingId' | 'pendingActionId' | undefined {
  if (status === 'pending_confirmation') return 'pendingId';
  if (status === 'pending_approval') return 'pendingActionId';
  return undefined;
}

/**
 * Lift charts from the stream's `data-chart` parts (emitted by the
 * `visualize_data` tool via `ctx.onProgress`). Unlike `data-build-progress`
 * (one reconciled part), each chart is emitted with its OWN id, so a single
 * answer may carry several — we keep them all, in arrival order. Each part's
 * `data` already matches the SDUI `<chart>` schema; we defensively narrow it
 * so a malformed payload is dropped rather than rendered broken.
 *
 * objectui#13492 — each chart also records where it arrived among the text
 * parts (`textOffset`: the length of the text `extractText` (`./mapMessages`) joined
 * before it), so the bubble can render a chart the model drew first above the
 * analysis it wrote after, instead of below all of it. Only when the content
 * IS that join (`anchored`): a legacy string `content` is not built from the
 * parts, so an offset into it would point nowhere and the charts trail it.
 *
 * objectstack#25908 — a message with no `data-chart` part reads its charts off
 * its `visualize_data` results instead ({@link chartFromToolResult}), each at
 * the offset of its tool part.
 *
 * objectstack#34716 — on that results path, results in this ONE message that
 * carry the same `chartId` are one chart redrawn: it is drawn once, with the
 * LAST result's descriptor, at the offset of the FIRST (where the reader first
 * saw it), mirroring the live stream, where a redraw replaces the `data-chart`
 * part in place. A result without a `chartId` is its own chart. A `chartId` is
 * unique within one request only, so this never looks across messages.
 */
export function extractCharts(parts: AnyPart[], opts: { anchored: boolean }): ChatChart[] | undefined {
  const fromParts: ChatChart[] = [];
  const fromResults: ChatChart[] = [];
  const resultIndexByChartId = new Map<string, number>();
  let textOffset = 0;
  for (const p of parts) {
    if (p.type === 'text') {
      textOffset += (p.text ?? '').length;
      continue;
    }
    if (p.type === 'data-chart') {
      const chart = chartFromDescriptor(p.data);
      if (chart) fromParts.push(opts.anchored ? { ...chart, textOffset } : chart);
      continue;
    }
    const read = chartFromToolResult(p);
    if (!read) continue;
    const { chart, chartId } = read;
    const redrawn = chartId === undefined ? undefined : resultIndexByChartId.get(chartId);
    if (redrawn !== undefined) {
      const first = fromResults[redrawn];
      fromResults[redrawn] = opts.anchored ? { ...chart, textOffset: first.textOffset } : chart;
      continue;
    }
    if (chartId !== undefined) resultIndexByChartId.set(chartId, fromResults.length);
    fromResults.push(opts.anchored ? { ...chart, textOffset } : chart);
  }
  // objectstack#25908 — a live stream carries BOTH the transient `data-chart`
  // part and the `visualize_data` result that persisted the same chart, so the
  // results are read only for a message with no chart part at all: server
  // history, where the transient part was never stored.
  const charts = fromParts.length > 0 ? fromParts : fromResults;
  return charts.length > 0 ? charts : undefined;
}

/**
 * Narrow one chart descriptor (a `data-chart` part's `data`, or the `chart` a
 * `visualize_data` result persisted, which is the same object) to a
 * {@link ChatChart}. A chart with no series is unrenderable and is dropped.
 */
function chartFromDescriptor(d: unknown): ChatChart | undefined {
  if (!d || typeof d !== 'object') return undefined;
  const c = d as Record<string, unknown>;
  const data = Array.isArray(c.data) ? (c.data as Array<Record<string, unknown>>) : [];
  const series = Array.isArray(c.series)
    ? (c.series as Array<Record<string, unknown>>)
        .filter((s) => s && typeof s.dataKey === 'string')
        .map((s) => ({
          dataKey: s.dataKey as string,
          ...(typeof s.label === 'string' ? { label: s.label } : {}),
        }))
    : [];
  if (series.length === 0) return undefined;
  return {
    ...(typeof c.chartType === 'string' ? { chartType: c.chartType as ChatChart['chartType'] } : {}),
    ...(typeof c.title === 'string' ? { title: c.title } : {}),
    data,
    ...(typeof c.xAxisKey === 'string' ? { xAxisKey: c.xAxisKey } : {}),
    series,
  };
}

/**
 * objectstack#40182 — the stream part a live result table rides: the query an
 * answer was given (`ChatTable`), never its rows. Declared here, beside the
 * chart part's reader, because the chart part's shape is declared in this
 * package too.
 */
export const TABLE_PART_TYPE = 'data-table';

/** The most columns a `data-table` part names; a part naming more is refused whole. */
export const CHAT_TABLE_MAX_COLUMNS = 6;

/** The object-name grammar, the one the list link's path takes. */
const TABLE_OBJECT_PATTERN = /^[a-z_][a-z0-9_]*$/;

/**
 * A view name a list link (`./recordLink`) or a `data-table` part may carry, the
 * object-name grammar. Declared here, not in `./recordLink`: this module is in
 * the console's first load, and importing that one would pull in the chat UI.
 */
export const LIST_LINK_VIEW_PATTERN = /^[a-z_][a-z0-9_]*$/;

/** A field name a column or a sort entry may carry, the field-name grammar. */
const TABLE_FIELD_PATTERN = /^[a-z_][a-z0-9_]*$/;

/**
 * objectstack#40182 — an answer's live result tables, off its `data-table`
 * parts, in arrival order. A part the contract refuses is dropped whole, never
 * drawn in part: a table without its filter would read every record.
 *
 * objectstack#43425 — the part is transient, so a message with no table part
 * reads its tables off its `query_records` results instead
 * ({@link tableFromToolResult}), as {@link extractCharts} does for charts: a
 * live stream carries both, server history only the results.
 *
 * Tables that show the same records ({@link sameRecordsKey}) are one table: the
 * LAST one, at the place of the FIRST, as the live stream replaces a part of
 * the same id in place. So a read repeated, paged or sorted again is not drawn
 * twice.
 */
export function extractTables(parts: readonly AnyPart[]): ChatTable[] | undefined {
  const live = parts.filter((p) => p.type === TABLE_PART_TYPE);
  const read =
    live.length > 0
      ? live.flatMap((p) => tableFromDescriptor(p.data) ?? [])
      : parts.flatMap((p) => tableFromToolResult(p) ?? []);
  // A Map keeps a replaced entry at the place its key was first set.
  const tables = [...new Map(read.map((table) => [sameRecordsKey(table), table])).values()];
  return tables.length > 0 ? tables : undefined;
}

/**
 * Which records a table shows: its object and its filter, the conditions in any
 * order. Its sort, columns, total and ask time say how they are shown, and its
 * `view` how the list is opened from it. The contract's conditions are flat, so
 * there is no nested group to order.
 */
function sameRecordsKey({ object, filter }: ChatTable): string {
  const conditions = (filter?.conditions ?? []).map((c) => JSON.stringify(c)).sort();
  return JSON.stringify([object, filter?.logic, conditions]);
}

/** The keys a `data-table` part's `data` may carry, and the only ones. */
const TABLE_KEYS: ReadonlySet<string> = new Set(['object', 'view', 'filter', 'sort', 'columns', 'total', 'askedAt']);

/** The keys the `filter` envelope may carry, and the only ones. */
const TABLE_FILTER_KEYS: ReadonlySet<string> = new Set(['logic', 'conditions']);

/** The keys one filter condition may carry (a spec `ViewFilterRule`), and the only ones. */
const TABLE_CONDITION_KEYS: ReadonlySet<string> = new Set(['field', 'operator', 'value']);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const onlyKeys = (o: Record<string, unknown>, allowed: ReadonlySet<string>): boolean =>
  Object.keys(o).every((k) => allowed.has(k));

/** A condition value of the spec's `ViewFilterRule.value` shape: a scalar, or a list of strings and numbers. */
function isConditionValue(v: unknown): boolean {
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) return true;
  return Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number');
}

/** One filter condition, narrowed to field / operator / value, or `undefined` when refused. */
function conditionFromDescriptor(c: unknown): { field: string; operator: string; value?: unknown } | undefined {
  if (!isPlainObject(c) || !onlyKeys(c, TABLE_CONDITION_KEYS)) return undefined;
  if (typeof c.field !== 'string' || !TABLE_FIELD_PATTERN.test(c.field)) return undefined;
  if (typeof c.operator !== 'string' || c.operator.length === 0) return undefined;
  if ('value' in c && c.value !== undefined && !isConditionValue(c.value)) return undefined;
  const value = Array.isArray(c.value) ? [...c.value] : c.value;
  return { field: c.field, operator: c.operator, ...(c.value !== undefined ? { value } : {}) };
}

/** Why a part was refused, for the dev-mode warning. */
type TableRefusal = { refused: string };

function readTable(d: unknown): ChatTable | TableRefusal {
  if (!isPlainObject(d)) return { refused: 'its data is not an object' };
  const extra = Object.keys(d).filter((k) => !TABLE_KEYS.has(k));
  if (extra.length > 0) return { refused: `it carries keys the contract does not name: ${extra.join(', ')}` };
  if (typeof d.object !== 'string' || !TABLE_OBJECT_PATTERN.test(d.object)) return { refused: '`object` is not an object name' };
  if (d.view !== undefined && (typeof d.view !== 'string' || !LIST_LINK_VIEW_PATTERN.test(d.view))) return { refused: '`view` is not a view name' };
  const columns = d.columns;
  if (
    !Array.isArray(columns) ||
    columns.length === 0 ||
    columns.length > CHAT_TABLE_MAX_COLUMNS ||
    !columns.every((c) => typeof c === 'string' && TABLE_FIELD_PATTERN.test(c))
  ) {
    return { refused: `\`columns\` is not 1 to ${CHAT_TABLE_MAX_COLUMNS} field names` };
  }
  if (typeof d.total !== 'number' || !Number.isInteger(d.total) || d.total < 0) return { refused: '`total` is not a count' };
  if (typeof d.askedAt !== 'string' || Number.isNaN(Date.parse(d.askedAt))) return { refused: '`askedAt` is not a time' };
  let filter: ChatTable['filter'];
  if (d.filter !== undefined) {
    const f = d.filter;
    if (
      !isPlainObject(f) ||
      !onlyKeys(f, TABLE_FILTER_KEYS) ||
      (f.logic !== 'and' && f.logic !== 'or') ||
      !Array.isArray(f.conditions) ||
      f.conditions.length === 0
    ) {
      return { refused: '`filter` is not a { logic, conditions } envelope' };
    }
    const conditions = f.conditions.map(conditionFromDescriptor);
    if (conditions.some((c) => c === undefined)) {
      return { refused: 'a `filter` condition is not { field, operator, value }' };
    }
    filter = { logic: f.logic, conditions };
  }
  let sort: ChatTable['sort'];
  if (d.sort !== undefined) {
    if (
      !Array.isArray(d.sort) ||
      !d.sort.every(
        (s) =>
          isPlainObject(s) &&
          typeof s.field === 'string' &&
          TABLE_FIELD_PATTERN.test(s.field) &&
          (s.order === 'asc' || s.order === 'desc'),
      )
    ) {
      return { refused: '`sort` is not a list of { field, order }' };
    }
    sort = (d.sort as Array<{ field: string; order: 'asc' | 'desc' }>).map((s) => ({ field: s.field, order: s.order }));
  }
  return {
    object: d.object,
    ...(d.view !== undefined ? { view: d.view } : {}),
    ...(filter ? { filter } : {}),
    ...(sort && sort.length > 0 ? { sort } : {}),
    columns: [...(columns as string[])],
    total: d.total,
    askedAt: d.askedAt,
  };
}

/**
 * objectstack#41200 — the bundler-replaced `process.env.NODE_ENV` idiom,
 * declared for THIS module only (the stance of plugin-grid's
 * `undeclaredActionNames.ts`): the package's source program carries no node
 * typings, and a module-scoped declaration shadows no real global elsewhere.
 *
 * Spell the gate as the literal, never as an optional chain off
 * `globalThis.process`: only the literal is a token the Console's production
 * build replaces with `"production"`, while the chain survives the build and
 * reads the Console's `window.process` shim (`ui/apps/console/index.html`),
 * which says `development` unconditionally, so the warning fired in
 * production too. Pinned by `__tests__/tableRefusalDevGate-41200.test.ts`.
 */
declare const process: { env: { NODE_ENV?: string } };

function isDev(): boolean {
  return process.env.NODE_ENV !== 'production';
}

/**
 * Narrow one table descriptor (a `data-table` part's `data`, or the `table` a
 * `query_records` result persisted) to a {@link ChatTable}, or refuse it.
 * Closed at every level: a key the contract does not name — on the part, on
 * its `filter` envelope, or on any condition — refuses the part, so no
 * producer can store rows through it. A refusal warns in dev mode, naming
 * why and which of the two `carrier`s held it, since the table then simply is
 * not drawn.
 */
export function tableFromDescriptor(
  d: unknown,
  carrier = `a \`${TABLE_PART_TYPE}\` part`,
): ChatTable | undefined {
  const read = readTable(d);
  if ('refused' in read) {
    if (isDev()) {
      console.warn(
        `[@object-ui/plugin-chatbot] ${carrier} was refused and is not drawn: ${read.refused}. ` +
          'Fix it at the producer: it carries the query (object, view, filter, sort, columns, total, askedAt), never rows.',
      );
    }
    return undefined;
  }
  return read;
}

/**
 * The tool whose result persists a table. Like {@link VISUALIZE_DATA_TOOL}, a
 * member of the spec's `PLATFORM_TOOLS_BY_PACKAGE['service-ai']` with no
 * constant of its own; `answerTable-40182.test.tsx` pins the spelling to it.
 */
const QUERY_RECORDS_TOOL = 'query_records';

/**
 * objectstack#43425 — the ONE reader of the table a `query_records` result
 * persisted: one JSON string whose `table` key holds the very descriptor the
 * streamed part carried as `data`. Its top-level `columns` and `rows` are a
 * preview cut for the model and are never drawn, and a result without `table`
 * showed none.
 */
function tableFromToolResult(p: AnyPart): ChatTable | undefined {
  const toolName = p.type === 'dynamic-tool' ? p.toolName : p.type?.replace(/^tool-/, '');
  if (toolName !== QUERY_RECORDS_TOOL) return undefined;
  const table = parseResultEnvelope(p.output ?? p.result)?.table;
  return table === undefined ? undefined : tableFromDescriptor(table, `the \`table\` of a \`${QUERY_RECORDS_TOOL}\` result`);
}

/**
 * The tool whose result persists a chart. `@objectstack/spec` declares it only
 * as a member of `PLATFORM_TOOLS_BY_PACKAGE['service-ai']`, with no constant of
 * its own; `mapMessages.persistedChart-25908.test.ts` pins this spelling to
 * that registry.
 */
export const VISUALIZE_DATA_TOOL = 'visualize_data';

/**
 * objectstack#25908 — the ONE reader of the chart a `visualize_data` result
 * persisted. The streamed `data-chart` part is transient, so after a reload the
 * tool result is the only record of the chart: one JSON string whose `chart`
 * key holds the very descriptor the part carried as `data`. Its top-level
 * `rows` are a preview cut for the model's narration and are never drawn, and
 * a result persisted before the producer wrote `chart` gets no chart: nothing
 * is rebuilt from its other keys.
 *
 * objectstack#34716 — beside `chart`, the envelope's top-level `chartId` names
 * the chart a result draws; a redraw repeats the id of the chart it replaces.
 * Only a non-empty string is an id: a result without one keeps `chartId`
 * undefined and stays its own chart.
 */
function chartFromToolResult(p: AnyPart): { chart: ChatChart; chartId?: string } | undefined {
  const toolName = p.type === 'dynamic-tool' ? p.toolName : p.type?.replace(/^tool-/, '');
  if (toolName !== VISUALIZE_DATA_TOOL) return undefined;
  const envelope = parseResultEnvelope(p.output ?? p.result);
  const chart = chartFromDescriptor(envelope?.chart);
  if (!chart) return undefined;
  const chartId = envelope?.chartId;
  return typeof chartId === 'string' && chartId.length > 0 ? { chart, chartId } : { chart };
}

/**
 * objectstack#25908 — a stored message's charts, each with the `textOffset` at
 * which it sat among the text parts: its `data-chart` parts or, when it has
 * none, the charts its `visualize_data` results persisted. The offsets index
 * the join of the text parts, which is the `content` app-shell's hydration
 * builds.
 */
export function chartsFromParts(parts: readonly AnyPart[]): ChatChart[] | undefined {
  return extractCharts([...parts], { anchored: true });
}

/** One part {@link chartAnswerParts} writes. */
export type ChartAnswerPart =
  | { type: 'text'; text: string }
  | { type: 'data-chart'; data: Omit<ChatChart, 'textOffset'> };

/**
 * The inverse of {@link chartsFromParts}: the text cut at each chart's
 * `textOffset`, with the chart between the runs as a `data-chart` part, so a
 * message rebuilt from these parts maps back to the same `content` and the
 * same charts at the same offsets. A chart without an offset, or past the end
 * of the text, follows all of it; an empty run is left out.
 */
export function chartAnswerParts(
  content: string,
  charts: readonly ChatChart[] | undefined,
): ChartAnswerPart[] {
  const placed = (charts ?? [])
    .map((chart, order) => ({
      chart,
      order,
      at:
        typeof chart.textOffset === 'number' && Number.isFinite(chart.textOffset)
          ? Math.min(Math.max(chart.textOffset, 0), content.length)
          : content.length,
    }))
    .sort((a, b) => a.at - b.at || a.order - b.order);
  const parts: ChartAnswerPart[] = [];
  let cursor = 0;
  for (const { chart, at } of placed) {
    if (at > cursor) parts.push({ type: 'text', text: content.slice(cursor, at) });
    cursor = at;
    const { textOffset: _placement, ...data } = chart;
    parts.push({ type: 'data-chart', data });
  }
  if (cursor < content.length) parts.push({ type: 'text', text: content.slice(cursor) });
  return parts;
}

/**
 * objectstack#37487 — the ONE allow-list of the data parts a stored answer
 * keeps when a rebuild turns it back into parts: the app-shell message cache
 * (`sanitizeChatMessagesForCache`) and the `useObjectChat` `initialMessages`
 * store rebuild both write through {@link storedAnswerParts}, and app-shell's
 * history rebuild reads the same fields back (`storedAnswerData` in
 * `./mapMessages`). Every other data part a live stream gave is transient
 * (progress frames, build trees) and is not kept. Keyed by the message field
 * that carries the part's payload between rebuilds.
 *
 * The table names the kept parts; it does not drive the code. A further kept
 * part takes three edits: an entry here, its write in
 * {@link storedAnswerParts}, and its read in `storedAnswerData`.
 *
 * `recordCitations` and `turnEnd` are spelled here rather than imported so this
 * eager module stays free of `@objectstack/spec/ai` and the schemas it loads;
 * `useObjectChat.recordCitationsReload-37487.test.tsx` pins the first to the
 * spec's `RECORD_CITATIONS_PART_TYPE`, and `continueTurn-38609.test.tsx` the
 * second to `TURN_END_PART_TYPE`.
 */
export const STORED_ANSWER_DATA_PARTS = {
  /** Positional: written between the text runs at each chart's `textOffset`. */
  charts: 'data-chart',
  /**
   * The answer's verified record citations (ADR-0160 D9), kept as the list
   * that was verified when the answer was produced and never verified again
   * (ruling Q1 on objectstack#37144). Not positional: it follows the text.
   */
  recordCitations: 'data-record-citations',
  /**
   * Why the turn ended and whether it may be resumed (`TurnEndSchema`), on the
   * turn's last answer. Kept so a reloaded conversation still offers Continue
   * under an answer the server says may be carried on. Not positional.
   */
  turnEnd: 'data-turn-end',
  /**
   * objectstack#40182 — the answer's live result tables: each the QUERY the
   * answer was given (`ChatTable`), never a row, so a reload draws the table
   * again and it reads its rows afresh, as the viewer. Not positional: the
   * tables follow the text.
   */
  tables: TABLE_PART_TYPE,
} as const;

/** The part id the live stream gives the citations part, so a rebuilt store holds one part as the stream did. */
const RECORD_CITATIONS_PART_ID = 'record-citations';

/** The part id prefix a rebuilt store gives each table part, one id per table so none replaces another. */
const TABLE_PART_ID_PREFIX = 'table-';

/** The part id a rebuilt store gives the turn end part, so a later turn end of the same answer is read after it. */
const TURN_END_PART_ID = 'turn-end';

/** The payloads {@link storedAnswerParts} keeps, read off a rendered message. */
export interface StoredAnswerData {
  charts?: readonly ChatChart[];
  /** The already-parsed list the message carries; written as it is. */
  recordCitations?: readonly unknown[];
  /** The already-parsed turn end the message carries; written as it is. */
  turnEnd?: object;
  /** objectstack#40182 — the answer's live result tables, written as their queries. */
  tables?: readonly ChatTable[];
}

/** One part {@link storedAnswerParts} writes. */
export type StoredAnswerPart =
  | ChartAnswerPart
  | { type: typeof STORED_ANSWER_DATA_PARTS.recordCitations; id: string; data: unknown[] }
  | { type: typeof STORED_ANSWER_DATA_PARTS.turnEnd; id: string; data: object }
  | { type: typeof STORED_ANSWER_DATA_PARTS.tables; id: string; data: ChatTable };

/**
 * An answer's text with every data part {@link STORED_ANSWER_DATA_PARTS}
 * keeps: the charts at their offsets ({@link chartAnswerParts}), then the
 * citations list, then the live result tables (each its query, re-narrowed so
 * no key beyond the contract is written), then the turn end. An empty or
 * absent list writes no part, nor does an absent turn end.
 */
export function storedAnswerParts(content: string, data: StoredAnswerData): StoredAnswerPart[] {
  const parts: StoredAnswerPart[] = chartAnswerParts(content, data.charts);
  if (data.recordCitations && data.recordCitations.length > 0) {
    parts.push({
      type: STORED_ANSWER_DATA_PARTS.recordCitations,
      id: RECORD_CITATIONS_PART_ID,
      data: [...data.recordCitations],
    });
  }
  (data.tables ?? []).forEach((table, i) => {
    const kept = tableFromDescriptor(table);
    if (kept) parts.push({ type: STORED_ANSWER_DATA_PARTS.tables, id: `${TABLE_PART_ID_PREFIX}${i}`, data: kept });
  });
  if (data.turnEnd) {
    parts.push({ type: STORED_ANSWER_DATA_PARTS.turnEnd, id: TURN_END_PART_ID, data: data.turnEnd });
  }
  return parts;
}

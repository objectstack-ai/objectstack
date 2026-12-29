// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sync wizard's web service path (ADR-0153): which declared connectors a
 * package can sync from, the test read it asks for
 * (`POST /automation/_source-trial`), what it proposes from the report, and the
 * three items it saves: the `synced` object, the mapping with its
 * `connectorSource`, and the pull job. Pure, like `syncWizardModel.ts`.
 *
 * The report is the only word on how a source pages: a mapping is written from a
 * test that read a second page, or that says the first one is everything, or
 * from the person's own statement that it is. Nothing here guesses.
 */

import { romanizeHan, slugify } from '@object-ui/react';
import type { ConnectorSourceTrialReport, ConnectorSourceTrialRequest } from '@objectstack/spec/api';
import type { ConnectorDescriptor } from '@objectstack/spec/integration';

import { humanizeKey } from '../metadata-admin/inspectors/json-schema-to-fields.js';
import { EXACT_DIGITS, jobItem, proposeSource, syncNames, syncedObject, type FieldChoice, type SourceColumn, type SourceProposal, type SyncItem, type SyncTarget } from './syncWizardModel.js';

/** The capability `POST /automation/_source-trial` asks for beside the one that starts a sync. */
export const SOURCE_TEST_CAPABILITY = 'manage_metadata';

/** A connector as `GET /automation/connectors` serves it. */
export type Service = Pick<ConnectorDescriptor, 'name' | 'label' | 'packageId' | 'provider' | 'state' | 'origin' | 'actions'>;
export type ServiceAction = Service['actions'][number];
export type Paging = NonNullable<ConnectorSourceTrialRequest['paging']>;

/** A pull reads these two; the rest have no answer it could read. */
const PROVIDERS = new Set(['rest', 'openapi']);

/**
 * The services a mapping of the package can name, one to a name as the server
 * resolves it: the package's own, else the only holder among the packages it
 * depends on. `scope` unread narrows nothing, and the server judges the test.
 */
export function offeredServices(all: readonly Service[], scope?: { packageId: string; dependencies: readonly string[] }): Service[] {
  const readable = all.filter((s) => s.origin === 'declarative' && s.state === 'ready' && PROVIDERS.has(s.provider ?? '') && readActions(s).length > 0);
  if (!scope) return readable;
  return readable.filter((s) => {
    if (s.packageId === undefined || s.packageId === scope.packageId) return true;
    if (!scope.dependencies.includes(s.packageId)) return false;
    const holders = all.filter((o) => o.name === s.name && o.packageId !== undefined && (o.packageId === scope.packageId || scope.dependencies.includes(o.packageId)));
    return holders.length === 1;
  });
}

/** What can be read from a service: a `rest` one takes an address, an `openapi` one lists its operations. */
export const readActions = (s: Service): ServiceAction[] => s.actions.filter((a) => (s.provider === 'rest' ? a.key === 'request' : a.effect === 'read'));

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; description?: string };
const declared = (action: ServiceAction | undefined, at: 'path' | 'query'): Schema => ((action?.inputSchema as Schema | undefined)?.properties?.[at] ?? {});

/** The parameters in the address of an `openapi` operation: each needs a value. */
export const addressParams = (action: ServiceAction | undefined): string[] => Object.keys(declared(action, 'path').properties ?? {});
/** The query parameters an operation cannot be called without. */
export const requiredParams = (action: ServiceAction | undefined): string[] => declared(action, 'query').required ?? [];

export interface FixedParam { name: string; value: string }
export type PagingChoice = 'page' | 'offset' | 'cursor' | 'none';

/** What the person has said to read. */
export interface ServiceRead {
  action: string;
  /** A `rest` address. */
  path: string;
  /** The values in an `openapi` operation's address, by name. */
  inAddress: Record<string, string>;
  params: FixedParam[];
  /** The list, where the person chose another than the likeliest. */
  recordsPath?: string;
  /** How it pages, as the person says; absent, the test finds out. */
  paging?: { style: PagingChoice; param: string; nextPath: string };
}

export const readOf = (action: ServiceAction): ServiceRead => ({
  action: action.key, path: '', inAddress: {}, params: requiredParams(action).map((name) => ({ name, value: '' })),
});

/** Whether everything the read needs is filled in. */
export function canTest(s: Service, read: ServiceRead): boolean {
  const filled = (v: string | undefined) => !!v?.trim();
  if (read.params.some((p) => filled(p.name) !== filled(p.value))) return false;
  if (read.paging && read.paging.style !== 'none' && (!filled(read.paging.param) || (read.paging.style === 'cursor' && !filled(read.paging.nextPath)))) return false;
  const action = readActions(s).find((a) => a.key === read.action);
  if (s.provider === 'rest') return filled(read.path);
  return !!action && addressParams(action).every((name) => filled(read.inAddress[name]))
    && requiredParams(action).every((name) => read.params.some((p) => p.name.trim() === name && filled(p.value)));
}

/** A typed value as the operation declares it: a number sent as text is refused before it is sent. */
function valueFor(schema: Schema | undefined, text: string): string | number | boolean {
  const type = Array.isArray(schema?.type) ? schema.type.find((x) => x !== 'null') : schema?.type;
  if ((type === 'integer' || type === 'number') && Number.isFinite(Number(text))) return Number(text);
  if (type === 'boolean' && (text === 'true' || text === 'false')) return text === 'true';
  return text;
}

/** The fixed input, spelled for the test; {@link connectorItems} saves the same one. */
function inputOf(s: Service, read: ServiceRead): Pick<ConnectorSourceTrialRequest, 'path' | 'query'> {
  const action = readActions(s).find((a) => a.key === read.action);
  const typed = (at: 'path' | 'query', entries: Array<[string, string]>) =>
    Object.fromEntries(entries.map(([name, value]) => [name, valueFor(declared(action, at).properties?.[name], value.trim())]));
  const query = typed('query', read.params.filter((p) => p.name.trim()).map((p) => [p.name.trim(), p.value]));
  const inAddress = typed('path', addressParams(action).map((name) => [name, read.inAddress[name] ?? '']));
  return {
    ...(s.provider === 'rest' ? { path: read.path.trim() } : Object.keys(inAddress).length > 0 ? { path: inAddress } : {}),
    ...(Object.keys(query).length > 0 ? { query } : {}),
  };
}

/** The test read of what the person has said. */
export function trialRequest(packageId: string, s: Service, read: ServiceRead): ConnectorSourceTrialRequest {
  const { paging } = read;
  return {
    package: packageId, connector: s.name, action: read.action, ...inputOf(s, read),
    ...(read.recordsPath ? { recordsPath: read.recordsPath } : {}),
    ...(paging ? {
      paging: paging.style === 'none' ? { style: 'none' as const }
        : { style: paging.style, param: paging.param.trim(), ...(paging.nextPath.trim() ? { nextPath: paging.nextPath.trim() } : {}) },
    } : {}),
  };
}

/** The way to a second page as a report names it. */
const wayOf = ({ style, param, nextPath }: ConnectorSourceTrialReport['paging']): Paging | null =>
  (style && style !== 'none' && param ? { style, param, ...(nextPath ? { nextPath } : {}) } : null);

/**
 * The way to a second page that the report of a test without `paging` names and
 * nobody tried: the first answer said that it is everything. A pull sends the
 * page or the offset with its first request already, and a service can refuse
 * it or count from 0, so the way is tested before it is saved. A cursor is sent
 * only once an answer holds one.
 */
export function untriedWay({ paging, calls }: ConnectorSourceTrialReport): Paging | null {
  return paging.state === 'complete' && calls < 2 && paging.style !== 'cursor' ? wayOf(paging) : null;
}

/**
 * Whether the pages were read and only their start is unknown: the service did
 * not answer the call that checks whether page 1 is its first page. A number of
 * records to skip starts at 0 everywhere, and a second test needs no such call.
 */
export const startUnchecked = ({ paging }: ConnectorSourceTrialReport): boolean => paging.startUnchecked === true && paging.style === 'page';

/**
 * Whether the service may have refused the first request because it names no
 * page: a test without `paging` asks for none, so a service that needs one
 * answers it with nothing that can be read.
 */
export const mayNeedPage = ({ outcome, lists }: ConnectorSourceTrialReport): boolean =>
  outcome === 'rejected' || outcome === 'source_error' || (outcome === 'no_list' && lists.length === 0);

/**
 * The `paging` block a report stands for, or `null` where it does not show that
 * every page can be read. An answer that is everything today shows it only with
 * the way to a second page, tried or read from the place it names, because its
 * source grows: that a source never pages is the person's to say. So is that
 * its first page is page 1 (`fromOne`), where the test could not check it.
 */
export function provenPaging(report: ConnectorSourceTrialReport, fromOne = false): Paging | null {
  const { paging, calls } = report;
  const { state, style, nextPath } = paging;
  if (fromOne && startUnchecked(report)) return wayOf(paging);
  if (state === 'not_tried') return style === 'none' ? { style } : null;
  return state === 'proven' || (state === 'complete' && (calls > 1 || nextPath)) ? wayOf(paging) : null;
}

export type Problem = NonNullable<ConnectorSourceTrialReport['fields'][number]['problem']>;
/** A field of the records that a sync cannot copy, and why. */
export interface LeftOut { name: string; problem: Problem }

export interface ServiceProposal extends SourceProposal {
  leftOut: LeftOut[];
  /** A value of each field, as the first record that has one holds it. */
  examples: Record<string, string>;
  /** The fields a "changed since" parameter can be tested by. */
  changes: Array<{ field: string; testFrom: string }>;
}

const TYPES = { text: 'text', mixed: 'text', unknown: 'text', integer: 'number', number: 'number', boolean: 'boolean', date: 'date', datetime: 'datetime' } as const;

/** The source's own word as an identifier, by the rule every Studio name goes by; "orderNumber" is two words. */
export const serviceName = (word: string): string => slugify(romanizeHan(word.replace(/([a-z0-9])([A-Z])/g, '$1_$2')));

function fieldName(source: string, taken: Set<string>): string {
  const plain = serviceName(source) || 'field';
  let name = plain;
  for (let n = 2; taken.has(name); n += 1) name = `${plain}_${n}`;
  taken.add(name);
  return name;
}

/** The fields a report found filled in every record and different in each, less a number too long for a sync to copy as a key. */
const keysOf = ({ keys, sample }: ConnectorSourceTrialReport): string[] =>
  keys.filter((name) => !sample.some((r) => typeof r[name] === 'number' && Math.abs(r[name]) >= 10 ** EXACT_DIGITS));

/** What the wizard proposes from a report that read records. */
export function proposeService(report: ConnectorSourceTrialReport): ServiceProposal {
  // A field inside an object shows as that object: a sync copies neither.
  const top = report.fields.filter((f) => f.parent === undefined);
  const taken = new Set<string>();
  const columns: SourceColumn[] = top.filter((f) => !f.problem && f.type in TYPES).map((f) => ({
    column: fieldName(f.name, taken), remote: f.name, type: TYPES[f.type as keyof typeof TYPES], label: humanizeKey(f.name),
    ...(f.type === 'integer' ? { scale: 0 } : {}),
    ...(f.filled === 0 ? { empty: true } : {}),
  }));
  const columnOf = new Map(columns.map((c) => [c.remote, c.column]));
  const key = keysOf(report).map((name) => columnOf.get(name)).find((c) => c !== undefined);
  const proposal = proposeSource(columns, key === undefined ? [] : [key]);
  return {
    ...proposal,
    // A field with no value in the page has no type to go by.
    fields: proposal.fields.map((f) => (f.empty ? { ...f, include: false } : f)),
    full: true,
    changeColumn: null,
    leftOut: top.flatMap((f) => (f.problem ? [{ name: f.name, problem: f.problem }] : [])),
    examples: Object.fromEntries(columns.map((c) => [c.column, String(report.sample.map((r) => r[c.remote]).find((v) => v !== null && v !== undefined && v !== '') ?? '')])),
    changes: report.changeTimes.flatMap(({ field, testFrom }) => (testFrom && columnOf.has(field) ? [{ field: columnOf.get(field)!, testFrom }] : [])),
  };
}

/** The fields that can be the key. */
export const keyChoices = (p: ServiceProposal, report: ConnectorSourceTrialReport): FieldChoice[] =>
  keysOf(report).flatMap((name) => p.fields.filter((f) => f.remote === name));

/** The query parameter an operation declares for "changed since", where its name says so. */
export const changeParamOf = (action: ServiceAction | undefined): string =>
  Object.keys(declared(action, 'query').properties ?? {}).find((name) => /since|updat|modif|chang/i.test(name)) ?? '';

/** The name of what is read, for the object: the address's last word, or the operation's without its verb. */
export function subjectOf(s: Service, read: ServiceRead): string {
  if (s.provider === 'rest') return read.path.split(/[?#]/)[0].split('/').filter((part) => /\p{L}/u.test(part)).pop() ?? s.name;
  const bare = read.action.replace(/^(list|get|find|search|query|read|fetch)[_-]?(all[_-]?)?(?=[A-Za-z])/i, '');
  return bare.replace(/^./, (c) => c.toLowerCase());
}

/** What is read, as a person knows it: the address, or the operation's title. */
export const addressOf = (s: Service, read: ServiceRead): string =>
  (s.provider === 'rest' ? read.path.trim() : readActions(s).find((a) => a.key === read.action)?.label || read.action);

export interface ConnectorChoices extends SyncTarget {
  service: Service;
  read: ServiceRead;
  recordsPath: string;
  paging: Paging;
  fields: FieldChoice[];
  keyColumn: string;
  /** Read only the records changed since the last sync: the field that says so, and the parameter that asks. */
  changed?: { column: string; param: string };
  deletedColumn: string | null;
  deleted: 'keep' | 'mark';
}

/** The three items, in the order they are saved. */
export function connectorItems(c: ConnectorChoices): SyncItem[] {
  const needed = (f: FieldChoice) => f.column === c.keyColumn || f.column === c.changed?.column;
  const used = c.fields.filter((f) => f.include || needed(f));
  const { mapping } = syncNames(c.name);
  const byColumn = new Map(c.fields.map((f) => [f.column, f]));
  // A service that flags a deleted record may keep sending it, so its flag is read on a full read too. Without one, only a
  // full read sees a delete, by the record's absence.
  const flag = c.deleted === 'mark' && c.deletedColumn ? byColumn.get(c.deletedColumn)!.remote : undefined;
  return [
    // A whole number in the page tested can be a fraction in the next one, so only the key is declared whole.
    syncedObject(c, used.map((f) => (f.column === c.keyColumn ? f : { ...f, scale: undefined })), c.keyColumn),
    {
      type: 'mapping',
      item: {
        name: mapping,
        label: c.label,
        targetObject: c.name,
        mode: 'upsert',
        upsertKey: [byColumn.get(c.keyColumn)!.field],
        fieldMapping: used.map((f) => ({ source: f.remote, target: f.field })),
        connectorSource: {
          connector: c.service.name,
          action: c.read.action,
          input: { ...(c.service.provider === 'rest' ? { method: 'GET' } : {}), ...inputOf(c.service, c.read) },
          recordsPath: c.recordsPath,
          paging: c.paging,
          ...(c.changed ? { watermark: { field: byColumn.get(c.changed.column)!.remote, param: c.changed.param } } : {}),
          deletePolicy: c.deleted === 'mark' && (!c.changed || flag) ? 'mark' : 'ignore',
          ...(flag ? { deletedField: flag } : {}),
        },
      },
    },
    jobItem(c, mapping),
  ];
}

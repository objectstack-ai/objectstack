/**
 * What one `sys_audit_log` row changed, in words (objectstack#44759).
 *
 * The browser's drawer printed `old_value` and `new_value` as two blocks of
 * JSON. {@link AuditRowChanges} draws the same payload as one line per changed
 * field, "label · before → after", with the stored JSON behind a disclosure.
 *
 * Which fields are listed is the record history's own rule (app-shell's
 * `collectAuditChanges`, module-internal there): the bookkeeping columns, a
 * hidden field and a computed one are left out, and so is a pair that holds the
 * same thing on both sides. How a value reads is the record page's own cell for
 * its type; a reference is named through `RecordPointerCell`, the resolver the
 * page's Record column uses, so a person or a record is named only when this
 * reader's own read of it answers.
 *
 * Nothing is drawn that the JSON does not hold: the lines are the served
 * payload's own keys. A key the served object does not declare (removed since,
 * or not served to this reader) keeps its API name and its stored text.
 *
 * {@link AuditAddressLine} and {@link AuditAddressDetail} draw the caller's
 * address, and only where the ledger records one.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { REFERENCE_VALUE_TYPES, referenceTargetOf } from '@objectstack/spec/browser-safe';
import { Collapsible, CollapsibleContent, CollapsibleTrigger, EmptyValue, cn } from '@object-ui/components';
import { getCellRenderer, resolveCellRendererType, type CellRendererProps } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/i18n';
import { RecordPointerCell, type RecordPointerSource } from '@object-ui/plugin-grid';
import { ArrowRight, ChevronRight } from 'lucide-react';

type Values = Record<string, unknown>;

/** One field of a served object document, as far as this module reads it. */
interface FieldDef {
  type?: string;
  label?: string;
  hidden?: boolean;
  [key: string]: unknown;
}

/** The columns the platform keeps on every record: they change with each write and say nothing about it. */
const BOOKKEEPING_FIELDS: ReadonlySet<string> = new Set([
  'id', '_id', 'created_at', 'created_by', 'updated_at', 'updated_by',
  'organization_id', 'tenant_id', 'is_deleted', 'deleted_at', 'space',
]);

/** Types the server computes: the two snapshots hold them unevenly, and their source fields are listed. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/** Types whose cell cuts the text to one line; here the whole text is what changed. */
const PLAIN_TEXT_TYPES: ReadonlySet<string> = new Set(['text', 'textarea', 'code']);

/**
 * The actions whose writers stamp `ip_address` (plugin-audit: the auth events,
 * a credential's use, a refused SCIM call). A row of any other action never
 * holds one, so an empty cell on it would read as "looked, and found none".
 */
const ADDRESS_ACTIONS: ReadonlySet<string> = new Set([
  'login', 'logout', 'login_failed', 'account_locked', 'identity_linked', 'identity_unlinked',
  'credential_use', 'scim_refused',
]);

const isObject = (v: unknown): v is Values => typeof v === 'object' && v !== null && !Array.isArray(v);

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** One side of the payload: `null` where none is stored, `undefined` where it is not a set of fields. */
function sideOf(stored: unknown): Values | null | undefined {
  if (!stored) return null;
  if (typeof stored !== 'string') return isObject(stored) ? stored : undefined;
  try {
    const parsed: unknown = JSON.parse(stored);
    return isObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function changedKeys(before: Values | null, after: Values | null, fields: Record<string, FieldDef>): string[] {
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((key) => {
    const def = fields[key];
    if (BOOKKEEPING_FIELDS.has(key) || def?.hidden === true || COMPUTED_TYPES.has(def?.type ?? '')) return false;
    const from = before?.[key];
    const to = after?.[key];
    return !(isBlank(from) && isBlank(to)) && JSON.stringify(from) !== JSON.stringify(to);
  });
}

/** The record id a stored reference holds, if any. */
function idOf(value: unknown): string | null {
  const id = isObject(value) ? value.id : value;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
}

function PlainText({ children }: { children: ReactNode }) {
  return <span className="block max-h-48 overflow-y-auto whitespace-pre-wrap break-words">{children}</span>;
}

/** One side of one field, as its record shows it. */
function AuditValue({ name, def, value, record, dataSource }: {
  name: string;
  def: FieldDef | undefined;
  value: unknown;
  /** The side's other values, for a cell that reads a sibling. */
  record: Values;
  dataSource: RecordPointerSource | null | undefined;
}) {
  const { t } = useObjectTranslation();
  if (isBlank(value)) return <EmptyValue />;
  if (typeof value === 'boolean') {
    return <>{value ? t('common.yes', { defaultValue: 'Yes' }) : t('common.no', { defaultValue: 'No' })}</>;
  }
  // No declaration, or the mark plugin-audit stores in place of a value too
  // long to keep (`{ $truncated: … }`): the stored text, as the JSON has it.
  if (!def || (isObject(value) && '$truncated' in value)) {
    return <PlainText>{typeof value === 'string' ? value : JSON.stringify(value)}</PlainText>;
  }
  const target = REFERENCE_VALUE_TYPES.has(def.type ?? '') ? referenceTargetOf(def) : undefined;
  if (target) {
    return (
      <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
        {(Array.isArray(value) ? value : [value]).map((entry, i) => {
          const recordId = idOf(entry);
          return recordId === null
            ? <PlainText key={i}>{JSON.stringify(entry)}</PlainText>
            : <RecordPointerCell key={i} pointer={{ objectName: target, recordId }} dataSource={dataSource} />;
        })}
      </span>
    );
  }
  const type = resolveCellRendererType(def);
  if (typeof value === 'string' && PLAIN_TEXT_TYPES.has(type) && !Array.isArray(def.options)) {
    return <PlainText>{value}</PlainText>;
  }
  const Cell = getCellRenderer(type);
  // `inGridColumn`: a date reads as the day it is, never "6 days ago", which
  // moves under a ledger entry. `percentDisplay`: the number without its bar.
  const field = { ...def, name, percentDisplay: 'plain' } as unknown as CellRendererProps['field'];
  // eslint-disable-next-line react-hooks/static-components -- getCellRenderer returns the registry's module-level renderer for the type, not a component created during render
  return <Cell value={value} field={field} dependentValues={record} inGridColumn />;
}

/** A stored JSON text, indented; a text that is not JSON is drawn as stored. */
export function StoredJson({ label, text, className }: { label?: string; text: string; className?: string }) {
  const pretty = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }, [text]);
  return (
    <div>
      {label && <div className="text-xs text-muted-foreground mb-1">{label}</div>}
      <pre dir="ltr" className={cn('rounded-md bg-muted p-3 text-xs font-mono whitespace-pre-wrap break-words overflow-auto', className)}>
        {pretty}
      </pre>
    </div>
  );
}

export interface AuditRowChangesProps {
  oldValue?: string | null;
  newValue?: string | null;
  /** The served document of the row's object, if any. */
  objectDef: unknown;
  /** Where the records a reference names are read, as this reader. */
  dataSource: RecordPointerSource | null | undefined;
}

/**
 * The drawer's change payload. An update shows both sides of each field; a
 * create shows what was set and a delete what was lost, the same list with one
 * side. A payload with no line to draw (only bookkeeping changed, or it is not
 * a set of fields) shows its JSON at once.
 */
export function AuditRowChanges({ oldValue, newValue, objectDef, dataSource }: AuditRowChangesProps) {
  const { t } = useObjectTranslation();
  const [jsonOpen, setJsonOpen] = useState(false);
  const declared = (objectDef as { fields?: unknown } | null | undefined)?.fields;
  const fields = (isObject(declared) ? declared : {}) as Record<string, FieldDef>;
  const before = sideOf(oldValue);
  const after = sideOf(newValue);
  const keys = before === undefined || after === undefined ? [] : changedKeys(before, after, fields);

  const title = t('console.system.auditLog.changePayload', { defaultValue: 'Change payload' });
  const beforeLabel = t('console.system.auditLog.before', { defaultValue: 'Before' });
  const afterLabel = t('console.system.auditLog.after', { defaultValue: 'After' });
  const json = (
    <div className="space-y-3">
      {oldValue && <StoredJson label={beforeLabel} text={oldValue} className="max-h-64" />}
      {newValue && <StoredJson label={afterLabel} text={newValue} className="max-h-64" />}
    </div>
  );

  const bothSides = !!before && !!after;
  const columns = bothSides
    ? '@md:grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)_1rem_minmax(0,2fr)]'
    : '@md:grid-cols-[minmax(6rem,1fr)_minmax(0,4fr)]';
  const side = (key: string, values: Values, which: 'before' | 'after') => (
    <span
      className={cn('min-w-0 max-w-full break-words', which === 'before' && 'text-muted-foreground')}
      data-audit-side={which}
    >
      <span className="sr-only">{which === 'before' ? beforeLabel : afterLabel}: </span>
      <AuditValue name={key} def={fields[key]} value={values[key]} record={values} dataSource={dataSource} />
    </span>
  );

  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">{title}</div>
      {keys.length === 0 ? json : (
        <>
          <div className="@container rounded-md border" data-testid="audit-changes">
            <div className={cn('hidden gap-x-3 border-b px-3 py-2 text-xs text-muted-foreground @md:grid', columns)} aria-hidden>
              <span />
              {before && <span>{beforeLabel}</span>}
              {bothSides && <span />}
              {after && <span>{afterLabel}</span>}
            </div>
            <dl className="divide-y text-sm">
              {keys.map((key) => (
                <div
                  key={key}
                  className={cn('grid grid-cols-1 gap-x-3 gap-y-1 px-3 py-2.5 @md:items-start', columns)}
                  data-audit-field={key}
                >
                  <dt className="break-words text-xs leading-5 text-muted-foreground">{fields[key]?.label || key}</dt>
                  <dd className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 @md:contents">
                    {before && side(key, before, 'before')}
                    {after && (
                      <span className="flex min-w-0 max-w-full items-start gap-x-2 @md:contents">
                        {bothSides && <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                        {side(key, after, 'after')}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <Collapsible open={jsonOpen} onOpenChange={setJsonOpen}>
            <CollapsibleTrigger
              className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`${title} JSON`}
              data-testid="audit-stored-json-toggle"
            >
              <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', jsonOpen && 'rotate-90')} aria-hidden />
              JSON
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-2">{json}</CollapsibleContent>
          </Collapsible>
        </>
      )}
    </div>
  );
}

interface AddressRow {
  action?: string;
  ip_address?: string | null;
}

/** A list row's address, under its actor. A row that carries none draws nothing. */
export function AuditAddressLine({ row }: { row: AddressRow }) {
  const { t } = useObjectTranslation();
  if (!row.ip_address) return null;
  const label = t('console.system.auditLog.ipAddress', { defaultValue: 'IP Address' });
  return (
    <span className="mt-0.5 block font-mono text-xs text-muted-foreground" title={label} data-testid="audit-row-address">
      <span className="sr-only">{label}: </span>
      {row.ip_address}
    </span>
  );
}

/**
 * The drawer's address cell: for a row that carries one, or whose kind records
 * one (a dash there says none was established). Nothing for any other row.
 */
export function AuditAddressDetail({ row }: { row: AddressRow }) {
  const { t } = useObjectTranslation();
  if (!row.ip_address && !ADDRESS_ACTIONS.has(row.action ?? '')) return null;
  return (
    <div data-testid="audit-address">
      <div className="text-xs text-muted-foreground">{t('console.system.auditLog.ipAddress', { defaultValue: 'IP Address' })}</div>
      <div className="font-mono">{row.ip_address || '—'}</div>
    </div>
  );
}

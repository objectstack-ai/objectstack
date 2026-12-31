/**
 * Who and what an audit row is about, as the browser's drawer shows it: by
 * name, with the stored id one click away (objectstack#47393).
 *
 * The drawer printed the actor's, the tenant's and the record's ids as text.
 * An id names nothing to the reader, yet support and API work need it, so each
 * is copied instead of read.
 *
 * A name comes from `RecordPointerCell`, the resolver the page's Record column
 * uses: a record this reader cannot read, or that is gone, is said to be
 * unavailable there, and its id can still be copied.
 *
 * A page served over plain `http` has no clipboard, and a browser may refuse
 * one. The id is then shown under the name to be selected, with a line that
 * says so: the button is the only way to it.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { RecordPointerCell, type RecordPointerSource } from '@object-ui/plugin-grid';
import { Check, Copy } from 'lucide-react';

/** How long the button says the id was copied. */
const COPIED_MS = 1500;

/**
 * Copies `id` and tells `onCopied` whether the browser did; `describedBy` is
 * the caption that tells this drawer's copy buttons apart.
 */
function CopyIdButton({ id, describedBy, onCopied }: { id: string; describedBy: string; onCopied: (done: boolean) => void }) {
  const { t } = useObjectTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const label = copied ? t('detail.copied', { defaultValue: 'Copied!' }) : t('detail.copyRecordId', { defaultValue: 'Copy record ID' });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      onCopied(false);
      return;
    }
    onCopied(true);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      // A phone's tap target, as the record page's copy-id button.
      className="h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 text-muted-foreground hover:text-foreground sm:min-h-0 sm:min-w-0"
      onClick={() => void copy()}
      title={label}
      aria-label={label}
      aria-describedby={describedBy}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-green-600" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
    </Button>
  );
}

export interface AuditIdentityProps {
  /** The caption above the name. */
  caption: string;
  /** The object the id is a record of; without one the id names no record. */
  objectName: string | null | undefined;
  /** The stored id; without one there is nothing to name or copy. */
  recordId: string | null | undefined;
  dataSource: RecordPointerSource | null | undefined;
  /** A name the page already has, drawn in place of a read of the record. */
  name?: ReactNode;
  className?: string;
}

/** One captioned name of the drawer, with its id to copy. */
export function AuditIdentity({ caption, objectName, recordId, dataSource, name, className }: AuditIdentityProps) {
  const { t } = useObjectTranslation();
  const captionId = useId();
  // The id the browser would not copy, not a flag: another record starts clean.
  const [notCopied, setNotCopied] = useState<string | null>(null);
  return (
    <div className={className}>
      <div id={captionId} className="text-xs text-muted-foreground">{caption}</div>
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 break-words">
          {name ?? (objectName && recordId
            ? <RecordPointerCell pointer={{ objectName, recordId }} dataSource={dataSource} />
            : '—')}
        </div>
        {recordId && (
          <CopyIdButton id={recordId} describedBy={captionId} onCopied={(done) => setNotCopied(done ? null : recordId)} />
        )}
      </div>
      {recordId && notCopied === recordId && (
        <div role="alert" className="mt-1 text-xs text-muted-foreground">
          {t('console.system.auditLog.idNotCopied', {
            defaultValue: "The browser didn't copy the ID. Select it here and copy it yourself.",
          })}
          <span className="mt-0.5 block select-all break-all font-mono text-foreground">{recordId}</span>
        </div>
      )}
    </div>
  );
}

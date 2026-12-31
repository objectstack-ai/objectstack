// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The server's own text behind a disclosure: closed at first, one press or key
 * away, selectable and copyable as sent. The marketplace pages say what
 * happened in the reader's language and keep this for support (a catalog that
 * could not be reached, `MarketplacePage`; a refused install,
 * `InstallRefusalNote`).
 *
 * `RefusalMessage` is the other shape: it leads with the server's own first
 * sentence. Here the lead is the page's, so none of the server's words show
 * before the disclosure is opened.
 *
 * The text is server-supplied data, so it is always a text child and never
 * reaches `dangerouslySetInnerHTML`. `aria-live="off"`: the disclosure can sit
 * in a status region, which would otherwise read the whole text aloud when it
 * opens.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Copy } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';

const BOX_TONE = {
  destructive: 'border-destructive/30',
  warning: 'border-warning/40',
} as const;

export function ServerTextDisclosure({ text, lead, label, tone = 'destructive', className, testIdPrefix }: {
  text: string;
  /** Drawn before the trigger, on its line. */
  lead?: ReactNode;
  /** The trigger's words, open and closed alike; More / Less without it. */
  label?: string;
  /** The box's border, from the note it sits in. */
  tone?: keyof typeof BOX_TONE;
  className?: string;
  /** `PREFIX-more` the trigger, `PREFIX-cause` the text, `PREFIX-copy` the copy button. */
  testIdPrefix: string;
}) {
  const { t } = useObjectTranslation();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Denied or unavailable: the text is on screen and selectable.
    }
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn('min-w-0', className)}>
      {lead ? <>{lead}{' '}</> : null}
      <CollapsibleTrigger
        className="group inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium underline underline-offset-2 opacity-80 hover:opacity-100"
        data-testid={`${testIdPrefix}-more`}
      >
        {label ?? (open ? t('refusalDetails.less') : t('refusalDetails.more'))}
        <ChevronDown className="size-3 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent aria-live="off">
        <div className={cn('mt-2 flex items-start gap-1 rounded border bg-background/60 p-2', BOX_TONE[tone])}>
          <pre
            dir="auto"
            data-testid={`${testIdPrefix}-cause`}
            className="min-w-0 flex-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs select-text"
          >
            {text}
          </pre>
          <button
            type="button"
            onClick={() => { void copy(); }}
            aria-label={copied ? t('refusalDetails.copied') : t('refusalDetails.copy')}
            title={copied ? t('refusalDetails.copied') : t('refusalDetails.copy')}
            className="shrink-0 rounded p-1 opacity-80 hover:bg-foreground/10 hover:opacity-100"
            data-testid={`${testIdPrefix}-copy`}
          >
            {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          </button>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

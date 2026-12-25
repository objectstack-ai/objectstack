// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The small pieces Connect an AI Assistant draws in more than one place: a copy
 * button, a copyable snippet, a dialog form's field rows, and the note for a way
 * in this deployment's address cannot offer.
 */

import { useState } from 'react';
import { Button } from '@object-ui/components';
import { Ban, Check, Copy } from 'lucide-react';

export function CopyButton({
  text,
  label,
  copiedLabel,
  variant = 'outline',
}: {
  text: string;
  label?: string;
  /** What the label reads for a moment after a copy; the icon alone changes when absent. */
  copiedLabel?: string;
  variant?: 'outline' | 'default' | 'ghost';
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant={variant}
      size="sm"
      className="shrink-0"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard unavailable (non-secure context) — leave as-is */
        }
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {label ? <span className="ms-1">{copied && copiedLabel ? copiedLabel : label}</span> : null}
    </Button>
  );
}

export function Snippet({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2">
      <pre dir="ltr" className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md bg-muted px-3 py-2 text-xs leading-relaxed">
        <code>{text}</code>
      </pre>
      <CopyButton text={text} />
    </div>
  );
}

/**
 * Form-based clients (a "new connector" dialog rather than a config file):
 * the values to type into each field, each one copyable on its own.
 */
export function FieldRows({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <dl className="space-y-1.5">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center gap-2">
          <dt className="w-24 shrink-0 text-xs text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-1.5 font-mono text-xs">{row.value}</dd>
          <CopyButton text={row.value} />
        </div>
      ))}
    </dl>
  );
}

/**
 * A way in this deployment's address cannot offer: what is not available,
 * why in one sentence, and what makes it available.
 */
export function Unavailable({ title, reason, remedy }: { title: string; reason: string; remedy: string }) {
  return (
    <div role="note" className="flex gap-2 rounded-md border border-dashed px-3 py-2 text-xs">
      <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <div className="space-y-0.5">
        <div className="font-medium">{title}</div>
        <p className="text-muted-foreground">{reason}</p>
        <p className="text-muted-foreground">{remedy}</p>
      </div>
    </div>
  );
}

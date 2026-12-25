// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** What the sync wizard's steps are drawn with, whichever source they read. */

import * as React from 'react';
import { TriangleAlert } from 'lucide-react';
import { Label } from '@object-ui/components';

import { StudioPicker } from '../studio-design/StudioPicker.js';

export const PICKER = 'h-10 w-full rounded-md px-3 text-sm sm:h-9';

export function Warn({ children }: { children: React.ReactNode }) {
  return <p className="flex gap-2 rounded-md border border-warning/40 bg-warning-subtle text-warning-subtle-foreground p-3 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />{children}</p>;
}

/** One of the source's columns, or `null` while none is chosen. */
export function ColumnPicker({ id, title, hint, choose, value, options, onPick }: {
  id: string; title: string; hint: string; choose: string; value: string | null;
  options: Array<{ value: string; label: string }>; onPick: (column: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{title}</Label>
      <StudioPicker id={id} value={value ?? ''} options={[...(value ? [] : [{ value: '', label: choose }]), ...options]} onPick={(v) => { if (v) onPick(v); }} className={PICKER} />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: pick a permission set to add to an own position (mockup
 * `pick`): a searchable list of the sets the position does not name yet,
 * platform sets left out, each with its source and summary. The write is the
 * caller's; a refusal is shown here in the server's words.
 */

import * as React from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  RadioGroup,
  RadioGroupItem,
} from '@object-ui/components';
import { usePositionsCopy } from './positionsCopy.js';
import type { ServedPermissionSet } from './positionsModel.js';
import { SourceBadge, usePositionSourceOf, useSetSummary } from './positionsUi.js';

export interface AddPermissionSetDialogProps {
  positionLabel: string;
  /** The sets that may be added, in the order to list them. */
  candidates: readonly ServedPermissionSet[];
  /** The served people count, or `null`. */
  holders: number | null;
  /** Adds the set; answers the refusal sentence, or `null` when it landed. */
  onAdd: (setName: string) => Promise<string | null>;
  onClose: () => void;
}

export function AddPermissionSetDialog({ positionLabel, candidates, holders, onAdd, onClose }: AddPermissionSetDialogProps) {
  const { c } = usePositionsCopy();
  const sourceOf = usePositionSourceOf();
  const summary = useSetSummary();
  const [query, setQuery] = React.useState('');
  const [picked, setPicked] = React.useState<string>('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const shown = candidates.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || String(s.label ?? '').toLowerCase().includes(q),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="position-add-set-dialog">
        <DialogHeader>
          <DialogTitle>{c('pick.title', { position: positionLabel })}</DialogTitle>
        </DialogHeader>
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={c('pick.search')}
          aria-label={c('pick.search')}
          data-testid="position-add-set-search"
        />
        {shown.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">{c('pick.none')}</p>
        ) : (
          <RadioGroup value={picked} onValueChange={setPicked} className="max-h-72 gap-1 overflow-auto">
            {shown.map((s) => (
              <label
                key={s.name}
                className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 hover:bg-muted/50"
                data-testid="position-add-set-option"
                data-set={s.name}
              >
                <RadioGroupItem value={s.name} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {s.label || s.name}
                    <SourceBadge source={sourceOf.set(s)} />
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{summary(s)}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        )}
        {holders !== null && holders > 0 && <p className="text-xs text-muted-foreground">{c('pick.effect', { n: holders })}</p>}
        {error && (
          <p className="text-sm text-destructive" role="alert" data-testid="position-add-set-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {c('form.cancel')}
          </Button>
          <Button
            disabled={!picked || busy}
            data-testid="position-add-set-confirm"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const refusal = await onAdd(picked);
                if (refusal === null) onClose();
                else setError(refusal);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? c('write.working') : c('pick.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

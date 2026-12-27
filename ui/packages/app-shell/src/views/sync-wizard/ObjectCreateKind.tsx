// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** How a new object is created: blank, a scheduled copy of external data, or a live external table. */

import * as React from 'react';
import { ExternalLink, RefreshCw, SquarePen } from 'lucide-react';
import { cn } from '@object-ui/components';
import { t, type SupportedLocale } from '../metadata-admin/i18n.js';

export function ObjectCreateKind({ locale, onSync, onVirtual }: { locale: SupportedLocale; onSync: () => void; onVirtual: () => void }) {
  const kinds = [
    ['engine.studio.sync.kindBlank', 'engine.studio.sync.kindBlankHint', SquarePen, undefined],
    ['engine.studio.sync.kindSync', 'engine.studio.sync.kindSyncHint', RefreshCw, onSync],
    ['engine.studio.sync.kindVirtual', 'engine.studio.sync.kindVirtualHint', ExternalLink, onVirtual],
  ] as const;
  return (
    <div role="radiogroup" aria-label={t('engine.studio.sync.kindLabel', locale)} className="grid gap-2" data-testid="object-create-kind">
      {kinds.map(([title, hint, Icon, pick]) => (
        <button key={title} type="button" role="radio" aria-checked={!pick} onClick={pick} className={cn('flex min-h-11 items-center gap-3 rounded-md border px-3 py-2 text-start', pick ? 'hover:bg-muted/60' : 'border-primary bg-primary/5')}>
          <Icon className={cn('h-4 w-4 shrink-0', pick ? 'text-muted-foreground' : 'text-primary')} />
          <span className="min-w-0"><span className="block text-sm font-medium">{t(title, locale)}</span><span className="block text-xs text-muted-foreground">{t(hint, locale)}</span></span>
        </button>
      ))}
    </div>
  );
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { Button } from '@object-ui/components';
import { bundledScriptOrigin } from '@objectstack/spec/data';
import { t, tFormat } from './i18n.js';

/**
 * objectstack#47039 (ADR-0171) — an editor of a script whose first line says
 * that `os push` made it from a function in a synced package's `logic/` folder.
 * An edit of it here goes back to no file, so the editor starts locked, under a
 * note that repeats what the line says. The line is only text, and the file may
 * not exist any more, so a person who may edit can unlock it.
 */
export function useBundledScript(
  source: unknown,
  { readOnly, locale }: { readOnly?: boolean; locale?: string },
): { locked: boolean; note: React.ReactNode } {
  // Per function, so an editor that moves on to another item locks that one.
  const [unlockedFor, setUnlockedFor] = React.useState<string>();
  const origin = bundledScriptOrigin(source);
  if (!origin) return { locked: false, note: null };
  const from = `${origin.file}#${origin.name}`;
  const unlocked = unlockedFor === from;
  return {
    locked: !unlocked,
    note: (
      <div role="note" data-testid="bundled-script-note" className="flex flex-wrap items-center gap-x-2 px-2 py-1.5 text-[11px] text-muted-foreground">
        <span>{tFormat('engine.form.bundledScript', locale, { name: origin.name, file: origin.file })}</span>
        {!readOnly && !unlocked && (
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-[11px]" onClick={() => setUnlockedFor(from)}>
            {t('engine.form.bundledScript.unlock', locale)}
          </Button>
        )}
      </div>
    ),
  };
}

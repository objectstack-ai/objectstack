// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import type { BundledScriptOrigin } from '@objectstack/spec/data';
import { tFormat } from './i18n.js';

/**
 * objectstack#47039 (ADR-0171) — beside a script that `os push` made from a
 * function in the `logic/` folder of a synced package. An edit of it here goes
 * back to no file and the next push takes it away, so the editor that shows the
 * script is read-only and this says where the function is. `origin` is read off
 * the script itself (`bundledScriptOrigin`).
 */
export function BundledScriptNote({ origin, locale }: { origin: BundledScriptOrigin; locale?: string }): React.ReactElement {
  return (
    <p role="note" data-testid="bundled-script-note" className="px-2 py-1.5 text-[11px] text-muted-foreground">
      {tFormat('engine.form.bundledScript', locale, { name: origin.name, file: origin.file })}
    </p>
  );
}

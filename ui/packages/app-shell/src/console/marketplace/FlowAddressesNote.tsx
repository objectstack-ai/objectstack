// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AlertTriangle } from 'lucide-react';

/** The door's rule id (`protocol-flow-address-advisory.user-text.ts`, `@objectstack/metadata-protocol`). */
const RULE = 'flow-bare-address-ended';

/** The `advisories` of an install answer, as this note reads them. */
export type InstallAdvisories = ReadonlyArray<{ rule: string; [key: string]: unknown }>;

/**
 * The flows whose short address an install ended, each in the server's own
 * sentence for the person who installed (`userMessage`, in the language the
 * request asked for): which flow, whether other systems call it, and the full
 * address left for each app's flow. Read from the install answer's
 * `advisories`; every other rule is another reader's. Drawn inside the install
 * result as a caution, because the install succeeded. Nothing when there is none.
 */
export function FlowAddressesNote({ advisories }: { advisories: InstallAdvisories | undefined }) {
  const lines = (Array.isArray(advisories) ? advisories : [])
    .flatMap((a) => (a?.rule === RULE && typeof a.userMessage === 'string' && a.userMessage ? [a.userMessage] : []));
  if (lines.length === 0) return null;
  return (
    <div
      role="alert"
      data-testid="flow-addresses-ended"
      className="mt-2 flex items-start gap-2 whitespace-normal rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-subtle-foreground"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {lines.map((line) => <p key={line} className="break-words">{line}</p>)}
      </div>
    </div>
  );
}

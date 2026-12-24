// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shell's page-actions group (help, Ask AI) for a Setup page that draws
 * its own header and keeps its own buttons at the top end corner
 * (objectstack#44749). The group counts itself, so the shell's corner
 * fallback (`ShellAssistantFallback`), which may only sit over an empty
 * corner, is not drawn over those buttons. Drawn only where the runtime
 * serves AI: without AI there is no fallback, and the header stays as it is.
 */

import * as React from 'react';
import { useAiSurfaceEnabled } from '../../hooks/useAiSurface.js';
import { useShellPageActionsSlot, type ShellPageActionsRender } from '../../layout/shellPageActionsSlot.js';

export function HeaderAssistantGroup({ className }: { className: string }): React.ReactElement | null {
  const renderShellGroup = useShellPageActionsSlot();
  return renderShellGroup ? <ServedGroup className={className} render={renderShellGroup} /> : null;
}

/** Reads the agent catalogue only inside the shell, never on a bare mount or a phone. */
function ServedGroup({ className, render }: { className: string; render: ShellPageActionsRender }): React.ReactElement | null {
  const { enabled } = useAiSurfaceEnabled();
  return enabled ? <div className={className}>{render({})}</div> : null;
}

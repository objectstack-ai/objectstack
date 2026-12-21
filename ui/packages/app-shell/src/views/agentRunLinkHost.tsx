// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's answer to where an AI employee run on an activity row opens
 * (objectstack#41776, ruling Q2 A): a caller who may author metadata follows
 * the run to the agent's Runs tab, at that run; everyone else reads the run id
 * as plain text. The Runs tab is served only to such a caller (ADR-0164 D3),
 * so a link for anyone else would open a page without the tab.
 */

import * as React from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { AgentRunLinkContext, type AgentRunLinkRenderer } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { useCanAuthorMetadata } from '../hooks/useCanAuthorMetadata.js';
import { agentRunAddress } from './metadata-admin/previews/agentRunAddress.js';

const renderAgentRunLink: AgentRunLinkRenderer = (run, text) => (
  <Link
    to={agentRunAddress(run.agentName, run.runId)}
    className="text-primary hover:underline"
    data-testid="activity-agent-run-link"
  >
    {text}
  </Link>
);

/** Provides {@link AgentRunLinkContext} to everything below it. */
export function AgentRunLinkHost({ children }: { children: React.ReactNode }) {
  // Only on a loaded answer: the authoring check fails open while the
  // session's permissions are still loading, and a link offered then would
  // reach a reader who may not open the run.
  const { isLoaded } = usePermissions();
  const canAuthor = useCanAuthorMetadata() && isLoaded;
  // With no router above (a harness) no link is drawn rather than one that goes nowhere.
  const inRouter = useInRouterContext();
  return (
    <AgentRunLinkContext.Provider value={canAuthor && inRouter ? renderAgentRunLink : null}>
      {children}
    </AgentRunLinkContext.Provider>
  );
}

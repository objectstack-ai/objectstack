// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where one AI employee run opens (objectstack#41776, ruling Q2 A): the
 * agent's item page on the "All metadata" area's cross-package leg, at its
 * Runs tab, with the run picked out. A record's activity row links the run
 * it names here, so the address needs no package: the leg opens the agent
 * wherever it is held.
 */

import { RECORD_DETAIL_TAB_PARAM, AGENT_RUN_FOCUS_PARAM } from '../../../urlParams.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataItemAddress } from '../../studio-design/studioAddress.js';

/** The Runs tab's `?tab=` address (`AGENT_RUN_TABS` in `AgentItemTabs.tsx`). */
const RUNS_TAB = 'runs';

/** `/studio/~all/metadata/agent/<agent>?tab=runs&agentRun=<run>`. */
export function agentRunAddress(agentName: string, runId: string): string {
  const query = new URLSearchParams();
  query.set(RECORD_DETAIL_TAB_PARAM, RUNS_TAB);
  query.set(AGENT_RUN_FOCUS_PARAM, runId);
  return studioMetadataItemAddress(STUDIO_ALL_PACKAGES_SEGMENT, 'agent', agentName, { query });
}

/** The run the page was opened at, read from the address once; `null` when none. */
export function readAgentRunFocus(search: string): string | null {
  const value = new URLSearchParams(search).get(AGENT_RUN_FOCUS_PARAM);
  return value && value.trim() ? value.trim() : null;
}

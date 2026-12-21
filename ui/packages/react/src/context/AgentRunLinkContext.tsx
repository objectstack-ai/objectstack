// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where an AI employee run named on an activity row opens (objectstack#41776,
 * ruling Q2 A). The timeline draws the run part of the actor line apart from
 * the actor; the host that may open the run wraps it in a link through this
 * context. With no provider, or a provider answering `null` for this reader,
 * the run stays plain text: the run id is still shown, only not linked.
 *
 * The host owns both the address and who may follow it: the agent's Runs tab
 * is a metadata-authoring surface, so the console provides a link only to a
 * caller who may author metadata. It lives here, not beside the timeline, so
 * the console shell can provide it without loading the timeline's package.
 */

import * as React from 'react';
import type { FeedItem } from '@object-ui/types';

/** The run facts an activity item carries. */
export type FeedAgentRun = NonNullable<FeedItem['agentRun']>;

/**
 * Wraps the run text in a link to the run, or answers `null` when this reader
 * gets no link (the text is then drawn as it is).
 */
export type AgentRunLinkRenderer = (run: FeedAgentRun, text: React.ReactNode) => React.ReactNode | null;

export const AgentRunLinkContext = React.createContext<AgentRunLinkRenderer | null>(null);

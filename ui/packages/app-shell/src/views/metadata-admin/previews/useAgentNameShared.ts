// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { holdersOfName } from '../permission-set-holder.js';
import { useMetadataClient } from '../useMetadata.js';

/**
 * Whether more than one package holds an agent of this name. The background
 * and batch routes take the name alone, so the Background tab's two panels ask
 * this: the background panel says that its account and switch are shared
 * (objectstack#43422), and the batch panel starts nothing (objectstack#42990).
 *
 * `undefined` until read; a list that cannot be read reads as not shared. A row
 * no package holds is a customization of the package's agent, not a second one.
 *
 * The two panels mount together, and the metadata client shares one in-flight
 * GET among the callers asking for the same list, so the tab sends one request.
 */
export function useAgentNameShared(agentName: string): boolean | undefined {
  const client = useMetadataClient();
  // The read follows the name, never the client's identity.
  const clientRef = React.useRef(client);
  React.useEffect(() => {
    clientRef.current = client;
  });
  const [read, setRead] = React.useState<{ name: string; shared: boolean }>();
  React.useEffect(() => {
    let alive = true;
    const done = (shared: boolean) => {
      if (alive) setRead({ name: agentName, shared });
    };
    clientRef.current.list<unknown>('agent').then(
      (agents) => done(holdersOfName(agents, agentName).filter((holder) => holder !== null).length > 1),
      () => done(false),
    );
    return () => {
      alive = false;
    };
  }, [agentName]);
  return read?.name === agentName ? read.shared : undefined;
}

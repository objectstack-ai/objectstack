// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
    deepestRecordChangeChain,
    readRecordChangeChain,
    runInRecordChangeChain,
    type RecordChangeChain,
} from '@objectstack/core';

/** A claim candidate as the SQL outboxes read it: the row's id and its stored chain. */
export interface ChainedCandidate {
    id: string;
    record_change_chain?: unknown;
}

/**
 * Run a claim's status write once per place in a record-change chain, each
 * inside that chain, so a flow the write starts counts on from its own rows'.
 *
 * Rows at the same depth behind the same flows share one write, which runs in
 * the newest of their chains. A batch outside every chain, the common case, is
 * the one write it always was.
 */
export async function claimPerRecordChangeChain(
    candidates: readonly ChainedCandidate[],
    write: (ids: string[]) => Promise<unknown>,
): Promise<void> {
    const groups = new Map<string, { chain: RecordChangeChain | undefined; ids: string[] }>();
    for (const candidate of candidates) {
        // A chain past its window counts for nothing, so it does not split the batch.
        const chain = deepestRecordChangeChain([readRecordChangeChain(candidate.record_change_chain)]);
        const key = chain ? JSON.stringify([chain.depth, chain.flows]) : '';
        const group = groups.get(key);
        if (!group) groups.set(key, { chain, ids: [candidate.id] });
        else {
            group.ids.push(candidate.id);
            if (chain && group.chain && chain.at > group.chain.at) group.chain = chain;
        }
    }
    for (const { chain, ids } of groups.values()) await runInRecordChangeChain(chain, () => write(ids));
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48213] The advisory of a write whose body holds records (`lockRows`) that
 * the database here refuses to hold: an action, a hook, or an object with its
 * actions. The write lands, and the author reads on the 2xx what would
 * otherwise be a 501 at the first run.
 *
 * It is the gate's own and no `AUTHORING_RULES` entry, because its input is a
 * fact about the deployment: which database each object is stored in. The
 * judgement and its words are `@objectstack/lint`'s, the same the install door
 * uses, and the CLI's note there says only that it depends.
 */

import { heldReadFindings, holdingBodies, type HeldReadFinding, type HeldReadSupport } from '@objectstack/lint/runtime';

/** Where the write under judgement sits in a stack of its own, as the gate's other paths spell it. */
const COLLECTION_OF: Readonly<Record<string, string>> = { action: 'actions', hook: 'hooks', object: 'objects' };

/** Is a write of this type judged, given the host fact? */
export function judgesHeldReads(type: string, support: unknown): boolean {
    return support !== undefined && Object.prototype.hasOwnProperty.call(COLLECTION_OF, type);
}

/** One `warning` for each body of the write that will be refused. Pure: `support` is the host's fact; absent, nothing is judged. */
export function findHeldReadGaps(args: {
    /** Singular metadata type of the item being written. */
    type: string;
    body: unknown;
    support?: (object: string) => HeldReadSupport | undefined;
}): HeldReadFinding[] {
    if (args.support === undefined || !judgesHeldReads(args.type, args.support)) return [];
    return heldReadFindings(holdingBodies({ [COLLECTION_OF[args.type]]: [args.body] }), args.support);
}

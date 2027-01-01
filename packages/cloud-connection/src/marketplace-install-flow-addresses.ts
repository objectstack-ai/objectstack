// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44414] The install door's warning for a flow whose bare address the
 * install ended: the package brought a flow of a name another package's flow
 * already had, so a call that names neither is refused from now on. Said in the
 * element the metadata doors answer on a save and a publish
 * (`captureFlowBareAddresses`, `@objectstack/metadata-protocol`), one
 * `advisories` element per flow and one log line. The install stands.
 */

import type { PluginContext } from '@objectstack/core';
import { captureFlowBareAddresses } from '@objectstack/metadata-protocol';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';

type EndedFlowAddress = ReturnType<ReturnType<typeof captureFlowBareAddresses>['ended']>[number]['issue'];

/**
 * Capture which flows answer at their bare address BEFORE the install writes
 * anything; the function it returns, asked after the install is live, answers
 * one element per flow that stopped. Every flow served is captured, not the
 * body's own list, so the body's flows are not read a second way here. A copy
 * and the organization's customization package ask nothing: the first takes no
 * name that is held, the second no flow.
 */
export function captureInstallFlowAddresses(ctx: PluginContext, c: any, manifestId: string): () => EndedFlowAddress[] {
    let engine: unknown;
    try { engine = ctx.getService('objectql'); } catch { /* no data engine: no flow is addressed here */ }
    const capture = captureFlowBareAddresses(engine);
    return () => {
        const ended = capture.ended([preferredLocaleFromHeader(c.req?.raw?.headers?.get?.('accept-language'))]).map(({ issue }) => issue);
        for (const { message, hint } of ended) ctx.logger?.warn?.(`[MarketplaceInstallLocal] installed ${manifestId}: ${message} ${hint}`);
        return ended;
    };
}

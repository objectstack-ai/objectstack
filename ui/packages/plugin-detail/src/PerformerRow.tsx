/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The timeline's row for a change made for a person by something else: a
 * connected application or an AI employee (objectstack#42850), 「Claude（以
 * Priya Shah 身份）」. Every other row cuts its actor at 40% of the line; here
 * that cut takes the person, whose name comes last, and an application picks
 * its own name, so a long one would leave the person out completely.
 *
 * So the actor is never cut. While it fits in those 40% the row is the one line
 * every other row is. Past that it takes a line of its own, and wraps on it
 * when it is longer still, with the rest of the row on the next line. The
 * widths below are what makes the two meet at 40%: the piece beside the actor
 * asks for what the actor's 40% leaves, so the browser breaks the line exactly
 * when the actor needs more. No measuring, and no breakpoint: a narrow panel on
 * a wide screen reads the same way as a phone.
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import type { FeedItem } from '@object-ui/types';

/** The actor in full, on as many lines as it takes. An AI employee's run is its own piece beside it. */
function PerformerActor({ item, className, marker }: { item: FeedItem; className: string; marker: string }) {
  return (
    <span className={cn('min-w-0 max-w-full break-words', className)} {...{ [marker]: '' }}>
      {item.agentRun?.actorLead ?? item.actor}
    </span>
  );
}

/** The stream's row: icon and actor, then `run` and the row's own pieces (`children`). */
export function PerformerStreamRow({
  icon,
  item,
  run,
  rowProps,
  children,
}: {
  icon: React.ReactNode;
  item: FeedItem;
  run: React.ReactNode;
  rowProps: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex gap-2 text-sm leading-[18px]" {...rowProps}>
      <span className="flex h-[30px] shrink-0 items-center">{icon}</span>
      <div className="flex min-h-[30px] min-w-0 flex-1 flex-wrap items-center gap-x-2 py-[5px]">
        <PerformerActor item={item} className="font-medium text-foreground" marker="data-stream-actor" />
        {/* 60% of the row, less the icon and the two gaps, over this box's own width. */}
        <div className="flex min-w-0 shrink grow basis-[calc(60%-17px)] items-center gap-2">
          {run}
          {children}
        </div>
      </div>
    </div>
  );
}

/** The panel's row (the peek): what happened, then who, the time at the right. */
export function PerformerPeekRow({
  icon,
  item,
  run,
  what,
  when,
  title,
}: {
  icon: React.ReactNode;
  item: FeedItem;
  run: React.ReactNode;
  what: string;
  when: string;
  title: string;
}): React.ReactElement {
  return (
    <div className="flex min-h-8 gap-2 border-t border-border px-3 text-sm" title={title} data-record-timeline-peek-row="">
      <span className="flex h-[31px] shrink-0 items-center">{icon}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 py-[5.5px]">
        {/* 60% of the row, less the icon, the time and the gaps, over this box's own width. */}
        <span className="min-w-0 shrink grow basis-[calc(60%-52px)] truncate">{what}</span>
        <span className="flex min-w-0 max-w-full flex-wrap gap-x-2">
          <PerformerActor item={item} className="text-xs text-muted-foreground" marker="data-record-timeline-peek-actor" />
          {run}
        </span>
      </div>
      <span className="flex h-[31px] shrink-0 items-center text-xs text-muted-foreground tabular-nums">{when}</span>
    </div>
  );
}

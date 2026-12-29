/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The row dot of the Console object list (objectstack#39082, epic #39077
 * ruling 7): a record with at least one OPEN comment thread (top-level, not
 * resolved) shows a small dot after its name in the grid. A marker only, no
 * click of its own; the board keeps its foot count (`kanban.cardFooter`).
 *
 * - Read: the grid's shown rows (`ListView`'s `onRowsChange`, a page of a
 *   paged grid) go to `useRecordCounts` with comments asked and attachments
 *   not, so a page of rows costs ONE grouped read (`POST /data/sys_comment/query`),
 *   never one per row. A new page, a list re-read (`reloadKey`) or a comment
 *   write announced on the data-invalidation bus asks again.
 * - Gate: only on an object whose discussion is on (`enable.feeds !== false`,
 *   the record page's own test, ruling 8), and never while the list draws a
 *   board: a board reports its cards through the same channel, and its own
 *   foot count is its read. Off ⇒ nothing is read and nothing is drawn.
 * - A refused or failed read draws no dot and no error (`useRecordCounts`).
 * - The dot is composed with the host's other row node (the managed
 *   environment's Users marker): both draw when both apply.
 */

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { recordCountIds, type RecordCounts } from '@object-ui/plugin-detail';
import { useRecordCounts } from '@object-ui/plugin-detail/core';
import type { DataSource } from '@object-ui/types';

type RowRecord = Record<string, unknown>;
type RowsChange = (
    rows: ReadonlyArray<RowRecord>,
    groups?: ReadonlyArray<{ label: string; rows: ReadonlyArray<RowRecord> }>,
) => void;

/** What the wrapper hands the list it draws. */
export interface RowCommentDotHandoff {
    /** The grid's node beside each row's title, or `undefined` when no row has one. */
    rowAdornment: ((row: RowRecord) => ReactNode) | undefined;
    /** The list's shown-rows report: relayed to the host's, and read for the dots. */
    onRowsChange: RowsChange;
}

/** The dot after a record's name: its accessible name says how many threads are open. */
export function RowCommentDot({ count, label }: { count: number; label: (count: number) => string }) {
    const name = label(count);
    return (
        <span
            role="img"
            aria-label={name}
            title={name}
            data-testid="grid-row-comment-dot"
            data-open-threads={count}
            className="inline-block size-1.5 shrink-0 rounded-full bg-primary"
        />
    );
}

function rowIdOf(row: RowRecord | null | undefined): string | undefined {
    const id = row?.id ?? row?._id;
    return (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id)) ? String(id) : undefined;
}

/**
 * The grid's `rowAdornment`: the host's own node and the dot, each where it
 * applies, both when both do. `undefined` when there is no host node and no
 * record with an open thread, so such a grid draws exactly what it drew
 * before the dot existed.
 */
export function composeRowAdornment(
    hostAdornment: ((row: RowRecord) => ReactNode) | undefined,
    counts: RecordCounts | null,
    label: (count: number) => string,
): ((row: RowRecord) => ReactNode) | undefined {
    const anyDot = !!counts && Object.values(counts).some((n) => n > 0);
    if (!anyDot) return hostAdornment;
    return (row) => {
        const host = hostAdornment ? hostAdornment(row) : null;
        const id = rowIdOf(row);
        const count = id !== undefined ? counts![id] : undefined;
        const dot = count !== undefined && count > 0 ? <RowCommentDot count={count} label={label} /> : null;
        if (host === null || host === undefined || host === false) return dot;
        if (!dot) return host;
        return (
            <>
                {host}
                {dot}
            </>
        );
    };
}

/**
 * Reads the open-thread counts of the rows the list shows and hands the list
 * its `rowAdornment` and `onRowsChange` (see the header). Keyed by the list's
 * identity where it is drawn, so another object or view starts with no rows.
 */
export function RowCommentDots({
    dataSource,
    objectName,
    feedsOn,
    drawsBoard,
    reloadKey,
    hostAdornment,
    onRowsChange,
    label,
    children,
}: {
    dataSource: DataSource | null | undefined;
    objectName: string | undefined;
    /** The object's discussion is on (`enable.feeds !== false`). */
    feedsOn: boolean;
    /** The list draws a board, whose rows are its cards: no dot read. */
    drawsBoard: boolean;
    /** Changes when the list re-reads, so the counts are asked again. */
    reloadKey: unknown;
    hostAdornment: ((row: RowRecord) => ReactNode) | undefined;
    onRowsChange: RowsChange;
    label: (count: number) => string;
    children: (handoff: RowCommentDotHandoff) => ReactNode;
}) {
    const asked = feedsOn && !drawsBoard;
    // The rows of the last report, with whether a board made it: a board's
    // cards are never read as grid rows, before or after a layout switch.
    const [shown, setShown] = useState<{ key: string; ids: string[]; board: boolean }>(NO_ROWS);
    const drawsBoardRef = useRef(drawsBoard);
    drawsBoardRef.current = drawsBoard;
    const onRowsChangeRef = useRef(onRowsChange);
    onRowsChangeRef.current = onRowsChange;
    const handleRowsChange = useCallback<RowsChange>((rows, groups) => {
        onRowsChangeRef.current(rows, groups);
        const ids = recordCountIds(rows.map((row) => rowIdOf(row)));
        const board = drawsBoardRef.current;
        const key = JSON.stringify([board, ids]);
        setShown((prev) => (prev.key === key ? prev : { key, ids, board }));
    }, []);
    const { comments } = useRecordCounts({
        dataSource,
        objectName,
        recordIds: asked && !shown.board ? shown.ids : NO_IDS,
        comments: asked,
        attachments: false,
        reloadKey,
    });
    const rowAdornment = composeRowAdornment(hostAdornment, asked ? comments : null, label);
    return <>{children({ rowAdornment, onRowsChange: handleRowsChange })}</>;
}

const NO_IDS: readonly string[] = [];
const NO_ROWS = { key: '', ids: [] as string[], board: false };

/**
 * objectstack#42808 — how far the page's acts at the end of a list's view bar
 * fold so that the open view's name stays readable.
 *
 * The name is the only part of the bar that shrinks. A fold read off the
 * list's width alone (`VIEW_BAR_IO_FOLD_WIDTH`) cannot protect it: which acts
 * the bar holds is the app's own, so an object with three toolbar actions
 * fills a wide list too. This reads the name itself. While it has less than
 * its due, one more act gives way: 「Import / Export」 into the bar's ⋯ menu
 * first, then the toolbar's buttons into the same menu, the last one first.
 * The create button stays. Each act comes back once the bar has room for it.
 *
 * Invariants:
 * - A step is undone only when the bar has at least the room that step gave
 *   (measured when it was taken), so two folds never alternate at one width. If
 *   an undone step has to be taken again at the same width under the same name,
 *   it then asks for more room than it was undone with: a row that keeps
 *   changing under the reading settles too.
 * - Steps are taken before the browser paints, except those an observer sees:
 *   a resize, an act that arrives late, another view's name.
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** The name's due: its whole width, or this much of a longer one (the rest is an ellipsis). */
export const VIEW_NAME_READABLE_WIDTH = 120;

/** The list's own wrapper of its host's leading node, the view switcher. */
const LEADING = '[data-testid="list-toolbar-leading"]';
const SWITCHER = '[data-testid="list-view-switcher"]';
const LABEL = '[data-testid="list-view-switcher-label"]';

interface NameReading {
    /** How much more the bar's acts could take before the name has less than its due; negative ⇒ it has less now. */
    room: number;
    width: number;
    name: string;
}

/** The bar as laid out now; `null` when it is not, or draws no switcher. */
function readName(list: HTMLElement): NameReading | null {
    const leading = list.querySelector<HTMLElement>(LEADING);
    const group = leading?.parentElement;
    const trigger = leading?.querySelector<HTMLElement>(SWITCHER);
    const label = trigger?.querySelector<HTMLElement>(LABEL);
    if (!group || !trigger || !label || trigger.clientWidth === 0) return null;
    // A group squeezed to nothing still has a box; one dissolved into its row
    // (`display: contents`, below `sm`, where these acts are not drawn) has none.
    if (group.getClientRects().length === 0) return null;
    // What follows the group's last control is free, and past its edge is owed.
    // Right to left, the last control is the leftmost, and `scrollLeft` is 0 or negative.
    const box = group.getBoundingClientRect();
    const controls = [...group.children].filter((c) => c.getClientRects().length > 0).map((c) => c.getBoundingClientRect());
    const free = getComputedStyle(group).direction === 'rtl'
        ? Math.min(...controls.map((c) => c.left)) - box.left + group.scrollLeft
        : box.right - Math.max(...controls.map((c) => c.right)) - group.scrollLeft;
    const due = Math.min(label.scrollWidth, VIEW_NAME_READABLE_WIDTH);
    // A trigger squeezed under its icon and count overflows itself too.
    const clipped = trigger.scrollWidth - trigger.clientWidth;
    return {
        // Widths here are whole pixels: half of one is not a shortfall.
        room: Math.round(free + label.clientWidth - due - clipped),
        width: list.getBoundingClientRect().width,
        name: label.textContent ?? '',
    };
}

interface FoldMemory {
    acts: string;
    /** The room each step gave, by step: what undoing it takes. */
    gave: number[];
    /** The bar as each step was last undone, by step. */
    undone: (NameReading | undefined)[];
    /** The step taken and not yet read back. */
    taken?: { step: number; at: NameReading };
}

/**
 * The bar's fold: `0` draws everything, `1` folds 「Import / Export」, each
 * step after that one more toolbar button, `buttons` of them at most.
 *
 * `acts` names what the bar holds (labels included, so a language switch
 * changes it): under another value, what the steps gave is measured afresh.
 */
export function useViewBarFold(
    list: HTMLElement | null,
    end: HTMLElement | null,
    { buttons, acts }: { buttons: number; acts: string },
): number {
    const deepest = 1 + buttons;
    const [taken, setFold] = useState(0);
    const fold = Math.min(taken, deepest);
    const memory = useRef<FoldMemory>({ acts, gave: [], undone: [] });

    const read = useCallback(() => {
        const now = list && readName(list);
        if (!now) return;
        const m = memory.current;
        if (m.taken?.step === fold - 1) {
            const { step, at } = m.taken;
            const before = m.undone[step];
            const again = before && before.width === at.width && before.name === at.name;
            m.gave[step] = Math.max(0, now.room - at.room, again ? before.room + 1 : 0);
        }
        m.taken = undefined;
        if (now.room < 0) {
            if (fold === deepest) return;
            m.taken = { step: fold, at: now };
            setFold(fold + 1);
        } else if (fold > 0 && now.room >= (m.gave[fold - 1] ?? 0)) {
            m.undone[fold - 1] = now;
            setFold(fold - 1);
        }
    }, [list, fold, deepest]);

    useLayoutEffect(() => {
        if (memory.current.acts !== acts) {
            memory.current = { acts, gave: [], undone: [] };
            // Drawn whole, then read again under the next effect.
            if (fold > 0) setFold(0);
            else read();
        } else {
            read();
        }
        if (!list || !end || typeof ResizeObserver === 'undefined') return undefined;
        const sizes = new ResizeObserver(read);
        sizes.observe(list);
        // An act that arrives late, or leaves, resizes the bar's end.
        sizes.observe(end);
        // Another view's name, or its count.
        const names = new MutationObserver(read);
        const leading = list.querySelector(LEADING);
        if (leading) names.observe(leading, { subtree: true, childList: true, characterData: true });
        return () => {
            sizes.disconnect();
            names.disconnect();
        };
    }, [read, list, end, acts, fold]);
    return fold;
}

/** How many of its `buttons` a bar at `fold` draws beside its ⋯ menu: `Infinity` while none of them has folded. */
export function toolbarActionRoom(fold: number, buttons: number): number {
    return fold <= 1 ? Infinity : Math.max(0, buttons - (fold - 1));
}

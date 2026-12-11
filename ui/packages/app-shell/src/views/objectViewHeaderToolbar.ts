/**
 * The page header's toolbar on the Console `ObjectView` (`./ObjectView.tsx`):
 * the `list` actions the header draws (less the record-scoped ones the
 * selection bar already carries), the nav `runAction` deep link armed on them,
 * and the `action:bar` node that renders them, moved out of `ObjectViewInner`
 * verbatim (objectstack#25992, slice 8). Every input is passed in; the
 * component reads the returned values.
 */

import { useMemo } from 'react';
import { isRecordScopedAction } from '@object-ui/core';
import { actionRendersAt, type ActionBarSchema } from '@object-ui/types';
import { useArmFromAddress, useOfferedNavRunAction } from '../hooks/useNavRunAction.js';
import { bulkWiredActionNamesKey, type buildViewTabs } from './objectViewTabs.js';
import type { useObjectViewToolbarAffordances } from './objectViewToolbarAffordances.js';

export function useObjectViewHeaderToolbar({
    activeView,
    localizedToolbarActions,
    isEnvironmentList,
}: {
    activeView: ReturnType<typeof buildViewTabs>[number];
    localizedToolbarActions: ReturnType<typeof useObjectViewToolbarAffordances>['localizedToolbarActions'];
    isEnvironmentList: boolean;
}) {
    // objectui#12462 (ruling A-narrow) — the header does not draw a duplicate of
    // the selection bar. The bar is the list toolbar in its selection mode: a
    // `list` action on it (placed at `selection` too, objectstack#36496, or
    // named by an ACTIVE view's `bulkActionDefs` entry) is still drawn at its declared placement, on the
    // rows it acts on, so the header's permanent copy is the duplicate. Only a
    // RECORD-SCOPED action leaves (`isRecordScopedAction`: it also mounts on
    // rows or records). Launched from the header it runs on exactly one ticked
    // row, which the bar's per-record run covers. An object-level action keeps
    // its header entry, because it can run with nothing selected and the bar
    // cannot. Nothing else moves: the bar reads the same view keys itself.
    //
    // The bar's actions are the object's placed at `selection` (read off each
    // action here) and the `name` of every `bulkActionDefs` entry of the active
    // view the grid can render. Keyed on a string of the names, not on
    // `activeView`, which is a fresh object on every render while a draft is
    // open (AGENTS.md #10).
    const bulkWiredNamesKey = bulkWiredActionNamesKey(activeView);
    const headerToolbarActions = useMemo(() => {
        const wired = new Set<string>(JSON.parse(bulkWiredNamesKey) as string[]);
        return localizedToolbarActions.filter(
            (a: any) => !(
                typeof a?.name === 'string'
                && (wired.has(a.name) || actionRendersAt(a, 'selection'))
                && isRecordScopedAction(a)
            ),
        );
    }, [localizedToolbarActions, bulkWiredNamesKey]);

    // [#5216] The DECLARED nav `runAction` slot, consumed generically.
    // An object nav entry declaring `runAction: '<name>'` resolves (via
    // `resolveHref`) to this list's href carrying `?runAction=`; landing here
    // opens that action once, through the ordinary execute path: its param
    // dialog, its own surface or a confirmation. An address opens an action,
    // never runs it: one with no dialog of its own is armed with a question
    // (`useArmFromAddress`), and the renderer judges the payload it would
    // execute (`useAutoTriggerOnce`).
    //
    // Arm only on an action THIS toolbar actually renders — `list` is
    // the slot's surface, so a name that only exists at `record_page` cannot
    // be triggered from here and must not spend the one-shot intent (#4123).
    // That is also why it reads `headerToolbarActions`: an action that left the
    // header for the selection bar (objectui#12462) is not armed either, and the
    // link stays in the URL, as for any name this header does not draw.
    // `sys_environment` is excluded because `EnvironmentListToolbar` owns the
    // arming there: it must additionally wait for entitlements to resolve, and
    // two consumers of one param would race to strip it.
    //
    // [objectui#4191] …and only on an action its author has not HIDDEN here:
    // the action's own declared `visible` outranks the deep link. A hidden
    // candidate is neither marked `autoTrigger` nor consumed, and the refusal
    // is reported — see `useOfferedNavRunAction`, which evaluates the same
    // predicate `action:button` does.
    const navRunAction = useOfferedNavRunAction(
        headerToolbarActions,
        (a: any) => actionRendersAt(a, 'list'),
        !isEnvironmentList,
    );
    // Arm exactly the requested action, leaving every other action's identity
    // untouched so the bar's ordering/overflow is unchanged.
    const armFromAddress = useArmFromAddress();
    const toolbarActionsWithDeepLink = useMemo(
        () =>
            navRunAction === null
                ? headerToolbarActions
                : headerToolbarActions.map((a: any) =>
                      a?.name === navRunAction ? armFromAddress(a) : a,
                  ),
        [headerToolbarActions, navRunAction, armFromAddress],
    );
    // The schema-driven toolbar, typed as the `action:bar` node it is
    // (objectui#11355), not as the `BaseSchema` the `schema` prop accepts: a key
    // `ActionBarSchema` does not declare is refused here. On mobile it collapses
    // all schema-driven toolbar actions into a single overflow menu, so the
    // icon-only New / Import buttons stay visible without pushing the page title
    // off-screen.
    const toolbarBar: ActionBarSchema = {
        type: 'action:bar',
        location: 'list',
        actions: toolbarActionsWithDeepLink,
        size: 'sm',
        variant: 'outline',
        mobileMaxVisible: 0,
        // The page bar's controls are 28px and 13px (objectstack#35548).
        className: '[&_button]:h-7 [&_button]:text-sm',
    };
    return { headerToolbarActions, toolbarActionsWithDeepLink, toolbarBar };
}

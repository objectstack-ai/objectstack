// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Header buttons」, the design mode's control at the right end of a page
 * header's button group (objectstack#36366), and the action arrangement a
 * page header draws.
 *
 * The control is drawn only while the mode is on, and its panel
 * (`DesignModeHeaderPinsPanel.tsx`: the drag-and-drop list and the save
 * behind it) is loaded then, so a page header outside the mode loads none of
 * it. While a change is staged the page's header draws it
 * ({@link useObjectPins}), so the administrator sees the header they are
 * making.
 *
 * Before the panel is offered, the object is asked whether a change to its
 * header buttons could be saved at all (objectstack#39369,
 * `useObjectPinsRefusal`): a draft already pending, a walled customization
 * door, a package the caller may not write. Refused, the control opens on the
 * reason instead of the panel and nothing can be staged; the header keeps the
 * arrangement it is served with.
 *
 * @module
 */

import * as React from 'react';
import { Lock, PanelTop } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useDesignModeActive, useDesignModeChange } from './designMode.js';
// The side-effect-free subpath, never the package root: `ConsoleLayout` mounts
// the bridge below on every first load, and the root would bring every grid
// renderer with it (`pluginCoreSubpaths-33581.test.ts`).
import { StagedActionLayoutProvider } from '@object-ui/plugin-grid/core';
import { objectChangeKey, type ObjectChange } from './designModeObjectChange.js';
import {
  servedPins,
  stagedPinsByObject,
  type ObjectPins,
  type PinCandidate,
  type PinPage,
} from './designModeHeaderPinsModel.js';

/** The control, loaded with the mode: the panel, unless the object is refused at selection. */
const HeaderPinsControl = React.lazy(async () => {
  const [{ default: Panel }, { useObjectPinsRefusal }] = await Promise.all([
    import('./DesignModeHeaderPinsPanel.js'),
    import('./designModeHeaderPinsSave.js'),
  ]);
  function Control(props: DesignModeHeaderPinsProps) {
    const refusal = useObjectPinsRefusal(props.objectDef);
    if (refusal.checking) return <PinsTrigger disabled data-testid="design-header-pins-checking" />;
    if (refusal.reason) return <RefusedPins reason={refusal.reason} />;
    return <Panel {...props} />;
  }
  return { default: Control };
});

/** The control's button, as the panel draws it. */
const PinsTrigger = React.forwardRef<HTMLButtonElement, React.ComponentProps<typeof Button>>(function PinsTrigger(props, ref) {
  const { t } = useObjectTranslation();
  return (
    <Button
      ref={ref}
      size="sm"
      variant="outline"
      className="shadow-none h-7 gap-1 px-2 text-sm font-normal border-dashed"
      data-testid="design-header-pins"
      {...props}
    >
      <PanelTop className="h-3.5 w-3.5" />
      <span>{t('designMode.pins.button', { defaultValue: 'Header buttons' })}</span>
    </Button>
  );
});

/** The object's header buttons cannot be changed here: the control opens on why, read-only. */
function RefusedPins({ reason }: { reason: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <PinsTrigger data-refused="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3 text-sm" data-testid="design-header-pins-refused">
        <p className="flex gap-2">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>{reason}</span>
        </p>
      </PopoverContent>
    </Popover>
  );
}

type ServedObject = { readonly name?: unknown; readonly _packageId?: unknown; readonly actionLayout?: unknown };

/**
 * The object's action arrangement as the page's header draws it: the change
 * staged under the design mode, else the object's `actionLayout` as served.
 * `undefined` for an arm neither sets (the header's own choice).
 */
export function useObjectPins(objectDef: ServedObject | null | undefined): ObjectPins {
  const name = typeof objectDef?.name === 'string' ? objectDef.name : '';
  // The `pins` part of the object's one change (objectstack#39376).
  const staged = useDesignModeChange<ObjectChange>(objectChangeKey(name)).value?.pins?.pins;
  return React.useMemo(() => staged ?? servedPins(objectDef), [staged, objectDef]);
}

/**
 * The other surfaces the arrangement governs (objectstack#36820): a grid's row
 * menus list the record scope's actions in the arm's order, so while a change
 * is staged they preview it as the header does. Mounted once, around the
 * shell's pages, with the mode's staged `changes` (none while the mode is
 * off); it hands every grid under it the staged arrangements by object name
 * (`StagedActionLayoutProvider`), which a grid reads ahead of the object as
 * served. Cancel or a save empties `changes`, and the menus list as saved.
 */
export function DesignModeStagedPinsBridge({
  changes,
  children,
}: {
  readonly changes: ReadonlyMap<string, { readonly value: unknown }>;
  readonly children?: React.ReactNode;
}) {
  const staged = React.useMemo(() => stagedPinsByObject(changes), [changes]);
  return <StagedActionLayoutProvider value={staged}>{children}</StagedActionLayoutProvider>;
}

export interface DesignModeHeaderPinsProps {
  /** The object as served: its name, package, actions and `actionLayout`. */
  readonly objectDef: ServedObject & { readonly actions?: unknown };
  /** The action scope the header draws: the object's list page toolbar or its record header. */
  readonly page: PinPage;
  /** The page's actions as its header has them (labels localized), in any order. */
  readonly actions: readonly Record<string, unknown>[];
  /** The page's built-in buttons this reader is offered (`$import`, `$export`). */
  readonly builtins?: readonly PinCandidate[];
}

export function DesignModeHeaderPins(props: DesignModeHeaderPinsProps) {
  const active = useDesignModeActive();
  if (!active) return null;
  return (
    <React.Suspense fallback={null}>
      <HeaderPinsControl {...props} />
    </React.Suspense>
  );
}

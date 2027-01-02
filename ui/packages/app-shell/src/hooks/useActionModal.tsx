/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * useActionModal — a reusable `onModal` handler for the ActionProvider that
 * renders an action's modal envelope in the right container by `placement`:
 *
 *   placement: 'center'      → Dialog (sized sm|default|lg|xl)
 *   placement: 'fullscreen'  → Dialog, near-viewport
 *   placement: 'side'        → Sheet (right|left)
 *   placement: 'bottom'      → Drawer (bottom sheet)
 *
 * `content` is an arbitrary SchemaNode rendered via <SchemaRenderer>, so a
 * modal action can open any page/form/list. `{ objectName, mode }` opens a
 * <ModalForm> (what a lookup field's inline "create the referenced record"
 * passes).
 *
 * A STRING target — what `type: 'modal'` actions carry — names a PAGE, and only
 * a page; {@link resolveModalTarget} resolves it against the page metadata and
 * REFUSES anything else (maintainer ruling, objectstack#6739). Opening an
 * object's form from an action is what `type: 'form'` is for.
 *
 * Returns `{ modalHandler, modalElement, resolveModalTarget }`: pass
 * `modalHandler` as the ActionProvider `onModal`, render `modalElement` once in
 * the subtree, and use `resolveModalTarget` to ask — without opening anything —
 * whether a target names something this hook can render.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DIALOG_VIEWPORT_GUTTER,
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  PageTitleHostContext,
  RecordHeaderBarContext,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
} from '@object-ui/components';
import { actionRecordOf, servedPackageId, type ActionContext, type ActionDef } from '@object-ui/core';
import { ActionRecordProvider, SchemaRenderer, useMetadata } from '@object-ui/react';
import type { ActionRecord } from '@object-ui/types';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { metadataText } from './useNavTargetLabel.js';
import { useAskBeforeBack } from '../chrome/unsavedEdits.js';
import { useActionDialogReturnFocus } from '../views/actionDialogReturnFocus.js';
import { LazyModalForm } from '../views/lazyFormSurfaces.js';
import { pageKindNode } from '../views/pageKindNode.js';
import { recordFormSubforms } from '../utils/recordFormNavigation.js';
import { recordFormFieldNames } from '../utils/recordFormFields.js';
import { modalTargetRefusalMessage } from '../utils/modalTargetDiagnostics.js';

type Placement = 'center' | 'side' | 'bottom' | 'fullscreen';
type ModalSize = 'sm' | 'default' | 'lg' | 'xl' | 'full';

/**
 * A sheet's `left` and `right` turn with the page. A side the action names is
 * the side its author asked for, in every language, so it is turned back.
 */
const OTHER_SIDE = { left: 'right', right: 'left' } as const;

export interface ModalDescriptor {
  placement?: Placement;
  side?: 'left' | 'right';
  size?: ModalSize;
  title?: string;
  description?: string;
  /** Arbitrary SchemaNode rendered inside the chosen container. */
  content?: any;
  /**
   * Open an object form directly — a DESCRIPTOR-only key, never derived from a
   * string target.
   *
   * Re-judged with the object-fallback retirement (objectstack#6739): the
   * "Back-compat" label this carried was wrong, and keeping the key is not
   * leniency. Its live and only producer is the lookup field's inline "create
   * the referenced record" path, which hands the runner a fully-formed
   * descriptor — `execute({ type: 'modal', modal: { objectName, mode } })` in
   * `@object-ui/fields`' `LookupField` — where the object identity is known by
   * the FIELD's `referenceTo`, not guessed from a name. Nothing about that is a
   * modal action's `target`, so nothing about it is what the ruling retires.
   *
   * What DID retire is the inference: a string `target` can no longer become an
   * `objectName`. An authored action that wants an object's form declares
   * `type: 'form'`.
   */
  objectName?: string;
  mode?: string;
  recordId?: string;
  fields?: any;
  /**
   * The values an object CREATE form opens with — a DESCRIPTOR-only key, like
   * `objectName`, with the same one producer: the lookup field's "+ New",
   * which seeds the new record with the `dependsOn` values its picker filters
   * by (objectstack#35050), so the record made is one the picker lists. Read
   * on a create alone; an edit opens the stored record.
   */
  initialValues?: Record<string, unknown>;
  /**
   * An UNRESOLVED string target, straight off a `type: 'modal'` action. It
   * names a PAGE; whether that page exists is only knowable by asking the
   * metadata service, so `normalizeModalSchema` (pure) records the name here
   * and {@link resolveModalTarget} (async) turns it into a renderable
   * descriptor — or refuses. Never rendered directly.
   */
  targetName?: string;
}

type ActionResult = { success: boolean; reload?: boolean; data?: any; [k: string]: any };

/**
 * The centred dialog's width per size. The bounded wide sizes, `lg` and `xl`,
 * read the shared {@link DIALOG_VIEWPORT_GUTTER} so they keep 1rem from the
 * window edge at every width from `sm` up (objectui#12603); `full` keeps its
 * own `95vw`, and `sm` / `default` never reach the edge at or above `sm`.
 */
const SIZE_CLASS: Record<ModalSize, string> = {
  sm: 'sm:max-w-sm',
  default: 'sm:max-w-lg',
  lg: `sm:max-w-2xl ${DIALOG_VIEWPORT_GUTTER}`,
  xl: `sm:max-w-5xl ${DIALOG_VIEWPORT_GUTTER}`,
  full: 'sm:max-w-[95vw] sm:w-full',
};
const SIDE_SIZE_CLASS: Partial<Record<ModalSize, string>> = {
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-3xl',
  full: 'sm:max-w-[95vw]',
};

/**
 * Normalize the opaque `schema` arg the ActionRunner passes into a descriptor.
 *
 * A STRING is left UNRESOLVED (`targetName`) rather than assumed to be an
 * object name. Per the spec, a `type: 'modal'` action's `target` is "the
 * modal/page name to open" — so reading it as an object name sent every
 * page-targeting modal action to `GET /meta/object/<page>`, which 400s, and the
 * dialog rendered <ModalForm>'s "Error loading form — Bad Request" instead of
 * the page (framework#3530). `resolveModalTarget` then asks the metadata
 * service whether a page of that name exists.
 *
 * The `create_`/`new_`/`add_`/`edit_`/`update_` prefix convention RETIRED with
 * the object fallback (maintainer ruling, objectstack#6739): a string target is
 * a page name, whole, and is never parsed into a verb plus an object. The
 * ruling explicitly declined the middle shape — keep the prefix, reject bare
 * object names — because a name-shaped guess is exactly the authoring hazard
 * the contract exists to remove: `create_opportunity` names the page
 * `create_opportunity`, or it names nothing.
 */
export function normalizeModalSchema(schema: any): ModalDescriptor {
  if (typeof schema === 'string') return { targetName: schema };
  if (schema && typeof schema === 'object') {
    // A bare SchemaNode (has `type` but isn't a modal descriptor) → render as content.
    if (schema.type && !schema.content && !schema.objectName && !schema.placement) {
      return { content: schema };
    }
    return schema as ModalDescriptor;
  }
  return {};
}

/**
 * A title or a description as the containers draw it. Both may be written as a
 * map of languages, which React cannot draw (objectstack#46385): a map becomes
 * its text in the reader's language, or `undefined` when it holds none. A
 * string stays as written, an empty one too: that is a descriptor saying the
 * container has no title.
 */
function drawnText(text: unknown, language: string | undefined): string | undefined {
  return typeof text === 'string' ? text : metadataText(text, language);
}

/** One window the handler opened, and the ask it answers. */
interface OpenWindow {
  id: number;
  d: ModalDescriptor;
  /** The record the action was pressed on, as it stood at the press. */
  from: ActionRecord | null;
  /** A record form that opened over another open dialog: this hook's, or the page's own form. */
  over: boolean;
  resolve: (r: ActionResult) => void;
}

/** A record form, and not a page or other content. */
function isObjectForm(d: ModalDescriptor): d is ModalDescriptor & { objectName: string } {
  return Boolean(d.objectName && !d.content);
}

export function useActionModal(dataSource?: any) {
  // The open windows, the top one last. A create form's lookup opens another
  // create form, and the one below keeps what was typed in it
  // (objectstack#47884). The ref is the same list, for the handlers: a window
  // can open or close between two renders.
  const [windows, setWindows] = useState<readonly OpenWindow[]>([]);
  const openNow = useRef<readonly OpenWindow[]>([]);
  const lastId = useRef(0);
  /** The windows a person can see: a form's code may still be loading. */
  const drawn = useRef(new Set<number>());
  // Object metadata — degrades to an empty list outside a MetadataProvider
  // (see useMetadata). Used to lay the create/edit modal out the way the
  // console's New/Edit dialog does: the object's field groups, its listed
  // fields, and the child collections its field groups place.
  // `getItem` fetches ONE named item on demand, so resolving a modal target
  // never drags in the whole (lazily loaded) page or object list — this hook is
  // mounted at the console root, where an eager list read would cost every page.
  //
  // objectui#12811 — the same holds for `objects`, which the hook read on every
  // render and so loaded the whole registry on every console open. It is read
  // now only while an object's form modal is open, and the open waits for it
  // (`ensureType('object')` below): the field groups' subforms are derived from
  // every object (`attachInlineSubforms`), so the whole list is the read this
  // layout needs, and an action is when it is needed.
  const metadata = useMetadata();
  const { getItem, ensureType } = metadata;
  const { language } = useObjectTranslation();

  const keep = useCallback((next: readonly OpenWindow[]) => {
    openNow.current = next;
    setWindows(next);
  }, []);

  const closeWindow = useCallback((id: number, r: ActionResult) => {
    const closing = openNow.current.find((w) => w.id === id);
    if (!closing) return;
    drawn.current.delete(id);
    keep(openNow.current.filter((w) => w !== closing));
    closing.resolve(r);
  }, [keep]);

  /** Closes the top window. */
  const close = useCallback((r: ActionResult) => {
    const top = openNow.current[openNow.current.length - 1];
    if (top) closeWindow(top.id, r);
  }, [closeWindow]);

  /**
   * Turn whatever the ActionRunner handed us into a descriptor this hook can
   * actually render, or `null` when the target names nothing renderable.
   *
   * A string target names a PAGE, and ONLY a page. That is what the spec says
   * the name means — `type: 'modal'` documents `target` as "the modal/page name
   * to open" — and the spec TSDoc (`packages/spec/src/ui/action.zod.ts`), the
   * published docs (`content/docs/ui/actions.mdx`) and `defineStack`'s
   * cross-reference walk (`packages/spec/src/stack.zod.ts`) all agree: the walk
   * REJECTS a registered modal action whose target is not a declared page.
   *
   * This hook used to probe the object metadata after the page missed, so a
   * target the build gate rejects still opened something at runtime. That
   * divergence retires (maintainer ruling, objectstack#6739): a consumer that
   * quietly serves what the contract refuses teaches the wrong shape and hides
   * the authoring error until the gate catches it somewhere else. A non-page
   * target is a REFUSAL now, and `modalHandler` names it and points at
   * `type: 'form'`, which is the validated way to open an object's form.
   *
   * A `null` return means "no page of that name" — which every caller reports
   * as an authoring error. It is NOT a server-dispatch fallthrough: a modal
   * action has no server dispatch at all (the framework's
   * `headlessActionTypeError` rejects `type: 'modal'` over REST with a 400), so
   * objectstack#3959 removed that fallthrough from the console runtimes and
   * objectui#3320 removed the copy in `RecordDetailView`. This TSDoc still
   * described the pre-objectstack-ai/objectstack#3959 behaviour; corrected here.
   *
   * `packageId` is the package of the action whose target this is, when the
   * caller knows it (`modalActionPackageId`, objectstack#43601). A page name is
   * unique within its package only, and the bare read answers with whichever
   * package's page the console holds, or is refused. So an answer that is not
   * that package's page is asked for again at the package's own address, which
   * is exact. A package that ships no such page targets one of a package it
   * depends on: the bare answer stands. The bare read stays first because it is
   * the cached one, so where one package ships the name nothing more is asked.
   */
  const resolveModalTarget = useCallback(
    async (schema: any, packageId?: string): Promise<ModalDescriptor | null> => {
      const given = normalizeModalSchema(schema);
      const d: ModalDescriptor = {
        ...given,
        title: drawnText(given.title, language),
        description: drawnText(given.description, language),
      };
      const targetName = d.targetName;
      if (!targetName) {
        // Already renderable (content / objectName descriptor), or empty.
        return d.content || d.objectName ? d : null;
      }

      const named = await getItem('page', targetName);
      const own = packageId && servedPackageId(named) !== packageId
        ? await getItem('page', targetName, { packageId })
        : null;
      const page = own ?? named;
      if (!page) {
        // No object probe: a modal target that is not a page is refused, not
        // re-read as an object name (objectstack#6739).
        return null;
      }
      // Rendered exactly like PageView does it: the page item IS the schema
      // node, and `pageKindNode` writes its kind ('record' | 'utility' | …)
      // into `type` and `pageType`.
      // The container that draws the title draws the description under it, and
      // the page then draws neither. A record page keeps none here, though its
      // own address has it in the header on a wide screen.
      const kind = pageKindNode(page as { type?: string });
      return {
        placement: d.placement ?? 'center',
        size: d.size ?? 'xl',
        title: d.title ?? drawnText((page as any).label, language),
        description: d.description
          ?? ((kind.pageType ?? 'record') === 'record' ? undefined : metadataText((page as any).description, language)),
        content: { ...(page as any), ...kind },
      };
    },
    [getItem, language],
  );

  // The runner hands over the action beside its target. An action started from
  // the navigation, the command palette, the account menu or a dashboard comes
  // through here, and opens the page of the package it carries
  // (objectstack#43695).
  const modalHandler = useCallback(
    async (schema: any, context?: ActionContext, action?: ActionDef): Promise<ActionResult> => {
      const atPress = openNow.current.filter((w) => drawn.current.has(w.id));
      const d = await resolveModalTarget(schema, servedPackageId(action));
      if (!d) {
        const name = normalizeModalSchema(schema).targetName;
        // Wording lives in `utils/modalTargetDiagnostics` — the SAME source the
        // console runtimes' `modalActionHandler` reads. This message was
        // rewritten by PR #4764 while the two copies a console user actually
        // reaches kept the pre-retirement text; objectui#4767 collapsed all
        // three onto one constructor so the next contract change lands
        // everywhere at once. Byte-identical to what #4764 settled on.
        return { success: false, error: modalTargetRefusalMessage({ target: name }) };
      }
      if (d.objectName && !d.content && !(d.fields || (d as any).sections)) {
        await ensureType('object');
      }
      return new Promise<ActionResult>((resolve) => {
        // The new window goes over those that were on the page at the press. A
        // page opened from a page takes its place, as it always did. Any other
        // window came from a second press of the same control, and the last
        // press wins.
        const below = openNow.current.filter((w) => atPress.includes(w));
        const under = below[below.length - 1];
        if (under && !isObjectForm(under.d) && !isObjectForm(d)) below.pop();
        const replaced = openNow.current.filter((w) => !below.includes(w));
        // The place keeps its id, so its dialog changes shape and still returns
        // focus to the first one's opener (objectstack#44279).
        const id = replaced[0]?.id ?? (lastId.current += 1);
        const over = replaced[0]?.over
          ?? (isObjectForm(d) && document.querySelector('[role="dialog"][data-state="open"]') !== null);
        keep([...below, { id, d, from: actionRecordOf(context), over, resolve }]);
        for (const w of replaced) w.resolve({ success: false });
      });
    },
    [resolveModalTarget, ensureType, keep],
  );

  // Each window returns focus by itself (`ActionModalWindow`). This one opens
  // nothing: it has the helper listen from the start, so the first window too
  // knows which control was pressed.
  useActionDialogReturnFocus(false);

  const modalElement: React.ReactNode = windows.length === 0 ? null : windows.map((shown) => (
    <ActionModalWindow
      key={shown.id}
      descriptor={shown.d}
      from={shown.from}
      over={shown.over}
      dataSource={dataSource}
      metadata={metadata}
      onClose={(r) => closeWindow(shown.id, r)}
      onDrawn={() => { drawn.current.add(shown.id); }}
    />
  ));

  return { modalHandler, modalElement, closeModal: close, resolveModalTarget };
}

/** The windows a history entry stands for, in its state: the ids, the top one last. */
const ENTRY_WINDOWS = '__osOpenWindows';
let lastEntryId = 0;
/** A window closed by itself and its entry is being left: the browser says so later. */
let leavingEntry = false;

function entryWindows(): readonly number[] {
  const held = (window.history.state as Record<string, unknown> | null)?.[ENTRY_WINDOWS];
  return Array.isArray(held) ? held : [];
}

/**
 * Back closes the top window alone (objectstack#47884). The page's own record
 * form has a history entry (`?form=new`), and a window over it had none: Back
 * closed the form below it. So a record form that opened over another dialog
 * holds an entry too. One with nothing below it holds none, as before.
 *
 * The entry has the address and the router's own state of the one it goes over,
 * so to the router nothing moved, and the page is not drawn again for it.
 *
 * Returns the `onCloseGuardChange` of the form in the window: Back puts the
 * form's own question before it closes typed input (objectstack#48066).
 */
function useBackClosesWindow(over: boolean, close: () => void): (ask: (() => void) | null) => void {
  const latest = useRef(close);
  // The id in the window's own entry; 0 while it has none, or leaves it by itself.
  const entry = useRef(0);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    if (!over) return;
    // Above the ids a reload left in this entry too: `history.state` outlives the page.
    const id = (lastEntryId = Math.max(lastEntryId, ...entryWindows()) + 1);
    entry.current = id;
    const onPopState = () => {
      if (!entryWindows().includes(id)) latest.current();
    };
    const hold = () => {
      window.history.pushState({ ...window.history.state, [ENTRY_WINDOWS]: [...entryWindows(), id] }, '');
      window.addEventListener('popstate', onPopState);
    };
    if (leavingEntry) window.addEventListener('popstate', hold, { once: true });
    else hold();
    return () => {
      entry.current = 0;
      window.removeEventListener('popstate', hold);
      window.removeEventListener('popstate', onPopState);
      // Closed by Back, or the page moved on: the entry is not the current one.
      const held = entryWindows();
      if (held[held.length - 1] !== id) return;
      leavingEntry = true;
      window.addEventListener('popstate', () => { leavingEntry = false; }, { once: true, capture: true });
      window.history.back();
    };
  }, [over]);
  return useAskBeforeBack(() => !entry.current || entryWindows().includes(entry.current));
}

/** Says that the window it is drawn with is on the page. */
function Drawn({ onDrawn }: { onDrawn: () => void }) {
  // Once, as the window appears: what it reports is kept by the window's id.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { onDrawn(); }, []);
  return null;
}

/** The container of one open window, by its `placement`, and what is in it. */
function ActionModalWindow({ descriptor: d, from, over, dataSource, metadata, onClose: close, onDrawn }: {
  descriptor: ModalDescriptor;
  from: ActionRecord | null;
  over: boolean;
  dataSource?: any;
  metadata: ReturnType<typeof useMetadata>;
  onClose: (r: ActionResult) => void;
  onDrawn: () => void;
}) {
  // The object form's title when the descriptor names none (below).
  const { t, direction } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();

  // What had the focus when the bottom drawer opened (below).
  const drawerOpener = useRef<Element | null>(null);

  // The `Sheet` and the `Dialog` below open from the runner, with no trigger, so
  // focus returns to the control that started the action (see the helper).
  const returnFocus = useActionDialogReturnFocus(true);

  const onOpenChange = (open: boolean) => {
    if (!open) close({ success: false });
  };
  const onCloseGuardChange = useBackClosesWindow(over, () => close({ success: false }));

  let modalElement: React.ReactNode;
  if (isObjectForm(d)) {
    // objectstack-ai/objectstack#36425 — unless the action descriptor passed
    // its own field list, the modal is laid out as the global New/Edit
    // dialog in AppContent lays it out, so an action-opened form matches:
    // the object's listed fields (a create leaves out a `showOnCreate:
    // false` field), arranged by its field groups, with the child
    // collections its field groups place. No internal form view is read.
    const formMode = (d.mode as 'create' | 'view' | 'edit') || 'create';
    const objectDef = metadata.objects.find((o: any) => o?.name === d.objectName);
    const flow = formMode === 'create' ? 'create' : 'edit';
    const subforms = recordFormSubforms(objectDef);
    const viewLayout = (d.fields || (d as any).sections || !objectDef)
      ? {}
      : {
        fields: recordFormFieldNames(objectDef.fields, flow),
        ...(subforms ? { subforms } : {}),
      };
    // A create form is titled by its object, the way the console's own
    // New dialog is (`form.createTitle`). The lookup field's inline "create
    // the referenced record" hands a descriptor with no title, and its
    // dialog opened straight onto the first section's heading.
    const title = d.title
      ?? (formMode === 'create' && objectDef
        ? t('form.createTitle', {
          defaultValue: 'Create {{object}}',
          object: objectLabel({ name: objectDef.name, label: objectDef.label ?? objectDef.name }),
        })
        : undefined);
    modalElement = (
      <LazyModalForm
        schema={{
          type: 'object-form',
          formType: 'modal',
          objectName: d.objectName,
          mode: formMode,
          recordId: d.recordId,
          ...(formMode === 'create' && d.initialValues ? { initialValues: d.initialValues } : {}),
          title,
          description: d.description,
          fields: d.fields,
          ...viewLayout,
          modalSize: d.size,
          open: true,
          onOpenChange,
          onSuccess: (data: any) => close({ success: true, reload: true, data }),
          onCancel: () => close({ success: false }),
          showSubmit: true,
          showCancel: true,
        }}
        dataSource={dataSource}
        // The definition this host already holds, so the dialog opens at its
        // final width (objectstack#42904).
        objectDef={objectDef}
        onCloseGuardChange={onCloseGuardChange}
      >
        <Drawn onDrawn={onDrawn} />
      </LazyModalForm>
    );
  } else {
    const placement: Placement = d.placement || 'center';
    // The container that draws `d.title` below says so to the page in it, which
    // then draws none; with no title the page draws its own, whatever the page
    // behind was told (objectstack#45856).
    const body = d.content ? (
      <PageTitleHostContext.Provider value={Boolean(d.title)}>
        <SchemaRenderer schema={d.content} />
      </PageTitleHostContext.Provider>
    ) : d.description ? (
      <p className="text-sm text-muted-foreground">{d.description}</p>
    ) : null;

    if (placement === 'side') {
      modalElement = (
        <Sheet open onOpenChange={onOpenChange}>
          <SheetContent
            ref={returnFocus.contentRef}
            onCloseAutoFocus={returnFocus.onCloseAutoFocus}
            side={direction === 'rtl' && d.side ? OTHER_SIDE[d.side] : d.side || 'right'}
            className={cn('w-full overflow-y-auto', SIDE_SIZE_CLASS[d.size || 'default'])}
          >
            {d.title && (
              <SheetHeader>
                <SheetTitle>{d.title}</SheetTitle>
                {d.description && <SheetDescription>{d.description}</SheetDescription>}
              </SheetHeader>
            )}
            <div className="py-3">{body}</div>
          </SheetContent>
        </Sheet>
      );
    } else if (placement === 'bottom') {
      modalElement = (
        <Drawer open onOpenChange={onOpenChange}>
          {/* As in the authored `drawer` (objectstack#44072): vaul lets a drawer
              take no focus, so its own element takes it, not a field that would
              raise a phone's keyboard, and it goes back on close to where it was. */}
          <DrawerContent
            className="outline-none"
            onOpenAutoFocus={(event) => {
              drawerOpener.current = document.activeElement;
              (event.currentTarget as HTMLElement).focus({ preventScroll: true });
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              (drawerOpener.current as HTMLElement | null)?.focus({ preventScroll: true });
            }}
          >
            {d.title && (
              <DrawerHeader>
                <DrawerTitle>{d.title}</DrawerTitle>
                {d.description && <DrawerDescription>{d.description}</DrawerDescription>}
              </DrawerHeader>
            )}
            <div className="max-h-[75vh] overflow-y-auto px-4 pb-6">{body}</div>
          </DrawerContent>
        </Drawer>
      );
    } else {
      modalElement = (
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent
            ref={returnFocus.contentRef}
            onCloseAutoFocus={returnFocus.onCloseAutoFocus}
            className={cn(
              placement === 'fullscreen'
                ? 'h-[95vh] w-full max-w-[98vw] overflow-y-auto'
                : SIZE_CLASS[d.size || 'default'],
            )}
          >
            {d.title && (
              <DialogHeader>
                <DialogTitle>{d.title}</DialogTitle>
                {d.description && <DialogDescription>{d.description}</DialogDescription>}
              </DialogHeader>
            )}
            <div>{body}</div>
            {!d.content && (
              <div className="flex justify-end">
                <Button onClick={() => close({ success: true })}>OK</Button>
              </div>
            )}
          </DialogContent>
        </Dialog>
      );
    }
  }

  // The modal lies over its host, so a page header inside it must not reach the
  // host's record bar (objectstack#43736): with no bar it draws its own row.
  // The page reads the record it was opened from here, not off the address
  // (objectstack#45410).
  return (
    <ActionRecordProvider record={from}>
      <RecordHeaderBarContext.Provider value={null}>{modalElement}</RecordHeaderBarContext.Provider>
      {!isObjectForm(d) && <Drawn onDrawn={onDrawn} />}
    </ActionRecordProvider>
  );
}

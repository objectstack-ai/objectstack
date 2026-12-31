/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PageHeader Component
 *
 * Standardized page header used across console object/list/detail views,
 * dashboards, and console pages outside this package, which import it from
 * the package root as `ConsolePageHeader` (objectui#12526). Provides
 * consistent typography, icon framing, and action grouping so individual
 * screens don't reinvent the title row.
 *
 * Layout — a page that passes no `posture` (a dashboard, a report, the
 * approvals inbox and the console's other pages) draws the list page's bar
 * from 768px up (objectstack#43766): 48px (`PAGE_BAR_HEIGHT`), a 16px icon,
 * the title at 14px as the page's `h1`, and every action of the page 28px
 * high, whatever size the page gave it. The description waits behind the info
 * icon (`PageHeaderDescription`); a crumb, being a link, stays in the bar:
 *   [icon] Title (i) [kind] | crumb           [refresh] [actions...]
 * On a phone it is ONE taller row (objectui#12423), and the crumb and the
 * description on a line of their own under it, which wraps
 * (`PageHeaderPhoneDescription`, objectstack#44686); a page without them draws
 * the row alone:
 *   [accent hairline]
 *   [icon tile] Title [kind]                       [refresh] [actions...]
 *   crumb › description
 *
 * Setup posture — inside the Setup app (objectui#12606) the description sits
 * UNDER the title, so every Setup LIST page (a `sys_*` list, a metadata type,
 * a component page that lists records) draws one header whose title lands
 * at the same place. A Setup SETTINGS page is a column page instead
 * (ADR-0167 D1, objectstack#41436): it is framed by `ColumnPage`, which draws
 * this header in its column posture and the page's title in the column.
 *   [accent hairline]
 *   [32px tile] Title (18px / 600) [kind]          [refresh] [actions...]
 *               crumb › description (13px, muted)
 * The posture is read off the route (`useInSetupApp`), not passed by the
 * page, so a console page outside Setup keeps the page bar.
 *
 * List posture — an object's list page passes `posture="list"`
 * (objectstack#35548): one bar, 48px from 768px up (`PAGE_BAR_HEIGHT`,
 * objectstack#43758), the object's single-colour icon and its name at 14px,
 * and the actions; no accent hairline, no icon tile, no subtitle. Inside the Setup app the Setup posture still wins, so every Setup
 * page keeps one header shape; an object's description wraps there instead of
 * being cut (objectstack#47492).
 *   [icon] Name [kind]                             [actions...]
 *
 * Column posture — a metadata column page (`utility`, `home`, `app`) passes
 * `posture="column"` (ADR-0167 D3, objectstack#41435): the same bar,
 * whose name is LOCATION, plain text and never a heading, because the page's
 * one `h1` is the title the page renderer draws in the column. A hand-built
 * column page gets the same bar from `ColumnPage` (objectstack#41436). No subtitle:
 * the description is drawn under that title. It outranks Setup's posture, so
 * a metadata page opened inside Setup still has exactly one `h1`.
 *   [icon] Name                                    [actions...] | [group]
 *
 * The fold — in every posture (objectui#12705), a page may also pass
 * `foldedActions`: its primary action and its `⋯` menu holding the rest. When
 * the header is too narrow for `actions` and its text, it draws that instead,
 * so the actions fold before the title or the description is cut:
 *   [icon] Title (i) [kind]                       [refresh] [primary] [⋯]
 *
 * The compact form — a page may opt in with `compactBelow` (objectstack#35446):
 * while the header is narrower than that, it draws no description beside the
 * title and draws `foldedActions` whatever the text needs, so a main area narrowed by a
 * docked panel, a small window or the record drawer gets a short header row:
 *   [icon] Title [kind]                            [refresh] [primary] [⋯]
 *
 * The shell's group — where the shell turns it on (objectstack#36111), the
 * top-right button group (`ShellPageActions`: comments, help, Ask AI) ends
 * the action cluster in every posture, behind a hairline:
 *   [icon] Title (i) [kind]                   [actions...] | [group]
 *
 * The assistant's words yield first (objectstack#37858) — when the header
 * runs out of room, the group's Ask AI button draws its icon alone before
 * the page's own actions fold and before the title is cut. A description
 * drawn beside the title of a page that offers no fold is cut first.
 */

import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, cn, PAGE_BAR_HEIGHT } from '@object-ui/components';
import { useInSetupApp } from '../console/setupApp.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { PageHeaderDescription } from './PageHeaderDescription.js';
import { PageHeaderPhoneDescription } from './PageHeaderPhoneDescription.js';
import { useShellPageActionsSlot, useShellSidebarExpandSlot } from './shellPageActionsSlot.js';

/**
 * Props of the app-shell `<PageHeader>` React component.
 *
 * Named `ConsolePageHeaderProps`, not `PageHeaderProps`:
 * `@objectstack/spec/ui` exports a `PageHeaderProps` **zod schema** describing
 * the AUTHORED SDUI page-header node — `title: string`, `subtitle`, `icon`
 * (an icon NAME), `breadcrumb`, `actions: string[]` (action ids), `aria`. This
 * interface is the runtime React contract for the same visual element:
 * `React.ReactNode` in place of every string, `actions` as rendered elements
 * rather than ids, plus render-only knobs (`accentColor`, `sticky`,
 * `className`, `data-testid`) the authored schema has no reason to model.
 * Authored layer vs. rendered layer — two layers, one name, which is the
 * objectstack#4115 defect. `__tests__/spec-symbol-parity.test.ts` pins that the spec
 * does not own this name.
 *
 * Not `PageHeaderComponentProps` either. This interface carried that name
 * until objectui#6349 (batch 8). `@object-ui/layout` publishes it for the
 * props of its own `<PageHeader>`, which is a different React component.
 * Its `title` and `subtitle` are strings with record tokens, its
 * `actions` are action definitions handed to `record:quick_actions`, and it
 * adds `showBack` and `schema` on top of every DOM attribute. (It is not the
 * `page:header` renderer either: `@object-ui/components` registers that node
 * type.) This console title row takes rendered nodes, and its
 * `actions` is one rendered node. The two shapes do not fit each other, so
 * this name cannot be re-pointed at layout's, and the console's header has the
 * specific name.
 */
export interface ConsolePageHeaderProps {
  /** Page title (required, becomes <h1>). */
  title: React.ReactNode;
  /**
   * Optional description of the page. From 768px up it is read behind the
   * info icon beside the title (objectstack#43766); on a phone it is a line
   * under the title row, which wraps (objectstack#44686). Setup's posture draws it under the title; the list and
   * the column posture draw none. `subtitle` is the only spelling this
   * component accepts.
   *
   * It used to be `description`, which made one concept carry two key names
   * one package apart: `@objectstack/spec/ui`'s `PageHeaderProps` declares
   * `subtitle` for the authored `page:header` node, and `@object-ui/layout`'s
   * `<PageHeader>` converged on `subtitle` in objectui#3789. This component is
   * the console's rendered layer of that same element, so it now spells the
   * secondary line the way the contract does (objectui#4761).
   *
   * The old spelling was NOT kept as an alias. When it was renamed, the
   * component was not reachable outside this package — the package root did
   * not re-export it, and the `exports` map declares no subpath that could
   * reach it — so nothing had to be tolerated, and a renderer-side alias is
   * exactly the second dialect AGENTS.md #0.1 exists to prevent.
   * `__tests__/PageHeader.subtitle.test.tsx` pins both halves.
   *
   * The package root now exports it, as `ConsolePageHeader` with these props
   * (objectui#12526), so a console page outside this package draws the same
   * header: the name is not `PageHeader`, which `@object-ui/layout` already
   * exports for its own, different component (see this interface's docblock).
   * It was published with `subtitle` as its only spelling.
   */
  subtitle?: React.ReactNode;
  /**
   * Optional leading icon (already-instantiated React element).
   * The icon is auto-sized via CSS — pass it with whatever default sizing,
   * the chip will scale child `<svg>` elements to fit.
   */
  icon?: React.ReactNode;
  /**
   * A leading icon that draws its own square — an object's `ObjectIconTile`
   * (objectstack#35985), so the page names its object in the colour the menu
   * draws it in. Drawn as given, in every posture, in place of `icon`: no
   * accent chip around it and no forced glyph size inside it. The page bar
   * draws it at the size a list page's bar has it in (20px).
   */
  iconTile?: React.ReactNode;
  /**
   * The page's kind chip, drawn right after the title (objectui#12606) — the
   * `ManagedByBadge` of a `sys_*` list, a metadata type's writability badge.
   * A rendered node, so the chip keeps its own words and its own gate.
   */
  badge?: React.ReactNode;
  /**
   * Leading crumb(s), drawn at the start of the description line — the
   * settings page's "All settings" link (objectui#12606). The page bar has no
   * such line, and draws it after the title behind a hairline: a link is not
   * put behind the info icon. It never sits above the title, so the title
   * lands where every other page's does.
   */
  breadcrumb?: React.ReactNode;
  /**
   * The page's Refresh, drawn as one icon button before `actions`, so the
   * primary action stays rightmost (objectui#12606). `label` is the button's
   * accessible name and tooltip; `busy` spins the icon and disables it.
   */
  refresh?: { onRefresh: () => void; label: string; busy?: boolean };
  /** Right-aligned actions (buttons, dropdowns, etc.). */
  actions?: React.ReactNode;
  /**
   * The same actions folded for a header too narrow for them and its text
   * (objectui#12705): the page's primary action, still labelled, then the
   * page's `⋯` menu holding the others above the page's own entries. The
   * header draws it in place of `actions` once `actions` would clip the title
   * or the description, and goes back to `actions` once they fit again, so
   * the text is cut only after the actions have folded.
   *
   * The header measures its own width, not the viewport's. The page declares
   * which action is primary by being the one that names it here; the header
   * never guesses it from `actions`. A page that passes no `foldedActions`
   * keeps `actions` at every width, and a page with no primary to keep
   * labelled passes none (objectstack#33988): a face of only the `⋯` would
   * trade the page's actions for its description.
   */
  foldedActions?: React.ReactNode;
  /**
   * Opt-in compact form for a narrow header (objectstack#35446): while the
   * header is narrower than this many pixels, no description or crumb (nor
   * the hairline before them) is drawn beside the title and `foldedActions`,
   * when given, is drawn in place of `actions`. At this width and above the header behaves
   * exactly as without it. Read from the header's own width, never the
   * viewport's, so any narrowing of the main area counts. Setup's posture,
   * whose description sits on its own line, ignores it. A page that passes
   * nothing keeps today's header at every width.
   */
  compactBelow?: number;
  /**
   * objectstack#39085 — the page's comments entry (the list page's comments
   * icon): the first button of the shell's group where the shell draws one,
   * else after the page's own actions.
   */
  comments?: React.ReactNode;
  /**
   * CSS color used to tint the top hairline, icon chip background, and
   * icon stroke. Defaults to the Shadcn `--primary` token so the header
   * automatically follows the active app's branding.
   *
   * Accepts any CSS color value (e.g. `'#8b5cf6'`, `'hsl(280 70% 55%)'`,
   * `'var(--my-token)'`).
   */
  accentColor?: string;
  /**
   * When true, the header is `position: sticky; top: 0` and gains a
   * translucent backdrop blur so content scrolling underneath remains
   * partly visible. Opt-in — the default layout used by ObjectView already
   * pins the header by virtue of being the first child of a non-scrolling
   * flex column, so flipping this on there would be a no-op (or worse,
   * conflict with z-index of overlays).
   */
  sticky?: boolean;
  /**
   * `'list'` — the object list page's bar (objectstack#35548). Absent ⇒
   * the same bar with the page's description behind an info icon. Ignored
   * inside the Setup app.
   *
   * `'column'` — a metadata column page's bar (ADR-0167 D3): the name
   * as plain text, not a heading, and no subtitle. Drawn inside the Setup app
   * too, so the page keeps one `h1`.
   */
  posture?: 'list' | 'column';
  /** Additional className applied to the outer container. */
  className?: string;
  /** Optional data-testid for E2E selectors. */
  'data-testid'?: string;
}

/**
 * Reusable page header for the console.
 *
 * Mirrors Shadcn / Linear / Notion conventions: subtle border, comfortable
 * vertical padding, primary-tinted icon chip, monolithic action cluster on
 * the right with consistent gap.
 *
 * The accent color cascades through a CSS custom property
 * (`--page-header-accent`) so consumers can override it without rebuilding
 * Tailwind classes.
 */
export function PageHeader({
  title,
  subtitle,
  icon,
  iconTile,
  badge,
  breadcrumb,
  refresh,
  actions,
  foldedActions,
  compactBelow,
  comments,
  accentColor,
  sticky = false,
  posture,
  className,
  'data-testid': testId,
}: ConsolePageHeaderProps) {
  // Resolve accent → CSS var. Falls back to the Shadcn primary token so the
  // header follows whatever brand the active app has injected.
  const accent = accentColor || 'hsl(var(--primary))';
  const style = { '--page-header-accent': accent } as React.CSSProperties;
  // objectui#12606 — Setup's posture: the description under the title.
  const inSetup = useInSetupApp();
  // ADR-0167 D3 — a column page's bar; it outranks Setup's posture, which
  // would draw a second `h1` above the column's.
  const column = posture === 'column';
  const setup = inSetup && !column;
  // objectstack#47492 — an object's list page in Setup: its description says
  // what the page is for, so it wraps and is never cut.
  const wrapsDescription = setup && posture === 'list';
  // objectstack#35548 — the list page's bar; Setup's posture outranks it.
  const list = (posture === 'list' && !setup) || column;
  // objectstack#43766 — every other page outside Setup draws that bar too,
  // from the width where the list's stops being a phone's.
  const phone = usePhoneViewport();
  const pageBar = !setup && !list && !phone;

  // objectui#12705 — the actions fold before the text is cut.
  const canFold = foldedActions != null && foldedActions !== false;
  // objectstack#36111 — the shell's top-right button group, after the page's
  // own actions, where the shell turned it on (`ShellPageActions`); a hairline
  // sets it apart from them.
  const renderShellGroup = useShellPageActionsSlot();
  const { rootRef, textRef, descriptionRef, clusterRef, folded, compact, assistantIconOnly } = useActionsFold(
    canFold,
    setup,
    setup ? undefined : compactBelow,
    renderShellGroup !== null,
    pageBar,
  );
  const drawnActions = canFold && (folded || compact) ? foldedActions : actions;

  const refreshButton = refresh ? <PageHeaderRefresh refresh={refresh} className={pageBar ? 'h-7 w-7' : undefined} /> : null;

  // objectstack#36112 — the sidebar's expand button, at the left edge while
  // the sidebar is collapsed (it draws nothing otherwise).
  const renderSidebarExpand = useShellSidebarExpandSlot();
  const leading = renderSidebarExpand?.();
  const pageActions = refreshButton || drawnActions;
  const ownComments = renderShellGroup ? null : comments ?? null;
  const trailing = (pageActions || renderShellGroup || ownComments) && (
    <div
      ref={clusterRef}
      className="flex items-center gap-1.5 sm:gap-2 shrink-0"
      data-testid="page-header-actions"
      data-folded={canFold ? String(folded || compact) : undefined}
    >
      {refreshButton}
      {pageBar && drawnActions ? <div className={PAGE_BAR_ACTIONS}>{drawnActions}</div> : drawnActions}
      {renderShellGroup && pageActions && (
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" data-testid="page-header-shell-divider" />
      )}
      {ownComments}
      {renderShellGroup?.({ comments, assistantIconOnly })}
    </div>
  );

  return (
    <div
      ref={rootRef}
      style={style}
      className={cn(
        'relative shrink-0 border-b bg-background z-10',
        list && 'h-11',
        (list || pageBar) && PAGE_BAR_HEIGHT,
        sticky &&
          'sticky top-0 bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/75',
        className,
      )}
      data-testid={testId ?? 'page-header'}
      data-posture={column ? 'column' : setup ? 'setup' : list ? 'list' : 'row'}
      data-compact={compact ? 'true' : undefined}
    >
      {/* Accent hairline — a 2px gradient strip that fades to transparent at
          both edges. Picks up the app's accent color, or the default primary
          token. Decorative only, and not on a page bar. */}
      {!list && !pageBar && (
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] opacity-80"
        style={{
          background:
            'linear-gradient(90deg, transparent, var(--page-header-accent), transparent)',
        }}
      />
      )}

      {list ? (
        <div className="flex h-full items-center justify-between gap-3 px-4">
          {leading}
          {/* One line at 13px: the object's icon (its tile, objectstack#35985),
              its name, its kind. */}
          <div ref={textRef} className="flex min-w-0 flex-1 items-center gap-2">
            {iconTile ?? (icon && (
              <span className="flex shrink-0 text-muted-foreground [&_svg]:h-4 [&_svg]:w-4" data-testid="page-header-icon">
                {icon}
              </span>
            ))}
            {column ? (
              // Location, not a heading: the column holds the page's `h1`.
              // Muted, regular weight: a location line under which the
              // column's 24px title is the page's name (aesthetic review).
              <span
                className="min-w-0 max-w-full shrink-0 truncate text-sm leading-5 text-muted-foreground"
                data-testid="page-header-name"
              >
                {title}
              </span>
            ) : (
              <PageTitle className="min-w-0 max-w-full shrink-0 truncate text-sm font-medium leading-5 text-foreground">
                {title}
              </PageTitle>
            )}
            {badge}
          </div>
          {trailing}
        </div>
      ) : pageBar ? (
        <div className="flex h-full items-center justify-between gap-3 px-4">
          {leading}
          <div ref={textRef} className={cn('flex min-w-0 flex-1 items-center gap-2', PAGE_BAR_ICON_TILE)}>
            {iconTile ?? (icon && (
              <span className="flex shrink-0 text-muted-foreground [&_svg]:h-4 [&_svg]:w-4" data-testid="page-header-icon">
                {icon}
              </span>
            ))}
            {/* It shrinks, unlike the list's: the info icon and the kind after
                it stay whole beside a title too long for the bar. */}
            <PageTitle className="min-w-0 truncate text-sm font-medium leading-5 text-foreground">
              {title}
            </PageTitle>
            {subtitle && <PageHeaderDescription>{subtitle}</PageHeaderDescription>}
            {badge}
            {breadcrumb && !compact && (
              <>
                <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
                <p ref={descriptionRef} className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                  {breadcrumb}
                </p>
              </>
            )}
          </div>
          {trailing}
        </div>
      ) : setup ? (
        <div className="flex justify-between items-center gap-3 py-3 px-4 sm:px-6">
          {leading}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {iconTile ?? (icon && <IconTile size="setup">{icon}</IconTile>)}
            <div ref={textRef} className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <PageTitle className="min-w-0 truncate text-lg font-semibold leading-6 tracking-tight text-foreground">
                  {title}
                </PageTitle>
                {badge}
              </div>
              {/* Always drawn, empty or not: a page without a description
                  keeps the same two-line height, so its title sits where
                  every other Setup page's does. */}
              <p
                ref={descriptionRef}
                className={cn(
                  'min-h-[18px] text-xs leading-[18px] text-muted-foreground',
                  wrapsDescription ? 'wrap-anywhere' : 'truncate',
                )}
                data-testid="page-header-description"
              >
                {breadcrumb}
                {subtitle}
              </p>
            </div>
          </div>
          {trailing}
        </div>
      ) : (
        <div className="py-2.5 sm:py-2 px-4 sm:px-6">
          <div className="flex justify-between items-center gap-3">
            {leading}
            {/* One row: icon, title, kind (objectui#12423). `min-h-9` floors it
                at the chip's `h-9`, so a header with no icon and no action is
                as tall as one with them (objectui#12553). */}
            <div ref={textRef} className="flex items-center gap-2.5 min-w-0 flex-1 min-h-9">
              {iconTile ?? (icon && <IconTile size="row">{icon}</IconTile>)}
              <PageTitle className="min-w-0 max-w-full shrink-0 text-base sm:text-lg font-semibold tracking-tight text-foreground truncate leading-tight">
                {title}
              </PageTitle>
              {badge}
            </div>
            {trailing}
          </div>
          {(subtitle || breadcrumb) && !compact && (
            <PageHeaderPhoneDescription>
              {breadcrumb}
              {subtitle}
            </PageHeaderPhoneDescription>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The page's one `h1` (ADR-0167 D3): every posture of this header that holds
 * the page's title, and the hand-built column page's frame (`ColumnPage`),
 * draw it through this one element, so the console's page title is written
 * in one place.
 */
export function PageTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h1 className={className}>{children}</h1>;
}

/**
 * The page's Refresh as one icon button (objectui#12606): drawn by the header
 * before its actions, and by a hand-built column page beside its title on a
 * phone, where no bar is drawn (`ColumnPage`, ADR-0167 D7).
 */
export function PageHeaderRefresh({
  refresh,
  className,
}: {
  refresh: NonNullable<ConsolePageHeaderProps['refresh']>;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('h-8 w-8 max-md:size-11 shrink-0', className)}
      onClick={refresh.onRefresh}
      disabled={refresh.busy}
      aria-label={refresh.label}
      title={refresh.label}
      data-testid="page-header-refresh"
    >
      <RefreshCw className={cn('h-4 w-4', refresh.busy && 'animate-spin')} />
    </Button>
  );
}

/**
 * objectui#12705 — when the header folds its actions.
 *
 * The question is the header's own: does the text block (title and
 * description) have the room its content needs beside the actions it draws?
 * It is answered from the header's width (a `ResizeObserver` on the header,
 * plus a pass after every render), never from the viewport's.
 *
 * - Unfolded, the header remembers how wide `actions` is and folds as soon as
 *   the text would be clipped.
 * - Folded, it unfolds once the text would still fit after giving `actions`
 *   back the width the fold saved, so the two states cannot flip-flop.
 *
 * Without layout (no `ResizeObserver`, every width 0) nothing ever overflows
 * and the header stays unfolded.
 */
function useActionsFold(
  canFold: boolean,
  setup: boolean,
  compactBelow: number | undefined,
  shellGroup: boolean,
  titleShrinks: boolean,
) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  // objectstack#35446 — the opt-in compact form, read from the header's own
  // width. Without layout (width 0) the header is never compact.
  const [compact, setCompact] = React.useState(false);
  const compactRef = React.useRef(false);
  const textRef = React.useRef<HTMLDivElement>(null);
  const descriptionRef = React.useRef<HTMLParagraphElement>(null);
  const clusterRef = React.useRef<HTMLDivElement>(null);
  const [folded, setFolded] = React.useState(false);
  const foldedRef = React.useRef(false);
  const unfoldedWidthRef = React.useRef(0);
  // objectstack#37858 — the group's Ask AI button drawn as its icon alone,
  // and how wide the cluster was while it still drew its words.
  const [assistantIconOnly, setAssistantIconOnly] = React.useState(false);
  const assistantIconOnlyRef = React.useRef(false);
  const withWordsWidthRef = React.useRef(0);

  // Re-assigned after every render and called through the ref, so the
  // observer below never keys on a callback's identity (AGENTS.md #10).
  const measureRef = React.useRef<() => void>(() => {});
  const measure = () => {
    const rootWidth = rootRef.current?.getBoundingClientRect().width ?? 0;
    const nextCompact = compactBelow !== undefined && rootWidth > 0 && rootWidth < compactBelow;
    // The compact face is decided by width alone. The content fold below reads
    // the full face, so it is measured only once that face is drawn: never
    // while the compact one is, nor in the pass that switches between them
    // (the render that follows measures again).
    if (nextCompact !== compactRef.current) {
      compactRef.current = nextCompact;
      setCompact(nextCompact);
      return;
    }
    // objectstack#37858 — the assistant's words yield first: before the
    // actions fold (only an unfolded header hides them, and a header folds
    // only once they are hidden), and before the title is cut. They come back
    // once the cluster's lost width would fit again, after any fold has opened.
    const groupCluster = clusterRef.current;
    const groupText = textRef.current;
    if (shellGroup && groupCluster && groupText) {
      const titleOver = titleOverflow(groupText, descriptionRef.current, setup);
      // The description counts only where the page offers the fold — the
      // fold is what protects it; a page without one cuts it, as before.
      const contentOver =
        canFold && !nextCompact ? textOverflow(groupText, descriptionRef.current, setup, titleShrinks) : Number.NEGATIVE_INFINITY;
      const clusterWidth = groupCluster.getBoundingClientRect().width;
      if (!assistantIconOnlyRef.current) {
        withWordsWidthRef.current = clusterWidth;
        if (!foldedRef.current && (titleOver > 0.5 || contentOver > 0.5)) {
          assistantIconOnlyRef.current = true;
          setAssistantIconOnly(true);
          return;
        }
      } else if (!foldedRef.current) {
        const regained = withWordsWidthRef.current - clusterWidth;
        if (titleOver + regained <= 0.5 && contentOver + regained <= 0.5) {
          assistantIconOnlyRef.current = false;
          setAssistantIconOnly(false);
          return;
        }
      }
    } else if (assistantIconOnlyRef.current) {
      assistantIconOnlyRef.current = false;
      setAssistantIconOnly(false);
    }
    if (nextCompact) return;
    if (!canFold) {
      // A page that stops offering the fold starts unfolded when it offers it
      // again.
      if (foldedRef.current) {
        foldedRef.current = false;
        setFolded(false);
      }
      return;
    }
    const cluster = clusterRef.current;
    const text = textRef.current;
    if (!cluster || !text) return;
    const clusterWidth = cluster.getBoundingClientRect().width;
    const overflow = textOverflow(text, descriptionRef.current, setup, titleShrinks);
    let next: boolean;
    if (!foldedRef.current) {
      unfoldedWidthRef.current = clusterWidth;
      next = overflow > 0.5;
    } else {
      next = overflow + (unfoldedWidthRef.current - clusterWidth) > 0.5;
    }
    if (next !== foldedRef.current) {
      foldedRef.current = next;
      setFolded(next);
    }
  };

  React.useLayoutEffect(() => {
    measureRef.current = measure;
    measure();
  });

  const observes = canFold || compactBelow !== undefined || shellGroup;
  React.useEffect(() => {
    const root = rootRef.current;
    if (!observes || !root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measureRef.current());
    observer.observe(root);
    if (clusterRef.current) observer.observe(clusterRef.current);
    return () => observer.disconnect();
  }, [observes]);

  return {
    rootRef,
    textRef,
    descriptionRef,
    clusterRef,
    folded: canFold && folded,
    compact,
    assistantIconOnly: shellGroup && assistantIconOnly,
  };
}

/**
 * How many pixels the header's text needs beyond the room it has: positive
 * when the title or the description is clipped, negative by the slack left.
 *
 * - One row: the text block holds the icon, the title, the kind chip and, in
 *   the page bar, the hairline and the crumb. The crumb is drawn at less than
 *   its content, so its content width is what is needed; so is the title's in
 *   the page bar, where the title shrinks too (`titleShrinks`). On a phone the
 *   description is under the row and takes no room in it.
 * - Setup: the title line and the description share one column, which needs
 *   the wider of the two.
 *
 * The description's content width is read through a `Range` over it, which
 * spans the whole text even where the line is cut, so the description's own
 * markup stays as it is.
 */
function textOverflow(
  text: HTMLElement,
  description: HTMLElement | null,
  setup: boolean,
  titleShrinks: boolean,
): number {
  const descriptionNeeds = description ? contentWidth(description) : 0;
  if (setup) {
    const titleLine = text.firstElementChild as HTMLElement | null;
    const titleNeeds = titleLine
      ? childrenWidth(titleLine, (child) => (child.tagName === 'H1' ? child.scrollWidth : undefined))
      : 0;
    return Math.max(titleNeeds, descriptionNeeds) - text.clientWidth;
  }
  const needs = childrenWidth(text, (child) => {
    if (child === description) return descriptionNeeds;
    return titleShrinks && child.tagName === 'H1' ? child.scrollWidth : undefined;
  });
  return needs - text.clientWidth;
}

/**
 * objectstack#37858 — how many pixels the header's title needs beyond the
 * room it has, the description left out: the icon, the whole title (its
 * content width, whatever it is cut to) and the kind chip. In Setup's posture
 * the title line shares the column with the description, so the title line
 * alone is measured.
 */
function titleOverflow(text: HTMLElement, description: HTMLElement | null, setup: boolean): number {
  const titleWidth = (child: HTMLElement) => (child.tagName === 'H1' ? child.scrollWidth : undefined);
  if (setup) {
    const titleLine = text.firstElementChild as HTMLElement | null;
    return (titleLine ? childrenWidth(titleLine, titleWidth) : 0) - text.clientWidth;
  }
  const needs = childrenWidth(
    text,
    titleWidth,
    // The description and the hairline before it.
    (child) => !!description && (child === description || child.nextElementSibling === description),
  );
  return needs - text.clientWidth;
}

/** The children's widths plus the flex gaps between them, skipping hidden ones (and any `skip` names). */
function childrenWidth(
  parent: HTMLElement,
  widthOf: (child: HTMLElement) => number | undefined,
  skip?: (child: HTMLElement) => boolean,
): number {
  const view = parent.ownerDocument.defaultView;
  const children = Array.from(parent.children).filter(
    (child): child is HTMLElement =>
      !!view && view.getComputedStyle(child).display !== 'none' && !skip?.(child as HTMLElement),
  );
  const gap = Number.parseFloat(view?.getComputedStyle(parent).columnGap ?? '') || 0;
  const widths = children.map((child) => widthOf(child) ?? child.getBoundingClientRect().width);
  return widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, children.length - 1);
}

function contentWidth(element: HTMLElement): number {
  const range = element.ownerDocument.createRange?.();
  if (!range || typeof range.getBoundingClientRect !== 'function') return 0;
  range.selectNodeContents(element);
  return range.getBoundingClientRect().width;
}

/**
 * The page's own actions in the page bar (objectstack#43766): each button and
 * link 28px high, the height of the list bar's and of the shell's group,
 * whatever size the page gave it, so no page opts in. `flex` with the
 * cluster's own gap, since the actions are often a fragment.
 */
const PAGE_BAR_ACTIONS =
  'flex items-center gap-2 [&_:is(a,button)]:h-7 [&_:is(a,button)]:min-h-0 [&_:is(a,button)]:py-0';

/** A page's own icon tile in the page bar: a list bar's 20px tile, at whatever size the page drew it. */
const PAGE_BAR_ICON_TILE =
  '[&>[data-object-icon-tile]]:h-5 [&>[data-object-icon-tile]]:w-5 [&>[data-object-icon-tile]]:rounded-[5px] ' +
  '[&>[data-object-icon-tile]_svg]:h-3! [&>[data-object-icon-tile]_svg]:w-3!';

/**
 * The accent-tinted icon chip: 36px on a phone, 32px in Setup's
 * (objectui#12606). Auto-sizes any nested SVG so callers don't have to think
 * about sizing inside the chip.
 */
function IconTile({ size, children }: { size: 'row' | 'setup'; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'shrink-0 inline-flex items-center justify-center rounded-lg',
        size === 'setup' ? 'h-8 w-8 [&_svg]:h-4 [&_svg]:w-4' : 'h-9 w-9 [&_svg]:h-[18px] [&_svg]:w-[18px]',
      )}
      style={{
        color: 'var(--page-header-accent)',
        background:
          'linear-gradient(135deg, color-mix(in srgb, var(--page-header-accent) 18%, transparent), color-mix(in srgb, var(--page-header-accent) 6%, transparent))',
        boxShadow:
          'inset 0 0 0 1px color-mix(in srgb, var(--page-header-accent) 22%, transparent)',
      }}
    >
      {children}
    </div>
  );
}

export default PageHeader;

/**
 * Declarative local patches for the regenerated Shadcn primitives.
 *
 * ## Why this file exists
 *
 * `packages/components/src/ui/**` is a No-Touch zone (AGENTS.md Commandment
 * #7): every file in it is overwritten by `pnpm shadcn:update` from the
 * upstream registry. That is fine for the 99% of those files we take as-is,
 * and `shadcn-sync.js` already protects hand edits *defensively* — it counts
 * `localOnlyLines` and REFUSES to overwrite a diverged file.
 *
 * Refusal is not enough for a patch that must never silently disappear:
 *
 *   1. `--force` bypasses the refusal by design, and takes the edit with it.
 *   2. A type-check cannot see the loss. Upstream drops a local addition *and*
 *      its usages consistently, so the regenerated file still compiles — this
 *      is the `command.tsx` failure mode documented in `shadcn-sync.js`.
 *   3. Nothing declares WHICH lines were load-bearing, so a reviewer staring
 *      at a post-sync diff has no way to tell a deliberate fix from drift.
 *
 * So the edits that MUST survive regeneration are declared here as data, and
 * the sync script re-applies them on every write. The patch is no longer a
 * hand edit someone has to remember to re-do; it is part of what "sync" means.
 *
 * ## Declared = enforced
 *
 * Every patch carries `marker` (what the patched file must contain) and
 * `find`/`occurrences` (the upstream anchor it needs). That makes three
 * different regressions loud instead of silent:
 *
 *   - `verifyLocalPatches()` — the file on disk lost its marker (a forced
 *     sync, a bad merge, a hand edit). Offline, so it can gate every PR.
 *   - `applyLocalPatches()` on freshly fetched upstream — the anchor is gone
 *     or has moved, i.e. the patch will NOT survive the next regeneration.
 *     `shadcn:check` reports this before anyone runs `--update`.
 *   - `applyLocalPatches()` during `--update` — same, and the write is
 *     refused rather than producing a file with the patch quietly missing.
 *
 * ## Adding a patch
 *
 * Keep the payload OUT of `src/ui/`. A patch should be a one-line reference to
 * code that lives somewhere the sync never touches (here: `src/lib/`), because
 * a small anchored reference survives upstream churn far better than an
 * inlined implementation, and the implementation itself stays reviewable and
 * unit-testable in a normal file.
 *
 * Write `find` from REGISTRY bytes, never from `src/ui/**`. The local file is
 * the patched artefact, so any line an earlier local edit left there reads as a
 * perfectly good anchor: it matches the file in front of you and matches
 * nothing upstream, which makes the patch dead on arrival while looking
 * correct. objectui#4976 is the worked example. The round-trip assertion in
 * `scripts/__tests__/shadcn-local-patches.test.ts` is what holds a new anchor
 * to this rule offline, without a network round-trip.
 */

/**
 * @typedef {object} LocalPatch
 * @property {string}  id          Stable identifier, used in messages.
 * @property {string}  issue       Tracking issue for the divergence.
 * @property {string}  reason      Why this edit exists, in prose.
 * @property {string}  find        Literal upstream anchor (NOT a regex).
 * @property {string}  replace     Literal replacement.
 * @property {string}  marker      Substring that proves the patch is applied.
 * @property {number}  occurrences Exact number of `find` hits expected.
 */

/**
 * The i18n patch, shared by `sheet` and `dialog`.
 *
 * Both primitives auto-render an icon-only close button whose ONLY accessible
 * name is a hardcoded English `sr-only` span, so under zh/ja/es every drawer
 * and modal in the console announced "Close" in English (objectstack#5505).
 *
 * The two patches per file are deliberately the smallest possible edit: add an
 * import, swap one element. All of the actual i18n behaviour — the safe
 * translation hook, the English fallback, the defaults map — lives in
 * `packages/components/src/lib/close-label.tsx`, which the sync never
 * regenerates.
 *
 * @param {string} primitive Human-readable primitive name, for the reason text.
 * @returns {LocalPatch[]}
 */
function i18nCloseLabelPatches(primitive) {
  return [
    {
      id: `${primitive.toLowerCase()}-i18n-close-import`,
      issue: 'objectstack#5505',
      reason:
        `Imports the shared translated close label used by ${primitive}Content's ` +
        'auto-rendered close button. Anchored on the `cn` import, which every ' +
        'Shadcn component carries.',
      find: 'import { cn } from "../lib/utils"',
      replace:
        'import { cn } from "../lib/utils"\nimport { CloseSrLabel } from "../lib/close-label"',
      marker: 'from "../lib/close-label"',
      occurrences: 1,
    },
    {
      id: `${primitive.toLowerCase()}-i18n-close-label`,
      issue: 'objectstack#5505',
      reason:
        `${primitive}Content's close button is icon-only (lucide X), so this ` +
        'sr-only span IS the control\'s accessible name. Upstream hardcodes the ' +
        'English literal; CloseSrLabel resolves `common.close` for the session ' +
        'locale and falls back to "Close" when no I18nProvider is mounted.',
      find: '<span className="sr-only">Close</span>',
      replace: '<CloseSrLabel />',
      marker: '<CloseSrLabel />',
      occurrences: 1,
    },
  ];
}

/**
 * The sidebar collapse-persistence patch (objectui#4234).
 *
 * `SidebarProvider` writes `sidebar_state` on every toggle and never reads it
 * back, so a collapsed sidebar returns expanded after a reload — the cookie is
 * present and correct, and nothing consults it. Upstream closes the loop in a
 * **server component** (read the cookie there, pass it down as `defaultOpen`),
 * a step a pure SPA like the console does not have, so the read must happen
 * client-side inside the provider itself.
 *
 * Fixing it at a call site instead was rejected on the issue: passing a
 * cookie-derived `defaultOpen` from one shell leaves every other SPA consumer
 * of this primitive broken.
 *
 * As with the i18n patches above, the payload stays OUT of `src/ui/`: all of
 * the parsing lives in `packages/components/src/lib/sidebar-cookie.ts`, and the
 * primitive gets two anchored one-liners. The lazy `useState` initialiser (not
 * a mount effect) is the point — the state must be right on the FIRST render,
 * because the reported symptom is measured at first paint and a mount-then-
 * collapse effect would still flash expanded.
 *
 * @type {LocalPatch[]}
 */
const sidebarCookieReadPatches = [
  {
    id: 'sidebar-cookie-read-import',
    issue: 'objectui#4234',
    reason:
      'Imports the cookie reader that restores the persisted collapse state. ' +
      'Anchored on the `cn` import, which every Shadcn component carries.',
    find: 'import { cn } from "../lib/utils"',
    replace:
      'import { cn } from "../lib/utils"\nimport { readSidebarStateCookie } from "../lib/sidebar-cookie"',
    marker: 'from "../lib/sidebar-cookie"',
    occurrences: 1,
  },
  {
    id: 'sidebar-cookie-read-initial-state',
    issue: 'objectui#4234',
    reason:
      "Seeds the provider's uncontrolled state from the `sidebar_state` cookie " +
      'that its own `setOpen` writes, so a collapsed sidebar survives a reload. ' +
      'A lazy initialiser rather than an effect: the value must be correct on ' +
      'the first render, not applied after one expanded paint. Precedence is ' +
      'cookie > `defaultOpen`; the controlled `open` prop still wins, because ' +
      'it is applied downstream of this state (`openProp ?? _open`). ' +
      'The provider\'s `cookieName` (default SIDEBAR_COOKIE_NAME, the ' +
      '`sidebar-cookie-name-*` patches below) is passed in so the read and the ' +
      'write name the same cookie.',
    find: 'const [_open, _setOpen] = React.useState(defaultOpen)',
    replace:
      'const [_open, _setOpen] = React.useState(() => readSidebarStateCookie(cookieName) ?? defaultOpen)',
    marker: 'readSidebarStateCookie(cookieName)',
    occurrences: 1,
  },
];

/**
 * The sidebar cookie-name patches (objectstack#36899).
 *
 * `SidebarProvider` reads and writes ONE cookie, `sidebar_state`, so a second
 * provider in the same console (Studio's left menu) would share the app
 * sidebar's collapse state: collapsing one collapsed the other on the next
 * load. A `cookieName` prop, defaulting to `SIDEBAR_COOKIE_NAME`, lets a
 * provider keep its own; every existing provider passes none and is unchanged.
 * The read above takes the same prop.
 *
 * @type {LocalPatch[]}
 */
const sidebarCookieNamePatches = [
  {
    id: 'sidebar-cookie-name-prop',
    issue: 'objectstack#36899',
    reason: 'Declares the provider\'s optional `cookieName` prop beside `onOpenChange`.',
    find: '    onOpenChange?: (open: boolean) => void\n',
    replace: '    onOpenChange?: (open: boolean) => void\n    cookieName?: string\n',
    marker: '    cookieName?: string\n',
    occurrences: 1,
  },
  {
    id: 'sidebar-cookie-name-destructure',
    issue: 'objectstack#36899',
    reason: 'Reads the prop, defaulting to the one name every existing provider uses.',
    find: '      onOpenChange: setOpenProp,\n',
    replace: '      onOpenChange: setOpenProp,\n      cookieName = SIDEBAR_COOKIE_NAME,\n',
    marker: 'cookieName = SIDEBAR_COOKIE_NAME,',
    occurrences: 1,
  },
  {
    id: 'sidebar-cookie-name-write',
    issue: 'objectstack#36899',
    reason: 'Writes the collapse state under the provider\'s own cookie name.',
    find: 'document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}',
    replace: 'document.cookie = `${cookieName}=${openState}',
    marker: '`${cookieName}=${openState}',
    occurrences: 1,
  },
  {
    id: 'sidebar-cookie-name-write-deps',
    issue: 'objectstack#36899',
    reason: 'The write\'s callback depends on the name it writes.',
    find: '      [setOpenProp, open]\n',
    replace: '      [setOpenProp, open, cookieName]\n',
    marker: '[setOpenProp, open, cookieName]',
    occurrences: 1,
  },
];

/**
 * The sidebar optional-context patch (objectui#10859, batch 8 phase 2d).
 *
 * `useSidebar()` THROWS outside a `SidebarProvider`, and the context it reads
 * is module-private, so nothing outside this file can ask the one question the
 * SDUI `sidebar` node needs answered before it renders: "is a provider already
 * above me?". The seat's fork ruling on objectui#10859 has the `sidebar`
 * registration supply its own provider only when none is present, and forbids
 * shadowing a host's provider (the app shell mounts one through
 * `@object-ui/layout`'s `AppShell`). A thrown error is not a usable answer — a
 * try/catch around a hook is not a React pattern, and an error boundary would
 * render the failure before recovering.
 *
 * So the primitive gains a non-throwing sibling of `useSidebar`, which answers
 * `null` exactly where `useSidebar` would throw, and exports it. The payload is
 * one `React.useContext` line: it has to live in this file because the context
 * does, which is the one reason this patch is not a reference into `src/lib/`
 * like the cookie patch above. Anchors are registry bytes (the `useSidebar`
 * body's tail and the export block's last entry), held offline by
 * `scripts/__tests__/shadcn-local-patches.test.ts`.
 *
 * @type {LocalPatch[]}
 */
const sidebarOptionalContextPatches = [
  {
    id: 'sidebar-optional-context-reader',
    issue: 'objectui#10859',
    reason:
      'Adds `useOptionalSidebar()`, a non-throwing read of the provider context: ' +
      '`null` where `useSidebar()` would throw. The SDUI `sidebar` registration ' +
      'reads it to supply a `SidebarProvider` only when no host provider is ' +
      'above it, so a host provider is never shadowed.',
    find: '  return context\n}\n\nconst SidebarProvider = React.forwardRef<',
    replace:
      '  return context\n}\n\n' +
      'function useOptionalSidebar() {\n  return React.useContext(SidebarContext)\n}\n\n' +
      'const SidebarProvider = React.forwardRef<',
    marker: 'function useOptionalSidebar() {\n  return React.useContext(SidebarContext)\n}',
    occurrences: 1,
  },
  {
    id: 'sidebar-optional-context-export',
    issue: 'objectui#10859',
    reason:
      'Exports `useOptionalSidebar` beside `useSidebar`, so the renderer in ' +
      '`src/renderers/navigation/sidebar.tsx` can import it through `../../ui`.',
    find: '  useSidebar,\n}',
    replace: '  useSidebar,\n  useOptionalSidebar,\n}',
    marker: '  useOptionalSidebar,\n}',
    occurrences: 1,
  },
];

/**
 * The sidebar offcanvas state-qualifier patches (objectui#11464).
 *
 * Upstream renders `data-collapsible={state === "collapsed" ? collapsible : ""}`:
 * the attribute is blank while the sidebar is expanded, so a rule keyed on
 * `group-data-[collapsible=offcanvas]:` can only ever match a COLLAPSED sidebar,
 * and upstream writes those rules unqualified.
 *
 * objectui's copy keeps the attribute in every state (the undeclared
 * systematic local edit (3) in `packages/components/shadcn-components.json`),
 * and qualified the `icon` rules with `group-data-[state=collapsed]:` to keep
 * upstream's result. The offcanvas rules were left unqualified, so they matched
 * the expanded state too: an expanded offcanvas panel was pushed one
 * sidebar-width off the edge it is anchored to, out of the viewport, its gap
 * collapsed to `w-0`, and its rail took the collapsed styling. The SDUI `sidebar` node reaches this with `collapsible` omitted or
 * `true`, and `@object-ui/layout`'s `SidebarNav` with `collapsible="offcanvas"`.
 *
 * Each patch qualifies one upstream line by the collapsed state. The
 * `group-data-*` rules take the `group-data-[state=collapsed]:` prefix the
 * `icon` rules already carry. The rail's two arbitrary-selector rules take
 * `[data-state=collapsed]` inside the selector, the spelling the rail's
 * collapsed cursor rules beside them already use. On upstream bytes, where the
 * attribute is blank while expanded, every qualifier is redundant, so the
 * patched registry file draws exactly what upstream draws.
 *
 * Declared rather than typed into `src/ui/` so that a sync that ports edit (3)
 * onto new upstream bytes carries the qualifiers with it. The payload is inline
 * for the reason the sheet family gives: it IS the class list, with nothing to
 * host in `src/lib/`. Every `find` is a whole quoted class string written from
 * `scripts/__tests__/fixtures/shadcn-registry/sidebar.registry.txt`, and every
 * `marker` is the whole patched string, so the shipped file has to carry the
 * payload byte for byte. Chromium measures the result in
 * `e2e/sidebar-offcanvas-geometry.spec.ts`.
 *
 * The panel offsets and the rail's collapsed-edge offsets are written with
 * logical insets (`start-*` / `end-*`) rather than upstream's `left-*` /
 * `right-*` (objectstack#37914): see `sidebarLogicalInsetPatches` below for
 * why. Read through that mapping (`start` is `left`, `end` is `right` in a
 * left-to-right document), each replacement still only adds the qualifier.
 *
 * @type {LocalPatch[]}
 */
const sidebarOffcanvasStateQualifierPatches = [
  {
    find: '"group-data-[collapsible=offcanvas]:w-0",',
    replace: '"group-data-[state=collapsed]:group-data-[collapsible=offcanvas]:w-0",',
    id: 'sidebar-offcanvas-gap-collapsed-only',
    reason:
      "Zeroes the gap (the in-flow spacer that reserves the panel's width beside " +
      'the page) only when the sidebar is collapsed. Unqualified, an expanded ' +
      'offcanvas sidebar reserved no width.',
  },
  {
    find: '"left-0 group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)]"',
    replace:
      '"start-0 group-data-[state=collapsed]:group-data-[collapsible=offcanvas]:start-[calc(var(--sidebar-width)*-1)]"',
    id: 'sidebar-offcanvas-left-offset-collapsed-only',
    reason:
      'Moves a `side="left"` panel off its edge only when the sidebar is ' +
      'collapsed. Unqualified, an expanded one was drawn off the left edge. ' +
      'Written with the logical `start-*` insets (objectstack#37914), so the ' +
      'edge is the left one in a left-to-right language and the right one in a ' +
      'right-to-left one.',
  },
  {
    find: '"right-0 group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)]"',
    replace:
      '"end-0 group-data-[state=collapsed]:group-data-[collapsible=offcanvas]:end-[calc(var(--sidebar-width)*-1)]"',
    id: 'sidebar-offcanvas-right-offset-collapsed-only',
    reason:
      'Moves a `side="right"` panel off its edge only when the sidebar is ' +
      'collapsed. Unqualified, an expanded one was drawn past the right edge. ' +
      'Written with the logical `end-*` insets (objectstack#37914).',
  },
  {
    find:
      '"group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full ' +
      'group-data-[collapsible=offcanvas]:hover:bg-sidebar",',
    replace:
      '"group-data-[state=collapsed]:group-data-[collapsible=offcanvas]:translate-x-0 ' +
      'group-data-[state=collapsed]:group-data-[collapsible=offcanvas]:after:start-full ' +
      'group-data-[state=collapsed]:group-data-[collapsible=offcanvas]:hover:bg-sidebar",',
    id: 'sidebar-offcanvas-rail-collapsed-only',
    reason:
      "Gives the rail its collapsed-edge styling (no centring translate, the hover " +
      'line at its outer edge, a hover fill) only when the sidebar is collapsed.',
  },
  {
    find: '"[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",',
    replace: '"[[data-side=left][data-state=collapsed][data-collapsible=offcanvas]_&]:-end-2",',
    id: 'sidebar-offcanvas-rail-left-edge-collapsed-only',
    reason:
      "Pulls a `side=\"left\"` rail in to the collapsed panel's edge only when the " +
      'sidebar is collapsed.',
  },
  {
    find: '"[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",',
    replace: '"[[data-side=right][data-state=collapsed][data-collapsible=offcanvas]_&]:-start-2",',
    id: 'sidebar-offcanvas-rail-right-edge-collapsed-only',
    reason:
      "Pulls a `side=\"right\"` rail in to the collapsed panel's edge only when the " +
      'sidebar is collapsed.',
  },
].map(({ find, replace, id, reason }) => ({
  id,
  issue: 'objectui#11464',
  reason,
  find,
  replace,
  // The whole patched string: the shipped file must carry the payload exactly.
  marker: replace,
  occurrences: 1,
}));

/**
 * The sidebar logical-inset patches (objectstack#37914).
 *
 * Upstream places the desktop panel with physical insets: `left-0` for
 * `side="left"`, `right-0` for `side="right"`. The gap beside it (the in-flow
 * spacer that reserves the panel's width) is an ordinary flex item, and a
 * right-to-left document (`dir="rtl"` on `<html>`, which the i18n provider
 * sets for Arabic) reverses the row, so the gap moved to the right while the
 * fixed panel stayed on the left: the panel was drawn over the end of every
 * page, where a right-to-left page header keeps its buttons. Measured in
 * Chromium at 1280 px: the panel at x 0..256 over a page laid out at 0..1024.
 *
 * So `side` reads as the inline start (`left`) or end (`right`) of the
 * document, as the gap already does: the panel takes `start-0` / `end-0`
 * (the offcanvas family above writes those, with the collapsed offsets),
 * the divider `border-e` / `border-s`, and the rail its offsets, centring
 * translate, hover line and resize cursors mirrored. In a left-to-right
 * document every logical inset computes to the physical one it replaces, so
 * nothing moves there; `e2e/sidebar-offcanvas-geometry.spec.ts` measures
 * both directions.
 *
 * Every `find` is written from
 * `scripts/__tests__/fixtures/shadcn-registry/sidebar.registry.txt` and every
 * `marker` is the whole patched string.
 *
 * @type {LocalPatch[]}
 */
const sidebarLogicalInsetPatches = [
  {
    find: 'group-data-[side=left]:border-r group-data-[side=right]:border-l",',
    replace: 'group-data-[side=left]:border-e group-data-[side=right]:border-s",',
    id: 'sidebar-logical-divider',
    reason:
      "Draws the panel's divider on the edge that faces the page in either " +
      'direction (`border-e` for the start-side panel, `border-s` for the end-side one).',
  },
  {
    find:
      '"absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 transition-all ease-linear after:absolute ' +
      'after:inset-y-0 after:left-1/2 after:w-[2px] hover:after:bg-sidebar-border ' +
      'group-data-[side=left]:-right-4 group-data-[side=right]:left-0 sm:flex",',
    replace:
      '"absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 rtl:translate-x-1/2 transition-all ease-linear ' +
      'after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border ' +
      'group-data-[side=left]:-end-4 group-data-[side=right]:start-0 sm:flex",',
    id: 'sidebar-logical-rail',
    reason:
      "Centres the rail on the panel's page-facing edge in either direction: its " +
      'offsets and hover line are logical, and its half-width shift is mirrored ' +
      'in a right-to-left document.',
  },
  {
    find: '"[[data-side=left]_&]:cursor-w-resize [[data-side=right]_&]:cursor-e-resize",',
    replace:
      '"[[data-side=left]_&]:cursor-w-resize [[data-side=right]_&]:cursor-e-resize ' +
      'rtl:[[data-side=left]_&]:cursor-e-resize rtl:[[data-side=right]_&]:cursor-w-resize",',
    id: 'sidebar-logical-rail-cursor',
    reason:
      "Points the expanded rail's resize cursor toward the panel's own edge in a " +
      'right-to-left document, where the start-side panel sits on the right.',
  },
  {
    find:
      '"[[data-side=left][data-state=collapsed]_&]:cursor-e-resize ' +
      '[[data-side=right][data-state=collapsed]_&]:cursor-w-resize",',
    replace:
      '"[[data-side=left][data-state=collapsed]_&]:cursor-e-resize ' +
      '[[data-side=right][data-state=collapsed]_&]:cursor-w-resize ' +
      'rtl:[[data-side=left][data-state=collapsed]_&]:cursor-w-resize ' +
      'rtl:[[data-side=right][data-state=collapsed]_&]:cursor-e-resize",',
    id: 'sidebar-logical-rail-cursor-collapsed',
    reason:
      "Points the collapsed rail's cursor toward the page in a right-to-left " +
      'document, the direction the panel opens in.',
  },
].map(({ find, replace, id, reason }) => ({
  id,
  issue: 'objectstack#37914',
  reason,
  find,
  replace,
  marker: replace,
  occurrences: 1,
}));

/**
 * The rows of the sidebar read with the page (objectstack#44676).
 *
 * The panel already sits on the side a right-to-left document starts from
 * (`sidebarLogicalInsetPatches`), but upstream writes what is inside a row with
 * physical sides: the text aligns `left`, so in Arabic an entry's name stood at
 * the far end of its row, away from its icon; the action and the badge lie at
 * `right-*`, over the icon; the line of a sub-menu runs along its far edge.
 * Every one takes the logical name. In a left-to-right document each computes to
 * the physical side it replaces, so nothing moves there.
 *
 * @type {LocalPatch[]}
 */
const sidebarReadingSidePatches = [
  {
    id: 'sidebar-reading-side-row-text',
    reason: "Starts an entry's name beside its icon in either direction.",
    find: 'overflow-hidden rounded-md p-2 text-left text-sm',
    replace: 'overflow-hidden rounded-md p-2 text-start text-sm',
  },
  {
    id: 'sidebar-reading-side-row-action-room',
    reason: "Keeps the room for an entry's action at the end of the row, where the action lies.",
    find: 'group-has-[[data-sidebar=menu-action]]/menu-item:pr-8',
    replace: 'group-has-[[data-sidebar=menu-action]]/menu-item:pe-8',
  },
  {
    id: 'sidebar-reading-side-group-action',
    reason: "Puts a group's action at the end of its heading.",
    find: '"absolute right-3 top-3.5 flex',
    replace: '"absolute end-3 top-3.5 flex',
  },
  {
    id: 'sidebar-reading-side-row-action',
    reason: "Puts an entry's action at the end of its row, not over its icon.",
    find: '"absolute right-1 top-1.5 flex',
    replace: '"absolute end-1 top-1.5 flex',
  },
  {
    id: 'sidebar-reading-side-row-badge',
    reason: "Puts an entry's badge at the end of its row, not over its icon.",
    find: '"pointer-events-none absolute right-1 flex h-5',
    replace: '"pointer-events-none absolute end-1 flex h-5',
  },
  {
    id: 'sidebar-reading-side-sub-menu',
    reason: 'Draws the line of a sub-menu on the side its entries start from; its one-pixel shift is mirrored with it.',
    find: 'translate-x-px flex-col gap-1 border-l border-sidebar-border',
    replace: 'translate-x-px rtl:-translate-x-px flex-col gap-1 border-s border-sidebar-border',
  },
  {
    id: 'sidebar-reading-side-sub-menu-row',
    reason: "Mirrors the sub-menu entry's shift back over that line.",
    find: '"flex h-7 min-w-0 -translate-x-px items-center',
    replace: '"flex h-7 min-w-0 -translate-x-px rtl:translate-x-px items-center',
  },
  {
    id: 'sidebar-reading-side-inset-gap',
    reason: 'Keeps the gap between a collapsed panel and an `inset` page on the side the panel is.',
    find: 'peer-data-[variant=inset]:ml-2 md:peer-data-[variant=inset]:ml-0',
    replace: 'peer-data-[variant=inset]:ms-2 md:peer-data-[variant=inset]:ms-0',
  },
].map((patch) => ({ ...patch, issue: 'objectstack#44676', marker: patch.replace, occurrences: 1 }));

/**
 * The sidebar phone-drawer accessible-name patches (objectstack#37018).
 *
 * Below the mobile breakpoint `Sidebar` renders a Sheet, a dialog whose `sr-only`
 * header upstream fills with the English literals "Sidebar" and "Displays the
 * mobile sidebar.", so a screen reader in a zh / ja / es workspace announced
 * English on opening a drawer whose every visible row is translated.
 *
 * As with the close-label family, the payload stays OUT of `src/ui/`: the
 * translated title lives in `packages/components/src/lib/sidebar-drawer-label.tsx`
 * (`console.nav.menuLabel`, the name the app menu inside the drawer already
 * announces, with an English fallback), and the primitive gets three anchored
 * edits. The description has no counterpart in the locale packs, so it is
 * dropped and Radix is told so with `aria-describedby={undefined}`, the spelling
 * that keeps its missing-description warning quiet. Every `find` is written from
 * `scripts/__tests__/fixtures/shadcn-registry/sidebar.registry.txt` after
 * `rewriteRegistryImports`.
 *
 * @type {LocalPatch[]}
 */
const sidebarDrawerLabelPatches = [
  {
    id: 'sidebar-drawer-label-import',
    issue: 'objectstack#37018',
    reason:
      'Imports the translated drawer title and drops `SheetDescription` from the ' +
      'sheet import, since the header below no longer renders one.',
    find: '  SheetDescription,\n  SheetHeader,\n  SheetTitle,\n} from "./sheet"\n',
    replace:
      '  SheetHeader,\n  SheetTitle,\n} from "./sheet"\n' +
      'import { SidebarDrawerTitle } from "../lib/sidebar-drawer-label"\n',
    marker: '  SheetTitle,\n} from "./sheet"\nimport { SidebarDrawerTitle } from "../lib/sidebar-drawer-label"\n',
    occurrences: 1,
  },
  {
    id: 'sidebar-drawer-label-no-description',
    issue: 'objectstack#37018',
    reason:
      'Declares that the phone drawer has no description, so Radix does not warn ' +
      'about a missing `Description` once the English one is dropped.',
    find: '            data-mobile="true"\n',
    replace: '            data-mobile="true"\n            aria-describedby={undefined}\n',
    marker: '            data-mobile="true"\n            aria-describedby={undefined}\n',
    occurrences: 1,
  },
  {
    id: 'sidebar-drawer-label-title',
    issue: 'objectstack#37018',
    reason:
      "The drawer dialog's accessible name: `console.nav.menuLabel` for the session " +
      'locale, "App navigation" when no I18nProvider is mounted, in place of the ' +
      'English "Sidebar" title and its English description.',
    find:
      '              <SheetTitle>Sidebar</SheetTitle>\n' +
      '              <SheetDescription>Displays the mobile sidebar.</SheetDescription>\n',
    replace: '              <SheetTitle><SidebarDrawerTitle /></SheetTitle>\n',
    marker: '              <SheetTitle><SidebarDrawerTitle /></SheetTitle>\n',
    occurrences: 1,
  },
];

/**
 * Upstream's thumb class list, spelled exactly once.
 *
 * The delivery patch below has to name it twice — the single-line element it
 * matches and the expanded element it writes back — and a list this long is
 * precisely the kind of string that drifts one character between two copies. One
 * spelling means the anchor and its replacement cannot disagree, the same reason
 * SIDEBAR_COOKIE_NAME is passed into the sidebar patch rather than retyped.
 */
const UPSTREAM_THUMB_CLASSNAME =
  'block h-5 w-5 rounded-full border-2 border-primary bg-background ring-offset-background ' +
  'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
  'focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50';

/**
 * The slider thumb pass-through patch (objectui#3318).
 *
 * A Radix slider's focusable control is the THUMB (`span[role="slider"]`,
 * `tabindex="0"`) — the element a keyboard user lands on and the one assistive
 * technology reads state from. `Slider.Root` renders a role-less wrapper span
 * and takes every unrecognised prop, so a host's `id` / `aria-invalid` /
 * `aria-describedby` / `aria-labelledby` landed on a wrapper nobody visits:
 * a required slider showed its red message with nothing announced, its visible
 * label pointed `for` at an id no element carried, and its help text had zero
 * consumers.
 *
 * The primitive exports only `Slider`, so unlike `SelectTrigger` (objectui#3306,
 * the same defect one step easier) a widget has NO handle on the element that
 * must carry those facts. Hence a declared `thumbProps`.
 *
 * Four patches. Three are one-liners; the delivery half expands upstream's
 * single-line self-closing Thumb into the multi-line form that can carry the
 * routed props. As with the families above, the payload stays OUT of
 * `src/ui/`: the routing and its reasoning live in
 * `packages/components/src/lib/slider-thumb.ts`.
 *
 * The root half is patched too, and that is not optional: leaving `thumbProps`
 * in Root's spread would stringify it onto the wrapper (`thumbprops="[object
 * Object]"`), the exact leak objectui#3291 sweeps for.
 *
 * ## The delivery anchor was re-targeted once (objectui#4976)
 *
 * As first declared, the delivery patch anchored the line that forwarded the
 * host's accessible name onto the thumb — a line objectui added by hand in
 * commit a014bc00c ("fix Slider accessibility", 2026-04-13), NOT a line the
 * registry has ever served. Upstream renders the thumb with a className and
 * nothing else, and slider's own `localEdits` entry in `shadcn-components.json`
 * said exactly that the whole time. So the anchor matched the file on disk and
 * could never match upstream: the first `--check` after it landed reported the
 * patch unappliable (`found 0x`) while the shipped file was perfectly correct.
 *
 * Re-targeting it moved the anchor only — the payload, and therefore every byte
 * of the shipped primitive's behaviour, is untouched.
 *
 * @type {LocalPatch[]}
 */
const sliderThumbPassThroughPatches = [
  {
    id: 'slider-thumb-import',
    issue: 'objectui#3318',
    reason:
      'Imports the router that splits a Slider\'s props between its Root wrapper ' +
      'and its focusable thumb. Anchored on the `cn` import, which every Shadcn ' +
      'component carries.',
    find: 'import { cn } from "../lib/utils"',
    replace:
      'import { cn } from "../lib/utils"\nimport { splitSliderThumbProps, type SliderThumbPassThrough } from "../lib/slider-thumb"',
    marker: 'from "../lib/slider-thumb"',
    occurrences: 1,
  },
  {
    id: 'slider-thumb-props-type',
    issue: 'objectui#3318',
    reason:
      'Declares `thumbProps` on the wrapper so addressing the focusable control ' +
      'is type-checked rather than cast through `any` (AGENTS.md #6). Additive: ' +
      'every existing call site keeps the exact prop surface it had.',
    find: '  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>\n>',
    replace:
      '  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> & SliderThumbPassThrough\n>',
    marker: '& SliderThumbPassThrough',
    occurrences: 1,
  },
  {
    id: 'slider-thumb-root-split',
    issue: 'objectui#3318',
    reason:
      'Withholds `thumbProps` from the Root spread. Without this the object is ' +
      'String()-ed onto the wrapper span as `thumbprops="[object Object]"` — the ' +
      'leak class objectui#3291 sweeps for.',
    find: '    {...props}\n  >',
    replace: '    {...splitSliderThumbProps(props).root}\n  >',
    marker: 'splitSliderThumbProps(props).root',
    occurrences: 1,
  },
  {
    id: 'slider-thumb-aria-delivery',
    issue: 'objectui#3318',
    reason:
      'Delivers the host\'s control-channel facts to the element that can carry ' +
      'them. Upstream renders the thumb with a class list and nothing else, so ' +
      'this is the only route to the focusable span — hence the anchor expands ' +
      'the self-closing element instead of replacing an attribute on it. The ' +
      'spread sits after `className`, the precedence the shipped primitive ' +
      'already gives the routed props. Re-targeted in objectui#4976: the first ' +
      'anchor named a local-only line, so it never matched a registry response.',
    find: `    <SliderPrimitive.Thumb className="${UPSTREAM_THUMB_CLASSNAME}" />\n`,
    replace:
      '    <SliderPrimitive.Thumb\n' +
      `      className="${UPSTREAM_THUMB_CLASSNAME}"\n` +
      '      {...splitSliderThumbProps(props).thumb}\n' +
      '    />\n',
    marker: 'splitSliderThumbProps(props).thumb',
    occurrences: 1,
  },
];

/**
 * The sheet `hideOverlay` patch (objectui#6090).
 *
 * `SheetContent` renders `<SheetOverlay />` unconditionally upstream, which
 * dims and pointer-blocks everything behind the drawer. A non-modal sheet —
 * one whose host page must stay clickable while it is open — needs the
 * backdrop suppressed, so objectui added an optional `hideOverlay` prop.
 *
 * ## Why this is declared rather than left as a documented hand edit
 *
 * It was a hand edit for months, recorded only in `shadcn-components.json`,
 * and objectui#6090 measured what that actually bought: nothing. The
 * protection it was credited with was a type error at the call sites a
 * `--force` sync would break — and there are no call sites in this repo (still
 * none, re-measured on `main` at 0c282d979). `hideOverlay` is OPTIONAL, so a
 * sync that dropped it would type-check clean and the prop would vanish
 * silently.
 *
 * `@object-ui/components` is PUBLISHED, though, so "no call sites" is a
 * statement about this repository and not about the population that would
 * break. Retiring the prop on the strength of an in-repo grep would be a
 * breaking change to a published API justified by evidence that cannot see its
 * own consumers. Declaring it instead makes the loss loud regardless of
 * whether a consumer exists — which is the property the type-check gate was
 * wrongly credited with, now held by `verifyLocalPatches` and by the round-trip
 * assertion in `scripts/__tests__/shadcn-local-patches.test.ts`.
 *
 * ## Why the payload is inline here, unlike every family above
 *
 * The families above deliberately keep their payload out of `src/ui/**` and
 * anchor a one-line reference to `src/lib/`. That is not available here and not
 * being skipped: the payload IS the primitive's own prop surface — an optional
 * member on `SheetContentProps`, its destructuring, and the conditional it
 * guards. There is no implementation to host elsewhere. What the rule is really
 * protecting against — a large inlined body that upstream churn will shred — is
 * absent: three anchors, each one line, all of them structural lines of
 * `SheetContent` rather than incidental formatting.
 *
 * All three `find` strings were written from the vendored registry bytes in
 * `scripts/__tests__/fixtures/shadcn-registry/sheet.registry.txt`, not from the
 * shipped file (objectui#4976 is what happens otherwise), and the round-trip
 * assertion holds them to it.
 *
 * @type {LocalPatch[]}
 */
const sheetHideOverlayPatches = [
  {
    id: 'sheet-hide-overlay-prop',
    issue: 'objectui#6090',
    reason:
      'Declares the optional `hideOverlay` prop on SheetContentProps. Anchored ' +
      "on upstream's empty interface body `{}`, which is what makes the prop " +
      'visible to consumers of the published package at all — drop it and every ' +
      'external `hideOverlay` call site becomes a type error.',
    find: '    VariantProps<typeof sheetVariants> {}',
    replace: '    VariantProps<typeof sheetVariants> {\n  hideOverlay?: boolean\n}',
    marker: 'hideOverlay?: boolean',
    occurrences: 1,
  },
  {
    id: 'sheet-hide-overlay-destructure',
    issue: 'objectui#6090',
    reason:
      'Withholds `hideOverlay` from the `...props` spread that lands on ' +
      'SheetPrimitive.Content. Without this half the prop is forwarded to the ' +
      'DOM as `hideoverlay="true"` (React unknown-attribute leak) AND the ' +
      'conditional below has nothing to read.',
    find: '>(({ side = "right", className, children, ...props }, ref) => (',
    replace: '>(({ side = "right", className, children, hideOverlay, ...props }, ref) => (',
    marker: 'children, hideOverlay, ...props',
    occurrences: 1,
  },
  {
    id: 'sheet-hide-overlay-conditional',
    issue: 'objectui#6090',
    reason:
      'The behaviour itself: skip the dimming, pointer-blocking backdrop when ' +
      'the host asked for a non-modal sheet. Upstream renders SheetOverlay ' +
      'unconditionally, so this is the only line that can honour the prop.',
    find: '    <SheetOverlay />\n',
    replace: '    {!hideOverlay && <SheetOverlay />}\n',
    marker: '{!hideOverlay && <SheetOverlay />}',
    occurrences: 1,
  },
];

/**
 * The sheet close-button touch-target patch (objectstack#29078).
 *
 * The Console runs inside the mobile app's WebView, and its phone-width audit
 * (objectstack#29040) holds every control to a 44 px touch target. Upstream's
 * Sheet close button is its 16 px glyph and nothing more, so every drawer in
 * the Console closed from a 16 px box at 375 and 390 px. Below `sm` the button
 * becomes a 44 px box, its glyph centred where it was; from `sm` up the class
 * list is upstream's, unchanged.
 *
 * The payload is the class list itself, so it is inline, for the reason the
 * sidebar offcanvas family gives. One anchor, the button's own line, written
 * from `scripts/__tests__/fixtures/shadcn-registry/sheet.registry.txt`.
 *
 * The corner is the END of the title's line (`end-*`), not the right: see
 * `titleLinePatches` below (objectstack#43896).
 *
 * @type {LocalPatch[]}
 */
const SHEET_CLOSE_UPSTREAM_CLASSES =
  'absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 ' +
  'focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none ' +
  'data-[state=open]:bg-secondary';
const SHEET_CLOSE_PHONE_CLASSES =
  'max-sm:end-1 max-sm:top-1 max-sm:flex max-sm:size-11 max-sm:items-center max-sm:justify-center';
const sheetCloseTouchTargetPatches = [
  {
    id: 'sheet-close-phone-touch-target',
    issue: 'objectstack#29078',
    reason:
      'Makes the Sheet close button a 44 px touch target below `sm` (the ' +
      'phone-width floor of objectstack#29040). Upstream draws only the 16 px ' +
      'glyph; a sync that dropped this would shrink every drawer close back ' +
      'to 16 px at phone width, silently and compilably.',
    find: `      <SheetPrimitive.Close className="${SHEET_CLOSE_UPSTREAM_CLASSES}">`,
    replace: `      <SheetPrimitive.Close className="${atLineEnd(SHEET_CLOSE_UPSTREAM_CLASSES)} ${SHEET_CLOSE_PHONE_CLASSES}">`,
    marker: SHEET_CLOSE_PHONE_CLASSES,
    occurrences: 1,
  },
];

/**
 * The calendar display-locale patch (objectui#10722).
 *
 * `Calendar` mounts react-day-picker's `DayPicker`, which spells its month
 * caption and weekday heads, and picks the first day of the week, from a
 * date-fns `Locale` OBJECT. Upstream passes none, so every `Calendar` read
 * date-fns `enUS` under every display locale and every UI language: the
 * form calendar, both date pickers, `CalendarView`'s header popover and
 * `DashboardFilterBar` alike. `useDisplayLocale()` hands out a BCP-47 TAG,
 * and nothing turned one into the other.
 *
 * As with the families above, the payload stays OUT of `src/ui/`: resolving the
 * tag to a `Locale`, and loading it lazily, live in
 * `packages/components/src/lib/date-fns-locale.ts`. The primitive gets an
 * import, the `localeTag` input and a two-line default. The default is placed
 * BEFORE the `{...props}` spread, so a `locale` a caller passes still wins.
 *
 * A caller that formats its other dates with a tag of its own names it through
 * the `localeTag` input (objectui#10747), and the hook resolves that tag in
 * place of the display locale. `CalendarView`'s header popover is the caller
 * that needed it: its grids read the authored `locale`, and a date-fns `Locale`
 * object is something `plugin-calendar` cannot build without a date-fns
 * dependency and a second resolver. The input's type and its documentation live
 * beside the resolver, so the patch names it and nothing more.
 *
 * Every `find` string was written from the vendored registry bytes in
 * `scripts/__tests__/fixtures/shadcn-registry/calendar.registry.txt`.
 *
 * @type {LocalPatch[]}
 */
const calendarDisplayLocalePatches = [
  {
    id: 'calendar-display-locale-import',
    issue: 'objectui#10722',
    reason:
      'Imports the hook that turns the display locale, or the `localeTag` a caller ' +
      'passes (objectui#10747), into the date-fns `Locale` DayPicker reads, and the ' +
      "type that declares that input. Anchored on the `cn` import, which every Shadcn " +
      'component carries.',
    find: 'import { cn } from "../lib/utils"',
    replace:
      'import { cn } from "../lib/utils"\n' +
      'import { useDisplayDateLocale, type CalendarLocaleTagProps } from "../lib/date-fns-locale"',
    marker: 'from "../lib/date-fns-locale"',
    occurrences: 1,
  },
  {
    id: 'calendar-locale-tag-input',
    issue: 'objectui#10747',
    reason:
      'Declares the `localeTag` input, a BCP-47 tag, and takes it out of `props` so it ' +
      'is not spread onto DayPicker. Anchored on the Calendar signature, which ' +
      'CalendarDayButton does not share (its props are `DayButton`\'s).',
    find:
      '  components,\n  ...props\n}: React.ComponentProps<typeof DayPicker> & {\n',
    replace:
      '  components,\n  localeTag,\n  ...props\n}: React.ComponentProps<typeof DayPicker> & CalendarLocaleTagProps & {\n',
    marker:
      '  localeTag,\n  ...props\n}: React.ComponentProps<typeof DayPicker> & CalendarLocaleTagProps & {',
    occurrences: 1,
  },
  {
    id: 'calendar-display-locale-default',
    issue: 'objectui#10722',
    reason:
      "Gives DayPicker the date-fns `Locale` of the caller's `localeTag` when it names " +
      "one (objectui#10747), and of the display locale otherwise, so its caption, weekday " +
      'heads and week start follow the session instead of `enUS`. It is the first ' +
      'attribute and `{...props}` is spread last, so a `locale` the caller passes wins. ' +
      "Anchored on the Calendar body's return, which CalendarDayButton does not share.",
    find: '  const defaultClassNames = getDefaultClassNames()\n\n  return (\n    <DayPicker\n',
    replace:
      '  const defaultClassNames = getDefaultClassNames()\n' +
      '  const displayDateLocale = useDisplayDateLocale(localeTag)\n\n' +
      '  return (\n    <DayPicker\n      locale={displayDateLocale}\n',
    // Both halves in one marker: the tag reaching the hook, and the hook's answer
    // reaching DayPicker. Either one missing reads as the patch missing.
    marker:
      'useDisplayDateLocale(localeTag)\n\n  return (\n    <DayPicker\n      locale={displayDateLocale}',
    occurrences: 1,
  },
];

/**
 * The sides of the calendar follow the reading direction (objectstack#44676).
 * In a right-to-left page a week starts on the right, so the physical corners
 * rounded the inner edges of a range. Left to right each class computes to the
 * side it replaces.
 *
 * @type {LocalPatch[]}
 */
const calendarReadingSidePatches = [
  {
    id: 'calendar-reading-side-caption-control',
    reason: 'Puts the padding of the month and year boxes in the caption on the side the week is read from.',
    find: 'items-center gap-1 rounded-md pl-2 pr-1 text-sm',
    replace: 'items-center gap-1 rounded-md ps-2 pe-1 text-sm',
  },
  {
    id: 'calendar-reading-side-week-ends',
    reason: 'Puts the round corners at the two ends of a selected week on the side the week is read from.',
    find: '[&:first-child[data-selected=true]_button]:rounded-l-md [&:last-child[data-selected=true]_button]:rounded-r-md',
    replace: '[&:first-child[data-selected=true]_button]:rounded-s-md [&:last-child[data-selected=true]_button]:rounded-e-md',
  },
  {
    id: 'calendar-reading-side-range-start',
    reason: 'Puts the round corners of the first day of a range on the side the week is read from.',
    find: '"bg-accent rounded-l-md"',
    replace: '"bg-accent rounded-s-md"',
  },
  {
    id: 'calendar-reading-side-range-end',
    reason: 'Puts the round corners of the last day of a range on the side the week is read from.',
    find: '"bg-accent rounded-r-md"',
    replace: '"bg-accent rounded-e-md"',
  },
].map((patch) => ({ ...patch, issue: 'objectstack#44676', marker: patch.replace, occurrences: 1 }));

/** The phone-only classes the close-touch-target family adds (objectstack#29107). */
const PHONE_CLOSE_TOUCH_TARGET =
  'max-sm:end-1 max-sm:top-1 max-sm:flex max-sm:size-11 max-sm:items-center max-sm:justify-center';

/**
 * The phone-width close-button touch-target patch (objectstack#29107).
 *
 * `DialogContent` auto-renders its close button as the bare 16 px lucide glyph
 * inside `absolute right-4 top-4`, with no padding and no minimum size, so on a
 * phone the whole tap target is 16 x 16 px — under the 44 px floor the
 * Console's phone-width audit holds every control to. Every modal a phone user
 * opens draws this one button (the declared-action param dialog, the command
 * palette), so the floor belongs in the primitive, not at each call site.
 *
 * The payload is phone-only (`max-sm:`), so from `sm` up the button keeps
 * upstream's classes and the desktop header does not grow. Below `sm` the
 * button becomes a 44 px flex box anchored 4 px from the corner, the glyph
 * centred in it at its own 16 px size. The Sheet close takes the same class
 * set through its own family, `sheetCloseTouchTargetPatches`.
 *
 * Inline, like the `hideOverlay` family: the payload is utility classes on the
 * primitive's own element, so there is no implementation to host in `src/lib/`.
 * One anchor, written from the vendored registry bytes
 * (`scripts/__tests__/fixtures/shadcn-registry/dialog.registry.txt`): the
 * opening of the Close element's class list, which names the element and its
 * desktop placement and nothing incidental. The phone classes sit right after
 * the placement they override. That placement is patched to the END of the
 * title's line (`end-4`), for the reason `titleLinePatches` gives.
 *
 * @param {string} primitive Radix namespace prefix, e.g. `Dialog`.
 * @returns {LocalPatch[]}
 */
function phoneCloseTouchTargetPatches(primitive) {
  const anchor = `<${primitive}Primitive.Close className="absolute right-4 top-4 `;
  const patched = `${atLineEnd(anchor)}${PHONE_CLOSE_TOUCH_TARGET} `;
  return [
    {
      id: `${primitive.toLowerCase()}-phone-close-touch-target`,
      issue: 'objectstack#29107',
      reason:
        `${primitive}Content's close button is a 16 x 16 px tap target upstream ` +
        '(the bare glyph, no padding or minimum size). Below `sm` this makes it a ' +
        '44 px box with the glyph centred; from `sm` up upstream classes apply ' +
        'unchanged, so the desktop header does not grow.',
      find: anchor,
      replace: patched,
      marker: patched,
      occurrences: 1,
    },
  ];
}

/**
 * The phone-only height floor the menu-row and tab touch-target families add
 * (objectstack#29215): 44 px below `sm`, nothing from `sm` up.
 */
const PHONE_ROW_TOUCH_HEIGHT = 'max-sm:min-h-11';

/**
 * Builds one touch-target patch: `insertAfter`, the last token of `find`, gets
 * `phoneClass` written straight after it. Shared by the two families below.
 *
 * @param {{ id: string, reason: string, find: string, insertAfter: string,
 *           phoneClass: string, occurrences: number }} spec
 * @returns {LocalPatch}
 */
function phoneTouchTargetPatch({ id, reason, find, insertAfter, phoneClass, occurrences }) {
  if (!find.includes(insertAfter)) {
    throw new Error(`${id}: insertAfter ${JSON.stringify(insertAfter)} is not inside its anchor`);
  }
  const replace = find.replace(insertAfter, `${insertAfter} ${phoneClass}`);
  return {
    id,
    issue: 'objectstack#29215',
    reason,
    find,
    replace,
    marker: replace,
    occurrences,
  };
}

/**
 * The dropdown-menu row touch-target patch (objectstack#29215).
 *
 * Every row of a `DropdownMenu` (plain, checkbox and radio items, and the
 * sub-menu trigger, which a phone user taps to open the sub-menu) is
 * `py-1.5 text-sm` upstream with no minimum height: 32 px tall. The Console
 * runs inside the mobile app's WebView, and its phone-width audit
 * (objectstack#29040) holds every control to a 44 px touch target, so every
 * record "more" menu and list row-action menu failed it. Below `sm` each row
 * is at least 44 px tall, its text and icon centred by the row's own
 * `items-center`; from `sm` up the class list is upstream's, token for token.
 *
 * Inline, for the reason the close-button families give: the payload is one
 * utility class. Every `find` is written from
 * `scripts/__tests__/fixtures/shadcn-registry/dropdown-menu.registry.txt`. The
 * checkbox and radio items share one class string upstream, so one anchor with
 * two occurrences covers both. `DropdownMenuLabel` is not a control and keeps
 * its height.
 *
 * @type {LocalPatch[]}
 */
const dropdownMenuRowTouchTargetPatches = [
  phoneTouchTargetPatch({
    id: 'dropdown-menu-sub-trigger-phone-touch-target',
    reason:
      'DropdownMenuSubTrigger is a 32 px row upstream. Below `sm` it is at least ' +
      '44 px tall (objectstack#29040); from `sm` up upstream classes apply unchanged.',
    find: 'px-2 py-1.5 text-sm outline-none focus:bg-accent data-[state=open]:bg-accent',
    insertAfter: 'py-1.5',
    phoneClass: PHONE_ROW_TOUCH_HEIGHT,
    occurrences: 1,
  }),
  phoneTouchTargetPatch({
    id: 'dropdown-menu-item-phone-touch-target',
    reason:
      'DropdownMenuItem is a 32 px row upstream. Below `sm` it is at least 44 px ' +
      'tall (objectstack#29040); from `sm` up upstream classes apply unchanged.',
    find: 'px-2 py-1.5 text-sm outline-none transition-colors',
    insertAfter: 'py-1.5',
    phoneClass: PHONE_ROW_TOUCH_HEIGHT,
    occurrences: 1,
  }),
  phoneTouchTargetPatch({
    id: 'dropdown-menu-choice-item-phone-touch-target',
    reason:
      'DropdownMenuCheckboxItem and DropdownMenuRadioItem share one 32 px row class ' +
      'upstream. Below `sm` both are at least 44 px tall (objectstack#29040); from ' +
      '`sm` up upstream classes apply unchanged.',
    // Upstream's `pl-8 pr-2`, already made logical: `menuRowStartPatches` runs first.
    find: 'py-1.5 ps-8 pe-2 text-sm',
    insertAfter: 'py-1.5',
    phoneClass: PHONE_ROW_TOUCH_HEIGHT,
    occurrences: 2,
  }),
];

/**
 * The dropdown-menu label weight patch (objectstack#36047).
 *
 * The console sets text in two weights, 400 and 500. Upstream's
 * `DropdownMenuLabel` is `font-semibold` (600), the one menu face outside
 * them; it is `font-medium` (500), size and spacing upstream's. Anchored on
 * the label's whole class run, written from
 * `scripts/__tests__/fixtures/shadcn-registry/dropdown-menu.registry.txt`.
 *
 * @type {LocalPatch[]}
 */
const dropdownMenuLabelWeightPatches = [
  {
    id: 'dropdown-menu-label-medium-weight',
    issue: 'objectstack#36047',
    reason:
      'The console uses two text weights, 400 and 500. Upstream DropdownMenuLabel is ' +
      '`font-semibold` (600); it is `font-medium` (500), everything else upstream.',
    find: '"px-2 py-1.5 text-sm font-semibold",',
    replace: '"px-2 py-1.5 text-sm font-medium",',
    marker: '"px-2 py-1.5 text-sm font-medium",',
    occurrences: 1,
  },
];

/**
 * The tabs touch-target patch (objectstack#29215).
 *
 * `TabsTrigger` is `py-1.5 text-sm` upstream, 38 px tall inside the fixed
 * `h-10` `TabsList`, under the 44 px phone floor (objectstack#29040) on every
 * record tab strip and Studio tab strip. Below `sm` the trigger is at least
 * 44 px tall and the list drops its fixed height so it grows with it; from
 * `sm` up both class lists are upstream's, token for token.
 *
 * Inline, like the menu-row family. Both anchors are written from
 * `scripts/__tests__/fixtures/shadcn-registry/tabs.registry.txt`. The list's
 * phone class goes at the end of its class string, so the string still opens
 * with upstream's `inline-flex h-10` (`e2e/approvals-inbox-phone.spec.ts`
 * reads it by that opening).
 *
 * @type {LocalPatch[]}
 */
const tabsTouchTargetPatches = [
  phoneTouchTargetPatch({
    id: 'tabs-list-phone-auto-height',
    reason:
      'TabsList is a fixed `h-10` upstream, too short for a 44 px trigger. Below ' +
      '`sm` its height follows its triggers; from `sm` up it is upstream `h-10`.',
    find: 'rounded-md bg-muted p-1 text-muted-foreground"',
    insertAfter: 'text-muted-foreground',
    phoneClass: 'max-sm:h-auto',
    occurrences: 1,
  }),
  phoneTouchTargetPatch({
    id: 'tabs-trigger-phone-touch-target',
    reason:
      'TabsTrigger is 38 px tall upstream. Below `sm` it is at least 44 px tall ' +
      '(objectstack#29040); from `sm` up upstream classes apply unchanged.',
    find: 'whitespace-nowrap rounded-sm px-3 py-1.5 text-sm',
    insertAfter: 'py-1.5',
    phoneClass: PHONE_ROW_TOUCH_HEIGHT,
    occurrences: 1,
  }),
];

/**
 * The shared dialog surface (objectstack-ai/objectstack#35980), for `dialog`
 * and `alert-dialog`.
 *
 * Every modal dialog draws one look: a faint overlay with no blur, a white
 * card with a hairline edge and a translucent outer ring, and controls one
 * step smaller. Upstream draws an 80% black overlay and a `bg-background`
 * card with `sm:rounded-lg`; the console used to restyle both with global
 * `[role="dialog"]` rules, which also caught every popover and drawer.
 *
 * The payload stays OUT of `src/ui/`: the classes live in
 * `packages/components/src/lib/dialog-surface.ts`. Each primitive gets one
 * import and one class token on its overlay and on its content, placed just
 * before `className`, so `tailwind-merge` resolves them over upstream's and a
 * call site's own classes still win. Every `find` was written from the
 * vendored registry bytes (`dialog.registry.txt`, `alert-dialog.registry.txt`).
 *
 * @param {string} primitive Human-readable primitive name, for messages.
 * @param {string} importAnchor The upstream import line the new import follows.
 * @returns {LocalPatch[]}
 */
function dialogSurfacePatches(primitive, importAnchor) {
  const id = primitive.toLowerCase().replace(/\s+/g, '-');
  const surfaceImport =
    'import { DIALOG_CONTENT_SURFACE, DIALOG_OVERLAY_SURFACE } from "../lib/dialog-surface"';
  const overlayEnd = 'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",\n';
  const contentEnd = 'sm:rounded-lg",\n';
  return [
    {
      id: `${id}-surface-import`,
      issue: 'objectstack#35980',
      reason: `Imports the shared dialog surface classes ${primitive}'s overlay and content append.`,
      find: importAnchor,
      replace: `${importAnchor}\n${surfaceImport}`,
      marker: surfaceImport,
      occurrences: 1,
    },
    {
      id: `${id}-surface-overlay`,
      issue: 'objectstack#35980',
      reason:
        `${primitive}'s overlay takes the shared faint dim in place of upstream's ` +
        '80% black. Anchored on the end of the overlay class string, the only ' +
        'string in the file that ends in `fade-in-0`.',
      find: overlayEnd,
      replace: `${overlayEnd}      DIALOG_OVERLAY_SURFACE,\n`,
      marker: '      DIALOG_OVERLAY_SURFACE,\n',
      occurrences: 1,
    },
    {
      id: `${id}-surface-content`,
      issue: 'objectstack#35980',
      reason:
        `${primitive}'s content takes the shared card (white, hairline edge, ` +
        'outer ring, 12px corner, compact controls) over upstream\'s ' +
        '`bg-background` / `shadow-lg` / `sm:rounded-lg`. Anchored on the end of ' +
        'the content class string.',
      find: contentEnd,
      replace: `${contentEnd}        DIALOG_CONTENT_SURFACE,\n`,
      marker: '        DIALOG_CONTENT_SURFACE,\n',
      occurrences: 1,
    },
  ];
}

/**
 * The badge weight patch (objectstack#36047).
 *
 * The console sets text in two weights, 400 and 500; upstream's `Badge` is
 * `font-semibold` (600), the one weight that sits outside them on every list
 * cell and record field that shows a status or a choice. The badge keeps its
 * size, shape and colours; only the weight is 500. Anchored on the class run
 * that ends in the weight, written from
 * `scripts/__tests__/fixtures/shadcn-registry/badge.registry.txt`.
 *
 * @type {LocalPatch[]}
 */
const badgeWeightPatches = [
  {
    id: 'badge-medium-weight',
    issue: 'objectstack#36047',
    reason:
      'The console uses two text weights, 400 and 500. Upstream Badge is `font-semibold` ' +
      '(600); it is `font-medium` (500), everything else upstream.',
    find: 'rounded-full border px-2.5 py-0.5 text-xs font-semibold',
    replace: 'rounded-full border px-2.5 py-0.5 text-xs font-medium',
    marker: 'py-0.5 text-xs font-medium',
    occurrences: 1,
  },
];

/**
 * The badge tone patches (objectstack#41433, ADR-0167 D5).
 *
 * A status chip picks its colour pair with one `tone` prop — `neutral`,
 * `info`, `success`, `warning` or `danger` — instead of a run of colour
 * classes written at every call site. The pairs are the status tokens'
 * subtle background and its text colour; the classes live in
 * `packages/components/src/lib/badge-tone.ts`, which a sync never writes, and
 * the primitive takes three anchored references: the import, the `tone`
 * variant beside upstream's `variant`, and the call that drops `variant`'s
 * colours (its default included) when a tone is set. Upstream's `variant`
 * keeps its meaning when no tone is given. Every `find` was written from
 * `scripts/__tests__/fixtures/shadcn-registry/badge.registry.txt`.
 *
 * @type {LocalPatch[]}
 */
const badgeTonePatches = [
  {
    id: 'badge-tone-import',
    issue: 'objectstack#41433',
    reason: 'Imports the tone colour pairs. Anchored on the `cn` import, which every Shadcn component carries.',
    find: 'import { cn } from "../lib/utils"',
    replace: 'import { cn } from "../lib/utils"\nimport { BADGE_TONE_CLASSES } from "../lib/badge-tone"',
    marker: 'from "../lib/badge-tone"',
    occurrences: 1,
  },
  {
    id: 'badge-tone-variant',
    issue: 'objectstack#41433',
    reason: 'Declares `tone` as a cva variant beside `variant`, so `BadgeProps` types it and `badgeVariants` draws it.',
    find: '        outline: "text-foreground",\n      },\n',
    replace: '        outline: "text-foreground",\n      },\n      tone: BADGE_TONE_CLASSES,\n',
    marker: '      tone: BADGE_TONE_CLASSES,\n',
    occurrences: 1,
  },
  {
    id: 'badge-tone-call',
    issue: 'objectstack#41433',
    reason:
      'When `tone` is set it alone picks the colours: `variant` is passed as null, which also drops its ' +
      '`default` fallback, so no primary background or hover is left under the tone pair.',
    find:
      'function Badge({ className, variant, ...props }: BadgeProps) {\n' +
      '  return (\n' +
      '    <div className={cn(badgeVariants({ variant }), className)} {...props} />',
    replace:
      'function Badge({ className, variant, tone, ...props }: BadgeProps) {\n' +
      '  return (\n' +
      '    <div className={cn(badgeVariants(tone ? { variant: null, tone } : { variant }), className)} {...props} />',
    marker: 'badgeVariants(tone ? { variant: null, tone } : { variant })',
    occurrences: 1,
  },
];

/**
 * objectstack#37761 — a long unbroken token keeps an alert dialog inside
 * `max-w-lg`.
 *
 * The record delete confirm puts the record's title in `AlertDialogTitle`.
 * Upstream's content is a grid with one `auto` track and its title and
 * description carry no wrap rule, so a token wider than the dialog (a pasted
 * URL, a file name, a hash) set the track's width: the dialog grew past the
 * viewport and the right-aligned Cancel / confirm buttons went off-screen.
 * The content's grid items may shrink below their min-content width, and the
 * title and description break such a token (`overflow-wrap: anywhere`, which,
 * unlike `break-word`, lowers the min-content width). Every `find` was written
 * from `alert-dialog.registry.txt`.
 *
 * @type {LocalPatch[]}
 */
const alertDialogLongTokenPatches = [
  {
    id: 'alert-dialog-content-items-shrink',
    issue: 'objectstack#37761',
    reason:
      'The content grid lets each item shrink below its min-content width (`[&>*]:min-w-0`), ' +
      'so one long unbroken token cannot widen the track past `max-w-lg`.',
    find: 'z-50 grid w-full max-w-lg translate-x-[-50%]',
    replace: 'z-50 grid w-full max-w-lg [&>*]:min-w-0 translate-x-[-50%]',
    marker: 'max-w-lg [&>*]:min-w-0',
    occurrences: 1,
  },
  {
    id: 'alert-dialog-title-wrap-anywhere',
    issue: 'objectstack#37761',
    reason: 'The title breaks a token wider than the dialog instead of overflowing it.',
    find: 'className={cn("text-lg font-semibold", className)}',
    replace: 'className={cn("text-lg font-semibold [overflow-wrap:anywhere]", className)}',
    marker: '"text-lg font-semibold [overflow-wrap:anywhere]"',
    occurrences: 1,
  },
  {
    id: 'alert-dialog-description-wrap-anywhere',
    issue: 'objectstack#37761',
    reason: 'The description breaks a token wider than the dialog instead of overflowing it.',
    find: 'className={cn("text-sm text-muted-foreground", className)}',
    replace: 'className={cn("text-sm text-muted-foreground [overflow-wrap:anywhere]", className)}',
    marker: '"text-sm text-muted-foreground [overflow-wrap:anywhere]"',
    occurrences: 1,
  },
];

/**
 * objectstack#40006 — the component library carries the console's look itself.
 *
 * Until #40006 the console drew part of its look with global `!important`
 * rules keyed on roles and on Tailwind class lists, outside the library: a
 * small corner on every `[role="checkbox"]`, a lighter blurred dim matched by
 * the drawer overlay's own class list, an extra-rounded bottom drawer keyed on
 * vaul's `[data-vaul-drawer]`, and one shadow on every menu and popover. A
 * surface that rendered the library without the console's sheet looked
 * different, and the rules broke silently whenever markup or classes moved.
 * Each is now the primitive's own class. Every `find` was written from the
 * vendored registry bytes (`*.registry.txt` under
 * `scripts/__tests__/fixtures/shadcn-registry/`).
 */

/**
 * The checkbox is a 4px-corner square. Upstream's `rounded-sm` follows the
 * theme's `--radius-sm` (6px), which on a 16px box reads as a rounded blob
 * and, at larger theme corners, as a radio button (either/or) rather than an
 * independent yes/no.
 *
 * @type {LocalPatch[]}
 */
const checkboxCornerPatches = [
  {
    id: 'checkbox-four-pixel-corner',
    issue: 'objectstack#40006',
    reason:
      'The 16px box keeps a fixed 4px corner (`rounded-[4px]`) instead of the theme-driven ' +
      '`rounded-sm`, so it stays a square in every theme.',
    find: 'peer h-4 w-4 shrink-0 rounded-sm border',
    replace: 'peer h-4 w-4 shrink-0 rounded-[4px] border',
    marker: 'peer h-4 w-4 shrink-0 rounded-[4px] border',
    occurrences: 1,
  },
];

/** The import the drawer and the sheet take for their overlay dim. */
const DRAWER_OVERLAY_IMPORT = 'import { DRAWER_OVERLAY_SURFACE } from "../lib/dialog-surface"';

/**
 * The bottom drawer: a plain lighter dim behind it (`DRAWER_OVERLAY_SURFACE`,
 * no blur) in place of upstream's 80% black, and a 1.25rem top corner on the
 * sheet that rises from the bottom.
 *
 * @type {LocalPatch[]}
 */
const drawerSurfacePatches = [
  {
    id: 'drawer-overlay-import',
    issue: 'objectstack#40006',
    reason: "Imports the shared drawer dim the overlay takes.",
    find: 'import { Drawer as DrawerPrimitive } from "vaul"',
    replace: `import { Drawer as DrawerPrimitive } from "vaul"\n${DRAWER_OVERLAY_IMPORT}`,
    marker: DRAWER_OVERLAY_IMPORT,
    occurrences: 1,
  },
  {
    id: 'drawer-overlay-surface',
    issue: 'objectstack#40006',
    reason:
      "The overlay takes `DRAWER_OVERLAY_SURFACE` (a 35% black dim, no blur) in place of " +
      "upstream's `bg-black/80`; a call site's `className` still comes last and wins.",
    find: 'className={cn("fixed inset-0 z-50 bg-black/80", className)}',
    replace: 'className={cn("fixed inset-0 z-50", DRAWER_OVERLAY_SURFACE, className)}',
    marker: 'className={cn("fixed inset-0 z-50", DRAWER_OVERLAY_SURFACE, className)}',
    occurrences: 1,
  },
  {
    id: 'drawer-content-top-corner',
    issue: 'objectstack#40006',
    reason:
      "The bottom drawer's top corners are 1.25rem (upstream 10px), so the sheet that rises " +
      'from the bottom reads as a card lifted over the page.',
    find: 'flex-col rounded-t-[10px] border',
    replace: 'flex-col rounded-t-[1.25rem] border',
    marker: 'flex-col rounded-t-[1.25rem] border',
    occurrences: 1,
  },
  {
    id: 'drawer-header-reading-side',
    issue: 'objectstack#44676',
    reason: 'Starts the title of a drawer on the right in a right-to-left page; left to right it computes to the same side.',
    find: 'grid gap-1.5 p-4 text-center sm:text-left',
    replace: 'grid gap-1.5 p-4 text-center sm:text-start',
    marker: 'grid gap-1.5 p-4 text-center sm:text-start',
    occurrences: 1,
  },
];

/** Upstream's sheet overlay class string, and the same string patched. */
const SHEET_OVERLAY_UPSTREAM =
  '"fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",\n';
const SHEET_OVERLAY_PATCHED =
  '"fixed inset-0 z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",\n      DRAWER_OVERLAY_SURFACE,\n';
/**
 * The side sheet's overlay takes the same drawer dim as the bottom drawer.
 * Anchored on the overlay's class string, the only one in the file that
 * carries `bg-black/80`.
 *
 * @type {LocalPatch[]}
 */
/**
 * A sheet opens from the reader's side (objectstack#45420): `right` is the end of
 * the page and `left` its start, so in a right-to-left page they trade places, the
 * slide with them. A side an AUTHOR wrote is turned back where it is read
 * (`renderers/overlay/sheet.tsx`, `DrawerForm`, `useActionModal`).
 */
const sheetReadingSidePatches = [
  {
    id: 'sheet-reading-side-left',
    reason: 'Puts a `left` sheet at the start of the page, with its border and its slide.',
    find: 'inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm',
    replace:
      'inset-y-0 start-0 h-full w-3/4 border-e data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left ' +
      'rtl:data-[state=closed]:slide-out-to-right rtl:data-[state=open]:slide-in-from-right sm:max-w-sm',
  },
  {
    id: 'sheet-reading-side-right',
    reason: 'Puts a `right` sheet at the end of the page, with its border and its slide.',
    find: 'inset-y-0 right-0 h-full w-3/4  border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm',
    replace:
      'inset-y-0 end-0 h-full w-3/4  border-s data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right ' +
      'rtl:data-[state=closed]:slide-out-to-left rtl:data-[state=open]:slide-in-from-left sm:max-w-sm',
  },
].map((patch) => ({ ...patch, issue: 'objectstack#45420', marker: patch.replace, occurrences: 1 }));

const sheetOverlaySurfacePatches = [
  {
    id: 'sheet-overlay-import',
    issue: 'objectstack#40006',
    reason: 'Imports the shared drawer dim the overlay takes.',
    find: 'import { X } from "lucide-react"',
    replace: `import { X } from "lucide-react"\n${DRAWER_OVERLAY_IMPORT}`,
    marker: DRAWER_OVERLAY_IMPORT,
    occurrences: 1,
  },
  {
    id: 'sheet-overlay-surface',
    issue: 'objectstack#40006',
    reason:
      "The overlay takes `DRAWER_OVERLAY_SURFACE` (a 35% black dim, no blur) in place of " +
      "upstream's `bg-black/80`, placed before `className` so a call site's own classes win.",
    find: SHEET_OVERLAY_UPSTREAM,
    replace: SHEET_OVERLAY_PATCHED,
    marker: SHEET_OVERLAY_PATCHED,
    occurrences: 1,
  },
];

/**
 * A floating surface's elevation: `shadow-overlay`, the library's two-layer
 * token (`--shadow-overlay`, `packages/components/src/index.css`), in place of
 * upstream's `shadow-md` / `shadow-lg`. `cn` knows the token as a shadow
 * (`src/lib/utils.tsx`), so a call site's own `shadow-*` still replaces it.
 *
 * @param {{ id: string, upstream: string, occurrences?: number }} spec
 *   `upstream` is a class run that ends in upstream's shadow utility.
 * @returns {LocalPatch}
 */
function overlayShadowPatch({ id, upstream, occurrences = 1 }) {
  const patched = upstream.replace(/shadow-(md|lg)$/, 'shadow-overlay');
  if (patched === upstream) throw new Error(`${id}: anchor must end in shadow-md or shadow-lg`);
  return {
    id,
    issue: 'objectstack#40006',
    reason:
      'The content draws the shared overlay elevation (`shadow-overlay`) in place of ' +
      "upstream's `shadow-md` / `shadow-lg`.",
    find: upstream,
    replace: patched,
    marker: patched,
    occurrences,
  };
}

/** @type {LocalPatch[]} */
const popoverShadowPatches = [
  overlayShadowPatch({
    id: 'popover-overlay-shadow',
    upstream: 'w-72 rounded-md border bg-popover p-4 text-popover-foreground shadow-md',
  }),
];

/** @type {LocalPatch[]} */
const hoverCardShadowPatches = [
  overlayShadowPatch({
    id: 'hover-card-overlay-shadow',
    upstream: 'w-64 rounded-md border bg-popover p-4 text-popover-foreground shadow-md',
  }),
];

/** @type {LocalPatch[]} */
const selectShadowPatches = [
  overlayShadowPatch({
    id: 'select-overlay-shadow',
    upstream: 'rounded-md border bg-popover text-popover-foreground shadow-md',
  }),
];

/** @type {LocalPatch[]} */
const contextMenuShadowPatches = [
  // The sub-menu and the menu share the run, so one anchor covers both.
  overlayShadowPatch({
    id: 'context-menu-overlay-shadow',
    upstream: 'rounded-md border bg-popover p-1 text-popover-foreground shadow-md',
    occurrences: 2,
  }),
];

/** @type {LocalPatch[]} */
const dropdownMenuShadowPatches = [
  overlayShadowPatch({
    id: 'dropdown-menu-sub-content-overlay-shadow',
    upstream: 'overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-lg',
  }),
  overlayShadowPatch({
    id: 'dropdown-menu-content-overlay-shadow',
    upstream: 'overflow-x-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md',
  }),
];

/**
 * A close button's corner, moved from the right to the end of the title's line.
 *
 * @param {string} classes Class text holding upstream's `right-4`.
 * @returns {string}
 */
function atLineEnd(classes) {
  return classes.replace('absolute right-4 top-4', 'absolute end-4 top-4');
}

/**
 * The title of a dialog and a side sheet starts at the start of its line
 * (objectstack#43896).
 *
 * Upstream places the close button at `right-4` and aligns the header's text
 * `sm:text-left`. In a right-to-left page the title starts on the right, so the
 * button was drawn over its first word (measured in Arabic at 390 px: the
 * button at x 330..374 over a title at 259..374). The close button's two
 * placements are logical in the touch-target families above; this is the
 * header's half, without which the title would sit under the moved button from
 * `sm` up. In a left-to-right page each class computes to the one it replaces.
 *
 * A confirmation (`alert-dialog`) has no close button, but its title and text
 * start at the start of the line for the same reader (objectstack#44066).
 *
 * @param {string} name     Component name, e.g. `dialog`.
 * @param {string} upstream The header's class list in the registry bytes.
 * @returns {LocalPatch[]}
 */
function titleLinePatches(name, upstream) {
  const patched = upstream.replace('sm:text-left', 'sm:text-start');
  return [
    {
      id: `${name}-header-text-start`,
      issue: 'objectstack#43896',
      reason:
        'Aligns the header to the start of its line instead of the left, so in a ' +
        'right-to-left page the title starts where the reader starts and keeps ' +
        'clear of a close button at the end.',
      find: `"${upstream}",`,
      replace: `"${patched}",`,
      marker: `"${patched}",`,
      occurrences: 1,
    },
  ];
}

/**
 * A menu row's sub-menu arrow and shortcut sit at the end of the row, and the
 * arrow points where the sub-menu opens (objectstack#43897).
 *
 * Upstream pushes both with `ml-auto`, which in a right-to-left menu leaves them
 * against the label, and its arrow points right while the sub-menu opens to the
 * left. In a left-to-right menu nothing changes.
 *
 * @param {string} name     Component name, e.g. `dropdown-menu`.
 * @param {string} arrow    The arrow element in the registry bytes.
 * @param {string} shortcut The opening of the shortcut's class list there.
 * @returns {LocalPatch[]}
 */
function menuRowEndPatches(name, arrow, shortcut) {
  const patchedArrow = arrow.replace('ml-auto', 'ms-auto rtl:rotate-180');
  const patchedShortcut = shortcut.replace('ml-auto', 'ms-auto');
  return [
    {
      id: `${name}-sub-trigger-arrow-direction`,
      issue: 'objectstack#43897',
      reason:
        "Puts the sub-menu arrow at the row's end and points it at the side the " +
        'sub-menu opens on, in a right-to-left menu too.',
      find: arrow,
      replace: patchedArrow,
      marker: patchedArrow,
      occurrences: 1,
    },
    {
      id: `${name}-shortcut-row-end`,
      issue: 'objectstack#43897',
      reason: "Puts the shortcut at the row's end in a right-to-left menu too.",
      find: shortcut,
      replace: patchedShortcut,
      marker: patchedShortcut,
      occurrences: 1,
    },
  ];
}

/**
 * The mark of a menu or list row stands at the start of the row, in the space
 * the row keeps free for it (objectstack#44164).
 *
 * Upstream keeps that space with `pl-8` and draws the tick or the dot at
 * `left-2`. In a right-to-left page the text starts on the right, so the mark
 * is drawn at the far end of the row and an inset label is not inset. Each class
 * computes to the one it replaces in a left-to-right page.
 *
 * Declared before any patch that anchors on the same row's padding.
 *
 * @param {string} name Component name, e.g. `select`.
 * @param {{ marks: number, insets?: number }} counts How many rows draw a mark,
 *   and how many take `inset`, in the registry bytes. Every component's padding
 *   anchor counts two.
 * @returns {LocalPatch[]}
 */
function menuRowStartPatches(name, { marks, insets = 0 }) {
  const issue = 'objectstack#44164';
  const patches = [
    {
      id: `${name}-marked-row-start-padding`,
      issue,
      reason:
        "Keeps the space for the mark at the row's start, where the text begins, " +
        'in a right-to-left page too.',
      find: 'pl-8 pr-2 text-sm',
      replace: 'ps-8 pe-2 text-sm',
      marker: 'ps-8 pe-2 text-sm',
      occurrences: 2,
    },
    {
      id: `${name}-mark-row-start`,
      issue,
      reason: "Draws the tick or the dot at the row's start in a right-to-left page too.",
      find: '"absolute left-2 flex h-3.5 w-3.5',
      replace: '"absolute start-2 flex h-3.5 w-3.5',
      marker: '"absolute start-2 flex h-3.5 w-3.5',
      occurrences: marks,
    },
  ];
  if (insets > 0) {
    patches.push({
      id: `${name}-inset-row-start`,
      issue,
      reason: "Insets a row from its start, in line with the marked rows, in a right-to-left page too.",
      find: 'inset && "pl-8"',
      replace: 'inset && "ps-8"',
      marker: 'inset && "ps-8"',
      occurrences: insets,
    });
  }
  return patches;
}

/**
 * Component name (as tracked in `shadcn-components.json`) → patches it needs.
 *
 * @type {Record<string, LocalPatch[]>}
 */
export const LOCAL_PATCHES = {
  sheet: [
    ...i18nCloseLabelPatches('Sheet'),
    ...sheetHideOverlayPatches,
    ...sheetCloseTouchTargetPatches,
    ...titleLinePatches('sheet', 'flex flex-col space-y-2 text-center sm:text-left'),
    ...sheetOverlaySurfacePatches,
    ...sheetReadingSidePatches,
  ],
  dialog: [
    ...i18nCloseLabelPatches('Dialog'),
    ...phoneCloseTouchTargetPatches('Dialog'),
    ...titleLinePatches('dialog', 'flex flex-col space-y-1.5 text-center sm:text-left'),
    ...dialogSurfacePatches('Dialog', 'import { X } from "lucide-react"'),
  ],
  'alert-dialog': [
    ...dialogSurfacePatches(
      'AlertDialog',
      'import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog"',
    ),
    ...alertDialogLongTokenPatches,
    ...titleLinePatches('alert-dialog', 'flex flex-col space-y-2 text-center sm:text-left'),
  ],
  sidebar: [
    ...sidebarCookieNamePatches,
    ...sidebarCookieReadPatches,
    ...sidebarOptionalContextPatches,
    ...sidebarOffcanvasStateQualifierPatches,
    ...sidebarLogicalInsetPatches,
    ...sidebarReadingSidePatches,
    ...sidebarDrawerLabelPatches,
  ],
  slider: sliderThumbPassThroughPatches,
  calendar: [...calendarDisplayLocalePatches, ...calendarReadingSidePatches],
  'dropdown-menu': [
    ...menuRowStartPatches('dropdown-menu', { marks: 2, insets: 3 }),
    ...dropdownMenuRowTouchTargetPatches,
    ...dropdownMenuLabelWeightPatches,
    ...dropdownMenuShadowPatches,
    ...menuRowEndPatches('dropdown-menu', '<ChevronRight className="ml-auto" />', '"ml-auto text-xs tracking-widest'),
  ],
  tabs: tabsTouchTargetPatches,
  badge: [...badgeWeightPatches, ...badgeTonePatches],
  checkbox: checkboxCornerPatches,
  drawer: drawerSurfacePatches,
  popover: popoverShadowPatches,
  'hover-card': hoverCardShadowPatches,
  select: [...menuRowStartPatches('select', { marks: 1 }), ...selectShadowPatches],
  'context-menu': [
    ...menuRowStartPatches('context-menu', { marks: 2, insets: 3 }),
    ...contextMenuShadowPatches,
    ...menuRowEndPatches(
      'context-menu',
      '<ChevronRight className="ml-auto h-4 w-4" />',
      '"ml-auto text-xs tracking-widest',
    ),
  ],
};

/** Components that carry at least one declared patch. */
export function patchedComponents() {
  return Object.keys(LOCAL_PATCHES);
}

/** Count non-overlapping literal occurrences of `needle` in `haystack`. */
function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

/**
 * Re-apply every declared patch for `name` to `content`.
 *
 * Idempotent: a patch whose `marker` is already present is reported as
 * `already` and the content is left alone, so running this over an
 * already-patched local file is a no-op rather than a double application.
 *
 * A patch whose marker is absent AND whose anchor does not appear exactly
 * `occurrences` times is a HARD failure — it means upstream restructured the
 * code the patch depends on. Callers must refuse to write in that case: a
 * silently-unapplied patch is precisely the regression this module exists to
 * prevent.
 *
 * @param {string} name    Component name, e.g. `sheet`.
 * @param {string} content File content to patch.
 * @returns {{ content: string, applied: LocalPatch[], already: LocalPatch[],
 *             failed: Array<LocalPatch & { found: number }> }}
 */
export function applyLocalPatches(name, content) {
  const patches = LOCAL_PATCHES[name] || [];
  const applied = [];
  const already = [];
  const failed = [];
  let out = content;

  for (const patch of patches) {
    if (out.includes(patch.marker)) {
      already.push(patch);
      continue;
    }

    const found = countOccurrences(out, patch.find);
    if (found !== patch.occurrences) {
      // Anchor gone or duplicated. Either way we must not guess: applying a
      // patch to the wrong place is worse than refusing to apply it.
      failed.push({ ...patch, found });
      continue;
    }

    out = out.split(patch.find).join(patch.replace);
    applied.push(patch);
  }

  return { content: out, applied, already, failed };
}

/**
 * Which declared patches are MISSING from `content`.
 *
 * Pure string containment against `marker`, so this needs no network and no
 * registry access — it is the check that can run on every PR and catch a
 * patch that was reverted by a forced sync, a bad merge or a hand edit.
 *
 * @param {string} name
 * @param {string} content
 * @returns {LocalPatch[]} empty when the file carries every declared patch
 */
export function verifyLocalPatches(name, content) {
  return (LOCAL_PATCHES[name] || []).filter((patch) => !content.includes(patch.marker));
}

/**
 * Human-readable explanation of a violated or unappliable patch.
 *
 * Shared by the sync script's several failure paths so the operator always
 * gets the id, the tracking issue and the reason — not just "something
 * changed".
 *
 * @param {string} name
 * @param {LocalPatch & { found?: number }} patch
 * @returns {string[]} lines to print
 */
export function describePatchFailure(name, patch) {
  const lines = [
    `  [${patch.id}] declared for ${name}.tsx (${patch.issue})`,
    `    why: ${patch.reason}`,
  ];
  if (typeof patch.found === 'number') {
    lines.push(
      `    anchor expected ${patch.occurrences}x, found ${patch.found}x: ${JSON.stringify(patch.find)}`,
    );
  } else {
    lines.push(`    missing marker: ${JSON.stringify(patch.marker)}`);
  }
  return lines;
}

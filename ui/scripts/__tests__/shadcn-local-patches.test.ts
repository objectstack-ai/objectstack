import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Plain-JS CI helper. Its types are INFERRED from the .mjs source by
// `tsconfig.scripts.json` (`allowJs`), so no `@ts-expect-error` here —
// re-adding one is now itself an error (TS2578). See objectui#3494. (On a
// multi-line import the directive never worked anyway: TS reports the missing
// declaration at the SPECIFIER line, not at the `import {` the comment guards.)
import {
  LOCAL_PATCHES,
  applyLocalPatches,
  verifyLocalPatches,
  patchedComponents,
  describePatchFailure,
} from '../shadcn-local-patches.mjs';
// The licence header `updateComponent` prepends on write. Imported rather than
// re-typed so the round-trip assertion below strips exactly what the sync adds;
// importing the CLI module is safe (it only runs `main()` when it IS the
// process entry point) and `shadcn-sync-fetch-cache.test.ts` already does it.
import { OBJECTUI_HEADER, rewriteRegistryImports } from '../shadcn-sync.js';

/**
 * objectstack#5505 — the Shadcn `Sheet`/`Dialog` primitives shipped a hardcoded
 * English `Close` sr-only span, which (being icon-only buttons) IS their
 * accessible name, so every drawer and modal announced "Close" under zh/ja/es.
 *
 * `packages/components/src/ui/**` is regenerated from the upstream registry, so
 * the fix could not simply be typed into those files — the next
 * `pnpm shadcn:update` would revert it, silently and compilably. The fix is
 * therefore DECLARED in `scripts/shadcn-local-patches.mjs` and re-applied by
 * the sync itself.
 *
 * This file is the enforcement half of that contract, and it is deliberately
 * offline: the registry is not reachable from CI (nor from the sandbox this was
 * written in), so a test that needed the network could not gate anything. Every
 * assertion below is pure string work over a fixture or over the files on disk.
 *
 * It covers four separate regressions:
 *
 *   1. the patch stops being applied to the files we ship  (`describe` #3)
 *   2. the patch engine stops applying it to fresh upstream (`describe` #1)
 *   3. the patch silently no-ops against changed upstream   (`describe` #2)
 *   4. an anchor was never written from upstream at all     (`describe` #4)
 *
 * #4 is the objectui#4976 shape and the youngest of the four: markers present,
 * `verifyLocalPatches` empty, every other assertion green, and an anchor that
 * has never matched a registry response. Only applying the declaration to real
 * registry bytes can see it, which is what the vendored fixtures are for
 * (objectui#4996).
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const uiDir = path.join(repoRoot, 'packages/components/src/ui');

/**
 * The components carrying the i18n close-label patch family.
 *
 * The registry is a general mechanism and now holds an unrelated family too
 * (`sidebar`, objectui#4234), so the close-label assertions below must iterate
 * THIS list and not `patchedComponents()` — the latter would assert one
 * family's ids and marker on every patched primitive. Derived rather than
 * hardcoded so a third `Sheet`-like primitive is picked up automatically.
 */
const closeLabelComponents = patchedComponents().filter((name: string) =>
  LOCAL_PATCHES[name].some((p: { marker: string }) => p.marker === '<CloseSrLabel />'),
);

/**
 * Where the vendored registry fixtures live: one file per patched family,
 * holding the registry's `files[0].content` VERBATIM, exactly as
 * `https://ui.shadcn.com/r/styles/default/<name>.json` serves it — before
 * `rewriteRegistryImports`, so the bytes can be hashed against the provenance
 * recorded below.
 *
 * `.txt`, not `.tsx`, and that is deliberate: this is captured upstream text,
 * not source this repo owns. ESLint targets `**\/*.{ts,tsx}` and would lint
 * these as if we had written them; `tsconfig.scripts.json` compiles
 * `scripts/**\/*.ts`. Neither should have an opinion about upstream's code,
 * and neither can be made to have one about a `.txt`.
 */
const registryFixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures/shadcn-registry',
);

/**
 * @property url       The registry endpoint `shadcn-components.json` syncs from.
 * @property repoPath  Where shadcn-ui/ui checks that same JSON in verbatim.
 * @property headSha   The commit the fixture was captured at.
 * @property sha256    Hash of the captured `files[0].content` bytes.
 * @property roundTrip `true` when patching these bytes reproduces the shipped
 *                     primitive exactly; otherwise the REASON it cannot, which
 *                     is always an undeclared local edit (see below).
 */
interface RegistryFixture {
  url: string;
  repoPath: string;
  headSha: string;
  sha256: string;
  roundTrip: true | string;
}

/**
 * objectui#4996 — provenance for every vendored fixture.
 *
 * ## Why a vendored snapshot rather than a live fetch
 *
 * Verifying an anchor means applying it to bytes upstream actually served, and
 * this repo cannot reach upstream from the place the verification has to run:
 * `ui.shadcn.com` does not resolve from CI or from the sandboxes these tests
 * are written in (measured again for objectui#4996: the registry host times out
 * where `raw.githubusercontent.com` answers 200). A test that fetched would
 * therefore SKIP on every PR — and a gate that skips silently is worse than no
 * gate, because it reports green for a surface nobody read. The bytes are
 * vendored instead, so this suite is deterministic, offline, and has no
 * did-not-run state to confuse with a clean one.
 *
 * ## What a green run here does and does NOT mean
 *
 * It means: **every declared anchor was written from real registry bytes**, the
 * property objectui#4976 turned out to lack and the one that cannot be stated
 * offline any other way. An anchor reverse-engineered from `src/ui/**` matches
 * the local file happily and cannot match these.
 *
 * It does NOT mean upstream still looks like this TODAY. That is a different
 * question, it needs the network, and it already has an owner: the weekly
 * `Check Shadcn Components` workflow runs `pnpm shadcn:check` online against all
 * 46 components, exits non-zero on a patch that no longer re-applies, and —
 * crucially — distinguishes "registry unreachable" from "registry clean" via
 * its three-valued cross-run marker steps (objectui#3586). Upstream drift is
 * that job's reading; anchor provenance is this file's. Neither substitutes for
 * the other, and this suite must never be described as covering drift.
 *
 * ## Refreshing a fixture
 *
 * Re-capture `files[0].content` verbatim from the URL below and update `sha256`
 * (and `headSha`) in the same commit. What a red `sha256` must NEVER mean is
 * "edit the fixture until it agrees again" — that is precisely the hand-trimmed
 * "faithful excerpt" objectui#4976 was made of, and the hash exists to make it
 * impossible to do quietly.
 */
const REGISTRY_FIXTURES: Record<string, RegistryFixture> = {
  'alert-dialog': {
    url: 'https://ui.shadcn.com/r/styles/default/alert-dialog.json',
    repoPath: 'apps/v4/public/r/styles/default/alert-dialog.json',
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '49927179b99719522e455f7326c10d3d324f17fbc4ffd544569e0a94fbb292c7',
    roundTrip: true,
  },
  sheet: {
    url: 'https://ui.shadcn.com/r/styles/default/sheet.json',
    repoPath: 'apps/v4/public/r/styles/default/sheet.json',
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '9051eb9d885a18c0521c63c945480effcfca29282d2a342cb3ce7f9d080c6d38',
    // Promoted to `true` by objectui#6090. It read
    // `'ships the undeclared `hideOverlay` prop'` until then: that edit was
    // documented in `shadcn-components.json` but declared nowhere, so patched
    // upstream came out exactly 3 lines short of the shipped file and equality
    // was genuinely unavailable. Declaring the `hideOverlay` family closed the
    // last gap, and this entry is the measurement — `sheet` now accounts for
    // EVERY way it differs from upstream, which is a strictly stronger gate
    // than the pinned-inequality branch it used to take.
    roundTrip: true,
  },
  dialog: {
    url: 'https://ui.shadcn.com/r/styles/default/dialog.json',
    repoPath: 'apps/v4/public/r/styles/default/dialog.json',
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '60d5246653c714fc12a67743ee5951331ecd2548cdaef9a599922bcb14da26db',
    roundTrip: true,
  },
  sidebar: {
    url: 'https://ui.shadcn.com/r/styles/default/sidebar.json',
    repoPath: 'apps/v4/public/r/styles/default/sidebar.json',
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: 'ad7f3674de583ed57c87413b8434d3428d82f554b7ad3e590df329ed55830bb7',
    // The expensive fixture the issue flagged (774 lines) — taken in full
    // anyway, because a trimmed one could not be hashed against its source and
    // an unhashed excerpt is the objectui#4976 defect wearing a fixture's
    // clothes. It is static text read once per run; the cost is bytes on disk,
    // not time.
    //
    // `sidebar.tsx` carries three systematic undeclared local edits documented
    // in `shadcn-components.json` — the Tailwind v4 `[--var]` → `(--var)`
    // migration (load-bearing: the v3 spelling compiles to invalid CSS on
    // Tailwind 4.x), `theme(spacing.4)` → `1rem`, and an unconditional
    // `data-collapsible` — so byte-equality is not available here either.
    roundTrip: 'ships three undeclared systematic local edits (shadcn-components.json)',
  },
  slider: {
    url: 'https://ui.shadcn.com/r/styles/default/slider.json',
    repoPath: 'apps/v4/public/r/styles/default/slider.json',
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '48bd0ba32cc7f341ecca995374be73111da2f761694cfcf91dbf8d4d9e632c06',
    roundTrip: true,
  },
  calendar: {
    url: 'https://ui.shadcn.com/r/styles/default/calendar.json',
    repoPath: 'apps/v4/public/r/styles/default/calendar.json',
    // Captured for objectui#10722 at the same commit as the four above, from
    // `raw.githubusercontent.com` (the registry host does not resolve here).
    // The same capture reproduces `slider`'s recorded sha256 byte for byte.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '745a6c30a70681c3ae88cb1421317ec5d06d02202e615f12db700e1776311148',
    // `calendar.tsx` carries undeclared local edits: the Tailwind v4
    // `[--cell-size]` → `(--cell-size)` migration documented in
    // `shadcn-components.json`, and no `month_grid` class entry.
    roundTrip: 'ships undeclared local edits (the Tailwind v4 `(--cell-size)` spelling, no `month_grid` entry)',
  },
  'dropdown-menu': {
    url: 'https://ui.shadcn.com/r/styles/default/dropdown-menu.json',
    repoPath: 'apps/v4/public/r/styles/default/dropdown-menu.json',
    // Captured for objectstack#29215 at the same commit as the families above,
    // from `raw.githubusercontent.com`; the same capture reproduces `dialog`'s
    // recorded sha256 byte for byte.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: 'd735ab9c4f2d438ef0ebb20954fd22a04d86d40c83ca61aa4f706a5628b7d592',
    // `dropdown-menu.tsx` carries the undeclared Tailwind v4
    // `origin-[--radix-…]` → `origin-(--radix-…)` migration documented in
    // `shadcn-components.json`, on both content elements.
    roundTrip: 'ships the undeclared Tailwind v4 `origin-(--radix-…)` spelling (shadcn-components.json)',
  },
  tabs: {
    url: 'https://ui.shadcn.com/r/styles/default/tabs.json',
    repoPath: 'apps/v4/public/r/styles/default/tabs.json',
    // Captured for objectstack#29215, as `dropdown-menu` above.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '0a16955983c96c27e2a315ac3c930f624ff28f41a2815aa17151aa3bc574ebba',
    roundTrip: true,
  },
  badge: {
    url: 'https://ui.shadcn.com/r/styles/default/badge.json',
    repoPath: 'apps/v4/public/r/styles/default/badge.json',
    // Captured for objectstack#36047 at the same commit as the families above,
    // from `raw.githubusercontent.com`.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: 'db977d821af56ae3fb7952182d9c0a076a10c75c38bc2d2b000827e720423d32',
    // `badge.tsx` carries the undeclared `whitespace-nowrap` edit and its
    // comment (objectui#2762), so byte-equality is not available.
    roundTrip: 'ships the undeclared `whitespace-nowrap` edit and its comment (objectui#2762)',
  },
  checkbox: {
    url: 'https://ui.shadcn.com/r/styles/default/checkbox.json',
    repoPath: 'apps/v4/public/r/styles/default/checkbox.json',
    // Captured for objectstack#40006 at the same commit as the families above,
    // from `raw.githubusercontent.com`; the same capture reproduces `dialog`'s
    // recorded sha256 byte for byte.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '5871e0fcea1a35aa9be9a11fc469184cbb8346b1d4bd7703bb720d436c91b744',
    roundTrip: true,
  },
  drawer: {
    url: 'https://ui.shadcn.com/r/styles/default/drawer.json',
    repoPath: 'apps/v4/public/r/styles/default/drawer.json',
    // Captured for objectstack#40006, as `checkbox` above.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '774316527ddc577fc54012a0c898ebcf7cf8f11152126e550828b53004a5b70c',
    roundTrip: true,
  },
  popover: {
    url: 'https://ui.shadcn.com/r/styles/default/popover.json',
    repoPath: 'apps/v4/public/r/styles/default/popover.json',
    // Captured for objectstack#40006, as `checkbox` above.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '2c2df5b95da92b31cb5fd9f9963617a6f5acb1d14217ba91297860dd0e7e673e',
    roundTrip: 'ships the undeclared Tailwind v4 `origin-(--radix-…)` spelling (shadcn-components.json)',
  },
  'hover-card': {
    url: 'https://ui.shadcn.com/r/styles/default/hover-card.json',
    repoPath: 'apps/v4/public/r/styles/default/hover-card.json',
    // Captured for objectstack#40006, as `checkbox` above.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: 'dcb793b8b1202b1634d791a993acadca0cfc3043a93b98c91a627fbff794f384',
    roundTrip: 'ships the undeclared Tailwind v4 `origin-(--radix-…)` spelling (shadcn-components.json)',
  },
  select: {
    url: 'https://ui.shadcn.com/r/styles/default/select.json',
    repoPath: 'apps/v4/public/r/styles/default/select.json',
    // Captured for objectstack#40006, as `checkbox` above.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '79888d8afa95a5eb89cf0395e3e5a64d9c30264ea802d2bf3f6e52d8850d6304',
    roundTrip: 'ships undeclared local edits (the Tailwind v4 `(--radix-…)` spelling, the guarded Root wrapper; shadcn-components.json)',
  },
  'context-menu': {
    url: 'https://ui.shadcn.com/r/styles/default/context-menu.json',
    repoPath: 'apps/v4/public/r/styles/default/context-menu.json',
    // Captured for objectstack#40006, as `checkbox` above.
    headSha: '8a7701ec27eb9cb8e0377db769fbe6d744113c52',
    sha256: '6d27eda2a6e3e6ca4c87854532d35601a2bc843099ba174bda00ed7134d31eda',
    roundTrip: 'ships the undeclared Tailwind v4 `origin-(--radix-…)` spelling (shadcn-components.json)',
  },
};

/** The captured registry bytes for `name`, exactly as served (pre-rewrite). */
function readRegistryFixture(name: string): Buffer {
  return fs.readFileSync(path.join(registryFixturesDir, `${name}.registry.txt`));
}

/**
 * The captured bytes after `rewriteRegistryImports` — i.e. the exact input the
 * patch engine sees during `--update`.
 *
 * The rewrite is IMPORTED from the sync rather than re-typed here for the same
 * reason `OBJECTUI_HEADER` is: a second copy of the transform could drift, and a
 * drifted copy would make these fixtures agree with this test while disagreeing
 * with what `pnpm shadcn:update` actually writes.
 */
function upstreamFor(name: string): string {
  return rewriteRegistryImports(readRegistryFixture(name).toString('utf-8'));
}

/**
 * Reads logical insets back as the physical ones they compute to in a
 * left-to-right document (`start` is `left`, `end` is `right`), for the
 * sidebar families written in logical spelling (objectstack#37914).
 */
function ltrPhysical(classes: string): string {
  return classes
    .replace(/(^|[\s":-])start-/g, '$1left-')
    .replace(/(^|[\s":-])end-/g, '$1right-')
    .replace(/(^|[\s":])border-e(?=[\s"])/g, '$1border-r')
    .replace(/(^|[\s":])border-s(?=[\s"])/g, '$1border-l');
}

/** Registry bytes for `dialog`, the i18n close-label family's worked example. */
const UPSTREAM_DIALOG = upstreamFor('dialog');

/** Registry bytes for `slider`, the family objectui#4976 was found in. */
const UPSTREAM_SLIDER = upstreamFor('slider');

describe('shadcn local patches — application to fresh upstream (objectstack#5505)', () => {
  /**
   * Scoped to the close-label family's own `issue`, NOT to every patch declared
   * for the primitive. `sheet` carries a second family since objectui#6090
   * (`hideOverlay`), so a whole-list equality here would assert that no
   * primitive may ever carry more than one — the same over-reach the
   * `closeLabelComponents` derivation above exists to avoid. Order within the
   * family still matters and is still asserted: the import must land before the
   * label swap.
   */
  it.each(closeLabelComponents)('%s declares the i18n close patch', (name: string) => {
    const ids = LOCAL_PATCHES[name]
      .filter((p: { issue: string }) => p.issue === 'objectstack#5505')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual([`${name}-i18n-close-import`, `${name}-i18n-close-label`]);
  });

  /**
   * The fourth family: sheet's `hideOverlay` prop (objectui#6090).
   *
   * All three halves are listed because dropping any one of them leaves a state
   * that still compiles: without the prop declaration external consumers lose
   * the API, without the destructure the value leaks to the DOM as
   * `hideoverlay="true"` and the conditional reads `undefined`, and without the
   * conditional the prop is accepted and silently ignored.
   */
  it('sheet declares the hideOverlay patches', () => {
    const ids = LOCAL_PATCHES.sheet
      .filter((p: { issue: string }) => p.issue === 'objectui#6090')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual([
      'sheet-hide-overlay-prop',
      'sheet-hide-overlay-destructure',
      'sheet-hide-overlay-conditional',
    ]);
  });

  /** The other declared family: the sidebar collapse-persistence patch. */
  it('sidebar declares the cookie-read patch', () => {
    const ids = LOCAL_PATCHES.sidebar
      .filter((p: { issue: string }) => p.issue === 'objectui#4234')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual(['sidebar-cookie-read-import', 'sidebar-cookie-read-initial-state']);
  });

  /**
   * The sixth family: the sidebar's non-throwing context read (objectui#10859,
   * batch 8 phase 2d). Both halves are listed because the reader alone compiles
   * and is unreachable — the SDUI `sidebar` registration imports the EXPORTED
   * name, so without the export it fails to build, and without the reader the
   * export names nothing.
   */
  it('sidebar declares the optional-context patches', () => {
    const ids = LOCAL_PATCHES.sidebar
      .filter((p: { issue: string }) => p.issue === 'objectui#10859')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual(['sidebar-optional-context-reader', 'sidebar-optional-context-export']);
  });

  /**
   * The seventh family: the sidebar's offcanvas rules qualified by the collapsed
   * state (objectui#11464). One patch per upstream line, and every one is
   * listed: each line drops a different part of the expanded sidebar off its
   * place on its own (the gap, the left panel, the right panel, the rail), and
   * dropping any one of them still compiles. Chromium reads the geometry in
   * `e2e/sidebar-offcanvas-geometry.spec.ts`.
   */
  it('sidebar declares the offcanvas state-qualifier patches', () => {
    const family = LOCAL_PATCHES.sidebar.filter((p: { issue: string }) => p.issue === 'objectui#11464');
    expect(family.map((p: { id: string }) => p.id)).toEqual([
      'sidebar-offcanvas-gap-collapsed-only',
      'sidebar-offcanvas-left-offset-collapsed-only',
      'sidebar-offcanvas-right-offset-collapsed-only',
      'sidebar-offcanvas-rail-collapsed-only',
      'sidebar-offcanvas-rail-left-edge-collapsed-only',
      'sidebar-offcanvas-rail-right-edge-collapsed-only',
    ]);
    for (const p of family as Array<{ id: string; find: string; replace: string; marker: string }>) {
      // The marker is the whole patched string, so the shipped file has to
      // carry the payload byte for byte, not merely a fragment of it.
      expect(p.marker, p.id).toBe(p.replace);
      // Each patch only ADDS the collapsed-state qualifier: with it removed,
      // and the logical insets read back as the physical ones they compute to
      // in a left-to-right document (objectstack#37914), the replacement is
      // the upstream anchor again.
      expect(
        ltrPhysical(p.replace.replaceAll('group-data-[state=collapsed]:', '').replace('[data-state=collapsed]', '')),
        p.id,
      ).toBe(p.find);
    }
  });

  /**
   * The logical-inset family (objectstack#37914): with the offcanvas family's
   * offsets, every physical inset the desktop panel and the rail carry upstream
   * reads as the document's start or end, so a right-to-left document draws
   * the panel on the right beside the gap instead of over the page. Read back
   * through the left-to-right mapping, each replacement keeps upstream's
   * classes, and the only classes it adds are `rtl:` mirrors.
   */
  it('sidebar declares the logical-inset patches', () => {
    const family = LOCAL_PATCHES.sidebar.filter((p: { issue: string }) => p.issue === 'objectstack#37914');
    expect(family.map((p: { id: string }) => p.id)).toEqual([
      'sidebar-logical-divider',
      'sidebar-logical-rail',
      'sidebar-logical-rail-cursor',
      'sidebar-logical-rail-cursor-collapsed',
    ]);
    for (const p of family as Array<{ id: string; find: string; replace: string; marker: string }>) {
      expect(p.marker, p.id).toBe(p.replace);
      const tokens = (classes: string) => classes.replace(/^"|",$/g, '').split(/\s+/);
      const kept = tokens(ltrPhysical(p.replace)).filter((c) => !c.startsWith('rtl:'));
      expect(kept, p.id).toEqual(tokens(p.find));
    }
    // No physical inset is left on the desktop panel or the rail.
    const shipped = fs.readFileSync(path.join(uiDir, 'sidebar.tsx'), 'utf-8');
    const desktop = shipped.slice(shipped.indexOf('This is what handles the sidebar gap on desktop'), shipped.indexOf('SidebarRail.displayName'));
    expect(desktop.match(/(?<![\w-])-?(?:left|right)-(?:0|1\/2|2|4|full|\[)|border-[lr](?![\w-])/g) ?? []).toEqual([]);
  });

  /**
   * The rows inside the sidebar (objectstack#44676): each patch only gives a
   * side its logical name, or mirrors a shift with `rtl:`, so a left-to-right
   * document draws what upstream draws.
   */
  it('sidebar declares the reading-side patches', () => {
    const family = LOCAL_PATCHES.sidebar.filter((p: { issue: string }) => p.issue === 'objectstack#44676');
    expect(family).toHaveLength(8);
    const physical = (classes: string) =>
      classes
        .replace(/ rtl:\S+/g, '')
        .replace(/\btext-start\b/g, 'text-left')
        .replace(/\bborder-s\b/g, 'border-l')
        .replace(/\bend-(?=\d)/g, 'right-')
        .replace(/\bms-/g, 'ml-')
        .replace(/\bpe-/g, 'pr-');
    for (const p of family as Array<{ id: string; find: string; replace: string }>) {
      expect(physical(p.replace), p.id).toBe(p.find);
    }
    // Nothing in the file names a physical side of a row, a sub-menu or the page's gap.
    const shipped = fs.readFileSync(path.join(uiDir, 'sidebar.tsx'), 'utf-8');
    expect(shipped.match(/(?<![\w-])(?:text-(?:left|right)|[mp][lr]-[\d.]+|border-[lr]|(?:left|right)-\d[\d./]*)(?![\w-])/g) ?? []).toEqual([]);
  });

  /**
   * Sheets open from the reader's side (objectstack#45420). A left-to-right
   * document draws what upstream draws, and right to left the slide is mirrored.
   */
  it('sheet declares the reading-side patches', () => {
    const family = LOCAL_PATCHES.sheet.filter((p: { issue: string }) => p.issue === 'objectstack#45420') as Array<{
      id: string;
      find: string;
      replace: string;
    }>;
    expect(family.map((p) => p.id)).toEqual(['sheet-reading-side-left', 'sheet-reading-side-right']);
    const physical = (classes: string) =>
      classes
        .replace(/ rtl:\S+/g, '')
        .replace(/\bstart-0/g, 'left-0')
        .replace(/\bend-0/g, 'right-0')
        .replace(/\bborder-e\b/g, 'border-r')
        .replace(/\bborder-s\b/g, 'border-l');
    const slides = (classes: string) => classes.match(/(?<![\w:-])data-\[state=\w+\]:slide-\S+/g);
    for (const p of family) {
      expect(physical(p.replace), p.id).toBe(p.find);
      const mirrored = (p.replace.match(/rtl:\S+/g) ?? []).map((c) => c.slice('rtl:'.length));
      expect(mirrored, p.id).toEqual(
        slides(p.find)!.map((c) => (c.endsWith('left') ? c.replace(/left$/, 'right') : c.replace(/right$/, 'left'))),
      );
    }
  });

  /**
   * The eighth family: the provider's own cookie name (objectstack#36899), so
   * Studio's left menu keeps its collapse state apart from the app sidebar's.
   * The four halves are listed because any one alone leaves the read and the
   * write naming different cookies, or a name nothing declares.
   */
  it('sidebar declares the cookie-name patches', () => {
    const ids = LOCAL_PATCHES.sidebar
      .filter((p: { issue: string }) => p.issue === 'objectstack#36899')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual([
      'sidebar-cookie-name-prop',
      'sidebar-cookie-name-destructure',
      'sidebar-cookie-name-write',
      'sidebar-cookie-name-write-deps',
    ]);
  });

  /**
   * The ninth family: the phone drawer's accessible name (objectstack#37018).
   * All three halves are listed because the title swap without the import
   * leaves an unresolved component, and the description drop without
   * `aria-describedby={undefined}` makes Radix warn on every open.
   */
  it('sidebar declares the drawer-label patches', () => {
    const ids = LOCAL_PATCHES.sidebar
      .filter((p: { issue: string }) => p.issue === 'objectstack#37018')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual([
      'sidebar-drawer-label-import',
      'sidebar-drawer-label-no-description',
      'sidebar-drawer-label-title',
    ]);
  });

  it('sidebar declares no patch outside those seven families', () => {
    const issues = [...new Set(LOCAL_PATCHES.sidebar.map((p: { issue: string }) => p.issue))].sort();
    expect(issues).toEqual([
      'objectstack#36899',
      'objectstack#37018',
      'objectstack#37914',
      'objectstack#44676',
      'objectui#10859',
      'objectui#11464',
      'objectui#4234',
    ]);
  });

  /**
   * The third family: the slider thumb pass-through (objectui#3318).
   *
   * The root half is listed here on purpose. It is easy to read
   * `slider-thumb-root-split` as bookkeeping next to the delivery patch and
   * drop it, and the result compiles and renders: the object is simply
   * String()-ed onto the wrapper as `thumbprops="[object Object]"`, and the id
   * it also leaves behind gives the row two elements answering to one id.
   */
  it('slider declares the thumb pass-through patches', () => {
    const ids = LOCAL_PATCHES.slider.map((p: { id: string }) => p.id);
    expect(ids).toEqual([
      'slider-thumb-import',
      'slider-thumb-props-type',
      'slider-thumb-root-split',
      'slider-thumb-aria-delivery',
    ]);
  });

  /**
   * The fifth family: the calendar display locale (objectui#10722), and the
   * `localeTag` input that lets a caller name its own tag (objectui#10747).
   * Every patch is listed because the import alone compiles and changes
   * nothing, and neither the input nor the default compiles without the others.
   * The last four give a side its logical name (objectstack#44676).
   */
  it('calendar declares the display-locale and reading-side patches', () => {
    const ids = LOCAL_PATCHES.calendar.map((p: { id: string }) => p.id);
    expect(ids).toEqual([
      'calendar-display-locale-import',
      'calendar-locale-tag-input',
      'calendar-display-locale-default',
      'calendar-reading-side-caption-control',
      'calendar-reading-side-week-ends',
      'calendar-reading-side-range-start',
      'calendar-reading-side-range-end',
    ]);
  });

  /**
   * The sixth family: the dialog Close's phone touch target (objectstack#29107).
   * One patch; the classes are `max-sm:` scoped, so the desktop button keeps
   * upstream's class list untouched.
   */
  it('dialog declares the phone close touch-target patch', () => {
    const ids = LOCAL_PATCHES.dialog
      .filter((p: { issue: string }) => p.issue === 'objectstack#29107')
      .map((p: { id: string }) => p.id);
    expect(ids).toEqual(['dialog-phone-close-touch-target']);
  });

  it('gives the upstream dialog Close a 44 px phone box and leaves its desktop classes alone', () => {
    const result = applyLocalPatches('dialog', UPSTREAM_DIALOG);
    expect(result.failed).toEqual([]);

    const closeTag = (src: string) => {
      const m = src.match(/<DialogPrimitive\.Close className="([^"]*)">/);
      expect(m, 'no DialogPrimitive.Close class list found').not.toBeNull();
      return m![1].split(/\s+/).filter(Boolean);
    };
    const before = closeTag(UPSTREAM_DIALOG);
    const after = closeTag(result.content);

    for (const c of [
      'max-sm:size-11',
      'max-sm:flex',
      'max-sm:items-center',
      'max-sm:justify-center',
      'max-sm:end-1',
      'max-sm:top-1',
    ]) {
      expect(after).toContain(c);
    }
    // Every added class is phone-scoped; the rest is upstream, token for token,
    // with the right corner written as the end of the line (objectstack#43896).
    expect(before).toContain('right-4');
    expect(after.filter((c) => !c.startsWith('max-sm:'))).toEqual(
      before.map((c) => (c === 'right-4' ? 'end-4' : c)),
    );
    // The glyph keeps its 16 px size.
    expect(result.content).toContain('<X className="h-4 w-4" />');
  });

  it('refuses when upstream moves the dialog Close off its corner placement', () => {
    // The anchor names the Close's opening class list. If upstream re-places
    // the button, the phone box would be computed against a corner that no
    // longer exists, so the family must refuse rather than land somewhere new.
    const moved = UPSTREAM_DIALOG.replace(
      '<DialogPrimitive.Close className="absolute right-4 top-4 ',
      '<DialogPrimitive.Close className="absolute right-3 top-3 ',
    );
    expect(moved).not.toBe(UPSTREAM_DIALOG);

    const result = applyLocalPatches('dialog', moved);

    expect(result.failed.map((p: { id: string }) => p.id)).toEqual([
      'dialog-phone-close-touch-target',
    ]);
    expect(result.failed[0].found).toBe(0);
    // The close-label family (2), the header's text start (1, objectstack#43896)
    // and the dialog surface family (3, objectstack#35980) are independent of
    // the Close's class list and still land.
    expect(result.applied).toHaveLength(6);
    expect(result.content).not.toContain('max-sm:size-11');
  });

  it('applies the slider family to fresh upstream, and is idempotent', () => {
    const once = applyLocalPatches('slider', UPSTREAM_SLIDER);

    expect(once.failed).toEqual([]);
    expect(once.applied).toHaveLength(4);
    expect(verifyLocalPatches('slider', once.content)).toEqual([]);
    // The thumb takes the routed props and the wrapper does not take the raw
    // `props` object any more — the two halves that must land together.
    expect(once.content).toContain('{...splitSliderThumbProps(props).thumb}');
    expect(once.content).toContain('{...splitSliderThumbProps(props).root}');

    const twice = applyLocalPatches('slider', once.content);
    expect(twice.applied).toEqual([]);
    expect(twice.content).toBe(once.content);
  });

  /**
   * The assertion that would have caught objectui#4976 on the day it landed.
   *
   * Patching real registry bytes must reproduce the primitive we ship, byte for
   * byte. Anything weaker is a claim nobody can check: an anchor invented from
   * the local file matches the local file quite happily, and a hand-trimmed
   * "faithful excerpt" of upstream can be wrong about the very line a patch
   * targets without one assertion noticing. Equality can only hold if every
   * anchor in the family was written from registry bytes — which is exactly the
   * property the declaration needs and cannot otherwise state offline.
   *
   * When this goes red, the question is which side moved. Upstream drifting is
   * the expected cause: re-target the patch against the new bytes, refresh this
   * fixture from the registry, and if the incoming shape is an improvement take
   * it into `src/ui/slider.tsx` too. What red must never mean is "trim the
   * fixture until it agrees again".
   */
  it('regenerates the shipped slider.tsx byte for byte from registry bytes', () => {
    const patched = applyLocalPatches('slider', UPSTREAM_SLIDER);
    const shipped = fs.readFileSync(path.join(uiDir, 'slider.tsx'), 'utf-8');

    expect(patched.failed).toEqual([]);
    // The header is added on write, downstream of the patch engine, so it is
    // stripped here rather than baked into the fixture.
    expect(patched.content).toBe(shipped.replace(OBJECTUI_HEADER, ''));
  });

  it('refuses when upstream restyles the thumb', () => {
    // The realistic churn: shadcn tweaks the thumb's class list. The anchor
    // names that list verbatim, so a tweak takes the anchor with it. Loud is
    // the correct outcome — the operator has to re-target, and pick up the new
    // classes while doing so — but it must be loud about the DELIVERY patch
    // only, not smear across the family.
    const restyled = UPSTREAM_SLIDER.replace('block h-5 w-5', 'block size-4');
    expect(restyled).not.toBe(UPSTREAM_SLIDER);

    const result = applyLocalPatches('slider', restyled);

    expect(result.failed.map((p: { id: string }) => p.id)).toEqual([
      'slider-thumb-aria-delivery',
    ]);
    expect(result.failed[0].found).toBe(0);
    // The other three anchors are independent of the class list and still land.
    expect(result.applied).toHaveLength(3);
    // And the delivery payload is NOT in the content: a caller that ignored
    // `failed` would ship an unreachable thumb again.
    expect(result.content).not.toContain('splitSliderThumbProps(props).thumb');
  });

  it('refuses when upstream drops the thumb element altogether', () => {
    // The structural case: no thumb to deliver to. Radix would still render one
    // internally, so this compiles and renders — the patch must refuse rather
    // than let a sync quietly ship a slider nothing can address.
    const withoutThumb = UPSTREAM_SLIDER.replace(/^ {4}<SliderPrimitive\.Thumb .*\n/m, '');
    // Guard the mutation itself: a pattern that silently matched nothing would
    // leave the assertions below testing unmodified upstream.
    expect(withoutThumb).not.toContain('SliderPrimitive.Thumb');

    const result = applyLocalPatches('slider', withoutThumb);

    expect(result.failed.map((p: { id: string }) => p.id)).toEqual([
      'slider-thumb-aria-delivery',
    ]);
    expect(result.failed[0].found).toBe(0);
  });

  it('turns an unpatched upstream file into the translated form', () => {
    const result = applyLocalPatches('dialog', UPSTREAM_DIALOG);

    expect(result.failed).toEqual([]);
    // Scoped to the close-label family: dialog carries a second family since
    // objectstack#29107 (the phone close touch target), asserted on its own.
    expect(
      result.applied.filter((p: { issue: string }) => p.issue === 'objectstack#5505'),
    ).toHaveLength(2);
    // The English literal is GONE — this is the actual user-visible defect.
    expect(result.content).not.toContain('<span className="sr-only">Close</span>');
    expect(result.content).toContain('<CloseSrLabel />');
    expect(result.content).toContain('import { CloseSrLabel } from "../lib/close-label"');
    // The anchor line itself survives; the import is added beside it.
    expect(result.content).toContain('import { cn } from "../lib/utils"');
  });

  it('is idempotent — re-running over already-patched content changes nothing', () => {
    const once = applyLocalPatches('dialog', UPSTREAM_DIALOG);
    const twice = applyLocalPatches('dialog', once.content);

    expect(twice.content).toBe(once.content);
    expect(twice.applied).toEqual([]);
    expect(twice.already).toHaveLength(LOCAL_PATCHES.dialog.length);
    expect(twice.failed).toEqual([]);
  });

  it('leaves components with no declared patches untouched', () => {
    const input = 'const Button = () => null\n';
    const result = applyLocalPatches('button', input);

    expect(result.content).toBe(input);
    expect(result.applied).toEqual([]);
    expect(result.failed).toEqual([]);
  });
});

describe('shadcn local patches — loud failure when upstream moves (objectstack#5505)', () => {
  it('refuses (does not silently no-op) when the label anchor is gone', () => {
    // A plausible future upstream: the close button keeps its shape but the
    // label text changes. The old anchor no longer matches.
    const moved = UPSTREAM_DIALOG.replace(
      '<span className="sr-only">Close</span>',
      '<span className="sr-only">Close dialog</span>',
    );

    const result = applyLocalPatches('dialog', moved);

    expect(result.failed.map((p: { id: string }) => p.id)).toEqual(['dialog-i18n-close-label']);
    expect(result.failed[0].found).toBe(0);
    // Critically: the content is NOT silently returned as "fine". A caller that
    // ignored `failed` would ship an untranslated primitive again.
    expect(result.content).not.toContain('<CloseSrLabel />');
  });

  it('refuses when the import anchor is gone', () => {
    const moved = UPSTREAM_DIALOG.replace(
      'import { cn } from "../lib/utils"',
      'import { cn, cva } from "../lib/utils"',
    );

    const result = applyLocalPatches('dialog', moved);

    expect(result.failed.map((p: { id: string }) => p.id)).toEqual(['dialog-i18n-close-import']);
  });

  it('refuses when the anchor became AMBIGUOUS rather than absent', () => {
    // Two close buttons upstream: patching "the" span is no longer well
    // defined, so guessing is worse than stopping. `occurrences` pins this.
    const doubled = UPSTREAM_DIALOG.replace(
      '<span className="sr-only">Close</span>',
      '<span className="sr-only">Close</span>\n      <span className="sr-only">Close</span>',
    );

    const result = applyLocalPatches('dialog', doubled);

    expect(result.failed.map((p: { id: string }) => p.id)).toEqual(['dialog-i18n-close-label']);
    expect(result.failed[0].found).toBe(2);
  });

  it('explains a failure with id, issue and reason — not just "changed"', () => {
    const moved = UPSTREAM_DIALOG.replace('<span className="sr-only">Close</span>', '');
    const [failure] = applyLocalPatches('dialog', moved).failed;

    const text = describePatchFailure('dialog', failure).join('\n');

    expect(text).toContain('dialog-i18n-close-label');
    expect(text).toContain('objectstack#5505');
    expect(text).toContain('accessible name');
  });
});

describe('shipped primitives still carry every declared patch (objectstack#5505)', () => {
  /**
   * The PR gate. If a future forced sync, hand edit or bad merge drops the
   * patch from the files we actually ship, this goes red — offline, on every
   * PR, without needing anyone to run `pnpm shadcn:check` against the network.
   */
  it.each(patchedComponents())('%s.tsx carries its declared patches', (name: string) => {
    const content = fs.readFileSync(path.join(uiDir, `${name}.tsx`), 'utf-8');

    const missing = verifyLocalPatches(name, content);
    expect(
      missing.map((p: { id: string }) => p.id),
      `${name}.tsx lost declared patch(es); re-apply with: node scripts/shadcn-sync.js --update ${name}`,
    ).toEqual([]);
  });

  /**
   * The negative assertion the issue asked for, at the source level: the
   * English literal must not be back in the file under any spelling of the
   * span. Rendering-level negatives live in
   * `packages/components/src/__tests__/sheet-dialog-close-i18n.test.tsx`.
   *
   * Scoped to `closeLabelComponents` (see the top of this file), NOT to
   * `patchedComponents()`: "contains `<CloseSrLabel />`" is simply false for
   * the unrelated `sidebar` family.
   */
  it.each(closeLabelComponents)('%s.tsx has no hardcoded English close label', (name: string) => {
    const content = fs.readFileSync(path.join(uiDir, `${name}.tsx`), 'utf-8');

    expect(content).not.toMatch(/<span className="sr-only">\s*Close\s*<\/span>/);
    expect(content).toContain('<CloseSrLabel />');
  });

  /** The derivation above must never silently select nothing. */
  it('still covers the close-label primitives', () => {
    expect(closeLabelComponents).toEqual(['sheet', 'dialog']);
  });
});

/**
 * objectstack#29215 — menu rows and tabs reach a 44 px touch target on a phone.
 *
 * Both families add one `max-sm:` class per class string and nothing else, so
 * from `sm` up every string is upstream's, token for token. The assertions
 * below read every double-quoted class string of the patched upstream file and
 * compare it with the same string before patching, in order.
 */
describe('phone touch targets on menu rows and tabs (objectstack#29215)', () => {
  /** Every double-quoted string that looks like a class list, in file order. */
  const classStrings = (src: string) =>
    [...src.matchAll(/"([^"\n]*\s[^"\n]*)"/g)].map((m) => m[1].split(/\s+/).filter(Boolean));

  const UPSTREAM_DROPDOWN_MENU = upstreamFor('dropdown-menu');
  const UPSTREAM_TABS = upstreamFor('tabs');

  it('dropdown-menu declares the row-start, row, label weight, overlay shadow and row-end patches', () => {
    expect(LOCAL_PATCHES['dropdown-menu'].map((p: { id: string }) => p.id)).toEqual([
      'dropdown-menu-marked-row-start-padding',
      'dropdown-menu-mark-row-start',
      'dropdown-menu-inset-row-start',
      'dropdown-menu-sub-trigger-phone-touch-target',
      'dropdown-menu-item-phone-touch-target',
      'dropdown-menu-choice-item-phone-touch-target',
      'dropdown-menu-label-medium-weight',
      'dropdown-menu-sub-content-overlay-shadow',
      'dropdown-menu-content-overlay-shadow',
      'dropdown-menu-sub-trigger-arrow-direction',
      'dropdown-menu-shortcut-row-end',
    ]);
  });

  it('tabs declares the list and trigger patches', () => {
    expect(LOCAL_PATCHES.tabs.map((p: { id: string }) => p.id)).toEqual([
      'tabs-list-phone-auto-height',
      'tabs-trigger-phone-touch-target',
    ]);
  });

  it.each([
    ['dropdown-menu', () => UPSTREAM_DROPDOWN_MENU, { 'max-sm:min-h-11': 4 }],
    ['tabs', () => UPSTREAM_TABS, { 'max-sm:min-h-11': 1, 'max-sm:h-auto': 1 }],
  ] as const)(
    '%s: adds only phone-scoped classes; from sm up every class list is upstream',
    (name, upstream, wanted) => {
      const result = applyLocalPatches(name, upstream());
      expect(result.failed).toEqual([]);

      // The desktop classes a dropdown-menu patch changes are the menu label's
      // weight (`dropdown-menu-label-medium-weight`, pinned on its own below),
      // the two content surfaces' elevation (objectstack#40006, pinned in its
      // own suite) and the row's two ends (objectstack#43897, objectstack#44164,
      // pinned in their own suite).
      const before = classStrings(
        upstream()
          .replace('"px-2 py-1.5 text-sm font-semibold",', '"px-2 py-1.5 text-sm font-medium",')
          .replace(/p-1 text-popover-foreground shadow-(md|lg) /g, 'p-1 text-popover-foreground shadow-overlay ')
          .replace('<ChevronRight className="ml-auto" />', '<ChevronRight className="ms-auto rtl:rotate-180" />')
          .replace('"ml-auto text-xs tracking-widest', '"ms-auto text-xs tracking-widest')
          .replaceAll('pl-8 pr-2 text-sm', 'ps-8 pe-2 text-sm')
          .replaceAll('"absolute left-2 flex', '"absolute start-2 flex'),
      );
      const after = classStrings(result.content);
      expect(after).toHaveLength(before.length);
      after.forEach((tokens, i) => {
        expect(tokens.filter((c) => !c.startsWith('max-sm:'))).toEqual(before[i]);
      });

      const added = after.flat().filter((c) => c.startsWith('max-sm:'));
      const counts = Object.fromEntries([...new Set(added)].map((c) => [c, added.filter((a) => a === c).length]));
      expect(counts).toEqual(wanted);
    },
  );

  it('puts the 44 px floor on every dropdown-menu row and on nothing else', () => {
    const { content } = applyLocalPatches('dropdown-menu', UPSTREAM_DROPDOWN_MENU);
    const rowOf = (component: string) => {
      const start = content.indexOf(`const ${component} = `);
      expect(start, `${component} not found`).toBeGreaterThan(-1);
      return content.slice(start, content.indexOf('displayName', start));
    };

    for (const row of [
      'DropdownMenuSubTrigger',
      'DropdownMenuItem',
      'DropdownMenuCheckboxItem',
      'DropdownMenuRadioItem',
    ]) {
      expect(rowOf(row), row).toContain('py-1.5 max-sm:min-h-11');
    }
    // A label is not a control; the containers and separator are not rows.
    for (const other of [
      'DropdownMenuLabel',
      'DropdownMenuContent',
      'DropdownMenuSubContent',
      'DropdownMenuSeparator',
    ]) {
      expect(rowOf(other), other).not.toContain('max-sm:');
    }
  });

  it('sets the dropdown-menu label to weight 500 and changes nothing else about it (objectstack#36047)', () => {
    const result = applyLocalPatches('dropdown-menu', UPSTREAM_DROPDOWN_MENU);
    expect(result.failed).toEqual([]);
    const label = result.content.slice(
      result.content.indexOf('const DropdownMenuLabel = '),
      result.content.indexOf('displayName', result.content.indexOf('const DropdownMenuLabel = ')),
    );
    expect(label).toContain('"px-2 py-1.5 text-sm font-medium",');
    expect(label).not.toContain('font-semibold');
    expect(UPSTREAM_DROPDOWN_MENU).toContain('"px-2 py-1.5 text-sm font-semibold",');
  });

  it('gives the tab trigger the floor and lets the list grow with it on a phone', () => {
    const { content } = applyLocalPatches('tabs', UPSTREAM_TABS);

    expect(content).toContain('px-3 py-1.5 max-sm:min-h-11 text-sm font-medium');
    // The list keeps its desktop `h-10` and opens with it, so readers that find
    // the string by its opening (`e2e/approvals-inbox-phone.spec.ts`) still do.
    expect(content).toContain(
      '"inline-flex h-10 items-center justify-center rounded-md bg-muted p-1 text-muted-foreground max-sm:h-auto"',
    );
    expect(content.slice(content.indexOf('const TabsContent'))).not.toContain('max-sm:');
  });

  it('refuses when upstream re-pads the menu item rather than landing somewhere new', () => {
    const repadded = UPSTREAM_DROPDOWN_MENU.replace(
      'px-2 py-1.5 text-sm outline-none transition-colors',
      'px-2 py-2 text-sm outline-none transition-colors',
    );
    expect(repadded).not.toBe(UPSTREAM_DROPDOWN_MENU);

    const result = applyLocalPatches('dropdown-menu', repadded);

    expect(result.failed.map((p: { id: string; found: number }) => `${p.id} (found ${p.found}x)`)).toEqual([
      'dropdown-menu-item-phone-touch-target (found 0x)',
    ]);
    // The three row-start patches, the other two row patches, the label weight,
    // the two overlay shadows and the two row-end patches.
    expect(result.applied).toHaveLength(10);
  });

  it('refuses when the checkbox and radio items stop sharing their class string', () => {
    // The choice-item anchor counts two hits; one hit means upstream split the
    // two rows, and patching only one of them must not pass for patching both.
    const split = UPSTREAM_DROPDOWN_MENU.replace('py-1.5 pl-8 pr-2 text-sm', 'py-2 pl-8 pr-2 text-sm');
    const result = applyLocalPatches('dropdown-menu', split);

    expect(result.failed.map((p: { id: string; found: number }) => `${p.id} (found ${p.found}x)`)).toEqual([
      'dropdown-menu-choice-item-phone-touch-target (found 1x)',
    ]);
  });
});

describe('declared anchors were written from REGISTRY bytes (objectui#4996)', () => {
  /**
   * The gap this suite closes.
   *
   * Before it, only `slider` was ever applied to real registry bytes. `sheet`
   * and `sidebar` were held up by two things that say NOTHING about whether
   * their anchors match upstream: their ids, and the markers present in the
   * files on disk. That is exactly the objectui#4976 configuration — markers
   * complete, `verifyLocalPatches` empty, suite green, and an anchor pinned to
   * a line the registry has never served. It kept a dead patch alive for four
   * months.
   *
   * Measured for objectui#4996 before writing any of this: all ten declared
   * anchors across all four families DO apply to real registry bytes, both at
   * the pinned sha and at shadcn-ui/ui `main` on the day (byte-identical there
   * — the `default` style registry has not moved for these four). So nothing
   * was broken; what was missing was anything that would say so when it stops.
   * These assertions are that thing, and they are why the fixtures exist.
   */
  it.each(patchedComponents())('%s has a vendored registry fixture', (name: string) => {
    // A new patched family with no fixture goes red HERE rather than being
    // quietly exempt from every assertion below — the failure mode a
    // hand-maintained fixture list always eventually has.
    expect(
      Object.keys(REGISTRY_FIXTURES),
      `${name} is declared in LOCAL_PATCHES but has no entry in REGISTRY_FIXTURES; ` +
        'capture files[0].content from its registry URL verbatim into ' +
        `scripts/__tests__/fixtures/shadcn-registry/${name}.registry.txt`,
    ).toContain(name);

    expect(
      fs.existsSync(path.join(registryFixturesDir, `${name}.registry.txt`)),
      `missing fixture file for ${name}`,
    ).toBe(true);
  });

  it.each(patchedComponents())(
    '%s fixture still hashes to its recorded provenance',
    (name: string) => {
      const actual = crypto.createHash('sha256').update(readRegistryFixture(name)).digest('hex');

      // This is what makes the fixture uncheatable. Every assertion below is
      // only as good as the claim that these bytes are upstream's; a hash
      // pinned to the capture is the one way to hold that claim offline. Red
      // here means the file was edited — re-capture and update `sha256` in the
      // same commit, never trim the file until the anchors agree.
      expect(actual, `${name}.registry.txt no longer matches its captured sha256`).toBe(
        REGISTRY_FIXTURES[name].sha256,
      );
    },
  );

  it.each(patchedComponents())(
    '%s: every declared anchor applies to real registry bytes',
    (name: string) => {
      const result = applyLocalPatches(name, upstreamFor(name));

      // The core assertion of objectui#4996. An anchor reverse-engineered from
      // `src/ui/**` — the objectui#4976 defect — cannot be in `applied` here,
      // because the line it names does not exist in these bytes.
      expect(
        result.failed.map((p: { id: string; found: number }) => `${p.id} (found ${p.found}x)`),
        `${name}: declared anchor(s) do not match the registry bytes, so the patch would NOT ` +
          'survive the next `pnpm shadcn:update`. Re-target the anchor against upstream — do not ' +
          'weaken the fixture.',
      ).toEqual([]);

      // `already` would mean the fixture arrived carrying our own marker, i.e.
      // it was captured from the patched local file rather than from upstream.
      // Distinguishing it from `applied` is the difference between "the anchor
      // works" and "the fixture was taken from the wrong side".
      expect(result.already, `${name}: fixture already contains our marker(s)`).toEqual([]);
      expect(result.applied).toHaveLength(LOCAL_PATCHES[name].length);

      // And the result actually carries every declared patch.
      expect(verifyLocalPatches(name, result.content)).toEqual([]);
    },
  );

  it.each(patchedComponents())(
    '%s: byte round-trip holds, or its unavailability is pinned with a reason',
    (name: string) => {
      const patched = applyLocalPatches(name, upstreamFor(name));
      const shipped = fs
        .readFileSync(path.join(uiDir, `${name}.tsx`), 'utf-8')
        // Added on write, downstream of the patch engine — stripped rather than
        // baked into the fixture, which must stay byte-faithful to upstream.
        .replace(OBJECTUI_HEADER, '');

      const { roundTrip } = REGISTRY_FIXTURES[name];

      if (roundTrip === true) {
        // The strongest available statement: patching real upstream reproduces
        // the shipped primitive exactly, so the declaration accounts for EVERY
        // way this file differs from upstream.
        expect(patched.content, `${name}.tsx no longer regenerates from registry bytes`).toBe(
          shipped,
        );
        return;
      }

      // The other families ship local edits that are documented in
      // `shadcn-components.json` but not declared in `shadcn-local-patches.mjs`,
      // so equality is genuinely unavailable and claiming it would be a lie.
      // Pinning the inequality is still worth doing: if it starts holding —
      // upstream adopted the edit, or someone declared it — this goes red and
      // the family should be promoted to `roundTrip: true`, which is a strictly
      // better gate than the one below.
      expect(typeof roundTrip).toBe('string');
      expect(
        patched.content,
        `${name} now regenerates byte-for-byte from registry bytes — promote its ` +
          "REGISTRY_FIXTURES entry to `roundTrip: true` (recorded reason: " +
          `${roundTrip})`,
      ).not.toBe(shipped);
    },
  );

  /**
   * The provenance record must not outlive the declarations it describes: a
   * family removed from `LOCAL_PATCHES` should take its fixture with it, or the
   * directory silently accumulates snapshots nothing reads.
   */
  it('records no fixture for a family that is no longer patched', () => {
    expect(Object.keys(REGISTRY_FIXTURES).sort()).toEqual([...patchedComponents()].sort());

    const onDisk = fs
      .readdirSync(registryFixturesDir)
      .filter((f: string) => f.endsWith('.registry.txt'))
      .map((f: string) => f.replace(/\.registry\.txt$/, ''))
      .sort();
    expect(onDisk).toEqual([...patchedComponents()].sort());
  });
});

/**
 * objectui#6027 — the Tailwind v4 custom-property migration on the SHIPPED
 * `sidebar.tsx`, guarded from the other side.
 *
 * `925051db6` converted every Tailwind arbitrary value holding a bare CSS
 * custom property from the v3 spelling `w-[--sidebar-width]` to the v4
 * spelling `w-(--sidebar-width)`. Under Tailwind 4.x the v3 spelling no longer
 * resolves the variable — it compiles to a bare custom-property *name* as a
 * value, which is invalid CSS that browsers silently discard, collapsing the
 * sidebar to 0 width over the main content.
 *
 * That migration is an UNDECLARED local edit: it lives only as prose in
 * `packages/components/shadcn-components.json` (`localEdits`), with nothing in
 * `scripts/shadcn-local-patches.mjs` re-applying it. A `--force` sync — which
 * bypasses the `localOnlyLines` refusal by design — drops it.
 *
 * ## Why only this one of the four undeclared edits is guarded here
 *
 * Declaring the migration as a patch family would mean anchoring ~20 class
 * strings, each a maintenance surface that can drift out of agreement with
 * upstream. This assertion buys the same protection from the other side, for
 * one regex, and is the option objectui#6027 itself costed as "much cheaper".
 * The other three undeclared edits are NOT guarded here because each already
 * fails through an existing gate — recorded so a reader knows why:
 *
 *   | undeclared edit                          | file        | gate that catches its loss |
 *   |------------------------------------------|-------------|----------------------------|
 *   | `hideOverlay` prop suppressing overlay    | `sheet.tsx` | type-check — but see the caveat below |
 *   | `eslint-disable react-hooks/purity`       | `sidebar.tsx` | Lint. The rule arrives via `reactHooks.configs.recommended.rules` (`eslint.config.js:39`) and is NOT downgraded by the repo's overrides (unlike `react-hooks/refs`, `immutability`, `set-state-in-effect`, …), so the skeleton's random width errors without the directive. |
 *   | unconditional `data-collapsible` + `group-data-[state=collapsed]:` qualifiers | `sidebar.tsx` | Test locator — `packages/app-shell/src/__tests__/print-stylesheet-4462.test.ts` pins the selector `[data-collapsible][data-side][data-state]`. |
 *   | Tailwind v4 `[--var]` → `(--var)`         | `sidebar.tsx` | **nothing — this block** |
 *
 * ⚠️ Caveat measured while writing this (objectui#6027): `hideOverlay` has
 * **zero consumers** in the tree today — the `DesignDrawer` that ROADMAP.md
 * credits no longer exists. It is an optional prop, so a `--force` sync
 * dropping it would type-check clean. The type-check gate that card credits is
 * vacuous as things stand; it re-arms the moment anything passes the prop.
 * Filed separately rather than fixed here.
 *
 * Deliberately asserted against the file this repo SHIPS, not against a
 * vendored fixture: the regression is "a forced sync overwrote the shipped
 * file", which a fixture-based check would sail straight past.
 */
describe('shipped sidebar.tsx keeps the Tailwind v4 custom-property spelling (objectui#6027)', () => {
  const sidebarRelPath = 'packages/components/src/ui/sidebar.tsx';
  const sidebarPath = path.join(uiDir, 'sidebar.tsx');

  /**
   * The v3 spelling this refuses: `[` followed IMMEDIATELY by a custom-property
   * name and closed by `]` — i.e. the whole arbitrary value is the bare
   * variable name (`w-[--sidebar-width]`).
   *
   * What it deliberately does NOT match, so it stays a spelling check rather
   * than a blanket "no `--var` in brackets" trap:
   *
   *   - `w-[calc(var(--sidebar-width-icon)_+_1rem)]` — a `var()` call inside an
   *     arbitrary value is correct on v4; `[` is followed by `calc`, not `--`.
   *   - `shadow-[0_0_0_1px_hsl(var(--sidebar-border))]` — same shape.
   *   - `[--sidebar-width:16rem]` — the arbitrary *property* form, which SETS a
   *     custom property and remains valid on v4. The trailing `:` breaks the
   *     match, which is intentional: this guard is about arbitrary *values*.
   */
  const V3_BARE_VAR = /\[--[a-zA-Z0-9-]+\]/g;

  /**
   * The v4 spelling that must stay green. `(` preceded by the utility's `-`
   * (`w-(--sidebar-width)`), which is what distinguishes the Tailwind shorthand
   * from a plain CSS `var(--x)` call — there `(` is preceded by `r`.
   */
  const V4_SHORTHAND = /-\(--[a-zA-Z0-9-]+\)/g;

  const readSidebar = () => fs.readFileSync(sidebarPath, 'utf-8');

  /** Offending spellings with line numbers, so a failure names WHAT and WHERE. */
  const findV3Spellings = (source: string): string[] =>
    source
      .split('\n')
      .flatMap((line, i) =>
        (line.match(V3_BARE_VAR) ?? []).map(
          (spelling) => `${sidebarRelPath}:${i + 1}: ${spelling}`,
        ),
      );

  /**
   * The gate. Goes red on a `--force` sync that reverts the migration, offline,
   * on every PR.
   */
  it('contains no Tailwind v3 `[--var]` arbitrary values', () => {
    const offenders = findV3Spellings(readSidebar());

    expect(
      offenders,
      `${sidebarRelPath} contains Tailwind v3 bare-custom-property arbitrary ` +
        `value(s), which Tailwind 4.x compiles to invalid CSS that browsers ` +
        `silently discard. Rewrite each \`[--var]\` as \`(--var)\` (see ` +
        `925051db6). Offenders:\n  ${offenders.join('\n  ')}`,
    ).toEqual([]);
  });

  /**
   * The inverse guard. Without this the block above is satisfied by a file that
   * has no custom-property utilities at all — including one where a bad sync
   * stripped them — and it would equally be satisfied by a pattern so greedy it
   * forbids the correct v4 spelling, making this a trap for the next person who
   * does a migration RIGHT.
   */
  it('tolerates the v4 `(--var)` spellings that are supposed to be there', () => {
    const source = readSidebar();
    const v4 = source.match(V4_SHORTHAND) ?? [];

    // The migration's own targets, still in their v4 form.
    expect(source).toContain('w-(--sidebar-width)');
    expect(source).toContain('w-(--sidebar-width-icon)');
    expect(source).toContain('max-w-(--skeleton-width)');

    expect(v4.length).toBeGreaterThanOrEqual(7);
    expect(findV3Spellings(source)).toEqual([]);
  });

  /**
   * The distinguishing evidence: the pattern separates the two spellings rather
   * than matching any `--var` occurrence. Asserted on literals, not on the file,
   * so it keeps proving the pattern's shape even after the file changes.
   */
  it('distinguishes the v3 spelling from every valid v4 neighbour', () => {
    const refused = [
      'w-[--sidebar-width]',
      'max-w-[--skeleton-width]',
      'group-data-[collapsible=icon]:w-[--sidebar-width-icon]',
    ];
    for (const s of refused) {
      expect(s.match(V3_BARE_VAR), `${s} must be refused as a v3 spelling`).not.toBeNull();
    }

    const tolerated = [
      // v4 shorthand — the correct spelling.
      'w-(--sidebar-width)',
      'max-w-(--skeleton-width)',
      // `var()` inside an arbitrary value — correct on v4, present in the file.
      'w-[calc(var(--sidebar-width-icon)_+_1rem)]',
      'left-[calc(var(--sidebar-width)*-1)]',
      'shadow-[0_0_0_1px_hsl(var(--sidebar-border))]',
      // arbitrary *property* form — sets the variable, still valid on v4.
      '[--sidebar-width:16rem]',
      // unrelated arbitrary values that merely use brackets.
      'group-data-[collapsible=offcanvas]:left-0',
      '[[data-side=left][data-collapsible=offcanvas]_&]:-right-2',
    ];
    for (const s of tolerated) {
      expect(s.match(V3_BARE_VAR), `${s} must NOT be flagged`).toBeNull();
    }
  });

  /**
   * The counts objectui#6027 asked to be reported alongside each other: what the
   * pattern tolerates vs. what it refuses, measured on the shipped file. Pinned
   * so that a sync which quietly deletes the custom-property utilities — rather
   * than respelling them — cannot pass as "no v3 spellings found".
   */
  it('reports the v4 spellings it tolerates alongside the v3 it refuses', () => {
    const source = readSidebar();

    const v4Shorthand = source.match(V4_SHORTHAND) ?? [];
    const varCalls = source.match(/var\(--[a-zA-Z0-9-]+\)/g) ?? [];
    const v3 = findV3Spellings(source);

    expect({
      v4Shorthand: v4Shorthand.length,
      varCallsInsideArbitraryValues: varCalls.length,
      v3BareVar: v3.length,
    }).toEqual({
      v4Shorthand: 7,
      varCallsInsideArbitraryValues: 6,
      v3BareVar: 0,
    });
  });
});

/**
 * objectstack#40006 — the console's look is the library's own. What the
 * console used to draw with global `!important` rules keyed on roles and class
 * lists is now each primitive's class: the checkbox corner, the drawer and
 * sheet dim, the bottom drawer's top corner, and the floating surfaces'
 * elevation. Read from the files that ship, so a forced sync that drops one is
 * red here as well as in the marker check above.
 */
describe('shadcn local patches — the library carries the console look (objectstack#40006)', () => {
  const shipped = (name: string) => fs.readFileSync(path.join(uiDir, `${name}.tsx`), 'utf-8');

  it('the checkbox draws a fixed 4px corner, not the theme-driven rounded-sm', () => {
    const src = shipped('checkbox');
    expect(src).toContain('rounded-[4px]');
    expect(src).not.toMatch(/\brounded-sm\b/);
  });

  it.each(['drawer', 'sheet'])('the %s overlay takes DRAWER_OVERLAY_SURFACE, not 80%% black', (name) => {
    const src = shipped(name);
    expect(src).toContain('import { DRAWER_OVERLAY_SURFACE } from "../lib/dialog-surface"');
    expect(src).toContain('DRAWER_OVERLAY_SURFACE,');
    expect(src).not.toContain('bg-black/80');
  });

  it('the bottom drawer draws a 1.25rem top corner', () => {
    expect(shipped('drawer')).toContain('rounded-t-[1.25rem]');
    expect(shipped('drawer')).not.toContain('rounded-t-[10px]');
  });

  it.each([
    ['popover', 1],
    ['hover-card', 1],
    ['select', 1],
    ['context-menu', 2],
    ['dropdown-menu', 2],
  ] as const)('every %s content surface takes shadow-overlay (%i)', (name, count) => {
    const src = shipped(name);
    expect(src.split('text-popover-foreground shadow-overlay').length - 1).toBe(count);
    expect(src).not.toMatch(/text-popover-foreground shadow-(md|lg)\b/);
  });
});

/**
 * objectstack#43896, objectstack#43897, objectstack#44164 — the shared dialog, side sheet and menus
 * read right to left with the page. Every class here is logical or `rtl:`, so a
 * left-to-right page draws what it drew: the physical spelling must not return.
 */
describe('shadcn local patches — title lines and menu rows follow the page direction', () => {
  const shipped = (name: string) => fs.readFileSync(path.join(uiDir, `${name}.tsx`), 'utf-8');

  it.each(['dialog', 'sheet'])('%s: the close button and the title sit at the two ends of one line', (name) => {
    const src = shipped(name);
    const close = src.match(/Primitive\.Close className="([^"]*)">/)![1].split(' ');
    expect(close).toEqual(expect.arrayContaining(['end-4', 'max-sm:end-1']));
    expect(close.filter((c) => /(^|:)(left|right)-/.test(c))).toEqual([]);
    expect(src).toContain('text-center sm:text-start"');
    expect(src).not.toMatch(/sm:text-(left|right)\b/);
  });

  it('alert-dialog: a confirmation\'s title starts at the start of its line (objectstack#44066)', () => {
    const src = shipped('alert-dialog');
    expect(src).toContain('text-center sm:text-start"');
    expect(src).not.toMatch(/\btext-(left|right)\b/);
  });

  // `menubar` has no registry fixture, so its edit is made by hand and recorded
  // in `shadcn-components.json`; this is what holds it.
  it.each(['dropdown-menu', 'context-menu', 'menubar'])(
    '%s: the sub-menu arrow and the shortcut sit at the end of the row, the arrow mirrored',
    (name) => {
      const src = shipped(name);
      expect(src).toMatch(/<ChevronRight className="ms-auto rtl:rotate-180( h-4 w-4)?" \/>/);
      expect(src).toContain('"ms-auto text-xs tracking-widest');
      expect(src).not.toMatch(/\bml-auto\b/);
    },
  );

  it.each([
    ['select', { marks: 1, insets: 0 }],
    ['dropdown-menu', { marks: 2, insets: 3 }],
    ['context-menu', { marks: 2, insets: 3 }],
    ['menubar', { marks: 2, insets: 3 }],
  ] as const)(
    '%s: a tick or a dot, and the space kept for it, sit at the start of the row (objectstack#44164)',
    (name, { marks, insets }) => {
      const src = shipped(name);
      expect(src.split('"absolute start-2 flex h-3.5 w-3.5').length - 1).toBe(marks);
      expect(src.split('ps-8 pe-2 text-sm').length - 1).toBe(2);
      expect(src.split('inset && "ps-8"').length - 1).toBe(insets);
      expect(src).not.toMatch(/(?<![\w-])(?:pl|pr|left|right)-\d/);
    },
  );

  // `command` has no registry fixture either: edited by hand, recorded in
  // `shadcn-components.json`, held here.
  it('command: the magnifier keeps its space and the shortcut its end of the row (objectstack#44164)', () => {
    const src = shipped('command');
    expect(src).toContain('<Search className="me-2 ');
    expect(src).toContain('"ms-auto text-xs tracking-widest');
    expect(src).not.toMatch(/(?<![\w-])m[lr]-/);
  });
});

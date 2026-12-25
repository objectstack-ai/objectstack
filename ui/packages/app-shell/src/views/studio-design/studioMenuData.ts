// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's left menu, its served data and its drawing vocabulary, shared by
 * the menu (`StudioMenu.tsx`) and the command palette's Studio groups
 * (`StudioPaletteGroups.tsx`, objectstack#36900), so the two draw the same
 * types, icons and names and the page reads the data once.
 */

import * as React from "react";
import {
  Database,
  Layers,
  Settings,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import {
  useGlobalDiagnostics,
  useMetadataClient,
  useMetadataTypes,
  type RichMetadataTypeEntry,
} from "../metadata-admin/useMetadata.js";
import { scopeDirectoryEntries } from "../metadata-admin/directoryScope.js";
import { useAiServiceState, withoutAiServiceTypes } from "../../hooks/useAiService.js";
import { customizationBasePackageId, customizationPackageId } from "@objectstack/spec/browser-safe";
import { fetchPackageCustomizations } from "./packageCustomizations-io.js";
import { fetchListedPackageSummaries } from "./packageSummaryRead.js";
import { countsWithPairAdditions, countsWithoutOverrides } from "./studioMenuPairCounts.js";
import { platformObjectCountOf } from "./platformObjects.js";
import { useMetadataRefreshNonce } from "./useMetadataRefreshNonce.js";
import {
  STUDIO_MENU_ALWAYS_TYPES,
  studioMenuScope,
  type StudioMenuEntry,
  type StudioMenuGroup,
} from "./studioMenuModel.js";
import {
  SETUP_PERMISSION_SETS_TYPE,
  SETUP_POSITIONS_TYPE,
  accessDirectoryPath,
} from "../setup/accessDirectory.js";

/** Each group's icon: the menu's, and the palette's for the group's items (objectstack#36900). */
export const STUDIO_MENU_GROUP_ICONS: Readonly<
  Record<StudioMenuGroup, LucideIcon>
> = {
  data: Database,
  ui: Layers,
  automation: Workflow,
  system: Settings,
  security: ShieldCheck,
  ai: Sparkles,
};

/** The names of the entries that are not a type; the palette names them the same way (objectstack#36900). */
export const STUDIO_MENU_ENTRY_LABEL_KEYS: Readonly<
  Record<Exclude<StudioMenuEntry["kind"], "type">, string>
> = {
  accessOverview: "engine.studio.menu.accessOverview",
  owd: "engine.studio.menu.owd",
  diagnostics: "engine.studio.menu.diagnostics",
  allTypes: "engine.studio.menu.allTypes",
};

/** 概览 Overview's name (objectstack#37454): the package's own page, the menu's first row. */
export const STUDIO_MENU_OVERVIEW_LABEL_KEY = "engine.studio.menu.overview";

/** The title of 概览 Overview's badge: how many drafts wait for a publish. */
export const STUDIO_MENU_OVERVIEW_PENDING_KEY =
  "engine.studio.menu.overviewPending";

/** {@link STUDIO_MENU_OVERVIEW_PENDING_KEY}'s singular, for a count of one (the catalogue's `…One` form). */
export const STUDIO_MENU_OVERVIEW_PENDING_ONE_KEY =
  "engine.studio.menu.overviewPendingOne";

/** The menu's served data, for one `/studio/:segment` (see {@link useStudioMenuTypes}). */
export interface StudioMenuData {
  /** The segment the data was read for. */
  segment: string;
  /** The served type entries the directory's rule scoped to this menu, in served order. */
  types: RichMetadataTypeEntry[];
  /** Each type's served item count; empty when the sweep did not say. */
  counts: Readonly<Record<string, number>>;
  /** Both reads have answered: the registry's types and the diagnostics sweep. */
  settled: boolean;
  /**
   * The diagnostics sweep answered with its counts (objectstack#37201): a type
   * it counts nothing of holds none. False while it reads, and when it failed
   * (a server without the sweep answers no counts, not "none of each").
   */
  countsAnswered: boolean;
}

/**
 * objectstack#42003 — the directory rule lists a package's types from the
 * sweep's `packagesByType`, which names the package an item is bound to. The
 * pair's items are bound to the pair, so a type only the pair holds (the
 * extension types live there) was never listed on the base, while the base's
 * count of it, and its list, included them. A type whose count the pair adds
 * to (`countsWithPairAdditions`) is listed on the base as well. Pure, so the
 * rule is pinned without a render.
 */
export function packagesByTypeWithPairAdditions(
  packagesByType: Readonly<Record<string, readonly string[]>>,
  packageId: string,
  baseCounts: Readonly<Record<string, number>>,
  counts: Readonly<Record<string, number>>,
): Readonly<Record<string, readonly string[]>> {
  let out: Record<string, readonly string[]> | null = null;
  for (const [type, n] of Object.entries(counts)) {
    if (n <= (baseCounts[type] ?? 0)) continue;
    const listed = packagesByType[type] ?? [];
    if (listed.includes(packageId)) continue;
    out ??= { ...packagesByType };
    out[type] = [...listed, packageId];
  }
  return out ?? packagesByType;
}

/**
 * objectstack#42003 — the types Studio lists but never writes, each with the
 * Setup page that writes them: a permission set's adjustments
 * (`permission_extension`, ruling 7865852152 on objectstack#42121) and a
 * position's (`position_extension`, ruling 7867516071 on objectstack#41987)
 * are written only through Setup. Studio lists their rows read-only, and a
 * row points to the Setup page; it offers no create, edit or delete.
 */
export const STUDIO_SETUP_WRITTEN_TYPES: Readonly<Record<string, string>> = {
  position_extension: SETUP_POSITIONS_TYPE,
  permission_extension: SETUP_PERMISSION_SETS_TYPE,
};

/** Whether Studio only lists a type, Setup writing it ({@link STUDIO_SETUP_WRITTEN_TYPES}). */
export function isStudioSetupWrittenType(type: string | undefined): boolean {
  return !!type && Object.prototype.hasOwnProperty.call(STUDIO_SETUP_WRITTEN_TYPES, type);
}

/** The Setup page that writes a {@link STUDIO_SETUP_WRITTEN_TYPES} type, or `null` for any other type. */
export function studioSetupWrittenTypePath(type: string | undefined): string | null {
  return type && isStudioSetupWrittenType(type)
    ? accessDirectoryPath(STUDIO_SETUP_WRITTEN_TYPES[type])
    : null;
}

/**
 * A menu (or palette) entry as drawn: a Setup-written type's row opens the
 * Setup page that writes it, for whoever may open Setup (`setupDirectory`),
 * and says so (`setup`). Anyone else keeps the Studio list, which is
 * read-only for the type (`StudioMetadataArea`).
 */
export function studioMenuEntryWithSetupPointer(
  entry: StudioMenuEntry,
  setupDirectory: boolean,
): StudioMenuEntry & { setup?: true } {
  if (entry.kind !== "type" || !setupDirectory) return entry;
  const to = studioSetupWrittenTypePath(entry.type);
  return to ? { ...entry, to, setup: true } : entry;
}

/** A counter that moves each time this tab announces that the package list changed. */
function usePackagesChangedNonce(): number {
  const [nonce, setNonce] = React.useState(0);
  React.useEffect(() => {
    const changed = () => setNonce((n) => n + 1);
    window.addEventListener("objectui:packages-changed", changed);
    return () =>
      window.removeEventListener("objectui:packages-changed", changed);
  }, []);
  return nonce;
}

/**
 * The menu's served data: the registry's type entries, scoped by the
 * directory's rule, and each type's item count from the diagnostics sweep the
 * directory reads. Read again on the metadata-refresh pulse (a publish, a new
 * item), so the counts follow.
 */
export function useStudioMenuTypes(segment: string): StudioMenuData {
  const scope = studioMenuScope(segment);
  const packageId = scope.kind === "package" ? scope.packageId : null;
  const client = useMetadataClient();
  const { entries, loading: typesLoading } = useMetadataTypes(client);
  const {
    countsByType,
    packagesByType,
    loading: sweepLoading,
    error: sweepError,
    reload,
  } = useGlobalDiagnostics(client, "error", packageId ?? undefined);
  const refresh = useMetadataRefreshNonce();
  const reloadRef = React.useRef(reload);
  React.useLayoutEffect(() => {
    reloadRef.current = reload;
  });
  React.useEffect(() => {
    if (refresh > 0) reloadRef.current();
  }, [refresh]);
  // objectstack#41215 — the pair's own items are on the base's lists, so on
  // its menu too (`studioMenuPairCounts.ts`). A refused or failed read adds
  // nothing: the base's counts stand as before.
  // objectstack#43260 — the pair is read only when the package list names it:
  // a base nobody customized has none, and a sweep scoped to a package that is
  // not installed is a full sweep the server then refuses. The base's own
  // counts wait for none of this. The list is asked again on the two pulses
  // that can bring a pair: `objectui:packages-changed` (the ensure door made
  // it in this tab) and the metadata refresh (made elsewhere, a copilot's).
  // It is the request the surface and the switcher already share
  // (`packages-io.ts`).
  const packagesChanged = usePackagesChangedNonce();
  const pairId = React.useMemo(() => {
    if (!packageId) return null;
    const pair = customizationPackageId(packageId);
    return pair.ok ? pair.value : null;
  }, [packageId]);
  const [pairRead, setPairRead] = React.useState<{
    pairId: string;
    counts: Record<string, number>;
    overrides: Array<{ type: string }>;
  } | null>(null);
  React.useEffect(() => {
    if (!pairId || !packageId) return undefined;
    let cancelled = false;
    fetchListedPackageSummaries()
      .then((listed) =>
        cancelled || !listed.has(pairId)
          ? null
          : Promise.all([
              client.diagnostics({ severity: "error", packageId: pairId }),
              fetchPackageCustomizations(packageId),
            ]),
      )
      .then(
        (answer) => {
          if (cancelled) return;
          if (!answer) {
            setPairRead(null);
            return;
          }
          const [sweep, read] = answer;
          const counts: Record<string, number> = {};
          for (const [t, s] of Object.entries(sweep.stats ?? {}))
            counts[t] = s.count;
          setPairRead({ pairId, counts, overrides: read.overrides });
        },
        () => {
          if (!cancelled) setPairRead(null);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [client, pairId, packageId, refresh, packagesChanged]);
  // objectstack#42846 — on the pair's own menu, the overrides its sweep counts
  // are on none of its lists: they are served as the base's items. The base's
  // customization read names them; until it answers, and where it fails, the
  // sweep's counts stand.
  const baseId = packageId ? customizationBasePackageId(packageId) : null;
  const [ownOverrides, setOwnOverrides] = React.useState<{
    baseId: string;
    overrides: Array<{ type: string }>;
  } | null>(null);
  React.useEffect(() => {
    if (!baseId) return undefined;
    let cancelled = false;
    fetchPackageCustomizations(baseId).then(
      (read) => {
        if (!cancelled) setOwnOverrides({ baseId, overrides: read.overrides });
      },
      () => {
        if (!cancelled) setOwnOverrides(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [baseId, refresh, packagesChanged]);
  const counts = React.useMemo(() => {
    if (pairRead && pairRead.pairId === pairId)
      return countsWithPairAdditions(
        countsByType,
        pairRead.counts,
        pairRead.overrides,
      );
    if (ownOverrides && ownOverrides.baseId === baseId)
      return countsWithoutOverrides(countsByType, ownOverrides.overrides);
    // objectstack#44452 — the organization customization package's object list
    // is the platform's extensible objects, never an object of its own. The
    // sweep counts the ones it already extends, so the count is not a sum.
    const platformObjects = platformObjectCountOf(packageId, "object");
    return platformObjects > 0 ? { ...countsByType, object: platformObjects } : countsByType;
  }, [countsByType, pairRead, pairId, ownOverrides, baseId, packageId]);
  // objectstack#42003 — a type only the pair holds (an extension type: the
  // pair is where they live) is listed on the base too, as its count is.
  const scopedPackagesByType = React.useMemo(
    () =>
      packageId
        ? packagesByTypeWithPairAdditions(
            packagesByType,
            packageId,
            countsByType,
            counts,
          )
        : packagesByType,
    [packagesByType, packageId, countsByType, counts],
  );
  // objectstack#42404 — the AI-service types are not listed where the deployment serves no AI.
  const aiServiceAbsent = useAiServiceState().absent;
  const types = scopeDirectoryEntries(withoutAiServiceTypes(entries, aiServiceAbsent), {
    environment: scope.kind !== "package",
    packageId,
    packagesByType: scopedPackagesByType,
    always: STUDIO_MENU_ALWAYS_TYPES,
  });
  const settled = !typesLoading && !sweepLoading;
  return {
    segment,
    types,
    counts,
    settled,
    countsAnswered: settled && !sweepError,
  };
}

/**
 * objectstack#36900 — the menu's data, read once for a whole Studio page: the
 * surface provides it, and the menu and the command palette both draw from it,
 * so opening the palette re-reads nothing the menu already holds.
 */
export const StudioMenuDataContext = React.createContext<StudioMenuData | null>(
  null,
);

/** The menu's data a `StudioMenuDataProvider` above holds, or `null` with none. */
export function useStudioMenuData(): StudioMenuData | null {
  return React.useContext(StudioMenuDataContext);
}

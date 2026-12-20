// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `useStudioDesignGate(path)` — the one gate the app → Studio "design this"
 * entries read (objectui#12615): the app bar's Edit app pencil (and the app
 * switcher's Studio row, which takes the pencil's own target), the sidebar
 * ⋯ menu's Design entry and a page's Edit in studio pencil (`PageView`).
 * Hand it the Studio path the entry would open
 * (`appStudioRoutePath`'s answer); it hands the path back when the entry may
 * be drawn, and `null` when it may not.
 *
 * An entry is drawn only when BOTH hold:
 *
 *  1. the principal may author metadata: a workspace admin holding the
 *     server-reported `manage_metadata` capability (`useCanAuthorMetadata`,
 *     objectui#10899), the check Home's builder CTAs read (objectui#5521);
 *  2. the package the path opens is one Studio lists as WRITABLE: the server's
 *     `writable` verdict as `fetchPackages` reads it (`PkgEntry.writable`,
 *     ADR-0070 D2), the answer Studio's own read-only posture reads.
 *     ⛔ Never a second derivation of "writable" here.
 *
 * Studio opened a read-only package in its browse-only posture with nothing
 * to edit, so an entry drawn there promised an edit Studio cannot deliver.
 *
 * ## The posture: edit or view (#27356 row 12)
 *
 * `useStudioEntryGate(path)` answers the same read with a posture: `edit` for
 * a package the list carries as writable, `view` for one it carries as
 * read-only (a code or installed package), `null` for everything this gate
 * refuses. The app bar and the app switcher read it, so an admin can open a
 * read-only package's app in Studio to look at it (the maintainer's ruling:
 * objectui#12615's reasoning rules out the pencil, not the entry), behind an
 * eye that promises a look, never an edit. Both halves above still hold for
 * `view`; a kernel package and an unread list still answer `null`.
 * `useStudioDesignGate` is the `edit` half of the same answer, for the
 * entries that only ever offer a design (the sidebar's Design, a page's
 * pencil). ⛔ The posture is the server's `writable` read once, here.
 *
 * ## A package the list does not carry is not designable
 *
 * `parsePackages` leaves out the kernel packages (manifest scope `system` or
 * `cloud`), and the server judges those read-only by the same scopes
 * (`READ_ONLY_PACKAGE_SCOPES` in the server's package-writability predicate).
 * The console's own Setup, Studio and Account apps belong to such packages, so
 * they fall out of this read with no app-id list (ADR-0060). An id the list
 * does not name has no Studio package page to open either. A kernel package
 * the registry half serves flat (its `scope` top level, which the list's
 * visibility filter does not read) stays listed read-only; `PkgEntry.kernel`
 * marks it, and it gets no entry in either posture.
 *
 * ## Unknown is not designable
 *
 * While the list is being read, and when the read fails, the entry is absent.
 * That is the opposite of `useCanAuthorMetadata`'s fail-open, on purpose: an
 * unreported capability set is a deployment that never reports one, where
 * failing closed would remove the builder CTAs for good, while this read is
 * one request that answers or fails per visit. The entry is a shortcut, not
 * the only way in (Studio's landing lists every package), so a missing entry
 * costs a click; an entry drawn without a verdict is the dead end this gate
 * exists to remove. The server's write gate stays the authority either way.
 *
 * ## Cost
 *
 * One package-list read per page load, and only for a principal who passes
 * (1) (objectstack#29119). It is the slim `GET /api/v1/packages/summary`
 * (objectstack#42129): each row's id, name, scope, namespace and `writable`
 * verdict, a few KB where the full list is hundreds, revalidated with the
 * server's validator so an unchanged list answers `304` with no body. It used
 * to be read again on every app switch. It is now held for the
 * session by `fetchSessionPackages`, keyed by the signed-in user and the active
 * organization: a later app page, the same app's next page and every reader
 * mounted in one commit (the app bar, the sidebar's rows and a page's pencil)
 * answer from it, and readers mounted before it is held share one request
 * through the in-flight read (objectui#11797). It is read again for a package
 * id it does not name (a package created since), and after any package write
 * this tab makes; `fetchSessionPackages`' doc states what a held answer can
 * get wrong and for how long. Studio's own reads stay `fetchPackages`, the
 * full list, which holds nothing.
 *
 * @module
 */

import { useEffect, useMemo, useState } from 'react';
import { useAuth, useWorkspaceAdminStatus } from '@object-ui/auth';
import { useCanAuthorMetadata } from './useCanAuthorMetadata.js';
import { fetchSessionPackages, type PkgEntry } from '../views/studio-design/packages-io.js';

/**
 * The package a Studio path opens: its first segment after `/studio/`, decoded
 * the way `appStudioRoutePath` encoded it. `null` for a path that names none.
 */
export function studioPathPackageId(path: string | null | undefined): string | null {
  const segment = path ? /^\/studio\/([^/?#]+)/.exec(path)?.[1] : undefined;
  if (!segment) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** How Studio opens a package: to design it, or to look at it. */
export type StudioPosture = 'edit' | 'view';

/** An app → Studio entry the gate lets a principal draw: where it lands, and how. */
export interface StudioEntry {
  path: string;
  posture: StudioPosture;
}

/**
 * How Studio would open `packageId`: `edit` when its package list carries it
 * with a writable verdict, `view` when it carries it read-only, and `null`
 * when it leaves it out or marks it a kernel package (`PkgEntry.kernel`, a
 * row served flat with a kernel `scope`): the console's own apps get no entry
 * in either posture.
 */
export function packageStudioPosture(packages: readonly PkgEntry[], packageId: string): StudioPosture | null {
  const pkg = packages.find((p) => p.id === packageId);
  if (!pkg || pkg.kernel) return null;
  return pkg.writable ? 'edit' : 'view';
}

/**
 * May `packageId` be designed? Only when Studio's package list carries it with
 * a writable verdict; a package the list leaves out (a kernel package) is not.
 */
export function isDesignablePackage(packages: readonly PkgEntry[], packageId: string): boolean {
  return packageStudioPosture(packages, packageId) === 'edit';
}

/**
 * Whose package list a gate reads: the signed-in user and the active
 * organization. An organization switch that stays inside the page changes it,
 * and so does a sign-in as someone else.
 */
function usePackageListSession(): string {
  const { user, activeOrganization } = useAuth();
  return JSON.stringify([user?.id ?? null, activeOrganization?.id ?? null]);
}

/**
 * The posture for `packageId`, read once per id and session. It carries the id
 * and session it answers for, so an answer for the previous app (or the
 * previous organization) is never read as this one's.
 */
function usePackagePosture(packageId: string | null): StudioPosture | null {
  return usePackagePostureRead(packageId)?.posture ?? null;
}

/**
 * {@link usePackagePosture} with the read itself: `undefined` while the
 * package list for `packageId` is not answered yet (or `packageId` is `null`),
 * else the answer, `posture: null` for a failed read and a package the list
 * leaves out.
 */
function usePackagePostureRead(packageId: string | null): { posture: StudioPosture | null } | undefined {
  const session = usePackageListSession();
  const [verdict, setVerdict] = useState<{
    packageId: string;
    session: string;
    posture: StudioPosture | null;
  } | null>(null);
  useEffect(() => {
    if (packageId === null) return undefined;
    let cancelled = false;
    fetchSessionPackages(session, packageId).then(
      (packages) => {
        if (!cancelled) setVerdict({ packageId, session, posture: packageStudioPosture(packages, packageId) });
      },
      () => {
        if (!cancelled) setVerdict({ packageId, session, posture: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [packageId, session]);
  return packageId !== null && verdict?.packageId === packageId && verdict.session === session
    ? { posture: verdict.posture }
    : undefined;
}

/**
 * The entry this principal may draw for `path`, with its posture, else `null`:
 * `edit` into a writable package, `view` into a read-only one.
 */
export function useStudioEntryGate(path: string | null | undefined): StudioEntry | null {
  return useStudioEntryGateRead(path) ?? null;
}

/**
 * objectstack#39459 — {@link useStudioEntryGate} with its read: `undefined`
 * while the answer is not known yet (the package list for the path's package
 * still being read, or the admin standing not resolved), else the same answer
 * (`null` for everything the gate refuses). A surface that says WHY an item
 * is refused reads this, so a gate still reading is never said as a refusal.
 */
export function useStudioEntryGateRead(path: string | null | undefined): StudioEntry | null | undefined {
  const { isAdmin, isResolved } = useWorkspaceAdminStatus();
  const canAuthorMetadata = useCanAuthorMetadata();
  const packageId = isAdmin && canAuthorMetadata ? studioPathPackageId(path) : null;
  const read = usePackagePostureRead(packageId);
  if (packageId === null) return isAdmin || isResolved ? null : undefined;
  if (read === undefined) return undefined;
  return read.posture && path ? { path, posture: read.posture } : null;
}

/** `path` when this principal may design the package it opens, else `null`: the `edit` half of `useStudioEntryGate`. */
export function useStudioDesignGate(path: string | null | undefined): string | null {
  const entry = useStudioEntryGate(path);
  return entry?.posture === 'edit' ? entry.path : null;
}

/**
 * objectstack#35933 — whether the server refuses a save into `packageId`, by
 * the same `writable` verdict and the same session-held read as the Studio
 * entries above: `true` only when the package list carries the package as
 * read-only (a code or installed package). A list's saved shared view hands
 * its served package here, and a view the answer is `true` for is offered no
 * save of its own (its changes go to the package's customization, which the
 * door says on a refused save).
 *
 * Fails open, the opposite of the entries above and on purpose: `null` (a
 * personal view or a view bound to no package), a read still in flight, a
 * failed read and a package the list leaves out (a kernel package) all
 * answer `false`, so the save stays offered as it was before this read and
 * the server's write gate refuses what it refuses. A save hidden from a
 * writable view is the worse failure; one the server refuses is said.
 * ⛔ Never a derivation from the view's name: every stored view is named
 * `object.key`, the console's own saved shared views included.
 */
export function usePackageRefusesSaves(packageId: string | null): boolean {
  return usePackagePosture(packageId) === 'view';
}

/**
 * objectstack#36195 — {@link usePackageRefusesSaves} for a save that is not
 * offered on a guess: `unread` while the package list for `packageId` is still
 * being read, `refuses` when it carries the package read-only, else `takes`
 * (`null`, a failed read and a package the list leaves out keep the fail-open
 * answer, so the server's write gate refuses what it refuses). A list's
 * 「Save to this view」 on a shared view waits for the answer: on a slow boot
 * the list draws seconds before the package list lands, and a save offered in
 * that window is a save into a package's view the server refuses.
 */
export function usePackageSaveRead(packageId: string | null): 'unread' | 'refuses' | 'takes' {
  const read = usePackagePostureRead(packageId);
  if (packageId === null) return 'takes';
  if (read === undefined) return 'unread';
  return read.posture === 'view' ? 'refuses' : 'takes';
}

const NO_REFUSING_PACKAGES: ReadonlySet<string> = new Set();

/**
 * objectstack#35974 — {@link usePackageRefusesSaves} for a list of packages
 * at once, for a surface that draws one row per view (Manage views): the ids
 * among `packageIds` the package list carries as read-only. The same
 * `writable` verdict, the same session-held read (`fetchSessionPackages`: at
 * most one `GET /api/v1/packages` per new package id per session, concurrent
 * asks sharing it) and the same fail-open: an id still being read, an
 * id whose read failed and an id the list leaves out are not in the answer, so
 * that row keeps what it offered before this read.
 *
 * Keyed on the ids themselves, never on the array's identity: callers may hand
 * a fresh array each render. Each id's answer is kept for the session as it
 * lands, so a change to the list of ids (a refetch that brings a view of a new
 * package) never takes back what is already known: a surface reading this
 * while open, such as the view panel, cannot flip back to savable.
 */
export function usePackagesRefusingSaves(packageIds: readonly string[]): ReadonlySet<string> {
  const session = usePackageListSession();
  const key = JSON.stringify([...new Set(packageIds)].sort());
  const [answers, setAnswers] = useState<{
    session: string;
    refuses: ReadonlyMap<string, boolean>;
  } | null>(null);
  useEffect(() => {
    const ids = JSON.parse(key) as string[];
    let cancelled = false;
    for (const id of ids) {
      fetchSessionPackages(session, id).then((list) => {
        if (cancelled) return;
        const refuses = packageStudioPosture(list, id) === 'view';
        setAnswers((prev) => {
          const known = prev && prev.session === session ? prev.refuses : new Map<string, boolean>();
          if (known.get(id) === refuses) return prev;
          const next = new Map(known);
          next.set(id, refuses);
          return { session, refuses: next };
        });
      }, () => {
        // A failed read answers nothing: the id keeps what it offered.
      });
    }
    return () => {
      cancelled = true;
    };
  }, [key, session]);
  return useMemo(() => {
    if (!answers || answers.session !== session) return NO_REFUSING_PACKAGES;
    const refusing = (JSON.parse(key) as string[]).filter((id) => answers.refuses.get(id) === true);
    return refusing.length === 0 ? NO_REFUSING_PACKAGES : new Set(refusing);
  }, [answers, key, session]);
}

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where 「‹」 on a phone goes back to (objectstack#46639): a page reached from
 * the platform home returns to the home, whichever app hosts the page; every
 * other page returns to its app's menu.
 *
 * The console's first level on a phone is the home, an app's menu and the two
 * inboxes. The one shown last is what a page below it was reached from, so
 * this keeps that one answer, in memory for this tab. After a reload nothing
 * is kept and a page returns to its app's menu, which has the bottom bar.
 *
 * @module
 */

import { useLayoutEffect } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router-dom';
import { phoneTabOf } from './phoneTabs.js';

interface Trail {
  /** The home's path while the first-level page shown last is the home. */
  home: string | null;
  /** The history entry shown last. */
  lastKey: string | null;
  /** Its path. */
  lastPath: string | null;
  /** Whether that entry is the home itself. */
  lastIsHome: boolean;
  /** The history entry opened from the home with nothing in between. */
  directKey: string | null;
}

const EMPTY: Trail = { home: null, lastKey: null, lastPath: null, lastIsHome: false, directKey: null };
let trail: Trail = EMPTY;

/** Forget the way back (tests). */
export function forgetPhoneHomeReturn(): void {
  trail = EMPTY;
}

/** Whether the entry `key` was opened from the home itself, asked before or after it is recorded. */
function openedFromHome(key: string, pathname: string, replaced: boolean): boolean {
  if (trail.home === null) return false;
  if (key === trail.directKey) return true;
  if (key === trail.lastKey) return false;
  // A replaced entry (a redirect, a changed query) is still the page the home opened.
  return trail.lastIsHome || ((replaced || pathname === trail.lastPath) && trail.lastKey === trail.directKey);
}

/** Records the page in view. The console layout calls it once, for every page of every app. */
export function useRecordPhoneHomeReturn(): void {
  const { key, pathname } = useLocation();
  const replaced = useNavigationType() === NavigationType.Replace;
  useLayoutEffect(() => {
    const tab = phoneTabOf(pathname);
    if (tab !== null) {
      trail = { home: tab === 'home' ? pathname : null, lastKey: key, lastPath: pathname, lastIsHome: tab === 'home', directKey: null };
      return;
    }
    if (key === trail.lastKey) return;
    trail = {
      ...trail,
      directKey: openedFromHome(key, pathname, replaced) ? key : trail.directKey,
      lastKey: key,
      lastPath: pathname,
      lastIsHome: false,
    };
  }, [key, pathname, replaced]);
}

/** The home's path when the page in view was reached from the home, else `null`. */
export function usePhoneHomeReturn(): string | null {
  useLocation();
  return trail.home;
}

/**
 * The home's path when the home itself opened the page in view, else `null`:
 * for a page whose own 「‹」 goes one step back rather than to the first level.
 */
export function usePhoneHomeOpener(): string | null {
  const { key, pathname } = useLocation();
  const replaced = useNavigationType() === NavigationType.Replace;
  return openedFromHome(key, pathname, replaced) ? trail.home : null;
}

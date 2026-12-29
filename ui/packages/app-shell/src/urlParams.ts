/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { NAV_RUN_ACTION_PARAM } from '@object-ui/layout';
import { STUDIO_RETURN_PARAM } from './views/studio-design/studioAddress.js';

/**
 * urlParams — the single registry of RESERVED console URL query params
 * (objectui#2269 P3; ADR-0054 C3 "URL-addressable state").
 *
 * These params form the console's cross-route URL contract: they are read
 * and written by app-shell chrome (overlays, record surfaces, tabs) and must
 * never be repurposed by a page/view for something else. Every reader/writer
 * imports the constant from here — no string literals — so the contract has
 * ONE definition, collisions are caught at review time, and an AI author
 * (north star: all metadata is AI-authored) has a single place to learn it.
 *
 * | Param       | Meaning                                        | History      |
 * |-------------|------------------------------------------------|--------------|
 * | `recordId`  | The record a surface is ABOUT. Two readers on  | push (open)  |
 * |             | disjoint routes: the record detail drawer over |              |
 * |             | a list (light objects; heavy ones use the      |              |
 * |             | `/record/:id` route instead), and the console's|              |
 * |             | internal form route `/forms/:name`, where it   |              |
 * |             | means "edit THIS record" (objectui#4278).      |              |
 * |             | URL is the source of truth for both.           |              |
 * | `recordObject` | Travels WITH `recordId` on `/forms/:name`: the |           |
 * |             | object that id belongs to, so the route can    | with         |
 * |             | refuse a cross-object link instead of editing  | `recordId`   |
 * |             | a same-id row of the wrong object              |              |
 * |             | (objectui#4292). An assertion, never an        |              |
 * |             | override — unlike `formObject` below. Declared |              |
 * |             | by `apps/console`'s `FormPage`; listed here so |              |
 * |             | no page repurposes the name.                   |              |
 * | `form`      | The global record-form overlay: `new` = create,|              |
 * |             | a record id = edit (framework#2604 D1/D2).     | push (open), |
 * |             | Back closes the overlay.                       | replace (close) |
 * | `formObject`| Child-task override for `form`: the object the |              |
 * |             | overlay edits when it is NOT the route's       | with `form`  |
 * |             | object (subtable child over a parent detail,   |              |
 * |             | framework#2604 D3).                            |              |
 * | `formLink`  | `"<fkField>:<parentId>"` — create-mode parent  |              |
 * |             | pre-link for a child task; refresh-safe.       | with `form`  |
 * |             | Repeats: further `"<field>:<value>"` pairs are |              |
 * |             | values seeded beside the parent (the relation- |              |
 * |             | ship lookup's `dependsOn` fields,              |              |
 * |             | objectstack#37246).                            |              |
 * | `tab`       | Active record-detail tab (stable semantic      | replace      |
 * |             | values: `details` / `related:<child>` /        |              |
 * |             | `related` / `activity` / `history`,            |              |
 * |             | objectui#2257). Never stacks history.          |              |
 * | `palette`   | Command palette overlay (alias `cmdk`).        | replace      |
 * | `shortcuts` | Keyboard-shortcuts dialog overlay.             | replace      |
 * | `comments`  | The phone's comment page over a record route:  | push (open), |
 * |             | empty = the threads, a top-level comment's id  | pop (close)  |
 * |             | = that thread (objectstack#36076). On the      |              |
 * |             | desktop, a thread's id opens the comment panel |              |
 * |             | at it (a comment notice's link, #36410).       |              |
 * | `comment`   | With `comments`: the comment in that thread to | with         |
 * |             | scroll to (objectstack#36410).                 | `comments`   |
 * | `attachment`| On a record route: the attachment to open with  | with the     |
 * |             | its comments; `comments` and `comment` are     | record link; |
 * |             | then the file's (objectstack#46129).           | replace      |
 * | `section`   | On a record route: the body heading to open at | with the     |
 * |             | and mark, by the anchor the body outline       | record link  |
 * |             | issued (ADR-0160 D9; a cited passage opened    |              |
 * |             | from the assistant). A stale one opens the top.|              |
 * | `from`      | Ancestor breadcrumb trail for a record route,  | push (with   |
 * |             | so drilling record→related-record keeps a      | the drill-in) |
 * |             | clickable path back (`Account → #p → Invoice`).|              |
 * | `studio`    | The Studio list an app page was opened from    | with the     |
 * |             | (objectstack#36906): the page draws × back to  | Studio open  |
 * |             | it. Defined by `studioAddress.ts`.             |              |
 *
 * Push-vs-replace rule of thumb: an overlay the user OPENED (form, drawer)
 * pushes one entry so browser Back closes it; passive state that tracks an
 * in-page selection (tab) or transient chrome (palette) replaces, so Back
 * never pages through it.
 *
 * Page-scoped params (`q`, `limit`, `offset`, `view`, `type`, `review`,
 * `package`, …) belong to their page's own contract and are NOT reserved
 * here — but they must not collide with the names above.
 *
 * Two reserved params are DEFINED ELSEWHERE and only re-exported here.
 * `studio` ({@link STUDIO_RETURN_PARAM}) belongs to Studio's one address
 * builder, `studioAddress.ts`. `runAction` (see {@link NAV_RUN_ACTION_PARAM})
 * is the wire encoding of a spec-declared nav slot, written by `@object-ui/layout`'s `resolveHref`, which
 * sits below this package — so the constant lives there and this registry
 * references it rather than restating it. Restating would give the console's
 * hottest collision check a second spelling to drift from, which is the exact
 * failure this file exists to prevent.
 */

/**
 * Record detail drawer over a list (`?recordId=<id>`).
 *
 * The name is shared, deliberately, with the console's internal form route
 * (`/forms/:name?recordId=` → edit that record — objectui#4278): one meaning,
 * "the record this surface is about", on route subtrees that can never both
 * match one URL. `ObjectView` — mounted under `/apps/*` — is this constant's
 * only reader; `/forms/:name` is a top-level route rendering a form and no
 * list. A page-scoped param must still never shadow this name.
 */
export const RECORD_DRAWER_PARAM = 'recordId';

/**
 * The object of the record the drawer's root shows, when it is not the
 * listed object's (objectstack#36015): a lookup chip in the list opens the
 * record it names in the list's drawer. Absent ⇒ the listed object. Read
 * only beside {@link RECORD_DRAWER_PARAM}.
 */
export const RECORD_DRAWER_OBJECT_PARAM = 'recordObject';

/** Global record-form overlay: `new` | `<recordId>` (framework#2604). */
export const RECORD_FORM_PARAM = 'form';

/** Child-task object override for the record-form overlay (objectstack-ai/objectstack#2604 D3). */
export const RECORD_FORM_OBJECT_PARAM = 'formObject';

/**
 * Child-task parent pre-link `"<fkField>:<parentId>"` (objectstack-ai/objectstack#2604 D3),
 * repeated for each value seeded beside it (objectstack#37246).
 */
export const RECORD_FORM_LINK_PARAM = 'formLink';

/** Active record-detail tab (objectui#2257; stable semantic values). */
export const RECORD_DETAIL_TAB_PARAM = 'tab';

/**
 * The AI employee run an agent's Runs tab opens at (objectstack#41776):
 * `?tab=runs&agentRun=<run id>`, the address a record's activity row links
 * the run it names to. Read once by the agent's item page.
 */
export const AGENT_RUN_FOCUS_PARAM = 'agentRun';

/**
 * The record page's enlarged related list, `object.field` — the child object
 * and its FK field (objectstack#27055): the list drawn as a full-width table
 * over the page body. Read by `RecordDetailView` in the column tiers.
 */
export const RECORD_RELATED_ENLARGE_PARAM = 'related';

/**
 * History-state flag beside {@link RECORD_RELATED_ENLARGE_PARAM}: the record
 * view pushed the `?related=` entry, so closing the tab pops it. Not a URL
 * parameter; a navigation that replaces the entry drops it.
 */
export const RECORD_RELATED_ENLARGE_PUSHED_STATE = '__relatedEnlargePushed';

/**
 * History-state flag for the phone nav drawer: the entry was pushed when the
 * drawer opened, so Back closes the drawer and stays on the page, and any
 * other close pops it. Not a URL parameter. Written and read only by
 * `usePhoneNavDrawerHistory`.
 */
export const NAV_DRAWER_OPEN_STATE = '__navDrawerOpen';

/**
 * The phone's comment page over the record page (`?comments=`, objectstack#36076):
 * present and empty, the record's threads; a top-level comment's id, that
 * thread. On the desktop full page (objectstack#36410), a top-level comment's
 * id opens the comment panel at that thread — the link a comment notice
 * carries (plugin-audit writes it, `/{object}/{id}?comments=…`); empty there,
 * it means nothing. Read by `RecordDetailView`.
 *
 * On a list route (objectstack#39086), the phone's comments page over the
 * list, by the same name: present and empty, the threads of the view's
 * records; a top-level comment's id, that thread (with
 * {@link VIEW_COMMENTS_RECORD_PARAM}). Read by `objectViewComments.tsx`.
 */
export const RECORD_COMMENTS_PARAM = 'comments';

/**
 * Beside {@link RECORD_COMMENTS_PARAM} on a list route (objectstack#39086):
 * the record the opened thread is on, whose discussion the thread is read
 * and written through. A thread named without it opens only when the page
 * already holds its card.
 */
export const VIEW_COMMENTS_RECORD_PARAM = 'commentsRecord';

/**
 * Beside {@link RECORD_COMMENTS_PARAM} (objectstack#36410): the comment in
 * that thread to scroll to and mark — a reply a notice is about. Absent, the
 * thread's own comment. Read by `RecordDetailView`; dropped whenever the
 * reader moves to another thread or leaves the comments.
 */
export const RECORD_COMMENT_PARAM = 'comment';

/**
 * On a record route (objectstack#46129): the attachment to open, by its
 * `sys_attachment` id, with its comments beside it. {@link RECORD_COMMENTS_PARAM}
 * and {@link RECORD_COMMENT_PARAM} then name a thread of the FILE, not of the
 * record. The page opens at its attachments tab whatever its layout. A comment
 * notice carries it (plugin-audit writes it); closing the file, or a switch to
 * another tab, drops the three. Read by `RecordDetailView`.
 */
export const RECORD_ATTACHMENT_PARAM = 'attachment';

/**
 * On a record route (ADR-0160 D9): the heading of the record's body to open
 * at, scrolled to and marked — by the `anchor` the body outline issued, which
 * the spec's `headingsOf` derives from the body on the server and here alike.
 * Written by the assistant's citation chips (`onOpenRecord`'s `anchor`). An
 * anchor that names no heading of the record opens it at its top; a
 * `textarea` body, or a heading the field does not draw, opens at the field.
 * Read by `RecordDetailView` (`recordSectionAnchor.ts`).
 */
export const RECORD_SECTION_PARAM = 'section';

/**
 * History-state value beside {@link RECORD_SECTION_PARAM}: a distinct value per
 * chip click, so a second click of the same citation (the same URL) opens the
 * section again. Not a URL parameter; an entry reached by a reload or a shared
 * link carries none and opens the section once.
 */
export const RECORD_SECTION_OPENED_STATE = '__sectionOpened';

/**
 * History-state flag beside {@link RECORD_COMMENTS_PARAM}: the record view
 * pushed this `?comments=` entry, so 「‹」 pops it. Not a URL parameter; an
 * entry reached by a reload or a shared link carries none, and 「‹」 replaces.
 */
export const RECORD_COMMENTS_PUSHED_STATE = '__commentsPushed';

/**
 * History-state flag beside {@link RECORD_COMMENTS_PARAM} on a list route
 * (objectstack#39086): the list page pushed this entry, so 「‹」 and ✕ pop it.
 * Not a URL parameter; an entry reached by a reload or a shared link carries
 * none, and they replace.
 */
export const VIEW_COMMENTS_PUSHED_STATE = '__viewCommentsPushed';

/** Command palette overlay (ADR-0054 Phase 1; alias `cmdk`). */
export const COMMAND_PALETTE_PARAM = 'palette';

/** Keyboard-shortcuts dialog overlay. */
export const KEYBOARD_SHORTCUTS_PARAM = 'shortcuts';

/**
 * Ancestor breadcrumb trail for a record route (`?from=<encoded trail>`).
 * When you drill from one record into a related child record (e.g. an
 * account → one of its invoices), the child URL carries the ancestors that
 * led here so the top-bar breadcrumb can render them as clickable segments
 * (`Account → #parent → Invoice → #child`) and the record body can show an
 * inline "← back to parent" link. Refresh- and share-safe (URL, not history
 * state). Value is a JSON array of {@link RecordTrailEntry}; use
 * {@link encodeRecordTrail} / {@link decodeRecordTrail} / {@link appendRecordTrail}
 * rather than reading it raw.
 */
export const RECORD_TRAIL_PARAM = 'from';

/**
 * Action deep link on an object list (`?runAction=<actionName>`) — the wire
 * encoding of the spec-declared `ObjectNavItemSchema.runAction` nav slot. It
 * opens the named toolbar action's param dialog or confirmation; an action
 * that asks nothing first is not run (the page-address rule).
 *
 * Re-exported, not restated: `@object-ui/layout`'s `resolveHref` is the only
 * writer and owns the definition. Listed in {@link RESERVED_URL_PARAMS} below
 * so the collision check is complete — before objectui#5216 it was a bare
 * literal at both ends and this registry did not know the name existed.
 * Consume it with `useNavRunAction`, never by reading the raw string.
 *
 * On a page route (`/apps/:app/page/:name`, objectstack#40228) the same key
 * names one of the page's own buttons: the `element:button` whose inline
 * action's `name` it carries opens its param dialog or confirmation once the
 * page has drawn it (an action with neither answers nothing: the address
 * opens, it never runs), and the key leaves the address (`replace`). A name
 * no drawn button carries (unknown, or hidden by its node's `visibleWhen`)
 * opens nothing and says nothing. Each navigation that is not a replace carries its own request. Read there
 * by `usePageActionAddress` (`views/pageActionAddress.ts`).
 */
export { NAV_RUN_ACTION_PARAM };

/**
 * The Studio address an app page returns to (`?studio=<address>`,
 * objectstack#36906, epic #36890 decision 15). Re-exported, not restated:
 * `studioAddress.ts` owns the Studio vocabulary and its builders
 * (`withStudioReturn`, `readStudioReturn`); read it through them.
 */
export { STUDIO_RETURN_PARAM };

/**
 * All reserved params, for collision checks (e.g. a lint or a dev-time
 * assertion that a page-scoped param doesn't shadow the console contract).
 */
export const RESERVED_URL_PARAMS: readonly string[] = [
  RECORD_DRAWER_PARAM,
  RECORD_DRAWER_OBJECT_PARAM,
  RECORD_FORM_PARAM,
  RECORD_FORM_OBJECT_PARAM,
  RECORD_FORM_LINK_PARAM,
  RECORD_DETAIL_TAB_PARAM,
  AGENT_RUN_FOCUS_PARAM,
  RECORD_RELATED_ENLARGE_PARAM,
  RECORD_COMMENTS_PARAM,
  RECORD_COMMENT_PARAM,
  RECORD_ATTACHMENT_PARAM,
  VIEW_COMMENTS_RECORD_PARAM,
  RECORD_SECTION_PARAM,
  COMMAND_PALETTE_PARAM,
  KEYBOARD_SHORTCUTS_PARAM,
  RECORD_TRAIL_PARAM,
  NAV_RUN_ACTION_PARAM,
  STUDIO_RETURN_PARAM,
];

/**
 * One ancestor in a record breadcrumb trail (see {@link RECORD_TRAIL_PARAM}).
 * Kept intentionally terse — this rides in the URL, so short keys keep it
 * compact: `o` = object name, `i` = record id, `t` = display title (optional;
 * falls back to a shortened id when absent).
 */
export interface RecordTrailEntry {
  /** Object (table) name of the ancestor record. */
  o: string;
  /** Primary-key id of the ancestor record. */
  i: string;
  /** Human-readable title, truncated. Optional — id is the fallback. */
  t?: string;
}

/** Cap trail depth so deeply-nested drill-ins can't grow the URL unbounded. */
const MAX_TRAIL_DEPTH = 8;
/** Cap per-entry title length so one long name can't bloat the URL. */
const MAX_TRAIL_TITLE = 48;

/**
 * Parse the raw `?from=` value into a validated trail (outermost ancestor
 * first). Returns `[]` for missing/malformed input — a broken trail must
 * never throw or break the page; it just yields no ancestor breadcrumbs.
 */
export function decodeRecordTrail(raw: string | null | undefined): RecordTrailEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is RecordTrailEntry =>
          !!e && typeof e.o === 'string' && e.o.length > 0 && typeof e.i === 'string' && e.i.length > 0,
      )
      .slice(-MAX_TRAIL_DEPTH)
      .map((e) => ({
        o: e.o,
        i: e.i,
        ...(typeof e.t === 'string' && e.t.trim() ? { t: e.t.trim().slice(0, MAX_TRAIL_TITLE) } : {}),
      }));
  } catch {
    return [];
  }
}

/**
 * Serialize a trail into the string stored under `?from=`. Callers pass the
 * result to `URLSearchParams.set`, which handles percent-encoding.
 */
export function encodeRecordTrail(trail: RecordTrailEntry[]): string {
  return JSON.stringify(trail.slice(-MAX_TRAIL_DEPTH));
}

/**
 * Append the current record to an existing raw trail, producing the value to
 * store under `?from=` when navigating into a child record. Dedupes a trailing
 * self-reference (re-entering the same record shouldn't stack duplicate
 * crumbs) and caps depth.
 */
export function appendRecordTrail(
  rawCurrent: string | null | undefined,
  entry: RecordTrailEntry,
): string {
  const trail = decodeRecordTrail(rawCurrent);
  const last = trail[trail.length - 1];
  if (!last || last.o !== entry.o || last.i !== entry.i) {
    trail.push({
      o: entry.o,
      i: entry.i,
      ...(entry.t && entry.t.trim() ? { t: entry.t.trim().slice(0, MAX_TRAIL_TITLE) } : {}),
    });
  }
  return encodeRecordTrail(trail);
}

/**
 * Build the `/apps/:app/:object/record/:id` href for one ancestor in a trail,
 * carrying the ancestors that precede it so clicking that breadcrumb lands on
 * the ancestor record with ITS own trail intact.
 */
export function buildRecordTrailHref(
  baseAppUrl: string,
  entry: RecordTrailEntry,
  ancestorsBefore: RecordTrailEntry[],
): string {
  const url = `${baseAppUrl}/${entry.o}/record/${encodeURIComponent(entry.i)}`;
  if (ancestorsBefore.length === 0) return url;
  const sp = new URLSearchParams();
  sp.set(RECORD_TRAIL_PARAM, encodeRecordTrail(ancestorsBefore));
  return `${url}?${sp.toString()}`;
}

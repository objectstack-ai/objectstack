/**
 * Permanent redirects for the generated reference pages that left this site.
 *
 * The platform and wire-contract namespaces of the generated reference
 * (`/docs/references/{api,identity,…}`) are published as plain markdown in the
 * repository instead (ruling record 7240383685; the list is
 * `REPO_REFERENCE_CATEGORIES` in `packages/spec/scripts/lib/reference-placement.ts`).
 * Their URLs are written into published packages, the spec's own JSDoc and other
 * sites, and an npm tarball outlives any in-repo fix, so every one of them keeps
 * answering a permanent redirect — to the same table on GitHub.
 *
 * ## Derived, never listed
 *
 * The rows are read from the folder the generator writes,
 * `packages/spec/docs/references/<category>/<page>.md`: one exact row per page,
 * then one catch-all per category that sends the category URL, and any page
 * URL with no page behind it now, to the category's folder on GitHub. A page
 * the generator stops emitting therefore still lands on its module, never on a
 * 404. Moving a category back onto the site removes its folder and so its rows.
 *
 * ## Two hand rows, both first
 *
 * - `shared/protection` is the page the platform's own lock notices linked to.
 *   Its reader is an administrator who met a locked item, so it lands on the
 *   hand-written explanation, `/docs/permissions/locked-items`, not on the
 *   property table (seat ruling on the move card, claim 7243180098).
 * - The `references/cloud/*` pages that moved into `marketplace/` and `system/`
 *   used to redirect to those site pages; they point at the repo copies now,
 *   so no old URL pays a second hop.
 *
 * ## Why a module of its own
 *
 * It reads the filesystem, and `redirects.mjs` must not: `lib/site.ts` and
 * `lib/layout.shared.tsx` import origins from that module into code the
 * browser bundle can reach. Only `next.config.mjs` (at build time) and
 * `scripts/check-docs-redirects.mjs` import this one.
 *
 * Every row is listed for both spellings a reader can hold: the public
 * `/docs/...` and the `/en/docs/...` every page was prerendered under (the
 * default locale, hidden from public URLs by `proxy.ts`); Next evaluates
 * `redirects()` before the proxy.
 */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo-relative folder the generator writes the repo-published pages to. */
export const REPO_REFERENCES_REL = 'packages/spec/docs/references';

/** The repository's web root, default branch. */
export const REPO_WEB_ROOT = 'https://github.com/objectstack-ai/objectstack';
export const REPO_BLOB_BASE = `${REPO_WEB_ROOT}/blob/main/${REPO_REFERENCES_REL}`;
export const REPO_TREE_BASE = `${REPO_WEB_ROOT}/tree/main/${REPO_REFERENCES_REL}`;

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The two spellings of every docs URL (see the header). */
const PATH_PREFIXES = ['', '/en'];

/** Old URL path -> on-site destination, checked against `content/docs` by the gate. */
const ON_SITE = [['/docs/references/shared/protection', '/docs/permissions/locked-items']];

/** Old URL path -> repo page (category/page), for pages that moved before this table existed. */
const EARLIER_MOVES = [
  ['/docs/references/cloud/marketplace', 'marketplace/marketplace'],
  ['/docs/references/cloud/package', 'marketplace/package'],
  ['/docs/references/cloud/package-version', 'marketplace/package-version'],
  ['/docs/references/cloud/template-manifest', 'marketplace/template-manifest'],
  ['/docs/references/cloud/environment-artifact', 'system/environment-artifact'],
];

/**
 * `category` -> its page slugs, read from the generator's output folder.
 * Sorted, so the table is a pure function of the folder's contents.
 *
 * A missing folder, or one with no category in it, throws. The alternative is
 * an empty table: the site would build, serve none of these redirects and say
 * nothing, and every old reference URL would answer 404.
 */
export function repoReferencePages(root = REPO_ROOT) {
  const dir = join(root, REPO_REFERENCES_REL);
  const missing = (what) =>
    new Error(
      `reference-redirects: ${what}, so the redirect table for the moved reference pages would be empty. ` +
        'Generate it with `pnpm --filter @objectstack/spec gen:docs`.',
    );
  if (!existsSync(dir)) throw missing(`${REPO_REFERENCES_REL} does not exist`);
  const out = new Map();
  for (const entry of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const slugs = readdirSync(join(dir, entry.name))
      // A `<page>.part-N.md` continues a page split for GitHub rendering; it had
      // no site URL of its own, and the page's row already lands on part 1,
      // which lists every part.
      .filter((f) => f.endsWith('.md') && f !== 'README.md' && !/\.part-\d+\.md$/.test(f))
      .map((f) => f.slice(0, -'.md'.length))
      .sort();
    out.set(entry.name, slugs);
  }
  if (out.size === 0) throw missing(`${REPO_REFERENCES_REL} holds no category folder`);
  return new Map([...out].sort(([a], [b]) => a.localeCompare(b)));
}

/** Build the table from a page map — exported for the gate's self-test fixtures. */
export function buildReferenceRedirects(pages) {
  const onSiteSources = new Set(ON_SITE.map(([source]) => source));
  const rows = [
    ...ON_SITE,
    ...EARLIER_MOVES.map(([source, page]) => [source, `${REPO_BLOB_BASE}/${page}.md`]),
  ];
  for (const [category, slugs] of pages) {
    for (const slug of slugs) {
      const source = `/docs/references/${category}/${slug}`;
      if (!onSiteSources.has(source)) rows.push([source, `${REPO_BLOB_BASE}/${category}/${slug}.md`]);
    }
  }
  // Catch-alls last: `:path*` also matches the bare category URL.
  for (const category of pages.keys()) {
    rows.push([`/docs/references/${category}/:path*`, `${REPO_TREE_BASE}/${category}`]);
  }
  return PATH_PREFIXES.flatMap((prefix) => rows.map(([source, destination]) => [`${prefix}${source}`, destination]));
}

export const referenceRedirects = buildReferenceRedirects(repoReferencePages());

// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where each category's generated reference pages are published: on the docs
 * site, or as plain markdown in this repository.
 *
 * ## Why two places
 *
 * The docs site carried a generated property table for every module of the
 * spec. The maintainer ruled (on the docs-content audit, decision card for the
 * deploy-size work; ruling record 7240383685)
 * 「只撤平台和接口类,留编写类」: the reference pages an app
 * AUTHOR reads — data, UI, automation, security, AI — stay on the site; the
 * platform and wire-contract namespaces below leave it. Their readers write
 * plugins or integrate with the wire protocol, have the package installed, and
 * read the same table just as well on GitHub, which renders a plain `.md` table.
 * The site stops paying for two hundred-odd prerendered pages per deploy.
 *
 * So the generator keeps producing every page, from the same JSON Schema walk,
 * and this module decides only WHERE a category's pages go and how a link
 * between two pages is spelled once the two can sit in different places.
 *
 * ## The one list
 *
 * `REPO_REFERENCE_CATEGORIES` is the single declaration. Everything else is
 * derived from it or from the pages the generator writes: the repo folder's
 * contents, the docs site's permanent redirects (`apps/docs/redirects.mjs`
 * walks the folder this module names), and the link spelling below. Moving a
 * category back onto the site is deleting its name here and regenerating.
 */

/** The categories whose pages are published as repo markdown, not site pages. */
export const REPO_REFERENCE_CATEGORIES: ReadonlySet<string> = new Set([
  'api',
  'identity',
  'integration',
  'kernel',
  'marketplace',
  'qa',
  'shared',
  'studio',
  'system',
]);

/** Repo-relative folder the repo-published pages are written to. */
export const REPO_REFERENCES_REL = 'packages/spec/docs/references';

/** The page a category folder opens on GitHub, and the folder's own overview. */
export const REPO_INDEX_FILE = 'README.md';

/** The repository the GitHub links below point into, on its default branch. */
export const REPO_WEB_ROOT = 'https://github.com/objectstack-ai/objectstack';
export const REPO_BLOB_BASE = `${REPO_WEB_ROOT}/blob/main/${REPO_REFERENCES_REL}`;
export const REPO_TREE_BASE = `${REPO_WEB_ROOT}/tree/main/${REPO_REFERENCES_REL}`;

/**
 * The docs site's origin, for links FROM a repo page back to the site. Must
 * equal `DOCS_SITE_ORIGIN` in `apps/docs/redirects.mjs`; the pin in
 * `reference-placement.test.ts` holds the two equal.
 */
export const DOCS_SITE_ORIGIN = 'https://objectstack.ai';

export type Placement = 'site' | 'repo';

export function placementOf(category: string): Placement {
  return REPO_REFERENCE_CATEGORIES.has(category) ? 'repo' : 'site';
}

/** Where the page being rendered lives — the "from" side of every link on it. */
export interface LinkOrigin {
  placement: Placement;
  /** The page's own category; a repo page links a sibling by bare file name. */
  category: string;
}

const REFERENCE_ROUTE = /^\/docs\/references\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\/?$/;

/**
 * Spell one `/docs/...` link target for a page published at `from`.
 *
 * - a reference page that stays on the site: unchanged from a site page, the
 *   site's absolute URL from a repo page;
 * - a reference page published in the repo: the GitHub URL from a site page,
 *   a relative `.md` path from a repo page (GitHub resolves it on the same
 *   branch the reader is viewing);
 * - any other docs page: unchanged from a site page, absolute from a repo page.
 *
 * The `#anchor` is carried over untouched. The generator's anchors are the
 * schema name lowercased (`anchorFor` in `format-type.ts`), which is also what
 * GitHub derives from the `## SchemaName` heading, so a deep link lands on the
 * same section in either place.
 */
export function spellDocsLink(target: string, from: LinkOrigin): string {
  const hashAt = target.indexOf('#');
  const route = hashAt === -1 ? target : target.slice(0, hashAt);
  const anchor = hashAt === -1 ? '' : target.slice(hashAt);

  const m = route.match(REFERENCE_ROUTE);
  if (m && placementOf(m[1]) === 'repo') {
    const [, category, slug] = m;
    const file = slug ? `${slug}.md` : REPO_INDEX_FILE;
    if (from.placement === 'repo') {
      return `${category === from.category ? '' : `../${category}/`}${file}${anchor}`;
    }
    return slug ? `${REPO_BLOB_BASE}/${category}/${file}${anchor}` : `${REPO_TREE_BASE}/${category}${anchor}`;
  }

  return from.placement === 'repo' ? `${DOCS_SITE_ORIGIN}${target}` : target;
}

/**
 * Rewrite every docs-site link on a rendered page for where the page lives.
 *
 * The page body is rendered once, with site routes (`/docs/...`) — the shape
 * every renderer in this folder already produces — and this pass respells the
 * targets. Two spellings carry a target: a markdown link `](/docs/...)` and a
 * JSX attribute `href="/docs/..."`. Fenced code blocks are left alone; a link
 * inside one is example text, not navigation.
 */
export function placeDocsLinks(markdown: string, from: LinkOrigin): string {
  let inFence = false;
  return markdown
    .split('\n')
    .map(line => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line
        .replace(/\]\((\/docs\/[^)\s]*)\)/g, (_, t: string) => `](${spellDocsLink(t, from)})`)
        .replace(/href="(\/docs\/[^"\s]*)"/g, (_, t: string) => `href="${spellDocsLink(t, from)}"`);
    })
    .join('\n');
}

/** One entry of a category's declared page list: a page slug, or a `---Section---` separator. */
export interface RepoCategoryReadmeInput {
  category: string;
  /** The category's title (`CATEGORIES` in `build-docs.ts`). */
  title: string;
  /** The page's H1 — what the site used as the page title. */
  heading: string;
  /** The declared page list, separators included — the list a site `meta.json` would carry. */
  pages: readonly string[];
  /** The sidebar label of one page. */
  label: (slug: string) => string;
  /** The page's source file, repo-relative, or undefined for the `misc` bucket. */
  source: (slug: string) => string | undefined;
  /** The "do not edit" line, from `generated-output.ts`. */
  banner: string;
}

/**
 * A repo category's `README.md` — what GitHub shows when a reader opens the
 * folder, and the target the old `/docs/references/<category>` URL redirects
 * to. It lists the SAME declared pages the site's card grid listed, grouped
 * under the same section headings the sidebar used.
 */
export function renderRepoCategoryReadme(input: RepoCategoryReadmeInput): string {
  let md = `# ${input.heading}\n\n`;
  md += input.banner;
  md += `The protocol schemas of the ${input.category} layer of ObjectStack, importable from \`@objectstack/spec/${input.category}\`.\n\n`;
  md += `These reference pages are generated from the Zod sources in \`packages/spec/src/${input.category}/\` and kept in\n`;
  md += `the repository rather than on the docs site (${DOCS_SITE_ORIGIN}/docs/references lists the modules that\n`;
  md += `stay there).\n\n`;
  let open = false;
  for (const entry of input.pages) {
    const section = entry.match(/^---(.+)---$/);
    if (section) {
      md += `${open ? '\n' : ''}## ${section[1]}\n\n`;
      open = true;
      continue;
    }
    const source = input.source(entry);
    md += `- [${input.label(entry)}](${entry}.md)${source ? ` — \`${source}\`` : ''}\n`;
    open = true;
  }
  return md;
}

export interface RepoRootReadmeCategory {
  category: string;
  title: string;
  blurb: string;
  pages: number;
}

/** The folder's own `README.md`: which modules live here, and why. */
export function renderRepoRootReadme(categories: readonly RepoRootReadmeCategory[], banner: string): string {
  let md = `# Platform and wire-contract references\n\n`;
  md += banner;
  md += `Generated property references for the \`@objectstack/spec\` modules that plugin authors and integrators read:\n`;
  md += `the wire protocol, the kernel and plugin contracts, and the platform's own configuration. Each page lists a\n`;
  md += `module's schemas with their keys, types, defaults and descriptions, generated from the Zod sources by\n`;
  md += `\`packages/spec/scripts/build-docs.ts\`.\n\n`;
  md += `The references an app author reads (data, UI, automation, security, AI) are on the docs site at\n`;
  md += `${DOCS_SITE_ORIGIN}/docs/references. The installed \`@objectstack/spec\` package carries the same schemas as\n`;
  md += `Zod sources and JSON Schema, at the version your project uses.\n\n`;
  md += `| Module | Pages | Description |\n`;
  md += `| :--- | ---: | :--- |\n`;
  for (const c of [...categories].sort((a, b) => a.category.localeCompare(b.category))) {
    md += `| [${c.title}](${c.category}/${REPO_INDEX_FILE}) | ${c.pages} | ${c.blurb.replace(/\|/g, '\\|')} |\n`;
  }
  return md;
}

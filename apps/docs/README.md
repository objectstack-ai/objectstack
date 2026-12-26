# ObjectStack Documentation Site

This is the documentation site for the ObjectStack Protocol, built with [Fumadocs](https://fumadocs.dev/) and Next.js.

## Structure

```
Repository Root:
├── content/docs/     # Documentation content (MDX files)
│   ├── concepts/
│   ├── references/
│   └── specifications/

apps/docs/
├── app/              # Next.js app directory
│   ├── docs/         # Documentation pages
│   ├── layout.tsx    # Root layout
│   └── source.ts     # Fumadocs source loader
├── source.config.ts  # Fumadocs collection config (references ../../content/docs)
├── next.config.mjs   # Next.js configuration
├── tailwind.config.js
├── postcss.config.mjs
└── package.json
```

## Development

```bash
# From repository root
pnpm docs:dev

# Or from apps/docs
pnpm dev
```

## Building

A build has to be told which version it describes, and stops if it is not:

```bash
# From repository root
OS_DOCS_CHANNEL=next pnpm docs:build

# Or from apps/docs
OS_DOCS_CHANNEL=next pnpm build
```

- `next`: the development version, which is what `main` is. CI builds this one. Only `pnpm dev`
  fills it in for you, because a preview is of your working tree and is never published.
- `released`: the version npm serves as `latest`.

The release number is not typed anywhere: `docs-version-inputs.mjs` reads the newest stable heading
of `packages/spec/CHANGELOG.md`. `lib/version.ts` owns the sentence the pages, the Markdown routes,
`/llms.txt` and `/llms-full.txt` show.

To serve what you built: `pnpm docs:start` from the repository root, or `pnpm start` here.

## Deployment

`.github/workflows/docs-deploy.yml` publishes the latest release to objectstack.ai. A docs change on
`main` is on the site after the next release; until then its text is `content/docs` on GitHub. How a
page is corrected sooner: [`docs/releases-maintenance.md`](../../docs/releases-maintenance.md#the-docs-site).

The site code here is always `main`'s, so the home page, the navigation and the redirect targets may
link only to pages that the latest release has: a link to a page only `main` has passes CI and answers
404 on objectstack.ai until the next release.

## Features

- 📝 **MDX Support**: Write documentation with React components
- 🎨 **Tailwind CSS v4**: Modern styling with Tailwind
- 🔍 **Search**: Built-in search functionality (⌘K)
- 🌗 **Dark Mode**: Automatic theme switching
- 📱 **Responsive**: Mobile-friendly design
- 🚀 **Static Generation**: All 136 pages pre-rendered for optimal performance

## Content Management

Documentation content is stored in the repository root at `/content/docs/` (shared location) with the following structure:

- `concepts/` - Core concepts and architecture
- `references/` - API and schema references
- `specifications/` - Detailed specifications

Each directory can have a `meta.json` file to configure navigation order and labels.

**Note**: The content is stored at the root level to allow sharing with other tools and workflows. The Next.js app in `apps/docs/` references this content via relative path in `source.config.ts`.

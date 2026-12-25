# create-objectstack

Scaffold a new [ObjectStack](https://objectstack.ai) project in seconds.

```bash
npm create objectstack@latest my-app
```

**TypeScript:** use `moduleResolution` `node16`, `nodenext` or `bundler`. The legacy `node10` resolution (`"node"`) ignores `exports`, so it cannot resolve this package's subpath imports and is not supported. See [Module resolution](https://objectstack.ai/docs/plugins/development#module-resolution).

## Usage

```bash
# Create a project in a new directory (asks: Starter app or blank, and languages)
npx create-objectstack my-app

# Name the template and the languages, and nothing is asked
npx create-objectstack my-app --template blank --locale zh-Hans,en

# Scaffold in the current directory
npx create-objectstack

# Skip automatic dependency installation
npx create-objectstack my-app --skip-install
```

## Templates

| Template | Source | Description |
| --- | --- | --- |
| `starter` *(default, recommended)* | bundled (offline) | Companies, contacts and help articles, with tasks and notes from the platform in the menu — ready to extend |
| `blank` | bundled (offline) | An empty project: no app, no objects, ready for your own |

Without `--template`, a terminal run asks which one to start from; a
non-interactive run (a script, CI, a pipe) gets `starter`. Both are bundled
inside the npm package, so scaffolding never needs network access. The
Starter's app is the platform's Starter app (`examples/app-starter` in the
ObjectStack repository), copied in at build time: a project scaffolded today
and an environment that installed the Starter hold the same companies,
contacts and help articles.

> **`-t blank` changed meaning in this release.** It used to scaffold the
> companies, contacts and help articles; it now scaffolds an empty project,
> with no app and no objects. A script that wants the old project passes
> `-t starter`, or names no template.

The remote content templates (`todo`, `compliance`, `content`, `contracts`,
`procurement`) have been **retired** — they were delisted from the ObjectStack
template marketplace and are no longer maintained. Asking for one by name tells
you so rather than failing as an unknown template.

## Options

| Option | Description |
| --- | --- |
| `[name]` | Project name (defaults to current directory name) |
| `-t, --template <name>` | `starter` or `blank`. Without it a terminal run asks; a non-interactive run gets `starter` |
| `--locale <tags>` | Languages to generate, comma-separated (`zh-Hans,en`); the first is the project's default. `all` generates every language the template ships. Without it a terminal run asks, suggesting your system language; a non-interactive run (a script, CI, a pipe) generates every language |
| `--skip-install` | Skip dependency installation |
| `--skip-skills` | Skip installing the ObjectStack AI skills bundle |
| `-V, --version` | Show version |
| `-h, --help` | Show help |

## What it does

1. Copies the template into the target directory and rewrites its identity:
   `package.json` name, `objectstack.manifest.json` name/displayName, the
   `objectstack.config.ts` manifest literals, and the README title. A
   **namespace** is derived from the project name (`my-app` → `my_app`) and
   every name in the template is re-prefixed to match, the references to
   them included (the Starter's company object becomes `my_app_company`). The
   Starter is the blank template with the Starter app's `src/` laid over it, its names moved onto
   the project's the same way.
   Then only the chosen languages are kept: the other translation files are
   deleted, and `i18n.supportedLocales` / `i18n.defaultLocale` in
   `objectstack.config.ts` and the README's "Languages" section name the
   choice. When the default is not English, `i18n.sourceLocale: 'en'` records
   that the objects' own labels are written in English.
2. Installs dependencies (pnpm if available, otherwise npm). They include
   `@objectstack/skills`, the ObjectStack AI skills catalog, at the same
   version as `@objectstack/spec`.
3. Installs that catalog for **one** coding agent, from `node_modules` —
   `npx -y skills@1.7.2 experimental_sync --agent claude-code --copy -y` — so
   the skills teach the version the project runs, never the repository's
   unreleased `main`. One agent and `--copy`, so the catalog lands as real
   files in exactly one directory (`.claude/skills/`) and a scaffolded project
   commits it once; `src/skills-install.ts` carries the measurement. The
   closing summary prints the same command for any other runtime, and for
   re-installing after an upgrade. With `--skip-install` nothing is in
   `node_modules` yet, so no skills are installed and the summary says how to
   get them.
4. Writes `AGENTS.md` and `.github/copilot-instructions.md` with the project
   conventions — unless the template ships its own.

## What Gets Generated (starter)

```
my-app/
├── objectstack.config.ts        # defineStack() entry point
├── objectstack.manifest.json    # name, namespace, version
├── package.json
├── tsconfig.json
├── .gitignore
├── README.md
├── AGENTS.md                    # conventions for coding agents
└── src/
    ├── objects/                 # companies, contacts and help articles:
    │   ├── index.ts             # the platform's Starter app, as source
    │   ├── company.object.ts
    │   ├── contact.object.ts
    │   └── article.object.ts
    ├── views/                   # a grid and a board for companies and
    │                            # contacts, a grid for articles
    ├── data/                    # sample companies, contacts and articles
    ├── datasets/, dashboards/   # company and contact counts, the Overview
    ├── apps/starter.app.ts      # the menu: companies, contacts, articles,
    │                            # the platform's tasks and notes, the Overview
    ├── knowledge/               # the help articles, searchable by meaning
    ├── security/                # the member and staff permission sets
    ├── translations/            # one file per chosen language
    ├── actions/index.ts         # an empty barrel for each directory
    ├── flows/index.ts           # `objectstack generate` writes into,
    ├── skills/index.ts          # already wired into objectstack.config.ts
    └── picklists/index.ts
```

The `blank` template writes the same shell with every `src/` directory an
empty barrel, except `translations/`: no app and no objects of its own.

Next steps inside the project:

```bash
npm run dev        # start the dev server
npm run validate   # verify metadata: schema + predicates + bindings
```

See the docs:
[Your First Project](https://objectstack.ai/docs/getting-started/your-first-project).

## Library subpath

`create-objectstack/created-summary` (the "what was written" tree summary that
`objectstack init` reuses) is **ESM-only**: the package is `"type": "module"`
and the subpath declares only an `import` condition. Load it with `import`;
`require()` is refused with `ERR_PACKAGE_PATH_NOT_EXPORTED`.

## License

Apache-2.0. See [LICENSING.md](../../LICENSING.md).

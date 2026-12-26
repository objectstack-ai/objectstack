import { defineStack } from '@objectstack/spec';
import * as objects from './src/objects/index.js';
import * as views from './src/views/index.js';
import * as actions from './src/actions/index.js';
import * as flows from './src/flows/index.js';
import * as dashboards from './src/dashboards/index.js';
import * as apps from './src/apps/index.js';
import * as skills from './src/skills/index.js';
import * as picklists from './src/picklists/index.js';
import * as permissions from './src/security/index.js';
import * as datasets from './src/datasets/index.js';
import * as forms from './src/forms/index.js';
// Sample rows, knowledge sources and translations are not directories
// `objectstack generate` writes into; their barrels are read the same way.
import * as data from './src/data/index.js';
import * as knowledge from './src/knowledge/index.js';
import * as translations from './src/translations/index.js';

// Every value a barrel exports, as the list a stack key takes: typed by what
// the barrel exports, and an empty list while it exports nothing yet.
const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);

// This file is a MODULE, and the whole module is the stack: the default
// export below is the base, and every NAMED export is merged onto it as a
// top-level stack key under its own name. A helper exported from here is
// therefore read as a stack key and the build refuses it — keep helpers in a
// sibling module and import them. Only names the stack schema declares
// (onEnable, functions, the collections) belong here as named exports.
export default defineStack({
  manifest: {
    id: 'com.example.blank',
    namespace: 'blank',
    version: '0.1.0',
    type: 'app',
    name: 'Blank',
    description: 'An empty project: no app, no objects, ready for your own.',
    // Protocol compatibility range: the metadata-protocol major this app is
    // authored against. The runtime checks it before it loads anything, so a
    // runtime outside the range refuses this app at the boundary with the exact
    // migration command instead of crashing later. Scaffolding stamped it to
    // match the ObjectStack version you installed — change it when you
    // deliberately move to a new protocol major, not to silence a mismatch.
    // Guide: https://objectstack.ai/docs/upgrading
    engines: { protocol: '^19' },
  },

  // `automation` backs flow execution and materializes any declarative
  // `connectors:` entry into a live, dispatchable connector at boot. A
  // connector executor you add to `plugins:` registers its provider factory
  // with it — without `automation` loaded it has nowhere to register and boot
  // fails, so keep this capability whenever `plugins:` lists a connector.
  //
  // `triggers` fires a flow that starts on a record change, the kind
  // `objectstack generate flow NAME` writes: without it this config stops
  // loading once it holds such a flow. It can go if this project will never
  // hold one.
  //
  // `approvals` is what the Workbench's 审批 menu and a flow's approval step read.
  requires: ['automation', 'triggers', 'approvals'],

  // No `plugins:` yet, on purpose. A plugin is code, and code is the one thing
  // a template install cannot copy: an app with an entry in `plugins:` installs
  // only as a managed package, never as an editable copy (`installModes:
  // ['unmanaged']`, how a marketplace trial is installed). So the scaffold adds
  // none until the app needs one.
  //
  // To call an external system from a flow as pure metadata, add a
  // `connectors:` entry naming `provider: 'rest' | 'openapi' | 'mcp'`, install
  // that provider's package (`@objectstack/connector-rest`, `-openapi`, `-mcp`)
  // and list its executor here, e.g. `plugins: [new ConnectorRestPlugin()]`.
  // Security: a declarative `mcp` stdio transport spawns a local process from
  // metadata, so it is denied by default — opt in per host with
  // `new ConnectorMcpPlugin({ declarativeStdio: ['<trusted-command>'] })`.
  // Authoring guide: https://objectstack.ai/docs/automation/connectors

  // Every directory `objectstack generate` writes into is wired here: its
  // index.ts exports what the directory holds, and each list below hands
  // those exports to the stack. `objectstack generate view NAME` adds a file
  // and one export line, and the view is part of this stack with no edit to
  // this file. A directory that is not wired here is never loaded, and
  // `objectstack validate` neither counts nor checks what it holds. The one
  // exception is a package this project holds: a folder in `packages` named
  // after the id its index.ts declares is loaded with no line here.
  objects: exportsOf(objects),
  views: exportsOf(views),
  actions: exportsOf(actions),
  flows: exportsOf(flows),
  dashboards: exportsOf(dashboards),
  apps: exportsOf(apps),
  skills: exportsOf(skills),
  picklists: exportsOf(picklists),
  permissions: exportsOf(permissions),
  datasets: exportsOf(datasets),
  forms: exportsOf(forms),

  // Sample rows (src/data/): each boot inserts a row that is missing and
  // leaves one that exists as it is. A list written in place, so a seed kept
  // outside src/data/ can be listed beside them.
  data: [...exportsOf(data)],

  // Knowledge sources (src/knowledge/). One needs no entry in `requires`: the
  // source itself brings the knowledge service, which serves it only once an
  // embedder provider is saved in Settings and the server restarted. Until
  // then the source is held, and nothing is indexed or sent anywhere.
  knowledgeSources: Object.values(knowledge),

  // The languages chosen when this project was created, written out: the
  // app's own languages, the ones its translations cover. The Console's
  // language menu offers every platform language, not only these: pick one
  // not listed here and the Console's own text follows it, while this app's
  // content shows in `defaultLocale`, and the menu marks that language `*`.
  // `defaultLocale` is the one a user who has not picked a language gets. Your
  // objects' own labels are written in English, the source language.
  // `zh-Hans` is the tag for Simplified Chinese; `zh-CN` is only read as an
  // alias of it. To add or drop a language, see "Languages" in README.md.
  i18n: {
    defaultLocale: 'en',
    supportedLocales: ['en', 'zh-Hans', 'zh-Hant', 'es', 'ar', 'fr', 'pt-BR', 'ru', 'de', 'ja', 'ko'],
    fallbackLocale: 'en',
  },

  // The translations (src/translations/, one file per language, put into one
  // bundle): `objectstack generate` writes the source language only, so a
  // label it adds is untranslated until you add it to each language's file —
  // `pnpm i18n:check` lists what is missing.
  translations: Object.values(translations),
});

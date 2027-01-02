# ObjectStack

**Your coding agent writes the business app. You can read every rule it wrote.**

The open-source runtime for business management software, from a one-page tracker to CRM and ERP. The agent writes a
short, typed definition; ObjectStack runs it as a working app, on your own database.

**[Try it](#quick-start)** · [How it differs](#how-it-differs) · [Docs](https://objectstack.ai/docs) · [Videos](https://www.objectos.ai/en/videos/) · [The ontology is the software](https://objectstack.ai/blog/the-ontology-is-the-software)

<p align="center">
  <a href="https://www.objectos.ai/en/videos/claude-code-tutorial/">
    <img src="docs/screenshots/readme-hero.webp" width="850" alt="A 26-second silent recording, cut and sped up. A request for an equipment loan tracker is typed into Claude Code. Claude Code writes the app, which really took 2 minutes 9 seconds. Validation reports a mistake and the definition is fixed. The app opens with a device list and a board by status. Return is clicked on a loan and the return date fills in. A second request asks for the status to follow the loan, and the projector then moves from On loan to Available. It closes on: You say it. AI writes it. You approve it.">
  </a>
  <br>
  <sub><a href="https://www.objectos.ai/en/videos/claude-code-tutorial/"><b>▶ Watch the whole build (1 min 51 s)</b></a> · A real Claude Code session, cut and sped up. The first version took 2 min 9 s.</sub>
</p>

AI can write business software fast. The hard part is running it: who may see what, who approved this, what breaks
when it changes. With ObjectStack the agent writes a definition of the business instead of a codebase, and the runtime
turns it into the app. Permissions, approvals and the audit trail are enforced by that runtime, not by code the AI wrote.

## How it differs

| If you would otherwise… | With ObjectStack |
| :--- | :--- |
| **Have AI write the code** | The agent writes a short definition, not a codebase, so there is far less to review. The tenth app is one more definition, not a tenth codebase. |
| **Use a low-code builder** | Most builders keep the app as settings inside the tool. Here it is text in your Git repository: an agent can write all of it, and you review each change as a diff. |
| **Start from a backend service** | A backend service gives you data, sign-in and an API, and you build the app on top. Here the screens, approvals, automation and reports come from the same definition. |
| **Buy or adapt a CRM or ERP** | You describe your own process instead of adapting a finished product to it. Those products are more mature and bring more ready-made modules, and some can also be extended in code. |

The bundled [example CRM](./examples/app-crm), with its objects, screens, dashboard, lead-conversion flow and permissions,
is small enough for an agent to read whole before it changes anything.

[The full comparison, and where the others are stronger](https://objectstack.ai/docs/concepts/compare)

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark) and (max-width: 600px)" srcset="docs/screenshots/architecture-phone-dark.svg">
    <source media="(max-width: 600px)" srcset="docs/screenshots/architecture-phone-light.svg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/architecture-dark.svg">
    <img src="docs/screenshots/architecture-light.svg" width="850" alt="Your coding agent writes one definition in TypeScript: objects, permissions, flows, actions, screens and translations. It is validated, then runs in the open-source ObjectStack runtime. People in the Console, AI agents over MCP and other systems over the REST API pass the same sign-in and permission checks. Data stays in your own PostgreSQL, MySQL or SQLite. Hosting, a built-in AI assistant and support are commercial and separate.">
  </picture>
</p>

Every app is also an MCP server, on by default. An agent can do what its person can do, and no more.
[Connect one](https://objectstack.ai/docs/ai/connect-mcp)

<p align="center">
  <a href="https://www.objectos.ai/en/videos/objectstack-overview/"><b>▶ See a full app: four views of the same tasks, an approval, and a read-only key refused (1 min 46 s)</b></a>
</p>

## Quick start

Tell Claude Code, Cursor or another coding agent:

```text
Build me an equipment loan tracker
with ObjectStack.
Start with: npm create objectstack@latest
```

Swap in what your business needs. Something not right? Say so, and the agent changes it. You need Node.js 22 or later.

<details>
<summary>Other ways to run it: by hand, no project yet, Docker, Postgres, working on the framework</summary>

**Create a project by hand**

```bash
npm create objectstack@latest my-app
cd my-app
npm run dev
```

Open `http://localhost:3000/_console/`. The [quick start guide](https://objectstack.ai/docs/getting-started/quick-start) walks through it.

**Run the platform with no project yet**

```bash
npm i -g @objectstack/cli
os start
```

Open `http://localhost:3000/_console/`. With no artifact to load, `os start` boots an empty kernel and you install apps from the Console marketplace ([`os start`](https://objectstack.ai/docs/deployment/cli#os-start)).

**Run a compiled app in the official image**

```bash
docker run -p 8080:8080 \
  -v "$PWD/dist/objectstack.json:/srv/app/objectstack.json:ro" \
  -e OS_DATABASE_URL -e OS_AUTH_SECRET -e OS_SECRET_KEY \
  ghcr.io/objectstack-ai/objectstack:latest
```

Export the three variables first. `latest` is for trying it; pin an exact `X.Y.Z` tag in production ([image README](./docker/README.md)).

**Ship a scaffolded app with Postgres**

```bash
docker build -t my-app .
docker compose up -d
```

Run it inside the scaffolded project ([Self-hosting](https://objectstack.ai/docs/deployment/self-hosting)).

**Work on the framework itself**

```bash
git clone https://github.com/objectstack-ai/objectstack.git
```

Then follow [CONTRIBUTING.md](./CONTRIBUTING.md#getting-started).

</details>

## Built with ObjectStack

Two open-source applications, each one a set of definitions you can read and change:

- **[HotCRM](https://github.com/objectstack-ai/hotcrm)**: Sales CRM, from the first lead to the signed contract: leads, opportunities, quotes, orders, contracts and forecasts
- **[HotERP](https://github.com/objectstack-ai/hoterp)** (preview): ERP for small and mid-size manufacturers and traders: stock, purchasing, sales, production, quality, bills and payments

## Why you can trust what the AI wrote

1. **Structural mistakes are caught before the app runs.** Validation names the place and the fix, and the agent corrects
   itself. A misunderstood requirement can still get through, which is why you look at the running app and say what to change.
2. **The rules do not depend on the AI's code.** The runtime checks permissions on every call and records who changed what.

```ts
import { ObjectSchema, Field } from '@objectstack/spec/data';

export const Device = ObjectSchema.create({
  name: 'device_loans_device',
  label: 'Device',
  sharingModel: 'private', // who sees records by default
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    status: Field.select({ label: 'Status', options: ['Available', 'On loan', 'In repair'] }),
  },
});
```

From this one object follow the database table, the REST API, the screens and the MCP tools.

## Where it fits

Good for business management software you want to own and keep changing: CRM, ERP for small and mid-size companies,
approvals, service desks, internal tools, and vendors shipping many vertical apps on one runtime. Not for replacing the
finance system of a large enterprise, for analytics over a data lake, or for work that is mostly integrating existing systems.
[The full list](https://objectstack.ai/docs/concepts/when-to-use)

## Open source

Everything needed to run an app is in this repository under the Apache-2.0 license ([LICENSING.md](./LICENSING.md)).
That includes single sign-on, approvals, row and field permissions, and the audit trail. The commercial editions, [ObjectOS](https://www.objectos.ai) Cloud and Enterprise, are
separate: they add managed hosting, a built-in AI assistant, and support.

## Community

If this is how you want business software to be built, [star the repo](https://github.com/objectstack-ai/objectstack). It helps other people find it.

Tell us what you would build in [Discussions](https://github.com/objectstack-ai/objectstack/discussions), report a problem
in [Issues](https://github.com/objectstack-ai/objectstack/issues), or read [CONTRIBUTING.md](./CONTRIBUTING.md) and
[ARCHITECTURE.md](./ARCHITECTURE.md) to work on the framework itself.

[CLI reference](https://objectstack.ai/docs/deployment/cli) · [Self-hosting](https://objectstack.ai/docs/deployment/self-hosting) · [Upgrade guide](https://objectstack.ai/docs/upgrading) · [UI components for your own React app](https://objectstack.ai/docs/frontend) · [North Star](./docs/NORTH-STAR.md)

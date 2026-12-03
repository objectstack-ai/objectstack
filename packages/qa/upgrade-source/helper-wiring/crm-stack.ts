import { defineStack } from '@objectstack/spec';
import { ConnectorRestPlugin } from '@objectstack/connector-rest';
import { ConnectorOpenApiPlugin } from '@objectstack/connector-openapi';
import { ConnectorMcpPlugin } from '@objectstack/connector-mcp';
import * as objects from './src/objects';
import * as views from './src/views';
import * as actions from './src/actions';
import * as flows from './src/flows';
import * as dashboards from './src/dashboards';
import * as apps from './src/apps';
import * as skills from './src/skills';
import * as picklists from './src/picklists';
import * as permissions from './src/security';
import * as datasets from './src/datasets';

// The second wiring the upgrade-source gate walks: the same sources as the
// template's `objectstack.config.ts`, but the stack is BUILT by a helper this
// module exports and composed in the config with `composeStacks(…)` — the
// shape a larger app (HotCRM's `createHotCrmServiceStack(…)`) takes.

const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);

export interface CrmStackOptions {
  /** The package id; one helper builds the stack for more than one deployment. */
  id: string;
}

/** The CRM package, built from the project's barrels. */
export function createCrmStack(options: CrmStackOptions) {
  return defineStack({
    manifest: {
      id: options.id,
      namespace: 'crm18',
      version: '0.1.0',
      type: 'app',
      name: 'Crm18',
      engines: { protocol: '^18' },
    },
    requires: ['automation', 'triggers'],
    plugins: [
      new ConnectorRestPlugin(),
      new ConnectorOpenApiPlugin(),
      new ConnectorMcpPlugin(),
    ],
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
  });
}

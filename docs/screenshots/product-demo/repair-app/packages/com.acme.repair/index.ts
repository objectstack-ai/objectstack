import { defineStack } from '@objectstack/spec';
import * as objects from './objects/index.js';
import * as views from './views/index.js';
import * as datasets from './datasets/index.js';
import * as reports from './reports/index.js';
import * as dashboards from './dashboards/index.js';
import * as apps from './apps/index.js';

const exportsOf = <M extends object>(barrel: M): M[keyof M][] => Object.values(barrel);

export default defineStack({
  manifest: {
    id: 'com.acme.repair',
    namespace: 'repair',
    version: '1.0.0',
    type: 'app',
    name: '设备报修',
    syncable: true,
  },
  objects: exportsOf(objects),
  views: exportsOf(views),
  datasets: exportsOf(datasets),
  reports: exportsOf(reports),
  dashboards: exportsOf(dashboards),
  apps: exportsOf(apps),
});

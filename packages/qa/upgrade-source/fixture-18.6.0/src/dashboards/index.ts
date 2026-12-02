// The dashboards in this directory. `objectstack generate dashboard NAME` writes one
// here and adds its export line below. objectstack.config.ts hands every
// export of this file to the stack, so a dashboard exported here is part of it,
// and a dashboard file this index does not export is never loaded.
export {};
export { default as overview } from './overview.dashboard';

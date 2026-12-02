// The datasets in this directory. `objectstack generate dataset NAME` writes one
// here and adds its export line below. objectstack.config.ts hands every
// export of this file to the stack, so a dataset exported here is part of it,
// and a dataset file this index does not export is never loaded.
export {};
export { default as accountsByIndustry } from './accounts_by_industry.dataset';

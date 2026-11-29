// The views in this directory. `objectstack generate view NAME` writes one
// here and adds its export line below. objectstack.config.ts hands every
// export of this file to the stack, so a view exported here is part of it,
// and a view file this index does not export is never loaded.
export {};
export { default as article } from './article.view';
export { default as company } from './company.view';
export { default as contact } from './contact.view';

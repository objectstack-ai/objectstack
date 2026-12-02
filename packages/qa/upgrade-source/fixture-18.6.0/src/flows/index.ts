// The flows in this directory. `objectstack generate flow NAME` writes one
// here and adds its export line below. objectstack.config.ts hands every
// export of this file to the stack, so a flow exported here is part of it,
// and a flow file this index does not export is never loaded.
export {};
export { default as contactCreated } from './contact_created.flow';

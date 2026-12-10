// The knowledge sources in this directory: records an AI client may search by
// meaning, through the `search_knowledge` tool of this app's MCP server. Add
// one and its export line below; the `objectstack-ai` skill covers the shape.
// objectstack.config.ts hands every export of this file to the stack's
// `knowledgeSources`. A source is served only once an embedder provider is
// saved in Settings and the server restarted; until then it is held, and
// nothing is indexed or sent anywhere.
export {};

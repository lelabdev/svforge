# @svforge/webmcp

Optional browser-side WebMCP addon for SvelteKit: `npx sv add @svforge/webmcp`.

Use `registerWebMcpTools([...])` in Svelte `onMount` and return its result as the cleanup callback. It is a no-op during SSR or when `document.modelContext` is absent. Registration is explicit; duplicate active names are skipped and unregistered on teardown when supported by the browser API.

WebMCP is experimental and browser/agent support varies. This addon does not polyfill it and does not provide a backend MCP server. Tools run with the authority of the current page; exposure is not permission. Keep tool schemas narrow, validate all inputs, enforce authorization on the server for every privileged operation, and require user review for sensitive or irreversible actions. Do not expose secrets or private session data.

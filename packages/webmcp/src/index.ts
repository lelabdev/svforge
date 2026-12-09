import { defineAddon, defineAddonOptions } from 'sv';
import { planAddonContext, planCatalogMerges } from '@svforge/addon-kit';
import { files } from './templates';

export default defineAddon({
	id: 'svforge-webmcp',
	alias: 'forge-webmcp',
	shortDescription: 'SVForge browser-side WebMCP tools',
	homepage: 'https://github.com/lelabdev/svforge',
	options: defineAddonOptions().build(),
	setup: ({ unsupported, isKit }) => { if (!isKit) unsupported('SVForge WebMCP requires SvelteKit'); },
	run: ({ sv, cancel, cwd }) => {
		const context = planAddonContext(cwd, { moduleId: 'webmcp', capability: 'browser-side WebMCP', pattern: 'src/lib/webmcp/' });
		if (!context.ok) { cancel(context.error); return; }
		sv.dependency('webmcp-types', '^0.2.1');
		const catalogs = planCatalogMerges(cwd, [
			{ path: 'messages/en.json', additions: { showcase_webmcp_title: 'Browser AI tools (WebMCP)', showcase_webmcp_description: 'Explicitly registered browser tools; support depends on the browser and agent.', showcase_webmcp_filter: 'Local demo filter', showcase_webmcp_note: 'Experimental browser API. This example exposes public page data and local mock state only; it is not authorization and is not a backend MCP server.' } },
			{ path: 'messages/fr.json', additions: { showcase_webmcp_title: 'Outils IA dans le navigateur (WebMCP)', showcase_webmcp_description: 'Outils navigateur explicitement enregistrés ; la prise en charge dépend du navigateur et de l’agent.', showcase_webmcp_filter: 'Filtre de démonstration local', showcase_webmcp_note: 'API navigateur expérimentale. Cet exemple expose uniquement des données publiques et un état fictif local ; ce n’est pas une autorisation ni un serveur MCP backend.' } }
		]);
		if (!catalogs.ok) { cancel(catalogs.error); return; }
		for (const write of catalogs.writes) sv.file(write.path, () => write.content);
		for (const [path, content] of Object.entries(files)) sv.file(`src${path}`, () => content);
		for (const write of context.writes) sv.file(write.path, () => write.content);
	},
	nextSteps: () => ['@svforge/webmcp installed!', 'Register tools explicitly from a client component with registerWebMcpTools([...]).', 'Use Svelte onMount and return its cleanup function. Browser support is experimental.']
});

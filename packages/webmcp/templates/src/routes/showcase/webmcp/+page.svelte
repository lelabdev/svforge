<script lang="ts">
	import { onMount } from 'svelte';
	import * as m from '#lib/paraglide/messages.js';
	import { registerWebMcpTools } from '#lib/webmcp/index.js';

	let filter = $state('all');
	const items = ['alpha', 'beta', 'gamma'];
	onMount(() => registerWebMcpTools([
		{
			name: 'get_page_info',
			description: 'Returns public information about this page.',
			inputSchema: { type: 'object', properties: {}, additionalProperties: false },
			execute: () => ({ title: document.title, path: location.pathname })
		},
		{
			name: 'filter_results',
			description: 'Changes only this showcase page local filter.',
			inputSchema: { type: 'object', properties: { filter: { type: 'string', enum: ['all', 'alpha', 'beta', 'gamma'] } }, required: ['filter'], additionalProperties: false },
			execute: ({ filter: value }: { filter: string }) => {
				if (!['all', 'alpha', 'beta', 'gamma'].includes(value)) throw new Error('Unsupported filter');
				filter = value;
				return { filter };
			}
		}
	]));
</script>

<svelte:head><title>{m.showcase_webmcp_title()}</title></svelte:head>
<main class="mx-auto max-w-3xl space-y-6 px-4 py-8">
	<h1 class="h1">{m.showcase_webmcp_title()}</h1>
	<p>{m.showcase_webmcp_description()}</p>
	<p aria-live="polite">{m.showcase_webmcp_filter()}: {filter}</p>
	<ul>{#each items.filter((item) => filter === 'all' || filter === item) as item}<li>{item}</li>{/each}</ul>
	<p class="text-sm text-surface-700-300">{m.showcase_webmcp_note()}</p>
</main>

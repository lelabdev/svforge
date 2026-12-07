<script lang="ts">
	/* global __SVFORGE_EXCLUDE_SHOWCASE__ */
	import './layout.css';
	import * as m from '#lib/paraglide/messages.js';
	import { Navbar } from '#lib/components/svforge/layout/index.js';
	import { Footer } from '#lib/components/svforge/layout/index.js';

	let { children } = $props();
</script>

<Navbar links={__SVFORGE_EXCLUDE_SHOWCASE__ ? [] : [{ href: '/showcase', label: m.nav_components() }]} />

{@render children()}

<Footer links={__SVFORGE_EXCLUDE_SHOWCASE__ ? [] : [{ href: '/showcase', label: m.nav_components() }]} />

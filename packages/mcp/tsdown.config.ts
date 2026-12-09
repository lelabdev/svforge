import { defineConfig } from 'tsdown';

export default defineConfig({
	entry: ['src/index.ts'],
	format: 'esm',
	dts: { resolve: [] },
	deps: { neverBundle: ['sv', '@sveltejs/sv-utils'], alwaysBundle: (id) => id.includes('addon-kit') },
	entryNames: '[name]',
	hash: false,
	outExtensions: () => ({ js: '.js', dts: '.d.ts' })
});

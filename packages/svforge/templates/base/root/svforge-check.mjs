#!/usr/bin/env node
// @ts-nocheck
/**
 * Focused SVForge design check. This checker reports only exact component
 * implementation reuse; styling and class validity belong to the configured
 * Tailwind/Skeleton tooling and are not policy enforced by SVForge.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function walk(directory, out = []) {
	if (!existsSync(directory)) return out;
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const file = join(directory, entry.name);
		if (entry.isDirectory()) walk(file, out);
		else if (entry.name.endsWith('.svelte')) out.push(file);
	}
	return out;
}

// Compare implementation markup, not component names: a domain-specific
// component is not a duplicate merely because it shares a Skeleton name.
function implementation(source) {
	return source
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '')
		.replace(/\s+/g, ' ')
		.replace(/>\s+</g, '><')
		.trim();
}

function registeredComponentRoots(root) {
	const path = join(root, '.svforge.json');
	if (!existsSync(path)) return [];
	try {
		const manifest = JSON.parse(readFileSync(path, 'utf8'));
		return (manifest.ui?.libraries ?? []).flatMap((library) => library.componentRoots ?? [])
			.filter((value) => typeof value === 'string' && value && !value.startsWith('/') && !value.split(/[\\/]/).includes('..'))
			.map((value) => resolve(root, value));
	} catch {
		return [];
	}
}

export async function checkDesignSystem(projectRoot = process.cwd()) {
	const root = resolve(projectRoot);
	if (!existsSync(join(root, 'package.json'))) return [{ status: 'error', msg: 'no package.json — run from the project root.' }];
	const components = join(root, 'src/lib/components');
	const local = join(components, 'svforge');
	const candidates = walk(components);
	const approvedRoots = registeredComponentRoots(root);
	const isRegistered = (file) => approvedRoots.some((directory) => file === directory || file.startsWith(`${directory}${sep}`));
	const references = [];
	const skeletonComponents = join(root, 'node_modules/@skeletonlabs/skeleton-svelte/dist/components');
	for (const file of walk(skeletonComponents)) references.push({ file, source: implementation(readFileSync(file, 'utf8')) });
	const catalogPath = join(root, 'svforge-catalog.json');
	if (existsSync(catalogPath)) {
		try {
			const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
			for (const entry of Object.values(catalog.designSystem ?? {}).flatMap((section) => Object.values(section))) {
				if (entry.path) {
					const file = join(local, entry.path);
					if (existsSync(file)) references.push({ file, source: implementation(readFileSync(file, 'utf8')) });
				}
			}
		} catch { /* malformed or customized catalog: do not make a cosmetic gate */ }
	}
	const diagnostics = [];
	for (const file of candidates) {
		if (isRegistered(file)) continue;
		const source = implementation(readFileSync(file, 'utf8'));
		const duplicate = references.find((reference) => reference.file !== file && reference.source === source);
		if (duplicate) diagnostics.push({
			status: 'error',
			msg: `${relative(root, file)} duplicates the implementation in ${relative(root, duplicate.file)}; reuse the existing component.`
		});
	}
	return diagnostics;
}

export function printDesignSystemResults(diagnostics) {
	if (diagnostics.length === 0) {
		console.log('✓ [design] no exact component duplicates found.');
		return;
	}
	for (const result of diagnostics) console.log(`✗ [design] ${result.msg}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const diagnostics = await checkDesignSystem();
	printDesignSystemResults(diagnostics);
	process.exitCode = diagnostics.some((result) => result.status === 'error') ? 1 : 0;
}

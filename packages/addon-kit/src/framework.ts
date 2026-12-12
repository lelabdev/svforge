import { intersects, validRange } from 'semver';

export const SUPPORTED_FRAMEWORK_RANGES = {
	'@sveltejs/kit': '>=3.0.0 <4.0.0',
	svelte: '>=5.0.0 <6.0.0',
	'@skeletonlabs/skeleton': '>=5.0.0 <6.0.0',
	'@skeletonlabs/skeleton-svelte': '>=5.0.0 <6.0.0'
} as const;

export type FrameworkVersions = Record<string, string | undefined>;

export function dependencyRangeAllowsOnlyMajor(range: string | undefined, major: number): boolean {
	if (!range) return false;
	const parsed = validRange(range);
	return parsed !== null && !intersects(parsed, `<${major}.0.0`) && !intersects(parsed, `>=${major + 1}.0.0`);
}

export function frameworkCompatibilityFromDependencyVersion(
	dependencyVersion: (name: string) => string | undefined
): string | undefined {
	return frameworkCompatibilityIssue({
		'@sveltejs/kit': dependencyVersion('@sveltejs/kit'),
		svelte: dependencyVersion('svelte'),
		'@skeletonlabs/skeleton': dependencyVersion('@skeletonlabs/skeleton'),
		'@skeletonlabs/skeleton-svelte': dependencyVersion('@skeletonlabs/skeleton-svelte')
	});
}

/** Validate declared framework ranges without coercing or rewriting user-owned versions. */
export function frameworkCompatibilityIssue(
	versions: FrameworkVersions,
	options: { requireSkeleton?: boolean } = {}
): string | undefined {
	for (const name of ['@sveltejs/kit', 'svelte']) {
		const range = versions[name];
		if (!range) return `Cannot determine ${name} from package.json. Install a supported SvelteKit 3 / Svelte 5 project before using SVForge.`;
		const parsed = validRange(range);
		if (!parsed || !intersects(parsed, SUPPORTED_FRAMEWORK_RANGES[name as keyof typeof SUPPORTED_FRAMEWORK_RANGES])) {
			return `Unsupported ${name} range "${range}". SVForge requires ${name} ${SUPPORTED_FRAMEWORK_RANGES[name as keyof typeof SUPPORTED_FRAMEWORK_RANGES]}; stay on the published SVForge version or migrate with the official sv CLI first.`;
		}
		const allowed = SUPPORTED_FRAMEWORK_RANGES[name as keyof typeof SUPPORTED_FRAMEWORK_RANGES];
		if (intersects(parsed, '<3.0.0') || (name === 'svelte' && intersects(parsed, '<5.0.0')) ||
			(name === '@sveltejs/kit' && intersects(parsed, '>=4.0.0')) ||
			(name === 'svelte' && intersects(parsed, '>=6.0.0'))) {
			return `Unsupported ${name} range "${range}". SVForge requires only ${allowed}; stay on the published SVForge version or migrate with the official sv CLI first.`;
		}
	}
	for (const name of ['@skeletonlabs/skeleton', '@skeletonlabs/skeleton-svelte']) {
		const range = versions[name];
		if (!range) {
			if (options.requireSkeleton) return `Cannot determine ${name} from package.json. SVForge upgrades require the supported Skeleton 5 stack.`;
			continue;
		}
		const parsed = validRange(range);
		if (!parsed || !intersects(parsed, SUPPORTED_FRAMEWORK_RANGES[name as keyof typeof SUPPORTED_FRAMEWORK_RANGES]) ||
			intersects(parsed, '<5.0.0') || intersects(parsed, '>=6.0.0')) {
			return `Unsupported ${name} range "${range}". SVForge requires only ${SUPPORTED_FRAMEWORK_RANGES[name as keyof typeof SUPPORTED_FRAMEWORK_RANGES]}; stay on the published SVForge version or migrate with the official sv CLI first.`;
		}
	}
	return undefined;
}

export function frameworkVersionsFromManifest(manifest: Record<string, unknown>): FrameworkVersions {
	const dependencies = (manifest.dependencies ?? {}) as Record<string, string>;
	const devDependencies = (manifest.devDependencies ?? {}) as Record<string, string>;
	const versions: FrameworkVersions = {};
	for (const name of Object.keys(SUPPORTED_FRAMEWORK_RANGES)) versions[name] = dependencies[name] ?? devDependencies[name];
	return versions;
}

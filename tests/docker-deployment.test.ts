import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertDockerRuntimeProfile, detectDockerPackageManager, dockerDeploymentFiles } from '../packages/svforge/src/docker-deployment';
import { initTrackingJson } from '../packages/addon-kit/src/upgrade';
import { upgrade } from '../packages/svforge/src/upgrade';
import { SDFORGE_RECIPE_VERSION } from '../packages/svforge/src/recipe-version';

let root: string;
function fixture(lock: string, config = "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [sveltekit({ adapter: adapter() })] });\n") {
	root = mkdtempSync(join(tmpdir(), 'svforge-docker-'));
	writeFileSync(join(root, lock), 'lock');
	writeFileSync(join(root, 'vite.config.ts'), config);
}
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });

describe('optional production Docker recipe (#695)', () => {
	it('generates production files only for the selected template and uses its actual lockfile', () => {
		fixture('pnpm-lock.yaml');
		const base = dockerDeploymentFiles(root, 'base');
		expect(Object.keys(base).sort()).toEqual(['.dockerignore', 'Dockerfile']);
		expect(base.Dockerfile).toContain('COPY package.json pnpm-lock.yaml');
		expect(base.Dockerfile).toContain('corepack pnpm install --frozen-lockfile');
		expect(base.Dockerfile).toContain('USER 1000:1000');
		expect(base.Dockerfile).not.toContain('build-placeholder');
		expect(base['.dockerignore']).toContain('.env');
	});

	it('uses native Yarn and pnpm commands and prepares a PnP-selected Yarn project for Node runtime', () => {
		fixture('yarn.lock');
		writeFileSync(join(root, 'yarn.lock'), '__metadata:\n  version: 8\n');
		writeFileSync(join(root, '.yarnrc.yml'), 'nodeLinker: pnp\nnpmAuthToken: "${NPM_AUTH_TOKEN}"\n');
		const modern = dockerDeploymentFiles(root, 'base');
		expect(modern.Dockerfile).toContain('COPY . .\nRUN --mount=type=secret,id=NPM_AUTH_TOKEN,env=NPM_AUTH_TOKEN,required=false YARN_NODE_LINKER=node-modules corepack yarn install --immutable');
		expect(modern.Dockerfile).toContain('RUN --mount=type=secret,id=NPM_AUTH_TOKEN,env=NPM_AUTH_TOKEN,required=false YARN_NODE_LINKER=node-modules corepack yarn run build');
		expect(modern.Dockerfile).toContain('YARN_NODE_LINKER=node-modules corepack yarn install --immutable');
		expect(modern.Dockerfile).toContain('COPY --from=production-deps --chown=1000:1000 /app/node_modules ./node_modules');
		expect(modern.Dockerfile).toContain('CMD ["node", "./build/index.js"]');
		expect(modern['.dockerignore']).not.toContain('.yarn');
		expect(modern['.dockerignore']).toContain('.pnp.*');
		expect(modern.Dockerfile).toContain('--mount=type=secret,id=NPM_AUTH_TOKEN,env=NPM_AUTH_TOKEN,required=false YARN_NODE_LINKER=node-modules corepack yarn install --immutable');
		const dashboard = dockerDeploymentFiles(root, 'dashboard');
		expect(dashboard.Dockerfile).toContain('RUN --mount=type=secret,id=NPM_AUTH_TOKEN,env=NPM_AUTH_TOKEN,required=false DATABASE_URL=postgres://build:build@localhost:5432/build');
		writeFileSync(join(root, '.yarnrc.yml'), 'npmAuthToken: "literal-secret"');
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/credentials must use an environment placeholder/);

		fixture('yarn.lock');
		writeFileSync(join(root, 'yarn.lock'), '# yarn lockfile v1\\n');
		const classic = dockerDeploymentFiles(root, 'base');
		expect(classic.Dockerfile).toContain('corepack yarn install --frozen-lockfile');
		expect(classic.Dockerfile).toContain('corepack yarn install --frozen-lockfile --production=true');
		expect(classic.Dockerfile).toContain('corepack yarn run build');

		fixture('pnpm-lock.yaml');
		const pnpm = dockerDeploymentFiles(root, 'base');
		expect(pnpm.Dockerfile).toContain('corepack pnpm run build');
		expect(pnpm.Dockerfile).toContain('CMD ["corepack", "pnpm", "exec", "node", "./build/index.js"]');
	});

	it('rejects adapter-node output directories that the Docker runtime does not copy', () => {
		fixture('package-lock.json', "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ adapter: adapter({ out: 'dist' }) })] };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ adapter: adapter({ out: 'build' }) })] };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).not.toThrow();
	});

	it('keeps production database provisioning separate for Dashboard and requires adapter-node', () => {
		fixture('package-lock.json');
		const files = dockerDeploymentFiles(root, 'dashboard');
		expect(files['docker-compose.production.yml']).toContain('${DATABASE_URL:?');
		expect(files['docker-compose.production.yml']).toContain('${ORIGIN:?');
		expect(files.Dockerfile).toContain('svforge-build-placeholder-not-a-secret');
		expect(files['docker-compose.production.yml']).not.toContain('postgres:');
		expect(() => dockerDeploymentFiles(root, 'base')).not.toThrow();
	});

	it('rejects unknown, ambiguous lockfiles and unsupported adapters', () => {
		fixture('bun.lock');
		writeFileSync(join(root, 'package-lock.json'), 'lock');
		expect(() => detectDockerPackageManager(root)).toThrow(/exactly one/);
		rmSync(join(root, 'package-lock.json'));
		writeFileSync(join(root, 'vite.config.ts'), "// import adapter from '@sveltejs/adapter-node';\nimport adapter from '@sveltejs/adapter-auto';\nimport { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ adapter: adapter() })] };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		writeFileSync(join(root, 'vite.config.ts'), "// import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [sveltekit({ adapter: otherAdapter() })] });\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [sveltekit({ adapter: adapter() }), sveltekit({ adapter: adapter() })] });\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit as kit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [kit({ adapter: adapter() })] });\n");
		expect(() => dockerDeploymentFiles(root, 'base')).not.toThrow();
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ adapter: adapter(), ...adapterOptions })] };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ adapter: adapter() })] };\n");
		writeFileSync(join(root, 'svelte.config.js'), "import adapter from '@sveltejs/adapter-node';\nexport default { kit: { adapter: adapter(), ...kitOptions } };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		rmSync(join(root, 'svelte.config.js'));
		rmSync(join(root, 'vite.config.ts'));
		writeFileSync(join(root, 'svelte.config.js'), "import adapter from '@sveltejs/adapter-node';\nexport default { kit: { adapter: adapter() } };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).not.toThrow();
		writeFileSync(join(root, 'vite.config.ts'), "import { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit()] };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).not.toThrow();
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-node';\nimport { sveltekit } from '@sveltejs/kit/vite';\nexport default { plugins: [sveltekit({ adapter: adapter() })] };\n");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires an unambiguous active/);
		rmSync(join(root, 'svelte.config.js'));
		writeFileSync(join(root, '.svforge.json'), JSON.stringify({ deployment: { profile: 'edge' } }));
		expect(() => assertDockerRuntimeProfile(root)).toThrow(/requires the long-lived-node profile/);
		writeFileSync(join(root, '.svforge.json'), JSON.stringify({ deployment: { profile: 'long-lived-node' } }));
		expect(() => assertDockerRuntimeProfile(root)).not.toThrow();
	});

	it('uses the shared ownership baseline for conflict-safe Docker recipe upgrades', async () => {
		fixture('package-lock.json');
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', dependencies: { '@sveltejs/kit': '^3.5.2', svelte: '^5.60.2', '@skeletonlabs/skeleton': '^5.0.7', '@skeletonlabs/skeleton-svelte': '^5.0.7' }, scripts: {} }));
		const files = dockerDeploymentFiles(root, 'base');
		for (const [file, contents] of Object.entries(files)) writeFileSync(join(root, file), contents);
		writeFileSync(join(root, '.svforge.json'), JSON.stringify({ template: 'base' }));
		writeFileSync(join(root, '.svforge-versions.json'), initTrackingJson('docker', SDFORGE_RECIPE_VERSION, Object.fromEntries(Object.entries(files).map(([file, value]) => [`/${file}`, value])), Object.keys(files).map((file) => `/${file}`)));
		const planned = await upgrade('docker', root, { dryRun: true });
		expect(planned.files.every((file) => file.status === 'unchanged')).toBe(true);
		writeFileSync(join(root, 'Dockerfile'), 'user customisation');
		const conflict = await upgrade('docker', root, { dryRun: true });
		expect(conflict.files.find((file) => file.path === 'Dockerfile')?.status).toBe('conflict');
	});
});

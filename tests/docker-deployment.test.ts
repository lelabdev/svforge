import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectDockerPackageManager, dockerDeploymentFiles } from '../packages/svforge/src/docker-deployment';
import { initTrackingJson } from '../packages/addon-kit/src/upgrade';
import { upgrade } from '../packages/svforge/src/upgrade';

let root: string;
function fixture(lock: string, config = "import adapter from '@sveltejs/adapter-node';\n") {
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
		writeFileSync(join(root, 'vite.config.ts'), "import adapter from '@sveltejs/adapter-auto';");
		expect(() => dockerDeploymentFiles(root, 'base')).toThrow(/requires @sveltejs\/adapter-node/);
	});

	it('uses the shared ownership baseline for conflict-safe Docker recipe upgrades', async () => {
		fixture('package-lock.json');
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', scripts: {} }));
		const files = dockerDeploymentFiles(root, 'base');
		for (const [file, contents] of Object.entries(files)) writeFileSync(join(root, file), contents);
		writeFileSync(join(root, '.svforge-deployment.json'), JSON.stringify({ schema: 1, recipe: 'docker', template: 'base' }));
		writeFileSync(join(root, '.svforge-versions.json'), initTrackingJson('docker', '1.0.0', Object.fromEntries(Object.entries(files).map(([file, value]) => [`/${file}`, value])), Object.keys(files).map((file) => `/${file}`)));
		const planned = await upgrade('docker', root, { dryRun: true });
		expect(planned.files.every((file) => file.status === 'unchanged')).toBe(true);
		writeFileSync(join(root, 'Dockerfile'), 'user customisation');
		const conflict = await upgrade('docker', root, { dryRun: true });
		expect(conflict.files.find((file) => file.path === 'Dockerfile')?.status).toBe('conflict');
	});
});

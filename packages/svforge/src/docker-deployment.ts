import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type DockerDeploymentFiles = Record<string, string>;

/** Resolve a real Node package-manager lockfile, refusing ambiguous projects. */
export function detectDockerPackageManager(root: string): 'npm' | 'pnpm' | 'yarn' | 'bun' {
	const locks = [
		['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['pnpm-lock.yaml', 'pnpm'],
		['yarn.lock', 'yarn'], ['package-lock.json', 'npm']
	] as const;
	const found = locks.filter(([file]) => existsSync(join(root, file)));
	if (found.length !== 1) throw new Error(`Docker deployment requires exactly one supported lockfile; found ${found.map(([file]) => file).join(', ') || 'none'}.`);
	return found[0]![1];
}

/** Docker recipe is deliberately limited to adapter-node and never provisions a database. */
export function dockerDeploymentFiles(root: string, template: 'base' | 'dashboard'): DockerDeploymentFiles {
	const config = ['vite.config.ts', 'svelte.config.js', 'svelte.config.ts'].find((file) => existsSync(join(root, file)));
	if (!config) throw new Error('Cannot verify the SvelteKit adapter configuration. Configure @sveltejs/adapter-node before requesting Docker deployment.');
	const configText = readFileSync(join(root, config), 'utf8');
	if (!/@sveltejs\/adapter-node/.test(configText)) {
		throw new Error('Docker deployment requires @sveltejs/adapter-node. Configure the Node adapter explicitly with `npx sv add sveltekit-adapter` before requesting --deploy docker; adapter-auto, static and edge adapters are not assumed to be Node-compatible.');
	}
	const pm = detectDockerPackageManager(root);
	const yarnClassic = pm === 'yarn' && readFileSync(join(root, 'yarn.lock'), 'utf8').includes('# yarn lockfile v1');
	const install = {
		npm: 'npm ci', pnpm: 'corepack pnpm install --frozen-lockfile',
		yarn: `corepack yarn install ${yarnClassic ? '--frozen-lockfile' : '--immutable'}`,
		bun: 'bun install --frozen-lockfile'
	}[pm];
	const productionInstall = {
		npm: 'npm ci --omit=dev', pnpm: 'corepack pnpm install --prod --frozen-lockfile',
		yarn: `corepack yarn install ${yarnClassic ? '--frozen-lockfile --production=true' : '--immutable'}`,
		bun: 'bun install --production --frozen-lockfile'
	}[pm];
	// Bun 1.4 introduced lockfile format v2. Pin the builder/runtime to a
	// version that can consume current consumer lockfiles without rewriting them.
	const image = pm === 'bun' ? 'oven/bun:1.4.5-alpine' : 'node:22-alpine';
	const run = pm === 'bun' ? 'bun run' : 'npm run';
	const start = pm === 'bun' ? 'bun ./build/index.js' : 'node ./build/index.js';
	const lock = { npm: 'package-lock.json', pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock', bun: existsSync(join(root, 'bun.lock')) ? 'bun.lock' : 'bun.lockb' }[pm];
	const dockerfile = `# SVForge production recipe — requires @sveltejs/adapter-node.\n# Build with: docker build -t app .\nFROM ${image} AS build\nWORKDIR /app\nCOPY package.json ${lock} ./\nRUN ${install}\nCOPY . .\n${template === 'dashboard' ? `# SvelteKit validates required private variables during build; these non-secret placeholders are not copied to the runtime image.\nRUN DATABASE_URL=postgres://build:build@localhost:5432/build ORIGIN=http://localhost:3000 BETTER_AUTH_SECRET=svforge-build-placeholder-not-a-secret ${run} build` : `RUN ${run} build`}\n\nFROM ${image} AS runtime\nWORKDIR /app\nENV NODE_ENV=production HOST=0.0.0.0 PORT=3000\nCOPY package.json ${lock} ./\nRUN ${productionInstall}\nCOPY --from=build --chown=1000:1000 /app/build ./build\nUSER 1000:1000\nEXPOSE 3000\nCMD [${start.split(' ').map((part) => JSON.stringify(part)).join(', ')}]\n`;
	const ignore = `node_modules\n.svelte-kit\nbuild\n.git\n.env\n.env.*\n!.env.example\n.npm\n.pnpm-store\n.yarn\ncoverage\n.DS_Store\n`;
	const result: DockerDeploymentFiles = { Dockerfile: dockerfile, '.dockerignore': ignore };
	if (template === 'dashboard') result['docker-compose.production.yml'] = `# Production application only. Supply ORIGIN, DATABASE_URL and BETTER_AUTH_SECRET\n# through your deployment environment/secret manager; this file does not provision PostgreSQL.\nservices:\n  app:\n    build: .\n    restart: unless-stopped\n    ports:\n      - "3000:3000"\n    environment:\n      NODE_ENV: production\n      HOST: 0.0.0.0\n      PORT: 3000\n      ORIGIN: \${ORIGIN:?Set ORIGIN in the deployment environment}\n      DATABASE_URL: \${DATABASE_URL:?Set DATABASE_URL in the deployment environment}\n      BETTER_AUTH_SECRET: \${BETTER_AUTH_SECRET:?Set BETTER_AUTH_SECRET in the deployment environment}\n`;
	return result;
}

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { safeProjectPath } from '@svforge/addon-kit';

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

const requireFromSv = createRequire(import.meta.resolve('sv'));
const { transforms: svTransforms } = requireFromSv('@sveltejs/sv-utils') as {
	// Use the official sv parser already available through the sv peer dependency.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	transforms: { script: (callback: (file: { ast: any; js: any }) => void | false, options?: { onError?: (error: unknown) => void }) => (content: string) => string | false };
};

// sv-utils exposes ESTree runtime nodes without TypeScript declarations.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EstreeNode = any;

interface AdapterCheck {
	count: number;
	node: boolean;
	ambiguous: boolean;
}

/** Inspect a SvelteKit config AST without executing arbitrary consumer code. */
function configuredAdapter(source: string, kind: 'vite' | 'svelte'): AdapterCheck {
	const result: AdapterCheck = { count: 0, node: false, ambiguous: false };
	let parseError: unknown;
	const transform = svTransforms.script(({ ast, js }) => {
		const imports = new Map<string, string>();
		for (const statement of ast.body ?? []) {
			if (statement.type !== 'ImportDeclaration' || typeof statement.source?.value !== 'string') continue;
			for (const specifier of statement.specifiers ?? []) {
				if (specifier.type === 'ImportDefaultSpecifier') imports.set(specifier.local.name, statement.source.value);
				if (specifier.type === 'ImportSpecifier' && specifier.imported?.name === 'default') imports.set(specifier.local.name, statement.source.value);
			}
		}

		const record = (value: EstreeNode) => {
			result.count++;
			result.node = value?.type === 'CallExpression' && value.callee?.type === 'Identifier' && imports.get(value.callee.name) === '@sveltejs/adapter-node';
			if (value?.type !== 'CallExpression' || value.callee?.type !== 'Identifier') {
				result.ambiguous = true;
				return;
			}
			if (!result.node || value.arguments.length === 0) return;
			const adapterOptions = value.arguments[0];
			if (adapterOptions?.type !== 'ObjectExpression' || adapterOptions.properties.some((property: EstreeNode) => property.type === 'SpreadElement' || property.computed)) {
				result.ambiguous = true;
				return;
			}
			const outputDirectories = adapterOptions.properties.filter((property: EstreeNode) => property.type === 'Property' && property.key?.name === 'out');
			if (outputDirectories.length > 1 || (outputDirectories.length === 1 && (outputDirectories[0].value?.type !== 'Literal' || outputDirectories[0].value.value !== 'build'))) {
				result.ambiguous = true;
			}
		};
		if (kind === 'vite') {
			const kitImport = js.imports.find(ast, { name: 'sveltekit', from: '@sveltejs/kit/vite' });
			if (!kitImport?.alias) {
				result.ambiguous = true;
				return false;
			}
			const kitBinding = kitImport.alias;
			const config = js.vite.getConfig(ast);
			const plugins = js.vite.configProperty(ast, config, { name: 'plugins' });
			if (plugins.type !== 'ArrayExpression' || plugins.elements.some((item: EstreeNode) => item?.type === 'SpreadElement')) {
				result.ambiguous = true;
				return false;
			}
			const calls = plugins.elements.filter((item: EstreeNode) => item?.type === 'CallExpression' && item.callee?.type === 'Identifier' && item.callee.name === kitBinding);
			if (calls.length !== 1) {
				result.ambiguous = true;
				return false;
			}
			if (calls[0].arguments.length === 0) return false;
			const options = calls[0].arguments[0];
			if (options?.type !== 'ObjectExpression') {
				result.ambiguous = true;
				return false;
			}
			if (options.properties.some((property: EstreeNode) => property.type === 'SpreadElement' || property.computed)) {
				result.ambiguous = true;
				return false;
			}
			const adapters = options.properties.filter((property: EstreeNode) => property.type === 'Property' && property.key?.name === 'adapter');
			if (adapters.length === 0) return false;
			if (adapters.length !== 1) {
				result.ambiguous = true;
				return false;
			}
			record(adapters[0].value);
			return false;
		}

		const declaration = (ast.body ?? []).find((item: EstreeNode) => item.type === 'ExportDefaultDeclaration')?.declaration;
		const rootConfig = declaration?.type === 'CallExpression' ? declaration.arguments[0] : declaration;
		if (rootConfig?.type === 'ObjectExpression' && rootConfig.properties.some((property: EstreeNode) => property.type === 'SpreadElement' || property.computed)) {
			result.ambiguous = true;
			return false;
		}
		const kits = rootConfig?.type === 'ObjectExpression'
			? rootConfig.properties.filter((property: EstreeNode) => property.type === 'Property' && property.key?.name === 'kit')
			: [];
		if (kits.length > 1) {
			result.ambiguous = true;
			return false;
		}
		const kit = kits[0]?.value;
		if (kit?.type === 'ObjectExpression' && kit.properties.some((property: EstreeNode) => property.type === 'SpreadElement' || property.computed)) {
			result.ambiguous = true;
			return false;
		}
		const adapters = kit?.type === 'ObjectExpression'
			? kit.properties.filter((property: EstreeNode) => property.type === 'Property' && property.key?.name === 'adapter')
			: [];
		if (adapters.length !== 1) {
			if (adapters.length > 1 || kit) result.ambiguous = true;
			return false;
		}
		record(adapters[0].value);
		return false;
	}, { onError: (error) => { parseError = error; } });
	try {
		transform(source);
	} catch (error) {
		parseError = error;
	}
	if (parseError) result.ambiguous = true;
	return result;
}

/** Resolve the effective explicit adapter from SvelteKit's config syntax. */
export function assertDockerRuntimeProfile(root: string): void {
	const manifestPath = join(root, '.svforge.json');
	if (!existsSync(manifestPath)) return;
	const manifest = JSON.parse(readFileSync(safeProjectPath(root, '.svforge.json', 'SVForge manifest'), 'utf8')) as { deployment?: { profile?: unknown } };
	const profile = manifest.deployment?.profile;
	if (profile !== undefined && profile !== 'long-lived-node') {
		throw new Error(`Docker deployment requires the long-lived-node profile; the project declares "${String(profile)}".`);
	}
}

function requireAdapterNode(root: string): void {
	const viteConfigs = ['vite.config.ts', 'vite.config.js', 'vite.config.mts', 'vite.config.mjs'].filter((file) => existsSync(join(root, file)));
	const svelteConfigs = ['svelte.config.js', 'svelte.config.ts', 'svelte.config.mjs', 'svelte.config.mts'].filter((file) => existsSync(join(root, file)));
	if (viteConfigs.length > 1 || svelteConfigs.length > 1) {
		throw new Error('Docker deployment cannot verify multiple Vite or Svelte configuration files; keep one effective config per tool.');
	}
	const checks: AdapterCheck[] = [];
	for (const file of viteConfigs) checks.push(configuredAdapter(readFileSync(safeProjectPath(root, file, 'Vite config'), 'utf8'), 'vite'));
	for (const file of svelteConfigs) checks.push(configuredAdapter(readFileSync(safeProjectPath(root, file, 'Svelte config'), 'utf8'), 'svelte'));
	const active = checks.filter((check) => check.count > 0);
	if (checks.some((check) => check.ambiguous) || active.length !== 1 || active[0]?.count !== 1 || !active[0]?.node) {
		throw new Error('Docker deployment requires an unambiguous active @sveltejs/adapter-node configuration. Configure it with `sv add sveltekit-adapter=adapter:node`; adapter-auto, static, edge, dynamic and conflicting configurations are not supported.');
	}
}

function yarnRegistrySecrets(root: string): string[] {
	const configPath = join(root, '.yarnrc.yml');
	if (!existsSync(configPath)) return [];
	const source = readFileSync(configPath, 'utf8');
	const names = new Set<string>();
	for (const match of source.matchAll(/npmAuth(?:Token|Ident)\s*:\s*([^,\n#]+)/g)) {
		const value = match[1]!.trim().replace(/^(?:['"])(.*)(?:['"])$/, '$1');
		const variable = /^\$\{([A-Z_][A-Z0-9_]*)\}$/.exec(value)?.[1];
		if (!variable) throw new Error('Yarn registry credentials must use an environment placeholder (for example `${NPM_AUTH_TOKEN}`), never a literal in .yarnrc.yml. Pass the value to Docker with `--secret id=NPM_AUTH_TOKEN,env=NPM_AUTH_TOKEN`.');
		names.add(variable);
	}
	return [...names];
}

/** Docker recipe is deliberately limited to adapter-node and never provisions a database. */
export function dockerDeploymentFiles(root: string, template: 'base' | 'dashboard'): DockerDeploymentFiles {
	requireAdapterNode(root);
	const pm = detectDockerPackageManager(root);
	const yarnClassic = pm === 'yarn' && readFileSync(join(root, 'yarn.lock'), 'utf8').includes('# yarn lockfile v1');
	const yarnArgs = yarnClassic ? 'install --frozen-lockfile' : 'install --immutable';
	const install = {
		npm: 'npm ci', pnpm: 'corepack pnpm install --frozen-lockfile',
		yarn: `corepack yarn ${yarnArgs}`,
		bun: 'bun install --frozen-lockfile'
	}[pm];
	const productionInstall = {
		npm: 'npm ci --omit=dev', pnpm: 'corepack pnpm install --prod --frozen-lockfile',
		yarn: yarnClassic ? 'corepack yarn install --frozen-lockfile --production=true' : 'corepack yarn install --immutable',
		bun: 'bun install --production --frozen-lockfile'
	}[pm];
	// Yarn is deliberately linked as node_modules inside the image. This keeps
	// modern PnP consumer projects runnable in the standard Node runtime while
	// preserving Yarn's version, lockfile, project settings, patches and plugins.
	const image = pm === 'bun' ? 'oven/bun:1.4.5-alpine' : 'node:22-alpine';
	const run = { npm: 'npm run', pnpm: 'corepack pnpm run', yarn: 'corepack yarn run', bun: 'bun run' }[pm];
	const start = { npm: ['node', './build/index.js'], pnpm: ['corepack', 'pnpm', 'exec', 'node', './build/index.js'], yarn: ['node', './build/index.js'], bun: ['bun', './build/index.js'] }[pm];
	const lock = { npm: 'package-lock.json', pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock', bun: existsSync(join(root, 'bun.lock')) ? 'bun.lock' : 'bun.lockb' }[pm];
	const usesYarn = pm === 'yarn';
	const yarnSecrets = usesYarn ? yarnRegistrySecrets(root) : [];
	const yarnSecretMounts = yarnSecrets.map((name) => `--mount=type=secret,id=${name},env=${name},required=false`).join(' ');
	const buildSetup = usesYarn
		? `COPY . .\nRUN ${yarnSecretMounts ? `${yarnSecretMounts} ` : ''}YARN_NODE_LINKER=node-modules ${install}`
		: `COPY package.json ${lock} ./\nRUN ${install}\nCOPY . .`;
	const yarnBuildSecrets = usesYarn && yarnSecretMounts ? `${yarnSecretMounts} ` : '';
	const build = `${template === 'dashboard' ? `# SvelteKit validates required private variables during build; these non-secret placeholders are not copied to the runtime image.\nRUN ${yarnBuildSecrets}DATABASE_URL=postgres://build:build@localhost:5432/build ORIGIN=http://localhost:3000 BETTER_AUTH_SECRET=svforge-build-placeholder-not-a-secret ${usesYarn ? 'YARN_NODE_LINKER=node-modules ' : ''}${run} build` : `RUN ${yarnBuildSecrets}${usesYarn ? 'YARN_NODE_LINKER=node-modules ' : ''}${run} build`}`;
	const depsStage = usesYarn
		? `FROM ${image} AS production-deps\nWORKDIR /app\nCOPY . .\nRUN ${yarnSecretMounts ? `${yarnSecretMounts} ` : ''}YARN_NODE_LINKER=node-modules ${productionInstall}\n`
		: '';
	const runtimeModules = usesYarn
		? 'COPY --from=production-deps --chown=1000:1000 /app/node_modules ./node_modules\n'
		: `COPY package.json ${lock} ./\nRUN ${productionInstall}\n`;
	const dockerfile = `# SVForge production recipe — requires @sveltejs/adapter-node.
# Build with: docker build -t app .
FROM ${image} AS build
WORKDIR /app
${buildSetup}
${build}

${depsStage}FROM ${image} AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
${runtimeModules}COPY --from=build --chown=1000:1000 /app/build ./build
USER 1000:1000
EXPOSE 3000
CMD [${start.map((part) => JSON.stringify(part)).join(', ')}]
`;
	const ignore = `node_modules\n.svelte-kit\nbuild\n.git\n.env\n.env.*\n!.env.example\n.npm\n.npmrc\n.pnp.*\n.pnpm-store\ncoverage\n.DS_Store\n`;
	const result: DockerDeploymentFiles = { Dockerfile: dockerfile, '.dockerignore': ignore };
	if (template === 'dashboard') result['docker-compose.production.yml'] = `# Production application only. Supply ORIGIN, DATABASE_URL and BETTER_AUTH_SECRET
# through your deployment environment/secret manager; this file does not provision PostgreSQL.
services:
  app:
    build: .
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: 3000
      ORIGIN: \${ORIGIN:?Set ORIGIN in the deployment environment}
      DATABASE_URL: \${DATABASE_URL:?Set DATABASE_URL in the deployment environment}
      BETTER_AUTH_SECRET: \${BETTER_AUTH_SECRET:?Set BETTER_AUTH_SECRET in the deployment environment}
`;
	return result;
}

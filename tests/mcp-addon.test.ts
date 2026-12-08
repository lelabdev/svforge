import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import addon from '../packages/mcp/src/index';
import { files } from '../packages/mcp/src/templates';
import { createBaseProject, diskSv } from './helpers/fixtures';
import { tempProject } from './helpers';

const projects: Array<ReturnType<typeof tempProject>> = [];
const makeProject = () => {
	const project = tempProject('sf-mcp-addon-');
	projects.push(project);
	createBaseProject(project.dir);
	return project.dir;
};

afterEach(() => {
	for (const project of projects.splice(0)) project.cleanup();
});

async function install(cwd: string) {
	const sv = diskSv(cwd);
	let cancelReason: string | undefined;
	await addon.run({ sv: sv as never, cancel: (reason: string) => { cancelReason = reason; }, cwd, options: {} } as never);
	return { sv, cancelReason };
}

describe('@svforge/mcp direct sv add ownership', () => {
	it('installs once, then preserves edited user files on a complete recorded re-install', async () => {
		const cwd = makeProject();
		const first = await install(cwd);
		expect(first.cancelReason).toBeUndefined();
		expect(existsSync(join(cwd, 'src/env.ts'))).toBe(true);
		expect(readFileSync(join(cwd, 'src/env.ts'), 'utf8')).toContain('MCP_RESOURCE_URL');
		expect(readFileSync(join(cwd, '.env.example'), 'utf8')).toContain('# >>> svforge addon: mcp >>>');
		expect(existsSync(join(cwd, 'src/lib/server/mcp/README.md'))).toBe(true);
		const authPath = join(cwd, 'src/lib/server/mcp/auth.ts');
		const customized = `${readFileSync(authPath, 'utf8')}\n// consumer customization\n`;
		writeFileSync(authPath, customized);
		const second = await install(cwd);
		expect(second.cancelReason).toBeUndefined();
		expect(second.sv.written).toEqual([]);
		expect(readFileSync(authPath, 'utf8')).toBe(customized);
	});

	it('rejects a conflicting existing route before writing any file or dependency', async () => {
		const cwd = makeProject();
		const target = join(cwd, 'src/routes/mcp/+server.ts');
		mkdirSync(join(cwd, 'src/routes/mcp'), { recursive: true });
		writeFileSync(target, '// consumer-owned MCP route\n');
		const result = await install(cwd);
		expect(result.cancelReason).toMatch(/already exists.*No files were written/);
		expect(result.sv.written).toEqual([]);
		expect(readFileSync(target, 'utf8')).toBe('// consumer-owned MCP route\n');
	});

	it('preflights invalid SvelteKit env and example merges before writing addon files', async () => {
		const cwd = makeProject();
		writeFileSync(join(cwd, 'src/env.ts'), 'export const variables = {};\\n');
		const result = await install(cwd);
		expect(result.cancelReason).toMatch(/defineEnvVars/);
		expect(result.sv.written).toEqual([]);
		expect(existsSync(join(cwd, 'src/routes/mcp/+server.ts'))).toBe(false);
	});

	it('rejects a recorded but partial install without filling or replacing user files', async () => {
		const cwd = makeProject();
		const manifestPath = join(cwd, '.svforge.json');
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { modules: string[] };
		manifest.modules.push('mcp');
		writeFileSync(manifestPath, JSON.stringify(manifest));
		const target = join(cwd, 'src/lib/server/mcp/auth.ts');
		mkdirSync(join(cwd, 'src/lib/server/mcp'), { recursive: true });
		writeFileSync(target, '// configured verifier\n');
		const result = await install(cwd);
		expect(result.cancelReason).toMatch(/partial.*No files were written/);
		expect(result.sv.written).toEqual([]);
		expect(readFileSync(target, 'utf8')).toBe('// configured verifier\n');
	});

	it('owns only the two SDK metadata URLs instead of a catch-all well-known route', () => {
		const paths = Object.keys(files);
		expect(paths).toContain('/routes/.well-known/oauth-protected-resource/mcp/+server.ts');
		expect(paths).toContain('/routes/.well-known/oauth-authorization-server/+server.ts');
		expect(paths.some((path) => path.includes('[...path]'))).toBe(false);
	});
});

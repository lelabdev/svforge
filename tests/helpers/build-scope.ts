/**
 * Workspace dist inventory shared by repository-wide build guards.
 * These checks intentionally cover every package; CI always performs a full
 * package build for workspace changes.
 */
import { loadWorkspaces } from '../../scripts/affected-scope.mjs';

export interface BuildScope {
	mode: 'all';
	/** Workspace directories (package folder names) to verify. */
	dirs: string[];
}

/** List every workspace whose built output repository guards verify. */
export function buildScope(): BuildScope {
	const workspaces = loadWorkspaces(process.cwd());
	return { mode: 'all', dirs: workspaces.map((workspace) => workspace.dir).sort() };
}

/** Directories this run built (every workspace when unscoped). */
export function builtWorkspaceDirs(): string[] {
	return buildScope().dirs;
}

/** Whether one workspace directory was built in this run. */
export function isBuiltWorkspace(dir: string): boolean {
	return builtWorkspaceDirs().includes(dir);
}

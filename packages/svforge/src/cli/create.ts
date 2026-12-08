import { accessSync, constants, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { MODULES } from '../module-composition';
import { regenerateLlmstxt } from '../ai-context';
import { MODULE_CONTRACTS, compositionGaps, computeBaseline, loadTrackingFile, resolveModules, saveTrackingFile, type ResolutionPlan } from '@svforge/addon-kit';
import { addonSpec, svRunner, type SpawnPort } from './add';
import { COMPAT_MANIFEST, assertCompatManifest, loadCompatManifest, type CompatManifest } from '../compat';
import { plannedPackage, type PlannedCommand, type PlannedPackage } from './plan';
import { PARAGLIDE_ADD_SPEC } from '../i18n';
import { dockerDeploymentFiles } from '../docker-deployment';
import { SDFORGE_RECIPE_VERSION } from '../recipe-version';

/**
 * `svforge create <dir>` — the one-command project creator (#417).
 *
 * An ORCHESTRATOR, never a second SvelteKit generator: it collects the
 * product-level choices once, builds an inspectable plan (through the same
 * resolver as `svforge add`), invokes the official `sv create`, applies the
 * SVForge template + modules with ONE grouped `sv add`, installs once, then
 * validates the result. Failures happen BEFORE the target is touched
 * whenever possible, and a partially configured project is never reported
 * as success.
 */

export interface CreateCommandOptions {
	dir?: string;
	template?: 'base' | 'dashboard';
	pm?: string;
	/** Pinned `sv` binary (deterministic CI); default: the pm dlx runner. */
	svCmd?: string;
	testing?: 'vitest' | 'playwright';
	hooks?: 'none' | 'lefthook';
	/** Module ids, or 'all' for the complete canonical set. */
	modules?: string[] | 'all';
	/** Explicit runtime attestation; validated against the selected deployment/modules. */
	runtime?: string;
	/** Initialize a Git repository (#417). Default true. */
	gitInit?: boolean;
	/** Initialize an already-installed Graphify binary for this project. Opt-in. */
	graphify?: boolean;
	/** Explicit local environment preparation for Dashboard projects (#589). */
	setup?: 'compose' | 'existing' | 'later';
	/** Optional production deployment recipe. */
	deploy?: 'none' | 'docker';
	/** Explicit consent to initialize the local schema (Dashboard, #589). */
	initSchema?: boolean;
	yes?: boolean;
	interactive?: boolean;
	devRoot?: string;
	/**
	 * Directory of EXTRACTED packaged add-ons (`<addonRoot>/<moduleId>`), used by
	 * the release golden path (#470) so a pre-publish run resolves the CURRENT
	 * artifacts instead of the checkout or the registry. Fails closed: a missing
	 * artifact is an error, never a silent npm fallback.
	 */
	addonRoot?: string;
	/**
	 * Exact npm version for the template + module add-ons (#470). Legacy single
	 * override; prefer `compatManifest`, which carries the exact per-package
	 * versions of a release.
	 */
	addonVersion?: string;
	/** Path to a compatibility manifest (or a release plan carrying one). */
	compatManifestPath?: string;
	/** In-memory compatibility manifest (programmatic/tests). */
	compatManifest?: CompatManifest;
	prompt?: CreatePromptPort;
	spawn?: SpawnPort;
	/** Post-create validation (defaults to `svforge doctor`). */
	validate?: (dir: string) => Promise<number>;
}

export interface CreatePromptPort {
	text(message: string, defaultValue?: string): Promise<string>;
	select(message: string, options: { value: string; label: string }[]): Promise<string>;
	multiselect(message: string, options: { value: string; label: string }[]): Promise<string[]>;
	confirm(message: string): Promise<boolean>;
}

export interface CreatePlan {
	dir: string;
	template: 'base' | 'dashboard';
	pm: string;
	testing: 'vitest' | 'playwright';
	hooks: 'none' | 'lefthook';
	/** Final module list in deterministic install order. */
	modules: string[];
	/** True when the user picked the implicit "All modules" mode. */
	allModules: boolean;
	/** Chosen (or attested) runtime profile, when one is required. */
	runtime?: 'long-lived-node';
	/** Whether the project gets a Git repository (#417 choice). */
	gitInit: boolean;
	/** Whether project-scoped Graphify initialization was explicitly requested. */
	graphify: boolean;
	/** Local environment choice recorded in the plan (#589). */
	setup?: 'compose' | 'existing' | 'later';
	/** Optional production deployment recipe. */
	deploy: 'none' | 'docker';
	/** Whether the plan carries explicit schema-initialization consent (#589). */
	initSchema: boolean;
	plan: ResolutionPlan;
	/** Exact commands passed to the official `sv` CLI during apply. */
	commands: PlannedCommand[];
	/** Package specs used by those commands, including exact compatible versions when known. */
	packages: PlannedPackage[];
}

export interface CreateCommandResult {
	code: number;
	plan?: CreatePlan;
	/** Resolver output when validation blocks before a complete create plan exists. */
	resolution?: ResolutionPlan;
	/** The stage that failed: create | add | git | record | validate | graphify. */
	failedStage?: 'create' | 'add' | 'git' | 'record' | 'validate' | 'graphify';
	aborted?: 'declined' | 'invalid' | 'safety';
	message?: string;
	notice?: string;
}

/** Every official module, from the canonical registry — never a hard list. */
export function expandAllModules(): string[] {
	return Object.keys(MODULES).sort();
}

/** Modules that can be added to one template without missing structural capabilities. */
export function selectableModulesForTemplate(template: 'base' | 'dashboard'): string[] {
	return Object.keys(MODULES).sort().filter((id) => compositionGaps(template, [MODULES[id]]).length === 0);
}

/**
 * Modules whose REQUIRED capabilities include a runtime.* constraint —
 * derived from the canonical registry, never hard-coded (#419/#417 review):
 * a future module requiring runtime.* lands here automatically.
 */
export function runtimeRequiringModules(moduleIds: string[]): string[] {
	return moduleIds.filter((id) =>
		MODULE_CONTRACTS[id]?.requires.some((capability) => capability.startsWith('runtime.'))
	);
}

/** Locate an already-installed Graphify executable without invoking a shell or installing anything. */
export function findGraphifyBinary(
	pathValue = process.env.PATH ?? '',
	platform: NodeJS.Platform = process.platform,
	pathExtValue = process.env.PATHEXT ?? '.EXE;.CMD;.BAT'
): string | undefined {
	const extensions = platform === 'win32' ? ['', ...pathExtValue.split(';').filter(Boolean)] : [''];
	for (const directory of pathValue.split(delimiter).map((entry) => entry || process.cwd())) {
		for (const extension of extensions) {
			const candidate = resolve(directory, `graphify${extension}`);
			try {
				accessSync(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK);
				return candidate;
			} catch {
				// Continue through PATH; absence is an ordinary optional-tool case.
			}
		}
	}
	return undefined;
}

/**
 * Non-interactive flag parser for `svforge create` — value-aware (#419
 * review): flag values must never be mistaken for the positional directory.
 */
export function parseCreateArgs(args: string[]): CreateCommandOptions & { dir?: string; yes?: boolean } {
	const parsed: CreateCommandOptions & { dir?: string; yes?: boolean } = {};
	const valueFlags: Record<string, (value: string) => void> = {
		'--template': (v) => (parsed.template = v as 'base' | 'dashboard'),
		'--pm': (v) => (parsed.pm = v),
		'--testing': (v) => (parsed.testing = v as 'vitest' | 'playwright'),
		'--hooks': (v) => (parsed.hooks = v as 'none' | 'lefthook'),
		'--runtime': (v) => (parsed.runtime = v),
		'--sv-cmd': (v) => (parsed.svCmd = v),
		'--dev-root': (v) => (parsed.devRoot = v),
		'--addon-root': (v) => (parsed.addonRoot = v),
		'--addon-version': (v) => (parsed.addonVersion = v),
		'--compat-manifest': (v) => (parsed.compatManifestPath = v),
		'--modules': (v) => (parsed.modules = v === 'all' ? 'all' : v.split(',').map((m) => m.trim())),
		'--setup': (v) => (parsed.setup = v as 'compose' | 'existing' | 'later'),
		'--deploy': (v) => (parsed.deploy = v as 'none' | 'docker')
	};
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (valueFlags[arg]) {
			valueFlags[arg](args[++i]);
			continue;
		}
		if (arg === '--git-init') {
			parsed.gitInit = true;
			continue;
		}
		if (arg === '--no-git-init') {
			parsed.gitInit = false;
			continue;
		}
		if (arg === '--graphify') {
			parsed.graphify = true;
			continue;
		}
		if (arg === '--yes') {
			parsed.yes = true;
			continue;
		}
		if (arg === '--init-schema') {
			parsed.initSchema = true;
			continue;
		}
		if (!arg.startsWith('-') && !parsed.dir) parsed.dir = arg;
	}
	return parsed;
}

function createExecutionPlan(
	cwd: string,
	target: string,
	dir: string,
	template: 'base' | 'dashboard',
	pm: string,
	testing: 'vitest' | 'playwright',
	hooks: 'none' | 'lefthook',
	resolution: ResolutionPlan,
	options: CreateCommandOptions,
	compatVersions?: Record<string, string>
): { commands: PlannedCommand[]; packages: PlannedPackage[] } {
	const sv = svRunner(pm, options.svCmd);
	const createArgs = [...sv.prefix, 'create', dir, '--template', 'minimal', '--types', 'ts', '--no-add-ons', '--no-install', '--no-download-check'];
	const sourceForSpec = (spec: string): PlannedPackage['source'] => {
		if (spec.startsWith('file:')) return options.addonRoot ? 'packaged-artifact' : 'workspace';
		if (compatVersions) return 'compatibility-manifest';
		if (options.addonVersion) return 'explicit-version';
		return 'registry';
	};
	const localTemplate =
		options.devRoot && existsSync(join(options.devRoot, 'packages', 'svforge'))
			? `file:${join(options.devRoot, 'packages', 'svforge')}`
			: undefined;
	const packagedTemplate = options.addonRoot ? `file:${join(options.addonRoot, 'svforge')}` : undefined;
	const compatibleTemplate = compatVersions?.svforge;
	const templateAddon = localTemplate ?? packagedTemplate ??
		(compatibleTemplate ? `svforge@${compatibleTemplate}` : options.addonVersion ? `svforge@${options.addonVersion}` : 'svforge');
	const templateSpec = `${templateAddon}=template:${template}+testing:${testing}+hooks:${hooks}`;
	const moduleSpecs = resolution.order.map((id) => {
		const spec = addonSpec(id, {
			devRoot: options.devRoot,
			addonRoot: options.addonRoot,
			version: options.addonVersion,
			compatVersions
		});
		const addonOptions = Object.entries(MODULES[id]?.addonOptions ?? {});
		return addonOptions.length === 0 ? spec : `${spec}=${addonOptions.map(([key, value]) => `${key}:${value}`).join('+')}`;
	});
	const addArgs = [...sv.prefix, 'add', templateSpec, ...moduleSpecs, '--install', pm, '--no-download-check', '--no-git-check'];
	// #547: the dashboard's auth/DB foundation belongs to the official `sv`
	// integrations. They run BEFORE the SVForge add-on (which only extends
	// their output); installation is deferred to the final `sv add` so the
	// project is installed exactly once with the selected package manager.
	// #547 phase B: the official Paraglide integration owns the i18n wiring
	// (inlang project, vite plugin, hooks, html placeholders) for EVERY
	// template. It runs FIRST so the Better Auth add-on composes its handle
	// after `handleParaglide`.
	const officialCommands = [
		...(options.deploy === 'docker' ? [{
			executable: sv.command,
			args: [...sv.prefix, 'add', 'sveltekit-adapter=adapter:node', '--no-install', '--no-download-check', '--no-git-check'],
			cwd: target
		}] : []),
		{
			executable: sv.command,
			args: [
				...sv.prefix,
				'add',
				PARAGLIDE_ADD_SPEC,
				'--no-install',
				'--no-download-check',
				'--no-git-check'
			],
			cwd: target
		},
		...(template === 'dashboard'
			? [
					{
						executable: sv.command,
						args: [
							...sv.prefix,
							'add',
							'drizzle=database:postgresql+client:postgres.js+docker:no',
							'--no-install',
							'--no-download-check',
							'--no-git-check'
						],
						cwd: target
					},
					{
						executable: sv.command,
						args: [...sv.prefix, 'add', 'better-auth=demo:', '--no-install', '--no-download-check', '--no-git-check'],
						cwd: target
					}
				]
			: [])
	];
	return {
		commands: [
			{ executable: sv.command, args: createArgs, cwd },
			...officialCommands,
			{ executable: sv.command, args: addArgs, cwd: target }
		],
		packages: [
			plannedPackage('svforge', templateSpec, sourceForSpec(templateSpec)),
			...resolution.order.map((id, index) => plannedPackage(`@svforge/${id}`, moduleSpecs[index]!, sourceForSpec(moduleSpecs[index]!)))
		]
	};
}

export async function runCreateCommand(
	cwd: string,
	options: CreateCommandOptions
): Promise<CreateCommandResult> {
	const interactive = options.interactive ?? (process.stdin.isTTY === true && !options.yes);
	const prompt = options.prompt;

	// ── 1. Gather the product-level choices ──
	let dir = options.dir;
	let template = options.template;
	let pm: string | undefined = options.pm;
	let testing = options.testing ?? 'vitest';
	let hooks = options.hooks ?? 'none';
	const graphify = options.graphify ?? false;
	let deploy = options.deploy;
	let modulesChoice = options.modules;
	// #417: Git initialization is a product choice (default true).
	let gitInit = options.gitInit ?? true;
	const wantsAll = modulesChoice === 'all';

	if (interactive && prompt) {
		if (!dir) dir = await prompt.text('Project directory?', 'my-app');
		if (!template && !wantsAll) {
			template = (await prompt.select('Which SvelteForge template?', [
				{ value: 'base', label: 'Base — UI kit + layouts + forms (landing, portfolio, marketing…)' },
				{ value: 'dashboard', label: 'Dashboard — Base + Better Auth + PostgreSQL + admin UI' }
			])) as 'base' | 'dashboard';
		}
		if (!pm) {
			pm = (await prompt.select('Which package manager?', [
				{ value: 'bun', label: 'Bun' },
				{ value: 'npm', label: 'npm' },
				{ value: 'pnpm', label: 'pnpm' },
				{ value: 'yarn', label: 'Yarn' }
			])) as string;
		}
		if (!options.testing) {
			testing = (await prompt.select('Which testing profile?', [
				{ value: 'vitest', label: 'Vitest — unit and server behavior tests' },
				{ value: 'playwright', label: 'Playwright — Vitest plus full browser tests' }
			])) as 'vitest' | 'playwright';
		}
		if (!options.hooks) {
			hooks = (await prompt.select('Run the optional SVForge component-reuse check before Git commits?', [
				{ value: 'none', label: 'None — no automatic commit check' },
				{ value: 'lefthook', label: 'Lefthook — run the focused design checker on UI changes' }
			])) as 'none' | 'lefthook';
		}
		if (!modulesChoice) {
			// Present only modules whose declared capabilities this template provides.
			// Base remains simple: no cross-template "All modules" shortcut and no
			// auth/database-only addons that would fail later in the resolver.
			const choices = selectableModulesForTemplate(template!).map((id) => ({
				value: id,
				label: `${id} — ${MODULES[id].description}`
			}));
			if (template === 'dashboard') {
				choices.push({ value: '__all__', label: 'All modules — the complete dashboard stack' });
			}
			const picked = await prompt.multiselect('Optional modules (empty = none)?', choices);
			modulesChoice = picked.includes('__all__') ? 'all' : picked;
		}
		if (options.gitInit === undefined) {
			gitInit = await prompt.confirm('Initialize a Git repository?');
		}
		if (deploy === undefined) {
			deploy = (await prompt.select('Generate an optional production deployment recipe?', [
				{ value: 'none', label: 'None — no deployment files' },
				{ value: 'docker', label: 'Docker — production Node container recipe' }
			])) as 'none' | 'docker';
		}
	}

	// ── 2. Non-interactive completeness: never pause for a hidden prompt ──
	if (deploy !== undefined && deploy !== 'none' && deploy !== 'docker') {
		return { code: 1, aborted: 'invalid', message: `Unsupported deployment recipe "${deploy}". Choose --deploy none or --deploy docker.` };
	}
	const missing: string[] = [];
	if (!dir) missing.push('--dir (positional)');
	if (!pm) missing.push('--pm');
	if (!modulesChoice) missing.push('--modules');
	if (missing.length > 0) {
		return {
			code: 1,
			aborted: 'invalid',
			message: `Missing required choices: ${missing.join(', ')}. Provide them as flags for non-interactive use.`
		};
	}

	// ── 3. All-modules mode: implicit dashboard, explicit refusal otherwise ──
	const allModules = modulesChoice === 'all';
	const requestedModules: string[] = allModules ? expandAllModules() : (modulesChoice as string[]);
	let effectiveTemplate = template;
	if (allModules) {
		// The interactive picker offers All only on Dashboard. Keep rejecting
		// contradictory explicit arguments or invalid prompt responses, even
		// before file creation. --modules all alone can still imply Dashboard.
		if (template === 'base') {
			return {
				code: 1,
				aborted: 'invalid',
				message: 'All-modules mode requires the dashboard template (auth, admin and PostgreSQL foundations). Drop --template base or pick explicit modules.'
			};
		}
		effectiveTemplate = 'dashboard';
	}
	if (!effectiveTemplate) {
		return { code: 1, aborted: 'invalid', message: 'Missing required choices: --template.' };
	}

	// ── 4. Runtime honesty: realtime/jobs cannot live on serverless (#417) ──
	const runtimeCaps = runtimeRequiringModules(requestedModules);
	if (options.runtime && options.runtime !== 'long-lived-node') {
		const requirement = deploy === 'docker' ? "Docker deployment requires the 'long-lived-node' runtime" : 'Unsupported runtime';
		return { code: 1, aborted: 'invalid', message: `${requirement}: "${options.runtime}".` };
	}
	let runtime: 'long-lived-node' | undefined = options.runtime === 'long-lived-node' ? options.runtime : (deploy === 'docker' ? 'long-lived-node' : undefined);
	if (runtimeCaps.length > 0) {
		if (!runtime && interactive && prompt) {
			const approved = await prompt.confirm(
				`The selected module(s) ${runtimeCaps.join(', ')} require a long-lived Node runtime (WebSocket servers and/or a background worker). Serverless and edge platforms CANNOT host them. Continue with a long-lived runtime?`
			);
			if (!approved) {
				return { code: 0, aborted: 'declined', message: 'Declined — nothing was created. Choose a long-lived runtime or drop the realtime/jobs modules.' };
			}
			runtime = 'long-lived-node';
		}
		if (!runtime) {
			return {
				code: 1,
				aborted: 'invalid',
				message: `The module(s) ${runtimeCaps.join(', ')} require a long-lived Node runtime. Pass --runtime long-lived-node (or choose modules that fit serverless). Nothing was created.`
			};
		}
		if (runtime !== 'long-lived-node') {
			return { code: 1, aborted: 'invalid', message: `Unsupported runtime "${runtime}". Only 'long-lived-node' is supported today.` };
		}
	}

	// ── 5. Plan through the shared resolver (#419) ──
	const resolution = resolveModules({ requested: requestedModules, template: effectiveTemplate });
	if (resolution.unknownModules.length > 0) {
		return {
			code: 1,
			resolution,
			aborted: 'invalid',
			message: `Unknown module(s): ${resolution.unknownModules.join(', ')}. Available: ${Object.keys(MODULES).sort().join(', ')}.`
		};
	}
	if (resolution.errors.length > 0) {
		return {
			code: 1,
			resolution,
			aborted: 'invalid',
			message: `Invalid composition: ${resolution.errors.map((e) => `${e.kind}:${e.capability}`).join(', ')}.`
		};
	}

	// ── 5b. Add-on source resolution (#470) ──
	// `--addon-root` and `--dev-root` source the add-ons from explicit
	// directories; `--addon-version` is a single legacy override. Otherwise the
	// exact per-package compatible versions come from the compatibility
	// manifest — the embedded one by default (so a user's `svforge create
	// --modules all` installs the versions shipped with their `svforge`), or an
	// explicit one for post-publish validation. Nothing silently falls back to
	// npm `latest`.
	const useCompatManifest = !options.devRoot && !options.addonRoot && !options.addonVersion;
	const compatManifest = useCompatManifest
		? assertCompatManifest(
				options.compatManifest ??
					(options.compatManifestPath ? loadCompatManifest(options.compatManifestPath) : COMPAT_MANIFEST)
			)
		: undefined;
	const compatVersions = compatManifest?.packages;
	// Fail closed BEFORE creating anything: with an explicit --addon-root every
	// requested template + module artifact must be present in it.
	if (options.addonRoot) {
		const missingArtifacts: string[] = [];
		if (!existsSync(join(options.addonRoot, 'svforge'))) missingArtifacts.push('svforge');
		for (const id of resolution.order) {
			if (!existsSync(join(options.addonRoot, id))) missingArtifacts.push(id);
		}
		if (missingArtifacts.length > 0) {
			return {
				code: 1,
				aborted: 'invalid',
				message: `--addon-root "${options.addonRoot}" is missing the packaged artifact(s): ${missingArtifacts.join(', ')}. Refusing to fall back to npm — the pre-publish gate must validate the current packaged artifacts only. Nothing was created.`
			};
		}
	}

	// ── 6. Safety: never touch an existing non-empty directory ──
	const target = resolve(cwd, dir!);
	if (existsSync(target) && readdirSync(target).length > 0) {
		return {
			code: 1,
			aborted: 'safety',
			message: `Target directory "${target}" already exists and is not empty. Remove it manually if intended — SVForge never deletes existing files.`
		};
	}

	const executionPlan = createExecutionPlan(
		cwd, target, dir!, effectiveTemplate, pm!, testing, hooks, resolution, { ...options, deploy: deploy ?? 'none' }, compatVersions
	);
	const createPlan: CreatePlan = {
		dir: target,
		template: effectiveTemplate,
		pm: pm!,
		testing,
		hooks,
		modules: resolution.order,
		allModules,
		runtime,
		gitInit,
		graphify,
		setup: options.setup,
		initSchema: options.initSchema === true,
		deploy: deploy ?? 'none',
		plan: resolution,
		...executionPlan
	};

	// ── 7. Inspectable plan, then confirm ──
	const summary = [
		`Directory:        ${target}`,
		`Template:         ${effectiveTemplate}${allModules && !template ? ' (implied by all-modules)' : ''}`,
		`Package manager:  ${pm}`,
		`Testing:          ${testing}`,
		`Pre-commit hook:  ${hooks}`,
		`Modules (${resolution.order.length}): ${resolution.order.join(', ')}`,
		runtime ? `Runtime:          ${runtime} (the selected modules require it)` : undefined,
		`Git:              ${gitInit ? 'initialize' : 'skip'}`,
		effectiveTemplate === 'dashboard'
			? `Local setup:      ${options.setup ?? (interactive && prompt && !options.yes ? 'ask after creation' : 'not requested (run bash scripts/setup.sh)')}`
			: undefined,
		`Deployment:       ${deploy ?? 'none'}`,
		`Graphify:         ${graphify ? 'initialize if installed' : 'skip (opt-in)'}`
	].filter(Boolean) as string[];
	if (interactive && prompt && !options.yes) {
		const approved = await prompt.confirm(`Create the project with this plan?\n${summary.map((l) => `  ${l}`).join('\n')}`);
		if (!approved) {
			return { code: 0, plan: createPlan, aborted: 'declined', message: 'Declined — nothing was created.' };
		}
	}

	const spawn = options.spawn;
	if (!spawn) {
		// No spawn port: plan-only mode (test seam; the CLI always spawns).
		return { code: 0, plan: createPlan };
	}

	// ── 8. Execute the exact official sv commands exposed by plan mode ──
	// #547: a dashboard plan runs the official auth/DB add-ons before the
	// grouped SVForge add, so every planned add executes in order.
	const [createCommand, ...addCommands] = createPlan.commands;
	const createCode = await spawn(
		createCommand!.executable,
		createCommand!.args,
		{ cwd: createCommand!.cwd, stdio: 'inherit' }
	);
	if (createCode !== 0) {
		return {
			code: createCode,
			plan: createPlan,
			failedStage: 'create',
			message: '`sv create` failed — see its output above. Nothing else was run; remove the partial directory manually if needed (SVForge never deletes it).'
		};
	}

	for (const addCommand of addCommands) {
		const addCode = await spawn(
			addCommand.executable,
			addCommand.args,
			{ cwd: addCommand.cwd, stdio: 'inherit' }
		);
		if (addCode !== 0) {
			return {
				code: addCode,
				plan: createPlan,
				failedStage: 'add',
				message: '`sv add` failed — see its output above. The project exists but is not fully configured; it is NOT ready to use.'
			};
		}
	}
	// #426 review: sv can CANCEL the add silently (verifications prompt
	// answered by its non-TTY default) while still exiting 0. The manifest
	// written by the addons is the ground truth — its absence fails loudly.
	if (!existsSync(join(target, '.svforge.json'))) {
		return {
			code: 1,
			plan: createPlan,
			failedStage: 'add',
			message: '`sv add` completed without applying any add-on (no .svforge.json). The project is NOT configured — remove it manually and re-run, or run the sv add step yourself to see the prompt.'
		};
	}
	// #470 Blocker A: `sv add` can exit 0 while silently dropping a requested
	// module. The manifest written by the add-ons is the ground truth — a
	// partially configured project is never reported as success.
	{
		const installedManifestPath = join(target, '.svforge.json');
		let installedManifest: { template?: string; modules?: unknown };
		try {
			installedManifest = JSON.parse(readFileSync(installedManifestPath, 'utf8'));
		} catch (error) {
			return {
				code: 1,
				plan: createPlan,
				failedStage: 'validate',
				message: `Could not parse .svforge.json to verify the installed modules: ${error instanceof Error ? error.message : error}. The project is NOT ready.`
			};
		}
		const installedModules = new Set(Array.isArray(installedManifest.modules) ? installedManifest.modules : []);
		const missingModules = resolution.order.filter((id) => !installedModules.has(id));
		if (missingModules.length > 0) {
			return {
				code: 1,
				plan: createPlan,
				failedStage: 'validate',
				message: `Requested module(s) missing after installation: ${missingModules.join(', ')}. The project is NOT ready — remove it manually and re-run, or install the missing modules explicitly.`
			};
		}
		if (installedManifest.template && installedManifest.template !== effectiveTemplate) {
			return {
				code: 1,
				plan: createPlan,
				failedStage: 'validate',
				message: `Installed template "${installedManifest.template}" does not match the requested "${effectiveTemplate}". The project is NOT ready.`
			};
		}
	}

	if (createPlan.deploy === 'docker') {
		let deploymentFiles: Record<string, string>;
		try {
			deploymentFiles = dockerDeploymentFiles(target, effectiveTemplate);
		} catch (error) {
			return { code: 1, plan: createPlan, failedStage: 'validate', message: error instanceof Error ? error.message : String(error) };
		}
		const tracking = loadTrackingFile(target);
		const conflicts = [
			...Object.keys(deploymentFiles).filter((file) => existsSync(join(target, file))),
			...(tracking.docker ? ['.svforge-versions.json (Docker recipe already tracked)'] : [])
		];
		if (conflicts.length) {
			return { code: 1, plan: createPlan, failedStage: 'validate', message: `Docker recipe refused to overwrite existing file(s): ${conflicts.join(', ')}.` };
		}
		for (const [file, contents] of Object.entries(deploymentFiles)) writeFileSync(join(target, file), contents, { flag: 'wx' });
		tracking.docker = {
			version: SDFORGE_RECIPE_VERSION,
			fileChecksums: computeBaseline(Object.fromEntries(Object.entries(deploymentFiles).map(([file, contents]) => [`/${file}`, contents])), Object.keys(deploymentFiles).map((file) => `/${file}`)),
			updatedAt: new Date().toISOString()
		};
		saveTrackingFile(target, tracking);
	}

	// ── 8b. Git initialization choice (#417) ──
	// sv create has no supported switch: it initializes git itself. The
	// default keeps it (verifying it happened); a declined choice removes
	// the .git OUR orchestration just created — never a pre-existing one
	// (non-empty targets are refused earlier, so .git can only come from sv).
	const gitDir = join(target, '.git');
	if (createPlan.gitInit) {
		if (!existsSync(gitDir)) {
			const gitCode = await spawn('git', ['init'], { cwd: target, stdio: 'inherit' });
			if (gitCode !== 0) {
				return {
					code: gitCode,
					plan: createPlan,
					failedStage: 'git',
					message: '`git init` failed — the project files are complete; initialize Git manually.'
				};
			}
		}
	} else if (existsSync(gitDir)) {
		rmSync(gitDir, { recursive: true, force: true });
	}

	// ── 9. Record the chosen runtime honestly ──
	const manifestPath = join(target, '.svforge.json');
	if (runtime && existsSync(manifestPath)) {
		try {
			const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
				deployment?: { profile?: string; profiles?: unknown };
				[key: string]: unknown;
			};
			manifest.deployment = { ...(manifest.deployment ?? {}), profile: runtime };
			writeFileSync(manifestPath, `${JSON.stringify(manifest, null, '\t')}\n`);
			try {
				writeFileSync(join(target, 'llms.txt'), regenerateLlmstxt(JSON.stringify(manifest)));
			} catch {
				// Cosmetic: the manifest is patched (the honest record); a stale
				// llms.txt can be regenerated with `npx svforge context`.
			}
		} catch {
			return {
				code: 1,
				plan: createPlan,
				failedStage: 'record',
				message: 'Could not record the runtime profile in .svforge.json — fix the manifest, then run `npx svforge context`.'
			};
		}
	}

	// ── 10. Validate: a partially configured project is never a success ──
	// A fresh dashboard legitimately carries configuration WARNINGS (S3
	// credentials to fill, etc.) — they are surfaced by the doctor report
	// but only hard ERRORS fail the delivery (#417 review follow-up).
	const validate = options.validate ?? (async (dir: string) => {
		const { doctor } = await import('../doctor');
		const report = await doctor(dir);
		const errors = (report.results ?? []).filter((r) => r.status === 'error');
		return errors.length === 0 ? 0 : 1;
	});
	const validateCode = await validate(target);
	if (validateCode !== 0) {
		return {
			code: validateCode,
			plan: createPlan,
			failedStage: 'validate',
			message: 'Post-create validation failed (`svforge doctor`) — inspect the report above before using the project.'
		};
	}

	// ── 10b. Optional local environment preparation (#589) ──
	// Strictly post-create and opt-in: `--plan`/`--json` return before this
	// point, `--yes` never prompts, and a failed setup never deletes or
	// invalidates the generated project.
	let setupNotice: string | undefined;
	if (effectiveTemplate === 'dashboard') {
		let choice = options.setup;
		if (!choice && interactive && prompt && !options.yes) {
			const picked = await prompt.select('Prepare local development environment?', [
				{ value: 'compose', label: 'Docker Compose PostgreSQL (recommended, local only)' },
				{ value: 'existing', label: 'Use an existing PostgreSQL database' },
				{ value: 'later', label: 'Configure later' }
			]);
			choice = picked as 'compose' | 'existing' | 'later';
		}
		if (choice && choice !== 'later') {
			let databaseUrl: string | undefined;
			if (choice === 'existing') {
				databaseUrl = process.env.SVFORGE_DATABASE_URL?.trim();
				if (!databaseUrl && interactive && prompt) {
					databaseUrl = (await prompt.text('PostgreSQL connection URL (stored in the ignored .env, never logged)')).trim() || undefined;
				}
				if (!databaseUrl) {
					setupNotice = 'Local setup skipped: set SVFORGE_DATABASE_URL or rerun `bash scripts/setup.sh` in the project.';
				}
			}
			if (choice === 'compose' || databaseUrl) {
				const baseArgs = ['scripts/setup.sh', ...(choice === 'compose' ? ['--compose'] : [])];
				const setupEnv = databaseUrl ? { ...process.env, SVFORGE_DATABASE_URL: databaseUrl } : process.env;
				let setupCode = await spawn('bash', baseArgs, { cwd: target, stdio: 'inherit', env: setupEnv });
				let initSchema = options.initSchema === true;
				if (setupCode === 0 && !initSchema && interactive && prompt) {
					initSchema = await prompt.confirm('Initialize local database schema now? (db:push against the verified local database only)');
				}
				if (setupCode === 0 && initSchema) {
					setupCode = await spawn('bash', [...baseArgs, '--init-schema'], { cwd: target, stdio: 'inherit', env: setupEnv });
				}
				if (setupCode !== 0) {
					setupNotice = 'Project created, but local environment setup failed — inspect the output above; the generated files are intact. Rerun `bash scripts/setup.sh --compose` (or --database-url) when ready.';
				}
			}
		} else if (!choice) {
			setupNotice = 'Local environment not prepared. Later: `bash scripts/setup.sh --compose` (Docker PostgreSQL) or configure DATABASE_URL yourself.';
		}
	}

	if (createPlan.graphify) {
		const graphifyBinary = findGraphifyBinary();
		if (!graphifyBinary) {
			return {
				code: 0,
				plan: createPlan,
				notice: ['Graphify not found on PATH; continuing without it. Install Graphify separately to initialize this project.', setupNotice].filter(Boolean).join(' ')
			};
		}

		for (const args of [
			['install', '--project'],
			['extract', '.', '--code-only']
		]) {
			try {
				const graphifyCode = await spawn(graphifyBinary, args, { cwd: target, stdio: 'inherit' });
				if (graphifyCode !== 0) {
					return {
						code: graphifyCode,
						plan: createPlan,
						failedStage: 'graphify',
						message: `Graphify failed while running \`${args.join(' ')}\` (exit ${graphifyCode}). The SVForge project is scaffolded and usable; Graphify may be partially initialized. Graphify is optional; SVForge did not add a Graphify runtime dependency.`
					};
				}
			} catch (error) {
				return {
					code: 1,
					plan: createPlan,
					failedStage: 'graphify',
					message: `Could not run Graphify \`${args.join(' ')}\`: ${error instanceof Error ? error.message : String(error)}. The SVForge project is scaffolded and usable; Graphify is optional, and SVForge did not add a Graphify runtime dependency.`
				};
			}
		}
		return { code: 0, plan: createPlan, notice: ['Graphify initialized this project and generated its code-only graph.', setupNotice].filter(Boolean).join(' ') };
	}

	return { code: 0, plan: createPlan, notice: setupNotice };
}

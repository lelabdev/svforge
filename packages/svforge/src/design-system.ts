/**
 * SVForge design-system harness (#240).
 *
 * Canonical catalog metadata and backwards-compatible API for component reuse checks.
 * The check implementation is shared with the scaffolded `check:design` command.
 */

import * as path from 'node:path';
import type { DiagnosticResult } from './doctor';
import { checkDesignSystem as runDesignCheck, findComponentDuplicate } from './design-checker.mjs';
import { SKELETON_PRIMITIVES as GENERATED_SKELETON_PRIMITIVES } from './skeleton-inventory';

export type Severity = 'ok' | 'warn' | 'error';

/**
 * One conservative avoid matcher, co-located with the catalog entry it
 * belongs to (#342 review). `component` is derived from the catalog key —
 * there is no second hand-maintained list to drift away from the catalog.
 */
export interface AvoidPatternSpec {
	/** Native element the heuristic targets. */
	element: string;
	/** Class prefixes that count as hand-styling. */
	styleTokens: string[];
	/** Class prefixes marking a legitimate Skeleton/SVForge usage. */
	legitTokens: string[];
	/** How styleTokens combine: any (one suffices) or all (all required). */
	match: 'any' | 'all';
	/** Optional source-level signal required alongside class tokens (for example an accessible control label). */
	attributePattern?: string;
	/** Human-readable reason shown in the diagnostic. */
	reason: string;
}

export interface CatalogEntry {
	path: string;
	category: 'primitives' | 'ui' | 'layout';
	useFor: string[];
	avoid?: string[];
	/**
	 * Machine-readable subset of the `avoid` contract (#342 review): only the
	 * reliably detectable cases. Every entry that declares these MUST also
	 * document the human-readable `avoid` list (validated by
	 * `deriveAvoidPatterns`).
	 */
	avoidPatterns?: AvoidPatternSpec[];
}

/**
 * Machine-readable catalog of the SvelteForge design system.
 *
 * The catalog mirrors the canonical filesystem structure (#242):
 * primitives/ (small generic bricks), ui/ (composed reusable), layout/ (page
 * structure). Paths are relative to src/lib/components/svforge/.
 */
export const SVFORGE_CATALOG: Record<string, CatalogEntry> = {
	// ── primitives ────────────────────────────────────────────────
	Button: {
		path: 'primitives/Button.svelte',
		category: 'primitives',
		useFor: ['primary/secondary actions', 'form submits', 'links as buttons'],
		avoid: ['raw <button class="...">', 'reinventing variants'],
		avoidPatterns: [
			{
				element: 'button',
				// No bare 'bg-': structural buttons (modal overlays, icon toggles)
				// legitimately use bg utilities — #342 gate caught AdminLayout.
				styleTokens: ['preset-filled-', 'preset-tonal-', 'preset-outlined-', 'shadow-'],
				legitTokens: ['btn'],
				match: 'any',
				reason: 'hand-styled <button>: use the SVForge Button component (or the Skeleton btn class)'
			}
		]
	},
	Badge: {
		path: 'primitives/Badge.svelte',
		category: 'primitives',
		useFor: ['status labels', 'counts', 'tags'],
		avoid: ['custom span + colored classes']
	},
	Toggle: {
		path: 'primitives/Toggle.svelte',
		category: 'primitives',
		useFor: ['boolean switches'],
		avoid: ['custom checkbox-as-toggle']
	},
	Checkbox: {
		path: 'primitives/Checkbox.svelte',
		category: 'primitives',
		useFor: ['multi-select booleans'],
		avoid: ['raw <input type=checkbox> without styling']
	},
	Input: {
		path: 'primitives/Input.svelte',
		category: 'primitives',
		useFor: ['text inputs'],
		avoid: ['raw <input>'],
		avoidPatterns: [
			{
				element: 'input',
				styleTokens: ['border-', 'shadow-', 'bg-', 'rounded-'],
				legitTokens: ['input'],
				match: 'any',
				reason: 'hand-styled <input>: use the SVForge Input component (or the Skeleton input class)'
			}
		]
	},
	Select: {
		path: 'primitives/Select.svelte',
		category: 'primitives',
		useFor: ['dropdown selection'],
		avoid: ['raw <select>'],
		avoidPatterns: [
			{
				element: 'select',
				styleTokens: ['border-', 'shadow-', 'bg-', 'rounded-'],
				legitTokens: ['select'],
				match: 'any',
				reason: 'hand-styled <select>: use the SVForge Select component (or the Skeleton select class)'
			}
		]
	},
	Textarea: {
		path: 'primitives/Textarea.svelte',
		category: 'primitives',
		useFor: ['multi-line text'],
		avoid: ['raw <textarea>'],
		avoidPatterns: [
			{
				element: 'textarea',
				styleTokens: ['border-', 'shadow-', 'bg-', 'rounded-'],
				legitTokens: ['textarea'],
				match: 'any',
				reason: 'hand-styled <textarea>: use the SVForge Textarea component (or the Skeleton textarea class)'
			}
		]
	},

	// ── ui (composed) ─────────────────────────────────────────────
	Card: {
		path: 'ui/Card.svelte',
		category: 'ui',
		useFor: ['content blocks', 'elevated surfaces', 'stat cards'],
		avoid: ['custom div + border + shadow'],
		avoidPatterns: [
			{
				element: 'div',
				styleTokens: ['border-', 'shadow-', 'rounded-'],
				legitTokens: ['card'],
				match: 'all',
				reason: 'card-like <div> (border + shadow + radius): use the SVForge Card component'
			}
		]
	},
	Alert: {
		path: 'ui/Alert.svelte',
		category: 'ui',
		useFor: ['info/success/warning/error notices'],
		avoid: ['alert alert-* bootstrap classes', 'custom colored div']
	},
	Table: {
		path: 'ui/Table.svelte',
		category: 'ui',
		useFor: ['data tables', 'CRUD lists'],
		avoid: ['raw <table> with ad-hoc classes'],
		avoidPatterns: [
			{
				element: 'table',
				styleTokens: [],
				legitTokens: [],
				match: 'any',
				reason: 'raw <table>: the SVForge Table component is the canonical data table (columns, slots, styling)'
			}
		]
	},
	Logo: {
		path: 'ui/Logo.svelte',
		category: 'ui',
		useFor: ['brand mark in navbar/footer'],
		avoid: ['inline svg brand per page']
	},
	Seo: {
		path: 'ui/Seo.svelte',
		category: 'ui',
		useFor: ['meta tags / SEO head'],
		avoid: ['hand-written <svelte:head> meta spam']
	},
	ThemeToggle: {
		path: 'ui/ThemeToggle.svelte',
		category: 'ui',
		useFor: ['application dark/light switching'],
		avoid: ['local button that changes the application theme'],
		avoidPatterns: [
			{
				element: 'button',
				styleTokens: ['btn'],
				legitTokens: [],
				match: 'all',
				attributePattern: "aria-label\\s*=\\s*['\"][^'\"]*(?:theme|dark mode|light mode)[^'\"]*['\"]",
				reason: 'ad-hoc application theme control: reuse the SVForge ThemeToggle component'
			}
		]
	},

	// ── layout ────────────────────────────────────────────────────
	Navbar: {
		path: 'layout/Navbar.svelte',
		category: 'layout',
		useFor: ['top navigation'],
		avoid: ['custom header + nav per page']
	},
	Footer: {
		path: 'layout/Footer.svelte',
		category: 'layout',
		useFor: ['page footer'],
		avoid: ['custom footer per page']
	},
	AuthLayout: {
		path: 'layout/AuthLayout.svelte',
		category: 'layout',
		useFor: ['shared login and setup composition'],
		avoid: ['duplicated authentication page layout']
	},
	PageHeader: {
		path: 'layout/PageHeader.svelte',
		category: 'layout',
		useFor: ['page title + description + header actions', 'the one canonical page-header composition'],
		avoid: [
			'hand-rolled flex/justify-between page header per route',
			'explicit size/variant overrides on equivalent primary header actions'
		]
	}
};

/**
 * Skeleton is the single source of UI primitives. These names must NOT be
 * recreated as project-local components (ERROR) — Skeleton already provides
 * them via @skeletonlabs/skeleton-svelte.
 *
 * GENERATED (#335) from the installed @skeletonlabs/skeleton-svelte package:
 * a newly exported primitive is protected automatically, without editing a
 * blacklist. See src/skeleton-inventory.ts.
 */
export const SKELETON_PRIMITIVES: string[] = GENERATED_SKELETON_PRIMITIVES;


export interface DesignSystemCheckOptions {
	/** Retained for API compatibility; structural similarity is no longer checked. */
	experimentalStructuralDuplication?: boolean;
}

/** Stable rule identifiers retained for existing custom adapters. */
export const DESIGN_RULE_IDS = {
	duplicatedSkeletonPrimitive: 'duplicatedSkeletonPrimitive',
	pageHeaderActionSize: 'pageHeaderActionSize'
} as const;

/** Stable diagnostic messages retained for existing custom adapters. */
export const DESIGN_MESSAGES = {
	duplicatedSkeletonPrimitive: (name: string, file: string) =>
		`Duplicated Skeleton primitive "${name}" at ${file}. Use ${name} from @skeletonlabs/skeleton-svelte or the svforge catalog instead.`,
	pageHeaderActionSize: (size: string, location: string) =>
		`Page header action at ${location} pins size "${size}". Equivalent page-header actions share the canonical Button defaults (variant, typography, size); drop the size override, or keep it only for a genuinely different context (compact toolbar, icon-only control) and say why.`
} as const;

/** Compatibility helper: only exact copies of installed Skeleton source qualify. */
export function duplicatedSkeletonPrimitiveName(filename: string, projectRoot: string): string | null {
	const duplicate = findComponentDuplicate(projectRoot, filename);
	return duplicate?.kind === 'Skeleton' ? path.basename(filename, '.svelte') : null;
}

/** Run the same canonical implementation used by generated projects. */
export async function checkDesignSystem(projectRoot: string, _options: DesignSystemCheckOptions = {}): Promise<DiagnosticResult[]> {
	const diagnostics = await runDesignCheck(projectRoot);
	return diagnostics.map((diagnostic) => ({ module: 'ds', status: diagnostic.status, message: diagnostic.msg }));
}

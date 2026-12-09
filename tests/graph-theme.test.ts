import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './helpers';

describe('KnowledgeGraph canvas theme (#714)', () => {
	const component = readFileSync(
		join(ROOT, 'packages/graph/templates/src/lib/components/svforge/graph/KnowledgeGraph.svelte'),
		'utf-8'
	);

	it('resolves default colors and typography from the mounted container', () => {
		expect(component).toContain("themeValue('--color-surface-500', '#808080')");
		expect(component).toContain("themeValue('--color-surface-contrast-500', 'CanvasText')");
		expect(component).toContain("themeValue('--typo-base--font-family', 'sans-serif')");
		expect(component).toContain('color-mix(in srgb, ${surface} 30%, transparent)');
		expect(component).toContain('color-mix(in srgb, ${surface} 60%, transparent)');
	});

	it('updates canvas colors on theme changes without overriding explicit link colors', () => {
		expect(component).toContain('themeObserver = new MutationObserver');
		expect(component).toContain('updateThemeColors();\n\t\tif (linkColor)');
		expect(component).toContain('graph.linkColor(typeof linkColor');
		expect(component).toContain('graph.refresh()');
		expect(component).toContain('element = element.parentElement');
	});

	it('disconnects theme observers when the graph component is destroyed', () => {
		expect(component).toContain('themeObserver?.disconnect()');
		expect(component).toContain('if (destroyed || !container) return;');
	});
});

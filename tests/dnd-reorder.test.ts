import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reorder } from '../packages/dnd/templates/src/lib/components/svforge/dnd/reorder';

type Item = { id: number; label: string };
const items: Item[] = [
	{ id: 1, label: 'first' },
	{ id: 2, label: 'second' },
	{ id: 3, label: 'third' }
];

describe('@svforge/dnd reorder', () => {
	it('enables the library keyboard support and uses its before/after drop contract', () => {
		const component = readFileSync(
			'packages/dnd/templates/src/lib/components/svforge/dnd/SortableList.svelte',
			'utf-8'
		);
		expect(component).toContain('keyboard: true');
		expect(component).toContain('state.dropPosition');
	});

	it('moves an item to index zero and returns the resulting order', () => {
		const next = reorder(items, 3, '0', 'before');

		expect(next?.map((item) => item.id)).toEqual([3, 1, 2]);
		expect(items.map((item) => item.id)).toEqual([1, 2, 3]);
	});

	it('rejects missing and out-of-range drop targets', () => {
		expect(reorder(items, 3, null, null)).toBeNull();
		expect(reorder(items, 3, '3', 'before')).toBeNull();
		expect(reorder(items, 3, '', 'before')).toBeNull();
		expect(reorder(items, 3, 'not-an-index', 'before')).toBeNull();
	});

	it('honors before/after drop positions while accounting for the removed item', () => {
		expect(reorder(items, 1, '2', 'after')?.map((item) => item.id)).toEqual([2, 3, 1]);
		expect(reorder(items, 3, '0', 'after')?.map((item) => item.id)).toEqual([1, 3, 2]);
	});
});

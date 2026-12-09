import { describe, expect, it } from 'vitest';
import { reorder } from '../packages/dnd/templates/src/lib/components/svforge/dnd/reorder';

type Item = { id: number; label: string };
const items: Item[] = [
	{ id: 1, label: 'first' },
	{ id: 2, label: 'second' },
	{ id: 3, label: 'third' }
];

describe('@svforge/dnd reorder', () => {
	it('moves an item to index zero and returns the resulting order', () => {
		const next = reorder(items, 3, '0');

		expect(next?.map((item) => item.id)).toEqual([3, 1, 2]);
		expect(items.map((item) => item.id)).toEqual([1, 2, 3]);
	});

	it('rejects missing and out-of-range drop targets', () => {
		expect(reorder(items, 3, null)).toBeNull();
		expect(reorder(items, 3, '3')).toBeNull();
		expect(reorder(items, 3, 'not-an-index')).toBeNull();
	});
});

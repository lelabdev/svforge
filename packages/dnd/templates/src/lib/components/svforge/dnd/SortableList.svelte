<script lang="ts" generics="T extends { id: string | number }">
	import { draggable, droppable, type DragDropState } from '@thisux/sveltednd';
	import { cn } from '#lib/utils/cn.js';
	import { reorder } from './reorder';
	import type { Snippet } from 'svelte';

	interface Props {
		items: T[];
		onReorder?: (items: T[]) => void;
		children: Snippet<[T]>;
		class?: string;
	}

	let {
		items = $bindable([]),
		onReorder,
		children,
		class: className = ''
	}: Props = $props();

	let activeId: string | number | null = $state(null);
	let overIndex: number | null = $state(null);

	function handleDragStart(state: DragDropState<T>) {
		activeId = state.draggedItem.id;
	}

	function handleDragEnd() {
		activeId = null;
		overIndex = null;
	}

	function handleDragEnter(state: DragDropState<T>) {
		overIndex = state.targetContainer == null ? null : Number(state.targetContainer);
	}

	function handleDrop(state: DragDropState<T>) {
		const { draggedItem, targetContainer } = state;

		const next = reorder(items, draggedItem.id, targetContainer, state.dropPosition);
		if (!next) {
			handleDragEnd();
			return;
		}

		items = next;
		onReorder?.(next);
		handleDragEnd();
	}
</script>

<ul class="space-y-2 {className}">
	{#each items as item, index (item.id)}
		<li
			use:droppable={{
				container: index.toString(),
				callbacks: {
					onDragEnter: handleDragEnter,
					onDrop: handleDrop
				}
			}}
			use:draggable={{
				container: index.toString(),
				dragData: item,
				keyboard: true,
				callbacks: {
					onDragStart: handleDragStart,
					onDragEnd: handleDragEnd
				}
			}}
			class={cn(
				'flex items-center gap-3 p-3 rounded-lg border border-surface-200-800 bg-surface-50-950 cursor-grab active:cursor-grabbing transition-all',
				activeId === item.id && 'opacity-50 scale-[0.98]',
				overIndex === index && activeId !== item.id && 'border-primary-700-300 bg-primary-500/5'
			)}
		>
			<span class="text-surface-700-300 select-none text-lg" aria-hidden="true">⠿</span>
			<div class="flex-1">
				{@render children(item)}
			</div>
		</li>
	{/each}
</ul>

<script lang="ts">
	import * as m from '#lib/paraglide/messages.js';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { AvatarInitial, Card, Table } from '#lib/components/svforge/ui/index.js';
	import { Badge, Button, Input } from '#lib/components/svforge/primitives/index.js';
	import { Power, Pencil } from '#lib/icons/index.js';

	export interface UserRow {
		id: string;
		name: string;
		email: string;
		disabled: boolean;
		emailVerified: boolean;
	}

	interface Props {
		users: UserRow[];
		currentUserId?: string;
		onedit: (user: UserRow) => void;
		onstatus: (user: UserRow) => void;
		onverify: SubmitFunction;
		search: string;
		page: number;
		hasNextPage: boolean;
		actionHref: (action: string) => string;
	}
	let { users, currentUserId, onedit, onstatus, onverify, search, page, hasNextPage, actionHref }: Props = $props();
	function pageHref(nextPage: number) {
		const params = new SvelteURLSearchParams();
		if (search) params.set('q', search);
		params.set('page', String(nextPage));
		return `?${params.toString()}`;
	}
	let columns = $derived([
		{ key: 'name', label: m.users_name() },
		{ key: 'email', label: m.users_email(), class: 'hidden sm:table-cell' },
		{ key: 'status', label: m.users_status() },
		{ key: 'actions', label: m.users_actions(), class: 'text-right' }
	]);

</script>

<form method="GET" class="flex max-w-xl items-end gap-2">
	<Input
		class="flex-1"
		label={m.users_search_label()}
		placeholder={m.users_search_placeholder()}
		data-testid="users-search"
		name="q"
		value={search}
	/>
	<Button type="submit" variant="tonal">{m.users_search_label()}</Button>
</form>

<Table {columns} rows={users} rowKey="id">
	{#snippet children({ row, col })}
		{#if col.key === 'name'}
			<div class="flex items-center gap-3">
				<AvatarInitial name={row.name} size="sm" />
				<div>
					<p class="font-medium">{row.name}</p>
					<p class="text-xs text-surface-700-300 sm:hidden">{row.email}</p>
				</div>
			</div>
		{:else if col.key === 'status'}
			{#if row.disabled}
				<Badge color="warning">{m.users_disabled()}</Badge>
			{:else}
				<form method="POST" action={actionHref('toggleVerify')} use:enhance={onverify}>
					<input type="hidden" name="id" value={row.id} />
					<input type="hidden" name="verified" value={String(row.emailVerified)} />
					<Button type="submit" variant="ghost" color="surface" class="min-h-11 px-2"
						aria-label={row.emailVerified ? m.users_pending() : m.users_verified()}>
						<Badge color={row.emailVerified ? 'success' : 'warning'}>
							{row.emailVerified ? m.users_verified() : m.users_pending()}
						</Badge>
					</Button>
				</form>
			{/if}
		{:else if col.key === 'actions'}
			<div class="flex items-center justify-end gap-1">
				<Button type="button" variant="tonal" color="surface" class="size-11 shrink-0 p-0"
					data-testid="users-edit" onclick={() => onedit(row)} aria-label={m.users_edit()}>
					<Pencil size={16} />
				</Button>
				<Button type="button" variant="tonal" color="warning" class="size-11 shrink-0 p-0"
					data-testid="users-status" onclick={() => onstatus(row)} disabled={row.id === currentUserId}
					aria-label={row.disabled ? m.users_reactivate() : m.users_deactivate()}>
					<Power size={16} />
				</Button>
			</div>
		{/if}
	{/snippet}
</Table>

{#if users.length === 0}
	<Card variant="outlined" class="py-8 text-center text-surface-700-300">{m.users_none()}</Card>
{/if}

<nav class="flex items-center justify-between" aria-label={m.users_heading()}>
	{#if page > 1}
		<Button href={pageHref(page - 1)} variant="tonal">{m.users_previous_page()}</Button>
	{:else}<span></span>{/if}
	<span>{m.users_page_number({ page })}</span>
	{#if hasNextPage}
		<Button href={pageHref(page + 1)} variant="tonal">{m.users_next_page()}</Button>
	{/if}
</nav>

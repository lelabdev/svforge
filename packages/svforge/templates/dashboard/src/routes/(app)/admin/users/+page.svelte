<script lang="ts">
	import type { PageData } from './$types';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import * as m from '#lib/paraglide/messages.js';
	import { AppDialog, Feedback } from '#lib/components/svforge/ui/index.js';
	import { Button, Input } from '#lib/components/svforge/primitives/index.js';
	import PageHeader from '#lib/components/svforge/layout/PageHeader.svelte';
	import { UserPlus, EnvelopeSimple } from '#lib/icons/index.js';
	import UserList from './_components/UserList.svelte';

	let { data }: { data: PageData } = $props();
	let currentUserId = $derived(page.data.user?.id);

	function actionHref(action: string) {
		const query = page.url.searchParams.toString();
		return `${query ? `?${query}&` : '?'}?/${action}`;
	}

	let feedback = $state<{ type: 'success' | 'error'; message: string } | null>(null);

	// Modal state
	let modal = $state<'create' | 'edit' | 'status' | 'invite' | null>(null);
	let editUser = $state<{ id: string; name: string; email: string } | null>(null);
	let statusTarget = $state<{ id: string; name: string; disabled: boolean } | null>(null);

	// Form fields
	let formName = $state('');
	let formEmail = $state('');
	let formPassword = $state('');

	function openCreate() {
		formName = '';
		formEmail = '';
		formPassword = '';
		modal = 'create';
	}

	function openInvite() {
		formEmail = '';
		modal = 'invite';
	}

	function openEdit(u: { id: string; name: string; email: string }) {
		editUser = { id: u.id, name: u.name, email: u.email };
		formName = u.name;
		formEmail = u.email;
		modal = 'edit';
	}

	function openStatus(u: { id: string; name: string; disabled: boolean }) {
		statusTarget = { id: u.id, name: u.name, disabled: u.disabled };
		modal = 'status';
	}

	function closeModal() {
		modal = null;
		editUser = null;
		statusTarget = null;
	}

	// Modal copy stays page-owned: the AppDialog shell renders the title and
	// description it receives without knowing which flow is open (#603).
	let modalTitle = $derived(
		modal === 'create'
			? m.users_modal_create()
			: modal === 'edit'
				? m.users_modal_edit()
				: modal === 'invite'
					? m.users_invite_title()
					: statusTarget?.disabled
						? m.users_modal_reactivate()
						: m.users_modal_deactivate()
	);

	let modalDescription = $derived(
		modal === 'invite'
			? m.users_invite_desc()
			: modal === 'status' && statusTarget
				? statusTarget.disabled
					? m.users_reactivate_confirm({ name: statusTarget.name })
					: m.users_deactivate_confirm({ name: statusTarget.name })
				: undefined
	);

	/**
	 * Stable server codes → localized feedback (#295). The server never sends
	 * English copy: every visible message is a Paraglide message mapped here.
	 */
	function feedbackFor(code: string | undefined, isError: boolean): string {
		if (!isError) {
			switch (code) {
				case 'created':
					return m.users_created();
				case 'updated':
					return m.users_updated();
				case 'deactivated':
					return m.users_deactivated();
				case 'reactivated':
					return m.users_reactivated();
				case 'verified':
					return m.users_verified_ok();
				case 'unverified':
					return m.users_unverified();
				case 'invited':
					return m.users_invited();
				default:
					return m.users_created();
			}
		}
		switch (code) {
			case 'email_exists':
				return m.users_email_exists();
			case 'email_taken':
				return m.users_email_taken();
			case 'self_deactivate':
				return m.users_self_deactivate();
			case 'not_found':
				return m.users_not_found();
			case 'invalid_input':
				return m.users_invalid_input();
			case 'create_failed':
				return m.users_created_failed();
			case 'update_failed':
				return m.users_updated_failed();
			case 'status_failed':
				return m.users_status_failed();
			case 'verify_failed':
				return m.users_verify_failed();
			case 'already_invited':
				return m.users_already_invited();
			case 'invite_failed':
				return m.users_invite_failed();
			default:
				return m.users_created_failed();
		}
	}

	/**
	 * Standard SvelteKit use:enhance handler (#295) — the golden reference for
	 * form mutations: `deserialize` + `applyAction` are handled by `enhance`,
	 * the action result is a typed ActionResult (success/failure/redirect/error)
	 * and no imperative fetch parsing exists anywhere.
	 */
	const submitEnhance: SubmitFunction = () => {
		return async ({ result, update }) => {
			if (result.type === 'success') {
				feedback = { type: 'success', message: feedbackFor(result.data?.code, false) };
				closeModal();
				// update() applies the response, resets the form and invalidates the
				// page data (standard applyAction behaviour).
				await update({ reset: true });
			} else if (result.type === 'failure') {
				feedback = { type: 'error', message: feedbackFor(result.data?.code, true) };
			} else if (result.type === 'redirect' || result.type === 'error') {
				// SvelteKit handles redirects and errors natively via applyAction.
				await update();
			}
		};
	};
</script>

<svelte:head>
	<title>{m.users_title()}</title>
</svelte:head>

<div class="space-y-6">
	<!-- Same canonical page header as /admin (#601): the primary "Add user"
	     action keeps the shared Button defaults, the supporting invite action
	     is tonal/secondary — no per-page size or layout override. -->
	<PageHeader title={m.users_heading()}>
		{#snippet actions()}
			<Button type="button" data-testid="users-invite" variant="tonal" color="secondary" onclick={openInvite}>
				<EnvelopeSimple size={16} class="mr-1" />
				{m.users_invite_btn()}
			</Button>
			<Button type="button" data-testid="users-add" onclick={openCreate}>
				<UserPlus size={16} class="mr-1" />
				{m.users_add()}
			</Button>
		{/snippet}
	</PageHeader>

	{#if feedback}
		<Feedback type={feedback.type} message={feedback.message} ondismiss={() => (feedback = null)} />
	{/if}

	<UserList
		users={data.users}
		search={data.search}
		page={data.page}
		hasNextPage={data.hasNextPage}
		{actionHref}
		{currentUserId}
		onedit={openEdit}
		onstatus={openStatus}
		onverify={submitEnhance}
	/>
</div>

<AppDialog
	open={modal !== null}
	onOpenChange={(open) => {
		if (!open) closeModal();
	}}
	title={modalTitle}
	description={modalDescription}
>
	{#if modal === 'create' || modal === 'edit'}
		<!-- Real SvelteKit form action (#295): method=POST + action=?/create|?/update,
		     use:enhance handles deserialize/applyAction. No fetch().json() anywhere. -->
		<form
			method="POST"
			action={actionHref(modal === 'create' ? 'create' : 'update')}
			use:enhance={submitEnhance}
			class="space-y-4"
		>
			{#if modal === 'edit' && editUser}
				<input type="hidden" name="id" value={editUser.id} />
			{/if}
			<Input
				label={m.users_label_name()}
				name="name"
				bind:value={formName}
				placeholder={m.users_placeholder_name()}
				required
			/>
			<Input
				label={m.users_label_email()}
				name="email"
				type="email"
				bind:value={formEmail}
				placeholder={m.users_placeholder_email()}
				required
			/>
			{#if modal === 'create'}
				<Input
					label={m.users_label_password()}
					name="password"
					type="password"
					bind:value={formPassword}
					placeholder={m.common_min_chars()}
					required
				/>
			{/if}
			<div class="flex justify-end gap-2 pt-2">
				<Button type="button" variant="ghost" color="surface" class="min-h-11" onclick={closeModal}>
					{m.common_cancel()}
				</Button>
				<Button type="submit" class="min-h-11">{modal === 'create' ? m.users_create() : m.common_save()}</Button>
			</div>
		</form>
	{:else if modal === 'invite'}
		<form method="POST" action={actionHref('invite')} use:enhance={submitEnhance} class="space-y-4">
			<Input
				label={m.users_label_email()}
				name="email"
				type="email"
				bind:value={formEmail}
				placeholder={m.users_placeholder_email()}
				required
			/>
			<div class="flex justify-end gap-2 pt-2">
				<Button type="button" variant="ghost" color="surface" class="min-h-11" onclick={closeModal}>
					{m.common_cancel()}
				</Button>
				<Button type="submit" class="min-h-11">{m.users_invite_btn()}</Button>
			</div>
		</form>
	{:else if modal === 'status' && statusTarget}
		<form method="POST" action={actionHref('toggleStatus')} use:enhance={submitEnhance}>
			<input type="hidden" name="id" value={statusTarget.id} />
			<input type="hidden" name="disabled" value={String(!statusTarget.disabled)} />
			<div class="flex justify-end gap-2">
				<Button type="button" variant="ghost" color="surface" class="min-h-11" onclick={closeModal}>
					{m.common_cancel()}
				</Button>
				<Button class="min-h-11" color={statusTarget.disabled ? 'success' : 'warning'} type="submit"
					>{statusTarget.disabled ? m.users_reactivate_btn() : m.users_deactivate_btn()}</Button
				>
			</div>
		</form>
	{/if}
</AppDialog>

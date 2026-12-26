<script lang="ts">
	import type { Flashcard } from '$lib/offline_store';
	import { offlineState, type DeckDownloadTarget } from '$lib/offline_state.svelte';

	interface Props {
		mode: 'deck' | 'batch';
		deck?: DeckDownloadTarget;
		existingCards?: Flashcard[];
		batchKey?: string;
		batchTargets?: DeckDownloadTarget[];
		label?: string;
		savedLabel?: string;
		compact?: boolean;
	}

	let {
		mode,
		deck,
		existingCards,
		batchKey,
		batchTargets = [],
		label = 'Download',
		savedLabel = 'Saved',
		compact = false
	}: Props = $props();

	let confirmingRemove = $state(false);
	let confirmTimer: ReturnType<typeof setTimeout> | null = null;

	const downloadKey = $derived(
		mode === 'deck' ? `deck:${deck?.id ?? ''}` : (batchKey ?? 'batch')
	);

	const activeDownload = $derived(offlineState.getDownloadProgress(downloadKey));

	const batchIds = $derived(batchTargets.map((t) => t.id));

	const status = $derived.by(() => {
		if (mode === 'deck') {
			const saved = deck ? offlineState.isDeckSaved(deck.id) : false;
			return {
				savedCount: saved ? 1 : 0,
				totalCount: 1,
				isFullySaved: saved,
				isPartiallySaved: false
			};
		}
		return offlineState.getCollectionStatus(batchIds);
	});

	const isDisabled = $derived(
		!activeDownload &&
			!status.isFullySaved &&
			!offlineState.isOnline &&
			!(mode === 'deck' && existingCards && existingCards.length > 0)
	);

	function resetConfirm() {
		confirmingRemove = false;
		if (confirmTimer) {
			clearTimeout(confirmTimer);
			confirmTimer = null;
		}
	}

	async function handleClick(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();

		if (activeDownload) {
			offlineState.cancelDownload(downloadKey);
			return;
		}

		if (status.isFullySaved) {
			// Require a quick second tap for multi-deck collections to prevent accidental deletes on touch screens.
			if (mode === 'batch' && batchIds.length > 1 && !confirmingRemove) {
				confirmingRemove = true;
				if (confirmTimer) clearTimeout(confirmTimer);
				confirmTimer = setTimeout(() => {
					confirmingRemove = false;
				}, 3500);
				return;
			}

			resetConfirm();
			if (mode === 'deck' && deck) {
				await offlineState.removeDeck(deck.id);
			} else {
				await offlineState.removeBatch(batchIds);
			}
			return;
		}

		if (isDisabled) return;

		if (mode === 'deck' && deck) {
			await offlineState.downloadDeck(deck, existingCards);
		} else if (mode === 'batch' && batchTargets.length > 0) {
			await offlineState.downloadBatch(downloadKey, batchTargets);
		}
	}

	const buttonTitle = $derived.by(() => {
		if (activeDownload) return 'Tap to cancel download';
		if (confirmingRemove) return 'Tap again to remove offline copy';
		if (status.isFullySaved) return 'Saved for offline use (tap to remove)';
		if (isDisabled) return 'Reconnect to download for offline use';
		if (status.isPartiallySaved) {
			return `${status.savedCount} of ${status.totalCount} decks saved — tap to download remaining`;
		}
		return 'Save locally for offline use';
	});
</script>

<button
	type="button"
	class="dl-btn"
	class:dl-compact={compact}
	class:dl-saved={status.isFullySaved && !confirmingRemove}
	class:dl-confirm={confirmingRemove}
	class:dl-loading={Boolean(activeDownload)}
	class:dl-partial={status.isPartiallySaved && !activeDownload}
	disabled={isDisabled}
	onclick={handleClick}
	title={buttonTitle}
	aria-label={buttonTitle}
>
	{#if activeDownload}
		<span class="dl-spinner" aria-hidden="true"></span>
		<span class="dl-text">
			{#if mode === 'batch' && activeDownload.total > 1}
				{activeDownload.completed}/{activeDownload.total}
			{:else}
				Saving…
			{/if}
		</span>
	{:else if confirmingRemove}
		<svg class="dl-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<polyline points="3 6 5 6 21 6" />
			<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
			<path d="M10 11v6" />
			<path d="M14 11v6" />
		</svg>
		<span class="dl-text">Remove?</span>
	{:else if status.isFullySaved}
		<svg class="dl-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<polyline points="20 6 9 17 4 12" />
		</svg>
		<span class="dl-text">{savedLabel}</span>
	{:else}
		<svg class="dl-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<polyline points="7 10 12 15 17 10" />
			<line x1="12" y1="15" x2="12" y2="3" />
		</svg>
		<span class="dl-text">
			{#if status.isPartiallySaved}
				{status.savedCount}/{status.totalCount}
			{:else}
				{label}
			{/if}
		</span>
	{/if}
</button>

<style>
	.dl-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		padding: 0.5rem 0.85rem;
		min-height: 40px;
		border-radius: 0.6rem;
		border: 1.5px solid var(--accent-color);
		background: white;
		color: var(--accent-color);
		font-family: var(--font-family);
		font-size: 0.85rem;
		font-weight: 600;
		line-height: 1;
		cursor: pointer;
		white-space: nowrap;
		transition:
			background-color 0.15s ease,
			border-color 0.15s ease,
			color 0.15s ease,
			transform 0.15s ease;
		touch-action: manipulation;
	}

	.dl-compact {
		padding: 0.42rem 0.7rem;
		min-height: 38px;
		font-size: 0.8rem;
	}

	.dl-btn:hover:not(:disabled) {
		background: #eef3f2;
		transform: translateY(-1px);
	}

	.dl-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.dl-saved {
		background: #ecfdf5;
		border-color: #6ee7b7;
		color: #047857;
	}

	.dl-saved:hover:not(:disabled) {
		background: #d1fae5;
		border-color: #34d399;
	}

	.dl-partial {
		background: #f0f7f5;
		border-color: var(--accent-light);
		color: var(--accent-color);
	}

	.dl-loading {
		background: var(--surface-color);
		border-color: var(--accent-light);
		color: var(--accent-color);
	}

	.dl-confirm {
		background: #fee2e2;
		border-color: #fca5a5;
		color: #b91c1c;
	}

	.dl-confirm:hover:not(:disabled) {
		background: #fecaca;
	}

	.dl-icon {
		flex-shrink: 0;
	}

	.dl-spinner {
		width: 14px;
		height: 14px;
		border: 2px solid rgba(47, 79, 79, 0.25);
		border-top-color: var(--accent-color);
		border-radius: 50%;
		animation: dl-spin 0.75s linear infinite;
		flex-shrink: 0;
	}

	@keyframes dl-spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>

<script lang="ts">
	import { base } from '$app/paths';
	import { onMount } from 'svelte';
	import {
		buildCollectionsFromOfflineDecks,
		detectAppleMobile,
		formatBytes,
		getShellCacheInfo,
		getStorageInfo,
		requestPersistentStorage,
		type AppleMobileInfo,
		type ShellCacheInfo,
		type StorageInfo
	} from '$lib/offline_store';
	import { offlineState } from '$lib/offline_state.svelte';
	import DownloadButton from '$lib/components/DownloadButton.svelte';

	let storageInfo = $state<StorageInfo | null>(null);
	let shellInfo = $state<ShellCacheInfo | null>(null);
	let appleInfo = $state<AppleMobileInfo>({
		isIOS: false,
		isIPad: false,
		isStandalone: false,
		isSafari: false
	});
	let confirmingClearAll = $state(false);
	let isClearing = $state(false);

	const savedList = $derived(Object.values(offlineState.savedDecks));

	const savedCollections = $derived(buildCollectionsFromOfflineDecks(savedList));

	const namedCollections = $derived(savedCollections.filter((c) => c.folder !== 'Other'));

	const standaloneDecks = $derived(
		savedList
			.filter((d) => !d.folder || d.folder === 'Other')
			.sort((a, b) => b.savedAt - a.savedAt)
	);

	const totalCards = $derived(savedList.reduce((sum, d) => sum + d.card_count, 0));

	async function refreshMetrics() {
		const [storage, shell] = await Promise.all([
			getStorageInfo(offlineState.totalSavedBytes),
			getShellCacheInfo()
		]);
		storageInfo = storage;
		shellInfo = shell;
	}

	onMount(async () => {
		appleInfo = detectAppleMobile();
		await offlineState.init();
		await refreshMetrics();
	});

	$effect(() => {
		// Re-compute storage summary whenever saved decks change
		const bytes = offlineState.totalSavedBytes;
		void getStorageInfo(bytes).then((info) => {
			storageInfo = info;
		});
	});

	async function handleRequestPersist() {
		const granted = await requestPersistentStorage();
		if (storageInfo) {
			storageInfo = { ...storageInfo, persisted: granted };
		}
	}

	async function handleClearAll() {
		if (!confirmingClearAll) {
			confirmingClearAll = true;
			return;
		}
		isClearing = true;
		try {
			await offlineState.clearAll();
			confirmingClearAll = false;
			await refreshMetrics();
		} finally {
			isClearing = false;
		}
	}
</script>

<svelte:head>
	<title>Offline Library - YASSSF</title>
</svelte:head>

<div class="offline-page animate-fade-in">
	<div class="card header-card">
		<div class="header-top">
			<div>
				<h2>Offline Library</h2>
				<p class="text-muted">
					Study saved decks and collections without an internet connection.
				</p>
			</div>
			<div class="status-pill" class:status-offline={!offlineState.isOnline}>
				<span class="status-dot"></span>
				{offlineState.isOnline ? 'Online' : 'Offline Mode'}
			</div>
		</div>

		<div class="metrics-grid">
			<div class="metric-box">
				<span class="metric-label">App Shell</span>
				<span class="metric-value">
					{#if shellInfo?.ready}
						Ready offline
					{:else if offlineState.swReady}
						Ready offline
					{:else}
						Caching…
					{/if}
				</span>
				<span class="metric-sub">
					{#if shellInfo && shellInfo.totalBytes > 0}
						Barebones site • {formatBytes(shellInfo.totalBytes)}
					{:else}
						Lightweight barebones app
					{/if}
				</span>
			</div>

			<div class="metric-box">
				<span class="metric-label">Saved Flashcards</span>
				<span class="metric-value">
					{offlineState.totalSavedDecks}
					{offlineState.totalSavedDecks === 1 ? 'deck' : 'decks'}
				</span>
				<span class="metric-sub">
					{totalCards} cards • {formatBytes(offlineState.totalSavedBytes)}
				</span>
			</div>

			<div class="metric-box">
				<span class="metric-label">Device Storage</span>
				<span class="metric-value">
					{#if storageInfo?.persisted}
						Protected
					{:else}
						Standard
					{/if}
				</span>
				<span class="metric-sub">
					{#if storageInfo?.quotaBytes}
						{formatBytes(storageInfo.usageBytes ?? offlineState.totalSavedBytes)} of
						{formatBytes(storageInfo.quotaBytes)}
					{:else}
						Local browser storage
					{/if}
				</span>
			</div>
		</div>

		{#if storageInfo && !storageInfo.persisted && offlineState.totalSavedDecks > 0}
			<div class="persist-row">
				<span class="text-muted" style="font-size: 0.85rem;">
					Keep offline decks protected from automatic browser cleanup.
				</span>
				<button type="button" class="btn btn-secondary" onclick={handleRequestPersist}>
					Enable Persistent Storage
				</button>
			</div>
		{/if}
	</div>

	{#if appleInfo.isIOS && !appleInfo.isStandalone}
		<div class="card ios-tip-card">
			<div class="ios-tip-badge">{appleInfo.isIPad ? 'iPadOS Safari Tip' : 'iOS Safari Tip'}</div>
			<h3>Keep Offline Decks Saved Long-Term</h3>
			<p class="text-muted">
				Safari on {appleInfo.isIPad ? 'iPadOS' : 'iOS'} may clear browser tab storage after 7 days of
				inactivity. Add YASSSF to your Home Screen for dedicated persistent offline storage and
				full-screen study:
			</p>
			<ol class="ios-steps">
				<li>
					Tap the <strong>Share</strong> button
					<span class="share-icon" aria-hidden="true">↑</span>
					in Safari's toolbar.
				</li>
				<li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
				<li>Open <strong>YASSSF</strong> from your Home Screen — works even in Airplane Mode.</li>
			</ol>
		</div>
	{/if}

	{#if offlineState.totalSavedDecks === 0}
		<div class="card empty-card">
			<div class="empty-icon" aria-hidden="true">
				<svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
					<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
					<polyline points="7 10 12 15 17 10" />
					<line x1="12" y1="15" x2="12" y2="3" />
				</svg>
			</div>
			<h3>No decks downloaded yet</h3>
			<p class="text-muted">
				The barebones YASSSF app is already cached with minimal storage footprint. Tap
				<strong>Download</strong> on any deck or collection in Explore to save flashcards locally for
				offline study.
			</p>
			<a href={`${base}/explore`} class="btn btn-primary">Browse Decks to Download</a>
		</div>
	{:else}
		{#if namedCollections.length > 0}
			<section class="section-block">
				<div class="section-header">
					<h3>Saved Collections</h3>
				</div>
				<div class="list-stack">
					{#each namedCollections as folder (folder.folder)}
						{@const folderDecks = savedList.filter((d) => d.folder === folder.folder)}
						{@const folderBytes = folderDecks.reduce((sum, d) => sum + d.sizeBytes, 0)}
						<div class="saved-row">
							<a
								href={`${base}/collections/${encodeURIComponent(folder.folder)}`}
								class="saved-row-link"
							>
								<div class="saved-icon">{folder.folder === 'German' ? '🇩🇪' : '📚'}</div>
								<div class="saved-info">
									<h4>{folder.folder}</h4>
									<p class="text-muted">
										{folderDecks.length}
										{folderDecks.length === 1 ? 'deck' : 'decks'} • {folder.total_cards} cards •
										{formatBytes(folderBytes)}
									</p>
								</div>
							</a>
							<div class="saved-actions">
								<DownloadButton
									mode="batch"
									batchKey={`offline-folder:${folder.folder}`}
									batchTargets={folderDecks}
									compact
								/>
								<a
									href={`${base}/collections/${encodeURIComponent(folder.folder)}`}
									class="btn btn-primary"
								>
									Open
								</a>
							</div>
						</div>
					{/each}
				</div>
			</section>
		{/if}

		{#if standaloneDecks.length > 0}
			<section class="section-block">
				<div class="section-header">
					<h3>Saved Standalone Decks</h3>
				</div>
				<div class="list-stack">
					{#each standaloneDecks as deck (deck.id)}
						<div class="saved-row">
							<div class="saved-info">
								<h4>{deck.title}</h4>
								<p class="text-muted">
									{deck.card_count} cards • {formatBytes(deck.sizeBytes)}
								</p>
							</div>
							<div class="saved-actions">
								<DownloadButton mode="deck" {deck} compact />
								<a href={`${base}/play/${deck.id}`} class="btn btn-primary">Play</a>
							</div>
						</div>
					{/each}
				</div>
			</section>
		{/if}

		<div class="card danger-footer">
			<div>
				<h4>Free Up Local Storage</h4>
				<p class="text-muted" style="font-size: 0.85rem;">
					Removes downloaded flashcards only. The lightweight app shell stays cached offline.
				</p>
			</div>
			<div style="display: flex; gap: 0.5rem; align-items: center;">
				{#if confirmingClearAll}
					<button
						type="button"
						class="btn btn-secondary"
						onclick={() => (confirmingClearAll = false)}
						disabled={isClearing}
					>
						Cancel
					</button>
				{/if}
				<button
					type="button"
					class="btn clear-btn"
					onclick={handleClearAll}
					disabled={isClearing}
				>
					{#if isClearing}
						Clearing…
					{:else if confirmingClearAll}
						Confirm Remove All
					{:else}
						Clear Saved Decks
					{/if}
				</button>
			</div>
		</div>
	{/if}
</div>

<style>
	.offline-page {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		max-width: 900px;
		margin: 0 auto;
	}

	.header-card {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}

	.header-top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.35rem 0.75rem;
		border-radius: 999px;
		font-size: 0.82rem;
		font-weight: 600;
		background: #ecfdf5;
		color: #047857;
		border: 1px solid #a7f3d0;
	}

	.status-pill.status-offline {
		background: #fef3c7;
		color: #92400e;
		border-color: #fcd34d;
	}

	.status-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: currentColor;
	}

	.metrics-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
		gap: 0.85rem;
	}

	.metric-box {
		background: var(--surface-color);
		border: 1px solid var(--border-color);
		border-radius: 0.85rem;
		padding: 0.9rem 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}

	.metric-label {
		font-size: 0.75rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted);
	}

	.metric-value {
		font-size: 1.15rem;
		font-weight: 700;
		color: var(--accent-color);
	}

	.metric-sub {
		font-size: 0.78rem;
		color: var(--text-muted);
	}

	.persist-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border-color);
	}

	.ios-tip-card {
		border-left: 4px solid var(--accent-color);
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}

	.ios-tip-badge {
		display: inline-block;
		width: fit-content;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 0.2rem 0.55rem;
		border-radius: 999px;
		background: var(--surface-color);
		color: var(--accent-color);
	}

	.ios-steps {
		margin-left: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.9rem;
		color: var(--text-color);
	}

	.share-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		border: 1px solid var(--border-color);
		border-radius: 4px;
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--accent-color);
		margin: 0 0.15rem;
	}

	.empty-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.85rem;
		padding: 2.5rem 1.5rem;
	}

	.empty-icon {
		width: 64px;
		height: 64px;
		border-radius: 1rem;
		background: var(--surface-color);
		color: var(--accent-color);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.empty-card p {
		max-width: 520px;
	}

	.section-block {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.section-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.list-stack {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.saved-row {
		border: 1px solid var(--border-color);
		border-radius: 0.85rem;
		padding: 1rem 1.25rem;
		background: white;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.saved-row-link {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		flex: 1;
		min-width: 200px;
		color: inherit;
	}

	.saved-icon {
		font-size: 1.75rem;
		flex-shrink: 0;
	}

	.saved-info {
		flex: 1;
		min-width: 180px;
	}

	.saved-info h4 {
		margin: 0 0 0.15rem;
		font-size: 1rem;
	}

	.saved-info p {
		font-size: 0.82rem;
	}

	.saved-actions {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-shrink: 0;
	}

	.danger-footer {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.clear-btn {
		background: #fee2e2;
		color: #b91c1c;
		border: 1px solid #fca5a5;
	}

	.clear-btn:hover:not(:disabled) {
		background: #fecaca;
	}

	@media (max-width: 640px) {
		.saved-row {
			flex-direction: column;
			align-items: stretch;
		}

		.saved-actions {
			justify-content: flex-end;
		}
	}
</style>

<script lang="ts">
	import { base } from '$app/paths';
	import { browser } from '$app/environment';
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import {
		buildCollectionsFromOfflineDecks,
		getOfflineDecksByFolder,
		type FolderGroup
	} from '$lib/offline_store';
	import { API_BASE, offlineState, type DeckDownloadTarget } from '$lib/offline_state.svelte';
	import DownloadButton from '$lib/components/DownloadButton.svelte';

	type ProgressMap = Record<string, { correct: number; total: number }>;

	const folderParam = $derived(decodeURIComponent($page.params.folder ?? ''));

	let collection = $state<FolderGroup | null>(null);
	let isLoading = $state(true);
	let loadError = $state('');
	let isOfflineFallback = $state(false);
	let selectedSubfolder = $state<string | null>(null);
	let progressMap = $state<ProgressMap>({});

	const allDecks = $derived(
		collection
			? collection.subfolders.flatMap((sf) =>
					sf.categories.flatMap((cat) =>
						cat.decks.map((deck) => ({
							...deck,
							folder: collection?.folder || folderParam,
							subfolder: sf.subfolder,
							level: sf.level,
							category: cat.category,
							subfolderLabel: sf.level || sf.subfolder || '',
							categoryLabel: cat.category && cat.category !== 'general' ? cat.category : ''
						}))
					)
				)
			: []
	);

	const namedSubfolders = $derived(
		collection
			? collection.subfolders.filter((sf) => Boolean(sf.level || sf.subfolder))
			: []
	);

	const visibleDecks = $derived(
		selectedSubfolder
			? allDecks.filter((d) => d.subfolderLabel === selectedSubfolder)
			: allDecks
	);

	const stats = $derived.by(() => {
		let correct = 0;
		let total = 0;
		for (const d of allDecks) {
			correct += progressMap[d.id]?.correct ?? 0;
			total += d.card_count;
		}
		return {
			correct,
			total,
			deckCount: allDecks.length,
			percent: total === 0 ? 0 : Math.round((correct / total) * 100)
		};
	});

	const nextDeckToStudy = $derived(
		allDecks.find((d) => (progressMap[d.id]?.correct ?? 0) < d.card_count) ?? allDecks[0] ?? null
	);

	const visibleDownloadTargets = $derived<DeckDownloadTarget[]>(
		visibleDecks.map((d) => ({
			id: d.id,
			title: d.title,
			description: d.description,
			folder: d.folder,
			subfolder: d.subfolder,
			level: d.level,
			category: d.category,
			part: d.part,
			author: d.author,
			organization: d.organization
		}))
	);

	const activeDownloadKey = $derived(
		selectedSubfolder
			? `collection:${collection?.folder ?? folderParam}:${selectedSubfolder}`
			: `collection:${collection?.folder ?? folderParam}`
	);

	const activeDownloadLabel = $derived(
		selectedSubfolder ? `Download ${selectedSubfolder}` : 'Download Collection'
	);

	function loadProgress(match: FolderGroup) {
		if (!browser) return;
		const nextMap: ProgressMap = {};
		for (const sf of match.subfolders) {
			for (const cat of sf.categories) {
				for (const deck of cat.decks) {
					const raw = localStorage.getItem(`yasssf-progress:${deck.id}`);
					const parsed = raw ? JSON.parse(raw) : null;
					nextMap[deck.id] = {
						correct: Math.min(deck.card_count, parsed?.correctCount ?? 0),
						total: deck.card_count
					};
				}
			}
		}
		progressMap = nextMap;
	}

	onMount(async () => {
		await offlineState.init();

		const loadOfflineFallback = async () => {
			const saved = await getOfflineDecksByFolder(folderParam);
			const built = buildCollectionsFromOfflineDecks(saved);
			const match = built.find((c) => c.folder === folderParam) ?? null;
			if (match) {
				collection = match;
				isOfflineFallback = true;
				loadProgress(match);
				return true;
			}
			return false;
		};

		if (browser && !navigator.onLine) {
			const found = await loadOfflineFallback();
			if (!found) {
				loadError = `No offline decks saved for "${folderParam}" yet.`;
			}
			isLoading = false;
			return;
		}

		try {
			const res = await fetch(`${API_BASE}/collections`);
			if (!res.ok) throw new Error(`API error: ${res.status}`);
			const collections: FolderGroup[] = await res.json();
			const match = collections.find((c) => c.folder === folderParam) ?? null;

			if (!match) {
				const foundOffline = await loadOfflineFallback();
				if (!foundOffline) {
					loadError = `Collection "${folderParam}" not found.`;
				}
				return;
			}

			collection = match;
			loadProgress(match);
		} catch (e: unknown) {
			const foundOffline = await loadOfflineFallback();
			if (!foundOffline) {
				loadError = (e as Error).message || 'Could not load collection.';
			}
		} finally {
			isLoading = false;
		}
	});
</script>

<svelte:head>
	<title>{collection ? `${collection.folder} - YASSSF` : 'Collection - YASSSF'}</title>
</svelte:head>

<div class="collection-page animate-fade-in">
	<nav class="breadcrumb" aria-label="Breadcrumb">
		<a href={`${base}/explore`} class="breadcrumb-link">📚 All Collections</a>
		<span class="breadcrumb-sep">›</span>
		<span class="breadcrumb-current">{collection?.folder || folderParam}</span>
	</nav>

	{#if isLoading}
		<div class="card" style="padding: 3rem; text-align: center;">
			<h3>Loading collection...</h3>
		</div>
	{:else if loadError || !collection}
		<div class="card" style="padding: 3rem; text-align: center;">
			<h3 style="color: var(--danger-color);">{loadError || 'Collection not found.'}</h3>
			<a href={`${base}/explore`} class="btn btn-primary" style="margin-top: 1.25rem;">
				Back to Explore
			</a>
		</div>
	{:else}
		<!-- Collection Overview Header (before running decks) -->
		<div class="card overview-card" in:fade>
			{#if isOfflineFallback}
				<div class="offline-pill-note">Offline copy — showing saved decks in this collection</div>
			{/if}

			{#if offlineState.lastError}
				<div class="offline-alert" role="alert">{offlineState.lastError}</div>
			{/if}

			<div class="overview-top">
				<div>
					<h2 style="margin-bottom: 0.25rem;">{collection.folder}</h2>
					<p class="text-muted">
						{stats.deckCount} {stats.deckCount === 1 ? 'deck' : 'decks'} • {stats.total} cards
					</p>
				</div>
				<div class="overview-actions">
					<DownloadButton
						mode="batch"
						batchKey={activeDownloadKey}
						batchTargets={visibleDownloadTargets}
						label={activeDownloadLabel}
						savedLabel={selectedSubfolder ? `${selectedSubfolder} Saved` : 'Collection Saved'}
					/>
					{#if nextDeckToStudy}
						<a href={`${base}/play/${nextDeckToStudy.id}`} class="btn btn-primary">
							{stats.correct > 0 ? 'Continue Collection ›' : 'Start Collection ›'}
						</a>
					{/if}
				</div>
			</div>

			<div class="overview-progress">
				<div class="progress-meta">
					<span>Overall progress</span>
					<span>{stats.correct} / {stats.total} ({stats.percent}%)</span>
				</div>
				<div class="mini-progress-track">
					<div class="mini-progress-fill" style={`width: ${stats.percent}%`}></div>
				</div>
			</div>

			{#if namedSubfolders.length > 1}
				<div class="level-filters" role="group" aria-label="Filter by level">
					<button
						type="button"
						class="filter-pill {selectedSubfolder === null ? 'active' : ''}"
						onclick={() => (selectedSubfolder = null)}
					>
						All ({allDecks.length})
					</button>
					{#each namedSubfolders as sf}
						{@const label = sf.level || sf.subfolder}
						<button
							type="button"
							class="filter-pill {selectedSubfolder === label ? 'active' : ''}"
							onclick={() => (selectedSubfolder = label)}
						>
							{label}
						</button>
					{/each}
				</div>
			{/if}
		</div>

		<!-- Decks inside the collection -->
		<div class="deck-list" in:fade>
			{#each visibleDecks as deck (deck.id)}
				{@const learned = progressMap[deck.id]?.correct ?? 0}
				{@const pct = deck.card_count === 0 ? 0 : Math.round((learned / deck.card_count) * 100)}
				<div class="deck-card">
					<div class="deck-info">
						<div class="deck-heading-row">
							<h3 class="deck-title">{deck.title}</h3>
							{#if deck.categoryLabel}
								<span class="category-badge">{deck.categoryLabel}</span>
							{/if}
						</div>
						<p class="text-muted deck-desc">{deck.description}</p>
						{#if deck.author || deck.organization}
							<p class="text-muted deck-author">
								By: {deck.author || 'Unknown'}{#if deck.organization} ({deck.organization}){/if}
							</p>
						{/if}
					</div>
					<div class="deck-actions">
						<div class="mini-progress">
							<span>{learned} / {deck.card_count}</span>
							<div class="mini-progress-track">
								<div class="mini-progress-fill" style={`width: ${pct}%`}></div>
							</div>
						</div>
						<div class="deck-action-btns">
							<DownloadButton
								mode="deck"
								deck={{
									id: deck.id,
									title: deck.title,
									description: deck.description,
									folder: deck.folder,
									subfolder: deck.subfolder,
									level: deck.level,
									category: deck.category,
									part: deck.part,
									author: deck.author,
									organization: deck.organization
								}}
								compact
							/>
							<a href={`${base}/play/${deck.id}`} class="btn btn-primary">Play</a>
						</div>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.collection-page {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		max-width: 900px;
		margin: 0 auto;
	}

	.breadcrumb {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.65rem 1rem;
		background: var(--surface-color);
		border-radius: 0.75rem;
		font-size: 0.9rem;
		flex-wrap: wrap;
	}

	.breadcrumb-link {
		color: var(--accent-color);
		font-weight: 600;
	}

	.breadcrumb-sep {
		color: var(--text-muted);
		font-weight: 700;
	}

	.breadcrumb-current {
		font-weight: 700;
		color: var(--text-color);
	}

	.overview-card {
		display: flex;
		flex-direction: column;
		gap: 1.15rem;
	}

	.overview-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.overview-actions {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}

	.offline-pill-note {
		display: inline-block;
		width: fit-content;
		padding: 0.3rem 0.7rem;
		border-radius: 999px;
		background: var(--surface-color);
		color: var(--accent-color);
		font-size: 0.8rem;
		font-weight: 600;
		border: 1px solid var(--border-color);
	}

	.offline-alert {
		background: #fee2e2;
		color: #b91c1c;
		border: 1px solid #fca5a5;
		border-radius: 0.65rem;
		padding: 0.65rem 0.85rem;
		font-size: 0.84rem;
	}

	.overview-progress {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.progress-meta {
		display: flex;
		justify-content: space-between;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--text-muted);
	}

	.level-filters {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
		padding-top: 0.25rem;
	}

	.filter-pill {
		padding: 0.35rem 0.8rem;
		border-radius: 999px;
		border: 1px solid var(--border-color);
		background: var(--surface-color);
		color: var(--text-color);
		font-family: var(--font-family);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.filter-pill.active,
	.filter-pill:hover {
		background: var(--accent-color);
		color: white;
		border-color: var(--accent-color);
	}

	.deck-list {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.deck-card {
		border: 1px solid var(--border-color);
		border-radius: 0.85rem;
		padding: 1.1rem 1.25rem;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		background: white;
		transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
	}

	.deck-card:hover {
		transform: translateY(-1px);
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
		border-color: var(--accent-light);
	}

	.deck-info {
		flex: 1;
		min-width: 0;
	}

	.deck-heading-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		margin-bottom: 0.25rem;
	}

	.deck-title {
		font-size: 1rem;
		margin: 0;
	}

	.category-badge {
		font-size: 0.72rem;
		font-weight: 600;
		padding: 0.15rem 0.5rem;
		border-radius: 999px;
		background: var(--surface-color);
		color: var(--accent-color);
		border: 1px solid var(--border-color);
	}

	.deck-desc {
		font-size: 0.85rem;
	}

	.deck-author {
		font-size: 0.75rem;
		margin-top: 0.2rem;
	}

	.deck-actions {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		flex-shrink: 0;
	}

	.deck-action-btns {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.mini-progress {
		width: 90px;
		font-size: 0.75rem;
		color: var(--text-muted);
		text-align: right;
	}

	.mini-progress-track {
		width: 100%;
		height: 0.45rem;
		background: #dbe3ea;
		border-radius: 999px;
		overflow: hidden;
		margin-top: 0.25rem;
	}

	.mini-progress-fill {
		height: 100%;
		background: linear-gradient(90deg, var(--accent-light) 0%, var(--accent-color) 100%);
		border-radius: inherit;
	}

	@media (max-width: 640px) {
		.deck-card {
			flex-direction: column;
			align-items: stretch;
		}

		.deck-actions {
			justify-content: space-between;
		}
	}
</style>

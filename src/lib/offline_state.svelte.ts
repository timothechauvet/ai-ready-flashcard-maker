import { browser } from '$app/environment';
import { env } from '$env/dynamic/public';
import {
	clearAllOfflineDecks,
	deleteOfflineDeck,
	deleteOfflineDecks,
	getAllOfflineDecks,
	requestPersistentStorage,
	saveOfflineDeck,
	toDeckSummary,
	type Flashcard,
	type FolderGroup,
	type OfflineDeck,
	type OfflineDeckSummary
} from './offline_store';

export const API_BASE = env.PUBLIC_API_URL || 'https://api.yasssf.com';

export interface ActiveDownload {
	completed: number;
	total: number;
	controller: AbortController;
}

export interface DeckDownloadTarget {
	id: string;
	title?: string;
	description?: string;
	folder?: string;
	subfolder?: string;
	level?: string;
	category?: string;
	part?: number | null;
	author?: string | null;
	organization?: string | null;
}

class OfflineStateManager {
	initialized = $state(false);
	isOnline = $state(true);
	swReady = $state(false);
	savedDecks = $state<Record<string, OfflineDeckSummary>>({});
	activeDownloads = $state<Record<string, ActiveDownload>>({});
	lastError = $state('');

	private listenersAttached = false;

	get totalSavedDecks(): number {
		return Object.keys(this.savedDecks).length;
	}

	get totalSavedBytes(): number {
		let total = 0;
		for (const deck of Object.values(this.savedDecks)) {
			total += deck.sizeBytes || 0;
		}
		return total;
	}

	async init(): Promise<void> {
		if (!browser) return;

		this.isOnline = navigator.onLine;

		if (!this.listenersAttached) {
			this.listenersAttached = true;
			window.addEventListener('online', () => {
				this.isOnline = true;
			});
			window.addEventListener('offline', () => {
				this.isOnline = false;
			});

			if ('serviceWorker' in navigator) {
				navigator.serviceWorker.ready
					.then(() => {
						this.swReady = true;
					})
					.catch(() => {
						// Ignore SW registration failure (e.g. dev mode or private mode restrictions)
					});
			}
		}

		if (this.initialized) return;

		await this.refreshSavedList();
		this.initialized = true;
	}

	async refreshSavedList(): Promise<void> {
		if (!browser) return;
		const all = await getAllOfflineDecks();
		const map: Record<string, OfflineDeckSummary> = {};
		for (const deck of all) {
			map[deck.id] = toDeckSummary(deck);
		}
		this.savedDecks = map;
	}

	isDeckSaved(deckId: string): boolean {
		return Boolean(this.savedDecks[deckId]);
	}

	getDownloadProgress(key: string): ActiveDownload | null {
		return this.activeDownloads[key] ?? null;
	}

	getCollectionStatus(deckIds: string[]) {
		let savedCount = 0;
		for (const id of deckIds) {
			if (this.savedDecks[id]) savedCount++;
		}
		const totalCount = deckIds.length;
		return {
			savedCount,
			totalCount,
			isFullySaved: totalCount > 0 && savedCount === totalCount,
			isPartiallySaved: savedCount > 0 && savedCount < totalCount
		};
	}

	cancelDownload(key: string): void {
		const active = this.activeDownloads[key];
		if (!active) return;
		active.controller.abort();
	}

	async downloadDeck(
		target: DeckDownloadTarget,
		existingCards?: Flashcard[]
	): Promise<boolean> {
		if (!browser || !target.id) return false;
		const key = `deck:${target.id}`;
		if (this.activeDownloads[key]) return false;

		this.lastError = '';
		const controller = new AbortController();
		this.activeDownloads = {
			...this.activeDownloads,
			[key]: { completed: 0, total: 1, controller }
		};

		try {
			let record: OfflineDeck;

			if (existingCards && existingCards.length > 0) {
				record = await saveOfflineDeck({
					id: target.id,
					title: target.title || target.id,
					description: target.description || `${existingCards.length} cards`,
					folder: target.folder || 'Other',
					subfolder: target.subfolder || '',
					level: target.level || '',
					category: target.category || 'general',
					part: target.part ?? null,
					author: target.author ?? null,
					organization: target.organization ?? null,
					cards: existingCards
				});
			} else {
				const res = await fetch(`${API_BASE}/decks/${encodeURIComponent(target.id)}`, {
					signal: controller.signal
				});
				if (!res.ok) {
					throw new Error(`Could not download deck (${res.status}).`);
				}
				const data = await res.json();
				const cards: Flashcard[] = Array.isArray(data.cards) ? data.cards : [];
				record = await saveOfflineDeck({
					id: data.id || target.id,
					title: data.title || target.title || target.id,
					description: data.description || target.description || `${cards.length} cards`,
					folder: data.folder || target.folder || 'Other',
					subfolder: data.subfolder || target.subfolder || '',
					level: data.level || target.level || '',
					category: data.category || target.category || 'general',
					part: data.part ?? target.part ?? null,
					author: data.author ?? target.author ?? null,
					organization: data.organization ?? target.organization ?? null,
					cards
				});
			}

			this.savedDecks = {
				...this.savedDecks,
				[record.id]: toDeckSummary(record)
			};

			// Ask browser (especially Safari iOS/iPadOS) for persistent storage on explicit user save.
			void requestPersistentStorage();
			return true;
		} catch (err: unknown) {
			if ((err as Error)?.name !== 'AbortError') {
				this.lastError =
					(err as Error)?.message || 'Failed to save deck for offline use.';
			}
			return false;
		} finally {
			const next = { ...this.activeDownloads };
			delete next[key];
			this.activeDownloads = next;
		}
	}

	async removeDeck(deckId: string): Promise<void> {
		if (!browser || !deckId) return;
		this.lastError = '';
		try {
			await deleteOfflineDeck(deckId);
			const next = { ...this.savedDecks };
			delete next[deckId];
			this.savedDecks = next;
		} catch (err: unknown) {
			this.lastError = (err as Error)?.message || 'Failed to remove saved deck.';
		}
	}

	async downloadBatch(
		downloadKey: string,
		targets: DeckDownloadTarget[]
	): Promise<{ saved: number; failed: number; cancelled: boolean }> {
		if (!browser || targets.length === 0) {
			return { saved: 0, failed: 0, cancelled: false };
		}
		if (this.activeDownloads[downloadKey]) {
			return { saved: 0, failed: 0, cancelled: false };
		}

		// Resumable: skip decks already stored locally
		const pending = targets.filter((t) => !this.savedDecks[t.id]);
		if (pending.length === 0) {
			return { saved: 0, failed: 0, cancelled: false };
		}

		this.lastError = '';
		const controller = new AbortController();
		const total = pending.length;
		let completed = 0;
		let saved = 0;
		let failed = 0;
		let cancelled = false;

		this.activeDownloads = {
			...this.activeDownloads,
			[downloadKey]: { completed: 0, total, controller }
		};

		// Ask for persistent storage when saving a collection
		void requestPersistentStorage();

		// Modest concurrency keeps mobile Safari fast and avoids connection pool exhaustion
		const CONCURRENCY = 6;
		let cursor = 0;

		const worker = async () => {
			while (cursor < pending.length) {
				if (controller.signal.aborted) {
					cancelled = true;
					return;
				}
				const idx = cursor++;
				const target = pending[idx];

				try {
					const res = await fetch(`${API_BASE}/decks/${encodeURIComponent(target.id)}`, {
						signal: controller.signal
					});
					if (!res.ok) throw new Error(`HTTP ${res.status}`);
					const data = await res.json();
					const cards: Flashcard[] = Array.isArray(data.cards) ? data.cards : [];
					const record = await saveOfflineDeck({
						id: data.id || target.id,
						title: data.title || target.title || target.id,
						description: data.description || target.description || `${cards.length} cards`,
						folder: data.folder || target.folder || 'Other',
						subfolder: data.subfolder || target.subfolder || '',
						level: data.level || target.level || '',
						category: data.category || target.category || 'general',
						part: data.part ?? target.part ?? null,
						author: data.author ?? target.author ?? null,
						organization: data.organization ?? target.organization ?? null,
						cards
					});

					this.savedDecks = {
						...this.savedDecks,
						[record.id]: toDeckSummary(record)
					};
					saved++;
				} catch (err: unknown) {
					if ((err as Error)?.name === 'AbortError') {
						cancelled = true;
						return;
					}
					failed++;
				} finally {
					completed++;
					const current = this.activeDownloads[downloadKey];
					if (current) {
						this.activeDownloads = {
							...this.activeDownloads,
							[downloadKey]: { ...current, completed }
						};
					}
				}
			}
		};

		try {
			const workers = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker());
			await Promise.all(workers);

			if (failed > 0 && !cancelled) {
				this.lastError = `Saved ${saved} deck${saved === 1 ? '' : 's'}, ${failed} failed to download.`;
			}
		} finally {
			const next = { ...this.activeDownloads };
			delete next[downloadKey];
			this.activeDownloads = next;
		}

		return { saved, failed, cancelled };
	}

	async removeBatch(deckIds: string[]): Promise<void> {
		if (!browser || deckIds.length === 0) return;
		this.lastError = '';
		try {
			await deleteOfflineDecks(deckIds);
			const next = { ...this.savedDecks };
			for (const id of deckIds) {
				delete next[id];
			}
			this.savedDecks = next;
		} catch (err: unknown) {
			this.lastError = (err as Error)?.message || 'Failed to remove saved collection.';
		}
	}

	async clearAll(): Promise<void> {
		if (!browser) return;
		this.lastError = '';
		try {
			await clearAllOfflineDecks();
			this.savedDecks = {};
		} catch (err: unknown) {
			this.lastError = (err as Error)?.message || 'Failed to clear offline decks.';
		}
	}
}

export function flattenFolderDecks(folder: FolderGroup): DeckDownloadTarget[] {
	const list: DeckDownloadTarget[] = [];
	for (const sf of folder.subfolders) {
		for (const cat of sf.categories) {
			for (const deck of cat.decks) {
				list.push({
					id: deck.id,
					title: deck.title,
					description: deck.description,
					folder: folder.folder,
					subfolder: sf.subfolder,
					level: sf.level,
					category: cat.category,
					part: deck.part,
					author: deck.author,
					organization: deck.organization
				});
			}
		}
	}
	return list;
}

export const offlineState = new OfflineStateManager();

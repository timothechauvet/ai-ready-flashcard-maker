import { browser } from '$app/environment';

export interface Flashcard {
	indication: string;
	result: string;
	pronunciation?: string;
	clue?: string;
}

export interface DeckMeta {
	id: string;
	title: string;
	description: string;
	author: string | null;
	organization: string | null;
	part: number | null;
	card_count: number;
}

export interface CategoryGroup {
	category: string;
	decks: DeckMeta[];
}

export interface SubfolderGroup {
	subfolder: string;
	level: string;
	categories: CategoryGroup[];
	total_cards: number;
}

export interface FolderGroup {
	folder: string;
	subfolders: SubfolderGroup[];
	total_cards: number;
}

export interface OfflineDeck {
	id: string;
	title: string;
	description: string;
	folder: string;
	subfolder: string;
	level: string;
	category: string;
	part: number | null;
	author: string | null;
	organization: string | null;
	cards: Flashcard[];
	card_count: number;
	savedAt: number;
	sizeBytes: number;
}

export type OfflineDeckSummary = Omit<OfflineDeck, 'cards'>;

export interface StorageInfo {
	deckBytes: number;
	usageBytes: number | null;
	quotaBytes: number | null;
	persisted: boolean;
}

export interface ShellCacheInfo {
	ready: boolean;
	version: string;
	assetCount: number;
	totalBytes: number;
}

export interface AppleMobileInfo {
	isIOS: boolean;
	isIPad: boolean;
	isStandalone: boolean;
	isSafari: boolean;
}

const DB_NAME = 'yasssf-offline';
const DB_VERSION = 1;
const DECKS_STORE = 'decks';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
	if (!browser || typeof indexedDB === 'undefined') {
		return Promise.reject(new Error('Offline storage is unavailable in this browser.'));
	}

	if (dbPromise) return dbPromise;

	dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);

		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(DECKS_STORE)) {
				const store = db.createObjectStore(DECKS_STORE, { keyPath: 'id' });
				store.createIndex('by_folder', 'folder', { unique: false });
			}
		};

		request.onsuccess = () => {
			const db = request.result;
			// Reset cached connection if WebKit/iOS suspends or closes the database handle.
			db.onclose = () => {
				dbPromise = null;
			};
			db.onversionchange = () => {
				db.close();
				dbPromise = null;
			};
			resolve(db);
		};

		request.onerror = () => {
			dbPromise = null;
			reject(request.error ?? new Error('Failed to open offline database.'));
		};

		request.onblocked = () => {
			dbPromise = null;
			reject(new Error('Offline database is blocked by another tab.'));
		};
	});

	return dbPromise;
}

async function runTx<T>(
	mode: IDBTransactionMode,
	executor: (store: IDBObjectStore, tx: IDBTransaction) => IDBRequest<T> | void
): Promise<T | undefined> {
	const db = await openDatabase();

	return new Promise<T | undefined>((resolve, reject) => {
		let tx: IDBTransaction;
		try {
			tx = db.transaction(DECKS_STORE, mode);
		} catch {
			// Handle stale/closed DB handle on iOS Safari after backgrounding.
			dbPromise = null;
			openDatabase()
				.then((freshDb) => {
					const retryTx = freshDb.transaction(DECKS_STORE, mode);
					const retryStore = retryTx.objectStore(DECKS_STORE);
					let retryResult: T | undefined;
					const retryReq = executor(retryStore, retryTx);
					if (retryReq) {
						retryReq.onsuccess = () => {
							retryResult = retryReq.result;
						};
					}
					retryTx.oncomplete = () => resolve(retryResult);
					retryTx.onerror = () => reject(retryTx.error ?? new Error('Transaction failed'));
					retryTx.onabort = () => reject(retryTx.error ?? new Error('Transaction aborted'));
				})
				.catch(reject);
			return;
		}

		const store = tx.objectStore(DECKS_STORE);
		let result: T | undefined;
		const req = executor(store, tx);
		if (req) {
			req.onsuccess = () => {
				result = req.result;
			};
		}
		tx.oncomplete = () => resolve(result);
		tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
		tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
	});
}

function estimateRecordBytes(record: unknown): number {
	try {
		return new TextEncoder().encode(JSON.stringify(record)).byteLength;
	} catch {
		return JSON.stringify(record).length * 2;
	}
}

export function toDeckSummary(deck: OfflineDeck): OfflineDeckSummary {
	return {
		id: deck.id,
		title: deck.title,
		description: deck.description,
		folder: deck.folder,
		subfolder: deck.subfolder,
		level: deck.level,
		category: deck.category,
		part: deck.part,
		author: deck.author,
		organization: deck.organization,
		card_count: deck.card_count,
		savedAt: deck.savedAt,
		sizeBytes: deck.sizeBytes
	};
}

export async function getOfflineDeck(id: string): Promise<OfflineDeck | null> {
	if (!browser || !id) return null;
	try {
		const res = await runTx<OfflineDeck | undefined>('readonly', (store) => store.get(id));
		return res ?? null;
	} catch (err) {
		console.error('Failed to read offline deck:', err);
		return null;
	}
}

export async function getAllOfflineDecks(): Promise<OfflineDeck[]> {
	if (!browser) return [];
	try {
		const res = await runTx<OfflineDeck[]>('readonly', (store) => store.getAll());
		return res ?? [];
	} catch (err) {
		console.error('Failed to list offline decks:', err);
		return [];
	}
}

export async function getOfflineDecksByFolder(folder: string): Promise<OfflineDeck[]> {
	if (!browser || !folder) return [];
	try {
		const res = await runTx<OfflineDeck[]>('readonly', (store) =>
			store.index('by_folder').getAll(folder)
		);
		return res ?? [];
	} catch (err) {
		console.error('Failed to list offline decks by folder:', err);
		return [];
	}
}

export async function saveOfflineDeck(
	input: Omit<OfflineDeck, 'savedAt' | 'sizeBytes' | 'card_count'> & { card_count?: number }
): Promise<OfflineDeck> {
	const cards = Array.isArray(input.cards) ? input.cards : [];
	const baseRecord: OfflineDeck = {
		id: input.id,
		title: input.title || input.id,
		description: input.description || `${cards.length} cards`,
		folder: input.folder || 'Other',
		subfolder: input.subfolder || '',
		level: input.level || '',
		category: input.category || 'general',
		part: input.part ?? null,
		author: input.author ?? null,
		organization: input.organization ?? null,
		cards,
		card_count: input.card_count ?? cards.length,
		savedAt: Date.now(),
		sizeBytes: 0
	};
	baseRecord.sizeBytes = estimateRecordBytes(baseRecord);

	await runTx('readwrite', (store) => {
		store.put(baseRecord);
	});

	return baseRecord;
}

export async function deleteOfflineDeck(id: string): Promise<void> {
	if (!browser || !id) return;
	await runTx('readwrite', (store) => {
		store.delete(id);
	});
}

export async function deleteOfflineDecks(ids: string[]): Promise<void> {
	if (!browser || ids.length === 0) return;
	await runTx('readwrite', (store) => {
		for (const id of ids) {
			store.delete(id);
		}
	});
}

export async function clearAllOfflineDecks(): Promise<void> {
	if (!browser) return;
	await runTx('readwrite', (store) => {
		store.clear();
	});
}

export function buildCollectionsFromOfflineDecks(decks: OfflineDeckSummary[]): FolderGroup[] {
	const sorted = [...decks].sort((a, b) => {
		const fa = a.folder || 'Other';
		const fb = b.folder || 'Other';
		if (fa !== fb) return fa.localeCompare(fb);
		const sa = a.subfolder || a.level || '';
		const sb = b.subfolder || b.level || '';
		if (sa !== sb) return sa.localeCompare(sb);
		const ca = a.category || 'general';
		const cb = b.category || 'general';
		if (ca !== cb) return ca.localeCompare(cb);
		if ((a.part ?? 0) !== (b.part ?? 0)) return (a.part ?? 0) - (b.part ?? 0);
		return a.title.localeCompare(b.title);
	});

	const folderMap = new Map<
		string,
		Map<string, { level: string; categories: Map<string, DeckMeta[]> }>
	>();

	for (const deck of sorted) {
		const folder = deck.folder || 'Other';
		const subfolder = deck.subfolder || '';
		const category = deck.category || 'general';

		let sfMap = folderMap.get(folder);
		if (!sfMap) {
			sfMap = new Map();
			folderMap.set(folder, sfMap);
		}

		let sfEntry = sfMap.get(subfolder);
		if (!sfEntry) {
			sfEntry = { level: deck.level || '', categories: new Map() };
			sfMap.set(subfolder, sfEntry);
		}

		let catDecks = sfEntry.categories.get(category);
		if (!catDecks) {
			catDecks = [];
			sfEntry.categories.set(category, catDecks);
		}

		catDecks.push({
			id: deck.id,
			title: deck.title,
			description: deck.description,
			author: deck.author,
			organization: deck.organization,
			part: deck.part,
			card_count: deck.card_count
		});
	}

	const result: FolderGroup[] = [];
	for (const [folder, sfMap] of folderMap.entries()) {
		const subfolders: SubfolderGroup[] = [];
		for (const [subfolder, sfData] of sfMap.entries()) {
			const categories: CategoryGroup[] = [];
			let sfCards = 0;
			for (const [category, catDecks] of sfData.categories.entries()) {
				categories.push({ category, decks: catDecks });
				for (const d of catDecks) sfCards += d.card_count;
			}
			subfolders.push({
				subfolder,
				level: sfData.level,
				categories,
				total_cards: sfCards
			});
		}
		const total_cards = subfolders.reduce((sum, sf) => sum + sf.total_cards, 0);
		result.push({ folder, subfolders, total_cards });
	}

	return result;
}

export async function requestPersistentStorage(): Promise<boolean> {
	if (!browser || !navigator.storage?.persist) return false;
	try {
		const already = (await navigator.storage.persisted?.()) ?? false;
		if (already) return true;
		return await navigator.storage.persist();
	} catch {
		return false;
	}
}

export async function getStorageInfo(deckBytes: number): Promise<StorageInfo> {
	if (!browser) {
		return { deckBytes, usageBytes: null, quotaBytes: null, persisted: false };
	}

	let usageBytes: number | null = null;
	let quotaBytes: number | null = null;
	let persisted = false;

	try {
		if (navigator.storage?.estimate) {
			const est = await navigator.storage.estimate();
			usageBytes = typeof est.usage === 'number' ? est.usage : null;
			quotaBytes = typeof est.quota === 'number' ? est.quota : null;
		}
	} catch {
		// Safari older versions may not support storage.estimate()
	}

	try {
		if (navigator.storage?.persisted) {
			persisted = await navigator.storage.persisted();
		}
	} catch {
		// Ignore
	}

	return { deckBytes, usageBytes, quotaBytes, persisted };
}

export async function getShellCacheInfo(): Promise<ShellCacheInfo | null> {
	if (!browser || !('serviceWorker' in navigator)) return null;
	try {
		const reg = await navigator.serviceWorker.ready;
		const worker = navigator.serviceWorker.controller ?? reg.active;
		if (!worker) return null;

		return await new Promise<ShellCacheInfo | null>((resolve) => {
			const channel = new MessageChannel();
			const timer = setTimeout(() => resolve(null), 2000);
			channel.port1.onmessage = (event) => {
				clearTimeout(timer);
				resolve(event.data as ShellCacheInfo);
			};
			worker.postMessage({ type: 'GET_SHELL_INFO' }, [channel.port2]);
		});
	} catch {
		return null;
	}
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function detectAppleMobile(): AppleMobileInfo {
	if (!browser) {
		return { isIOS: false, isIPad: false, isStandalone: false, isSafari: false };
	}

	const ua = navigator.userAgent || '';
	const isIPad =
		/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	const isIPhone = /iPhone|iPod/.test(ua);
	const isIOS = isIPad || isIPhone;

	const isStandalone =
		window.matchMedia?.('(display-mode: standalone)').matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true;

	const isSafari =
		isIOS && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua);

	return { isIOS, isIPad, isStandalone, isSafari };
}

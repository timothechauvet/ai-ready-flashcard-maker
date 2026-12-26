/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { base, build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;

const SHELL_CACHE = `yasssf-shell-${version}`;
const FONT_CACHE = 'yasssf-fonts-v1';
const APP_SHELL_URL = `${base}/app-shell`;

// Keep the barebones precache footprint minimal:
// only compiled app JS/CSS bundles + essential small PWA icons/manifest (no heavy images, no flashcards).
const ESSENTIAL_STATIC_FILES = files.filter(
	(file) => file.endsWith('/manifest.webmanifest') || file.includes('/icons/')
);

const PRECACHE_ASSETS = [...build, ...ESSENTIAL_STATIC_FILES];
const PRECACHE_SET = new Set(PRECACHE_ASSETS);

const NAVIGATION_TIMEOUT_MS = 4000;

async function cacheCleanAppShell(cache: Cache): Promise<void> {
	const response = await fetch(APP_SHELL_URL, { cache: 'reload' });
	if (!response.ok) {
		throw new Error(`Failed to fetch app shell: ${response.status}`);
	}
	// Construct a clean non-redirected Response (Safari iOS/iPadOS rejects redirected SW responses).
	const body = await response.arrayBuffer();
	const headers = new Headers();
	headers.set('content-type', 'text/html; charset=utf-8');
	headers.set('cache-control', 'no-cache');
	await cache.put(APP_SHELL_URL, new Response(body, { status: 200, statusText: 'OK', headers }));
}

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(SHELL_CACHE);
			await cache.addAll(PRECACHE_ASSETS);
			await cacheCleanAppShell(cache);
			await sw.skipWaiting();
		})()
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			await Promise.all(
				keys
					.filter((key) => key.startsWith('yasssf-shell-') && key !== SHELL_CACHE)
					.map((key) => caches.delete(key))
			);
			await sw.clients.claim();
		})()
	);
});

async function fetchWithTimeout(request: Request, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(request, { signal: controller.signal });
	} finally {
		clearTimeout(timer);
	}
}

async function handleNavigation(request: Request): Promise<Response> {
	const cache = await caches.open(SHELL_CACHE);
	const cachedShell = await cache.match(APP_SHELL_URL);

	// Fast path when browser already knows it is offline (important on iOS airplane mode).
	if (typeof navigator !== 'undefined' && navigator.onLine === false && cachedShell) {
		return cachedShell.clone();
	}

	try {
		const networkResponse = await fetchWithTimeout(request, NAVIGATION_TIMEOUT_MS);
		if (networkResponse.status >= 500 && cachedShell) {
			return cachedShell.clone();
		}
		return networkResponse;
	} catch {
		if (cachedShell) {
			return cachedShell.clone();
		}
		return new Response(
			'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline - YASSSF</title></head><body style="font-family:-apple-system,sans-serif;padding:2rem;text-align:center;"><h2>You are offline</h2><p>Please reconnect briefly so YASSSF can finish caching the app shell.</p></body></html>',
			{ status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } }
		);
	}
}

async function handleFontRequest(request: Request): Promise<Response> {
	const cache = await caches.open(FONT_CACHE);
	const cached = await cache.match(request);
	if (cached) return cached;

	try {
		const response = await fetch(request);
		if (response.ok || response.type === 'opaque') {
			await cache.put(request, response.clone());
		}
		return response;
	} catch {
		// Return empty stylesheet/response so offline rendering falls back immediately to system font.
		return new Response('', {
			status: 200,
			headers: { 'content-type': 'text/css; charset=utf-8' }
		});
	}
}

sw.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

	// Runtime-cache Google Fonts lightly so typography stays crisp offline without bloating initial precache.
	if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
		event.respondWith(handleFontRequest(request));
		return;
	}

	// Never intercept cross-origin API requests (flashcard data lives explicitly in IndexedDB).
	if (url.origin !== sw.location.origin) return;

	// Serve precached barebones app assets cache-first for instant mobile loads & offline support.
	if (PRECACHE_SET.has(url.pathname)) {
		event.respondWith(
			caches.open(SHELL_CACHE).then(async (cache) => {
				const cached = await cache.match(url.pathname);
				if (cached) return cached;
				const response = await fetch(request);
				if (response.ok && !response.redirected) {
					await cache.put(url.pathname, response.clone());
				}
				return response;
			})
		);
		return;
	}

	// Handle HTML document navigations with network-first + fast fallback to SPA app shell.
	if (request.mode === 'navigate') {
		event.respondWith(handleNavigation(request));
	}
});

sw.addEventListener('message', (event) => {
	const data = event.data as { type?: string } | undefined;
	if (!data?.type) return;

	if (data.type === 'SKIP_WAITING') {
		void sw.skipWaiting();
		return;
	}

	if (data.type === 'GET_SHELL_INFO') {
		const replyPort = event.ports[0];
		if (!replyPort) return;
		event.waitUntil(
			(async () => {
				try {
					const cache = await caches.open(SHELL_CACHE);
					const keys = await cache.keys();
					let totalBytes = 0;
					for (const req of keys) {
						const res = await cache.match(req);
						if (!res) continue;
						const lenHeader = res.headers.get('content-length');
						if (lenHeader) {
							totalBytes += parseInt(lenHeader, 10) || 0;
						} else {
							const buf = await res.clone().arrayBuffer();
							totalBytes += buf.byteLength;
						}
					}
					replyPort.postMessage({
						ready: true,
						version,
						assetCount: keys.length,
						totalBytes
					});
				} catch {
					replyPort.postMessage({ ready: false, version, assetCount: 0, totalBytes: 0 });
				}
			})()
		);
	}
});

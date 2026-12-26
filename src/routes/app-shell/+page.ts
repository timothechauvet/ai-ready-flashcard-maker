// Client-only SPA entry point precached by the service worker.
// When served offline for any route (e.g. /play/[id], /collections/[folder], /explore),
// SvelteKit boots with no SSR hydration payload and routes directly to location.href.
export const ssr = false;

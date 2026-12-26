<script lang="ts">
	import '../app.css';
	import { base } from '$app/paths';
	import { onMount } from 'svelte';
	import { WebHaptics } from 'web-haptics';
	import { offlineState } from '$lib/offline_state.svelte';

	let { children } = $props();

	onMount(() => {
		void offlineState.init();

		const haptics = new WebHaptics();

		const handlePointerDown = (event: Event) => {
			const target = event.target;
			if (!(target instanceof Element)) return;

			const clickable = target.closest(
				'button, a, [role="button"], input[type="button"], input[type="submit"]'
			);
			if (!(clickable instanceof HTMLElement)) return;
			if ('disabled' in clickable && clickable.disabled) return;

			haptics.trigger('selection');
		};

		document.addEventListener('pointerdown', handlePointerDown, { passive: true });

		return () => {
			document.removeEventListener('pointerdown', handlePointerDown);
			haptics.destroy();
		};
	});
</script>

<div class="page-wrapper">
	<header class="site-header">
		<div class="container header-inner">
			<a href={`${base}/`} class="brand-link">YASSSF</a>
			<nav class="site-nav" aria-label="Main navigation">
				<a href={`${base}/explore`} class="nav-link">Explore</a>
				<a href={`${base}/offline`} class="nav-link offline-nav-link" title="Saved decks & offline storage">
					<svg
						viewBox="0 0 24 24"
						width="15"
						height="15"
						fill="none"
						stroke="currentColor"
						stroke-width="2.2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
						<polyline points="7 10 12 15 17 10" />
						<line x1="12" y1="15" x2="12" y2="3" />
					</svg>
					<span>Offline</span>
					{#if offlineState.totalSavedDecks > 0}
						<span class="nav-badge">{offlineState.totalSavedDecks}</span>
					{/if}
				</a>
				<a href={`${base}/upload`} class="nav-link">Upload</a>
			</nav>
		</div>
	</header>

	{#if !offlineState.isOnline}
		<div class="offline-banner" role="status" aria-live="polite">
			<div class="container offline-banner-inner">
				<span>Offline mode — showing locally cached app & saved decks.</span>
				<a href={`${base}/offline`} class="offline-banner-link">View Saved ({offlineState.totalSavedDecks})</a>
			</div>
		</div>
	{/if}

	<main class="main-content" style="padding: 1rem 0;">
		<div class="container animate-fade-in">
			{@render children()}
		</div>
	</main>
</div>

<style>
	.site-header {
		background-color: var(--accent-color);
		color: white;
		padding: calc(0.5rem + env(safe-area-inset-top, 0px)) 0 0.5rem;
	}

	.header-inner {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
	}

	.brand-link {
		color: white;
		font-size: 1.25rem;
		font-weight: 700;
		flex-shrink: 0;
	}

	.brand-link:hover {
		color: #e5eeec;
	}

	.site-nav {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		font-size: 0.9rem;
	}

	.nav-link {
		color: white;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.25rem 0.15rem;
		font-weight: 500;
	}

	.nav-link:hover {
		color: #d7e5e2;
	}

	.nav-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.15rem;
		height: 1.15rem;
		padding: 0 0.3rem;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.22);
		color: white;
		font-size: 0.72rem;
		font-weight: 700;
		line-height: 1;
	}

	.offline-banner {
		background: #fef3c7;
		color: #92400e;
		border-bottom: 1px solid #fcd34d;
		font-size: 0.84rem;
		font-weight: 500;
		padding: 0.45rem 0;
	}

	.offline-banner-inner {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}

	.offline-banner-link {
		color: #78350f;
		font-weight: 700;
		text-decoration: underline;
	}
</style>

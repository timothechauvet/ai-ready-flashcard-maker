<script lang="ts">
	import { base } from '$app/paths';
</script>

<svelte:head>
	<title>YASSSF</title>
</svelte:head>

<div class="card" style="max-width: 520px; margin: 2rem auto; text-align: center; padding: 2.5rem 1.5rem;">
	<h2>YASSSF Offline Shell</h2>
	<p class="text-muted" style="margin: 0.75rem 0 1.5rem;">
		The app is ready to use offline. Browse your saved decks or return home.
	</p>
	<div style="display: flex; gap: 0.75rem; justify-content: center; flex-wrap: wrap;">
		<a href={`${base}/offline`} class="btn btn-primary">Saved Decks</a>
		<a href={`${base}/explore`} class="btn btn-secondary">Explore</a>
	</div>
</div>

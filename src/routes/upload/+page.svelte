<script lang="ts">
	import yaml from 'js-yaml';
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import { env } from '$env/dynamic/public';
	import { offlineState } from '$lib/offline_state.svelte';

	const API_BASE = env.PUBLIC_API_URL || 'https://api.yasssf.com';

	interface DeckDraft {
		uid: number;
		title: string;
		category: string;
		uploadMode: 'text' | 'file';
		rawYamlText: string;
		file: File | null;
	}

	let nextUid = 1;
	function createDraft(): DeckDraft {
		return {
			uid: nextUid++,
			title: '',
			category: '',
			uploadMode: 'text',
			rawYamlText: '',
			file: null
		};
	}

	let decks = $state<DeckDraft[]>([createDraft()]);
	let deckFolder = $state('');
	let deckAuthor = $state('');
	let deckOrganization = $state('');
	let existingFolders = $state<string[]>([]);
	let errorMsg = $state('');
	let successMsg = $state('');
	let uploadedCollectionUrl = $state('');
	let isUploading = $state(false);

	const isCollectionMode = $derived(decks.length > 1);

	onMount(async () => {
		try {
			const res = await fetch(`${API_BASE}/collections`);
			if (!res.ok) return;
			const cols: Array<{ folder: string }> = await res.json();
			existingFolders = cols
				.map((c) => c.folder)
				.filter((f) => f && f !== 'Other')
				.sort((a, b) => a.localeCompare(b));
		} catch {
			// Ignore autocomplete fetch failure
		}
	});

	function addDeckToCollection() {
		decks = [...decks, createDraft()];
		errorMsg = '';
	}

	function removeDeck(uid: number) {
		if (decks.length <= 1) return;
		decks = decks.filter((d) => d.uid !== uid);
	}

	function handleFileChange(draft: DeckDraft, event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		draft.file = input.files && input.files.length > 0 ? input.files[0] : null;
	}

	function cleanYamlInput(raw: string): string {
		const fenceMatch = raw.match(/```(?:ya?ml)?\s*\n([\s\S]*?)```/i);
		return fenceMatch
			? fenceMatch[1]
			: raw
					.split('\n')
					.filter((line) => !line.trim().startsWith('```'))
					.join('\n');
	}

	async function extractAndValidateDraft(draft: DeckDraft, index: number) {
		const label = decks.length > 1 ? `Deck ${index + 1}` : 'Deck';
		let yamlContent = '';
		let defaultTitle = '';

		if (draft.uploadMode === 'file') {
			if (!draft.file) {
				throw new Error(`${label}: please select a YAML file.`);
			}
			if (draft.file.size > 2 * 1024 * 1024) {
				throw new Error(`${label}: file size exceeds 2MB limit.`);
			}
			yamlContent = await draft.file.text();
			defaultTitle = draft.file.name.replace(/\.[^/.]+$/, '');
		} else {
			if (!draft.rawYamlText.trim()) {
				throw new Error(`${label}: please paste some YAML content.`);
			}
			yamlContent = cleanYamlInput(draft.rawYamlText);
			defaultTitle = decks.length > 1 ? `Deck ${index + 1}` : 'Pasted Deck';
		}

		if (new Blob([yamlContent]).size > 2 * 1024 * 1024) {
			throw new Error(`${label}: content exceeds 2MB limit.`);
		}

		let data: unknown;
		try {
			data = yaml.load(yamlContent);
		} catch (e) {
			throw new Error(`${label}: invalid YAML format: ${(e as Error).message}`);
		}

		let cardsArray: unknown[] = [];
		if (Array.isArray(data)) {
			cardsArray = data;
		} else if (
			typeof data === 'object' &&
			data !== null &&
			'cards' in data &&
			Array.isArray((data as { cards: unknown[] }).cards)
		) {
			cardsArray = (data as { cards: unknown[] }).cards;
		} else {
			throw new Error(
				`${label}: YAML must be a list of flashcards or a dictionary with a "cards" list.`
			);
		}

		if (cardsArray.length === 0) {
			throw new Error(`${label}: deck must contain at least one card.`);
		}

		const isValid = cardsArray.every((item: unknown) => {
			if (typeof item !== 'object' || item === null) return false;
			const obj = item as Record<string, unknown>;
			return typeof obj.indication === 'string' && typeof obj.result === 'string';
		});
		if (!isValid) {
			throw new Error(`${label}: each card must have "indication" and "result" fields.`);
		}

		return { yamlContent, defaultTitle };
	}

	async function handleUpload(event: SubmitEvent) {
		event.preventDefault();
		errorMsg = '';
		successMsg = '';
		uploadedCollectionUrl = '';

		if (isCollectionMode && !deckFolder.trim()) {
			errorMsg = 'Please enter a Collection / Folder name when uploading multiple decks.';
			return;
		}

		let prepared: Array<{ draft: DeckDraft; yamlContent: string; defaultTitle: string }> = [];
		try {
			for (let i = 0; i < decks.length; i++) {
				const validated = await extractAndValidateDraft(decks[i], i);
				prepared.push({ draft: decks[i], ...validated });
			}
		} catch (e) {
			errorMsg = (e as Error).message;
			return;
		}

		const totalBytes = prepared.reduce((sum, item) => sum + new Blob([item.yamlContent]).size, 0);
		if (totalBytes > 2 * 1024 * 1024) {
			errorMsg = 'Total collection size exceeds 2MB limit.';
			return;
		}

		isUploading = true;

		try {
			if (prepared.length === 1) {
				const { draft, yamlContent, defaultTitle } = prepared[0];
				const formData = new FormData();
				const fileObj = new File([yamlContent], `${defaultTitle}.yaml`, { type: 'text/yaml' });
				formData.append('file', fileObj);
				if (draft.title.trim()) formData.append('title', draft.title.trim());
				if (deckFolder.trim()) formData.append('folder', deckFolder.trim());
				if (draft.category.trim()) formData.append('category', draft.category.trim());
				if (deckAuthor.trim()) formData.append('author', deckAuthor.trim());
				if (deckOrganization.trim()) formData.append('organization', deckOrganization.trim());

				const res = await fetch(`${API_BASE}/decks/import`, {
					method: 'POST',
					body: formData
				});

				if (!res.ok) {
					const err = await res.json().catch(() => ({ detail: res.statusText }));
					errorMsg = err.detail || `Upload failed (${res.status})`;
					return;
				}

				const result = await res.json();
				successMsg = result.message || `Successfully uploaded ${result.card_count} cards!`;
				if (deckFolder.trim()) {
					uploadedCollectionUrl = `${base}/collections/${encodeURIComponent(deckFolder.trim())}`;
				}
			} else {
				const folderName = deckFolder.trim();
				const res = await fetch(`${API_BASE}/decks/import-collection`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						folder: folderName,
						author: deckAuthor.trim(),
						organization: deckOrganization.trim(),
						decks: prepared.map(({ draft, yamlContent, defaultTitle }) => ({
							title: draft.title.trim() || defaultTitle,
							category: draft.category.trim(),
							yaml_content: yamlContent
						}))
					})
				});

				if (!res.ok) {
					const err = await res.json().catch(() => ({ detail: res.statusText }));
					errorMsg = err.detail || `Collection upload failed (${res.status})`;
					return;
				}

				const result = await res.json();
				successMsg =
					result.message ||
					`Successfully uploaded collection "${result.folder}" (${result.deck_count} decks)!`;
				uploadedCollectionUrl = `${base}/collections/${encodeURIComponent(result.folder || folderName)}`;
			}

			decks = [createDraft()];
			deckFolder = '';
			deckAuthor = '';
			deckOrganization = '';
		} catch (err) {
			errorMsg = 'An unexpected error occurred: ' + (err as Error).message;
		} finally {
			isUploading = false;
		}
	}

	const aiPrompt = `Create a flashcard deck in YAML format about the topic below.

Strict rules:
1. Output ONLY raw YAML. No intro text, no explanation, no closing remarks.
2. Output a YAML list of 15 to 20 cards.
3. Every card MUST have only these two fields:
   - indication: short question or prompt (front of card)
   - result: concise answer, max 1-2 short sentences (back of card)
4. Always wrap EVERY value in double quotes "...". Never use double quotes inside a value (use single quotes instead).
5. Do not include any extra fields, comments, or nested lists.

Example:
- indication: "What is the capital of Japan?"
  result: "Tokyo"
- indication: "In what year did the Berlin Wall fall?"
  result: "1989"

Topic: `;

	let showCopyToast = $state(false);

	async function copyPrompt() {
		try {
			await navigator.clipboard.writeText(aiPrompt);
			showCopyToast = true;
			setTimeout(() => {
				showCopyToast = false;
			}, 2000);
		} catch (err) {
			console.error('Failed to copy: ', err);
		}
	}
</script>

<svelte:head>
	<title>Upload Deck - YASSSF</title>
</svelte:head>

<div style="display: flex; flex-direction: column; gap: 2rem; max-width: 800px; margin: 0 auto;">
	<div class="card">
		<h2>Upload Flashcards</h2>
		<p class="text-muted">
			Upload a single YAML deck or click <strong>+</strong> to group multiple decks into a collection (max 2MB total).
		</p>

		{#if !offlineState.isOnline}
			<div
				role="status"
				style="background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; padding: 0.85rem 1rem; border-radius: 0.5rem; margin-top: 1rem; font-size: 0.9rem;"
			>
				You are currently offline. Uploading new decks requires an internet connection — you can still
				study your <a href={`${base}/offline`} style="color: #78350f; text-decoration: underline; font-weight: 700;">saved decks</a>.
			</div>
		{/if}

		{#if errorMsg}
			<div
				role="alert"
				aria-live="polite"
				style="background: #ffebee; color: #c62828; padding: 1rem; border-radius: 0.5rem; margin-top: 1rem;"
			>
				{errorMsg}
			</div>
		{/if}

		{#if successMsg}
			<div
				role="status"
				aria-live="polite"
				style="background: #e8f5e9; color: #2e7d32; padding: 1rem; border-radius: 0.5rem; margin-top: 1rem; display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap;"
			>
				<span>{successMsg}</span>
				{#if uploadedCollectionUrl}
					<a href={uploadedCollectionUrl} class="btn btn-primary" style="font-size: 0.85rem;">
						View Collection ›
					</a>
				{/if}
			</div>
		{/if}

		<form
			onsubmit={handleUpload}
			style="margin-top: 1.5rem; display: flex; flex-direction: column; gap: 1.25rem;"
		>
			<!-- Collection / Shared Metadata -->
			<div class="collection-meta-box">
				<div class="form-group">
					<label for="deckFolder" class="field-label">
						Collection / Folder {isCollectionMode ? '*' : '(Optional)'}
					</label>
					<input
						type="text"
						id="deckFolder"
						name="folder"
						list="existing-collections"
						placeholder="e.g. Kannada - Lesson 3 or Japanese N5"
						bind:value={deckFolder}
						required={isCollectionMode}
						disabled={isUploading}
					/>
					<datalist id="existing-collections">
						{#each existingFolders as folderName}
							<option value={folderName}></option>
						{/each}
					</datalist>
					<small class="text-muted">
						Pick an existing collection or type a new name to group decks together.
					</small>
				</div>

				<div class="meta-row">
					<div class="form-group" style="flex: 1;">
						<label for="deckAuthor" class="field-label">Author (Optional)</label>
						<input
							type="text"
							id="deckAuthor"
							name="author"
							placeholder="Your Name"
							bind:value={deckAuthor}
							disabled={isUploading}
						/>
					</div>
					<div class="form-group" style="flex: 1;">
						<label for="deckOrganization" class="field-label">Organization (Optional)</label>
						<input
							type="text"
							id="deckOrganization"
							name="organization"
							placeholder="Your Org / School"
							bind:value={deckOrganization}
							disabled={isUploading}
						/>
					</div>
				</div>
			</div>

			<!-- Deck Drafts -->
			{#each decks as draft, index (draft.uid)}
				<fieldset class="deck-draft-fieldset">
					<legend class="deck-draft-legend">
						<span>{isCollectionMode ? `Deck ${index + 1}` : 'Deck Content'}</span>
						{#if isCollectionMode}
							<button
								type="button"
								class="remove-deck-btn"
								onclick={() => removeDeck(draft.uid)}
								disabled={isUploading}
								aria-label={`Remove deck ${index + 1}`}
								title="Remove deck"
							>
								×
							</button>
						{/if}
					</legend>

					<div class="tabs">
						<button
							type="button"
							class="btn {draft.uploadMode === 'text' ? 'btn-primary' : 'btn-secondary'}"
							onclick={() => (draft.uploadMode = 'text')}
							disabled={isUploading}
							style="flex: 1;"
						>
							Paste YAML
						</button>
						<button
							type="button"
							class="btn {draft.uploadMode === 'file' ? 'btn-primary' : 'btn-secondary'}"
							onclick={() => (draft.uploadMode = 'file')}
							disabled={isUploading}
							style="flex: 1;"
						>
							Upload File
						</button>
					</div>

					{#if draft.uploadMode === 'file'}
						<div class="form-group">
							<label for={`file-${draft.uid}`} class="field-label">YAML File</label>
							<input
								type="file"
								id={`file-${draft.uid}`}
								name={`file-${draft.uid}`}
								accept=".yaml,.yml"
								onchange={(e) => handleFileChange(draft, e)}
								disabled={isUploading}
							/>
						</div>
					{:else}
						<div class="form-group">
							<label for={`rawYaml-${draft.uid}`} class="field-label">Paste YAML Content</label>
							<textarea
								id={`rawYaml-${draft.uid}`}
								name={`rawYaml-${draft.uid}`}
								rows={isCollectionMode ? 6 : 10}
								placeholder="- indication: 'Front'&#10;  result: 'Back'"
								bind:value={draft.rawYamlText}
								disabled={isUploading}
								style="font-family: monospace; resize: vertical;"
							></textarea>
						</div>
					{/if}

					<div class="meta-row">
						<div class="form-group" style="flex: 1;">
							<label for={`title-${draft.uid}`} class="field-label">Deck Title (Optional)</label>
							<input
								type="text"
								id={`title-${draft.uid}`}
								name={`title-${draft.uid}`}
								placeholder="e.g. Auto Journey & Directions"
								bind:value={draft.title}
								disabled={isUploading}
							/>
						</div>
						<div class="form-group" style="flex: 1;">
							<label for={`category-${draft.uid}`} class="field-label">
								Theme / Category (Optional)
							</label>
							<input
								type="text"
								id={`category-${draft.uid}`}
								name={`category-${draft.uid}`}
								placeholder="e.g. verbs/daily-life"
								bind:value={draft.category}
								disabled={isUploading}
							/>
						</div>
					</div>
				</fieldset>
			{/each}

			<!-- Quick "+" button to turn upload into a multi-deck collection -->
			<button
				type="button"
				class="add-deck-plus-btn"
				onclick={addDeckToCollection}
				disabled={isUploading || decks.length >= 25}
				aria-label="Add another deck to collection"
			>
				<span class="plus-symbol" aria-hidden="true">+</span>
				<span>Add another deck to this collection</span>
			</button>

			<button type="submit" class="btn btn-primary" disabled={isUploading} style="width: 100%;">
				{#if isUploading}
					Uploading...
				{:else if isCollectionMode}
					Upload Collection ({decks.length} decks)
				{:else}
					{decks[0].uploadMode === 'file' ? 'Upload Deck' : 'Import Pasted YAML'}
				{/if}
			</button>
		</form>
	</div>

	<div class="card" style="border-left: 4px solid var(--accent-color);">
		<div
			style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;"
		>
			<h3>AI Generator Prompt</h3>
			<div style="position: relative;">
				<button type="button" class="btn btn-secondary" onclick={copyPrompt} style="font-size: 0.8rem;">
					Copy Prompt
				</button>
				{#if showCopyToast}
					<span class="copy-toast">Copied!</span>
				{/if}
			</div>
		</div>
		<p class="text-muted" style="margin-bottom: 1rem;">
			Copy this prompt and paste it into an AI (like ChatGPT or Claude) to generate a compatible
			flashcard deck instantly.
		</p>
		<pre
			style="background: var(--surface-color); padding: 1rem; border-radius: 0.5rem; font-size: 0.85rem; white-space: pre-wrap; color: var(--accent-color); border: 1px solid var(--border-color);">
{aiPrompt}
    </pre>
	</div>
</div>

<style>
	.collection-meta-box {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		padding: 1rem;
		background: var(--surface-color);
		border-radius: 0.75rem;
		border: 1px solid var(--border-color);
	}

	.meta-row {
		display: flex;
		gap: 1rem;
	}

	.field-label {
		display: block;
		margin-bottom: 0.35rem;
		font-weight: 600;
		font-size: 0.9rem;
	}

	.deck-draft-fieldset {
		border: 1px solid var(--border-color);
		border-radius: 0.75rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		background: white;
	}

	.deck-draft-legend {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0 0.5rem;
		font-weight: 700;
		color: var(--accent-color);
		font-size: 0.95rem;
	}

	.remove-deck-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 999px;
		border: 1px solid var(--border-color);
		background: var(--surface-color);
		color: var(--text-muted);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}

	.remove-deck-btn:hover {
		background: #fee2e2;
		color: #b91c1c;
		border-color: #fca5a5;
	}

	.tabs {
		display: flex;
		gap: 0.75rem;
		padding-bottom: 0.5rem;
		border-bottom: 1px solid var(--border-color);
	}

	.add-deck-plus-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		width: 100%;
		padding: 0.85rem 1rem;
		border: 2px dashed var(--border-color);
		border-radius: 0.75rem;
		background: transparent;
		color: var(--accent-color);
		font-family: var(--font-family);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
		transition: border-color 0.2s ease, background-color 0.2s ease;
	}

	.add-deck-plus-btn:hover:not(:disabled) {
		border-color: var(--accent-color);
		background: var(--surface-color);
	}

	.add-deck-plus-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.plus-symbol {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border-radius: 999px;
		background: var(--accent-color);
		color: white;
		font-size: 1.25rem;
		font-weight: 700;
		line-height: 1;
	}

	.copy-toast {
		position: absolute;
		top: -30px;
		left: 50%;
		transform: translateX(-50%);
		background: #333;
		color: white;
		padding: 0.25rem 0.5rem;
		border-radius: 0.25rem;
		font-size: 0.75rem;
		pointer-events: none;
		white-space: nowrap;
		animation: fadeInOut 2s ease-in-out forwards;
	}

	@keyframes fadeInOut {
		0% {
			opacity: 0;
			transform: translateX(-50%) translateY(5px);
		}
		15% {
			opacity: 1;
			transform: translateX(-50%) translateY(0);
		}
		85% {
			opacity: 1;
			transform: translateX(-50%) translateY(0);
		}
		100% {
			opacity: 0;
			transform: translateX(-50%) translateY(-5px);
		}
	}

	@media (max-width: 640px) {
		.meta-row {
			flex-direction: column;
		}
	}
</style>

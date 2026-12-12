<!--
  Piece detail page — view/edit piece info and its list of sources.
  Default mode is view. Edit button at the bottom switches to edit mode.
  Sources can be reordered via drag-and-drop at any time (not on phones).
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { base } from '$app/paths';
	import { KEY_OPTIONS, PALETTE } from '$lib/constants';
	import { detectLink, irealProSearchUrl, VIDEO_EXTENSIONS, AUDIO_EXTENSIONS } from '$lib/linkDetector';
	import { dndzone } from 'svelte-dnd-action';
	import { MediaQuery } from 'svelte/reactivity';
	import { blockedByGuestGuard } from '$lib/formGuard';
	import UserMenu from '$lib/components/UserMenu.svelte';
	import PlayableIcon from '$lib/components/PlayableIcon.svelte';
	import KeySignature from '$lib/components/KeySignature.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// Whether the page is in edit mode (piece fields + source fields become editable)
	let editing = $state(false);

	// Local copy of sources used for drag-and-drop reordering.
	// Kept in sync with data.sources whenever the page data refreshes.
	let sources = $state([...data.sources]);
	$effect(() => { sources = [...data.sources]; });

	// Local, bindable copy of the top-priority checkbox. Kept in sync with
	// data.piece.topPriority, but also reset explicitly the instant a guest's toggle
	// is rejected, so the checkbox snaps back immediately rather than waiting on reload.
	let topPriorityChecked = $state(data.piece.topPriority);
	$effect(() => { topPriorityChecked = data.piece.topPriority; });

	// Whether the "add source" form is visible (only in edit mode)
	let showAddSource = $state(false);

	// When the user clicks "Save" while the add-source form is open and confirms
	// they want to save the new source too, we set this flag. The add-source form's
	// enhance callback checks it and submits the piece form once the source is saved.
	let pendingPieceSave = $state(false);

	// References to the piece edit form and add-source form, used for programmatic submit.
	let pieceFormEl: HTMLFormElement;
	let addSourceFormEl: HTMLFormElement;

	// Hidden form element used to submit the reorder action after a drag
	let reorderForm: HTMLFormElement;
	let reorderIds = $state('');

	// Drag-and-drop is switched off on phones. On a small touch screen the source
	// cards fill almost the whole width, so every touch lands on a draggable card:
	// the page can hardly be scrolled, and taps on links inside a card (PDF, Play)
	// often get swallowed as the start of a drag. iPads and computers keep it.
	// "A phone" = a touch screen whose shortest side is under 600px — that covers
	// phones in portrait and landscape, while every iPad is wider than that.
	// MediaQuery updates by itself when the screen is rotated or resized.
	const isPhone = new MediaQuery(
		'(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (max-height: 599px)',
		false
	);

	// PALETTE is imported from $lib/constants — single source of truth for both pages.
	// Each source card rotates through the palette by its position index.

	function handleConsider(e: CustomEvent) {
		// Update local array order while dragging (gives visual feedback)
		sources = e.detail.items;
	}

	async function handleFinalize(e: CustomEvent) {
		// Update local array, then persist the new order to the server
		sources = e.detail.items;
		reorderIds = sources.map((s) => s.id).join(',');
		// Wait for next tick so reorderIds is bound before submit
		await Promise.resolve();
		reorderForm.requestSubmit();
	}

	// A source's Name is never typed by hand when it comes from YouTube/Spotify — the
	// user just pastes the link. So as soon as a YouTube/Spotify link is pasted into
	// Link, look up its title and fill Name automatically (unless the user already
	// typed something there themselves).
	async function handleLinkInput(e: Event) {
		const linkInput = e.currentTarget as HTMLInputElement;
		const link = linkInput.value.trim();
		const nameInput = linkInput.form?.elements.namedItem('name') as HTMLInputElement | null;

		// A non-empty link satisfies the "name or link" requirement below even when
		// it's not a YouTube/Spotify URL we can look up a title for.
		nameInput?.setCustomValidity('');

		const detected = detectLink(link);
		if (detected.type !== 'youtube' && detected.type !== 'spotify') return;
		if (!nameInput || nameInput.value.trim()) return;

		const res = await fetch(`${base}/api/link-title?link=${encodeURIComponent(link)}`);
		if (!res.ok) return;
		const data = await res.json();
		// Re-check before writing: the user may have typed a name, or pasted a
		// different link, while the lookup was in flight.
		if (data.title && !nameInput.value.trim() && linkInput.value.trim() === link) {
			nameInput.value = data.title;
		}
	}

	// Name is only required if Link is also empty — a pasted YouTube/Spotify link
	// fills Name automatically (see handleLinkInput), but the fetch can still be
	// in flight (or have failed) when the user submits, so this is the fallback
	// that actually blocks an empty save.
	function requireNameOrLink(e: SubmitEvent) {
		const form = e.currentTarget as HTMLFormElement;
		const nameInput = form.elements.namedItem('name') as HTMLInputElement;
		const linkInput = form.elements.namedItem('link') as HTMLInputElement | null;
		if (!nameInput.value.trim() && !linkInput?.value.trim()) {
			nameInput.setCustomValidity('Please fill in this field');
			nameInput.reportValidity();
			e.preventDefault();
		} else {
			nameInput.setCustomValidity('');
		}
	}
</script>

<!-- Source page banner -->
<div class="relative max-w-2xl mx-auto shadow-xl">
	<img src="{base}/img/banner.png" alt="De Sprong" class="w-full" />
	{#if data.user}
		<div class="absolute top-3 right-6 sm:top-4 sm:right-8">
			<UserMenu user={data.user} />
		</div>
	{/if}
</div>

<main class="max-w-2xl mx-auto px-4 py-6">

	<!-- Back link -->
	<a href="{base}/?tab={data.piece.categoryId}" class="btn btn-ghost btn-sm gap-1 -ml-2 mb-4">← Back to list</a>

	<!-- ── PIECE HEADER ── -->
	{#if editing}
		<!-- Edit mode: piece fields are inputs -->
		<form id="piece-form" bind:this={pieceFormEl} method="POST" action="?/editPiece" use:enhance={() => {
			return async ({ result, update }) => {
				if (blockedByGuestGuard(result)) { await update(); return; }
				editing = false;
				await update();
			};
		}}>
			<div class="flex gap-3 items-start mb-2">
				<input
					type="text"
					name="name"
					value={data.piece.name}
					class="input input-bordered text-xl font-bold flex-1"
					required
					autofocus
					oninvalid={(e) => { (e.currentTarget as HTMLInputElement).setCustomValidity('Please fill in this field'); }}
					oninput={(e) => { (e.currentTarget as HTMLInputElement).setCustomValidity(''); }}
				/>
				<select name="key" class="select select-bordered w-24">
					<option value="">Key</option>
					{#each KEY_OPTIONS as k}
						<option value={k} selected={data.piece.key === k}>{k}</option>
					{/each}
				</select>
			</div>
			<div class="flex items-center gap-2 mb-2">
				<input
					type="checkbox"
					name="topPriority"
					id="topPriority"
					class="checkbox checkbox-sm"
					checked={data.piece.topPriority}
				/>
				<label for="topPriority" class="text-sm">Top priority</label>
			</div>
			<textarea
				name="info"
				class="textarea textarea-bordered w-full mb-4"
				rows="2"
				placeholder="Notes about this piece…"
			>{data.piece.info ?? ''}</textarea>
		</form>
	{:else}
		<!-- View mode: piece fields are plain text -->
		<div class="flex items-start justify-between gap-4 mb-1">
			<h1 class="text-2xl font-bold">
				<span class="text-amber-600 mr-1">{data.piece.topPriority ? '♩' : '♫'}</span>
				{data.piece.name}
			</h1>
			{#if data.piece.key}
				<span class="flex items-center gap-1.5 mt-1 shrink-0">
					<span class="badge badge-outline badge-lg font-mono">{data.piece.key}</span>
					<KeySignature key={data.piece.key} height={36} />
				</span>
			{/if}
		</div>
		<!-- Top priority toggle (saves immediately on change) + iReal Pro button, same line -->
		<div class="flex items-center justify-between gap-2 mb-2">
			<form
				method="POST"
				action="?/toggleTopPriority"
				use:enhance={() => {
					return async ({ result, update }) => {
						if (blockedByGuestGuard(result)) {
							// Snap the checkbox back immediately, don't wait on the reload.
							topPriorityChecked = data.piece.topPriority;
						}
						await update();
					};
				}}
				class="flex items-center gap-2"
			>
				<input
					type="checkbox"
					name="topPriority"
					id="topPriority-view"
					class="checkbox checkbox-sm"
					bind:checked={topPriorityChecked}
					onchange={(e) => e.currentTarget.form?.requestSubmit()}
				/>
				<label for="topPriority-view" class="text-sm">Top priority</label>
			</form>
			<!-- Opens iReal Pro's search window pre-filled with the piece's name (see
			     linkDetector.ts) — only works on a device with iReal Pro installed, and
			     only finds the song if this name matches its title in iReal Pro. Doesn't
			     open the song directly; the user still taps the matching result. iOS also
			     shows its own "Open in iReal Pro?" confirmation first — that's a system-level
			     prompt for custom URL schemes and can't be suppressed from the page. -->
			<a href={irealProSearchUrl(data.piece.name)} class="btn btn-sm btn-primary">♪ iReal Pro</a>
		</div>
		{#if data.piece.info}
			<p class="text-base-content/70 mb-4 whitespace-pre-wrap">{data.piece.info}</p>
		{:else}
			<div class="mb-4"></div>
		{/if}
	{/if}

	<!-- ── SOURCE LIST ── -->
	<!-- "Sources: x" header with Edit/Save/Cancel mirrored at the top so the user doesn't need to scroll -->
	<div class="flex items-center justify-between mb-3">
		<p class="text-sm font-semibold text-base-content/50 uppercase tracking-wide">Sources: {sources.length}</p>
		<div class="flex gap-2">
			{#if editing}
				<button
					type="button"
					class="btn btn-sm btn-primary"
					onclick={() => {
						if (showAddSource) {
							if (confirm('Do you also want to save the new source?')) {
								pendingPieceSave = true;
								addSourceFormEl.requestSubmit();
							} else {
								pieceFormEl.requestSubmit();
							}
						} else {
							pieceFormEl.requestSubmit();
						}
					}}
				>Save</button>
				<button type="button" class="btn btn-sm btn-ghost" onclick={() => { editing = false; showAddSource = false; }}>Cancel</button>
			{:else}
				<button type="button" class="btn btn-sm btn-primary" onclick={() => editing = true}>Edit</button>
			{/if}
		</div>
	</div>

	<!-- Hidden form to submit reorder action after drag-and-drop -->
	<form
		bind:this={reorderForm}
		method="POST"
		action="?/reorderSources"
		use:enhance={() => {
			return async ({ result, update }) => {
				if (blockedByGuestGuard(result)) {
					// Guest can't reorder — reload so the local sources array snaps back.
					await update();
					return;
				}
				await update({ invalidateAll: false });
			};
		}}
	>
		<input type="hidden" name="ids" bind:value={reorderIds} />
	</form>

	<!-- Drag-and-drop source list (dragging is off on phones, see isPhone) -->
	<div
		use:dndzone={{ items: sources, flipDurationMs: 150, dragDisabled: isPhone.current }}
		onconsider={handleConsider}
		onfinalize={handleFinalize}
		class="flex flex-col gap-4"
	>
		{#each sources as src, i (src.id)}
			<!-- Each source card gets the next pastel color from the palette (wrapping around) -->
			{@const color = PALETTE[i % PALETTE.length]}
			<div class="card border-l-4 border border-base-200 bg-base-100 shadow-sm p-4" style="border-left-color: {color.dark}">
				{#if editing}
					<!-- SOURCE EDIT MODE -->
					<!-- Edit and delete forms are siblings (not nested) — nested forms are invalid HTML -->
					<!-- enctype="multipart/form-data" is required for file uploads -->
					<form
						id="edit-source-{src.id}"
						method="POST"
						action="?/editSource"
						enctype="multipart/form-data"
						onsubmit={requireNameOrLink}
						use:enhance={() => {
							return async ({ result, update }) => {
								blockedByGuestGuard(result);
								// This form stays mounted after a successful save (unlike the
								// piece-edit/add-source forms, which unmount by flipping
								// editing/showAddSource first) — the native form.reset() that
								// update() runs by default would visibly blank every field,
								// since they're one-way `value={src.x}` bindings with no real
								// defaultValue for reset() to fall back to.
								await update({ reset: false });
							};
						}}
					>
						<input type="hidden" name="id" value={src.id} />
						<div class="flex gap-2 items-center mb-2">
							<input
								type="text"
								name="name"
								value={src.name}
								class="input input-bordered input-sm font-bold flex-1"
								oninvalid={(e) => { (e.currentTarget as HTMLInputElement).setCustomValidity('Please fill in this field'); }}
								oninput={(e) => { (e.currentTarget as HTMLInputElement).setCustomValidity(''); }}
							/>
							<select name="key" class="select select-bordered select-sm w-24">
								<option value="">Key</option>
								{#each KEY_OPTIONS as k}
									<option value={k} selected={src.key === k}>{k}</option>
								{/each}
							</select>
						</div>
						<textarea
							name="info"
							class="textarea textarea-bordered textarea-sm w-full mb-2"
							rows="1"
							placeholder="Notes…"
						>{src.info ?? ''}</textarea>
						<input
							type="text"
							name="link"
							value={src.link ?? ''}
							class="input input-bordered input-sm w-full mb-2"
							placeholder="YouTube, Spotify, URL, or filename (song.mp4, song.mp3)…"
							oninput={handleLinkInput}
						/>
						<!-- File upload — leave empty to keep the existing attachment -->
						<input
							type="file"
							name="attachment"
							accept="image/jpeg,image/png,image/gif,image/webp,application/pdf,audio/mpeg,audio/mp4,audio/x-m4a,audio/m4a,audio/wav,audio/x-wav,audio/aac,video/mp4,video/quicktime,video/x-msvideo,video/x-matroska"
							class="file-input file-input-bordered file-input-sm w-full mb-2"
							onchange={(e) => {
								const file = (e.currentTarget as HTMLInputElement).files?.[0];
								if (!file) return;
								const nameInput = e.currentTarget.form?.elements.namedItem('name') as HTMLInputElement | null;
								if (nameInput && !nameInput.value.trim()) {
									nameInput.value = file.name.replace(/\.[^.]+$/, '');
								}
								// Videos and audio aren't uploaded — the files always live on the iPad
								// already, so uploading a copy to the server just wastes time. Instead
								// capture the filename for the "Open in VLC" / "Open Audio" Shortcut link
								// (see linkDetector.ts) and clear the picker so the file itself is never
								// submitted.
								if (
									file.type.startsWith('video/') ||
									VIDEO_EXTENSIONS.test(file.name) ||
									file.type.startsWith('audio/') ||
									AUDIO_EXTENSIONS.test(file.name)
								) {
									const linkInput = e.currentTarget.form?.elements.namedItem('link') as HTMLInputElement | null;
									if (linkInput) linkInput.value = file.name;
									e.currentTarget.value = '';
								}
							}}
						/>
					</form>

					<!-- Show current attachment with a Remove option (separate form so it can submit independently) -->
					{#if src.attachmentPath}
						<div class="flex items-center gap-2 mb-2 text-sm text-base-content/70">
							{#if src.attachmentType === 'image'}
								<img src="{base}/uploads/{src.attachmentPath}" alt="" class="h-8 w-8 object-cover rounded border border-base-200" />
							{/if}
							<span class="truncate">{src.attachmentFilename}</span>
							<form
								method="POST"
								action="?/deleteAttachment"
								use:enhance={() => {
									return async ({ result, update }) => {
										blockedByGuestGuard(result);
										await update();
									};
								}}
								class="inline ml-auto shrink-0"
							>
								<input type="hidden" name="id" value={src.id} />
								<button
									type="submit"
									class="btn btn-xs btn-ghost" style="color: #92400E;"
									onclick={(e) => {
										if (!confirm('Remove this attachment?')) e.preventDefault();
									}}
								>Remove</button>
							</form>
						</div>
					{/if}

					<!-- Import riffs: submits as soon as a file is chosen. Separate form, so it
					     doesn't depend on the source fields being saved. -->
					<form
						method="POST"
						action="?/importRiffs"
						enctype="multipart/form-data"
						use:enhance={() => {
							return async ({ result, update }) => {
								blockedByGuestGuard(result);
								await update();
							};
						}}
						class="mb-2"
					>
						<input type="hidden" name="id" value={src.id} />
						<label class="text-sm">
							Import music (.json){#if src.riffCount > 0}<span class="text-base-content/60"> · {src.riffCount} imported</span>{/if}
							<input
								type="file"
								name="riffs"
								accept=".json,application/json"
								class="file-input file-input-bordered file-input-sm w-full mt-1"
								onchange={(e) => e.currentTarget.form?.requestSubmit()}
							/>
						</label>
					</form>

					<div class="flex justify-between items-center mt-1">
						<button type="submit" form="edit-source-{src.id}" class="btn btn-sm btn-primary">Save source</button>

						<form
							method="POST"
							action="?/deleteSource"
							use:enhance={() => {
								return async ({ result, update }) => {
									blockedByGuestGuard(result);
									await update();
								};
							}}
							class="inline"
						>
							<input type="hidden" name="id" value={src.id} />
							<button
								type="submit"
								class="btn btn-sm btn-ghost" style="color: #92400E;"
								onclick={(e) => {
									if (!confirm(`Delete source "${src.name}"?`)) e.preventDefault();
								}}
							>Delete</button>
						</form>
					</div>
				{:else}
					<!-- SOURCE VIEW MODE -->
					<div class="flex justify-between items-start">
						<span class="font-bold text-lg">{src.name}</span>
						{#if src.key}
							<span class="font-bold text-lg text-base-content/70">{src.key}</span>
						{/if}
					</div>

					{#if src.info}
						<p class="text-sm mt-1 whitespace-pre-wrap">{src.info}</p>
					{:else}
						<div class="h-4"></div>
					{/if}

					<!-- Link: render embed or plain link depending on URL type -->
					{@const link = detectLink(src.link)}
					{#if link.type === 'youtube'}
						<div class="mt-2">
							<iframe
								src={link.embedUrl}
								width="100%"
								height="315"
								frameborder="0"
								allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
								allowfullscreen
								title={src.name}
							></iframe>
						</div>
					{:else if link.type === 'spotify'}
						<div class="mt-2">
							<iframe
								src={link.embedUrl}
								width="100%"
								height="80"
								frameborder="0"
								allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
								title={src.name}
							></iframe>
						</div>
					{:else if link.type === 'video'}
						<div class="mt-2">
							<!-- Runs the "Open in VLC" Shortcut (see linkDetector.ts) — only works on the
							     iPad where the file actually lives and the Shortcut is set up. -->
							<a href={link.shortcutUrl} class="link link-primary text-sm">▶ Open "{link.filename}"</a>
						</div>
					{:else if link.type === 'audio'}
						<div class="mt-2">
							<!-- Runs the "Open Audio" Shortcut (see linkDetector.ts) — only works on the
							     iPad where the file actually lives (Files → Op mijn iPad → Pianoles en
							     jazz) and the Shortcut is set up. -->
							<a href={link.shortcutUrl} class="link link-primary text-sm">♫ Open "{link.filename}"</a>
						</div>
					{:else if link.type === 'link'}
						<div class="mt-2">
							<a href={link.url} target="_blank" rel="noopener noreferrer" class="link link-primary text-sm">{link.url}</a>
						</div>
					{:else}
						<div class="h-4"></div>
					{/if}

					<!-- Attachment: image shows as a clickable thumbnail; PDF shows as a filename link -->
					{#if src.attachmentType === 'image'}
						<div class="mt-2">
							<a href="{base}/uploads/{src.attachmentPath}" target="_blank" rel="noopener noreferrer">
								<img
									src="{base}/uploads/{src.attachmentPath}"
									alt={src.attachmentFilename ?? 'Attachment'}
									class="max-h-32 rounded border border-base-200 hover:opacity-80 transition-opacity"
								/>
							</a>
						</div>
					{:else if src.attachmentType === 'pdf'}
						<div class="mt-2">
							<a
								href="{base}/uploads/{src.attachmentPath}"
								target="_blank"
								rel="noopener noreferrer"
								class="link link-primary text-sm"
							>{src.attachmentFilename}</a>
						</div>
					{/if}

					<!-- Riffs transcribed from this source, opened in the player -->
					{#if src.riffCount > 0}
						<div class="mt-3">
							<a href="{base}/riffs/{src.id}" class="btn btn-sm btn-primary">
								<PlayableIcon title="" /> {src.riffCount === 1 ? 'Play' : `Play ${src.riffCount} riffs`}
							</a>
						</div>
					{/if}
				{/if}
			</div>
		{/each}
	</div>

	<!-- Add source form (only visible in edit mode) -->
	{#if editing}
		<div class="mt-4">
			{#if showAddSource}
				<form
					bind:this={addSourceFormEl}
					method="POST"
					action="?/addSource"
					enctype="multipart/form-data"
					onsubmit={requireNameOrLink}
					use:enhance={() => {
						return async ({ result, update }) => {
							if (blockedByGuestGuard(result)) {
								// Keep the form open so the guest doesn't lose what they typed,
								// and skip the pending piece save — nothing was actually saved.
								pendingPieceSave = false;
								await update();
								return;
							}
							showAddSource = false;
							await update();
							// If the user clicked the bottom "Save" while this form was open
							// and confirmed they wanted to save the source first, now submit the piece form.
							if (pendingPieceSave) {
								pendingPieceSave = false;
								pieceFormEl.requestSubmit();
							}
						};
					}}
					class="card border border-base-200 p-4 bg-base-50"
				>
					<p class="font-semibold mb-2 text-sm">New source</p>
					<div class="flex gap-2 items-center mb-2">
						<input
							type="text"
							name="name"
							class="input input-bordered input-sm flex-1"
							placeholder="Name"
							autofocus
							oninvalid={(e) => { (e.currentTarget as HTMLInputElement).setCustomValidity('Please fill in this field'); }}
							oninput={(e) => { (e.currentTarget as HTMLInputElement).setCustomValidity(''); }}
						/>
						<select name="key" class="select select-bordered select-sm w-24">
							<option value="">Key</option>
							{#each KEY_OPTIONS as k}
								<option value={k}>{k}</option>
							{/each}
						</select>
					</div>
					<textarea
						name="info"
						class="textarea textarea-bordered textarea-sm w-full mb-2"
						rows="1"
						placeholder="Notes…"
					></textarea>
					<input
						type="text"
						name="link"
						class="input input-bordered input-sm w-full mb-2"
						placeholder="YouTube, Spotify, URL, or filename (song.mp4, song.mp3)…"
						oninput={handleLinkInput}
					/>
					<input
						type="file"
						name="attachment"
						accept="image/jpeg,image/png,image/gif,image/webp,application/pdf,audio/mpeg,audio/mp4,audio/x-m4a,audio/m4a,audio/wav,audio/x-wav,audio/aac,video/mp4,video/quicktime,video/x-msvideo,video/x-matroska"
						class="file-input file-input-bordered file-input-sm w-full mb-2"
						onchange={(e) => {
							const file = (e.currentTarget as HTMLInputElement).files?.[0];
							if (!file) return;
							const nameInput = e.currentTarget.form?.elements.namedItem('name') as HTMLInputElement | null;
							if (nameInput && !nameInput.value.trim()) {
								nameInput.value = file.name.replace(/\.[^.]+$/, '');
							}
							// Videos and audio aren't uploaded — the files always live on the iPad
							// already, so uploading a copy to the server just wastes time. Instead
							// capture the filename for the "Open in VLC" / "Open Audio" Shortcut link
							// (see linkDetector.ts) and clear the picker so the file itself is never
							// submitted.
							if (
								file.type.startsWith('video/') ||
								VIDEO_EXTENSIONS.test(file.name) ||
								file.type.startsWith('audio/') ||
								AUDIO_EXTENSIONS.test(file.name)
							) {
								const linkInput = e.currentTarget.form?.elements.namedItem('link') as HTMLInputElement | null;
								if (linkInput) linkInput.value = file.name;
								e.currentTarget.value = '';
							}
						}}
					/>
					<div class="flex gap-2">
						<button type="submit" class="btn btn-sm btn-primary">Add source</button>
						<button type="button" class="btn btn-sm btn-ghost" onclick={() => showAddSource = false}>Cancel</button>
					</div>
				</form>
			{:else}
				<button class="btn btn-sm btn-outline" onclick={() => showAddSource = true}>+ Add source</button>
			{/if}
		</div>
	{/if}

	<!-- ── BOTTOM BUTTONS ── -->
	<div class="flex gap-2 mt-8 pt-4 border-t">
		{#if editing}
			<button
				type="button"
				class="btn btn-primary"
				onclick={() => {
					if (showAddSource) {
						// The add-source form is open — ask whether to save it first.
						if (confirm('Do you also want to save the new source?')) {
							// Submit the add-source form; its enhance callback will then
							// submit the piece form once the source has been saved.
							pendingPieceSave = true;
							addSourceFormEl.requestSubmit();
						} else {
							// User chose not to save the new source — just save the piece.
							pieceFormEl.requestSubmit();
						}
					} else {
						pieceFormEl.requestSubmit();
					}
				}}
			>Save</button>
			<button type="button" class="btn btn-ghost" onclick={() => { editing = false; showAddSource = false; }}>Cancel</button>
		{:else}
			<button type="button" class="btn btn-primary" onclick={() => editing = true}>Edit</button>

			<!-- Delete piece (with confirmation) -->
			<form
				method="POST"
				action="?/deletePiece"
				use:enhance={() => {
					return async ({ result, update }) => {
						blockedByGuestGuard(result);
						await update();
					};
				}}
				class="inline"
			>
				<button
					type="submit"
					class="btn btn-ghost" style="color: #92400E;"
					onclick={(e) => {
						if (!confirm(`Delete "${data.piece.name}"? All sources will also be deleted.`)) {
							e.preventDefault();
						}
					}}
				>Delete piece</button>
			</form>
		{/if}
	</div>

</main>

<!-- Footer -->
<div class="max-w-2xl mx-auto mt-8 shadow-xl">
	<img src="{base}/img/footer.png" alt="" class="w-full" />
</div>

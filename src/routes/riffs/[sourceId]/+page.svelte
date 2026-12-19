<!--
  Riff player — shows one riff of a source as sheet music and plays it, in any key.
  Tapping a bar of the sheet music starts from that bar.
  The number buttons at the top switch between riffs; ?n=12 in the URL selects riff 12.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { base } from '$app/paths';
	import { blockedByGuestGuard } from '$lib/formGuard';
	import {
		circleOfFourths,
		keyLabels,
		buildPerformance,
		partNames,
		readScore,
		rootIndex,
		semitonesTo,
		transposeAbc,
		type RiffNote
	} from '$lib/riffs';
	import { findBars, type BarPosition } from '$lib/barPositions';
	import { RiffPlayer } from '$lib/riffPlayer';
	import UserMenu from '$lib/components/UserMenu.svelte';
	import type { TuneObject } from 'abcjs';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// ── Which riff ──
	let riff = $derived(
		data.riffs.find((r) => r.number === Number(page.url.searchParams.get('n'))) ?? data.riffs[0]
	);
	let index = $derived(data.riffs.findIndex((r) => r.id === riff.id));
	let previous = $derived(data.riffs[index - 1]);
	let next = $derived(data.riffs[index + 1]);
	// Riffs grouped under their section heading, in order of number.
	let sections = $derived([...new Set(data.riffs.map((r) => r.section))]);
	// A primitive, so the reset effect below only runs when a *different* riff is opened and
	// not when the same one is refreshed (e.g. after ticking "checked").
	let riffId = $derived(riff.id);

	// The uploaded sheet music, opened at this riff's page if known (null = nothing uploaded).
	let originalUrl = $derived(
		data.source.attachmentPath
			? `${base}/uploads/${data.source.attachmentPath}${riff.page ? `#page=${riff.page}` : ''}`
			: null
	);

	// ── Player settings ──
	let key = $state(0); // selected key: position in the chromatic scale
	let soundingKey = $state<number | null>(null); // key being heard now (null = stopped)
	let tempo = $state(120);
	let swing = $state(50);
	let loop = $state(false);
	let countIn = $state(false);
	let right = $state(true);
	let left = $state(true);
	let hihat = $state(true);

	let status = $state<'stopped' | 'loading' | 'playing' | 'paused'>('stopped');
	let allKeys = $state(false); // true while running through all 12 keys
	let errorMessage = $state('');

	// The sheet music follows the key being heard, or the selected key when stopped.
	let shownKey = $derived(soundingKey ?? key);
	let labels = $derived(keyLabels(riff.key));

	let score = $derived(readScore(riff.abc));
	let parts = $derived(partNames(score)); // sections that can be practised separately
	let part = $state<string | null>(null); // the chosen one; null = the whole tune
	let startBar = $state<number | null>(null); // where to start; null = at the beginning
	// Lead sheet: the left hand is made up from the chord names.
	let isLeadSheet = $derived(!score.notes.some((n) => n.hand === 'left'));

	let scoreEl: HTMLDivElement;
	let windowWidth = $state(1024);
	let narrow = $derived(windowWidth < 600); // phones
	let player: RiffPlayer | null = null;
	// abcjs needs the browser, so it's only loaded once the page is running there.
	let abcjs = $state.raw<typeof import('abcjs') | null>(null);
	let drawnBars = $state.raw<BarPosition[]>([]); // where each bar is, to make it tappable
	// Per written note: the SVG elements it's drawn with. Looked up once per drawing, because
	// searching a long piece for every note that sounds is too slow for an iPad.
	let noteElements: SVGElement[][] = [];
	let lit = new Set<SVGElement>(); // the elements marked as sounding now
	let currentLine: Element | null = null; // the line of music being played

	onMount(() => {
		player = new RiffPlayer(`${base}/sounds/piano`);
		import('abcjs').then((module) => {
			abcjs = (module as { default?: typeof import('abcjs') }).default ?? module;
		});
		return () => player?.destroy();
	});

	// Opening another riff: stop, and use that riff's own speed. The key stays the same, so
	// several riffs can be practised in one key (Bb stays Bb; a minor riff is then in Bbm).
	// Only the first riff after opening the page starts in the key it was written in.
	let firstRiff = true;
	$effect(() => {
		void riffId;
		untrack(() => {
			// shownKey, not key: while playing all 12 keys, stay in the one being heard.
			// Read before stop(), which forgets it.
			key = firstRiff ? rootIndex(riff.key) : shownKey;
			firstRiff = false;
			stop();
			tempo = riff.tempo;
			swing = riff.swing;
			part = null;
			startBar = null;
			errorMessage = '';
		});
	});

	// Draw the sheet music whenever the riff or the key changes.
	$effect(() => {
		if (!abcjs) return;
		const abc = transposeAbc(riff.abc, riff.key, shownKey);
		const tune = abcjs.renderAbc(scoreEl, abc, {
			responsive: 'resize',
			staffwidth: narrow ? 340 : 680,
			// Spread over several lines, so the notes stay large enough to read while playing.
			wrap: {
				minSpacing: 1.5,
				maxSpacing: 2.7,
				preferredMeasuresPerLine: narrow ? 2 : 3
			},
			add_classes: true, // needed for the styling at the bottom of this file
			// Every line its own drawing. Marking a note then only redraws that line, instead of
			// one huge picture of the whole piece.
			oneSvgPerLine: true,
			selectTypes: false, // no selecting of notes: tapping is for choosing a bar
			paddingtop: 10,
			paddingbottom: 15,
			paddingleft: 5,
			paddingright: 5
		})[0];
		drawnBars = findBars(scoreEl, tune, score.pickup > 0);
		noteElements = findNoteElements(tune, readScore(abc).chars);
		lit = new Set();
		currentLine = null;
	});

	// `chars`: where each written note is in the ABC text.
	function findNoteElements(tune: TuneObject, chars: number[]): SVGElement[][] {
		// abselem holds the drawn SVG elements; it isn't in abcjs' type definitions.
		type Drawn = { startChar?: number; abselem?: { elemset?: SVGElement[] } };
		const byChar = new Map<number, SVGElement[]>();
		for (const line of tune.lines)
			for (const staff of line.staff ?? [])
				for (const voice of staff.voices ?? [])
					for (const el of voice as unknown as Drawn[])
						if (el.startChar !== undefined) byChar.set(el.startChar, el.abselem?.elemset ?? []);
		return chars.map((char) => byChar.get(char) ?? []);
	}

	// Marks the notes being heard, and scrolls along if they're out of view. Runs for every note,
	// so it only touches what changed: work done here can make the sound stutter.
	function highlight(playing: RiffNote[]) {
		// written is -1 for accompaniment, which isn't on paper.
		const now = new Set(playing.flatMap(({ written }) => noteElements[written] ?? []));
		// The colour is set directly and not with a class: after every class change the browser
		// rechecks DaisyUI's :has() rules against the whole page, thousands of notes included.
		for (const el of lit) if (!now.has(el)) el.style.color = '';
		for (const el of now) if (!lit.has(el)) el.style.color = '#d97706';
		lit = now;

		// Only when a new line of music starts: measuring positions is slow, and scrolling again
		// for each note would interrupt the scroll that is still going on.
		const [first] = now;
		const line = first?.closest('svg') ?? null;
		if (!line || line === currentLine) return;
		currentLine = line;
		const { top, bottom } = line.getBoundingClientRect();
		// 100: room for the sticky play buttons at the top.
		if (top < 100 || bottom > window.innerHeight - 20) {
			window.scrollBy({ top: top - 110, behavior: 'smooth' });
		}
	}

	// `firstKey`: the key to begin with when playing all 12 keys.
	async function play(throughAllKeys: boolean, firstKey = key) {
		if (!abcjs || !player) return;
		errorMessage = '';
		status = 'loading';
		allKeys = throughAllKeys;
		soundingKey = throughAllKeys ? firstKey : null;

		// The keys still to play. A single key repeats for as long as "Loop" is ticked.
		const allTwelve = circleOfFourths(key);
		const queue = throughAllKeys ? allTwelve.slice(allTwelve.indexOf(firstKey)) : [key];
		const homeKey = riff.key;

		try {
			await player.play({
				music: buildPerformance(score, part, startBar),
				countIn,
				getSettings: () => ({ tempo, swing, right, left, hihat }),
				nextPass: () => {
					let target = queue.shift();
					if (target === undefined && !throughAllKeys && loop) target = key;
					return target === undefined ? null : semitonesTo(homeKey, target);
				},
				onPass: (semitones) => {
					// Not if it was paused in the meantime.
					if (status === 'loading') status = 'playing';
					soundingKey = (rootIndex(homeKey) + semitones + 12) % 12;
				},
				onNotes: highlight,
				onEnd: stop
			});
		} catch (e) {
			stop();
			errorMessage = `Could not play: ${e instanceof Error ? e.message : 'unknown error'}`;
		}
	}

	function pause() {
		player?.pause();
		status = 'paused';
	}

	function resume() {
		player?.resume();
		status = 'playing';
	}

	function stop() {
		player?.stop();
		status = 'stopped';
		allKeys = false;
		soundingKey = null;
		highlight([]);
		currentLine = null; // so that the next start scrolls to the music again
	}

	// Changes a setting that needs a fresh start, and carries on playing if it was.
	function restartWith(change: () => void) {
		const wasPlaying = status === 'loading' || status === 'playing';
		const wasAllKeys = allKeys;
		stop();
		change();
		if (wasPlaying) play(wasAllKeys);
	}
	const chooseKey = (k: number) => restartWith(() => (key = k));
	const choosePart = (p: string | null) =>
		restartWith(() => {
			part = p;
			startBar = null;
		});

	// Tapping a bar: start there from now on. While playing, it jumps there straight away
	// (tapping the same bar again replays it); otherwise tapping it again undoes the choice.
	function chooseBar(bar: number | null) {
		const wasPlaying = status === 'loading' || status === 'playing';
		const wasAllKeys = allKeys;
		const wasKey = shownKey; // when playing all 12 keys: carry on in the current one
		stop();
		startBar = bar === startBar && !wasPlaying ? null : bar;
		// A bar outside the chosen part: switch back to the whole tune.
		const section = score.form.find((s) => s.name === part);
		if (bar !== null && section && !section.bars.some((b) => b.bar === bar)) part = null;
		if (wasPlaying) play(wasAllKeys, wasAllKeys ? wasKey : key);
	}
</script>

<svelte:window bind:innerWidth={windowWidth} />

<div class="relative max-w-2xl mx-auto shadow-xl">
	<img src="{base}/img/banner.png" alt="De Sprong" class="w-full" />
	{#if data.user}
		<div class="absolute top-3 right-6 sm:top-4 sm:right-8">
			<UserMenu user={data.user} />
		</div>
	{/if}
</div>

<main class="max-w-2xl mx-auto py-6">
	<a href="{base}/piece/{data.source.pieceId}" class="btn btn-ghost btn-sm gap-1 -ml-2 mb-3">
		← {data.pieceName}
	</a>
	<h1 class="text-2xl font-bold mb-4">{data.source.name}</h1>
	{#if originalUrl}
		<p class="-mt-3 mb-4">
			<a href={originalUrl} target="_blank" rel="noopener noreferrer" class="link link-primary"
				>Open original{riff.page ? ` (page ${riff.page})` : ''}</a
			>
		</p>
	{/if}

	{#if data.riffs.length > 1}
		<!-- Riff numbers, per section. A ✓ marks riffs that were checked against the original. -->
		<nav class="flex flex-col gap-3 mb-6" aria-label="Riffs">
			{#each sections as section (section)}
				<div>
					<p class="text-sm font-semibold text-base-content/60 mb-1">{section}</p>
					<div class="flex flex-wrap gap-2">
						{#each data.riffs.filter((r) => r.section === section) as r (r.id)}
							<a
								href="?n={r.number}"
								data-sveltekit-noscroll
								data-sveltekit-replacestate
								class="btn min-w-12 {r.id === riff.id ? 'btn-primary' : 'bg-base-100'}"
								aria-current={r.id === riff.id ? 'page' : undefined}
							>
								{r.number}{#if r.checked}<span aria-label="checked">✓</span>{/if}
							</a>
						{/each}
					</div>
				</div>
			{/each}
		</nav>
	{/if}

	<div class="flex items-center justify-between gap-2 mb-2">
		<h2 class="text-xl font-bold">
			{data.riffs.length > 1 ? `#${riff.number} in` : 'In'}
			{labels[shownKey]}
		</h2>
		<div class="flex gap-1">
			{#if previous}
				<a
					href="?n={previous.number}"
					data-sveltekit-noscroll
					data-sveltekit-replacestate
					class="btn btn-sm btn-ghost">← #{previous.number}</a
				>
			{/if}
			{#if next}
				<a
					href="?n={next.number}"
					data-sveltekit-noscroll
					data-sveltekit-replacestate
					class="btn btn-sm btn-ghost">#{next.number} →</a
				>
			{/if}
		</div>
	</div>

	<!-- Transport: stays in view while the sheet music scrolls along -->
	<div class="sticky top-0 z-10 bg-base-200 flex flex-wrap items-center gap-3 py-2 mb-2">
		{#if status === 'stopped'}
			<button
				type="button"
				class="btn btn-primary btn-lg"
				disabled={!abcjs}
				onclick={() => play(false)}>▶&#xFE0E; Play</button
			>
			<button
				type="button"
				class="btn btn-outline btn-lg"
				disabled={!abcjs}
				onclick={() => play(true)}>All 12 keys</button
			>
		{:else}
			{#if status === 'paused'}
				<button type="button" class="btn btn-primary btn-lg" onclick={resume}
					>▶&#xFE0E; Resume</button
				>
			{:else}
				<button
					type="button"
					class="btn btn-primary btn-lg"
					disabled={status === 'loading'}
					onclick={pause}>❚❚ Pause</button
				>
			{/if}
			<button type="button" class="btn btn-outline btn-lg" onclick={stop}>■ Stop</button>
			{#if status === 'loading'}
				<span class="loading loading-spinner" aria-label="Loading piano"></span>
			{:else if allKeys}
				<span class="font-semibold">Key {circleOfFourths(key).indexOf(shownKey) + 1} of 12</span>
			{/if}
		{/if}
		<label class="flex items-center gap-2 py-2 {allKeys ? 'opacity-40' : ''}">
			<input type="checkbox" class="checkbox" bind:checked={loop} disabled={allKeys} /> Loop
		</label>
	</div>
	{#if parts.length > 0}
		<div class="join flex-wrap mb-3" role="group" aria-label="Which part to play">
			{#each [null, ...parts] as p (p)}
				<button
					type="button"
					class="btn join-item {p === part ? 'btn-primary' : 'bg-base-100'}"
					aria-pressed={p === part}
					onclick={() => choosePart(p)}>{p ?? 'Whole tune'}</button
				>
			{/each}
		</div>
	{/if}
	{#if errorMessage}
		<p class="text-error mt-2" role="alert">{errorMessage}</p>
	{/if}

	{#if startBar !== null}
		<p class="flex flex-wrap items-center gap-x-3 mb-2">
			<span class="font-semibold">Starting from bar {startBar}</span>
			<button type="button" class="btn btn-sm btn-ghost" onclick={() => chooseBar(null)}
				>✕ From the beginning</button
			>
		</p>
	{:else}
		<p class="text-sm text-base-content/60 mb-2">Tap a bar to start from there.</p>
	{/if}

	<!-- Sheet music: filled in by abcjs, with an invisible button on top of each bar -->
	<div class="score bg-white text-black rounded-lg border border-base-300 shadow-sm p-1 min-h-40">
		<div class="relative">
			<div bind:this={scoreEl} class="sheet"></div>
			{#each drawnBars as b, i (i)}
				<button
					type="button"
					class="bar absolute cursor-pointer rounded {b.bar === startBar ? 'chosen' : ''}"
					style="left: {b.left}%; top: {b.top}%; width: {b.width}%; height: {b.height}%"
					aria-label="Start from bar {b.bar}"
					aria-pressed={b.bar === startBar}
					onclick={() => chooseBar(b.bar)}
				></button>
			{/each}
		</div>
	</div>

	<!-- Keys -->
	<p class="text-sm font-semibold text-base-content/60 mt-6 mb-1">Key</p>
	<div class="grid grid-cols-6 gap-2">
		{#each labels as label, k (k)}
			<button
				type="button"
				class="btn px-0 {k === shownKey ? 'btn-primary' : 'bg-base-100'}"
				aria-pressed={k === shownKey}
				onclick={() => chooseKey(k)}>{label}</button
			>
		{/each}
	</div>

	<!-- Speed and feel: saved when a slider is released. A guest can still change them, but
	     only for the moment, so nothing is submitted (and no "no permission" message shown). -->
	<form
		method="POST"
		action="?/saveSettings"
		use:enhance={() =>
			({ update }) =>
				update({ reset: false })}
		onchange={(e) => {
			if (data.user?.isAdmin) e.currentTarget.requestSubmit();
		}}
		class="grid sm:grid-cols-2 gap-4 mt-6"
	>
		<input type="hidden" name="id" value={riff.id} />
		<label class="flex items-center gap-3">
			<span class="w-14">Tempo</span>
			<input
				type="range"
				name="tempo"
				class="range range-primary flex-1 min-w-0"
				min="40"
				max="240"
				bind:value={tempo}
			/>
			<span class="w-10 text-right font-semibold tabular-nums">{tempo}</span>
		</label>
		<label class="flex items-center gap-3">
			<span class="w-14">Swing</span>
			<input
				type="range"
				name="swing"
				class="range range-primary flex-1 min-w-0"
				min="50"
				max="70"
				bind:value={swing}
			/>
			<span class="w-16 text-right font-semibold tabular-nums"
				>{swing === 50 ? 'straight' : `${swing}%`}</span
			>
		</label>
	</form>
	<div class="flex flex-wrap gap-x-6 gap-y-1 mt-4">
		<label class="flex items-center gap-2 py-2"
			><input type="checkbox" class="checkbox" bind:checked={right} />
			{isLeadSheet ? 'Melody' : 'Right hand'}</label
		>
		<label class="flex items-center gap-2 py-2"
			><input type="checkbox" class="checkbox" bind:checked={left} />
			{isLeadSheet ? 'Chords' : 'Left hand'}</label
		>
		<label class="flex items-center gap-2 py-2"
			><input type="checkbox" class="checkbox" bind:checked={hihat} /> Hi-hat on 2 &amp; 4</label
		>
		<label class="flex items-center gap-2 py-2"
			><input type="checkbox" class="checkbox" bind:checked={countIn} /> Count-in</label
		>
	</div>

	<!-- Comparing with the original -->
	<div class="flex flex-wrap items-center justify-between gap-3 mt-6 pt-4 border-t border-base-300">
		<form
			method="POST"
			action="?/setChecked"
			use:enhance={() => {
				return async ({ result, update }) => {
					blockedByGuestGuard(result);
					// reset: false — a native form reset would visibly flip the checkbox back.
					await update({ reset: false });
				};
			}}
		>
			<input type="hidden" name="id" value={riff.id} />
			<!-- Re-created after each server refresh, so a rejected (guest) tick snaps back. -->
			{#key data.riffs}
				<label class="flex items-center gap-2 py-2">
					<input
						type="checkbox"
						name="checked"
						class="checkbox"
						checked={riff.checked}
						onchange={(e) => e.currentTarget.form?.requestSubmit()}
					/>
					Checked against the original
				</label>
			{/key}
		</form>
	</div>
</main>

<style>
	/* Each line of music: tells the browser that changes inside it can't affect the rest. */
	.sheet > :global(div) {
		contain: content;
	}
	/* abcjs draws staff lines less than a pixel thick, so without this some disappear. */
	.score :global(svg .abcjs-staff path) {
		stroke: #555;
		stroke-width: 0.5;
	}
	/* The bar to start from. Touch screens keep showing :hover after a tap, so it's only used
	   where there is a real mouse. */
	.bar.chosen {
		background: rgb(217 119 6 / 0.18);
		box-shadow: inset 3px 0 #d97706;
	}
	@media (hover: hover) {
		.bar:not(.chosen):hover {
			background: rgb(217 119 6 / 0.08);
		}
	}
</style>

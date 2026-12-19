<!--
  Small video camera icon, used in the piece list to show that a piece has a video that
  opens in VLC. Same size and line style as PlayableIcon, so they look right side by side.
-->
<script lang="ts">
	let { title = 'Has video' }: { title?: string } = $props();
</script>

<svg
	viewBox="0 0 24 24"
	class="inline-block h-5 w-5 align-[-0.2em]"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	role="img"
	aria-label={title}
>
	<title>{title}</title>
	<rect x="2" y="6" width="13" height="12" rx="2" fill="currentColor" />
	<path d="m15 11 6-4v10l-6-4" />
</svg>

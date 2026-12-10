<!--
  Small speaker icon, used in lists to show that something contains playable riffs.
-->
<script lang="ts">
	let { title = 'Has playable riffs' }: { title?: string } = $props();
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
	<path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
	<path d="M15 9a4 4 0 0 1 0 6" />
	<path d="M18 6a8 8 0 0 1 0 12" />
</svg>

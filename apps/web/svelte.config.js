import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// `vitePreprocess` 让 `<script lang="ts">` 走 Vite 的 TS 管线，不需要额外依赖
export default {
  preprocess: vitePreprocess(),
};

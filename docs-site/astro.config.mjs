import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
	site: 'https://mail-cat.crazylinux.it',
	trailingSlash: 'always',
	// true keeps the space where a sentence breaks the line before a link; the
	// default drops it.
	compressHTML: true,
	vite: { plugins: [tailwindcss()] },
});

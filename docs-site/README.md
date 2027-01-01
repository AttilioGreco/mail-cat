# Mail Cat website

The site of Mail Cat, live at <https://mail-cat.crazylinux.it>. Astro and Tailwind, static,
on GitHub Pages.

```sh
npm ci
npm run dev             # local server
npm run build           # static site in dist/
npm run preview         # serve dist/
npm run update-release  # fetch the latest release version and screenshots
```

## Releases and screenshots

The version number lives only in `src/data/release.json`. `update-release` reads the latest
GitHub release and downloads its `screenshot-*.png` assets into `src/assets/screenshots/`;
when it cannot, it keeps the committed files. The workflow runs it before every
build. The Open Graph image, `public/og.png`, is committed and does not
update by itself.

## Deploy

`.github/workflows/site.yml` publishes on every push to `main` that touches this folder, and
after each release. The domain is set in the repository settings, Pages.

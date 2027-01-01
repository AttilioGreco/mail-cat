// Brings src/data/release.json and the screenshots up to date with the latest
// GitHub release of Mail Cat. On any problem it keeps the committed files and
// exits 0: a deploy must not fail because GitHub is unreachable.
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const releaseFile = new URL('src/data/release.json', root);
const shotsDir = new URL('src/assets/screenshots/', root);
// Shown on the page of the run, which stays green.
const warning = process.env.GITHUB_ACTIONS ? '::warning::' : '';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function get(url, accept, headers = {}) {
	const res = await fetch(url, {
		headers: { accept, 'user-agent': 'mail-cat-website', ...headers },
		signal: AbortSignal.timeout(60_000),
	});
	if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
	return res;
}

// A complete PNG: signature at the start, IEND chunk at the end.
const isPng = (b) => b.subarray(0, 8).equals(PNG) && b.subarray(-8, -4).toString() === 'IEND';

try {
	const api = 'https://api.github.com/repos/AttilioGreco/mail-cat/releases/latest';
	// Anonymous calls share a small quota per address, often used up on CI runners.
	const token = process.env.GITHUB_TOKEN;
	const auth = token ? { authorization: `Bearer ${token}` } : {};
	const release = await (await get(api, 'application/vnd.github+json', auth)).json();

	const version = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1];
	const date = String(release.published_at).slice(0, 10);
	if (!version || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
		throw new Error(`unexpected release ${release.tag_name} (${release.published_at})`);
	}

	// The download links are built from the version (src/data/downloads.ts):
	// do not move to a release that lacks one of those files.
	const names = new Set(release.assets.map((a) => a.name));
	const missing = [
		`mail-cat_${version}_amd64.AppImage`,
		`mail-cat_${version}_amd64.deb`,
		`mail-cat-${version}-1.x86_64.rpm`,
		`mail-cat_${version}_x64-setup.exe`,
		`mail-cat_${version}_aarch64.dmg`,
	].filter((n) => !names.has(n));
	if (missing.length) throw new Error(`release ${version} lacks ${missing.join(', ')}`);

	const before = JSON.parse(await readFile(releaseFile, 'utf8'));
	await writeFile(releaseFile, `${JSON.stringify({ version, date }, null, 2)}\n`);
	console.log(`release: ${before.version} -> ${version} (${date})`);

	const shots = release.assets.filter((a) => /^screenshot-[a-z0-9-]+\.png$/.test(a.name));
	if (!shots.length) console.log('no screenshot-*.png in this release: keeping the committed ones');
	for (const shot of shots) {
		try {
			const res = await get(shot.browser_download_url, 'application/octet-stream');
			const body = Buffer.from(await res.arrayBuffer());
			if (!isPng(body)) throw new Error('not a complete PNG');
			await writeFile(new URL(shot.name, shotsDir), body);
			console.log(`screenshot: ${shot.name}`);
		} catch (error) {
			console.log(`${warning}screenshot ${shot.name} skipped, keeping the committed one: ${error.message}`);
		}
	}
} catch (error) {
	console.log(`${warning}release not updated, keeping the committed files: ${error.message}`);
}

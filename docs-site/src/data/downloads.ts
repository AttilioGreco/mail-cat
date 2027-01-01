// Everything that depends on the version number, built from release.json.
import release from './release.json';

const { version, date } = release;

export const repo = 'https://github.com/AttilioGreco/mail-cat';
export const releasesUrl = `${repo}/releases/latest`;
export { version, date };

const file = (name: string) => ({ name, url: `${repo}/releases/download/v${version}/${name}` });

export const downloads = {
	appimage: file(`mail-cat_${version}_amd64.AppImage`),
	deb: file(`mail-cat_${version}_amd64.deb`),
	rpm: file(`mail-cat-${version}-1.x86_64.rpm`),
	windows: file(`mail-cat_${version}_x64-setup.exe`),
	macos: file(`mail-cat_${version}_aarch64.dmg`),
};

// ponytail: notes tied to 0.3.0 (known Windows crash, screenshots ahead of the
// release) vanish by themselves at the next version; delete them after it ships.
export const is030 = version === '0.3.0';

import { Capacitor, registerPlugin } from '@capacitor/core';

const RELEASES = 'https://api.github.com/repos/don007shfx/CirrusWeather/releases/latest';

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface LatestRelease {
  tag_name: string;
  assets?: ReleaseAsset[];
}

interface CirrusUpdatePlugin {
  installApk(options: { url: string }): Promise<{ status: 'installer' | 'permission' }>;
}

const CirrusUpdate = registerPlugin<CirrusUpdatePlugin>('CirrusUpdate');

export function isAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/** Positive when a is newer than b. Versions are dotted numbers, with an optional leading v. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((part) => parseInt(part, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((part) => parseInt(part, 10) || 0);
  const count = Math.max(pa.length, pb.length);
  for (let i = 0; i < count; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function pickApk(release: LatestRelease, version: string): ReleaseAsset | undefined {
  const assets = (release.assets || []).filter((asset) => asset.name.toLowerCase().endsWith('.apk'));
  const exact = `cirrusweather-${version}.apk`;
  return assets.find((asset) => asset.name === exact) || assets[0];
}

/**
 * Check GitHub's latest release. On a newer APK, download it and open Android's installer.
 * Android still asks the person to tap Install. The first time, they must allow this app to install apps.
 */
export async function runAppUpdate(currentVersion: string): Promise<string> {
  const response = await fetch(RELEASES, {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CirrusWeather' },
  });
  if (!response.ok) throw new Error('Could not reach GitHub.');
  const release = (await response.json()) as LatestRelease;
  const version = (release.tag_name || '').replace(/^v/i, '');
  if (!version) throw new Error('GitHub did not name a version.');
  if (compareVersions(version, currentVersion) <= 0) return "You're on the latest version.";
  const asset = pickApk(release, version);
  if (!asset?.browser_download_url) throw new Error('The latest release has no APK.');
  const result = await CirrusUpdate.installApk({ url: asset.browser_download_url });
  if (result.status === 'permission') return 'Allow this app to install apps, then tap Update again.';
  return `Downloaded ${version}. Tap Install on the Android screen. Your settings stay.`;
}

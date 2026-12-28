/**
 * Generates Cirrus launcher icons and splash screens for the Android project.
 * Run after `npx cap add android`:  node scripts/make-android-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const RES = path.resolve('android/app/src/main/res');

const ICON_SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const FOREGROUND_SIZES = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };

const SPLASH_TARGETS = {
  'drawable/splash.png': [480, 320],
  'drawable-land-mdpi/splash.png': [480, 320],
  'drawable-land-hdpi/splash.png': [800, 480],
  'drawable-land-xhdpi/splash.png': [1280, 720],
  'drawable-land-xxhdpi/splash.png': [1600, 960],
  'drawable-land-xxxhdpi/splash.png': [1920, 1280],
  'drawable-port-mdpi/splash.png': [320, 480],
  'drawable-port-hdpi/splash.png': [480, 800],
  'drawable-port-xhdpi/splash.png': [720, 1280],
  'drawable-port-xxhdpi/splash.png': [960, 1600],
  'drawable-port-xxxhdpi/splash.png': [1280, 1920],
};

/** Brand mark drawn in a 1024 x 1024 box. */
function brandMark(scale = 1) {
  const inner = `
    <g transform="translate(512 512) scale(${scale}) translate(-512 -512)">
      <circle cx="700" cy="338" r="140" fill="url(#sun)"/>
      <circle cx="700" cy="338" r="214" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="4"/>
      <circle cx="700" cy="338" r="282" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="4"/>
      <g fill="none" stroke="#F7FAFF" stroke-width="54" stroke-linecap="round" stroke-linejoin="round">
        <path d="M186 405 H470 a92 92 0 1 0 -84 -130"/>
        <path d="M156 552 H648 a108 108 0 1 1 -98 154"/>
        <path d="M268 700 H445 a84 84 0 1 1 -77 116"/>
      </g>
    </g>`;
  return {
    defs: `
      <defs>
        <radialGradient id="glow" cx="0.74" cy="0.22" r="0.62">
          <stop offset="0" stop-color="rgba(255,185,105,0.48)"/>
          <stop offset="0.55" stop-color="rgba(255,185,105,0.12)"/>
          <stop offset="1" stop-color="rgba(255,185,105,0)"/>
        </radialGradient>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#214B78"/>
          <stop offset="0.52" stop-color="#102946"/>
          <stop offset="1" stop-color="#071425"/>
        </linearGradient>
        <linearGradient id="sun" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#FFE9BC"/>
          <stop offset="0.5" stop-color="#FFC570"/>
          <stop offset="1" stop-color="#FF9452"/>
        </linearGradient>
      </defs>`,
    inner,
  };
}

function fullIconSvg(round) {
  const { defs, inner } = brandMark(0.92);
  const shape = round
    ? '<circle cx="512" cy="512" r="512" fill="url(#bg)"/>'
    : '<rect width="1024" height="1024" rx="228" fill="url(#bg)"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    ${defs}
    ${shape}
    <rect width="1024" height="1024" rx="${round ? 512 : 228}" fill="url(#glow)"/>
    ${inner}
  </svg>`;
}

function foregroundSvg() {
  const { defs, inner } = brandMark(0.6);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    ${defs}
    ${inner}
  </svg>`;
}

function splashSvg(width, height) {
  const min = Math.min(width, height);
  const iconSize = min * 0.34;
  const iconX = (width - iconSize) / 2;
  const iconY = height * 0.5 - iconSize * 0.58;
  const barW = iconSize * 1.15;
  const barH = Math.max(3, min * 0.008);
  const barY = iconY + iconSize + min * 0.085;
  const { defs, inner } = brandMark(0.92);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    ${defs}
    <rect width="${width}" height="${height}" fill="#070D18"/>
    <rect width="${width}" height="${height}" fill="url(#glow)" opacity="0.55"/>
    <g transform="translate(${iconX} ${iconY}) scale(${iconSize / 1024})">
      <rect width="1024" height="1024" rx="260" fill="url(#bg)"/>
      <rect width="1024" height="1024" rx="260" fill="url(#glow)"/>
      ${inner}
    </g>
    <rect x="${(width - barW) / 2}" y="${barY}" width="${barW}" height="${barH}" rx="${barH / 2}" fill="#FFC56E"/>
    <rect x="${(width - barW * 0.55) / 2}" y="${barY + barH * 3.4}" width="${barW * 0.55}" height="${barH}" rx="${barH / 2}" fill="rgba(245,248,252,0.22)"/>
  </svg>`;
}

async function main() {
  if (!fs.existsSync(RES)) {
    throw new Error('Android project not found. Run `npx cap add android` first.');
  }

  // Full-colour legacy launcher icons.
  for (const [density, size] of Object.entries(ICON_SIZES)) {
    const dir = path.join(RES, `mipmap-${density}`);
    fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(fullIconSvg(false))).resize(size, size).png().toFile(path.join(dir, 'ic_launcher.png'));
    await sharp(Buffer.from(fullIconSvg(true))).resize(size, size).png().toFile(path.join(dir, 'ic_launcher_round.png'));
  }

  // Adaptive-icon foreground layers (transparent, art kept inside the safe zone).
  for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
    const dir = path.join(RES, `mipmap-${density}`);
    fs.mkdirSync(dir, { recursive: true });
    await sharp(Buffer.from(foregroundSvg())).resize(size, size).png().toFile(path.join(dir, 'ic_launcher_foreground.png'));
  }

  // Splash screens.
  for (const [relative, [width, height]] of Object.entries(SPLASH_TARGETS)) {
    const target = path.join(RES, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await sharp(Buffer.from(splashSvg(width, height))).png().toFile(target);
  }

  // Android 12+ splash background + adaptive-icon background colour.
  fs.writeFileSync(
    path.join(RES, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#102946</color>
</resources>
`,
  );

  console.log('Generated Cirrus launcher icons and splash screens.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

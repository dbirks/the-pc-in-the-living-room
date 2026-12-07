/**
 * Generate the PWA icons in public/icons/ — Twinkle, our star, on cream.
 *
 * The SVG below is a static, explicitly-coloured copy of the happy-mood Twinkle
 * from src/ui/Twinkle.tsx (the geometry constants are duplicated there; keep
 * the two in step when the mascot changes). We screenshot it with Playwright's
 * Chromium rather than adding an image dependency: the binary is already
 * installed for the tests and a vector→raster path is all we need.
 *
 * Colours from docs/design.md: cream #FFF7E8 background, star fill --sun
 * #F6C343, star stroke #D69E2E, ink #1F2933.
 *
 * Run: node scripts/make-icons.mjs   (from the repo root)
 */
/* global process, console */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const CREAM = '#FFF7E8';
const STAR_FILL = '#F6C343';
const STAR_STROKE = '#D69E2E';
const INK = '#1F2933';

// Same math as starPoints() in src/ui/Twinkle.tsx (viewBox 0 0 100 100).
function starPoints(outer = 45, inner = 24) {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = ((-90 + i * 36) * Math.PI) / 180;
    pts.push(`${(50 + r * Math.cos(angle)).toFixed(2)} ${(50 + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

/**
 * Twinkle on a full-bleed cream square; the star takes `starSize` of the
 * canvas (its bounding box — the polygon spans the viewBox at 90/100, so
 * 0.8 here means ~0.72 of the side). The maskable variant shrinks it into the
 * safe zone: Chromium masks to a circle of 0.8·side, some launchers crop to a
 * square of ~0.66·side, so the star must fit the smaller of those.
 */
function pageHtml(starSize) {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">',
    `<polygon points="${starPoints()}" fill="${STAR_FILL}" stroke="${STAR_STROKE}" stroke-width="6" stroke-linejoin="round"/>`,
    `<ellipse cx="40" cy="42" rx="4" ry="5.6" fill="${INK}"/>`,
    `<ellipse cx="60" cy="42" rx="4" ry="5.6" fill="${INK}"/>`,
    `<path d="M36 56 Q50 70 64 56" fill="none" stroke="${INK}" stroke-width="4.5" stroke-linecap="round"/>`,
    '</svg>',
  ].join('');
  return `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:100%;height:100%;background:${CREAM}}
    .box{width:100%;height:100%;display:flex;align-items:center;justify-content:center}
    .box svg{width:${starSize * 100}%;height:${starSize * 100}%;display:block}
  </style><div class="box">${svg}</div>`;
}

const targets = [
  { file: 'icon-192.png', size: 192, star: 0.9 },
  { file: 'icon-512.png', size: 512, star: 0.9 },
  { file: 'icon-maskable-512.png', size: 512, star: 0.7 },
];

const dir = join(tmpdir(), `twinkle-icons-${process.pid}`);
mkdirSync(dir, { recursive: true });

const browser = await chromium.launch();
try {
  for (const target of targets) {
    const file = join(dir, `${target.file}.html`);
    writeFileSync(file, pageHtml(target.star));
    const page = await browser.newPage({ viewport: { width: target.size, height: target.size } });
    await page.goto(`file://${file}`);
    const shot = await page.screenshot({ clip: { x: 0, y: 0, width: target.size, height: target.size } });
    writeFileSync(join('public/icons', target.file), shot);
    console.log(`wrote public/icons/${target.file} (${target.size}px, star box ${target.star})`);
    await page.close();
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}

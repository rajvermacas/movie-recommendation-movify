// Parity check: TS port (web/src/themes) vs lab JS (mockup/theme-engine.js + theme-vibes.js)
// for >=20 inputs. Run: node web/scripts/check-themes.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const labVibes = require('../../mockup/theme-vibes.js');
const lab = require('../../mockup/theme-engine.js');
globalThis.ThemeVibes = labVibes;
const { themeFor } = await import('../src/themes/engine.ts');

const inputs = [
  { genreIds: [80, 18], mood: { brightness: 0.25, warmth: 0.35, tension: 0.8, energy: 0.5, wonder: 0.4 } },
  { genreIds: [53, 9648], mood: { brightness: 0.3, warmth: 0.4, tension: 0.85, energy: 0.6, wonder: 0.6 } },
  { genreIds: [10749, 18], mood: { brightness: 0.7, warmth: 0.7, tension: 0.3, energy: 0.4, wonder: 0.6 } },
  { genreIds: [878, 18], mood: { brightness: 0.2, warmth: 0.4, tension: 0.5, energy: 0.6, wonder: 0.95 } },
  { genreIds: [28, 12], mood: { brightness: 0.6, warmth: 0.6, tension: 0.5, energy: 0.9, wonder: 0.7 } },
  { genreIds: [35], mood: { brightness: 0.85, warmth: 0.6, tension: 0.15, energy: 0.8, wonder: 0.4 } },
  { genreIds: [27, 53], mood: { brightness: 0.15, warmth: 0.3, tension: 0.95, energy: 0.7, wonder: 0.3 } },
  { genreIds: [14, 10749], mood: { brightness: 0.6, warmth: 0.6, tension: 0.3, energy: 0.5, wonder: 0.85 } },
  { genreIds: [], mood: {} },
  { genreIds: [18, 10402], mood: { brightness: 0.45, warmth: 0.65, tension: 0.4, energy: 0.4, wonder: 0.5 } },
  { vibes: [{ id: 'mystery', strength: 1 }], genreIds: [9648, 53], mood: { brightness: 0.25, warmth: 0.4, tension: 0.8, energy: 0.5, wonder: 0.5 } },
  { vibes: [{ id: 'romantic', strength: 1 }], genreIds: [10749, 18], mood: { brightness: 0.75, warmth: 0.7, tension: 0.25, energy: 0.45, wonder: 0.7 } },
  { vibes: [{ id: 'mind-bending', strength: 1 }, { id: 'psychological', strength: 0.6 }], genreIds: [878, 9648], mood: { brightness: 0.25, warmth: 0.35, tension: 0.7, energy: 0.85, wonder: 0.9 } },
  { vibes: [{ id: 'wild', strength: 1 }], genreIds: [37, 18], mood: { brightness: 0.55, warmth: 0.8, tension: 0.5, energy: 0.8, wonder: 0.5 } },
  { vibes: [{ id: 'neon-noir', strength: 1 }], genreIds: [80, 53], mood: { brightness: 0.18, warmth: 0.35, tension: 0.85, energy: 0.9, wonder: 0.55 } },
  { vibes: [{ id: 'cyberpunk', strength: 1 }], genreIds: [878, 28], mood: { brightness: 0.25, warmth: 0.4, tension: 0.7, energy: 1, wonder: 0.9 } },
  { vibes: [{ id: 'feel-good', strength: 1 }], genreIds: [35, 10751], mood: { brightness: 0.85, warmth: 0.75, tension: 0.1, energy: 0.85, wonder: 0.5 } },
  { vibes: [{ id: 'slasher', strength: 1 }], genreIds: [27], mood: { brightness: 0.17, warmth: 0.3, tension: 0.95, energy: 1, wonder: 0.4 } },
  { vibes: [{ id: 'epic', strength: 1 }, { id: 'nostalgic', strength: 0.5 }], genreIds: [12, 36], mood: { brightness: 0.22, warmth: 0.6, tension: 0.55, energy: 0.6, wonder: 0.8 } },
  { vibes: [{ id: 'tearjerker', strength: 1 }], genreIds: [18, 10749], mood: { brightness: 0.6, warmth: 0.55, tension: 0.45, energy: 0.45, wonder: 0.5 } },
  { vibes: [{ id: 'space', strength: 1 }], genreIds: [878], mood: { brightness: 0.19, warmth: 0.45, tension: 0.5, energy: 0.45, wonder: 0.95 } },
  { vibes: [{ id: 'organized-crime', strength: 1 }], genreIds: [80, 18], mood: { brightness: 0.22, warmth: 0.45, tension: 0.7, energy: 0.38, wonder: 0.3 } },
  { genreIds: [878, 28], posterColors: ['#22c55e', '#14532d'], mood: { brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 } },
  { genreIds: [16, 10751], strength: 'bold', mood: { brightness: 0.8, warmth: 0.6, tension: 0.2, energy: 0.9, wonder: 0.8 } },
];

const COLOR_KEYS = ['bg1','bg2','bg3','glass','glassStrong','line','ink','muted','faint','accent','accentText','onAccent','accent2','blobA','blobB','blobC','glow','particle','chip','chipInk'];
const NUM_KEYS = ['blobSpeed','blobAmp','particleCount','vignette','grain','glowI','patternIntensity','drift'];
let failures = 0;
let checked = 0;
inputs.forEach((inp, idx) => {
  const a = lab.themeFor(inp);
  const b = themeFor(structuredClone(inp));
  const isOrg = inp.vibes?.[0]?.id === 'organized-crime';
  const diffs = [];
  for (const k of COLOR_KEYS) {
    if (a[k] !== b[k]) {
      if (isOrg && (k === 'blobA' || k === 'blobB')) continue; // intentional spec-5 override
      diffs.push(`${k}: lab=${a[k]} port=${b[k]}`);
    }
  }
  for (const k of NUM_KEYS) if (Math.abs(a[k] - b[k]) > 1e-9) diffs.push(`${k}: lab=${a[k]} port=${b[k]}`);
  for (const k of ['signature','vibe','effect','blobScale','mood','look','isLight','duotone']) if (a[k] !== b[k]) diffs.push(`${k}: lab=${a[k]} port=${b[k]}`);
  checked++;
  if (diffs.length) { failures++; console.log(`FAIL #${idx} ${JSON.stringify(inp.vibes || inp.genreIds)}\n  ${diffs.join('\n  ')}`); }
  else console.log(`ok #${idx}${isOrg ? ' (blobA/blobB intentional burgundy/gold override)' : ''} vibe=${b.vibe} effect=${b.effect} isLight=${b.isLight} bg1=${b.bg1} blobA=${b.blobA}`);
});
// spec-shaped entry point sanity
const s = themeFor({ vibe: { lead: 'revenge', supporting: [{ id: 'slow-burn', strength: 0.5 }], mood: { brightness: 0.2, warmth: 0.4, tension: 0.9, energy: 0.7, wonder: 0.3 } }, genreIds: [28, 80] });
console.log('spec-entry revenge:', s.effect, s.bg1, s.blobA, s.blobB);
const rel = themeFor({ vibe: { lead: 'prison', supporting: [], mood: { brightness: 0.3, warmth: 0.4, tension: 0.8, energy: 0.4, wonder: 0.3 } }, genreIds: [18, 80] });
console.log('relative prison->', rel.vibe, rel.effect);
console.log(`\n${checked} inputs checked, ${failures} failing`);
process.exit(failures ? 1 : 0);

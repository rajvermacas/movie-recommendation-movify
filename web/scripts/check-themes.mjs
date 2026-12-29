// Genre-hue rule checks (replaces the old mockup parity comparison: the
// genre now decides the hue family, so the lab output rightly differs).
// Run: node web/scripts/check-themes.mjs
// Checks: hue family per genre (sRGB), crime/mystery/murder red for all lead
// vibes, the light-family exception, horror precedence, genre-less
// crime-family vibes red, text contrast >= 4.5 for every vibe x genre pair,
// light/dark preserved, and the era layer keeping a red film red.
import { themeFor, GENRES } from '../src/themes/engine.ts';
import { VIBES } from '../src/themes/vibes.ts';
import { withEra } from '../src/themes/era.ts';
import { compositeRgb, contrastOfRgb, cssAlpha, cssRgb255, hexToOklch } from '../src/themes/color.ts';

let failures = 0;
let checks = 0;
function check(ok, label, detail = '') {
  checks++;
  if (!ok) { failures++; console.log(`FAIL ${label} ${detail}`); }
}
function srgbHue(css) {
  const [r255, g255, b255] = cssRgb255(css);
  const r = r255 / 255, g = g255 / 255, b = b255 / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
const inRanges = (h, ranges) => ranges.some(([lo, hi]) => h >= lo && h <= hi);
const RED = [[330, 360], [0, 22]];
const RED_BLOB = [[322, 360], [0, 32]];

const DARK = { brightness: 0.3, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 };
const LIGHT = { brightness: 0.82, warmth: 0.5, tension: 0.2, energy: 0.5, wonder: 0.5 };

// --- 1. Hue family per genre (single genre, no vibe) ---
const FAMILY_RANGES = {
  crime: RED, mystery: RED, thriller: [[302, 342]], horror: [[72, 165]],
  romance: [[318, 360], [0, 10]], comedy: [[18, 75]], family: [[18, 80]],
  animation: [[120, 180], [265, 325]], scifi: [[165, 215]], fantasy: [[240, 295]],
  action: [[345, 360], [0, 38]], adventure: [[95, 170]], war: [[45, 140]],
  western: [[340, 360], [0, 32]], history: [[32, 165]], drama: [[228, 288]],
  music: [[280, 325]], documentary: [[195, 255]],
};
const LIGHT_ONLY = new Set(['comedy', 'family']); // defined as light families
for (const [idStr, g] of Object.entries(GENRES)) {
  const id = Number(idStr);
  const ranges = FAMILY_RANGES[g.fam];
  const moods = LIGHT_ONLY.has(g.fam) ? [['light', LIGHT]] : [['dark', DARK], ['light', LIGHT]];
  for (const [label, mood] of moods) {
    const t = themeFor({ genreIds: [id], mood });
    check(inRanges(srgbHue(t.bg1), ranges), `${g.name} (${label}) bg1 hue`, `hue=${srgbHue(t.bg1).toFixed(0)} bg1=${t.bg1}`);
    check(inRanges(srgbHue(t.blobA), ranges), `${g.name} (${label}) blobA hue`, `hue=${srgbHue(t.blobA).toFixed(0)} blobA=${t.blobA}`);
    if (g.fam === 'documentary') {
      check(hexToOklch(t.bg1).c < 0.075, `${g.name} (${label}) neutral slate chroma`, `c=${hexToOklch(t.bg1).c.toFixed(3)}`);
    }
    if (g.fam === 'war') {
      check(inRanges(srgbHue(t.bg2), [[180, 265]]), `War (${label}) steel partner bg2 hue`, `hue=${srgbHue(t.bg2).toFixed(0)} bg2=${t.bg2}`);
    }
  }
}
// Action clearly more vivid than Crime at the same mood.
{
  const a = themeFor({ genreIds: [28], mood: DARK });
  const c = themeFor({ genreIds: [80], mood: DARK });
  check(hexToOklch(a.bg1).c > hexToOklch(c.bg1).c + 0.02, 'Action more vivid than Crime (bg1 chroma)',
    `action=${hexToOklch(a.bg1).c.toFixed(3)} crime=${hexToOklch(c.bg1).c.toFixed(3)}`);
  check(hexToOklch(a.blobA).c > hexToOklch(c.blobA).c + 0.02, 'Action more vivid than Crime (blobA chroma)',
    `action=${hexToOklch(a.blobA).c.toFixed(3)} crime=${hexToOklch(c.blobA).c.toFixed(3)}`);
}

// --- 2. Crime/Mystery/Murder red for ALL lead vibes ---
const CRIME_GENRE_SETS = [[80], [9648], [80, 9648], [53, 9648], [80, 18], [18, 9648], [80, 27], [80, 53, 18]];
const ALL_LEADS = [...Object.keys(VIBES), 'serial-killer', 'spy', 'cat-and-mouse'];
for (const lead of ALL_LEADS) {
  for (const gs of CRIME_GENRE_SETS) {
    const t = themeFor({ vibe: { lead, supporting: [], mood: DARK }, genreIds: gs, mood: DARK });
    check(inRanges(srgbHue(t.bg1), RED), `red bg1 lead=${lead} genres=${gs}`, `hue=${srgbHue(t.bg1).toFixed(0)} bg1=${t.bg1}`);
    check(inRanges(srgbHue(t.blobA), RED_BLOB), `red blobA lead=${lead} genres=${gs}`, `hue=${srgbHue(t.blobA).toFixed(0)} blobA=${t.blobA}`);
  }
}

// --- 3. Horror precedence over Mystery (unless crime-family lead vibe) ---
for (const lead of ['slasher', 'folk-horror', 'supernatural', 'epic']) {
  const t = themeFor({ vibe: { lead, supporting: [], mood: DARK }, genreIds: [27, 9648], mood: DARK });
  check(inRanges(srgbHue(t.bg1), [[72, 165]]), `horror beats mystery lead=${lead}`, `hue=${srgbHue(t.bg1).toFixed(0)}`);
}
for (const lead of ['mystery', 'crime', 'serial-killer', 'organized-crime']) {
  const t = themeFor({ vibe: { lead, supporting: [], mood: DARK }, genreIds: [27, 9648], mood: DARK });
  check(inRanges(srgbHue(t.bg1), RED), `crime vibe beats horror lead=${lead}`, `hue=${srgbHue(t.bg1).toFixed(0)}`);
}

// --- 4. Light-family exception ---
for (const lead of ['feel-good', 'whimsical', 'romantic']) {
  const t = themeFor({ vibe: { lead, supporting: [], mood: DARK }, genreIds: [16, 9648], mood: DARK });
  check(!inRanges(srgbHue(t.bg1), RED), `light exception anim+mystery lead=${lead} not red`, `hue=${srgbHue(t.bg1).toFixed(0)}`);
}
for (const lead of ['feel-good', 'whimsical']) {
  const t = themeFor({ vibe: { lead, supporting: [], mood: DARK }, genreIds: [35, 80], mood: DARK });
  check(!inRanges(srgbHue(t.bg1), RED), `light exception comedy+crime lead=${lead} not red`, `hue=${srgbHue(t.bg1).toFixed(0)}`);
}
{
  const t = themeFor({ vibe: { lead: 'mystery', supporting: [], mood: DARK }, genreIds: [16, 9648], mood: DARK });
  check(inRanges(srgbHue(t.bg1), RED), 'anim+mystery with mystery lead is red', `hue=${srgbHue(t.bg1).toFixed(0)}`);
}

// --- 5. Crime-family lead vibes red with no genres; others keep their hue ---
for (const lead of ['mystery', 'crime', 'organized-crime', 'serial-killer', 'spy', 'cat-and-mouse', 'heist', 'neon-noir']) {
  const t = themeFor({ vibe: { lead, supporting: [] } });
  check(inRanges(srgbHue(t.bg1), RED), `genre-less crime vibe red lead=${lead}`, `hue=${srgbHue(t.bg1).toFixed(0)} bg1=${t.bg1}`);
}
for (const lead of ['space', 'mind-bending']) {
  const t = themeFor({ vibe: { lead, supporting: [] } });
  check(!inRanges(srgbHue(t.bg1), RED), `genre-less non-crime vibe keeps hue lead=${lead}`, `hue=${srgbHue(t.bg1).toFixed(0)}`);
}

// --- 6. Text contrast >= 4.5 for every vibe x genre pair ---
{
  let worst = Infinity;
  let worstLabel = '';
  const effBg = (t) => compositeRgb(cssRgb255(t.glassStrong), cssAlpha(t.glassStrong, 0.9), cssRgb255(t.bg2));
  for (const lead of Object.keys(VIBES)) {
    for (const idStr of Object.keys(GENRES)) {
      const t = themeFor({ vibe: { lead, supporting: [], mood: DARK }, genreIds: [Number(idStr)], mood: DARK });
      const bg = effBg(t);
      const ink = cssRgb255(t.ink);
      const pairs = [
        ['ink', contrastOfRgb(ink, bg)],
        ['muted', contrastOfRgb(compositeRgb(ink, cssAlpha(t.muted, 1), bg), bg)],
        ['accentText', contrastOfRgb(cssRgb255(t.accentText), bg)],
      ];
      for (const [name, c] of pairs) {
        checks++;
        if (c < worst) { worst = c; worstLabel = `${name} lead=${lead} genre=${GENRES[idStr].name}`; }
        if (c < 4.5) { failures++; console.log(`FAIL contrast ${name} lead=${lead} genre=${GENRES[idStr].name} contrast=${c.toFixed(2)}`); }
      }
    }
  }
  console.log(`contrast worst: ${worst.toFixed(2)} (${worstLabel})`);
}

// --- 7. Light stays light, dark stays dark ---
for (const idStr of Object.keys(GENRES)) {
  const id = Number(idStr);
  check(themeFor({ genreIds: [id], mood: LIGHT }).isLight === true, `light mood stays light genre=${GENRES[id].name}`);
  check(themeFor({ genreIds: [id], mood: DARK }).isLight === false, `dark mood stays dark genre=${GENRES[id].name}`);
}
check(themeFor({ vibe: { lead: 'romantic', supporting: [], mood: DARK }, genreIds: [10749], mood: DARK }).isLight === true, 'light vibe band stays light');
check(themeFor({ vibe: { lead: 'crime', supporting: [], mood: LIGHT }, genreIds: [80], mood: LIGHT }).isLight === false, 'dark vibe band stays dark');

// --- 8. Era layer keeps a red film red ---
{
  const base = themeFor({ vibe: { lead: 'serial-killer', supporting: [], mood: DARK }, genreIds: [9648, 80], mood: DARK });
  for (const y of ['1965', '1975', '1985', '1995', '2005', '2015', '2025']) {
    const t = withEra(base, y);
    check(inRanges(srgbHue(t.bg1), [[330, 360], [0, 32]]), `era ${y} keeps red bg1`, `hue=${srgbHue(t.bg1).toFixed(0)} bg1=${t.bg1}`);
    check(inRanges(srgbHue(t.blobA), RED_BLOB), `era ${y} keeps red blobA`, `hue=${srgbHue(t.blobA).toFixed(0)} blobA=${t.blobA}`);
  }
}

// --- 9. Epic: luminous gold + wine accents; Crime/Mystery/Horror still win ---
{
  const GOLD = [[32, 58]];
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
  const epicCases = [
    ['epic page (no genre)', { vibe: { lead: 'epic', supporting: [] } }],
    ['epic+Adventure', { vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [12], mood: DARK }],
    ['epic+Fantasy', { vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [14], mood: DARK }],
    ['epic+Action', { vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [28], mood: DARK }],
    ['epic+Drama', { vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [18], mood: DARK }],
    ['epic+War', { vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [10752], mood: DARK }],
  ];
  for (const [label, inp] of epicCases) {
    const t = themeFor(inp);
    check(inRanges(srgbHue(t.bg1), GOLD), `${label} gold bg1`, `hue=${srgbHue(t.bg1).toFixed(0)} bg1=${t.bg1}`);
    check(inRanges(srgbHue(t.blobA), GOLD), `${label} gold blobA`, `hue=${srgbHue(t.blobA).toFixed(0)} blobA=${t.blobA}`);
    check(hexToOklch(t.bg1).l >= 0.3, `${label} bg1 not near-black`, `l=${hexToOklch(t.bg1).l.toFixed(2)}`);
    check(hexToOklch(t.blobA).l >= 0.55, `${label} blobA luminous`, `l=${hexToOklch(t.blobA).l.toFixed(2)}`);
  }
  const page = themeFor({ vibe: { lead: 'epic', supporting: [] } });
  check(inRanges(srgbHue(page.bg2), [[340, 360], [0, 30]]), 'epic rose-gold partner bg2 (no plum)', `hue=${srgbHue(page.bg2).toFixed(0)} bg2=${page.bg2}`);
  check(inRanges(srgbHue(page.bg3), [[335, 360], [0, 15]]), 'epic wine accent bg3', `hue=${srgbHue(page.bg3).toFixed(0)} bg3=${page.bg3}`);
  const hist = themeFor({ genreIds: [36], mood: DARK });
  const west = themeFor({ genreIds: [37], mood: DARK });
  check(hueDist(srgbHue(page.blobA), srgbHue(hist.blobA)) > 25, 'epic distinct from History', `epic=${srgbHue(page.blobA).toFixed(0)} history=${srgbHue(hist.blobA).toFixed(0)}`);
  check(hueDist(srgbHue(page.blobA), srgbHue(west.blobA)) > 25, 'epic distinct from Western', `epic=${srgbHue(page.blobA).toFixed(0)} western=${srgbHue(west.blobA).toFixed(0)}`);
  for (const [label, gid] of [['epic+Crime', 80], ['epic+Mystery', 9648]]) {
    const t = themeFor({ vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [gid], mood: DARK });
    check(inRanges(srgbHue(t.bg1), RED), `${label} red wins over epic`, `hue=${srgbHue(t.bg1).toFixed(0)}`);
  }
  const horror = themeFor({ vibe: { lead: 'epic', supporting: [], mood: DARK }, genreIds: [27], mood: DARK });
  check(inRanges(srgbHue(horror.bg1), [[65, 140]]), 'epic+Horror horror wins', `hue=${srgbHue(horror.bg1).toFixed(0)}`);
  const eraEpic = withEra(page, '1985');
  check(inRanges(srgbHue(eraEpic.bg1), [[25, 70]]), 'era 80s keeps epic gold bg1', `hue=${srgbHue(eraEpic.bg1).toFixed(0)} bg1=${eraEpic.bg1}`);
}

// --- 10. Crime/mystery reads crimson everywhere: average background hue ---
{
  const hsvSat = (css) => {
    const [r, g, b] = cssRgb255(css).map((v) => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx ? (mx - mn) / mx : 0;
  };
  const avgHue = (hexes) => {
    let x = 0, y = 0;
    for (const h of hexes) { const r = (h * Math.PI) / 180; x += Math.cos(r); y += Math.sin(r); }
    const d = (Math.atan2(y, x) * 180) / Math.PI;
    return d < 0 ? d + 360 : d;
  };
  const MOOD = { brightness: 0.35, warmth: 0.4, tension: 0.7, energy: 0.5, wonder: 0.4 };
  const CRIME_CASES = [
    ['Se7en', { vibe: { lead: 'serial-killer', supporting: [], mood: MOOD }, genreIds: [80, 9648, 53], mood: MOOD }],
    ['The Batman', { vibe: { lead: 'serial-killer', supporting: [], mood: MOOD }, genreIds: [80, 9648, 53], mood: MOOD }],
    ['Knives Out', { vibe: { lead: 'mystery', supporting: [], mood: MOOD }, genreIds: [35, 80, 9648], mood: MOOD }],
    ['The Godfather', { vibe: { lead: 'organized-crime', supporting: [], mood: MOOD }, genreIds: [18, 80], mood: MOOD }],
    ['The Dark Knight', { vibe: { lead: 'crime', supporting: [], mood: MOOD }, genreIds: [28, 80, 18], mood: MOOD }],
  ];
  const bgSat = (t) => (hsvSat(t.bg1) + hsvSat(t.bg2) + hsvSat(t.bg3)) / 3;
  for (const [label, inp] of CRIME_CASES) {
    const t = themeFor(inp);
    const hues = [t.bg1, t.bg2, t.bg3, t.blobA].map(srgbHue);
    const avg = avgHue(hues);
    check(inRanges(avg, [[345, 360], [0, 10]]), `${label} average bg hue crimson`, `avg=${avg.toFixed(1)} hues=${hues.map((h) => h.toFixed(0)).join(',')}`);
    check(bgSat(t) >= 0.45, `${label} background clearly saturated`, `sat=${bgSat(t).toFixed(2)}`);
    for (const y of ['1965', '1975', '1995', '2005', '2025']) {
      const e = withEra(t, y);
      const eh = avgHue([e.bg1, e.bg2, e.bg3, e.blobA].map(srgbHue));
      check(inRanges(eh, [[338, 360], [0, 15]]), `${label} era ${y} average hue crimson`, `avg=${eh.toFixed(1)}`);
      check(bgSat(e) >= 0.4, `${label} era ${y} saturated`, `sat=${bgSat(e).toFixed(2)}`);
    }
  }
}

console.log(`\n${checks} checks, ${failures} failing`);
process.exit(failures ? 1 : 0);

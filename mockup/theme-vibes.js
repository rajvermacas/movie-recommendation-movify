/* Movify vibes — plain data, hand-designed per vibe. Round 3 will add ~30 more;
   identity hues below are spaced so new vibes can land between them.
   Fields: h identity hue, h2 partner hue, a accent hue (OKLCH degrees),
   band [bgLightnessLo,bgHi] the mood vector may move within (never across),
   sat chroma scale, blob [speed, amplitude, scale], effect id (shared set below). */
(function (global) {
  'use strict';
  var EFFECTS = {
    'blinds':    { pattern: 'blinds',    particles: null },
    'fog':       { pattern: 'fog',       particles: 'fog' },
    'sheen':     { pattern: 'sheen',     particles: null },
    'tight':     { pattern: null,        particles: null },   /* tight vignette + squeezed blob */
    'bloom':     { pattern: 'bloom',     particles: null },
    'bokeh':     { pattern: null,        particles: 'bokeh' },
    'streaks':   { pattern: 'streaks',   particles: 'streaks' },
    'hue-cycle': { pattern: null,        particles: null },   /* blob hues slowly slide */
    'burst':     { pattern: 'rays',      particles: 'sparkle' },
    'scan':      { pattern: 'scan-grid', particles: null },
    'rain':      { pattern: null,        particles: 'rain' },
    'soft-rain': { pattern: null,        particles: 'soft-rain' },
    'embers':    { pattern: null,        particles: 'embers' },
    'ash':       { pattern: null,        particles: 'ash' },
    'fireflies': { pattern: null,        particles: 'fireflies' },
    'ripples':   { pattern: 'ripples',   particles: null },
    'columns':   { pattern: 'columns',   particles: null },
    'lamp':      { pattern: 'lamp',      particles: null },
    'prairie':   { pattern: 'horizon',   particles: 'dust' },
    'fold':      { pattern: 'grid-bend', particles: null },
    'godrays':   { pattern: 'godrays',   particles: null },
    'grain':     { pattern: 'paper-grain', particles: null },
    'sparkle':   { pattern: null,        particles: 'sparkle' },
    'dust':      { pattern: null,        particles: 'dust' },
    'stars':     { pattern: null,        particles: 'stars' }
  };
  function V(label, h, h2, a, lo, hi, sat, bs, ba, bsc, effect, blobL) {
    return { label: label, h: h, h2: h2, a: a, band: [lo, hi], sat: sat, blobSpeed: bs, blobAmp: ba, blobScale: bsc, effect: effect, blobL: blobL || null };
  }
  var VIBES = {
    /* the ten the user named, first */
    'mystery':         V('Mystery',          258, 205,  72, .18, .30, .80, .50, .70, .95, 'fog'),
    'crime':           V('Crime',            196, 232, 165, .16, .28, .75, .70, .80, 1.0, 'blinds'),
    'organized-crime': V('Organized crime',  350, 165,  82, .17, .28, 1.05, .38, .55, 1.02, 'lamp', .50),
    'claustrophobic':  V('Claustrophobic',   152, 128, 185, .20, .30, .40, .30, .45, .78, 'tight'),
    'romantic':        V('Romantic',         348,  82, 330, .62, .85, .85, .50, .80, 1.0, 'bloom'),
    'love':            V('Love',              16, 335,  52, .58, .82, 1.05, .85, 1.0, 1.05, 'bokeh'),
    'sexy':            V('Sexy',             295, 335, 315, .18, .30, .95, .45, .65, 1.0, 'sheen'),
    'wild':            V('Wild',              62,  12, 165, .62, .86, .65, .80, 1.15, 1.0, 'prairie'),
    'mind-bending':    V('Mind-bending',     262, 185, 340, .20, .34, 1.05, .80, .90, 1.0, 'fold'),
    'mind-blowing':    V('Mind-blowing',     262, 282, 258, .15, .24, .90, .50, .70, 1.18, 'burst'),
    /* the next wave, chosen because each can look truly different.
       Dropped: spy (≈mystery/crime steel), road-trip (≈nostalgic+feel-good),
       sports (≈feel-good), political (≈courtroom) — no distinct colour story. */
    'heist':           V('Heist',            222, 190, 205, .14, .24, .95, .70, .80, 1.0, 'scan'),
    'psychological':   V('Psychological',    212, 278, 198, .22, .36, .55, .55, .75, .95, 'fog'),
    'slow-burn':       V('Slow burn',         24, 205,  48, .26, .38, .75, .40, .60, 1.0, 'embers'),
    'neon-noir':       V('Neon noir',        318, 188,  82, .13, .24, 1.15, .90, .90, 1.0, 'rain'),
    'revenge':         V('Revenge',            8, 222,  20, .13, .22, 1.0, .70, .90, 1.0, 'ash'),
    'survival':        V('Survival',         205, 228,  28, .40, .62, .55, .60, .70, 1.0, 'dust'),
    'courtroom':       V('Courtroom',        248,  78,  68, .55, .80, .50, .40, .50, 1.0, 'columns'),
    'dystopian':       V('Dystopian',        198, 214,  64, .24, .38, .45, .50, .60, 1.0, 'dust'),
    'cyberpunk':       V('Cyberpunk',        160, 300,  95, .16, .34, 1.45, 1.20, 1.1, 1.0, 'scan'),
    'space':           V('Space',            232, 258, 205, .14, .24, .90, .45, .60, 1.05, 'stars'),
    'time-travel':     V('Time travel',      188,  42,  78, .17, .29, .95, .65, .85, 1.0, 'ripples'),
    'supernatural':    V('Supernatural',     172, 148,  36, .15, .27, .95, .60, .85, 1.0, 'fireflies'),
    'folk-horror':     V('Folk horror',      138,  66,  12, .16, .28, .70, .45, .65, .98, 'fog'),
    'slasher':         V('Slasher',          352, 238, 212, .12, .22, 1.05, 1.30, 1.0, 1.0, 'streaks'),
    'coming-of-age':   V('Coming of age',    162,  24, 202, .60, .84, 1.0, .90, 1.0, 1.02, 'bokeh'),
    'feel-good':       V('Feel-good',         52, 332, 204, .68, .90, 1.0, .90, 1.0, 1.03, 'sparkle'),
    'tearjerker':      V('Tearjerker',       212,  68, 330, .48, .70, .50, .45, .60, 1.0, 'soft-rain'),
    'bittersweet':     V('Bittersweet',      268, 342,  72, .30, .50, .85, .55, .75, 1.0, 'bloom'),
    'satire':          V('Satire',            92, 322, 192, .62, .85, 1.15, 1.20, 1.0, 1.02, 'sparkle'),
    'dark-comedy':     V('Dark comedy',      125, 330,  58, .18, .30, .95, 1.0, 1.1, 1.0, 'sparkle'),
    'epic':            V('Epic',              42, 228,  78, .16, .28, 1.15, .60, .80, 1.06, 'godrays'),
    'nostalgic':       V('Nostalgic',         52, 342,  84, .42, .62, .65, .50, .70, 1.0, 'grain'),
    'whimsical':       V('Whimsical',        340, 158,  58, .62, .86, 1.05, 1.0, 1.1, 1.03, 'sparkle'),
    'martial-arts':    V('Martial arts',      14,  48, 252, .24, .40, 1.10, 1.25, 1.05, 1.0, 'streaks')
  };
  var ORDER = ['mystery', 'crime', 'organized-crime', 'claustrophobic', 'romantic', 'love', 'sexy', 'wild',
    'mind-bending', 'mind-blowing', 'heist', 'psychological', 'slow-burn', 'neon-noir', 'revenge', 'survival',
    'courtroom', 'dystopian', 'cyberpunk', 'space', 'time-travel', 'supernatural', 'folk-horror', 'slasher',
    'coming-of-age', 'feel-good', 'tearjerker', 'bittersweet', 'satire', 'dark-comedy', 'epic', 'nostalgic',
    'whimsical', 'martial-arts'];
  var api = { VIBES: VIBES, EFFECTS: EFFECTS, ORDER: ORDER };
  global.ThemeVibes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

/* Movify sky preview — pure theme tables + themeFor(mood, genres).
   Classic script (not an ES module) so the preview still opens from file://
   by double-click. No THREE dependency: everything here is plain data. */
window.SkyTheme = (() => {
  function hexRGB(hex) { const n = parseInt(hex.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
  function linVal(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function relLum(rgb) { return 0.2126 * linVal(rgb[0]) + 0.7152 * linVal(rgb[1]) + 0.0722 * linVal(rgb[2]); }
  function contrastRatio(a, b) {
    const la = relLum(a), lb = relLum(b);
    const hi = Math.max(la, lb), lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }
  function onAccentFor(accent) {
    const white = [1, 1, 1], black = [0.04, 0.04, 0.06];
    const rw = contrastRatio(accent, white), rb = contrastRatio(accent, black);
    return rw >= rb ? { col: white, ratio: rw } : { col: black, ratio: rb };
  }
  function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  /* Mood owns sky, weather and light. waterNear is the near-sea turquoise. */
  const MOOD_DEFS = {
    daylight: { label:'Daylight',       skyTop:'#065fc2', skyHor:'#a8dcff', waterDeep:'#07548f', waterNear:'#17a8c8', waterHor:'#57c2ef', lit:'#ffffff', shadow:'#7ea6dc', sun:'#fff6d8', sunPos:[.57,.87], sunX:10, sunI:1.0,  starI:0,   auroraI:0,   cloudO:.96, cloudSpeed:1,   glitterI:1.0,  flashI:0, gullI:.9,  petalI:.55, glowI:.18, blobA:'#5b8cff', blobB:'#ff86b8', glint:'#ffc94d', deep:'#9bb8ff', haze:'#eef2ff', particle:'#ffffff', ink:'#101f3d', glass:'#ffffff', glassA:.88, accentDeep:'#2f4fd0' },
    warm:     { label:'Warm-hearted',   skyTop:'#2e4390', skyHor:'#ffab63', waterDeep:'#223c63', waterNear:'#3d7fa8', waterHor:'#ff9a5a', lit:'#ffdcb0', shadow:'#8a6390', sun:'#ffb347', sunPos:[.80,.47], sunX:27, sunI:1.15, starI:.05, auroraI:0,   cloudO:.92, cloudSpeed:.8,  glitterI:1.1,  flashI:0, gullI:.6,  petalI:.3,  glowI:.10, blobA:'#ff9e7a', blobB:'#ff7a9e', glint:'#ffc94d', deep:'#ffab8a', haze:'#ffe3c2', particle:'#ffe9c4', ink:'#3d1428', glass:'#fffaf0', glassA:.90, accentDeep:'#c22e5c' },
    dark:     { label:'Dark and tense', skyTop:'#11182b', skyHor:'#35415e', waterDeep:'#0d1722', waterNear:'#1d3a4a', waterHor:'#2c3a52', lit:'#546a8c', shadow:'#1c2636', sun:'#cfd8ff', sunPos:[.24,.82], sunX:-18, sunI:.14, starI:.14, auroraI:0,   cloudO:1,   cloudSpeed:.6,  glitterI:.22, flashI:1, gullI:0,   petalI:0,   glowI:.35, blobA:'#4f7cff', blobB:'#ff3b57', glint:'#ffd166', deep:'#b03a5b', haze:'#93a7ff', particle:'#aebfff', ink:'#eef1ff', glass:'#131a2e', glassA:.88, accentDeep:'#ff8fa5' },
    dreamy:   { label:'Dreamy',         skyTop:'#6d7ce0', skyHor:'#ffb9d9', waterDeep:'#4256a0', waterNear:'#7a9fd0', waterHor:'#e39ac8', lit:'#fff0f4', shadow:'#9d94d6', sun:'#ffd9e8', sunPos:[.16,.46], sunX:-24, sunI:.9,  starI:.1,  auroraI:.12, cloudO:.86, cloudSpeed:.5,  glitterI:.6,  flashI:0, gullI:.4,  petalI:1,   glowI:.12, blobA:'#7fb2ff', blobB:'#ff9fd0', glint:'#fff3b0', deep:'#c3b2ff', haze:'#e6dcff', particle:'#ffd9ea', ink:'#2c2358', glass:'#ffffff', glassA:.90, accentDeep:'#6a3df0' },
    mind:     { label:'Mind-bending',   skyTop:'#031424', skyHor:'#0d3d56', waterDeep:'#052334', waterNear:'#0d4a56', waterHor:'#14606a', lit:'#527a94', shadow:'#10293c', sun:'#bffcff', sunPos:[.78,.83], sunX:22, sunI:.4,  starI:1,   auroraI:1,   cloudO:.85, cloudSpeed:.7,  glitterI:.35, flashI:0, gullI:0,   petalI:.4,  glowI:.6,  blobA:'#12c2b8', blobB:'#8b3dff', glint:'#54f2ff', deep:'#274b9f', haze:'#7fe7dc', particle:'#8ff2ff', ink:'#d8fbff', glass:'#061a28', glassA:.88, accentDeep:'#54e0d0' },
    wild:     { label:'Wild',           skyTop:'#0849c8', skyHor:'#8fd0ff', waterDeep:'#064a96', waterNear:'#0e9fd0', waterHor:'#3fa8e8', lit:'#ffffff', shadow:'#5f7fc4', sun:'#fffbe0', sunPos:[.47,.89], sunX:0,  sunI:1.05, starI:0,   auroraI:0,   cloudO:1,   cloudSpeed:3.2, glitterI:1.2, flashI:0, gullI:1,   petalI:.65, glowI:.15, blobA:'#8b2bff', blobB:'#ff2fb3', glint:'#ffe23d', deep:'#c2189e', haze:'#ffc2ee', particle:'#ffffff', ink:'#1d0640', glass:'#fff0fd', glassA:.90, accentDeep:'#a8007d' }
  };
  const MOOD_ORDER = ['daylight', 'warm', 'dark', 'dreamy', 'mind', 'wild'];
  const COL_CH = ['skyTop','skyHor','waterDeep','waterNear','waterHor','lit','shadow','sun','blobA','blobB','glint','deep','haze','particle','glass','accentDeep'];
  const NUM_CH = ['sunI','starI','auroraI','cloudO','cloudSpeed','glitterI','flashI','gullI','petalI','glowI','glassA','sunX'];
  const MOODS = {};
  for (const name of MOOD_ORDER) {
    const def = MOOD_DEFS[name], m = { label: def.label, sunPos: def.sunPos.slice(), ink: hexRGB(def.ink) };
    for (const ch of COL_CH) m[ch] = hexRGB(def[ch]);
    for (const n of NUM_CH) m[n] = def[n];
    MOODS[name] = m;
  }
  function snapMood(m) {
    const o = { sunPos: m.sunPos.slice(), ink: m.ink.slice() };
    for (const ch of COL_CH) o[ch] = m[ch].slice();
    for (const n of NUM_CH) o[n] = m[n];
    return o;
  }

  /* Genre owns only the accent + one particle type. particleO = points opacity. */
  const GENRES = {
    thriller:  { label:'Thriller',  accent:'#2fa8a0', accent2:'#4a86b8', particle:'mist',    particleCol:'#bfe0da', particleO:.5 },
    mystery:   { label:'Mystery',   accent:'#4a86b8', accent2:'#2fa8a0', particle:'mist',    particleCol:'#c4d8e8', particleO:.5 },
    crime:     { label:'Crime',     accent:'#d98a1f', accent2:'#8a5a20', particle:'rain',    particleCol:'#cfd8e2', particleO:.55 },
    horror:    { label:'Horror',    accent:'#c81f3a', accent2:'#5e0f24', particle:'ember',   particleCol:'#ff9a4a', particleO:.85 },
    romance:   { label:'Romance',   accent:'#e85d8a', accent2:'#ff9ab0', particle:'petal',   particleCol:'#ffd9e4', particleO:.85 },
    'sci-fi':  { label:'Sci-fi',    accent:'#6a5cff', accent2:'#19c8e0', particle:'mote',    particleCol:'#9fe8ff', particleO:.8 },
    fantasy:   { label:'Fantasy',   accent:'#2fae5f', accent2:'#e8b84a', particle:'firefly', particleCol:'#ffe28a', particleO:.9 },
    comedy:    { label:'Comedy',    accent:'#ff7a59', accent2:'#ffb84a', particle:'seed',    particleCol:'#ff8a6a', particleO:.85 },
    action:    { label:'Action',    accent:'#ff6a1a', accent2:'#e83a1a', particle:'spark',   particleCol:'#ffc46a', particleO:.85 },
    drama:     { label:'Drama',     accent:'#6a6fd0', accent2:'#8a94e8', particle:'dust',    particleCol:'#d8dcf5', particleO:.6 },
    animation: { label:'Animation', accent:'#19c8c0', accent2:'#ff9ad0', particle:'bubble',  particleCol:'#c8f5ff', particleO:.8 },
    war:       { label:'War',       accent:'#b07a2e', accent2:'#6e5a42', particle:'ash',     particleCol:'#c8c0b4', particleO:.7 },
    music:     { label:'Music',     accent:'#d63ad0', accent2:'#7a4aff', particle:'ring',    particleCol:'#ffb0f0', particleO:.7 }
  };
  const GENRE_ORDER = ['thriller','mystery','crime','horror','romance','sci-fi','fantasy','comedy','action','drama','animation','war','music'];
  for (const k of GENRE_ORDER) { GENRES[k].accentArr = hexRGB(GENRES[k].accent); GENRES[k].accent2Arr = hexRGB(GENRES[k].accent2); GENRES[k].particleColArr = hexRGB(GENRES[k].particleCol); }

  /* Pure: mood keeps sky/weather/light; genre re-tints only blobB (second
     colour), the button/card accent, horizon hues (<=20%) and particles.
     First genre leads; a second genre tints lightly on top. */
  function themeFor(moodName, genreIds) {
    const mood = MOODS[moodName] || MOODS.daylight;
    const eff = snapMood(mood);
    const ids = (genreIds || []).filter(id => GENRES[id]);
    const g1 = ids[0] ? GENRES[ids[0]] : null;
    const g2 = ids[1] ? GENRES[ids[1]] : null;
    const horizonAmt = (g1 ? .14 : 0) + (g2 ? .05 : 0);
    eff.genres = ids.slice();
    eff.accent = g1 ? g1.accentArr.slice() : mood.accentDeep.slice();
    eff.accent2 = g2 ? g2.accent2Arr.slice() : (g1 ? g1.accent2Arr.slice() : mood.accentDeep.slice());
    eff.horizonAmt = horizonAmt;
    eff.particleType = g1 ? g1.particle : 'petal';
    eff.particleCol = g1 ? g1.particleColArr.slice() : mood.particle.slice();
    eff.particleO = g1 ? g1.particleO : mood.petalI;
    if (g1) {
      eff.skyHor = mix3(mood.skyHor, g1.accentArr, horizonAmt);
      eff.waterHor = mix3(mood.waterHor, g1.accentArr, horizonAmt);
      eff.blobB = mix3(mood.blobB, g1.accentArr, .62);
      if (g2) eff.blobB = mix3(eff.blobB, g2.accentArr, .18);
      eff.accentDeep = mix3(mood.accentDeep, g1.accentArr, .85);
      if (g2) eff.accentDeep = mix3(eff.accentDeep, g2.accentArr, .12);
    }
    // Guarantee >=4.5:1 for text on the accent by nudging its luminance
    // away from the mid-range in small steps (rarely triggers, visual shift tiny).
    let onAcc = onAccentFor(eff.accentDeep);
    for (let k = 0; k < 8 && onAcc.ratio < 4.75; k++) {
      if (onAcc.col[0] === 1) eff.accentDeep = eff.accentDeep.map(v => v * 0.88);
      else eff.accentDeep = mix3(eff.accentDeep, [1, 1, 1], 0.14);
      onAcc = onAccentFor(eff.accentDeep);
    }
    eff.onAccent = onAcc.col;
    eff.onAccentRatio = onAcc.ratio;
    return eff;
  }

  /* Contrast self-check over every mood x genre combination (sampled pairs):
     UI ink on the frosted glass (glass composited over skyTop) and text on
     the genre accent must both reach 4.5:1. */
  function testThemes() {
    const failures = [];
    let checked = 0, minInk = 99, minAccent = 99;
    const combos = [[]];
    for (const g of GENRE_ORDER) combos.push([g]);
    for (let i = 0; i < GENRE_ORDER.length; i++) combos.push([GENRE_ORDER[i], GENRE_ORDER[(i + 5) % GENRE_ORDER.length]]);
    for (const moodName of MOOD_ORDER) {
      for (const combo of combos) {
        checked++;
        const eff = themeFor(moodName, combo);
        const bg = mix3(eff.skyTop, eff.glass, eff.glassA);
        const rInk = contrastRatio(eff.ink, bg);
        if (rInk < minInk) minInk = rInk;
        if (rInk < 4.5) failures.push(moodName + '/' + (combo.join('+') || 'none') + ' ink ' + rInk.toFixed(2));
        if (eff.onAccentRatio < minAccent) minAccent = eff.onAccentRatio;
        if (eff.onAccentRatio < 4.5) failures.push(moodName + '/' + (combo.join('+') || 'none') + ' accent ' + eff.onAccentRatio.toFixed(2));
        if (eff.horizonAmt > 0.2) failures.push(moodName + '/' + combo.join('+') + ' horizonAmt ' + eff.horizonAmt);
      }
    }
    return { pass: failures.length === 0, failures, checked, minInk: +minInk.toFixed(2), minAccent: +minAccent.toFixed(2) };
  }

  return { hexRGB, linVal, relLum, contrastRatio, onAccentFor, mix3, MOOD_DEFS, MOOD_ORDER, COL_CH, NUM_CH, MOODS, snapMood, GENRES, GENRE_ORDER, themeFor, testThemes };
})();

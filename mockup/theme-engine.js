/* Movify living-theme engine — pure, framework-free, no DOM required (posterPalette aside).
   A theme is COMPUTED per title: genre blend (hue identity) -> mood vector (light + behaviour)
   -> poster touch (partner/accent pull, capped) -> signature (blob/pattern behaviour).
   All colour maths in OKLCH along the shortest hue arc; far-apart strong genres stay duotone. */
(function (global) {
  'use strict';
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var smooth = function (a, b, x) { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

  /* ---------- colour plumbing ---------- */
  function srgbToLin(c) { c = clamp(c, 0, 1); return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function linToSrgb(c) { c = clamp(c, 0, 1); return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; }
  function hexToRgb255(hex) {
    var h = String(hex || '').trim().replace(/^#/, '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h, 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgb255ToHex(r, g, b) {
    var p = function (v) { var s = Math.round(clamp(v, 0, 255)).toString(16); return s.length < 2 ? '0' + s : s; };
    return '#' + p(r) + p(g) + p(b);
  }
  function linToOklab(r, g, b) {
    var l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
    var m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
    var s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
    l = Math.cbrt(l); m = Math.cbrt(m); s = Math.cbrt(s);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function oklabToLin(L, a, b) {
    var l = L + 0.3963377774 * a + 0.2158037573 * b;
    var m = L - 0.1055613458 * a - 0.0638541728 * b;
    var s = L - 0.0894841775 * a - 1.2914855480 * b;
    l = l * l * l; m = m * m * m; s = s * s * s;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  }
  function rgb255ToOklch(r, g, b) {
    var lab = linToOklab(srgbToLin(r / 255), srgbToLin(g / 255), srgbToLin(b / 255));
    var C = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]);
    var H = (Math.atan2(lab[2], lab[1]) * 180 / Math.PI + 360) % 360;
    return { l: lab[0], c: C, h: H };
  }
  function oklchToRgb255(o) {
    /* simple gamut mapping: shrink chroma (keep hue + lightness) until inside sRGB */
    var c = o.c, lin = null, guard = 0;
    while (guard++ < 28) {
      var a = c * Math.cos(o.h * Math.PI / 180), b = c * Math.sin(o.h * Math.PI / 180);
      lin = oklabToLin(o.l, a, b);
      if (lin[0] >= -0.002 && lin[0] <= 1.002 && lin[1] >= -0.002 && lin[1] <= 1.002 && lin[2] >= -0.002 && lin[2] <= 1.002) break;
      c *= 0.9;
    }
    return lin.map(function (v) { return Math.round(clamp(linToSrgb(v), 0, 1) * 255); });
  }
  function oklchToHex(o) { var c = oklchToRgb255(o); return rgb255ToHex(c[0], c[1], c[2]); }
  function hexToOklch(hex) { var c = hexToRgb255(hex); return rgb255ToOklch(c[0], c[1], c[2]); }
  function cssOf(o, alpha) {
    var c = oklchToRgb255(o);
    if (alpha == null || alpha >= 0.999) return rgb255ToHex(c[0], c[1], c[2]);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(alpha, 0, 1).toFixed(3) + ')';
  }
  function parseColor(str) {
    if (str && typeof str === 'object' && 'l' in str) return { o: str, a: 1 };
    var s = String(str || '').trim();
    var m = s.match(/^rgba?\(([^)]+)\)$/i);
    if (m) {
      var p = m[1].split(',').map(function (x) { return parseFloat(x); });
      return { o: rgb255ToOklch(p[0] | 0, p[1] | 0, p[2] | 0), a: p.length > 3 ? clamp(p[3], 0, 1) : 1, rgb: [p[0], p[1], p[2]] };
    }
    m = s.match(/^oklch\(([^)]+)\)$/i);
    if (m) {
      var q = m[1].trim().split(/\s+/);
      var al = 1, slash = m[1].split('/');
      if (slash.length > 1) al = parseFloat(slash[1]);
      return { o: { l: parseFloat(q[0]), c: parseFloat(q[1]), h: parseFloat((q[2] || '0').replace(/deg$/, '')) }, a: al };
    }
    var hx = hexToRgb255(s);
    return { o: rgb255ToOklch(hx[0], hx[1], hx[2]), a: 1, rgb: hx };
  }
  function hueDist(a, b) { var d = Math.abs(((a - b) % 360 + 360) % 360); return d > 180 ? 360 - d : d; }
  function hueLerp(a, b, t) {
    var d = ((b - a + 540) % 360) - 180;
    return ((a + d * t) % 360 + 360) % 360;
  }
  function hueMean(pairs) { /* pairs: [[hue, weight],...] circular mean */
    var x = 0, y = 0, tw = 0;
    for (var i = 0; i < pairs.length; i++) {
      var r = pairs[i][0] * Math.PI / 180, w = pairs[i][1];
      x += Math.cos(r) * w; y += Math.sin(r) * w; tw += w;
    }
    if (tw === 0 || Math.sqrt(x * x + y * y) < 1e-9) return pairs.length ? pairs[0][0] : 210;
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function luminance255(r, g, b) {
    return 0.2126 * srgbToLin(r / 255) + 0.7152 * srgbToLin(g / 255) + 0.0722 * srgbToLin(b / 255);
  }
  function contrastOfRgb(fg, bg) {
    var l1 = luminance255(fg[0], fg[1], fg[2]), l2 = luminance255(bg[0], bg[1], bg[2]);
    var hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }
  function compositeRgb(fg, alpha, bg) {
    var fl = fg.map(function (v) { return srgbToLin(v / 255); });
    var bl = bg.map(function (v) { return srgbToLin(v / 255); });
    return fl.map(function (v, i) { return Math.round(linToSrgb(v * alpha + bl[i] * (1 - alpha)) * 255); });
  }
  function blendOklch(a, b, t) { return { l: lerp(a.l, b.l, t), c: lerp(a.c, b.c, t), h: hueLerp(a.h, b.h, t) }; }

  /* ---------- genre anchors (TMDB ids): hue/chroma identity + characteristic weight ---------- */
  var GENRES = {
    28:   { name: 'Action',          h: 25,  p: 50,  a: 95,  c: 0.17, w: 1.20, fam: 'action' },
    12:   { name: 'Adventure',       h: 80,  p: 35,  a: 95,  c: 0.13, w: 0.80, fam: 'adventure' },
    16:   { name: 'Animation',       h: 300, p: 160, a: 50,  c: 0.13, w: 1.10, fam: 'animation' },
    35:   { name: 'Comedy',          h: 64,  p: 330, a: 48,  c: 0.14, w: 0.90, fam: 'comedy' },
    80:   { name: 'Crime',           h: 252, p: 282, a: 20,  c: 0.09, w: 1.00, fam: 'crime' },
    99:   { name: 'Documentary',     h: 200, p: 60,  a: 180, c: 0.05, w: 0.60, fam: 'documentary' },
    18:   { name: 'Drama',           h: 262, p: 292, a: 40,  c: 0.06, w: 0.35, fam: 'drama' },
    10751:{ name: 'Family',          h: 60,  p: 330, a: 160, c: 0.12, w: 0.70, fam: 'family' },
    14:   { name: 'Fantasy',         h: 292, p: 160, a: 45,  c: 0.14, w: 1.10, fam: 'fantasy' },
    36:   { name: 'History',         h: 92,  p: 32,  a: 205, c: 0.08, w: 0.80, fam: 'history' },
    27:   { name: 'Horror',          h: 14,  p: 275, a: 158, c: 0.14, w: 1.30, fam: 'horror' },
    10402:{ name: 'Music',           h: 332, p: 45,  a: 200, c: 0.15, w: 1.00, fam: 'music' },
    9648: { name: 'Mystery',         h: 232, p: 190, a: 300, c: 0.09, w: 1.00, fam: 'mystery' },
    10749:{ name: 'Romance',         h: 350, p: 322, a: 45,  c: 0.13, w: 1.00, fam: 'romance' },
    878:  { name: 'Sci-Fi',          h: 172, p: 262, a: 322, c: 0.14, w: 1.15, fam: 'scifi' },
    53:   { name: 'Thriller',        h: 222, p: 342, a: 182, c: 0.11, w: 1.05, fam: 'thriller' },
    10752:{ name: 'War',            h: 98,  p: 42,  a: 212, c: 0.08, w: 1.10, fam: 'war' },
    37:   { name: 'Western',         h: 48,  p: 22,  a: 192, c: 0.12, w: 1.20, fam: 'western' },
    10759:{ name: 'Action & Adventure', h: 42, p: 190, a: 80, c: 0.14, w: 0.90, fam: 'action' },
    10762:{ name: 'Kids',            h: 125, p: 315, a: 45,  c: 0.13, w: 0.90, fam: 'animation' },
    10763:{ name: 'News',            h: 212, p: 180, a: 320, c: 0.05, w: 0.50, fam: 'documentary' },
    10764:{ name: 'Reality',         h: 322, p: 95,  a: 200, c: 0.10, w: 0.60, fam: 'comedy' },
    10765:{ name: 'Sci-Fi & Fantasy', h: 242, p: 302, a: 160, c: 0.13, w: 1.00, fam: 'scifi' },
    10766:{ name: 'Soap',            h: 342, p: 42,  a: 300, c: 0.10, w: 0.60, fam: 'romance' },
    10767:{ name: 'Talk',            h: 182, p: 330, a: 50,  c: 0.08, w: 0.50, fam: 'comedy' },
    10768:{ name: 'War & Politics',  h: 102, p: 222, a: 35,  c: 0.08, w: 0.90, fam: 'war' }
  };
  var FAM_SIGNATURE = {
    horror: 'heartbeat', scifi: 'scan-grid', romance: 'bloom', crime: 'blinds', comedy: 'bounce',
    fantasy: 'fireflies', war: 'ash-drift', music: 'ripples', mystery: 'fog', action: 'streaks',
    animation: 'gloss', western: 'heat-shimmer', documentary: 'paper-grain', history: 'engraved',
    thriller: 'pulse', drama: 'soft-breath', adventure: 'trail-light', family: 'warm-dots'
  };
  var PAIR_SIGNATURE = { /* sorted genre-id pair -> named character + signature */
    '27+878': ['techno-dread', 'scan-heartbeat'], '35+80': ['mischievous', 'blinds-bounce'],
    '14+10749': ['enchanted romance', 'bloom-fireflies'], '10749+10752': ['love under fire', 'bloom-ash'],
    '16+10749': ['dreamlike romance', 'bloom-gloss'], '18+878': ['cosmic melancholy', 'scan-grid'],
    '18+80': ['gritty noir', 'blinds'], '18+53': ['slow dread', 'pulse'],
    '27+53': ['nerve-racking', 'heartbeat'], '18+14': ['dark fable', 'fireflies'],
    '28+878': ['chrome rush', 'streaks-scan'], '12+14': ['epic quest', 'trail-fireflies'],
    '16+14': ['wonder tale', 'gloss-fireflies'], '18+10402': ['backbeat ache', 'ripples'],
    '35+18': ['bittersweet comedy', 'bounce-soft'], '36+10752': ['war chronicle', 'ash-engraved'],
    '37+18': ['dust elegy', 'shimmer-soft'], '16+10402': ['song of colour', 'ripples-gloss'],
    '53+9648': ['paranoid puzzle', 'fog-pulse'], '18+9648': ['cold case', 'fog']
  };
  function pairKey(ids) { return ids.slice().sort(function (a, b) { return a - b; }).join('+'); }

  /* ---------- named moods: regions of the 5-D mood space ---------- */
  var NAMED_MOODS = {
    'cosy':          [0.72, 0.85, 0.10, 0.35, 0.30], 'bittersweet': [0.52, 0.66, 0.34, 0.34, 0.46],
    'eerie':         [0.25, 0.30, 0.80, 0.40, 0.52], 'epic':        [0.36, 0.55, 0.55, 0.76, 0.80],
    'neon-noir':     [0.14, 0.28, 0.85, 0.70, 0.55], 'melancholic': [0.30, 0.42, 0.40, 0.24, 0.30],
    'whimsical':     [0.72, 0.60, 0.28, 0.82, 0.62], 'bleak':       [0.20, 0.26, 0.72, 0.18, 0.04],
    'euphoric':      [0.66, 0.80, 0.18, 0.96, 0.72], 'dreamlike':   [0.52, 0.50, 0.30, 0.45, 0.92],
    'nerve-racking': [0.17, 0.35, 0.96, 0.66, 0.24], 'tender':      [0.64, 0.82, 0.20, 0.30, 0.46],
    'mischievous':   [0.42, 0.55, 0.55, 0.88, 0.40], 'majestic':    [0.38, 0.60, 0.45, 0.60, 0.86],
    'haunting':      [0.22, 0.35, 0.72, 0.34, 0.66], 'gritty':      [0.28, 0.52, 0.76, 0.50, 0.08],
    'nostalgic':     [0.60, 0.76, 0.30, 0.34, 0.42], 'hypnotic':    [0.24, 0.35, 0.66, 0.50, 0.82],
    'feverish':      [0.36, 0.86, 0.86, 0.97, 0.30], 'serene':      [0.70, 0.55, 0.10, 0.20, 0.52],
    'rebellious':    [0.30, 0.62, 0.72, 0.92, 0.18], 'romantic':    [0.50, 0.76, 0.30, 0.42, 0.72],
    'cosmic':        [0.22, 0.30, 0.50, 0.56, 0.97], 'sombre':      [0.17, 0.46, 0.62, 0.24, 0.08]
  };
  var MOOD_W = [1.25, 1.0, 1.15, 1.0, 1.15];
  function nameMood(vector) {
    var v = [vector.brightness || 0, vector.warmth || 0, vector.tension || 0, vector.energy || 0, vector.wonder || 0];
    var best = 'dreamlike', bd = 1e9;
    for (var k in NAMED_MOODS) {
      var c = NAMED_MOODS[k], d = 0;
      for (var i = 0; i < 5; i++) { var df = (v[i] - c[i]) * MOOD_W[i]; d += df * df; }
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  var HUE_NAMES = [
    [12, 'red'], [32, 'ember'], [50, 'amber'], [72, 'gold'], [95, 'chartreuse'],
    [140, 'green'], [175, 'teal'], [205, 'cyan'], [232, 'azure'], [262, 'violet'],
    [292, 'purple'], [335, 'magenta'], [351, 'pink'], [361, 'red']
  ];
  function hueName(h) { for (var i = 0; i < HUE_NAMES.length; i++) if (h <= HUE_NAMES[i][0]) return HUE_NAMES[i][1]; return 'red'; }

  /* Mud ban: at low lightness, yellow/orange hues (36–118°) read as brown/olive.
     Move them to a clean neighbour hue instead of mixing through the zone. */
  function deMud(o, strict) {
    var h = o.h;
    if (h > 36 && h < 118) {
      if (o.l < 0.45 && strict) { o.h = h < 78 ? 32 : 122; if (o.c > 0.17) o.c = 0.17; }
      else if (strict && o.l < 0.68 && o.c < 0.12) { o.h = h < 78 ? 30 : 124; if (o.c < 0.12) o.c = 0.12; }
    }
    return o;
  }
  function strengthFactor(s) {
    if (s == null) return 1;
    if (typeof s === 'string') return { subtle: 0.55, balanced: 1, bold: 1.3 }[s] || 1;
    return clamp(Number(s) || 1, 0.3, 1.8);
  }

  /* ---------- the engine ---------- */
  function themeFor(input) {
    input = input || {};
    var ids = (input.genreIds || []).filter(function (id) { return GENRES[id]; });
    if (!ids.length) ids = [18];
    var mood = input.mood || {};
    var B = clamp(mood.brightness != null ? mood.brightness : 0.5, 0, 1);
    var W = clamp(mood.warmth != null ? mood.warmth : 0.5, 0, 1);
    var T = clamp(mood.tension != null ? mood.tension : 0.5, 0, 1);
    var E = clamp(mood.energy != null ? mood.energy : 0.5, 0, 1);
    var WO = clamp(mood.wonder != null ? mood.wonder : 0.5, 0, 1);
    var posterColors = (input.posterColors || []).filter(Boolean);
    /* vibes layer: lead sets identity, supports colour the partner/accent (see theme-vibes.js) */
    var vibesIn = input.vibes || (input.vibe ? [{ id: input.vibe, strength: 1 }] : null);
    var VIB = global.ThemeVibes && global.ThemeVibes.VIBES;
    var vibes = [];
    if (vibesIn && VIB) {
      vibes = vibesIn.map(function (x) {
        var id = typeof x === 'string' ? x : x.id, v = VIB[id];
        return v ? { id: id, v: v, strength: x.strength != null ? clamp(x.strength, 0, 1) : 0.6 } : null;
      }).filter(Boolean).slice(0, 3);
    }
    var leadV = vibes[0] ? vibes[0].v : null;
    var touch = input.posterTouch != null ? clamp(input.posterTouch, 0, 1) : (posterColors.length ? 0.5 : 0);
    var strF = strengthFactor(input.strength);
    var chromaGain = Math.pow(strF, 1.25) * (0.62 + E * 0.72) * (1 - T * 0.24);

    var entries = ids.map(function (id, i) {
      var g = GENRES[id];
      return { id: id, g: g, w: g.w * (i === 0 ? 1.15 : 1) };
    }).sort(function (a, b) { return b.w - a.w; });
    var top = entries[0], second = entries[1] || null;
    var duotone = !!(second && hueDist(top.g.h, second.g.h) > 80 && second.w >= 0.5 * top.w);

    var primaryH, partnerH, accentH;
    /* dominant poster hue (if any) helps choose the duotone partner: the poster is the
       tie-breaker between the second genre's two hues (Matrix green picks teal, not violet) */
    var posterHue = null;
    for (var pi = 0; pi < posterColors.length; pi++) {
      var po = hexToOklch(posterColors[pi]);
      if (po.c >= 0.035 && po.l > 0.05 && po.l < 0.97) { posterHue = po.h; break; }
    }
    if (duotone) {
      /* If the poster's dominant hue clearly belongs to the second genre, that genre
         leads (Matrix green poster -> sci-fi teal leads; Mad Max orange -> action ember
         already leads). The poster breaks characteristic ties, within the patch cap. */
      var lead = top, partnerGenre = second;
      if (posterHue != null && hueDist(second.g.h, posterHue) + 40 < hueDist(top.g.h, posterHue)) {
        lead = second; partnerGenre = top;
      }
      primaryH = lead.g.h;
      var cand = [partnerGenre.g.p, partnerGenre.g.h].filter(function (h) { return hueDist(primaryH, h) > 55; });
      if (!cand.length) cand = [partnerGenre.g.p, partnerGenre.g.h];
      var nearPoster = posterHue != null ? cand.slice().sort(function (a, b) { return hueDist(a, posterHue) - hueDist(b, posterHue); })[0] : null;
      if (nearPoster != null && hueDist(nearPoster, posterHue) <= 60) {
        partnerH = nearPoster;
      } else {
        var clean = cand.filter(function (h) { return !(h > 28 && h < 92); }); /* skip the mud band */
        partnerH = clean.length ? clean[0] : cand[0];
      }
      /* extreme clash (>120°) softens toward the primary family — duotone, not a fight */
      if (hueDist(primaryH, partnerH) > 120) partnerH = hueLerp(primaryH, partnerH, 0.45);
      accentH = hueLerp(top.g.a, second.g.a, 0.5);
    } else {
      primaryH = hueMean(entries.map(function (e) { return [e.g.h, e.w]; }));
      partnerH = hueMean(entries.map(function (e) { return [e.g.p, e.w]; }));
      accentH = hueMean(entries.map(function (e) { return [e.g.a, e.w]; }));
    }
    var chromaBase = entries.reduce(function (s, e) { return s + e.g.c * e.w; }, 0) / entries.reduce(function (s, e) { return s + e.w; }, 0);

    /* poster touch: pull partner + accent (never the primary identity), design cap 35% */
    var pull = touch * 0.35, posterHues = [];
    posterColors.slice(0, 3).forEach(function (hex, i) {
      var o = hexToOklch(hex);
      if (o.c < 0.035 || o.l < 0.05 || o.l > 0.97) return;
      posterHues.push(o.h);
      var f = pull * (i === 0 ? 1 : 0.65);
      partnerH = hueLerp(partnerH, o.h, f * 0.5);
      accentH = hueLerp(accentH, o.h, f);
      chromaBase = lerp(chromaBase, Math.max(o.c, 0.05), f * 0.45);
    });

    /* mood as light: brightness picks the polar zone, warmth rotates every hue a little */
    var warmShift = (W - 0.5) * 36;
    primaryH = (primaryH + warmShift + 360) % 360;
    partnerH = (partnerH + warmShift + 360) % 360;
    accentH = (accentH + warmShift * 0.6 + 360) % 360;
    var vibeBand = null;
    if (leadV) {
      /* lead vibe owns the identity hue; warmth moves it only half as far.
         Mood brightness later moves lightness only inside the vibe's band. */
      primaryH = (leadV.h + warmShift * 0.5 + 360) % 360;
      var sup1 = vibes[1] || null, sup2 = vibes[2] || null;
      /* partner = lead vibe's partner, tinted toward the first support's partner */
      var partnerTarget = (sup1 ? hueLerp(leadV.h2, sup1.v.h, 0.35 * sup1.strength) : leadV.h2) + warmShift * 0.5;
      partnerTarget = ((partnerTarget % 360) + 360) % 360;
      /* vibe partner owns the role; genre partner only tints it — but never through the mud band */
      if (partnerTarget > 38 && partnerTarget < 118) partnerTarget = partnerTarget < 78 ? 34 : 122;
      var blendedPartner = hueLerp(partnerTarget, partnerH, sup1 ? 0.18 : 0.15);
      partnerH = (blendedPartner > 38 && blendedPartner < 118) ? partnerTarget : blendedPartner;
      var accentTarget = (sup2 ? hueLerp(leadV.a, sup2.v.a, 0.4) : (sup1 ? hueLerp(leadV.a, sup1.v.a, 0.3) : leadV.a)) + warmShift * 0.3;
      accentH = hueLerp(accentH, ((accentTarget % 360) + 360) % 360, sup2 ? 0.5 : (sup1 ? 0.45 : 0.55));
      /* vibe partners are hand-paired with their identity — never soften them away */
      vibeBand = leadV.band;
    }
    var bgBase;
    if (vibeBand) {
      bgBase = clamp(lerp(vibeBand[0], vibeBand[1], B) - T * 0.02, 0.08, 0.96);
    } else {
      var lightT = smooth(0.44, 0.56, B);
      bgBase = lightT > 0.5 ? lerp(0.80, 0.93, (B - 0.5) * 2) : lerp(0.325, 0.22, (0.5 - B) * 2);
      bgBase = clamp(bgBase - (lightT > 0.5 ? T * 0.03 : T * 0.035), 0.17, 0.95);
    }
    var isLight = bgBase > 0.5;

    var bgC = clamp(chromaBase * chromaGain * (leadV ? leadV.sat : 1), 0.012, isLight ? 0.105 : 0.19);
    if (leadV) bgC = clamp(Math.max(bgC, 0.085 * leadV.sat), 0.012, isLight ? 0.105 : 0.19);
    if (isLight) bgC = Math.min(bgC, 0.11 * (0.55 + strF * 0.5));
    var bg1 = { l: clamp(bgBase + 0.045, 0.12, 0.94), c: bgC, h: primaryH };
    var bg2 = { l: bgBase, c: bgC * 0.92, h: duotone ? hueLerp(primaryH, partnerH, 0.35) : partnerH };
    var bg3 = { l: clamp(bgBase + (isLight ? 0.02 : -0.005), 0.10, 0.95), c: bgC * 0.8, h: (accentH + 25) % 360 };
    var bg1r = oklchToRgb255(bg1), bg2r = oklchToRgb255(bg2);

    var blobCbase = clamp(chromaBase * 1.45 * chromaGain * (0.75 + E * 0.45) * (leadV ? leadV.sat : 1), 0.05, 0.23);
    if (leadV) blobCbase = Math.max(blobCbase, Math.min(0.16 * leadV.sat, 0.23));
    var blobA = { l: isLight ? 0.63 : (leadV && leadV.band[1] < 0.35 ? 0.57 : (top.g.fam === 'horror' ? 0.57 : 0.66)), c: blobCbase * (top.g.fam === 'horror' ? 1.18 : 1), h: primaryH };
    var blobB = { l: isLight ? 0.66 : 0.63, c: blobCbase * 0.95, h: partnerH };
    if (leadV && leadV.blobL != null) { blobA.l = leadV.blobL; blobB.l = Math.min(0.72, leadV.blobL + 0.06); }
    var blobC = { l: clamp(0.7 + WO * 0.12, 0.6, 0.85), c: clamp(blobCbase * 0.7, 0.03, 0.17), h: accentH };
    var accent2 = { l: isLight ? 0.6 : 0.7, c: clamp(blobCbase * 0.85, 0.04, 0.2), h: partnerH };
    deMud(bg1, !isLight); deMud(bg2, !isLight); deMud(bg3, !isLight);
    deMud(blobA, !isLight); deMud(blobB, !isLight); deMud(blobC, !isLight); deMud(accent2, !isLight);

    /* glass + ink, then enforce contrast by construction (target 5:1, spec floor 4.5:1) */
    var glassO = { l: isLight ? 0.965 : 0.10, c: clamp(bgC * 0.35, 0.004, 0.05), h: primaryH };
    var glassA = isLight ? 0.72 : 0.78;
    var glassR = oklchToRgb255(glassO);
    var effBgStrong = compositeRgb(glassR, Math.min(1, glassA + 0.14), bg2r);
    var inkO = { l: isLight ? 0.20 : 0.93, c: clamp(bgC * 0.45, 0.01, 0.045), h: primaryH };
    var guard = 0;
    while (contrastOfRgb(oklchToRgb255(inkO), effBgStrong) < 5 && guard++ < 40) {
      inkO.l = clamp(inkO.l + (isLight ? -0.02 : 0.02), 0.07, 0.99);
    }
    var inkR = oklchToRgb255(inkO);
    function safeAlpha(alpha, floor) {
      var a = alpha, g2 = 0;
      while (a < 0.96 && contrastOfRgb(compositeRgb(inkR, a, effBgStrong), effBgStrong) < floor && g2++ < 30) a += 0.03;
      return a;
    }
    var mutedA = safeAlpha(0.82, 4.8), faintA = safeAlpha(0.68, 4.75);
    var accentTextO = { l: isLight ? 0.40 : 0.72, c: clamp(blobCbase * 0.9, 0.04, 0.19), h: hueLerp(accentH, primaryH, 0.35) };
    deMud(accentTextO, true);
    guard = 0;
    while (contrastOfRgb(oklchToRgb255(accentTextO), effBgStrong) < 4.8 && guard++ < 40) {
      accentTextO.l = clamp(accentTextO.l + (isLight ? -0.02 : 0.02), 0.08, 0.97);
    }
    /* accent fill + on-accent text */
    var accentO = { l: isLight ? 0.58 : 0.62, c: clamp(blobCbase, 0.05, 0.21), h: accentH };
    deMud(accentO, !isLight);
    var onAccentDark = { l: 0.16, c: 0.02, h: primaryH };
    var useWhite = contrastOfRgb([255, 255, 255], oklchToRgb255(accentO)) >= contrastOfRgb(oklchToRgb255(onAccentDark), oklchToRgb255(accentO));
    var onAccentO = useWhite ? { l: 0.99, c: 0.004, h: accentH } : onAccentDark;
    guard = 0;
    while (contrastOfRgb(oklchToRgb255(onAccentO), oklchToRgb255(accentO)) < 4.6 && guard++ < 40) {
      accentO.l = clamp(accentO.l + (useWhite ? -0.02 : 0.02), 0.10, 0.92);
    }
    var chipR = compositeRgb(oklchToRgb255(accentO), 0.16, effBgStrong);

    /* signature + behaviour numbers */
    var pk = pairKey(ids), pair = PAIR_SIGNATURE[pk] || null;
    if (!pair && ids.length > 2) { /* fall back to the strongest two */
      pair = PAIR_SIGNATURE[pairKey([entries[0].id, entries[1].id])] || null;
    }
    var signature = pair ? pair[1] : (FAM_SIGNATURE[top.g.fam] || 'soft-breath');
    var fam = top.g.fam;
    var blobSpeed = clamp((0.35 + E * 1.5) * (fam === 'horror' ? 0.55 : fam === 'comedy' ? 1.25 : fam === 'music' ? 1.45 : fam === 'animation' ? 1.2 : 1), 0.15, 3.2);
    var blobAmp = clamp(0.55 + E * 0.75 + (fam === 'comedy' ? 0.35 : fam === 'animation' ? 0.2 : 0) - (fam === 'horror' ? 0.18 : 0), 0.25, 1.9);
    var particleCount = Math.round(clamp(22 + E * 85 + WO * 65 + T * 14 +
      (signature.indexOf('fireflies') > -1 ? 45 : 0) + (signature.indexOf('ash') > -1 ? -8 : 0), 8, 230));
    var vignette = clamp((isLight ? 0.10 : 0.30) + T * 0.42 + (fam === 'horror' ? 0.12 : 0), 0.04, 0.85);
    var grain = clamp(0.10 + (1 - E) * 0.22 + (fam === 'documentary' ? 0.28 : fam === 'history' ? 0.18 : fam === 'horror' ? 0.12 : 0), 0.03, 0.55);
    var glowI = clamp(0.30 + WO * 0.85 + E * 0.25, 0.15, 1.6);
    if (leadV) {
      blobSpeed = clamp(leadV.blobSpeed * (0.7 + E * 0.6), 0.1, 3.4);
      blobAmp = clamp(leadV.blobAmp * (0.75 + E * 0.5), 0.15, 2.0);
      if (leadV.effect === 'tight') vignette = Math.max(vignette, 0.78);
      if (leadV.effect === 'grain') grain = clamp(grain + 0.14, 0.03, 0.6);
    }
    var moodName = nameMood({ brightness: B, warmth: W, tension: T, energy: E, wonder: WO });

    var primName = hueName(primaryH), partName = hueName(partnerH), accName = hueName(accentH);
    var qualifier = isLight ? 'pale ' + primName : (B < 0.28 ? 'midnight ' + primName : 'deep ' + primName);
    var warmWord = W > 0.62 ? 'warm ' : W < 0.38 ? 'cool ' : '';
    var look = qualifier + ' with ' + warmWord + partName + ' light' + (duotone ? ' and ' + accName + ' fire' : '');
    var genreNames = ids.map(function (id) { return GENRES[id].name; });

    return {
      bg1: cssOf(bg1), bg2: cssOf(bg2), bg3: cssOf(bg3),
      glass: cssOf(glassO, glassA), glassStrong: cssOf(glassO, Math.min(1, glassA + 0.14)),
      line: cssOf(inkO, 0.20),
      ink: cssOf(inkO), muted: cssOf(inkO, mutedA), faint: cssOf(inkO, faintA),
      accent: cssOf(accentO), accentText: cssOf(accentTextO), onAccent: cssOf(onAccentO),
      accent2: cssOf(accent2),
      blobA: cssOf(blobA), blobB: cssOf(blobB), blobC: cssOf(blobC),
      glow: cssOf(accent2, clamp(0.35 + WO * 0.3, 0.3, 0.62)), particle: cssOf(blobC),
      chip: rgb255ToHex(chipR[0], chipR[1], chipR[2]), chipInk: cssOf(inkO),
      blobSpeed: blobSpeed, blobAmp: blobAmp, particleCount: particleCount,
      vignette: vignette, grain: grain, glowI: glowI,
      patternIntensity: clamp(0.45 + WO * 0.55, 0.3, 1),
      drift: clamp(0.4 + E * 1.2, 0.3, 2.2),
      signature: signature, pairName: pair ? pair[0] : null,
      vibe: vibes[0] ? vibes[0].id : null,
      vibes: vibes.map(function (x) { return { id: x.id, strength: x.strength }; }),
      effect: leadV ? leadV.effect : null, blobScale: leadV ? leadV.blobScale : 1,
      mood: moodName, moodLabel: moodName.replace(/-/g, ' '),
      look: look, duotone: duotone, isLight: isLight,
      genreNames: genreNames,
      hues: { primary: primaryH, partner: partnerH, accent: accentH },
      posterHues: posterHues
    };
  }

  var COLOR_KEYS = ['bg1', 'bg2', 'bg3', 'glass', 'glassStrong', 'line', 'ink', 'muted', 'faint',
    'accent', 'accentText', 'onAccent', 'accent2', 'blobA', 'blobB', 'blobC', 'glow', 'particle', 'chip', 'chipInk'];
  var NUM_KEYS = ['blobSpeed', 'blobAmp', 'particleCount', 'vignette', 'grain', 'glowI', 'patternIntensity', 'drift'];

  /* OKLCH blend along the shortest hue arc — never through grey. */
  function blend(themeA, themeB, t) {
    t = clamp(t, 0, 1);
    var out = {};
    COLOR_KEYS.forEach(function (k) {
      var a = parseColor(themeA[k]), b = parseColor(themeB[k]);
      var o = blendOklch(a.o, b.o, t), al = lerp(a.a, b.a, t);
      out[k] = cssOf(o, al);
    });
    NUM_KEYS.forEach(function (k) { out[k] = lerp(themeA[k] || 0, themeB[k] || 0, t); });
    var src = t < 0.5 ? themeA : themeB;
    out.signature = src.signature; out.pairName = src.pairName;
    out.vibe = src.vibe; out.vibes = src.vibes; out.effect = src.effect; out.blobScale = src.blobScale;
    out.mood = src.mood; out.moodLabel = src.moodLabel; out.look = src.look;
    out.duotone = src.duotone; out.isLight = src.isLight; out.genreNames = src.genreNames;
    out.hues = src.hues; out.posterHues = src.posterHues;
    return out;
  }

  /* Dominant non-neutral palette of an image (element, canvas or URL; CORS-safe callers only).
     Resolves to [] on any failure — callers fall back to genre colour alone. */
  function posterPalette(image) {
    function sample(img) {
      try {
        var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!w || !h) return [];
        var S = 48, cv = document.createElement('canvas'); cv.width = cv.height = S;
        var ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, S, S);
        var data = ctx.getImageData(0, 0, S, S).data;
        var buckets = Object.create(null);
        for (var i = 0; i < data.length; i += 4) {
          var r = data[i], g = data[i + 1], b = data[i + 2];
          if (data[i + 3] < 200) continue;
          var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          var sat = mx ? (mx - mn) / mx : 0, li = (mx + mn) / 510;
          if (sat < 0.14 || li < 0.07 || li > 0.93) continue;
          var key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          var bk = buckets[key] || (buckets[key] = { n: 0, r: 0, g: 0, b: 0, sat: 0 });
          bk.n++; bk.r += r; bk.g += g; bk.b += b; bk.sat += sat;
        }
        var list = Object.keys(buckets).map(function (k) {
          var bk = buckets[k];
          return { hex: rgb255ToHex(bk.r / bk.n, bk.g / bk.n, bk.b / bk.n), score: bk.n * (0.35 + bk.sat / bk.n) };
        }).filter(function (x) { return x.score > 4; }).sort(function (a, b) { return b.score - a.score; });
        var out = [], seen = [];
        for (var j = 0; j < list.length && out.length < 3; j++) {
          var o = hexToOklch(list[j].hex), dup = false;
          for (var q = 0; q < seen.length; q++) if (hueDist(o.h, seen[q]) < 28) dup = true;
          if (!dup) { out.push(list[j].hex); seen.push(o.h); }
        }
        return out;
      } catch (e) { return []; }
    }
    if (typeof image === 'string') {
      return new Promise(function (res) {
        var img = new Image(); img.crossOrigin = 'anonymous';
        img.onload = function () { res(sample(img)); };
        img.onerror = function () { res([]); };
        img.src = image;
      });
    }
    if (image && (image.tagName === 'IMG' || image.tagName === 'CANVAS')) {
      if (image.tagName === 'IMG' && !image.complete) {
        return new Promise(function (res) {
          image.addEventListener('load', function () { res(sample(image)); }, { once: true });
          image.addEventListener('error', function () { res([]); }, { once: true });
        });
      }
      return Promise.resolve(sample(image));
    }
    return Promise.resolve([]);
  }

  var api = {
    themeFor: themeFor, blend: blend, nameMood: nameMood, posterPalette: posterPalette,
    GENRES: GENRES, NAMED_MOODS: NAMED_MOODS, FAM_SIGNATURE: FAM_SIGNATURE,
    _internals: { hexToOklch: hexToOklch, oklchToHex: oklchToHex, parseColor: parseColor,
      contrastOfRgb: contrastOfRgb, compositeRgb: compositeRgb, oklchToRgb255: oklchToRgb255, cssOf: cssOf }
  };
  global.ThemeEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

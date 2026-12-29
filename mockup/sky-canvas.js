/* Movify sky preview — canvas-baked textures: feathery cirrus, soft
   placeholder clouds (shown until the raymarched bake lands), glow disc and
   one small sprite texture per genre particle type. Classic script so the
   page still opens from file://. */
window.SkyCanvas = (() => {
  function mulberry(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function mk(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  /* Feathery cirrus: many short curved tapered strokes clustered along a few
     wispy, slightly diagonal bands (no full-width scan lines). */
  function bakeCirrus(seed) {
    const W = 1024, H = 256, rnd = mulberry(seed * 104729 + 7);
    const cv = mk(W, H), ctx = cv.getContext('2d');
    ctx.lineCap = 'round';
    for (let band = 0; band < 5; band++) {
      const by = H * (.18 + band * .17) + (rnd() - .5) * 18;
      const bx = rnd() * W * .55, bl = 260 + rnd() * 380, drift = (rnd() - .5) * 26;
      for (let i = 0; i < 90; i++) {
        const t = rnd();
        const x = bx + t * bl, y = by + drift * t + (rnd() - .5) * 16;
        const len = 14 + rnd() * 46, segs = 4;
        for (let s = 0; s < segs; s++) {
          const f = s / segs;
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.05 + rnd() * 0.13 * (1 - Math.abs(f - .4))).toFixed(3) + ')';
          ctx.lineWidth = (1 - f * .7) * (1.6 + rnd() * 2.2);
          ctx.beginPath();
          ctx.moveTo(x + len * f * .8, y + Math.sin(f * 2.2) * 3);
          ctx.lineTo(x + len * (f + .22), y + Math.sin((f + .22) * 2.2) * 3 + (rnd() - .5) * 2);
          ctx.stroke();
        }
      }
    }
    return cv;
  }

  /* Soft placeholder puff used until a raymarched variant is baked. R = lit
     shade (bright top-left), alpha = coverage, matching the cloud shader's
     canvas encoding. */
  function bakePlaceholder(seed) {
    const W = 384, H = 288, rnd = mulberry(seed * 7919 + 13);
    const cv = mk(W, H), ctx = cv.getContext('2d');
    const puffs = [];
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      puffs.push({ x: W * (.18 + t * .64) + (rnd() - .5) * 60, y: H * (.62 - Math.sin(t * Math.PI) * .2 - rnd() * .22), r: 44 + rnd() * 58 });
    }
    for (const p of puffs) {
      const g = ctx.createRadialGradient(p.x - p.r * .3, p.y - p.r * .35, 2, p.x, p.y, p.r);
      g.addColorStop(0, 'rgba(255,255,255,.5)'); g.addColorStop(.7, 'rgba(230,230,230,.28)'); g.addColorStop(1, 'rgba(200,200,200,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill();
    }
    return cv;
  }

  function bakeGlow() {
    const cv = mk(128, 128), ctx = cv.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.4, 'rgba(255,255,255,.32)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    return cv;
  }

  function bakePetal() {
    const cv = mk(64, 64), ctx = cv.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.7, 'rgba(255,255,255,.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.save(); ctx.translate(32, 32); ctx.scale(1, .55); ctx.rotate(.5);
    ctx.beginPath(); ctx.arc(0, 0, 26, 0, 6.2832); ctx.fill(); ctx.restore();
    return cv;
  }

  const PARTICLE_TEX = {};
  function bakeParticleTexture(type) {
    if (PARTICLE_TEX[type]) return PARTICLE_TEX[type];
    const cv = mk(64, 64), ctx = cv.getContext('2d');
    const soft = (inner, outer) => {
      const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
      g.addColorStop(0, inner); g.addColorStop(.55, outer); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    };
    if (type === 'petal') { PARTICLE_TEX[type] = bakePetal(); return PARTICLE_TEX[type]; }
    if (type === 'mist') soft('rgba(255,255,255,.55)', 'rgba(255,255,255,.22)');
    else if (type === 'mote' || type === 'dust') soft('rgba(255,255,255,.95)', 'rgba(255,255,255,.35)');
    else if (type === 'firefly') { soft('rgba(255,255,255,1)', 'rgba(255,255,255,.3)'); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(32, 32, 5, 0, 6.2832); ctx.fill(); }
    else if (type === 'ember' || type === 'spark') { soft('rgba(255,255,255,1)', 'rgba(255,255,255,.25)'); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(32, 32, 3.4, 0, 6.2832); ctx.fill(); }
    else if (type === 'ash') soft('rgba(255,255,255,.8)', 'rgba(255,255,255,.3)');
    else if (type === 'seed') { ctx.fillStyle = '#fff'; ctx.save(); ctx.translate(32, 32); ctx.rotate(.6); ctx.beginPath(); ctx.roundRect(-16, -9, 32, 18, 6); ctx.fill(); ctx.restore(); }
    else if (type === 'bubble') {
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(32, 32, 22, 0, 6.2832); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.beginPath(); ctx.arc(24, 22, 4, 0, 6.2832); ctx.fill();
    } else if (type === 'ring') {
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(32, 32, 20, 0, 6.2832); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 10;
      ctx.beginPath(); ctx.arc(32, 32, 20, 0, 6.2832); ctx.stroke();
    } else if (type === 'rain') {
      const g = ctx.createLinearGradient(0, 4, 0, 60);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(30, 2, 4, 60);
    } else soft('rgba(255,255,255,.9)', 'rgba(255,255,255,.3)');
    PARTICLE_TEX[type] = cv;
    return cv;
  }

  const NOISE_GLSL = `
  vec3 mod289(vec3 x){return x - floor(x*(1.0/289.0))*289.0;}
  vec4 mod289(vec4 x){return x - floor(x*(1.0/289.0))*289.0;}
  vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314*r;}
  float snoise(vec3 v){
    const vec2 C = vec2(1.0/6.0, 1.0/3.0); const vec4 D = vec4(0.0,0.5,1.0,2.0);
    vec3 i = floor(v + dot(v, C.yyy)); vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz); vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy); vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx; vec3 x2 = x0 - i2 + C.yyy; vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(i.z + vec4(0.0,i1.z,i2.z,1.0)) + i.y + vec4(0.0,i1.y,i2.y,1.0)) + i.x + vec4(0.0,i1.x,i2.x,1.0));
    float n_ = 0.142857142857; vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z); vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy; vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy,y.xy); vec4 b1 = vec4(x.zw,y.zw);
    vec4 s0 = floor(b0)*2.0 + 1.0; vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy; vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
    vec3 p0 = vec3(a0.xy,h.x); vec3 p1 = vec3(a0.zw,h.y); vec3 p2 = vec3(a1.xy,h.z); vec3 p3 = vec3(a1.zw,h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)), 0.0); m = m*m;
    return 42.0 * dot(m*m, vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
  }`;
  return { NOISE_GLSL, bakeCirrus, bakePlaceholder, bakeGlow, bakeParticleTexture };
})();

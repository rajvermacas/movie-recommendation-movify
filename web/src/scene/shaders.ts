export const NOISE_GLSL = `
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

export const SKY_GLSL = `
float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vnoise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),f.x),mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),f.x),f.y);
}
float fbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<5;i++){s+=a*vnoise(p);p=p*2.02+vec2(13.7,9.1);a*=0.5;} return s; }
vec3 skyColor(vec2 uv, float t, vec3 cTop, vec3 cBot, vec3 cCloud, vec3 cSun, float sunI, int effect, float patI, float vig, float grainAmt){
  vec3 col = mix(cTop, cBot, smoothstep(0.0,1.0, uv.y*0.65 + uv.x*0.35));
  float n1 = fbm(uv*2.6 + vec2(t*0.008, -t*0.006));
  float n2 = fbm(uv*4.1 - vec2(t*0.006, t*0.009) + n1*0.6);
  float cloud = smoothstep(0.43,0.86,n1*0.6+n2*0.55);
  vec3 pastel = mix(cCloud, cBot, n2*0.45);
  col = mix(col, pastel, cloud*0.42);
  float sun = exp(-length((uv - vec2(0.78,0.78))*vec2(1.1,1.4))*3.0);
  col += cSun*sun*sunI;
  col += cTop*exp(-length(uv-vec2(0.14,0.25))*2.6)*0.08;
  float ang = atan(uv.y-0.78, uv.x-0.74);
  float dist = length((uv-vec2(0.74,0.78))*vec2(1.15,1.45));
  /* signature patterns (one branch per frame, cheap) */
  if(effect==1){ /* fog: low drifting bands */
    float f = fbm(vec2(uv.x*3.0 + t*0.02, uv.y*7.0 - t*0.008));
    col = mix(col, cCloud, smoothstep(0.35,0.85,f)*0.5*patI*(0.4+0.6*(1.0-uv.y)));
  } else if(effect==2){ /* blinds: venetian slats + a moving light gap */
    float slat = smoothstep(0.35,0.9, sin(uv.y*46.0 + sin(t*0.11)*1.5)*0.5+0.5);
    float gap = exp(-abs(fract(uv.y*0.5 - t*0.03)-0.5)*7.0);
    col *= 1.0 - slat*0.30*patI;
    col += cSun*gap*0.16*patI;
  } else if(effect==3){ /* sheen: diagonal light sweep */
    float d = uv.x*0.7 + uv.y*0.7 + sin(t*0.25)*0.25;
    col += cCloud*exp(-abs(d-1.0)*3.5)*0.22*patI;
  } else if(effect==5){ /* bloom: soft radial petals */
    float b = exp(-dist*2.2) * (0.6+0.4*sin(ang*3.0+t*0.15));
    col += mix(cSun,cCloud,0.5)*b*0.30*patI;
  } else if(effect==7){ /* streaks: fast horizontal speed lines */
    float s = vnoise(vec2(uv.x*30.0 - t*2.6, uv.y*90.0));
    col += cCloud*smoothstep(0.78,0.98,s)*0.20*patI;
  } else if(effect==9){ /* burst: rotating rays from the sun point */
    float rays = sin(ang*14.0 - t*0.35)*0.5+0.5;
    col += cSun*pow(rays,3.0)*exp(-dist*2.4)*0.55*patI;
  } else if(effect==10){ /* scan-grid: bent grid + pulse wave */
    vec2 g = abs(fract(vec2(uv.x*26.0, uv.y*15.0 + sin(uv.x*6.0+t*0.7)*0.25))-0.5);
    float line = smoothstep(0.46,0.5,max(g.x,g.y));
    float pulse = exp(-abs(uv.x - fract(t*0.12))*6.0);
    col += cSun*(line*0.10 + pulse*0.14)*patI;
  } else if(effect==11){ /* rain: fine diagonal fall */
    float r = vnoise(vec2(uv.x*160.0 + uv.y*40.0, uv.y*26.0 + t*3.2));
    col *= 1.0 - smoothstep(0.82,0.99,r)*0.22*patI;
  } else if(effect==12){ /* soft-rain: gentler */
    float r = vnoise(vec2(uv.x*110.0 + uv.y*30.0, uv.y*18.0 + t*1.7));
    col *= 1.0 - smoothstep(0.85,0.99,r)*0.16*patI;
    col += cCloud*0.05*patI;
  } else if(effect==16){ /* ripples: concentric rings from sun point */
    float rp = sin(dist*36.0 - t*2.2)*0.5+0.5;
    col += cCloud*pow(rp,3.0)*exp(-dist*1.8)*0.22*patI;
  } else if(effect==17){ /* columns: vertical courtroom bands */
    float c = sin(uv.x*24.0)*0.5+0.5;
    col *= 1.0 - smoothstep(0.55,0.95,c)*0.20*patI;
    col += cSun*exp(-abs(uv.y-0.85)*4.0)*0.06*patI;
  } else if(effect==18){ /* lamp: warm pools of light in the dark */
    float p1 = exp(-length((uv-vec2(0.30,0.72))*vec2(1.2,1.6))*3.2);
    float p2 = exp(-length((uv-vec2(0.72,0.58))*vec2(1.2,1.6))*3.6);
    float flick = 0.9 + 0.1*sin(t*7.0)*sin(t*3.1);
    col += cSun*(p1*0.55 + p2*0.42)*flick*patI;
    col *= 0.92;
  } else if(effect==19){ /* prairie: horizon band + wind */
    float hz = smoothstep(0.62,0.42,abs(uv.y-0.46));
    float wind = fbm(vec2(uv.x*5.0 - t*0.35, uv.y*22.0));
    col = mix(col, cSun*0.85+cCloud*0.15, hz*0.35*patI);
    col += cCloud*smoothstep(0.6,0.9,wind)*0.14*patI*smoothstep(0.15,0.5,uv.y);
  } else if(effect==20){ /* fold: warped folding grid */
    vec2 w = uv + vec2(sin(uv.y*7.0+t*0.4), cos(uv.x*7.0-t*0.3))*0.045;
    vec2 g = abs(fract(w*vec2(15.0,10.0))-0.5);
    float line = smoothstep(0.44,0.5,max(g.x,g.y));
    col += mix(cSun,cCloud,0.5)*line*0.20*patI;
    col *= 1.0 + (w.x-uv.x)*0.8;
  } else if(effect==21){ /* godrays: shafts from top */
    float a2 = atan(uv.x-0.5, uv.y-1.05);
    float rays = sin(a2*16.0 + t*0.05)*0.5+0.5;
    col += cSun*pow(rays,2.0)*(1.0-uv.y)*0.30*patI;
  } else if(effect==22){ /* paper grain: fibrous noise + vignette warmth */
    float fb = vnoise(uv*vec2(60.0,240.0));
    col *= 1.0 - fb*0.18*patI;
  } else if(effect==25){ /* stars: twinkling points up top */
    vec2 sp = floor(uv*vec2(180.0,110.0));
    float h = hash21(sp);
    float tw = 0.6+0.4*sin(t*(1.0+h*3.0)+h*40.0);
    float star = step(0.997,h)*tw*smoothstep(0.25,0.7,uv.y);
    col += vec3(1.0)*star*0.8*patI;
  }
  col *= 1.0 - vig*smoothstep(0.42,1.0,length((uv-0.5)*vec2(1.25,1.5)));
  col += (hash21(floor(uv*420.0))-0.5)*grainAmt*0.14;
  return col;
}`;

export const SKY_VERTEX_SHADER =
  'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.9999,1.0); }';

export const SKY_FRAGMENT_SHADER =
  'uniform float uTime; uniform vec3 uSkyTop,uSkyBot,uCloud,uSun; uniform float uSunI; uniform int uEffect; uniform float uPatI,uVig,uGrain; varying vec2 vUv;\n' +
  SKY_GLSL +
  'void main(){ gl_FragColor=vec4(skyColor(vUv,uTime,uSkyTop,uSkyBot,uCloud,uSun,uSunI,uEffect,uPatI,uVig,uGrain),1.0); }';

export const BLOB_VERTEX_SHADER =
  NOISE_GLSL +
  `
  uniform float uTime; uniform float uSplash; uniform float uPointer; uniform vec2 uPointerDir;
  uniform float uAmp; uniform float uFlowSpeed; uniform float uHueShift;
  varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vFlow;
  vec3 dispPos(vec3 p){
    float t = uTime * 0.16 * uFlowSpeed;
    float n = (snoise(p * 0.85 + vec3(t, -t * 0.6, t * 0.4)) * 0.055
            + snoise(p * 1.7 - vec3(t * 0.5, t * 0.4, -t * 0.4)) * 0.012) * uAmp;
    float wave = sin(p.y * 3.0 - uTime * 3.0) * uSplash * 0.07 + uSplash * 0.05;
    wave += sin(p.x * 4.0 + uTime * (0.6 + uHueShift * 2.2)) * uHueShift * 0.045;
    float bulge = pow(max(0.0,dot(p,normalize(vec3(uPointerDir,0.6)))),3.0) * uPointer * 0.05;
    return p * (2.95 + n + wave + bulge);
  }
  void main(){
    vec3 p = normalize(position);
    vec3 up = abs(p.y) < 0.9 ? vec3(0.0,1.0,0.0) : vec3(1.0,0.0,0.0);
    vec3 t1 = normalize(cross(up,p)); vec3 t2 = cross(p,t1);
    float e = 0.012;
    vec3 p0 = dispPos(p), p1 = dispPos(normalize(p + t1*e)), p2 = dispPos(normalize(p + t2*e));
    vec3 nrm = normalize(cross(p1-p0, p2-p0));
    vFlow = snoise(p * 1.4 + vec3(uTime*0.18, -uTime*0.13, 0.0));
    vP = p; vN = normalize(normalMatrix * nrm);
    vec4 mv = modelViewMatrix * vec4(p0,1.0); vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

export const BLOB_FRAGMENT_SHADER = `
  uniform float uTime; uniform float uSplash;
  uniform vec3 uBlue,uPink,uYellow,uDeep;
  varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vFlow;
  void main(){
    vec3 N = normalize(vN), V = normalize(vV);
    float ndv = max(dot(N,V),0.0);
    float fres = pow(1.0 - ndv, 3.0);
    vec3 P = normalize(vP);
    vec3 fd = normalize(vec3(cos(uTime*0.07)*0.92, 0.38 + 0.18*sin(uTime*0.11), sin(uTime*0.07)*0.35));
    float s = dot(P, fd) + 0.08*sin(uTime*0.20 + P.y*1.6 - P.x*1.2);
    vec3 inner = mix(uBlue, uPink, smoothstep(-0.72, 0.82, s));
    float yd = dot(P, normalize(vec3(0.25, 0.90, 0.45)));
    inner = mix(inner, uYellow, smoothstep(0.88, 0.99, yd) * 0.28);
    vec3 L1 = normalize(vec3(-0.5,0.85,0.7));
    float ndl = max(dot(N,L1),0.0);
    vec3 col = inner * (0.84 + 0.26*ndl);
    vec3 rim = mix(uBlue, uPink, clamp(0.5 + 0.5*s + fres*0.4, 0.0, 1.0));
    rim = mix(rim, vec3(1.0), 0.45);
    col = mix(col, rim, fres * 0.62);
    vec3 L2 = normalize(vec3(0.75,0.3,0.55));
    vec3 H1 = normalize(L1+V), H2 = normalize(L2+V);
    col += vec3(1.0) * (pow(max(dot(N,H1),0.0), 260.0)*0.65 + pow(max(dot(N,H1),0.0), 22.0)*0.06);
    col += uYellow * pow(max(dot(N,H2),0.0), 60.0) * 0.12;
    col += uPink * fres * uSplash * 0.18;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }`;

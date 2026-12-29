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
vec3 skyColor(vec2 uv, float t, vec3 cTop, vec3 cBot, vec3 cCloud, vec3 cSun, float sunI, int effect, float patI, float vig, float grainAmt, vec3 eraA, vec3 eraB, float eraC, float tEra, vec3 eraTint, float eraRed){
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
  /* era layer (second layer, after the vibe pattern; eraA=classic/70s/80s, eraB=90s/00s/10s, eraC=20s) */
  vec3 tintHi=eraTint*1.7+vec3(0.20,0.05,0.05);
  vec3 tintMid=eraTint*1.3+vec3(0.12,0.03,0.03);
  if(eraA.x>0.001){ float w=eraA.x; /* classic: clean silver/ivory field, one projector cone, few scratches/dust */
    vec3 flatg=mix(cTop,cBot, smoothstep(0.0,1.0, uv.y*0.65+uv.x*0.35));
    col=mix(col, flatg, 0.40*w);
    float lum=dot(col,vec3(0.299,0.587,0.114));
    col=mix(col, vec3(lum*1.06,lum*0.99,lum*0.87), 0.28*w*(1.0-eraRed*0.65));
    float flick=0.95+0.05*sin(tEra*5.3)*sin(tEra*1.9+1.7);
    float coneAxis=mix(0.82,0.38,1.0-uv.y);
    float cone=exp(-abs(uv.x-coneAxis)*2.3)*smoothstep(1.05,0.20,uv.y)*flick;
    vec3 coneCol=mix(vec3(1.0,0.96,0.89), tintHi, eraRed);
    col+=coneCol*cone*0.20*w;
    float scr=vnoise(vec2(uv.x*380.0, uv.y*2.0-tEra*0.10));
    col+=vec3(1.0)*smoothstep(0.95,0.995,scr)*0.05*w;
    float dust=vnoise(vec2(uv.x*140.0, uv.y*90.0+floor(tEra*0.8)*7.0));
    col+=vec3(1.0)*smoothstep(0.86,0.98,dust)*0.05*w;
    col*=1.0-0.18*w*smoothstep(0.38,1.05,length((uv-0.5)*vec2(1.30,1.60)));
  }
  if(eraA.y>0.001){ float w=eraA.y; /* 70s: lifted faded blacks, big warm leaks, broad curved retro stripes */
    float lum=dot(col,vec3(0.299,0.587,0.114));
    col+=vec3(0.095,0.080,0.050)*(1.0-smoothstep(0.0,0.80,lum))*w;
    col=mix(col, vec3(lum*1.07,lum*1.0,lum*0.87), 0.20*w);
    col=mix(col, col*vec3(0.95,1.04,0.84), (1.0-smoothstep(0.0,0.65,lum))*0.18*w);
    float leak1=exp(-length((uv-vec2(0.12+0.03*sin(tEra*0.07),0.88))*vec2(1.3,1.8))*1.45);
    float leak2=exp(-length((uv-vec2(0.92,0.18+0.02*cos(tEra*0.06)))*vec2(1.3,1.8))*1.45);
    vec3 leakCol=mix(vec3(1.0,0.78,0.46), tintHi, eraRed);
    col+=leakCol*(leak1*0.45+leak2*0.30)*w;
    float band=sin((uv.y*3.1+uv.x*1.3+0.55*sin(uv.x*4.0+tEra*0.05))*3.14159);
    vec3 stripeCol=mix(vec3(1.0,0.80,0.48), tintMid, eraRed);
    col+=stripeCol*smoothstep(0.45,1.0,band)*0.22*w;
    col*=1.0-smoothstep(0.45,1.0,-band)*0.10*w;
    float band2=sin((uv.y*7.0-uv.x*2.0+0.4*sin(uv.y*5.0+tEra*0.04))*3.14159);
    col+=stripeCol*smoothstep(0.70,1.0,band2)*0.06*w;
  }
  if(eraA.z>0.001){ float w=eraA.z; /* 80s: synthwave horizon, striped sun, perspective grid, scanlines */
    float hz=exp(-abs(uv.y-0.42)*6.0);
    vec3 hzCol=mix(vec3(1.0,0.18,0.72), vec3(0.10,0.85,1.0), smoothstep(0.05,0.95,uv.x));
    col+=hzCol*hz*0.30*w;
    vec2 sc=uv-vec2(0.60,0.50);
    float sd=length(sc*vec2(1.0,1.25));
    float sunDisc=1.0-smoothstep(0.155,0.17,sd);
    float stripes=1.0;
    if(sc.y<0.0){ stripes=smoothstep(0.15,0.5,sin(sc.y*140.0)*0.5+0.5); }
    vec3 sunCol=mix(vec3(1.0,0.25,0.65), vec3(1.0,0.55,0.85), smoothstep(0.35,0.68,uv.y));
    col=mix(col, sunCol, sunDisc*stripes*0.38*w);
    float py=0.42-uv.y;
    if(py>0.0){
      float perspX=(uv.x-0.5)/max(py,0.07);
      float gridX=smoothstep(0.90,1.0,sin(perspX*9.0)*0.5+0.5);
      float gridY=smoothstep(0.88,1.0,sin((log(max(py,0.012))*5.0-tEra*0.35)*3.14159)*0.5+0.5);
      float grid=max(gridX,gridY)*smoothstep(0.03,0.18,py);
      vec3 gridCol=mix(vec3(1.0,0.20,0.75), vec3(0.10,0.85,1.0), smoothstep(0.0,1.0,uv.x));
      col+=gridCol*grid*0.22*w;
    }
    float scan=step(0.5,fract(uv.y*220.0));
    col*=1.0-scan*0.055*w;
  }
  if(eraB.x>0.001){ float w=eraB.x; /* 90s: VHS colour bleeding, slow tracking band, tape noise, soft shapes */
    float bleed=vnoise(vec2(uv.x*16.0-tEra*0.12, uv.y*80.0));
    col=mix(col, mix(cSun,cCloud,bleed), smoothstep(0.58,0.90,bleed)*0.22*w);
    col+=vec3(0.10,0.0,0.06)*(bleed-0.5)*w;
    float ty=fract(tEra*0.045+0.15);
    float band=exp(-abs(uv.y-ty)*7.0);
    col+=vec3(0.90,0.92,0.97)*band*0.20*w;
    col*=1.0-band*0.06*w;
    float edge=exp(-abs(uv.y-ty-0.055)*22.0);
    col*=1.0-edge*0.13*w;
    float tn=hash21(vec2(floor(uv.x*160.0), floor(uv.y*120.0)+floor(tEra*0.9)*131.0));
    col+=(tn-0.5)*0.05*w;
    float ring1=1.0-smoothstep(0.0,0.03,abs(length((uv-vec2(0.16,0.80))*vec2(1.2,1.6))-0.11));
    float ring2=1.0-smoothstep(0.0,0.03,abs(length((uv-vec2(0.86,0.22))*vec2(1.2,1.6))-0.08));
    float bar=(1.0-smoothstep(0.0,0.04,abs((uv.x-0.78)*0.7+(uv.y-0.72)*0.7)))*step(uv.x,0.92)*step(0.62,uv.x);
    col+=mix(vec3(0.10,0.80,0.75),tintMid,eraRed)*ring1*0.22*w;
    col+=mix(vec3(0.62,0.35,1.0),tintHi,eraRed)*ring2*0.22*w;
    col+=mix(vec3(0.95,0.55,0.95),tintMid,eraRed)*bar*0.14*w;
  }
  if(eraB.y>0.001){ float w=eraB.y; /* 00s: chrome sheen bands, crisp star flare + ghosts, round glossy orbs */
    vec3 orbCol=mix(vec3(0.62,0.94,1.0), tintMid, eraRed);
    vec3 flareCol=mix(vec3(0.70,0.97,1.0), tintHi, eraRed);
    float sheenD=uv.x*0.65+uv.y*0.85+0.06*sin(tEra*0.18);
    float sheen=exp(-abs(sheenD-0.95)*3.0);
    float sheen2=exp(-abs(sheenD-0.45)*5.0);
    col+=mix(cCloud, orbCol,0.45)*sheen*0.20*w;
    col+=mix(cCloud, orbCol,0.35)*sheen2*0.10*w;
    float fd=length((uv-vec2(0.78,0.78))*vec2(1.5,1.5));
    float core=1.0-smoothstep(0.015,0.05,fd);
    col+=mix(vec3(1.0),flareCol,0.35)*core*0.50*w;
    col+=flareCol*exp(-fd*3.2)*0.30*w;
    float streakH=exp(-abs(uv.y-0.78)*48.0)*exp(-abs(uv.x-0.78)*3.2);
    float streakV=exp(-abs(uv.x-0.78)*48.0)*exp(-abs(uv.y-0.78)*3.2);
    col+=flareCol*(streakH*0.30+streakV*0.16)*w;
    float g1=exp(-abs(length(uv-vec2(0.58,0.60))-0.07)*18.0);
    float g2=exp(-abs(length(uv-vec2(0.42,0.45))-0.05)*18.0);
    float g3=exp(-abs(length(uv-vec2(0.28,0.32))-0.09)*18.0);
    vec3 g1c=mix(vec3(0.45,0.90,1.0),tintHi,eraRed);
    vec3 g2c=mix(vec3(0.95,0.45,0.85),tintMid,eraRed);
    vec3 g3c=mix(vec3(1.0,0.80,0.45),tintMid,eraRed);
    col+=(g1c*g1*0.10+g2c*g2*0.08+g3c*g3*0.08)*w;
    /* crisp round orbs with rim + highlight, two scales */
    {
      vec2 gp=uv*5.0; vec2 id=floor(gp); vec2 f=fract(gp);
      vec2 cen=vec2(0.32+0.36*hash21(id*1.31), 0.32+0.36*hash21(id*2.17));
      float rad=0.16+0.14*hash21(id*3.71);
      float dd=length((f-cen)*vec2(1.5,1.0));
      float on=step(0.35,hash21(id*5.13));
      float orb=(1.0-smoothstep(rad-0.02,rad,dd))*on;
      float rim=orb*(1.0-smoothstep(rad*0.55,rad,dd));
      vec2 hl=cen+vec2(-rad*0.38,rad*0.38);
      float hi=(1.0-smoothstep(0.04,0.10,length((f-hl)*vec2(1.5,1.0))))*orb;
      col+=(orbCol*orb*0.10+orbCol*rim*0.12+vec3(1.0)*hi*0.22)*w;
    }
    {
      vec2 gp=uv*9.0; vec2 id=floor(gp); vec2 f=fract(gp);
      vec2 cen=vec2(0.35+0.30*hash21(id*1.97), 0.35+0.30*hash21(id*2.71));
      float rad=0.13+0.09*hash21(id*4.23);
      float dd=length((f-cen)*vec2(1.5,1.0));
      float on=step(0.45,hash21(id*6.31));
      float orb=(1.0-smoothstep(rad-0.015,rad,dd))*on;
      vec2 hl=cen+vec2(-rad*0.38,rad*0.38);
      float hi=(1.0-smoothstep(0.03,0.07,length((f-hl)*vec2(1.5,1.0))))*orb;
      col+=(orbCol*orb*0.08+vec3(1.0)*hi*0.16)*w;
    }
  }
  if(eraB.z>0.001){ float w=eraB.z; /* 10s: teal shadows / warm highlights, wide soft bokeh discs, flat gradient */
    float lum=dot(col,vec3(0.299,0.587,0.114));
    float tealAmt=(1.0-eraRed*0.85);
    vec3 tealShadow=vec3(lum*0.72,lum*1.04,lum*1.12);
    col=mix(col, mix(col,tealShadow,0.55), (1.0-smoothstep(0.0,0.65,lum))*0.38*w*tealAmt);
    vec3 warmHigh=vec3(lum*1.13,lum*1.02,lum*0.84);
    col=mix(col, mix(col,warmHigh,0.55), smoothstep(0.55,0.92,lum)*0.36*w);
    vec2 bp=uv*3.0; vec2 bid=floor(bp); vec2 bf=fract(bp);
    vec2 bc=vec2(0.30+0.40*hash21(bid*1.9),0.30+0.40*hash21(bid*2.9));
    float br=0.30+0.20*hash21(bid*4.3);
    float bd2=length((bf-bc)*vec2(1.5,1.0));
    float bok=(1.0-smoothstep(br-0.16,br,bd2))*step(0.12,hash21(bid*6.1));
    vec3 bkCol=mix(vec3(1.0,0.86,0.62),vec3(0.62,0.92,1.0),step(0.5,hash21(bid*7.7)));
    bkCol=mix(bkCol,tintMid,eraRed);
    col+=bkCol*bok*0.34*w;
    float bk2=smoothstep(0.62,0.90,n1*0.65+n2*0.5);
    col+=mix(cSun,cCloud,0.5)*bk2*0.08*w;
    col+=vec3(0.0,0.035,0.04)*(1.0-smoothstep(0.0,0.6,lum))*w*tealAmt;
    col+=vec3(0.045,0.018,0.0)*smoothstep(0.5,0.9,lum)*w;
    vec3 flatg=mix(cTop,cBot, smoothstep(0.0,1.0,uv.y*0.7+uv.x*0.3));
    col=mix(col,flatg,0.20*w);
  }
  if(eraC>0.001){ float w=eraC; /* 20s: smooth aurora/mesh veils, crisp and clean */
    float curt=smoothstep(0.40,0.95,uv.y)*(0.5+0.5*sin(uv.x*20.0+2.5*sin(uv.x*4.0+tEra*0.07)+tEra*0.05));
    col+=mix(cCloud,cSun,0.35)*curt*0.09*w;
    float veil=exp(-length((uv-vec2(0.28+0.04*sin(tEra*0.05),0.72))*vec2(1.2,1.6))*2.2);
    col+=mix(cSun,cCloud,0.6)*veil*0.14*w;
    vec3 mesh=mix(cTop,cBot, smoothstep(0.0,1.0,uv.y*0.65+uv.x*0.35));
    col=mix(col,mesh,0.13*w);
  }
  col *= 1.0 - vig*smoothstep(0.42,1.0,length((uv-0.5)*vec2(1.25,1.5)));
  col += (hash21(floor(uv*420.0))-0.5)*grainAmt*0.14;
  return col;
}`;

export const SKY_VERTEX_SHADER =
  'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.9999,1.0); }';

export const SKY_FRAGMENT_SHADER =
  'uniform float uTime; uniform vec3 uSkyTop,uSkyBot,uCloud,uSun; uniform float uSunI; uniform int uEffect; uniform float uPatI,uVig,uGrain; uniform vec3 uEraA,uEraB,uEraTint; uniform float uEraC,uEraTime,uEraRed; varying vec2 vUv;\n' +
  SKY_GLSL +
  'void main(){ gl_FragColor=vec4(skyColor(vUv,uTime,uSkyTop,uSkyBot,uCloud,uSun,uSunI,uEffect,uPatI,uVig,uGrain,uEraA,uEraB,uEraC,uEraTime,uEraTint,uEraRed),1.0); }';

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

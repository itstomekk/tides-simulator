(function () {
  'use strict';
  var D = window.TIDE, A = window.Astro, $ = function (id) { return document.getElementById(id); }, RAD = Math.PI / 180, TAU = 2 * Math.PI, HOUR = 36e5, DAY = 864e5;
  var NX = D.nx, NY = D.ny, NC = NX * NY, RES = 180 / NY, K = D.tides.length, MISS = -32768;
  var ALL = -1, FLOW = [], FIELD = []; // FLOW: the same for currents in mm/s, east re, im, north re, im
  // FIELD[k]: Int16, millimetres, 4 numbers per cell: simulation re, im, EOT20 re, im
  function bytes(b64) { var s = atob(b64), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  function inflate(b64) { return new Response(new Blob([bytes(b64)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
  function bit(b, i) { return (b[i >> 3] >> (7 - (i & 7))) & 1; }
  // Stored as differences between neighbouring cells, low bytes then high bytes, one part after another.
  function unpack(b, mask) {
    var out = new Int16Array(4 * NC), q = 4 * NC;
    for (var c = 0; c < 4; c++) for (var i = 0, v = 0; i < NC; i++) {
      var n = c * NC + i; v = (v + (b[n] | b[n + q] << 8)) << 16 >> 16;
      out[4 * i + c] = bit(mask[c >> 1], i) ? v : MISS;
    }
    return out;
  }

  function vec(lat, lon) { var c = Math.cos(lat * RAD); return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function basis() {
    var a = S.lat * RAD, o = S.lon * RAD;
    return [[-Math.sin(o), Math.cos(o), 0], [-Math.sin(a) * Math.cos(o), -Math.sin(a) * Math.sin(o), Math.cos(a)], vec(S.lat, S.lon)];
  }
  function toGrid(v) {
    var p = D.pole[1] * RAD, t = (90 - D.pole[0]) * RAD, x = Math.cos(p) * v[0] + Math.sin(p) * v[1], y = -Math.sin(p) * v[0] + Math.cos(p) * v[1];
    var x1 = Math.cos(t) * x - Math.sin(t) * v[2], z1 = Math.sin(t) * x + Math.cos(t) * v[2];
    return [(Math.asin(Math.max(-1, Math.min(1, z1))) / RAD + 90) / RES - 0.5, (Math.atan2(y, x1) / RAD + 180) / RES - 0.5];
  }
  // complex tide in metres at a place: k tide number; f 0 simulation, 1 EOT20, 2 textbook, 3 error
  function at(lat, lon, k, f) {
    if (f === 2) { var T = D.tides[k], a = T.eq * (T.sp === 2 ? Math.pow(Math.cos(lat * RAD), 2) : Math.sin(2 * lat * RAD)); return [a * Math.cos(T.sp * lon * RAD), a * Math.sin(T.sp * lon * RAD)]; }
    if (f === 3) { var s = at(lat, lon, k, 0), r = at(lat, lon, k, 1); return s && r ? [s[0] - r[0], s[1] - r[1]] : null; }
    return pick(FIELD[k], toGrid(vec(lat, lon)), 2 * f, 2);
  }
  function pick(F, g, off, len) { // weighted mean of the four nearest cells, sea only
    var j = Math.floor(g[0]), i0 = Math.floor(g[1]), ws = 0, out = [0, 0, 0, 0].slice(0, len), q;
    for (var dj = 0; dj < 2; dj++) for (var di = 0; di < 2; di++) {
      var n = 4 * (Math.max(0, Math.min(NY - 1, j + dj)) * NX + (i0 + di + NX) % NX) + off;
      if (F[n] === MISS) continue;
      var w = (dj ? g[0] - j : 1 - g[0] + j) * (di ? g[1] - i0 : 1 - g[1] + i0);
      ws += w; for (q = 0; q < len; q++) out[q] += w * F[n + q];
    }
    return ws > 1e-3 ? out.map(function (x) { return x / ws / 1000; }) : null;
  }
  // Currents at one place for the chosen tides: list of [tide, east re, im, north re, im], or null on land
  function flowAt(lat, lon, c) {
    var g = toGrid(vec(lat, lon)), out = tidesOf(c).map(function (k) { var q = pick(FLOW[k], g, 0, 4); return q && [k].concat(q); });
    return out[0] ? out : null;
  }
  function speed(fl, a) { var e = 0, n = 0; fl.forEach(function (q) { var t = a[q[0]], C = t.f * Math.cos(t.a), s = t.f * Math.sin(t.a); e += q[1] * C - q[2] * s; n += q[3] * C - q[4] * s; }); return [e, n]; }  // m/s
  function shift(fl, a) { var e = 0, n = 0; fl.forEach(function (q) { var t = a[q[0]], w = D.tides[q[0]].w, C = t.f * Math.cos(t.a) / w, s = t.f * Math.sin(t.a) / w; e += q[1] * s + q[2] * C; n += q[3] * s + q[4] * C; }); return [e, n]; } // metres from its middle place
  function travel(fl, ms) { // longest distance between two points of the path within 25 hours, metres
    var p = [], best = 0; for (var h = 0; h <= 25; h += 0.5) p.push(shift(fl, A.tides(ms + (h - 12.5) * HOUR)));
    for (var d = 0; d < 180; d += 10) { var c = Math.cos(d * RAD), s = Math.sin(d * RAD), v = p.map(function (q) { return q[0] * c + q[1] * s; }); best = Math.max(best, Math.max.apply(null, v) - Math.min.apply(null, v)); }
    return best;
  }
  function tidesOf(c) { return c === ALL ? D.tides.map(function (_, k) { return k; }) : [c]; }
  // height curve maker for one place: returns h(ms) or null on land
  function curve(lat, lon, c, f) {
    var ks = tidesOf(c), z = ks.map(function (k) { return at(lat, lon, k, f); });
    if (z.some(function (q) { return !q; })) return null;
    return function (ms) { var a = A.tides(ms), h = 0; ks.forEach(function (k, n) { h += a[k].f * (z[n][0] * Math.cos(a[k].a) - z[n][1] * Math.sin(a[k].a)); }); return h; };
  }
  function period(k) { return TAU / D.tides[k].w / 3600; }
  function lag(z, lon, k) { var a = (D.tides[k].sp * lon * RAD - Math.atan2(z[1], z[0])) % TAU; if (a < 0) a += TAU; return a / TAU * period(k); }
  function extremes(h, from, to) { // high and low waters, 6-minute steps refined by a parabola
    var st = 6 * 6e4, out = [], a = h(from - st), b = h(from);
    for (var t = from; t < to; t += st) {
      var c = h(t + st);
      if ((b > a && b >= c) || (b < a && b <= c)) { var x = 0.5 * (a - c) / (a - 2 * b + c || 1e-9); out.push({ t: t + x * st, h: b - 0.25 * (a - c) * x, high: b > a }); }
      a = b; b = c;
    }
    return out;
  }
  function midnight(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return +d; }

  var S = { lat: 12, lon: -65, zoom: 1, now: Date.now(), t0: 0, days: 3, play: false, c: ALL, v: 0, show: [0], lines: [0], step: 0, hub: null, place: { lat: 9.1, lon: -83.8, name: 'Uvita' } };
  S.t0 = midnight(S.now);

  var VS = '#version 300 es\nin vec2 a;out vec2 p;void main(){p=a;gl_Position=vec4(a,0.,1.);}';
  var FS = ['#version 300 es', 'precision highp float;precision highp int;precision highp isampler2DArray;precision highp sampler2D;',
    '#define K ' + K, 'in vec2 p;out vec4 o;uniform isampler2DArray F,C;uniform sampler2D L;uniform vec3 E,N,V;uniform float zoom,px,full;uniform int src,sel,view;',
    'uniform vec2 pole,dim,rot[K],day[K],hour[K];uniform float eq[K];uniform int sp[K];const float PI=3.14159265359,TAU=6.28318530718;',
    'vec2 cm(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}',
    'vec3 divc(float v){v=clamp(v,-1.,1.);float a=pow(abs(v),.75);vec3 m=vec3(.955,.945,.91);',
    ' vec3 q=v>0.?vec3(.90,.55,.20):vec3(.25,.60,.66),e=v>0.?vec3(.50,.13,.05):vec3(.03,.20,.33);return a<.5?mix(m,q,a*2.):mix(q,e,a*2.-1.);}',
    'vec3 seq(float v){v=sqrt(clamp(v,0.,1.));vec3 a=vec3(.955,.945,.91),b=vec3(.45,.72,.70),c=vec3(.10,.40,.48),d=vec3(.16,.08,.25);',
    ' return v<.4?mix(a,b,v/.4):v<.75?mix(b,c,(v-.4)/.35):mix(c,d,(v-.75)/.25);}',
    'vec3 lagc(float v){v=fract(v);vec3 a=vec3(.17,.25,.55),b=vec3(.16,.60,.65),c=vec3(.95,.93,.85),d=vec3(.88,.63,.23),e=vec3(.72,.27,.16);',
    ' return v<.2?mix(a,b,v/.2):v<.4?mix(b,c,(v-.2)/.2):v<.6?mix(c,d,(v-.4)/.2):v<.8?mix(d,e,(v-.6)/.2):mix(e,a,(v-.8)/.2);}',
    'void main(){vec2 s=p/zoom*1.02;float r2=dot(s,s),r=sqrt(r2),edge=px*1.02/zoom;if(r>1.+edge){o=vec4(0.);return;}',
    ' float zz=sqrt(max(0.,1.-r2));vec3 g=normalize(s.x*E+s.y*N+zz*V);float lat=asin(clamp(g.z,-1.,1.)),lon=atan(g.y,g.x);',
    ' float P=pole.y,t=PI/2.-pole.x,x=cos(P)*g.x+sin(P)*g.y,y=-sin(P)*g.x+cos(P)*g.y,x1=cos(t)*x-sin(t)*g.z,z1=sin(t)*x+cos(t)*g.z;',
    ' vec2 c=vec2(atan(y,x1)+PI,asin(clamp(z1,-1.,1.))+PI/2.)*dim.y/PI-.5,b=floor(c),w=c-b;',
    ' vec2 z[K];bool ok=true;',
    ' for(int k=0;k<K;k++){z[k]=vec2(0.);if(sel>=0&&k!=sel)continue;',
    '  if(src==2){float a=eq[k]*(sp[k]==2?cos(lat)*cos(lat):sin(2.*lat)),q=float(sp[k])*lon;z[k]=a*vec2(cos(q),sin(q));continue;}',
    '  vec3 m=vec3(0.),e=vec3(0.);for(int j=0;j<2;j++)for(int i=0;i<2;i++){',
    '   ivec4 f=texelFetch(F,ivec3((int(b.x)+i+int(dim.x))%int(dim.x),clamp(int(b.y)+j,0,int(dim.y)-1),k),0);float q=(i==1?w.x:1.-w.x)*(j==1?w.y:1.-w.y);',
    '   if(f.x!=-32768)m+=q*vec3(vec2(f.xy),1.);if(f.z!=-32768)e+=q*vec3(vec2(f.zw),1.);}',
    '  vec2 zm=m.xy/max(m.z,1e-3)*.001,ze=e.xy/max(e.z,1e-3)*.001;if((src!=1&&m.z<1e-3)||(src!=0&&e.z<1e-3))ok=false;',
    '  z[k]=src==0?zm:src==1?ze:zm-ze;}',
    ' vec3 col=vec3(.80,.79,.76);',
    ' if(view==3){vec2 fl=vec2(0.);ok=true;for(int k=0;k<K;k++){if(sel>=0&&k!=sel)continue;vec4 s4=vec4(0.);float ws=0.;',
    '  for(int j=0;j<2;j++)for(int i=0;i<2;i++){ivec4 f=texelFetch(C,ivec3((int(b.x)+i+int(dim.x))%int(dim.x),clamp(int(b.y)+j,0,int(dim.y)-1),k),0);',
    '   float q=(i==1?w.x:1.-w.x)*(j==1?w.y:1.-w.y);if(f.x!=-32768){s4+=q*vec4(f);ws+=q;}}',
    '  if(ws<1e-3){ok=false;break;}s4*=.001/ws;fl+=vec2(cm(s4.xy,rot[k]).x,cm(s4.zw,rot[k]).x);}if(ok)col=seq(length(fl));}',
    ' else if(ok){if(view==0){float h=0.;for(int k=0;k<K;k++)h+=cm(z[k],rot[k]).x;col=divc(h/full);}',
    '  else if(sel<0){vec2 q[K];for(int k=0;k<K;k++)q[k]=cm(z[k],day[k]);float a=0.,d=0.,hi=-1e9,lo=1e9;',
    '   for(int n=0;n<26;n++){float h=0.;for(int k=0;k<K;k++){h+=q[k].x;q[k]=cm(q[k],hour[k]);}',
    '    if(n>1&&((d>=a&&d>=h)||(d<=a&&d<=h))){float u=a-2.*d+h;float top=abs(u)>1e-7?d-.125*(a-h)*(a-h)/u:d;hi=max(hi,top);lo=min(lo,top);}hi=max(hi,h);lo=min(lo,h);a=d;d=h;}',
    '   col=seq((hi-lo)/(3.*full));}',
    '  else{vec2 q=z[sel];float amp=length(q);if(view==2)col=lagc((float(sp[sel])*lon-atan(q.y,q.x))/TAU);',
    '   else{col=seq(2.*amp/(3.*full));if(src!=3&&amp>1e-5){vec2 u=q/amp;float wd=(length(dFdx(u))+length(dFdy(u)))*6./PI,h=atan(u.y,u.x)*6./PI,e=abs(fract(h+.5)-.5);',
    '    if(wd<.6)col=mix(col,vec3(1.),.85*(1.-smoothstep(wd*.5,wd*1.4,e)));}}}}',
    ' float ld=textureLod(L,vec2(lon/TAU+.5,lat/PI+.5),0.).r,lw=clamp(px/zoom*160.,.06,.5);',
    ' col=mix(col,vec3(.42,.40,.37),smoothstep(.5-lw,.5+lw,ld));col*=mix(.62,1.,pow(zz,.45));o=vec4(col,1.)*(1.-smoothstep(1.-edge,1.+edge,r));}'].join('\n');

  var SCALE = D.tides.map(function (t) { return { M2: 1, S2: 0.5, N2: 0.25, K2: 0.15, K1: 0.5, O1: 0.4, P1: 0.15, Q1: 0.08 }[t.name]; });
  function full() { return S.c === ALL ? 1.5 : SCALE[S.c]; }

  // One hidden WebGL canvas paints all four globes in turn, so the tide data sits in graphics memory only once.
  var canv = [].slice.call(document.querySelectorAll('[data-globe]')), paint;
  function painter() {
    var cv = document.createElement('canvas'), gl = cv.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error('WebGL2 missing');
    function sh(t, s) { var x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; }
    var pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(pr, 'a'), u = {}; gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    function U(n) { return u[n] || (u[n] = gl.getUniformLocation(pr, n)); }
    function par(t, f) { gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, f); gl.texParameteri(t, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(t, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    [[gl.TEXTURE0, FIELD], [gl.TEXTURE2, FLOW]].forEach(function (q) {
      gl.activeTexture(q[0]); gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA16I, NX, NY, K, 0, gl.RGBA_INTEGER, gl.SHORT, null);
      q[1].forEach(function (f, k) { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, NX, NY, 1, gl.RGBA_INTEGER, gl.SHORT, f); }); par(gl.TEXTURE_2D_ARRAY, gl.NEAREST);
    });
    var lb = bytes(D.land), land = new Uint8Array(D.landNx * D.landNy); for (var i = 0; i < land.length; i++) land[i] = bit(lb, i) ? 255 : 0;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, D.landNx, D.landNy, 0, gl.RED, gl.UNSIGNED_BYTE, land); par(gl.TEXTURE_2D, gl.LINEAR);
    gl.uniform1i(U('F'), 0); gl.uniform1i(U('L'), 1); gl.uniform1i(U('C'), 2); gl.uniform2f(U('pole'), D.pole[0] * RAD, D.pole[1] * RAD); gl.uniform2f(U('dim'), NX, NY);
    gl.uniform1fv(U('eq'), D.tides.map(function (t) { return t.eq; })); gl.uniform1iv(U('sp'), D.tides.map(function (t) { return t.sp; }));
    gl.uniform2fv(U('hour'), [].concat.apply([], D.tides.map(function (t) { return [Math.cos(t.w * 3600), Math.sin(t.w * 3600)]; })));
    function turn(ms) { return [].concat.apply([], A.tides(ms).map(function (q) { return [q.f * Math.cos(q.a), q.f * Math.sin(q.a)]; })); }
    return function () {
      var first = canv.filter(function (c) { return c.clientWidth; })[0]; if (!first) return; // window without width; resize draws again
      var n = Math.max(2, Math.round(first.clientWidth * Math.min(2, window.devicePixelRatio || 1))), b = basis();
      if (cv.width !== n) { cv.width = n; cv.height = n; }
      gl.viewport(0, 0, n, n); gl.uniform3fv(U('E'), b[0]); gl.uniform3fv(U('N'), b[1]); gl.uniform3fv(U('V'), b[2]);
      gl.uniform1f(U('zoom'), S.zoom); gl.uniform1f(U('px'), 2 / n); gl.uniform1f(U('full'), full()); gl.uniform1i(U('sel'), S.c); gl.uniform1i(U('view'), S.v);
      gl.uniform2fv(U('rot'), turn(S.now)); gl.uniform2fv(U('day'), turn(S.now - 12.5 * HOUR));
      canv.forEach(function (c) {
        if (!c.clientWidth) return;
        gl.uniform1i(U('src'), +c.dataset.globe); gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (c.width !== n) { c.width = n; c.height = n; }
        var x = c.getContext('2d'); x.clearRect(0, 0, n, n); x.drawImage(cv, 0, 0);
        if (S.v === 3) water(x, n, b); else if (S.hub && S.v === 1 && S.c === 0 && +c.dataset.globe === 0) hours(x, n, b);
      });
    };
  }

  // Patches of water going back and forth. Paths are stretched, the same everywhere, so that shelves can be seen.
  var homes = { key: '', list: [] };
  function stretch() { return 120 / S.zoom; }
  function patches(n, b) {
    var key = [S.lat, S.lon, S.zoom, n, S.c].join(); if (homes.key === key) return homes.list;
    var N = Math.round(2400 * S.zoom * S.zoom), out = [], k = S.zoom / 1.02, G = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < N; i++) {
      var z = 1 - (2 * i + 1) / N, r = Math.sqrt(1 - z * z), v = [r * Math.cos(i * G), r * Math.sin(i * G), z];
      if (dot(v, b[2]) < 0.12) continue; var x = dot(v, b[0]) * k, y = dot(v, b[1]) * k; if (Math.abs(x) > 1 || Math.abs(y) > 1) continue;
      var lat = Math.asin(z) / RAD, lon = Math.atan2(v[1], v[0]) / RAD, fl = flowAt(lat, lon, S.c); if (!fl) continue;
      var e = [-v[1] / r, v[0] / r, 0], q = [-z * v[0] / r, -z * v[1] / r, r], s = k * n / 2;
      out.push({ x: n / 2 * (1 + x), y: n / 2 * (1 - y), fl: fl, m: [dot(e, b[0]) * s, dot(q, b[0]) * s, -dot(e, b[1]) * s, -dot(q, b[1]) * s] });
    }
    homes = { key: key, list: out }; return out;
  }
  function water(x, n, b) {
    var list = patches(n, b), px = n / x.canvas.clientWidth, ex = stretch() / 6.371e6, ts = [], P = new Path2D(), H = new Path2D(), i;
    for (i = 7; i >= 0; i--) ts.push(A.tides(S.now - i * 0.45 * HOUR));
    list.forEach(function (h) {
      var X = 0, Y = 0; ts.forEach(function (a, i) { var d = shift(h.fl, a); X = h.x + ex * (h.m[0] * d[0] + h.m[1] * d[1]); Y = h.y + ex * (h.m[2] * d[0] + h.m[3] * d[1]); if (i) P.lineTo(X, Y); else P.moveTo(X, Y); });
      H.moveTo(X + 1.9 * px, Y); H.arc(X, Y, 1.9 * px, 0, TAU);
    });
    x.lineCap = x.lineJoin = 'round'; x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 3 * px; x.stroke(P); x.strokeStyle = '#26231f'; x.lineWidth = 1.3 * px; x.stroke(P); x.fillStyle = '#fff'; x.fill(H); x.lineWidth = px; x.stroke(H);
    var fl = flowAt(S.place.lat, S.place.lon, S.c), v = vec(S.place.lat, S.place.lon); if (!fl || dot(v, b[2]) < 0.1) return;
    var u = speed(fl, A.tides(S.now)), la = S.place.lat * RAD, lo = S.place.lon * RAD, e = [-Math.sin(lo), Math.cos(lo), 0], q = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)], s = S.zoom / 1.02 * n / 2;
    var x0 = n / 2 + dot(v, b[0]) * s, y0 = n / 2 - dot(v, b[1]) * s, L = 0.55 * n / 2, dx = L * (u[0] * dot(e, b[0]) + u[1] * dot(q, b[0])), dy = -L * (u[0] * dot(e, b[1]) + u[1] * dot(q, b[1])), len = Math.hypot(dx, dy);
    if (len < 5 * px) return; var a = Math.atan2(dy, dx), hd = Math.min(len * 0.6, 11 * px), R = new Path2D(); R.moveTo(x0, y0); R.lineTo(x0 + dx, y0 + dy);
    [2.6, -2.6].forEach(function (w) { R.moveTo(x0 + dx, y0 + dy); R.lineTo(x0 + dx + hd * Math.cos(a + w), y0 + dy + hd * Math.sin(a + w)); });
    x.strokeStyle = '#fff'; x.lineWidth = 7 * px; x.stroke(R); x.strokeStyle = '#c4261d'; x.lineWidth = 3.5 * px; x.stroke(R);
  }
  // Numbers 1 to 12 on the lines around a still point, in the order in which high water reaches them.
  function ring(hub) {
    var out = [], last = null, p = vec(hub.lat, hub.lon), la = hub.lat * RAD, lo = hub.lon * RAD, e = [-Math.sin(lo), Math.cos(lo), 0], q = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)], C = Math.cos(hub.r * RAD), s = Math.sin(hub.r * RAD);
    for (var d = 0; d <= 360; d++) {
      var v = [0, 1, 2].map(function (i) { return C * p[i] + s * (Math.cos(d * RAD) * e[i] + Math.sin(d * RAD) * q[i]); }), z = at(Math.asin(v[2]) / RAD, Math.atan2(v[1], v[0]) / RAD, 0, 0); if (!z) { last = null; continue; }
      var t = ((-Math.atan2(z[1], z[0]) * 6 / Math.PI) % 12 + 12) % 12; if (last !== null) { var a = Math.floor(last), b = Math.floor(t); if (a !== b && Math.abs(t - last) < 6) out.push({ v: v, n: Math.max(a, b) || 12, d: d }); else if (a !== b) out.push({ v: v, n: 12, d: d }); }
      last = t;
    }
    return out;
  }
  function hours(x, n, b) {
    var px = n / x.canvas.clientWidth, s = S.zoom / 1.02 * n / 2; x.font = 'bold ' + 14 * px + 'px Georgia,serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    ring(S.hub).forEach(function (q) { if (dot(q.v, b[2]) < 0.2) return; var X = n / 2 + dot(q.v, b[0]) * s, Y = n / 2 - dot(q.v, b[1]) * s; x.strokeStyle = '#fbfaf6'; x.lineWidth = 5 * px; x.strokeText(q.n, X, Y); x.fillStyle = '#26231f'; x.fillText(q.n, X, Y); });
  }
  // Where the average Moon (tide 0) or Sun (tide 1) stands overhead: the side nearer to the real one.
  function overhead(k, ms) {
    var real = A.bodies(ms)[k ? 'sun' : 'moon'].lon, lon = -A.tides(ms)[k].a / RAD / 2, d = ((real - lon) % 360 + 540) % 360 - 180;
    return ((Math.abs(d) > 90 ? lon + 180 : lon) % 360 + 540) % 360 - 180;
  }

  function mark(el, v) {
    var b = basis(), k = S.zoom / 1.02, x = dot(v, b[0]) * k, y = dot(v, b[1]) * k, on = dot(v, b[2]) > 0.03 && x * x + y * y < 0.97;
    el.style.display = on ? 'block' : 'none'; el.style.left = 50 + 50 * x + '%'; el.style.top = 50 - 50 * y + '%';
  }
  var body = null;
  function markAll() {
    body = A.bodies(S.now); var real = S.c === ALL && S.v === 0;
    canv.forEach(function (c) {
      var st = c.parentNode, q = function (s) { return st.querySelector(s); };
      if (real) { mark(q('.moon'), vec(body.moon.lat, body.moon.lon)); mark(q('.sun'), vec(body.sun.lat, body.sun.lon)); } else { q('.moon').style.display = 'none'; q('.sun').style.display = 'none'; if (S.v === 0 && S.c >= 0 && S.c < 2) mark(q(S.c ? '.sun' : '.moon'), vec(0, overhead(S.c, S.now))); }
      if (S.place.none) q('.pin').style.display = 'none'; else mark(q('.pin'), vec(S.place.lat, S.place.lon));
    });
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], two = function (n) { return (n < 10 ? '0' : '') + n; };
  function clock(ms) { var d = new Date(ms); return two(d.getHours()) + ':' + two(d.getMinutes()); }
  function dayName(ms) { var d = new Date(ms); return d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear(); }
  function iso(ms) { var d = new Date(ms); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function phaseName(p) { return ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'][Math.round(p / 45) % 8]; }
  function deg(p) { return Math.abs(p.lat).toFixed(1) + '\u00b0' + (p.lat < 0 ? 'S' : 'N') + ' ' + Math.abs(p.lon).toFixed(1) + '\u00b0' + (p.lon < 0 ? 'W' : 'E'); }
  var shownDay = 0;
  function draw() {
    if (!paint) return;
    paint(); markAll();
    var u = new Date(S.now), span = S.days * 24;
    live();
    $('clock').textContent = dayName(S.now) + ', ' + clock(S.now) + ' your time'; $('utc').textContent = two(u.getUTCHours()) + ':' + two(u.getUTCMinutes()) + ' UTC, ' + phaseName(body.phase);
    $('time').max = span * 10; $('time').value = (S.now - S.t0) / HOUR * 10;
    var cur = $('cursor'); if (cur) { var x = 50 + (S.now - S.t0) / HOUR / span * (chartW - 60); cur.setAttribute('x1', x); cur.setAttribute('x2', x); }
    if (S.step < 0 && midnight(S.now) !== shownDay) placePanel();
  }

  function m(x) { return Math.abs(x) < 0.995 ? Math.round(x * 100) + ' cm' : x.toFixed(2) + ' m'; }
  function signed(x) { return (x < 0 ? '\u2212' : '+') + Math.abs(x).toFixed(2) + ' m'; }
  function hm(h) { var t = Math.round(h * 60); return Math.floor(t / 60) + ' h ' + two(t % 60) + ' min'; }
  var chartW = 0;
  function placePanel() {
    var p = S.place, c = S.c, d0 = midnight(S.now); shownDay = d0;
    $('where').textContent = (p.name ? p.name + ', ' : '') + deg(p);
    var hs = [0, 1, 2].map(function (f) { return curve(p.lat, p.lon, c, f); }), head = '', rows = '', err = '';
    if (!hs[0] || !hs[1]) { $('where').textContent = 'No tide data at ' + deg(p) + ' (land, or water smaller than a model cell). Tap open sea.'; $('chart').innerHTML = ''; $('fact').textContent = ''; }
    else {
      var e2 = 0; tidesOf(c).forEach(function (k) { var d = at(p.lat, p.lon, k, 3); e2 += (d[0] * d[0] + d[1] * d[1]) / 2; });
      err = 'Typical difference between simulation and satellite map here: ' + (100 * Math.sqrt(e2)).toFixed(1) + ' cm.';
      if (c === ALL) {
        var d1 = new Date(d0); d1.setDate(d1.getDate() + 1); var a = extremes(hs[1], d0, +d1), b = extremes(hs[0], d0 - 5 * HOUR, +d1 + 5 * HOUR);
        head = '<tr><th>' + dayName(d0) + '</th><th colspan="2">satellite map</th><th colspan="2">simulation</th></tr>';
        rows = a.map(function (q) {
          var near = b.filter(function (r) { return r.high === q.high; }).sort(function (x, y) { return Math.abs(x.t - q.t) - Math.abs(y.t - q.t); })[0];
          var ok = near && Math.abs(near.t - q.t) < 5 * HOUR;
          return '<tr><td>' + (q.high ? 'High' : 'Low') + '</td><td>' + clock(q.t) + '</td><td>' + signed(q.h) + '</td><td>' + (ok ? clock(near.t) + (near.t < d0 ? ' day before' : near.t >= +d1 ? ' next day' : '') : 'none') + '</td><td>' + (ok ? signed(near.h) : '') + '</td></tr>';
        }).join('');
        err += ' Heights are above or below the mean sea level, times are in your own time zone (' + (Intl.DateTimeFormat().resolvedOptions().timeZone || 'local') + '). The satellite map is the better guess. Wind and weather are not in it.';
      } else {
        var T = D.tides[c]; head = '<tr><th></th><th>range</th><th>high water after ' + T.puller + '</th></tr>';
        rows = [0, 1, 2].map(function (f) { var z = at(p.lat, p.lon, c, f); return '<tr><td>' + ['Simulation', 'Satellite map', 'Textbook'][f] + '</td><td>' + m(2 * Math.hypot(z[0], z[1])) + '</td><td>' + hm(lag(z, p.lon, c)) + '</td></tr>'; }).join('');
      }
      chart(hs); $('fact').innerHTML = S.step >= 0 && STEPS[S.step].fact ? STEPS[S.step].fact(hs) : '';
    }
    $('ptHead').innerHTML = head; $('ptBody').innerHTML = rows; $('ptErr').textContent = err;
  }
  function chart(hs) {
    if (!S.lines.length) { $('chart').innerHTML = ''; return; }
    var W = chartW = Math.max(240, $('chart').clientWidth), N = S.days * 24 * (S.days > 7 ? 2 : 4), span = S.days * DAY, top = 0.02, col = ['#a8650c', '#1f6f78', '#7b8494'];
    var draws = S.lines, v = hs.map(function (h, q) { if (draws.indexOf(q) < 0) return []; var a = []; for (var n = 0; n <= N; n++) { var y = h(S.t0 + n / N * span); a.push(y); top = Math.max(top, Math.abs(y)); } return a; });
    var X = function (n) { return 50 + n / N * (W - 60); }, Y = function (y) { return 80 - y / top * (S.days === 1 ? 44 : S.days > 7 && S.step >= 0 ? 58 : 66); }, out = '<line x1="50" x2="' + (W - 10) + '" y1="80" y2="80" stroke="#d9d4c6"/>';
    if (S.days > 7 && S.step >= 0) swings(hs[0]).forEach(function (q, i) { var x = X((q[0] - S.t0) / span * N), w = (W - 60) / 30; out += '<rect x="' + x + '" y="0" width="' + w + '" height="146" fill="' + (i ? '#d5e5e4' : '#f0d9b8') + '"/><text text-anchor="middle" x="' + (x + w / 2) + '" y="12">' + (i ? 'smallest' : 'biggest') + '</text>'; });
    var step = S.days > 7 ? 7 : 1, line = function (x, s) { out += '<line x1="' + x + '" x2="' + x + '" y1="10" y2="146" stroke="#e6e1d4"/><text x="' + (x + 3) + '" y="' + (S.days === 1 ? 163 : 158) + '">' + (x < W - 38 ? s : '') + '</text>'; };
    if (S.days === 1) [0, 6, 12, 18].forEach(function (h) { line(X(h / 24 * N), two(h) + ':00'); });
    else for (var d = 0; d < S.days; d += step) { var dt = new Date(S.t0); dt.setDate(dt.getDate() + d); var x = X((dt - S.t0) / span * N); line(x, dt.getDate() + ' ' + MON[dt.getMonth()]); }
    out += '<text x="2" y="' + (Y(top) + 4) + '">+' + m(top) + '</text><text x="2" y="84">mean</text><text x="2" y="' + (Y(-top) + 4) + '">\u2212' + m(top) + '</text>';
    [2, 0, 1].filter(function (q) { return draws.indexOf(q) >= 0; }).forEach(function (q) { out += '<polyline fill="none" stroke-width="' + (S.days > 7 ? 1.1 : 2.2) + '" stroke="' + col[q] + '"' + (q === 2 ? ' stroke-dasharray="4 4"' : '') + ' points="' + v[q].map(function (h, n) { return X(n).toFixed(1) + ',' + Y(h).toFixed(1); }).join(' ') + '"/>'; });
    if (S.step >= 0) out += '<text x="50" y="194">' + (draws.length > 1 ? '' : 'sea level at the red ring') + '</text>';
    if (S.days === 1) extremes(hs[draws[0]], S.t0, S.t0 + DAY).forEach(function (q) { var x = Math.max(80, Math.min(W - 40, X((q.t - S.t0) / DAY * N))); out += '<circle cx="' + X((q.t - S.t0) / DAY * N) + '" cy="' + Y(q.h) + '" r="4" fill="#26231f"/><text text-anchor="middle" class="halo" x="' + x + '" y="' + (Y(q.h) + (q.high ? -8 : 18)) + '">' + (q.high ? 'high ' : 'low ') + clock(q.t) + '</text>'; });
    if (S.days > 7) for (var h = 0, was = A.bodies(S.t0).phase; h < S.days * 24; h += 3) {
      var ph = A.bodies(S.t0 + h * HOUR).phase, k4 = Math.floor(ph / 90); if (k4 === Math.floor(was / 90)) { was = ph; continue; } was = ph;
      var mx = Math.min(W - 40, X(h / 24 / S.days * N)); out += '<circle cx="' + mx + '" cy="173" r="5" stroke="#26231f" fill="' + (k4 === 0 ? '#26231f' : '#fff') + '"/>' + (k4 % 2 ? '<path d="M' + mx + ' 168a5 5 0 0 ' + (k4 === 1 ? 0 : 1) + ' 0 10z" fill="#26231f"/>' : '') + '<text x="' + (mx + 9) + '" y="177">' + ['new', 'half', 'full', 'half'][k4] + '</text>';
    }
    out += '<line id="cursor" y1="10" y2="146" stroke="#26231f"/>';
    if (draws.length > 1) [['simulation', 50], ['satellite map', 128], ['textbook', 222]].forEach(function (t, q) { if (draws.indexOf(q) >= 0) out += '<text x="' + t[1] + '" y="194" style="fill:' + ['#8f5408', '#1f6f78', '#5a6578'][q] + '">' + t[0] + '</text>'; });
    $('chart').setAttribute('viewBox', '0 0 ' + W + ' 200'); $('chart').innerHTML = out;
  }
  function legend() {
    var one = S.c !== ALL, T = one ? D.tides[S.c] : null, f = full(), seen = S.v === 3 ? [0] : S.show;
    canv.forEach(function (c) { var n = seen.indexOf(+c.dataset.globe), fig = c.parentNode.parentNode; fig.hidden = n < 0; fig.style.order = n; });
    $('globes').className = 'globes n' + seen.length; $('tide').value = S.c; press(vs, vs[[0, 1, 3, 2].indexOf(S.v)]); press(ds, ds.filter(function (b) { return +b.dataset.days === S.days; })[0]);
    $('tideNote').textContent = one ? T.note : 'Pick a place below or tap the sea, then press Play. Shown are the eight strongest parts of the tide added up for the chosen date; they make up most of the real tide.';
    $('vLag').hidden = !one;
    var still = S.step >= 0 && one && (S.v === 1 || S.v === 2); $('play').hidden = $('time').hidden = still; $('clock').parentNode.hidden = still; // one tide's range does not change with time
    if (S.v === 3) {
      $('ramp').style.background = 'linear-gradient(90deg,#f4f1e8,#73b8b3 16%,#1a667a 56%,#291440)'; $('lo').textContent = 'still'; $('hi').textContent = '1 m/s or faster';
      $('scaleNote').textContent = 'Colour: how fast the water moves now, averaged from surface to bottom. White dots: patches of water, their paths drawn ' + Math.round(stretch()) + ' times longer than real. Red arrow: flow at the red ring.';
    } else if (S.v === 2) {
      $('ramp').style.background = 'linear-gradient(90deg,#2b408c,#2999a6 20%,#f2edd9 40%,#e0a13a 60%,#b8452a 80%,#2b408c)'; $('lo').textContent = '0 h'; $('hi').textContent = hm(period(S.c));
      $('scaleNote').textContent = 'How long after ' + T.puller + ' the high water arrives. The scale is a loop: its two ends are the same moment, one full tide apart. Where a tide almost vanishes the time means little. ' + (seen.length > 2 ? ' On the Difference globe it is only the timing of the leftover wave.' : '');
    } else if (S.v === 1) {
      $('ramp').style.background = 'linear-gradient(90deg,#f4f1e8,#73b8b3 16%,#1a667a 56%,#291440)'; $('lo').textContent = '0'; $('hi').textContent = m(3 * f) + ' or more';
      $('scaleNote').textContent = one ? 'Low water to high water. White lines join places with high water at the same moment, ' + (T.sp === 2 ? 'about an hour' : 'about two hours') + ' apart; they meet where this tide almost vanishes.' + (seen.length > 2 ? ' The Difference globe shows the size of the leftover wave.' : '') : 'Highest minus lowest water within about 25 hours around the chosen time.';
    } else {
      $('ramp').style.background = 'linear-gradient(90deg,#083354,#4099a8,#f4f1e8,#e68c33,#80210d)'; $('lo').textContent = 'low, \u2212' + m(f); $('hi').textContent = 'high, +' + m(f);
      $('scaleNote').textContent = (one ? (S.c === 0 ? 'White disc: the average Moon is overhead here. ' : S.c === 1 ? 'Gold disc: the average Sun is overhead here. ' : '') : 'White disc: the Moon is overhead here. Gold disc: the Sun. ') + 'Red ring: chosen place.';
    }
  }

  function text() {
    var s = D.scores, tg = s.together.deep, t = s.tides, f1 = function (x) { return x.toFixed(1); };
    $('headline').innerHTML = '<b>Height, deep ocean:</b> the simulation is typically ' + f1(tg.rms_cm) + ' cm off the satellite map, where the tide itself is about ' + tg.signal_cm.toFixed(0) + ' cm. The textbook picture of two bulges is ' + tg.textbook_cm.toFixed(0) + ' cm off, worse than assuming no tide at all. <b>Height, coasts:</b> clearly weaker, see the harbours. <b>Currents:</b> weaker still, see the buoys.';
    var row = function (n, d, al, ex) { return '<tr><td>' + n + '</td><td>' + f1(d) + ' cm</td><td>' + f1(al) + ' cm</td><td>' + (ex < 0 ? 'none' : f1(ex) + ' %') + '</td></tr>'; };
    $('scores').innerHTML = D.tides.map(function (q) { var r = t[q.name].model; return row(q.name + ', ' + q.short, r.deep.rms_cm, r.all.rms_cm, r.deep.explained_pct); }).join('') + row('<b>All eight</b>', tg.rms_cm, s.together.all.rms_cm, tg.explained_pct);
    $('gauges').innerHTML = D.dates.places.map(function (g) { return '<tr><td>' + g.name + '</td><td>' + f1(g.signal) + ' cm</td><td>' + f1(g.sim) + ' cm</td><td>' + f1(g.eot) + ' cm</td></tr>'; }).join('');
    $('gaugeNote').textContent = 'Hourly official NOAA predictions for ' + D.dates.period + ', which rest on years of readings at each harbour, against this page at the nearest model cell. Neither the simulation nor its settings used them. Half of the harbours do better than ' + f1(D.dates.median.sim) + ' cm in the simulation and ' + f1(D.dates.median.eot) + ' cm in EOT20. Eight tides cannot do better than about ' + f1(D.dates.median.gauge) + ' cm here: that much remains even with each harbour\u2019s own values for these eight, because smaller tides and the yearly weather cycle are left out.';
    var B = D.buoys.stations, nm = function (s) { return s.split(' - ')[0].replace(/&/g, '&amp;'); }, R = B.map(function (b) { return b.M2.model / b.M2.buoy; }).sort(function (a, b) { return a - b; }), W = B.map(function (b) { return b.M2.turn; }).sort(function (a, b) { return a - b; });
    $('buoys').innerHTML = B.map(function (b) { return '<tr><td>' + nm(b.name) + '</td><td>' + f1(b.M2.buoy) + ' cm/s</td><td>' + f1(b.M2.model) + ' cm/s</td><td>' + Math.round(b.M2.turn) + '\u00b0</td></tr>'; }).join('');
    $('buoyNote').textContent = 'Main Moon tide, strongest flow, at ' + B.length + ' NOAA buoys with current meters in open water 20 to 200 m deep, all off the USA. The simulation gives ' + R[0].toFixed(1) + ' to ' + R[R.length - 1].toFixed(1) + ' times the measured speed. Half of the directions agree within ' + Math.round(W[W.length >> 1]) + '\u00b0. ' + D.buoys.left_out.length + ' more buoys were left out because the model cell there is far deeper than the buoy\u2019s place.';
    var e = t.M2.energy, tot = 0; D.tides.forEach(function (q) { tot += t[q.name].energy.pull_work_TW; });
    $('physics').textContent = 'Shallow water equations on a rotating sphere, ' + s.unknowns.toLocaleString('en-US') + ' unknowns for each of the eight tides. Forces: the pull of the Moon and Sun (with the solid Earth giving way), the Earth\u2019s spin, the tide\u2019s own gravity and weight, friction on the sea bed shared by all eight tides, energy lost to waves inside the ocean over rough ground, and the twice-daily swing of air pressure. The Moon\u2019s main tide takes up ' + e.pull_work_TW.toFixed(2) + ' TW (satellite estimates: about 2.4 TW), all eight together ' + tot.toFixed(2) + ' TW. It all ends as heat.';
  }

  function press(list, on) { list.forEach(function (b) { b.setAttribute('aria-pressed', b === on); }); }
  var vs = [].slice.call(document.querySelectorAll('[data-v]')), ds = [].slice.call(document.querySelectorAll('[data-days]')), last = null;
  function setPlay(p) { S.play = p; $('play').textContent = p ? 'Pause' : 'Play'; $('play').setAttribute('aria-pressed', String(p)); if (p) { last = null; requestAnimationFrame(tick); } }
  function tick(ts) {
    if (!S.play) return;
    if (last !== null) { S.now += Math.min(100, ts - last) / 1000 * (S.days > 7 ? 24 : S.v === 3 ? 1.5 : 2.5) * HOUR; if (S.now >= S.t0 + S.days * DAY) S.now = S.t0; draw(); }
    last = ts; requestAnimationFrame(tick);
  }
  // ---------- guided tour
  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches, flight = 0;
  function fly(lat, lon, z) {
    var a = [S.lat, S.lon, S.zoom], dl = ((lon - S.lon) % 360 + 540) % 360 - 180, id = ++flight, t0 = null; if (calm || S.fast) { S.lat = lat; S.lon = lon; S.zoom = z; draw(); return; }
    requestAnimationFrame(function f(ts) {
      if (id !== flight) return; if (t0 === null) t0 = ts; var k = Math.min(1, (ts - t0) / 900), e = k * k * (3 - 2 * k);
      S.lat = a[0] + (lat - a[0]) * e; S.lon = ((a[1] + dl * e + 540) % 360) - 180; S.zoom = a[2] * Math.pow(z / a[2], e); draw(); if (k < 1) requestAnimationFrame(f);
    });
  }
  var JUNE = Date.UTC(2027, 5, 20, 12), WIND = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  function km(x) { return x < 950 ? Math.round(x / 10) * 10 + ' m' : (x / 1000).toFixed(x < 9500 ? 1 : 0) + ' km'; }
  function flowText() {
    var p = S.place, fl = flowAt(p.lat, p.lon, S.c); if (!fl) return ''; var u = speed(fl, A.tides(S.now)), v = 100 * Math.hypot(u[0], u[1]);
    return 'At the red ring the water now moves <b>' + (v < 0.05 ? 'hardly at all' : WIND[Math.round((Math.atan2(u[0], u[1]) / RAD + 360) / 45) % 8] + ' at ' + (v < 9.95 ? v.toFixed(1) : v.toFixed(0)) + ' cm/s') + '</b>. The two farthest points of its path that day are about <b>' + km(travel(fl, midnight(S.now) + 12 * HOUR)) + '</b> apart.';
  }
  function live() { $('flow').innerHTML = S.v === 3 ? flowText() : ''; }
  function rangeAt(lat, lon, f) { var z = at(lat, lon, 0, f); return z ? 2 * Math.hypot(z[0], z[1]) : 0; }
  function highs(h, days) { var n = 0, e = extremes(h, S.t0, S.t0 + days * DAY); e.forEach(function (q, i) { if (q.high && (!e[i - 1] || q.h - e[i - 1].h > 0.03) && (!e[i + 1] || q.h - e[i + 1].h > 0.03)) n++; }); return n; }
  function swings(h) { // the days with the biggest and the smallest swing of the shown month
    var a = null, b = null; for (var d = 0; d < 30; d++) { var t = S.t0 + d * DAY, e = extremes(h, t, t + DAY).map(function (q) { return q.h; }), r = Math.max.apply(null, e) - Math.min.apply(null, e); if (!a || r > a[1]) a = [t, r]; if (!b || r < b[1]) b = [t, r]; } return [a, b];
  }
  var STEPS = [
    { title: 'Why does the sea rise and fall?', body: 'A tide is the regular rise and fall of the sea, driven by the gravity of the Moon and the Sun. High water is the top of the rise, low water the bottom. On many coasts this happens twice in about a day, on others once. The curve shows it for one day at Uvita, on the Pacific coast of Costa Rica.',
      look: 'Find the two high waters on the curve. How many hours lie between them?', show: [0], c: ALL, v: 0, at: [6, -98, 1.25], place: [9.1, -83.8, 'Uvita, Costa Rica'], days: 1, lines: [0], play: true },
    { title: 'The simple picture: two high areas', body: 'The Moon pulls the near side of the Earth a little more than its centre, and the far side a little less. This difference stretches the ocean along the line to the Moon. If water covered the whole Earth and reacted at once, it would stand higher on both sides.',
      look: 'The white disc marks where the Moon is overhead. Turn to the far side: the water is high there too.', show: [2], c: 0, v: 0, at: function () { return [8, overhead(0, S.now) + 12, 1]; }, when: function () { var t = JUNE; while (Math.abs(overhead(0, t) + 30) > 1) t += 6 * 6e4; return t; }, place: null, days: 1,
      acts: ['Show the far side', function () { fly(8, S.lon + 180, 1); }, 'Back to the Moon side', function () { fly(8, S.lon + 180, 1); }] },
    { title: 'The real ocean: high water travels', body: 'High water travels through each ocean as a wave. Land blocks it and throws it back, depth sets how fast it goes, and the Earth\u2019s spin bends its path. There are no two neat high areas that follow the Moon.',
      look: 'Same moment, same Moon, same colours. Compare where the water is high.', show: [2, 0], c: 0, v: 0, at: [18, -38, 1], place: null, days: 1, play: true },
    { title: 'Where the Moon tide almost vanishes', body: 'The wave can turn around a point where this tide hardly raises the water. Darker colour means a bigger rise and fall. Each white line joins places that have high water at the same moment.',
      look: 'Follow the numbers 1 to 12 around the pale spot. High water moves from line to line in about an hour.', show: [0], c: 0, v: 1, at: [44, -38, 2.1], place: [48.8, -38.8, 'North Atlantic'], hub: { lat: 48.8, lon: -38.8, r: 8 }, days: 1,
      fact: function () { return 'Rise and fall from the Moon tide at the red ring: <b>' + m(rangeAt(S.place.lat, S.place.lon, 0)) + '</b>. About 2000 km further east, off north-west Spain: <b>' + m(rangeAt(45, -12, 0)) + '</b>. This is the main Moon tide alone. The Sun and the smaller tides still move the water a little here.'; },
      acts: ['Animate the wave', function () { S.v = 0; legend(); draw(); setPlay(true); }, 'Show the lines again', function () { setPlay(false); S.v = 1; legend(); draw(); }] },
    { title: 'Shallow water slows the wave', body: 'In water 4000 m deep the tide wave runs at about 710 km/h. In water 100 m deep, about 110 km/h. So high and low water come closer together near a shallow coast. The rise and fall often grows there too, but that also depends on the shape of the coast.',
      look: 'Off Argentina the sea is shallow. See how close together the white lines are there, and how far apart in the deep ocean.', show: [0], c: 0, v: 1, at: [-46, -54, 2.6], place: [-48, -65, 'shelf off Argentina, about 100 m deep'], days: 1,
      acts: ['Animate the wave', function () { S.v = 0; legend(); draw(); setPlay(true); }, 'Show the lines again', function () { setPlay(false); S.v = 1; legend(); draw(); }] },
    { title: 'The Sun joins in', body: 'The Sun makes its own, smaller tide. Around new and full moon the two add up and the sea swings more: spring tides. Around half moon they work against each other: neap tides. The biggest swing often comes a day or two later.',
      look: 'Find where the peaks and troughs are farthest apart, and where they are closest. Which Moon signs are nearby?', show: [0], c: ALL, v: 1, at: [6, -98, 1.25], place: [9.1, -83.8, 'Uvita, Costa Rica'], when: function () { return Date.UTC(2027, 5, 1, 12); }, days: 30, lines: [0], play: true,
      fact: function (hs) { var a = swings(hs[0]), b = a[1]; a = a[0]; return 'Biggest swing of the month: <b>' + m(a[1]) + '</b> on ' + dayName(a[0]).slice(0, -5) + '. Smallest: <b>' + m(b[1]) + '</b> on ' + dayName(b[0]).slice(0, -5) + '.'; } },
    { title: 'Some seas have one high water a day', body: 'When the Moon or Sun stands north or south of the equator, its pull also has a part that repeats once a day. Each sea answers differently to the once-a-day and the twice-a-day part. Here in the Gulf of Mexico the once-a-day part is the stronger one.',
      look: 'Count the peaks in these three days and compare with Uvita.', show: [0], c: ALL, v: 0, at: [22, -90, 2.2], place: [27, -90, 'Gulf of Mexico'], days: 3, lines: [0], play: true,
      fact: function (hs) { var u = curve(9.1, -83.8, ALL, 0); return S.c === ALL ? 'High waters in three days: <b>' + highs(hs[0], 3) + '</b> here, <b>' + highs(u, 3) + '</b> at Uvita.' : 'This is only one part of the tide, called K1: one high water a day.'; },
      acts: ['Show one daily part (K1)', function () { S.c = 4; legend(); placePanel(); draw(); }, 'Show the whole tide', function () { S.c = ALL; legend(); placePanel(); draw(); }] },
    { title: 'Water also moves sideways', body: 'To raise the sea in one place, water must flow there from another. This flow is the tidal current. It turns or reverses with the tide. The wave crosses this shallow sea off Argentina at about 110 km/h, but the water itself moves at only about 2 km/h at most.',
      look: 'Watch the red arrow change direction. Then compare with deep water: there the arrow is too short to see, so read the number.', show: [0], c: 0, v: 3, at: [-47, -59, 3], place: [-48, -65, 'shelf off Argentina'], days: 1, lines: [0], play: true,
      acts: ['Compare with deep water', function () { S.place = { lat: -47, lon: -50, name: 'deep ocean, about 6000 m' }; placePanel(); fly(-47, -50, 3); }, 'Back to the shallow sea', function () { S.place = { lat: -48, lon: -65, name: 'shelf off Argentina' }; placePanel(); fly(-47, -59, 3); }],
      fact: function () { return 'In narrow straits currents can reach several metres per second. This map cannot show those: one cell is about 55 km wide.'; } },
    { title: 'How do we know it is right?', body: 'The second globe is a tide map made from years of satellite measurements. It is not a live picture. It is the better of the two: in all 12 harbours we checked it came closer to the official tide tables than the simulation. Near coasts both are weaker.',
      look: 'Compare the colours and the lines, then the two curves.', show: [0, 1], c: 0, v: 1, at: [32, -132, 1.5], place: [37, -123.5, 'off San Francisco'], days: 1, lines: [0, 1],
      fact: function () { var s = D.scores.tides.M2.model.deep, B = D.buoys.stations.map(function (b) { return b.M2.model / b.M2.buoy; }); return 'Typical gap in the deep ocean: <b>' + s.rms_cm.toFixed(1) + ' cm</b>, where the Moon tide is about ' + s.signal_cm.toFixed(0) + ' cm. The satellite map has no currents. At ' + B.length + ' buoys the simulated current was ' + Math.min.apply(null, B).toFixed(1) + ' to ' + Math.max.apply(null, B).toFixed(1) + ' times as fast as measured, so take speeds as rough.'; } }
  ];
  var saved = null;
  function mode(tour) {
    document.body.className = tour ? 'tour' + ([0, 5, 6].indexOf(S.step) >= 0 ? ' curve' : '') : 'explore'; $('toTour').setAttribute('aria-pressed', String(tour)); $('toFree').setAttribute('aria-pressed', String(!tour));
  }
  function hash(h) { try { history.replaceState(null, '', '#' + h); } catch (e) { /* page saved to a place that forbids it */ } }
  function step(n, focus) {
    if (S.step < 0) saved = { c: S.c, v: S.v, place: S.place, days: S.days, now: S.now, lat: S.lat, lon: S.lon, zoom: S.zoom };
    var q = STEPS[n]; S.step = n; mode(true); setPlay(false); hash('step-' + (n + 1));
    S.show = q.show; S.lines = q.lines || []; S.c = q.c; S.v = q.v; S.days = q.days; S.hub = q.hub || null; S.now = q.when ? q.when() : JUNE; S.t0 = midnight(S.now); if (q.play && !q.when) S.now = S.t0; if (n === 5) S.now = S.t0;
    S.place = q.place ? { lat: q.place[0], lon: q.place[1], name: q.place[2] } : { lat: 0, lon: 0, none: true };
    $('stTitle').textContent = q.title; $('stBody').textContent = q.body; $('stLook').textContent = q.look; $('jump').value = n; $('bar').style.width = (n + 1) / STEPS.length * 100 + '%';
    $('back').disabled = n === 0; $('next').textContent = n === STEPS.length - 1 ? 'Explore freely' : 'Next';
    var a = q.acts, st = 0; $('act').hidden = !a; if (a) { $('act').textContent = a[0]; $('act').onclick = function () { a[2 * st + 1](); st = 1 - st; $('act').textContent = a[2 * st]; }; }
    $('spot').hidden = !q.place; $('chart').style.display = q.lines ? 'block' : 'none'; $('date').value = iso(S.now);
    legend(); if (q.place) placePanel(); var p = typeof q.at === 'function' ? q.at() : q.at; draw(); fly(p[0], p[1], p[2]); if (q.play && !calm) setPlay(true);
    if (focus) { $('stTitle').focus({ preventScroll: true }); if (window.scrollY > 40) window.scrollTo(0, 0); }
  }
  function explore() {
    if (S.step < 0) return; setPlay(false); flight++; S.last = S.step === STEPS.length - 1 ? 0 : S.step; S.step = -1; mode(false); hash('explore'); S.show = [0, 1, 3, 2]; S.lines = [0, 1, 2]; S.hub = null; $('spot').hidden = false; $('chart').style.display = 'block'; $('fact').textContent = '';
    var q = saved || { c: ALL, v: 0, place: { lat: 9.1, lon: -83.8, name: 'Uvita' }, days: 3, now: Date.now(), lat: 12, lon: -65, zoom: 1 };
    ['c', 'v', 'place', 'days', 'lat', 'lon', 'zoom'].forEach(function (k) { S[k] = q[k]; }); legend(); go(q.now); window.scrollTo(0, 0);
  }
  function openHash() { var h = location.hash, n = /^#step-(\d)$/.exec(h); if (h === '#explore') { S.step = 0; explore(); } else step(n && n[1] >= 1 && n[1] <= STEPS.length ? n[1] - 1 : 0); }

  function go(ms) { S.now = ms; S.t0 = midnight(ms); $('date').value = iso(ms); placePanel(); draw(); }
  function zoom(k) { S.zoom = Math.max(1, Math.min(8, S.zoom * k)); draw(); }
  function wire() {
    STEPS.forEach(function (q, n) { var o = document.createElement('option'); o.value = n; o.textContent = window.innerWidth < 820 ? 'Step ' + (n + 1) + ' of ' + STEPS.length : (n + 1) + ' of ' + STEPS.length + ': ' + q.title; $('jump').appendChild(o); });
    $('jump').addEventListener('change', function () { step(+this.value, true); }); $('back').addEventListener('click', function () { step(Math.max(0, S.step - 1), true); });
    $('next').addEventListener('click', function () { if (S.step === STEPS.length - 1) explore(); else step(S.step + 1, true); });
    $('toTour').addEventListener('click', function () { if (S.step < 0) step(S.last || 0, true); }); $('toFree').addEventListener('click', explore); window.addEventListener('hashchange', openHash);
    D.tides.forEach(function (t, k) { var o = document.createElement('option'); o.value = k; o.textContent = t.name + ', ' + t.short; $(t.sp === 2 ? 'half' : 'daily').appendChild(o); });
    $('tide').addEventListener('change', function () { S.c = +this.value; if (S.c === ALL && S.v === 2) S.v = 0; legend(); placePanel(); draw(); });
    vs.forEach(function (b) { b.addEventListener('click', function () { S.v = +b.dataset.v; legend(); draw(); }); });
    ds.forEach(function (b) { b.addEventListener('click', function () { S.days = +b.dataset.days; legend(); S.t0 = midnight(S.now); placePanel(); draw(); }); });
    $('play').addEventListener('click', function () { setPlay(!S.play); });
    $('nowBtn').addEventListener('click', function () { setPlay(false); go(Date.now()); });
    $('time').addEventListener('input', function () { if (S.play) setPlay(false); S.now = S.t0 + Math.min(S.days * 24 - 0.02, this.value / 10) * HOUR; draw(); });
    $('date').addEventListener('change', function () {
      var q = this.value.split('-').map(Number), n = new Date(S.now), d = new Date(q[0], q[1] - 1, q[2], n.getHours(), n.getMinutes());
      if (!(q[0] >= 1900 && q[0] <= 2100) || isNaN(d)) { this.value = iso(S.now); return; } go(+d);
    });
    D.places.forEach(function (p) { var b = document.createElement('button'); b.textContent = p[0]; b.addEventListener('click', function () { S.place = { lat: p[1], lon: p[2], name: p[0] }; placePanel(); fly(p[1], p[2], S.zoom); }); $('places').appendChild(b); });
    canv.forEach(function (canvas) {
      var pts = {}, moved = 0, pinch = 0;
      canvas.addEventListener('pointerdown', function (e) { flight++; canvas.setPointerCapture(e.pointerId); pts[e.pointerId] = [e.clientX, e.clientY]; moved = Object.keys(pts).length > 1 ? 99 : 0; pinch = 0; });
      canvas.addEventListener('pointermove', function (e) {
        var p = pts[e.pointerId]; if (!p) return; var ids = Object.keys(pts), dx = e.clientX - p[0], dy = e.clientY - p[1];
        pts[e.pointerId] = [e.clientX, e.clientY]; moved += Math.abs(dx) + Math.abs(dy);
        if (ids.length > 1) { var a = pts[ids[0]], b = pts[ids[1]], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(d / pinch); pinch = d; return; }
        if (moved < 5) return; var k = 114 / canvas.clientWidth / S.zoom; S.lon = ((S.lon - dx * k + 540) % 360) - 180; S.lat = Math.max(-89, Math.min(89, S.lat + dy * k)); draw();
      });
      function up(e) {
        if (!pts[e.pointerId]) return; delete pts[e.pointerId]; if (moved >= 5 || e.type !== 'pointerup') return;
        var r = canvas.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width * 2 - 1) * 1.02 / S.zoom, y = (1 - (e.clientY - r.top) / r.height * 2) * 1.02 / S.zoom, r2 = x * x + y * y;
        if (r2 >= 1) return; var b = basis(), z = Math.sqrt(1 - r2), v = [0, 1, 2].map(function (n) { return x * b[0][n] + y * b[1][n] + z * b[2][n]; });
        S.place = { lat: Math.asin(v[2]) / RAD, lon: Math.atan2(v[1], v[0]) / RAD, name: '' }; if (S.step >= 0 && !STEPS[S.step].place) return draw(); placePanel(); draw();
      }
      canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('wheel', function (e) { if (!e.ctrlKey && !e.shiftKey) return; e.preventDefault(); zoom(Math.exp(-(e.deltaY || e.deltaX) * 0.002)); }, { passive: false });
      canvas.addEventListener('keydown', function (e) {
        var k = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key];
        if (k) { S.lon = ((S.lon + k[0] + 540) % 360) - 180; S.lat = Math.max(-89, Math.min(89, S.lat + k[1])); } else if (e.key === '+' || e.key === '=') zoom(1.2); else if (e.key === '-') zoom(1 / 1.2); else return;
        e.preventDefault(); draw();
      });
    });
    $('zin').addEventListener('click', function () { zoom(1.4); }); $('zout').addEventListener('click', function () { zoom(1 / 1.4); });
    window.addEventListener('resize', function () { if (!S.place.none) placePanel(); draw(); });
  }

  if (typeof DecompressionStream === 'undefined') { $('status').textContent = 'This browser is too old for this page. Please update it.'; return; }
  var mask = [bytes(D.oceanSim), bytes(D.oceanRef)];
  Promise.all(D.f.concat(D.flow).map(inflate)).then(function (list) {
    list.forEach(function (b, k) { if (k < K) FIELD.push(unpack(b, mask)); else FLOW.push(unpack(b, [mask[0], mask[0]])); }); D.f = D.flow = null;
    paint = painter(); wire(); text(); openHash(); $('status').remove();
    window.__app = { S: S, at: at, lag: lag, curve: curve, extremes: extremes, draw: draw, setPlay: setPlay, go: go, FIELD: FIELD, flowAt: flowAt, speed: speed, shift: shift, travel: travel, ring: ring, step: step, explore: explore, STEPS: STEPS, highs: highs, legend: legend };
  }).catch(function (e) { $('status').textContent = 'The globes could not start: ' + e.message + '. They need WebGL2 graphics.'; throw e; });
})();

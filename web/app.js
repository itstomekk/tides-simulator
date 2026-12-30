(function () {
  'use strict';
  var D = window.TIDE, A = window.Astro, $ = function (id) { return document.getElementById(id); }, RAD = Math.PI / 180, TAU = 2 * Math.PI, HOUR = 36e5, DAY = 864e5;
  var NX = D.nx, NY = D.ny, NC = NX * NY, RES = 180 / NY, K = D.tides.length, MISS = -32768;
  var ALL = -1, FIELD = []; // FIELD[k]: Int16, millimetres, 4 numbers per cell: simulation re, im, EOT20 re, im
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
    var g = toGrid(vec(lat, lon)), j = Math.floor(g[0]), i0 = Math.floor(g[1]), ws = 0, re = 0, im = 0, F = FIELD[k];
    for (var dj = 0; dj < 2; dj++) for (var di = 0; di < 2; di++) {
      var n = 4 * (Math.max(0, Math.min(NY - 1, j + dj)) * NX + (i0 + di + NX) % NX) + 2 * f;
      if (F[n] === MISS) continue;
      var w = (dj ? g[0] - j : 1 - g[0] + j) * (di ? g[1] - i0 : 1 - g[1] + i0);
      ws += w; re += w * F[n]; im += w * F[n + 1];
    }
    return ws > 1e-3 ? [re / ws / 1000, im / ws / 1000] : null;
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

  var S = { lat: 12, lon: -65, zoom: 1, now: Date.now(), t0: 0, days: 3, play: false, c: ALL, v: 0, place: { lat: 9.1, lon: -83.8, name: 'Uvita' } };
  S.t0 = midnight(S.now);

  var VS = '#version 300 es\nin vec2 a;out vec2 p;void main(){p=a;gl_Position=vec4(a,0.,1.);}';
  var FS = ['#version 300 es', 'precision highp float;precision highp int;precision highp isampler2DArray;precision highp sampler2D;',
    '#define K ' + K, 'in vec2 p;out vec4 o;uniform isampler2DArray F;uniform sampler2D L;uniform vec3 E,N,V;uniform float zoom,px,full;uniform int src,sel,view;',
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
    ' if(ok){if(view==0){float h=0.;for(int k=0;k<K;k++)h+=cm(z[k],rot[k]).x;col=divc(h/full);}',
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
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA16I, NX, NY, K, 0, gl.RGBA_INTEGER, gl.SHORT, null);
    FIELD.forEach(function (f, k) { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, k, NX, NY, 1, gl.RGBA_INTEGER, gl.SHORT, f); }); par(gl.TEXTURE_2D_ARRAY, gl.NEAREST);
    var lb = bytes(D.land), land = new Uint8Array(D.landNx * D.landNy); for (var i = 0; i < land.length; i++) land[i] = bit(lb, i) ? 255 : 0;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, D.landNx, D.landNy, 0, gl.RED, gl.UNSIGNED_BYTE, land); par(gl.TEXTURE_2D, gl.LINEAR);
    gl.uniform1i(U('F'), 0); gl.uniform1i(U('L'), 1); gl.uniform2f(U('pole'), D.pole[0] * RAD, D.pole[1] * RAD); gl.uniform2f(U('dim'), NX, NY);
    gl.uniform1fv(U('eq'), D.tides.map(function (t) { return t.eq; })); gl.uniform1iv(U('sp'), D.tides.map(function (t) { return t.sp; }));
    gl.uniform2fv(U('hour'), [].concat.apply([], D.tides.map(function (t) { return [Math.cos(t.w * 3600), Math.sin(t.w * 3600)]; })));
    function turn(ms) { return [].concat.apply([], A.tides(ms).map(function (q) { return [q.f * Math.cos(q.a), q.f * Math.sin(q.a)]; })); }
    return function () {
      var n = Math.max(2, Math.round(canv[0].clientWidth * Math.min(2, window.devicePixelRatio || 1))), b = basis();
      if (cv.width !== n) { cv.width = n; cv.height = n; }
      gl.viewport(0, 0, n, n); gl.uniform3fv(U('E'), b[0]); gl.uniform3fv(U('N'), b[1]); gl.uniform3fv(U('V'), b[2]);
      gl.uniform1f(U('zoom'), S.zoom); gl.uniform1f(U('px'), 2 / n); gl.uniform1f(U('full'), full()); gl.uniform1i(U('sel'), S.c); gl.uniform1i(U('view'), S.v);
      gl.uniform2fv(U('rot'), turn(S.now)); gl.uniform2fv(U('day'), turn(S.now - 12.5 * HOUR));
      canv.forEach(function (c) {
        gl.uniform1i(U('src'), +c.dataset.globe); gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (c.width !== n) { c.width = n; c.height = n; }
        var x = c.getContext('2d'); x.clearRect(0, 0, n, n); x.drawImage(cv, 0, 0);
      });
    };
  }

  function mark(el, v) {
    var b = basis(), k = S.zoom / 1.02, x = dot(v, b[0]) * k, y = dot(v, b[1]) * k, on = dot(v, b[2]) > 0.03 && Math.abs(x) < 1 && Math.abs(y) < 1;
    el.style.display = on ? 'block' : 'none'; el.style.left = 50 + 50 * x + '%'; el.style.top = 50 - 50 * y + '%';
  }
  var body = null;
  function markAll() {
    body = A.bodies(S.now); var real = S.c === ALL && S.v === 0;
    canv.forEach(function (c) {
      var st = c.parentNode, q = function (s) { return st.querySelector(s); };
      if (real) { mark(q('.moon'), vec(body.moon.lat, body.moon.lon)); mark(q('.sun'), vec(body.sun.lat, body.sun.lon)); } else { q('.moon').style.display = 'none'; q('.sun').style.display = 'none'; }
      mark(q('.pin'), vec(S.place.lat, S.place.lon));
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
    $('clock').textContent = dayName(S.now) + ', ' + clock(S.now) + ' your time'; $('utc').textContent = two(u.getUTCHours()) + ':' + two(u.getUTCMinutes()) + ' UTC, ' + phaseName(body.phase);
    $('time').max = span * 10; $('time').value = (S.now - S.t0) / HOUR * 10;
    var cur = $('cursor'); if (cur) { var x = 50 + (S.now - S.t0) / HOUR / span * (chartW - 60); cur.setAttribute('x1', x); cur.setAttribute('x2', x); }
    if (midnight(S.now) !== shownDay) placePanel();
  }

  function m(x) { return Math.abs(x) < 0.995 ? Math.round(x * 100) + ' cm' : x.toFixed(2) + ' m'; }
  function signed(x) { return (x < 0 ? '\u2212' : '+') + Math.abs(x).toFixed(2) + ' m'; }
  function hm(h) { var t = Math.round(h * 60); return Math.floor(t / 60) + ' h ' + two(t % 60) + ' min'; }
  var chartW = 0;
  function placePanel() {
    var p = S.place, c = S.c, d0 = midnight(S.now); shownDay = d0;
    $('where').textContent = (p.name ? p.name + ', ' : '') + deg(p);
    var hs = [0, 1, 2].map(function (f) { return curve(p.lat, p.lon, c, f); }), head = '', rows = '', err = '';
    if (!hs[0] || !hs[1]) { $('where').textContent = 'No tide data at ' + deg(p) + ' (land, or water smaller than a model cell). Tap open sea.'; $('chart').innerHTML = ''; }
    else {
      var e2 = 0; tidesOf(c).forEach(function (k) { var d = at(p.lat, p.lon, k, 3); e2 += (d[0] * d[0] + d[1] * d[1]) / 2; });
      err = 'Typical difference between the two here: ' + (100 * Math.sqrt(e2)).toFixed(1) + ' cm.';
      if (c === ALL) {
        var d1 = new Date(d0); d1.setDate(d1.getDate() + 1); var a = extremes(hs[1], d0, +d1), b = extremes(hs[0], d0 - 5 * HOUR, +d1 + 5 * HOUR);
        head = '<tr><th>' + dayName(d0) + '</th><th colspan="2">EOT20</th><th colspan="2">simulation</th></tr>';
        rows = a.map(function (q) {
          var near = b.filter(function (r) { return r.high === q.high; }).sort(function (x, y) { return Math.abs(x.t - q.t) - Math.abs(y.t - q.t); })[0];
          var ok = near && Math.abs(near.t - q.t) < 5 * HOUR;
          return '<tr><td>' + (q.high ? 'High' : 'Low') + '</td><td>' + clock(q.t) + '</td><td>' + signed(q.h) + '</td><td>' + (ok ? clock(near.t) + (near.t < d0 ? ' day before' : near.t >= +d1 ? ' next day' : '') : 'none') + '</td><td>' + (ok ? signed(near.h) : '') + '</td></tr>';
        }).join('');
        err += ' Heights are above or below the mean sea level, times are in your own time zone (' + (Intl.DateTimeFormat().resolvedOptions().timeZone || 'local') + '). Use EOT20 as the better guess. Wind and weather are not in it.';
      } else {
        var T = D.tides[c]; head = '<tr><th></th><th>range</th><th>high water after ' + T.puller + '</th></tr>';
        rows = [0, 1, 2].map(function (f) { var z = at(p.lat, p.lon, c, f); return '<tr><td>' + ['Simulation', 'EOT20', 'Textbook bulge'][f] + '</td><td>' + m(2 * Math.hypot(z[0], z[1])) + '</td><td>' + hm(lag(z, p.lon, c)) + '</td></tr>'; }).join('');
      }
      chart(hs);
    }
    $('ptHead').innerHTML = head; $('ptBody').innerHTML = rows; $('ptErr').textContent = err;
  }
  function chart(hs) {
    var W = chartW = Math.max(240, $('chart').clientWidth), N = S.days * 24 * (S.days > 7 ? 2 : 4), span = S.days * DAY, top = 0.02, col = ['#a8650c', '#1f6f78', '#7b8494'];
    var v = hs.map(function (h) { var a = []; for (var n = 0; n <= N; n++) { var y = h(S.t0 + n / N * span); a.push(y); top = Math.max(top, Math.abs(y)); } return a; });
    var X = function (n) { return 50 + n / N * (W - 60); }, Y = function (y) { return 80 - y / top * 66; }, out = '<line x1="50" x2="' + (W - 10) + '" y1="80" y2="80" stroke="#d9d4c6"/>';
    var step = S.days > 7 ? 7 : 1; for (var d = 0; d < S.days; d += step) { var dt = new Date(S.t0); dt.setDate(dt.getDate() + d); var x = X((dt - S.t0) / span * N); out += '<line x1="' + x + '" x2="' + x + '" y1="10" y2="146" stroke="#e6e1d4"/><text x="' + (x + 3) + '" y="158">' + dt.getDate() + ' ' + MON[dt.getMonth()] + '</text>'; }
    out += '<text x="2" y="' + (Y(top) + 4) + '">+' + m(top) + '</text><text x="2" y="84">mean</text><text x="2" y="' + (Y(-top) + 4) + '">\u2212' + m(top) + '</text>';
    [2, 0, 1].forEach(function (q) { out += '<polyline fill="none" stroke-width="' + (S.days > 7 ? 1.1 : 2.2) + '" stroke="' + col[q] + '"' + (q === 2 ? ' stroke-dasharray="4 4"' : '') + ' points="' + v[q].map(function (h, n) { return X(n).toFixed(1) + ',' + Y(h).toFixed(1); }).join(' ') + '"/>'; });
    out += '<line id="cursor" y1="10" y2="146" stroke="#26231f"/>';
    [['simulation', 50], ['EOT20', 128], ['textbook', 182]].forEach(function (t, q) { out += '<text x="' + t[1] + '" y="176" style="fill:' + ['#8f5408', '#1f6f78', '#5a6578'][q] + '">' + t[0] + '</text>'; });
    $('chart').setAttribute('viewBox', '0 0 ' + W + ' 180'); $('chart').innerHTML = out;
  }
  function legend() {
    var one = S.c !== ALL, T = one ? D.tides[S.c] : null, f = full(), sc = one ? D.scores.tides[T.name] : null, tg = D.scores.together.deep;
    var tip = function (x) { return 'typical error ' + x.toFixed(1) + ' cm in deep ocean'; };
    $('cap0').textContent = tip(one ? sc.model.deep.rms_cm : tg.rms_cm); $('cap2').textContent = tip(one ? sc.textbook.deep.rms_cm : tg.textbook_cm);
    $('cap1').textContent = 'from satellite measurements'; $('cap3').textContent = 'simulation minus EOT20';
    $('tideNote').textContent = one ? T.note : 'The eight strongest tides added up for the chosen date. They make up most of the real tide.';
    $('vRange').textContent = one ? 'Range' : 'Range that day'; $('vLag').disabled = !one; $('vLag').title = one ? '' : 'Pick a single tide first: all eight together have no single rhythm.';
    if (S.v === 2) {
      $('ramp').style.background = 'linear-gradient(90deg,#2b408c,#2999a6 20%,#f2edd9 40%,#e0a13a 60%,#b8452a 80%,#2b408c)'; $('lo').textContent = '0 h'; $('hi').textContent = hm(period(S.c));
      $('scaleNote').textContent = 'How long after ' + T.puller + ' the high water arrives. The scale is a loop: its two ends are the same moment, one full tide apart. On the Error globe it is only the timing of the leftover wave.';
    } else if (S.v === 1) {
      $('ramp').style.background = 'linear-gradient(90deg,#f4f1e8,#73b8b3 16%,#1a667a 56%,#291440)'; $('lo').textContent = '0'; $('hi').textContent = m(3 * f) + ' or more';
      $('scaleNote').textContent = one ? 'Low water to high water. White lines join places with high water at the same moment, ' + (T.sp === 2 ? 'about an hour' : 'about two hours') + ' apart; they meet where this tide vanishes.' : 'Highest minus lowest water within about 25 hours around the chosen time.';
    } else {
      $('ramp').style.background = 'linear-gradient(90deg,#083354,#4099a8,#f4f1e8,#e68c33,#80210d)'; $('lo').textContent = m(f) + ' below'; $('hi').textContent = m(f) + ' above';
      $('scaleNote').textContent = (one ? '' : 'White disc: Moon straight overhead. Gold disc: Sun straight overhead. ') + 'Red ring: chosen place.';
    }
  }

  function text() {
    var s = D.scores, tg = s.together.deep, t = s.tides, f1 = function (x) { return x.toFixed(1); };
    $('headline').innerHTML = 'In the deep ocean the simulation is typically <b>' + f1(tg.rms_cm) + ' cm</b> off the satellite map, where the tide itself is about ' + tg.signal_cm.toFixed(0) + ' cm. It explains <b>' + f1(tg.explained_pct) + '%</b> of the tide. The textbook picture of two bulges is ' + tg.textbook_cm.toFixed(0) + ' cm off, worse than assuming no tide at all.';
    var row = function (n, d, al, ex) { return '<tr><td>' + n + '</td><td>' + f1(d) + ' cm</td><td>' + f1(al) + ' cm</td><td>' + (ex < 0 ? 'none' : f1(ex) + ' %') + '</td></tr>'; };
    $('scores').innerHTML = D.tides.map(function (q) { var r = t[q.name].model; return row(q.name + ', ' + q.short, r.deep.rms_cm, r.all.rms_cm, r.deep.explained_pct); }).join('') + row('<b>All eight</b>', tg.rms_cm, s.together.all.rms_cm, tg.explained_pct);
    $('gauges').innerHTML = D.dates.places.map(function (g) { return '<tr><td>' + g.name + '</td><td>' + f1(g.signal) + ' cm</td><td>' + f1(g.sim) + ' cm</td><td>' + f1(g.eot) + ' cm</td></tr>'; }).join('');
    $('gaugeNote').textContent = 'Hourly official NOAA predictions for ' + D.dates.period + ', which rest on years of readings at each harbour, against this page at the nearest model cell. Neither the simulation nor its settings used them. Half of the harbours do better than ' + f1(D.dates.median.sim) + ' cm in the simulation and ' + f1(D.dates.median.eot) + ' cm in EOT20. About ' + f1(D.dates.median.gauge) + ' cm of that comes from what this page leaves out: smaller tides and the yearly weather cycle.';
    var e = t.M2.energy, tot = 0; D.tides.forEach(function (q) { tot += t[q.name].energy.pull_work_TW; });
    $('physics').textContent = 'Shallow water equations on a rotating sphere, ' + s.unknowns.toLocaleString('en-US') + ' unknowns for each of the eight tides. Forces: the pull of the Moon and Sun (with the solid Earth giving way), the Earth\u2019s spin, the tide\u2019s own gravity and weight, friction on the sea bed shared by all eight tides, energy lost to waves inside the ocean over rough ground, and the twice-daily swing of air pressure. The Moon\u2019s main tide takes up ' + e.pull_work_TW.toFixed(2) + ' TW (satellite estimates: about 2.4 TW), all eight together ' + tot.toFixed(2) + ' TW. It all ends as heat.';
  }

  function press(list, on) { list.forEach(function (b) { b.setAttribute('aria-pressed', b === on); }); }
  var vs = [].slice.call(document.querySelectorAll('[data-v]')), ds = [].slice.call(document.querySelectorAll('[data-days]')), last = null;
  function setPlay(p) { S.play = p; $('play').textContent = p ? 'Pause' : 'Play'; $('play').setAttribute('aria-pressed', String(p)); if (p) { last = null; requestAnimationFrame(tick); } }
  function tick(ts) {
    if (!S.play) return;
    if (last !== null) { S.now += Math.min(100, ts - last) / 1000 * (S.days > 7 ? 12 : 3) * HOUR; if (S.now >= S.t0 + S.days * DAY) S.now = S.t0; draw(); }
    last = ts; requestAnimationFrame(tick);
  }
  function go(ms) { S.now = ms; S.t0 = midnight(ms); $('date').value = iso(ms); placePanel(); draw(); }
  function zoom(k) { S.zoom = Math.max(1, Math.min(8, S.zoom * k)); draw(); }
  function wire() {
    D.tides.forEach(function (t, k) { var o = document.createElement('option'); o.value = k; o.textContent = t.name + ', ' + t.short; $(t.sp === 2 ? 'half' : 'daily').appendChild(o); });
    $('tide').addEventListener('change', function () { S.c = +this.value; if (S.c === ALL && S.v === 2) { S.v = 0; press(vs, vs[0]); } legend(); placePanel(); draw(); });
    vs.forEach(function (b) { b.addEventListener('click', function () { S.v = +b.dataset.v; press(vs, b); legend(); draw(); }); });
    ds.forEach(function (b) { b.addEventListener('click', function () { S.days = +b.dataset.days; press(ds, b); S.t0 = midnight(S.now); placePanel(); draw(); }); });
    $('play').addEventListener('click', function () { setPlay(!S.play); });
    $('nowBtn').addEventListener('click', function () { setPlay(false); go(Date.now()); });
    $('time').addEventListener('input', function () { if (S.play) setPlay(false); S.now = S.t0 + Math.min(S.days * 24 - 0.02, this.value / 10) * HOUR; draw(); });
    $('date').addEventListener('change', function () {
      var q = this.value.split('-').map(Number), n = new Date(S.now), d = new Date(q[0], q[1] - 1, q[2], n.getHours(), n.getMinutes());
      if (!(q[0] >= 1900 && q[0] <= 2100) || isNaN(d)) { this.value = iso(S.now); return; } go(+d);
    });
    D.places.forEach(function (p) { var b = document.createElement('button'); b.textContent = p[0]; b.addEventListener('click', function () { S.place = { lat: p[1], lon: p[2], name: p[0] }; S.lat = p[1]; S.lon = p[2]; placePanel(); draw(); }); $('places').appendChild(b); });
    canv.forEach(function (canvas) {
      var pts = {}, moved = 0, pinch = 0;
      canvas.addEventListener('pointerdown', function (e) { canvas.setPointerCapture(e.pointerId); pts[e.pointerId] = [e.clientX, e.clientY]; moved = Object.keys(pts).length > 1 ? 99 : 0; pinch = 0; });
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
        S.place = { lat: Math.asin(v[2]) / RAD, lon: Math.atan2(v[1], v[0]) / RAD, name: '' }; placePanel(); draw();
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
    window.addEventListener('resize', function () { placePanel(); draw(); });
  }

  if (typeof DecompressionStream === 'undefined') { $('status').textContent = 'This browser is too old for this page. Please update it.'; return; }
  var mask = [bytes(D.oceanSim), bytes(D.oceanRef)];
  Promise.all(D.f.map(inflate)).then(function (list) {
    list.forEach(function (b) { FIELD.push(unpack(b, mask)); }); D.f = null;
    paint = painter(); wire(); text(); legend(); go(S.now); $('status').remove();
    window.__app = { S: S, at: at, lag: lag, curve: curve, extremes: extremes, draw: draw, setPlay: setPlay, go: go, FIELD: FIELD };
  }).catch(function (e) { $('status').textContent = 'The globes could not start: ' + e.message + '. They need WebGL2 graphics.'; throw e; });
})();

// Is the clock right? Independent of the ocean model: node tests/test_dates.js  (needs internet)
// 1. A year of official NOAA predictions is fitted with our astronomical angles. If the angles are right, the fit
//    returns NOAA's own published constants. 2. Moon and Sun positions against known sky events.
'use strict';
const A = require('../web/astro.js');
let bad = 0;
const check = (n, ok, info) => { bad += !ok; console.log(ok ? 'PASS' : 'FAIL', n, info || ''); };
const get = async u => { for (let k = 0; ; k++) try { const r = await fetch(u); if (!r.ok) throw Error(r.status); return await r.json(); } catch (e) { if (k > 4) throw e; await new Promise(s => setTimeout(s, 2000 * (k + 1))); } };

function solve(M, y) { // normal equations, Gaussian elimination
  const n = y.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]]; [y[i], y[p]] = [y[p], y[i]];
    for (let r = i + 1; r < n; r++) { const q = M[r][i] / M[i][i]; for (let c = i; c < n; c++) M[r][c] -= q * M[i][c]; y[r] -= q * y[i]; }
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) y[i] -= M[i][c] * y[c]; y[i] /= M[i][i]; }
  return y;
}

(async () => {
  const day = (s, b, max, lab) => check(lab, b < max, s + ' (off by ' + b.toFixed(2) + ' deg)');
  let b = A.bodies(Date.UTC(2026, 5, 21, 8, 25)); day('June solstice 2026, Sun latitude ' + b.sun.lat.toFixed(2), Math.abs(b.sun.lat - 23.44), 0.05, 'Sun at the June solstice');
  b = A.bodies(Date.UTC(2026, 2, 20, 14, 46)); day('Sun latitude ' + b.sun.lat.toFixed(3), Math.abs(b.sun.lat), 0.05, 'Sun at the March equinox');
  b = A.bodies(Date.UTC(2026, 7, 12, 17, 37)); day('phase ' + b.phase.toFixed(2), Math.min(b.phase, 360 - b.phase), 0.5, 'new moon at the eclipse of 12 Aug 2026');
  b = A.bodies(Date.UTC(2027, 7, 2, 10, 7)); // greatest eclipse near Luxor, 25.5 N 33.2 E: Moon and Sun both nearly overhead
  day(`Sun over ${b.sun.lat.toFixed(1)} ${b.sun.lon.toFixed(1)}, Moon over ${b.moon.lat.toFixed(1)} ${b.moon.lon.toFixed(1)}`, Math.hypot(b.sun.lat - b.moon.lat, b.sun.lon - b.moon.lon), 0.8, 'Moon and Sun over the same spot, eclipse of 2 Aug 2027');

  for (const [name, id] of [['San Francisco', 9414290], ['Honolulu', 1612340], ['Puntarenas', 9684403]]) {
    const hc = (await get(`https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/${id}/harcon.json?units=metric`)).HarmonicConstituents;
    for (const year of [2015, 2027]) { // opposite ends of the 18.6-year cycle
      const pr = (await get(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=tides-simulator&begin_date=${year}0101&end_date=${year}1231&datum=MSL&station=${id}&time_zone=gmt&units=metric&interval=h&format=json`)).predictions;
      const n = 17, M = Array.from({ length: n }, () => new Float64Array(n)), y = new Float64Array(n);
      for (const q of pr) {
        const row = [1]; A.tides(Date.parse(q.t.replace(' ', 'T') + 'Z')).forEach(k => row.push(k.f * Math.cos(k.a), k.f * Math.sin(k.a)));
        for (let i = 0; i < n; i++) { y[i] += row[i] * q.v; for (let j = 0; j < n; j++) M[i][j] += row[i] * row[j]; }
      }
      const x = solve(M, y), out = []; let worst = 0;
      A.NAMES.forEach((c, k) => {
        const w = hc.find(z => z.name === c); if (!w) return;
        const a = w.amplitude * Math.cos(w.phase_GMT * Math.PI / 180), e = w.amplitude * Math.sin(w.phase_GMT * Math.PI / 180);
        const err = Math.hypot(x[1 + 2 * k] - a, x[2 + 2 * k] - e); worst = Math.max(worst, err);
        out.push(`${c} ${(100 * err).toFixed(1)}`);
      });
      check(`${name} ${year}: our angles return NOAA's constants`, worst < 0.02, 'difference in cm: ' + out.join(', '));
    }
  }
  process.exit(bad ? 1 : 0);
})();

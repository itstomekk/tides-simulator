// Real dates end to end: this project's hourly heights against official NOAA predictions at 12 harbours.
// node tools/check_dates.js   needs data/gauges.json, writes data/dates_check.json
'use strict';
const fs = require('fs'), path = require('path'), A = require('../web/astro.js');
const dir = path.join(__dirname, '..', 'data'), rows = JSON.parse(fs.readFileSync(path.join(dir, 'gauges.json')));
const [FROM, TO, PERIOD] = ['20270101', '20271231', 'every hour of 2027'];
const height = (z, a) => z.reduce((h, q, k) => h + a[k].f * (q[0] * Math.cos(a[k].a) - q[1] * Math.sin(a[k].a)), 0);
const median = v => { v = [...v].sort((a, b) => a - b); const n = v.length; return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2; };
(async () => {
  const out = [];
  for (const g of rows) {
    const u = `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&application=tides-simulator&begin_date=${FROM}&end_date=${TO}&datum=MSL&station=${g.id}&time_zone=gmt&units=metric&interval=h&format=json`;
    const p = (await (await fetch(u)).json()).predictions, y = p.map(q => +q.v), mean = y.reduce((a, b) => a + b) / y.length;
    const e = { signal: 0, gauge: 0, sim: 0, eot: 0 };
    p.forEach((q, n) => { const a = A.tides(Date.parse(q.t.replace(' ', 'T') + 'Z')), v = y[n] - mean; e.signal += v * v; for (const k of ['gauge', 'sim', 'eot']) e[k] += (height(g[k], a) - v) ** 2; });
    for (const k in e) e[k] = 100 * Math.sqrt(e[k] / y.length);
    out.push({ name: g.name, ...e });
    console.log(g.name.padEnd(15), 'tide', e.signal.toFixed(1), '| our clock + harbour constants', e.gauge.toFixed(1), '| simulation', e.sim.toFixed(1), '| EOT20', e.eot.toFixed(1), 'cm');
  }
  const med = {}; for (const k of ['signal', 'gauge', 'sim', 'eot']) med[k] = median(out.map(q => q[k]));
  console.log('median', med);
  fs.writeFileSync(path.join(dir, 'dates_check.json'), JSON.stringify({ period: PERIOD, places: out, median: med }, null, 1));
})();

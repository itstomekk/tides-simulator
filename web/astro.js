// Where the Moon and Sun are, and what that means for each tide. Works in the browser and in Node.
// Mean longitudes: Meeus, Astronomical Algorithms. Tide arguments and 18.6-year corrections: Schureman 1958,
// in the short form of Pugh 1987. Good for years 1900 to 2100.
(function (root) {
  'use strict';
  var RAD = Math.PI / 180, J2000 = Date.UTC(2000, 0, 1, 12);
  var NAMES = ['M2', 'S2', 'N2', 'K2', 'K1', 'O1', 'P1', 'Q1'];
  function mean(ms) {
    var d = (ms - J2000) / 864e5, T = d / 36525;
    return {
      T: T, t: 360 * (d + 0.5 - Math.floor(d + 0.5)),          // mean Sun's hour angle + 180, = 15 deg x UTC hours
      s: 218.3164477 + 481267.88123421 * T, h: 280.46646 + 36000.76983 * T,  // Moon, Sun
      p: 83.3532465 + 4069.0137287 * T, N: 125.04452 - 1934.136261 * T        // lunar perigee, ascending node
    };
  }
  // For each tide: strength factor f and angle a (radians), so that height = f * Re(Z * exp(i a))
  function tides(ms) {
    var m = mean(ms), t = m.t, s = m.s, h = m.h, p = m.p, c = Math.cos(m.N * RAD), n = Math.sin(m.N * RAD);
    var V = [2 * (t - s + h), 2 * t, 2 * t - 3 * s + 2 * h + p, 2 * (t + h), t + h + 90, t - 2 * s + h - 90, t - h - 90, t - 3 * s + h + p - 90];
    var f = [1 - 0.037 * c, 1, 1 - 0.037 * c, 1.024 + 0.286 * c, 1.006 + 0.115 * c, 1.009 + 0.187 * c, 1, 1.009 + 0.187 * c];
    var u = [-2.1 * n, 0, -2.1 * n, -17.7 * n, -8.9 * n, 10.8 * n, 0, 10.8 * n];
    return V.map(function (v, k) { return { f: f[k], a: ((v + u[k]) % 360) * RAD }; });
  }
  function ground(lonEcl, latEcl, m) { // ecliptic position to the point on Earth right below
    var e = (23.4393 - 0.013 * m.T) * RAD, l = lonEcl * RAD, b = latEcl * RAD;
    var dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l));
    var ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)) / RAD;
    var lon = (ra - (m.h + m.t + 180)) % 360; // sidereal time at Greenwich = mean Sun longitude + UTC angle + 180
    return { lat: dec / RAD, lon: ((lon + 540) % 360 + 360) % 360 - 180 };
  }
  function bodies(ms) {
    var m = mean(ms), S = function (x) { return Math.sin(x * RAD); };
    var g = 357.5291 + 35999.0503 * m.T, D = m.s - m.h, M = m.s - m.p, F = m.s - m.N;
    var sun = m.h + 1.9146 * S(g) + 0.02 * S(2 * g);
    var moon = m.s + 6.289 * S(M) + 1.274 * S(2 * D - M) + 0.658 * S(2 * D) + 0.214 * S(2 * M) - 0.186 * S(g) - 0.114 * S(2 * F);
    var lat = 5.128 * S(F) + 0.281 * S(M + F) + 0.278 * S(M - F) + 0.173 * S(2 * D - F);
    return { moon: ground(moon, lat, m), sun: ground(sun, 0, m), phase: (((moon - sun) % 360) + 360) % 360 };
  }
  var api = { NAMES: NAMES, tides: tides, bodies: bodies };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Astro = api;
})(this);

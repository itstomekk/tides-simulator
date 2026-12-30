<div align="center">

# 🌊 Tides Simulator

**The Moon does not drag two bulges of water around the Earth.**<br>
See what the ocean really does, step by step, on a globe computed from physics.

### [▶ Start the guided tour](https://itstomekk.github.io/tides-simulator/)

[🌍 Explore freely](https://itstomekk.github.io/tides-simulator/#explore) · [🔧 How it works](DEVELOPMENT.md) · [🐞 Report a problem](https://github.com/itstomekk/tides-simulator/issues)

<img src=".github/readme/hero.webp" width="900" alt="Two moving globes over one lunar day. Left, the textbook picture: two smooth high areas follow the Moon. Right, the simulation: waves turn around points in each ocean.">

<sub>The same Moon, the same day. Left: the school picture. Right: the simulation. Orange is high water, blue is low, the white disc is where the Moon is overhead.</sub>

</div>

## 🌕 Why

School books draw two bulges of water that follow the Moon. The real ocean cannot do that. Continents block the way, shallow seas slow the wave, and the Earth's spin bends its path. In some places the wave turns around a point where the main Moon tide hardly raises the water at all.

This project computes that from the shape of the sea bed and the pull of the Moon and Sun, then shows how far it is from what satellites see. No tide measurements go in.

## 🧭 The tour: nine steps, one idea each

You need no background. Every step is a link:

| | Step | What you see |
|---|---|---|
| 1 | [Why does the sea rise and fall?](https://itstomekk.github.io/tides-simulator/#step-1) | one day of tide on a coast in Costa Rica |
| 2 | [The simple picture](https://itstomekk.github.io/tides-simulator/#step-2) | two high areas, one under the Moon and one opposite |
| 3 | [The real ocean](https://itstomekk.github.io/tides-simulator/#step-3) | high water travels as a wave |
| 4 | [Where the Moon tide almost vanishes](https://itstomekk.github.io/tides-simulator/#step-4) | a point the wave turns around |
| 5 | [Shallow water slows the wave](https://itstomekk.github.io/tides-simulator/#step-5) | the wide shelf off Argentina |
| 6 | [The Sun joins in](https://itstomekk.github.io/tides-simulator/#step-6) | a month of spring and neap tides |
| 7 | [One high water a day](https://itstomekk.github.io/tides-simulator/#step-7) | the Gulf of Mexico |
| 8 | [Water also moves sideways](https://itstomekk.github.io/tides-simulator/#step-8) | tidal currents |
| 9 | [How do we know it is right?](https://itstomekk.github.io/tides-simulator/#step-9) | the simulation next to a satellite map |

![Step 4 of the tour: short text on the left, a globe with numbered lines of the tide wave on the right](.github/readme/tour.jpg)

## 🌍 Then explore on your own

- **Any date from 1900 to 2100.** The Moon and Sun stand where they really are.
- **Any place at sea.** Tap it to get high and low waters and a curve for 3 or 30 days.
- **Four globes at once:** simulation, satellite map, the difference, and the textbook picture.
- **Four views:** moving tide, range, currents, and lag (how long after the pull of the Moon or Sun the high water comes).
- **All eight tides together, or one at a time,** for example the Moon's M2 or the Sun's S2.

It is one file that sends no requests. Save the page and it works offline.

<table><tr>
<td width="34%"><img src=".github/readme/currents.jpg" alt="Tidal currents off Argentina: darker colour is faster water, white dots are patches of water, a red arrow shows the flow at the chosen place"></td>
<td><img src=".github/readme/place.jpg" alt="High and low waters and a three-day curve for one chosen place"></td>
</tr><tr>
<td><sub>Tidal currents off Argentina. White dots are patches of water going back and forth.</sub></td>
<td><sub>One place: times and heights from the satellite map and from the simulation.</sub></td>
</tr></table>

## 🎯 How good is it?

| | typical error in deep ocean | agreement |
|---|---|---|
| **Simulation, eight tides together** | **7.8 cm** (the tide is about 32 cm) | **93.9%** |
| Main Moon tide (M2) | 6.3 cm | 94.5% |
| Main Sun tide (S2) | 3.3 cm | 90.4% |
| Main daily tide (K1) | 2.2 cm | 94.8% |
| Textbook bulges | 36 cm | none, worse than assuming no tide |

Measured against the satellite map EOT20, deeper than 1000 m and within 66° of the equator. The simulation is not tuned to it: friction settings come from published papers.

**Harbours.** Against official NOAA predictions at 12 harbours, for every hour of 2027, half of the harbours do better than 12 cm in the simulation and 7 cm in EOT20.

**Currents are less certain.** At 9 NOAA buoys on the shelves of the USA the simulated main Moon current was 0.5 to 2.2 times as fast as measured. Half of the directions agreed within 10°. Take speeds as rough.

## ⚠️ Limits

- **Not for navigation or safety.** Use the official tide tables of your country.
- Coasts are weaker than open sea. One cell is about 55 km, so bays, straits and river mouths are blurred. San Francisco is off by 27 cm, and the range at the Amazon mouth comes out far too large.
- Currents are the mean from surface to bottom. The fast ones in narrow straits are missing or too weak.
- No weather, no yearly warming of the sea, no lasting currents such as the Gulf Stream, and none of the dozens of smaller tides.
- Closed seas such as the Baltic have no data here.

## 💬 Help

Is a step unclear, or does a number look wrong for a coast you know? [Open an issue](https://github.com/itstomekk/tides-simulator/issues). To run or change the model, start with [DEVELOPMENT.md](DEVELOPMENT.md).

## 🙏 Data and licence

- Tide map: **EOT20**, Hart-Davis et al. 2021, [doi 10.17882/79489](https://doi.org/10.17882/79489), CC BY 4.0, averaged here to half a degree.
- Sea bed: **ETOPO 2022**, NOAA. Harbour data: NOAA CO-OPS. Current meters: NOAA National Data Buoy Center.
- How the Earth yields under the weight of water: load Love numbers of Han and Wahr, from [pyTMD](https://github.com/pyTMD/pyTMD).
- Code: [MIT](LICENSE).

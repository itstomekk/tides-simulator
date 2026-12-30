# 🌊 Tides Simulator

**Ocean tides on a real Earth, for any date, computed from physics.** Four globes turn together: our simulation, a satellite tide map, the difference between them, and the textbook picture of two bulges.

**[▶ Open the simulator](https://itstomekk.github.io/tides-simulator/)** · [How it works](DEVELOPMENT.md) · [Report a problem](https://github.com/itstomekk/tides-simulator/issues)

![Four globes showing the ocean tide on the same day: simulation, EOT20 satellite map, error and textbook bulge](.github/readme/hero.jpg)

## 🌕 Why

School books draw two bulges of water that follow the Moon. The real ocean does not do that. Continents block the way, shallow seas slow the wave, the Earth's spin turns it in circles. In places the tide goes round a point where the water hardly moves at all.

This project computes that from the shape of the sea bed and the pull of the Moon and Sun, then shows how far it is from what satellites see.

## 🧭 What you can do

- Pick any date from 1900 to 2100, or press **Now**. The Moon and Sun stand where they really are.
- Play 3 or 30 days and watch spring and neap tides come and go.
- Tap the sea to get high and low waters for that place, from the simulation and from the satellite map.
- Look at one tide at a time, for example the Moon's M2, the Sun's S2 or the daily K1.
- Switch the view: moving tide, range, or lag (how long after the Moon or Sun the high water comes).

![High and low waters and a three-day curve for one chosen place](.github/readme/place.jpg)

## 🎯 How good is it?

| | typical error in deep ocean | tide explained |
|---|---|---|
| Simulation, eight tides together | 7.8 cm (the tide is about 32 cm) | 93.9% |
| Main Moon tide (M2) | 6.3 cm | 94.5% |
| Main Sun tide (S2) | 3.3 cm | 90.4% |
| Main daily tide (K1) | 2.2 cm | 94.8% |
| Textbook bulges | 36 cm | none, worse than assuming no tide |

Measured against EOT20, deeper than 1000 m and within 66° of the equator. The simulation is not tuned to it: friction settings come from published papers.

Against official NOAA predictions at 12 harbours, for every hour of 2027, half of the harbours do better than 12 cm in the simulation and 7 cm in EOT20.

## ⚠️ Limits

- **Not for navigation or safety.** Use the official tide tables of your country.
- Coasts are weaker than open sea. One cell is about 55 km, so bays, straits and river mouths are blurred. San Francisco is off by 27 cm, and the range at the Amazon mouth comes out far too large.
- No weather, no yearly warming of the sea, no currents such as the Gulf Stream, and none of the dozens of smaller tides.
- Closed seas such as the Baltic have no data here.

## 🙏 Data and licence

- Tide map: **EOT20**, Hart-Davis et al. 2021, [doi 10.17882/79489](https://doi.org/10.17882/79489), CC BY 4.0, averaged here to half a degree.
- Sea bed: **ETOPO 2022**, NOAA. Harbour data: NOAA CO-OPS.
- How the Earth yields under the weight of water: load Love numbers of Han and Wahr, from [pyTMD](https://github.com/pyTMD/pyTMD).
- Code: [MIT](LICENSE).

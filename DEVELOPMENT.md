# How it works

## Run it

```
python -m venv .venv                    then activate it
pip install -r requirements.txt
python tools/fetch_data.py              inputs, about 1.3 GB of transfer, no account
python model/run_all.py --res 0.5 --save      about 25 minutes on an idle laptop, longer on a busy one
python tools/gauges.py                  harbour constants from NOAA
python tools/current_buoys.py           currents against NDBC buoys
node tools/check_dates.js               this project against NOAA predictions for 2027
python tools/build_web.py               writes docs/index.html
```

`--res 1` solves in a few minutes and is enough for experiments. Then use `tools/gauges.py 1` and `tools/build_web.py 1`.

## The model (`model/tide.py`)

- Linear shallow water equations on a sphere, one steady rhythm per tide, solved directly as a sparse complex system of about 500,000 unknowns.
- C-grid whose poles are moved to Greenland and Antarctica, so no pole lies in water. Cell faces are partly open, which keeps straits and island chains at their real width.
- Forces: equilibrium tide with the solid Earth yielding, Earth's spin, self-attraction and loading (spherical harmonics, load Love numbers).
- **Friction shared by all tides** (`shared_friction`): drag depends on the speed of the total current, so a weak tide riding on a strong one gets 1.5 times the drag rate of the strong one. The part of the drag that belongs to each tide is found by sampling phases. Drag coefficient 0.0025.
- Internal-tide drag over rough ground: Jayne and St. Laurent 2001, wavelength 10 km. It applies only where waves of that rhythm can travel, up to about 30 degrees latitude for daily tides.
- S2 also gets the twice-daily air pressure wave (Haurwitz and Cowley 1973).
- No tide measurement enters the model.
- Currents (`Model.currents`) come from the same solution: flow through opposite cell faces divided by depth, turned to east and north. Against the exact solution on a water-covered sphere: 0.4% off at 2 degrees.

What sharing the friction did for S2 on the 1 degree grid, solved with M2: 83.2% explained alone, 86.2% shared. The air pressure then changed it to 86.1%, so it is kept because it is real, not because it helps.

Results on the 0.5 degree grid, from `data/scores_0.5deg.json`:

| tide | deep error | deep tide | explained |
|---|---|---|---|
| M2 | 6.27 cm | 26.65 cm | 94.5% |
| S2 | 3.28 cm | 10.61 cm | 90.4% |
| N2 | 1.07 cm | 5.65 cm | 96.4% |
| K2 | 1.02 cm | 2.99 cm | 88.3% |
| K1 | 2.18 cm | 9.61 cm | 94.8% |
| O1 | 1.92 cm | 6.66 cm | 91.7% |
| P1 | 0.71 cm | 3.00 cm | 94.5% |
| Q1 | 0.58 cm | 1.41 cm | 83.2% |

## Currents against measurements

`tools/current_buoys.py` fits the tide to hourly current profiles of NDBC buoys and compares the main Moon current. Stations are chosen by rule: more than 15 km from land, water 20 to 200 m deep, profile over at least half the depth, at least 1400 hours, and a model cell of similar depth (within a factor of 2). The last rule was added after a first look, when cells ten times deeper than the buoy's place turned up; those buoys are listed in `data/current_buoys.json` under `left_out`.

Nine buoys remain, all off the USA. Speed: 0.5 to 2.2 times the measured one, median 1.2. Direction: median 10 degrees off, up to 44. For the seven buoys with more than 5 cm/s the simulation explains about half of the measured current, against 94% for deep-ocean height.

## Real dates (`web/astro.js`)

Mean longitudes of the Moon and Sun, tide arguments and 18.6-year corrections. Height = sum over tides of f |Z| cos(V + u - lag).

## The page (`web/`)

The tour is the list `STEPS` in `web/app.js`: text, tide, view, centre and place for each step. Links: `#step-1` to `#step-9`, `#explore`. One hidden WebGL2 canvas paints the visible globes in turn. In the currents view the white dots are patches of water, drawn around their middle place with paths stretched by 120 divided by the zoom, because real paths (hundreds of metres to some kilometres) are too short to see. Tides are stored as 16-bit millimetres and mm/s, delta coded and deflated inside the HTML. No libraries, no requests.

## Tests

```
python tests/test_solver.py             exact solutions, energy balance, friction theory, 60 days of time stepping
node tests/test_dates.js                a year of NOAA predictions gives back NOAA's own constants within 0.5 cm; eclipses
python tests/test_page.py shots         page in a browser, 1280 and 390 px; needs the solved data/*.npz
```

## Ideas

- Yearly weather cycle from the EOT20 SA and SSA layers, shown as data, not simulated.
- Finer grid near coasts, more small tides, straits with their real currents.

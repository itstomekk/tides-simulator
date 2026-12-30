# Updating

1. Change `web/`, `model/` or `tools/`. Never edit `docs/index.html` by hand.
2. Rebuild with `python tools/build_web.py` and run the tests in `DEVELOPMENT.md`.
3. Retake the pictures: `python tools/shots.py`, needs Pillow (`.github/readme/` and `docs/preview.jpg`).
4. If numbers changed, update the tables in `README.md` and `DEVELOPMENT.md` from `data/scores_0.5deg.json` and `data/dates_check.json`.
5. Commit and push to `main`. GitHub Pages serves `docs/`.

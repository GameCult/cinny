"""The oracle of the class-edge share (ruling outline-bake-edge-share), from the real baker: ridge.cards on a synthetic march, encoded by export.encode_surface / encode_geometry, decoded again, written to src/app/features/scene/ridge/edgeShare.fixture.json for lightCards.test.ts.
  RIDGE_WORK=. RIDGE_TILES=. python3 -I scripts/ridge-bake/tests/edge_share_fixture.py        (rewrites the fixture; test_ridge.py test_edge_share_fixture fails when the committed file differs from a fresh run)
The march (one card, no seam): columns 0..23 (and a guard, 24) hold a plateau 1000 m away whose crest climbs 0.3 rows per column, with flat ground GAP nats (2) behind it, 1.5 rows above the crest; column 25 is wholly front, column 26 wholly back (ground rising away from 7389 m).
Each crest column's true edge row is analytic from its crest angle and ridge.rowang."""
import os, sys, math, json
from pathlib import Path
SRC = os.environ.get('RIDGE_SRC') or str(Path(__file__).resolve().parent.parent); sys.path.insert(0, SRC)
import numpy as np, ridge, export
OUT = Path(__file__).resolve().parents[3] / 'src/app/features/scene/ridge/edgeShare.fixture.json'
NCREST, NCOL, ROWS, ROW0_PAD = 24, 27, 16, 4
FRONT, BACK = NCREST + 1, NCREST + 2         # column NCREST is a guard (one more crest column: the reader's 2x2 at the last crest column reaches the next one, which must not be the wall)
def march(gap=2.0, ground=True):
    """(d, a, h, nrm, seams, theta) of the synthetic march, with ridge.set_view applied; theta the crest angle of each of the NCREST + 1 crest columns, deg.  The plateau is NNEAR samples rising to the crest at 1000 m (0.05 nats apart: terrain, not a step); ground False leaves nothing behind the crest (sky above it)."""
    ridge.set_view(np.array([1.0, 0.0])); p = 1.0 / ridge.PXDEG_V; r0 = 400; NNEAR = 16
    far = 1000.0 * math.exp(gap) * np.exp(0.05 * np.arange(41)); d = np.concatenate([1000.0 * np.exp(-0.05 * np.arange(NNEAR - 1, -1, -1)), far if ground else []]); nk = len(d); nf = nk - NNEAR
    a0 = ridge.rowang[r0 + ROWS + ROW0_PAD] - 2 * p; a = np.zeros((nk, NCOL)); theta = ridge.rowang[r0 + ROW0_PAD] - 0.5 * p - np.arange(NCREST + 1) * 0.3 * p - 0.13 * p
    a[:NNEAR, :NCREST + 1] = a0 + (theta - a0)[None, :] * (np.arange(NNEAR) / (NNEAR - 1))[:, None]; a[NNEAR:, :NCREST + 1] = theta + 1.5 * p
    a[:, FRONT] = a0 + 40 * p; a[:NNEAR, BACK] = a0; a[NNEAR:, BACK] = a0 + 0.5 * p * np.arange(nf)
    a = np.maximum.accumulate(a, axis=0); h = np.full((nk, NCOL), 500.0); nrm = (np.zeros((nk, NCOL)), np.zeros((nk, NCOL)), np.ones((nk, NCOL)))
    return d, a, h, nrm, np.zeros((0, NCOL)), theta
def cards(**kw):
    d, a, h, nrm, seams, theta = march(**kw); return ridge.cards(d, a, h, seams, nrm)[0], theta
def edge_rows(theta):
    """The true edge of each crest column in card-canvas rows (row r spans [r, r + 1)): where the front surface, below the crest, meets the ground above it."""
    p = 1.0 / ridge.PXDEG_V; return (ridge.rowang[0] + 0.5 * p - np.asarray(theta)) / p
def build():
    c, theta = cards(); enc = dict(log_d_min=math.log(1.0), log_d_max=math.log(1000.0 * math.exp(2.0) * math.exp(2.0)), h_min_m=0.0, h_max_m=1000.0); e = edge_rows(theta); row0 = int(math.floor(e.min())) - ROW0_PAD
    cv = lambda x: np.pad(x, ((c['top'], ridge.H - c['top'] - x.shape[0]), (0, 0))); sl = slice(row0, row0 + ROWS)      # the card on the frame's rows, zero (no coverage) outside it
    sf = export.decode(export.encode_surface(cv(c['h']), enc, cv(c['wall']), cv(c['alpha']), cv(c['share']))); gm = export.decode(export.encode_geometry(cv(c['n_r']), cv(c['n_t']), cv(c['logd']), enc, cv(c['wall'])))
    ls = lambda x: x[sl].astype(int).tolist()
    return dict(encoding=dict(enc, surface='h16-wall-share16', occlude_log_d=ridge.OCCLUDE_LOGD), columns=NCOL, crest_columns=NCREST, front_column=FRONT, back_column=BACK, rows=ROWS, row0=row0,
                surface_b=ls(sf[..., 2]), surface_a=ls(sf[..., 3]), geometry_b=ls(gm[..., 2]), geometry_a=ls(gm[..., 3]), edge_row=[round(float(x - row0), 6) for x in e[:NCREST]])
def text(): return json.dumps(build(), indent=1) + '\n'
if __name__ == '__main__': OUT.write_bytes(text().encode('utf-8')); print(OUT)

# Baked sky

`npm run bake:sky` (`scripts/bake-sky.mjs`) lights two fixed moments with `sun.js`, the single source of
the sun and the air, and writes `baked.ts`. `baked.midnight` and `baked.noonday` are its
two keys. Everything here is linear RGB unless a name says `hex`.

## Per sky: `baked.midnight`, `baked.noonday`

| field                    | meaning                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `moment`                 | `{ time, lat, lon }` fed to `sun.js` (equinox, 45N, prime meridian; 00:00 and 12:00 UTC)                                                     |
| `elevation`              | sun elevation in degrees at that moment: -44.6 midnight, +45.2 noonday                                                                       |
| `sun.elevation_deg`      | the same, for scene code; fade stars by this                                                                                                 |
| `sun.azimuth_deg`        | degrees clockwise from north, 0..360                                                                                                         |
| `sun.color_linear`       | direct sun colour at normal incidence, clear zenith ~ 1; multiply by `max(0, dot(n, toSun))`                                                 |
| `ambient_linear`         | sky ambient on an upward surface, with a night floor of `AMBIENT_FLOOR` (a moonlit skyglow, not black); daylight is `sun.js`'s own `diffuse` |
| `horizon_hex`            | colour of the last gradient stop, the horizon                                                                                                |
| `gradient`               | 7 sRGB hex stops, zenith to horizon                                                                                                          |
| `tokens`, `bubbles`, ... | theme colours (see `skyTokens.js`)                                                                                                           |

The two skies are single moments. To fade stars through twilight, take the elevation from `sun.js` at the
viewer's real time (`sunPosition(time, lat, lon).elevation`) rather than from `baked.<sky>.sun`, which only
ever says -44.6 or +45.2.

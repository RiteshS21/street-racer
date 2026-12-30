// Runs beside the game: downloads and decodes the next stretch of map without holding up the picture.
import { fetchTown } from './overture.js';
import { split, REGION, RIM } from './stream.js';
import * as S from './sim.js';

const active = new Map();
onmessage = async ({ data: { id, lat, lon, x, z, map, size, cancel } }) => {
  if (cancel !== undefined) { active.get(cancel)?.abort(); active.delete(cancel); return; }
  const ctrl = new AbortController();
  active.set(id, ctrl);
  try {
    if (map) { postMessage({ id, sections: split(map, x, z, size) }); return; }
    const [la, lo] = S.unproject(x + REGION / 2, z + REGION / 2, lat, lon);
    // The extra covers the streets just outside, and the slight stretch of the map far from the start.
    const next = S.parseMap(await fetchTown(la, lo, REGION / 2 + RIM + 3, AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)])), lat, lon);
    postMessage({ id, sections: split(next, x, z, REGION) });
  } catch (e) { postMessage({ id, error: String(e.message ?? e) }); }
  finally { active.delete(id); }
};

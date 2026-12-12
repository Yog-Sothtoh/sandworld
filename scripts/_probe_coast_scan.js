(() => {
  const se = window.__worldSandboxApp && window.__worldSandboxApp.engine;
  const bd = se && se._backdropInstance;
  if (!bd || !bd.getSurfacePointAtLatLon) return { error: "no backdrop" };
  const sea = 0.168; // backdrop_spec.params.sea_level
  const elev = (lat, lon) => {
    const p = bd.getSurfacePointAtLatLon(lat, lon);
    return p ? Number(p.normElevation) : NaN;
  };
  const isWater = (e) => e < sea - 0.002 && e > sea - 0.030; // shallow shelf, not abyss
  const isLand = (e) => e > sea + 0.02;
  const buckets = { west: [], east: [], north: [], south: [] };

  for (let lat = -70; lat <= 78; lat += 1.5) {
    for (let lon = -180; lon < 180; lon += 2) {
      const e0 = elev(lat, lon);
      if (!isWater(e0)) continue;
      // Open sea only: most of a 5-degree ring must be water, which rejects inland lakes.
      let ringWater = 0;
      let ringTotal = 0;
      for (let a = 0; a < 8; a++) {
        const th = (a / 8) * Math.PI * 2;
        const e = elev(lat + Math.sin(th) * 5, lon + Math.cos(th) * 5);
        ringTotal++;
        if (e < sea - 0.002) ringWater++;
      }
      if (ringWater / ringTotal < 0.75) continue;
      // Coastal: land within ~1.6 degrees on at least one side.
      let landNear = 0;
      for (const [dLat, dLon] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) {
        if (isLand(elev(lat + dLat, lon + dLon))) landNear++;
      }
      if (landNear < 1) continue;
      const rec = { lat, lon, landNear, ne: Math.round(e0 * 10000) / 10000 };
      if (lat > 55) buckets.north.push(rec);
      else if (lat < -45 && lon > -110 && lon < 70) buckets.south.push(rec);
      else if (lon < -70 && lat > -40 && lat < 40) buckets.west.push(rec);
      else if (lon > 90 && lat > -40 && lat < 20) buckets.east.push(rec);
    }
  }
  const pick = (arr) => arr.sort((a, b) => b.landNear - a.landNear).slice(0, 4);
  return {
    west: pick(buckets.west), east: pick(buckets.east),
    north: pick(buckets.north), south: pick(buckets.south),
  };
})()

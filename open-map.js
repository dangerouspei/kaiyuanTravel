const MAPLIBRE_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/5.6.2';
const BRIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright';
const ZOOM_RANGE = [0, 19];
const AXIS = 6378245;
const ECCENTRICITY = 0.00669342162296594323;

function gcjOffset(longitude, latitude) {
  const x = longitude - 105;
  const y = latitude - 35;
  const common = (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
  let north = -100 + 2 * x + 3 * y + .2 * y * y + .1 * x * y + .2 * Math.sqrt(Math.abs(x));
  north += common + (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y * Math.PI / 3)) * 2 / 3;
  north += (160 * Math.sin(y * Math.PI / 12) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
  let east = 300 + x + 2 * y + .1 * x * x + .1 * x * y + .1 * Math.sqrt(Math.abs(x));
  east += common + (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x * Math.PI / 3)) * 2 / 3;
  east += (150 * Math.sin(x * Math.PI / 12) + 300 * Math.sin(x * Math.PI / 30)) * 2 / 3;
  const radians = latitude * Math.PI / 180;
  const magic = 1 - ECCENTRICITY * Math.sin(radians) ** 2;
  return [
    east * 180 / (AXIS / Math.sqrt(magic) * Math.cos(radians) * Math.PI),
    north * 180 / (AXIS * (1 - ECCENTRICITY) / (magic * Math.sqrt(magic)) * Math.PI)
  ];
}

export function toWgs84([longitude, latitude]) {
  if (longitude < 72.004 || longitude > 137.8347 || latitude < .8293 || latitude > 55.8271) {
    return [longitude, latitude];
  }
  let x = longitude;
  let y = latitude;
  for (let pass = 0; pass < 5; pass++) {
    const [east, north] = gcjOffset(x, y);
    x = longitude - east;
    y = latitude - north;
  }
  return [x, y];
}

function loadResource(tag, attributes) {
  return new Promise((resolve, reject) => {
    const node = Object.assign(document.createElement(tag), attributes);
    const timer = setTimeout(() => complete(false), 8000);
    function complete(success) {
      clearTimeout(timer);
      node.onload = node.onerror = null;
      if (success) resolve();
      else {
        node.remove();
        reject(new Error('MapLibre resource unavailable'));
      }
    }
    node.onload = () => complete(true);
    node.onerror = () => complete(false);
    document.head.append(node);
  });
}

function styleBaseMap(map) {
  const { layers } = map.getStyle();
  for (const layer of layers) {
    if (layer.type !== 'symbol' || layer['source-layer'] !== 'place' || !layer.layout?.['text-field']) continue;
    if (/country/i.test(layer.id)) {
      const original = layer.paint?.['text-color'];
      map.setPaintProperty(layer.id, 'text-color', [
        'case',
        ['any', ['==', ['get', 'iso_a2'], 'CN'],
          ['in', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name'], ''],
            ['literal', ['China', 'People’s Republic of China', '中国', '中华人民共和国']]]],
        typeof original === 'string' ? original : '#36423e',
        '#9a9e99'
      ]);
    } else if (!/continent|state|province|region/i.test(layer.id)) {
      map.setPaintProperty(layer.id, 'text-color', '#858984');
    }
  }

  const boundaryIndex = layers.findLastIndex(layer =>
    layer.type === 'line' && layer['source-layer'] === 'boundary');
  if (boundaryIndex < 0) return;
  map.addLayer({
    id: 'province-boundaries',
    type: 'line',
    source: layers[boundaryIndex].source,
    'source-layer': 'boundary',
    filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#7c8992',
      'line-opacity': .88,
      'line-width': ['interpolate', ['linear'], ['zoom'], 2, 1, 6, 1.65, 11, 2.25]
    }
  }, layers[boundaryIndex + 1]?.id);
}

function addRoutes(map, routes) {
  if (!routes.length) return;
  map.addSource('review-routes', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: routes.map(route => ({
        type: 'Feature',
        properties: { name: route.name },
        geometry: { type: 'LineString', coordinates: route.coordinates.map(toWgs84) }
      }))
    }
  });
  map.addLayer({
    id: 'review-routes',
    type: 'line',
    source: 'review-routes',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#16879a', 'line-width': 4, 'line-dasharray': [2, 1] }
  });
}

export async function openFreeRoadMap(container, routes, onChange, chinaBounds) {
  await Promise.all([
    loadResource('link', { rel: 'stylesheet', href: MAPLIBRE_CDN + '/maplibre-gl.css' }),
    loadResource('script', { src: MAPLIBRE_CDN + '/maplibre-gl.js' })
  ]);
  if (!container.clientWidth || !container.clientHeight) {
    throw new Error('MapLibre container has no size');
  }
  const { Map, AttributionControl } = globalThis.maplibregl;
  const map = new Map({
    container,
    style: BRIGHT_STYLE,
    bounds: chinaBounds,
    fitBoundsOptions: { padding: 22 },
    minZoom: ZOOM_RANGE[0],
    maxZoom: ZOOM_RANGE[1],
    renderWorldCopies: false,
    dragRotate: false,
    pitchWithRotate: false,
    keyboard: false,
    touchPitch: false,
    attributionControl: false
  });
  try {
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl());
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('OpenFreeMap tiles unavailable')), 11000);
      map.once('load', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (!map.queryRenderedFeatures().length) {
      throw new Error('OpenFreeMap loaded without visible map features');
    }
    styleBaseMap(map);
    addRoutes(map, routes);
    for (const name of ['move', 'resize']) map.on(name, onChange);
  } catch (error) {
    map.remove();
    throw error;
  }

  const projected = new WeakMap();
  const fit = bounds => map.fitBounds(bounds, { padding: 22, duration: 0 });
  return {
    china: () => fit(chinaBounds),
    fitBounds: bounds => fit(bounds.map(toWgs84)),
    project: coordinates => {
      if (!projected.has(coordinates)) projected.set(coordinates, toWgs84(coordinates));
      const { x, y } = map.project(projected.get(coordinates));
      return [x, y];
    },
    zoom: () => map.getZoom(),
    changeZoom: step => map.setZoom(Math.min(ZOOM_RANGE[1], Math.max(ZOOM_RANGE[0], map.getZoom() + step))),
    zoomCluster: coordinates => map.jumpTo({
      center: toWgs84(coordinates), zoom: Math.min(ZOOM_RANGE[1], map.getZoom() + 2)
    }),
    zoomRange: ZOOM_RANGE,
    resize: () => map.resize(),
    pan: (x, y) => map.panBy([-x, -y]),
    pixelsPerKm: () => {
      const { lng, lat } = map.getCenter();
      const delta = 1 / (111.32 * Math.cos(lat * Math.PI / 180));
      return Math.abs(map.project([lng + delta, lat]).x - map.project([lng, lat]).x);
    }
  };
}

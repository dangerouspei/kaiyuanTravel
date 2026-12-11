import { mapConfig } from './map-config.js';
import { openFreeRoadMap } from './open-map.js?v=3';
export { toGcj02 } from './open-map.js?v=3';

const CHINA_VIEW = [[73, 3], [135.2, 54]];
const ZOOM_RANGE = [2, 19];

async function readConfig() {
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const { localMapConfig } = loopback ? (await import('./map.local.js').catch(() => ({}))) : {};
  return {
    key: localMapConfig?.key?.trim() || mapConfig.key.trim(),
    security: mapConfig.serviceHost.trim()
      ? { serviceHost: mapConfig.serviceHost.trim().replace(/\/$/, '') }
      : localMapConfig?.securityJsCode?.trim()
        ? { securityJsCode: localMapConfig.securityJsCode.trim() }
        : null
  };
}

function loadSdk(key, security) {
  window._AMapSecurityConfig = security;
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const source = new URL('https://webapi.amap.com/maps');
    source.search = new URLSearchParams({ v: '2.0', key });
    script.src = source.href;
    const timer = setTimeout(() => finish(null), 10000);
    function finish(sdk) {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      if (sdk?.Map) resolve(sdk);
      else {
        script.remove();
        reject(new Error('AMap SDK unavailable'));
      }
    }
    script.onload = () => finish(window.AMap);
    script.onerror = () => finish(null);
    document.head.append(script);
  });
}

async function openAMap(container, routes, onChange, { key, security }) {
  const AMap = await loadSdk(key, security);
  const map = new AMap.Map(container, {
    center: [103.6, 35.5],
    zoom: 3,
    zooms: ZOOM_RANGE,
    viewMode: '2D',
    keyboardEnable: false,
    mapStyle: mapConfig.style
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('AMap map unavailable')), 12000);
      map.on('complete', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    for (const name of ['mapmove', 'moveend', 'zoomchange', 'zoomend', 'resize']) map.on(name, onChange);
    for (const route of routes) {
      map.add(new AMap.Polyline({
        path: route.coordinates,
        strokeColor: '#16879a',
        strokeWeight: 4,
        strokeStyle: 'dashed'
      }));
    }
  } catch (error) {
    map.destroy();
    throw error;
  }
  const fit = ([southwest, northeast], { padding, maxZoom } = {}) => {
    const bounds = new AMap.Bounds(southwest, northeast);
    if (padding === undefined) return map.setBounds(bounds);
    const insets = typeof padding === 'number' ? [padding, padding, padding, padding]
      : [padding.top, padding.bottom, padding.left, padding.right];
    map.setBounds(bounds, true, insets);
    if (maxZoom !== undefined && map.getZoom() > maxZoom) map.setZoom(maxZoom, true);
  };
  return {
    china: () => fit(CHINA_VIEW),
    fitBounds: fit,
    focus: (coordinates, zoom) => map.setZoomAndCenter(zoom, coordinates),
    saveView: () => {
      const center = map.getCenter();
      const zoom = map.getZoom();
      return () => map.setZoomAndCenter(zoom, center);
    },
    project: ([lng, lat]) => {
      const point = map.lngLatToContainer(new AMap.LngLat(lng, lat));
      return [point.getX(), point.getY()];
    },
    zoom: () => map.getZoom(),
    changeZoom: (step) => map.setZoom(Math.min(ZOOM_RANGE[1], Math.max(ZOOM_RANGE[0], map.getZoom() + step))),
    zoomCluster: (coordinates) => map.setZoomAndCenter(Math.min(ZOOM_RANGE[1], map.getZoom() + 2), coordinates),
    zoomRange: ZOOM_RANGE,
    pan: (x, y) => map.panBy(x, y),
    pixelsPerKm: () => 1000 / map.getResolution()
  };
}

export async function openRoadMap(container, routes, onChange) {
  const config = await readConfig();
  if (config.key && config.security) {
    try {
      return await openAMap(container, routes, onChange, config);
    } catch {
      container.replaceChildren();
    }
  }
  return openFreeRoadMap(container, routes, onChange, CHINA_VIEW);
}

import { openRoadMap } from './road-map.js?v=3';
import { setupReviewRequests } from './review-requests.js?v=13';

const $ = (selector) => document.querySelector(selector);
const viewport = $('.viewport');
const stage = $('.map-stage');
const markers = $('.markers');
const mapContainer = $('.road-map');
const detail = $('.detail');
const filters = $('.filters');
const provinceFilter = $('.province-select');
const message = $('.map-message');
const svgNS = 'http://www.w3.org/2000/svg';
const colors = {
  '硬核':   { color: '#96610f', tint: '#fff3d5', rim: '#ebd09a', ink: '#735017' },
  '很不错': { color: '#b16b27', tint: '#fff0df', rim: '#f0d5ae', ink: '#85511f' },
  '还不错': { color: '#528344', tint: '#edf6e8', rim: '#d4e5c8', ink: '#3e662f' },
  '一般':   { color: '#497898', tint: '#ebf6fc', rim: '#cfe3ee', ink: '#395d78' },
  '免税店': { color: '#8e4681', tint: '#faedf7', rim: '#ebcde5', ink: '#713669', glyph: 'M5 4a3 3 0 0 1 6 0h2l1 10H2L3 4zm1.5 0h3a1.5 1.5 0 0 0-3 0z' },
  '未评级': { color: '#667281', tint: '#eef1f5', rim: '#dbe1e9', ink: '#4b5766', glyph: 'M8 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6z' }
};
const ratingBadges = {
  '硬核': ['rating-hardcore', '45 6 339 404'],
  '很不错': ['rating-great', '412 102 281 281'],
  '还不错': ['rating-good', '726.5 102 281 281'],
  '一般': ['rating-average', '1041.5 102 281 281']
};
const categories = Object.keys(colors);
const selected = new Set(categories);
const camera = { x: 0, y: 0, z: 1 };
const scene = { width: 2000, height: 1320 };
const pin = 'M17 2.3C9.6 2.3 3.4 8.2 3.4 15.9c0 9.4 9.3 14.9 12.7 22.6.4.8 1.4.8 1.8 0 3.4-7.7 12.7-13.2 12.7-22.6C30.6 8.2 24.4 2.3 17 2.3Z';
const closeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const playIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10 8 6 4-6 4z" fill="currentColor"/></svg>';

let places = [];
let atlasPlaces = [];
let routes = [];
let atlasSource = '';
let selectedProvince = '';
let minZoom = 0.3;
let maxZoom = 7;
let mapReady = false;
let roadMap = null;
let roadMapFinished = false;
let activePlace = null;
let openGroup = null;
let animation = 0;
let pendingFocus = null;
let routeMode = false;
let routeProvince = '';
let routeView;
let routeLoading;
const markerButtons = new Map();

// The SVG atlas uses the same local projection for its geometry, POIs and routes.
function project([longitude, latitude]) {
  return [(longitude - 118.55) * 740, (32.42 - latitude) * 865];
}

function size() {
  return { width: viewport.clientWidth, height: viewport.clientHeight };
}

function applyColor(node, rating) {
  for (const [key, value] of Object.entries(colors[rating])) {
    if (key !== 'glyph') node.style.setProperty('--' + key, value);
  }
}

function badgeMarkup(rating, placement = '') {
  const [clip, viewBox] = ratingBadges[rating];
  const extraClass = rating === '硬核' ? ' rating-art-hardcore' : '';
  return '<svg class="rating-art' + extraClass + '" aria-hidden="true" viewBox="' + viewBox + '"' + placement + '>' +
    '<image href="./assets/rating-icons.jpg" width="1376" height="417" clip-path="url(#' + clip +
    ')"/></svg>';
}

function glyph(rating) {
  if (ratingBadges[rating]) return badgeMarkup(rating);
  return '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="' + colors[rating].glyph + '"/></svg>';
}

function buildFilters() {
  for (const rating of categories) {
    if (rating === '未评级') continue;
    const button = document.createElement('button');
    button.className = 'filter';
    button.type = 'button';
    button.setAttribute('aria-label', rating);
    button.setAttribute('aria-pressed', 'true');
    applyColor(button, rating);
    const icon = document.createElement('span');
    icon.className = 'filter-glyph';
    icon.innerHTML = glyph(rating);
    const label = document.createElement('span');
    label.className = 'filter-label';
    label.textContent = rating;
    button.append(icon, label);
    button.addEventListener('click', () => {
      if (selected.has(rating)) selected.delete(rating);
      else selected.add(rating);
      button.setAttribute('aria-pressed', selected.has(rating));
      if (activePlace && !selected.has(activePlace.rating)) closeDetail();
      if (openGroup) closeDetail();
      scheduleRender();
    });
    filters.append(button);
  }
}

function setRouteMode(enabled) {
  if (routeMode === enabled) return;
  routeMode = enabled;
  $('.mode-reviews').setAttribute('aria-pressed', !enabled);
  $('.mode-routes').setAttribute('aria-pressed', enabled);
  $('.mode-switch').classList.toggle('show-routes', enabled);
  $('.review-controls').hidden = enabled;
  $('.map-info').open = false;
  $('.season-filters').hidden = !enabled;
  pendingFocus = null;
  closeDetail();
  $('.map-frame').classList.toggle('route-mode', enabled);
  $('.map-frame').inert = enabled;
  $('.route-view').hidden = !enabled;
  provinceFilter.value = enabled ? routeProvince : selectedProvince;
  if (enabled) showRouteView();
  else {
    routeView?.hide();
    roadMap?.resize?.();
  }
  scheduleRender();
}

async function showRouteView() {
  const root = $('.route-view');
  const status = root.querySelector('.route-status');
  try {
    if (!routeView) {
      status.textContent = '正在加载路线…';
      routeLoading ??= import('./route-view.js?v=3')
        .then(module => module.createRouteView(root, viewport, markers, $('.map-scale')));
      routeView = await routeLoading;
    }
    if (routeMode) {
      const seasons = [...document.querySelectorAll('.season-filters [aria-pressed="true"]')]
        .map(button => button.textContent.trim());
      routeView.show(routeProvince, seasons, roadMap, roadMapFinished);
      scheduleRender();
    }
  } catch {
    routeLoading = undefined;
    status.hidden = false;
    status.textContent = '路线加载失败，请切换到点评后重新打开。';
  }
}

function buildProvinceFilter() {
  const provinces = [...new Set(places.map(place => place.province).filter(Boolean))];
  for (const province of provinces.sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
    const option = document.createElement('option');
    option.value = option.textContent = province;
    provinceFilter.append(option);
  }
  provinceFilter.disabled = !provinces.length;
}

function matchesFilters(place) {
  return selected.has(place.rating) && (!selectedProvince || place.province === selectedProvince);
}

function fitProvince() {
  if (!roadMap || !selectedProvince) {
    fitAll();
    return;
  }
  const coordinates = places.filter(place => place.province === selectedProvince)
    .map(place => place.coordinates);
  if (!coordinates.length) return;
  const lngs = coordinates.map(([lng]) => lng);
  const lats = coordinates.map(([, lat]) => lat);
  // Pad the bounds in both directions, including provinces with a single point.
  roadMap.fitBounds([
    [Math.min(...lngs) - .05, Math.min(...lats) - .05],
    [Math.max(...lngs) + .05, Math.max(...lats) + .05]
  ]);
  scheduleRender();
}

function fitAll() {
  if (roadMap) {
    roadMap.china();
    scheduleRender();
    return;
  }
  if (!mapReady) return;
  const { width, height } = size();
  if (!width || !height) return;
  const points = atlasPlaces.map(place => place.point);
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  const left = points.length ? Math.min(...xs) : 590;
  const right = points.length ? Math.max(...xs) : 1190;
  const top = points.length ? Math.min(...ys) : 360;
  const bottom = points.length ? Math.max(...ys) : 1070;
  const mobile = width < 600;
  const xSpace = mobile ? 66 : 150;
  const ySpace = mobile ? 149 : 133;
  const z = Math.min(
    Math.max(1, width - xSpace) / Math.max(270, right - left),
    Math.max(1, height - ySpace) / Math.max(270, bottom - top),
    1.05
  );
  minZoom = Math.min(z, Math.max(width / scene.width, height / scene.height) * (mobile ? .44 : .76));
  maxZoom = Math.max(6.8, z * 7);
  const offset = mobile ? 0 : Math.min(175, Math.max(0, (width - (right - left) * z) / 2 - 91));
  camera.x = width / 2 - ((left + right) / 2) * z - offset;
  camera.y = height / 2 - ((top + bottom) / 2) * z + (mobile ? 13 : 7);
  camera.z = z;
  constrainCamera();
  render();
}

function constrainCamera() {
  const { width, height } = size();
  const clampOffset = (offset, space) => Math.max(Math.min(0, space), Math.min(Math.max(0, space), offset));
  camera.x = clampOffset(camera.x, width - scene.width * camera.z);
  camera.y = clampOffset(camera.y, height - scene.height * camera.z);
}

function zoomAt(factor, x, y) {
  if (!mapReady) return;
  const next = Math.min(maxZoom, Math.max(minZoom, camera.z * factor));
  const ratio = next / camera.z;
  camera.x = x - (x - camera.x) * ratio;
  camera.y = y - (y - camera.y) * ratio;
  camera.z = next;
  constrainCamera();
  scheduleRender();
}

function zoomCenter(factor) {
  if (roadMap) {
    roadMap.changeZoom(Math.sign(factor - 1));
    return;
  }
  const { width, height } = size();
  zoomAt(factor, width / 2, height / 2);
}

function scheduleRender() {
  if (!animation) animation = requestAnimationFrame(render);
}

function groupVisiblePlaces(width, height) {
  const groups = [];
  for (const place of roadMap ? places : atlasPlaces) {
    if (!matchesFilters(place)) continue;
    const [x, y] = roadMap?.project(place.coordinates)
      ?? [camera.x + place.point[0] * camera.z, camera.y + place.point[1] * camera.z];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < -26 || y < -26 || x > width + 26 || y > height + 26) continue;
    const group = groups.find(item => Math.hypot(item.x - x, item.y - y) < 42);
    if (!group) {
      groups.push({ x, y, places: [place] });
      continue;
    }
    const count = group.places.length;
    group.x = (group.x * count + x) / (count + 1);
    group.y = (group.y * count + y) / (count + 1);
    group.places.push(place);
  }
  return groups;
}

function clusterRating(group) {
  return categories.find(rating => group.places.some(place => place.rating === rating));
}

function markerMarkup(rating) {
  if (ratingBadges[rating]) {
    const placement = rating === '硬核' ? ' x="-3" y="-6" width="40" height="40"'
      : ' x="0" y="0" width="34" height="34"';
    return '<svg viewBox="0 0 34 41" aria-hidden="true">' +
      '<path d="M9 29h16l-7.3 10a.85.85 0 0 1-1.4 0Z" fill="var(--color)" stroke="white" stroke-width="1.5"/>' +
      badgeMarkup(rating, placement) + '</svg>';
  }
  return '<svg viewBox="0 0 34 41" aria-hidden="true"><path d="' + pin +
    '" fill="var(--color)" stroke="white" stroke-width="2"/><path transform="translate(9 7.6)" d="' +
    colors[rating].glyph + '" fill="white"/></svg>';
}

function newMarker(group) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'marker';
  const single = group.places.length === 1;
  if (single) {
    const place = group.places[0];
    applyColor(button, place.rating);
    button.innerHTML = markerMarkup(place.rating);
    button.setAttribute('aria-label', place.name + '，' + place.rating);
    button.addEventListener('click', () => showPlace(place, button));
  } else {
    button.classList.add('cluster');
    const rating = clusterRating(group);
    applyColor(button, rating);
    const art = document.createElement('span');
    art.className = 'cluster-art';
    art.innerHTML = glyph(rating);
    const count = document.createElement('span');
    count.className = 'cluster-count';
    count.textContent = group.places.length;
    button.append(art, count);
    button.setAttribute('aria-label', group.places.length + ' 个景点，最高评价：' + rating + '，查看分组');
    button.addEventListener('click', () => showCluster(button));
  }
  markers.append(button);
  return button;
}

function render() {
  animation = 0;
  if (routeMode) {
    routeView?.render();
    if (roadMap) renderScale(roadMap.pixelsPerKm());
    return;
  }
  if (!mapReady) return;
  stage.style.transform = 'translate3d(' + camera.x + 'px,' + camera.y + 'px,0) scale(' + camera.z + ')';
  const { width, height } = size();
  const groups = groupVisiblePlaces(width, height);
  const boxes = groups.map(({x, y, places}) =>
    places.length === 1 ? [x - 17, y - 39, x + 17, y + 2] : [x - 20, y - 20, x + 20, y + 20]);
  const current = new Set();
  for (const group of groups) {
    const id = group.places.map(place => place.id).join('|');
    current.add(id);
    let button = markerButtons.get(id);
    if (!button) {
      button = newMarker(group);
      markerButtons.set(id, button);
    }
    button.group = group;
    button.style.left = group.x + 'px';
    button.style.top = group.y + 'px';
    if (group.places.length === 1) renderLabel(button, group, boxes, width, height);
  }
  for (const [id, button] of markerButtons) {
    if (!current.has(id)) {
      button.remove();
      markerButtons.delete(id);
    }
  }
  if (pendingFocus) {
    const target = groups.find(group => group.places.some(place => pendingFocus.has(place.id)));
    if (target) markerButtons.get(target.places.map(place => place.id).join('|')).focus({ preventScroll: true });
    pendingFocus = null;
  }
  const count = (roadMap ? places : atlasPlaces).filter(matchesFilters).length;
  const status = '当前显示 ' + count + ' 个景点';
  if ($('#filter-status').textContent !== status) $('#filter-status').textContent = status;
  message.hidden = count > 0;
  if (!count) {
    message.textContent = !selected.size ? '请选择一个评价'
      : !roadMap && selectedProvince && selectedProvince !== '江苏' ? '当前示意底图只展示常州景点'
      : '没有符合筛选的景点';
  }
  const zoom = roadMap?.zoom() ?? camera.z;
  const [minimum, maximum] = roadMap?.zoomRange ?? [minZoom, maxZoom];
  $('.zoom-in').disabled = zoom >= maximum - 0.001;
  $('.zoom-out').disabled = zoom <= minimum + 0.001;
  renderScale(roadMap?.pixelsPerKm() ?? 740 * camera.z / 94.7);
}

function renderScale(pixelsPerKm) {
  $('.map-scale').hidden = !Number.isFinite(pixelsPerKm) || pixelsPerKm <= 0;
  const km = [2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, .5, .2, .1, .05, .02]
    .find(value => value * pixelsPerKm < 94) ?? .01;
  $('.map-scale span').textContent = km >= 1 ? km + ' km' : km * 1000 + ' m';
  $('.map-scale i').style.width = km * pixelsPerKm + 'px';
}

function renderLabel(button, group, boxes, width, height) {
  const place = group.places[0];
  button.setAttribute('aria-current', place === activePlace);
  let label = button.querySelector('.marker-label');
  const labelWidth = place.name.length * (width < 600 ? 12 : 13) + 5;
  const rightBox = [group.x + 18, group.y - 31, group.x + 18 + labelWidth, group.y - 11];
  const leftBox = [group.x - 18 - labelWidth, group.y - 31, group.x - 18, group.y - 11];
  const canPlace = ([l, t, r, b]) => l > 8 && r < width - 8 && t > 0 && b < height - 8 &&
    !boxes.some(([x1, y1, x2, y2]) => l < x2 && r > x1 && t < y2 && b > y1);
  const useRight = canPlace(rightBox);
  const useLeft = !useRight && canPlace(leftBox);
  if (!useRight && !useLeft) {
    label?.remove();
    return;
  }
  if (!label) {
    label = document.createElement('span');
    label.setAttribute('aria-hidden', 'true');
    label.textContent = place.name;
    button.append(label);
  }
  label.className = useRight ? 'marker-label' : 'marker-label left';
  boxes.push(useRight ? rightBox : leftBox);
}

let detailAnchor = null;
function openDetail(title, anchor) {
  detail.replaceChildren();
  const heading = document.createElement('h2');
  heading.textContent = title;
  const close = document.createElement('button');
  close.className = 'close-detail';
  close.type = 'button';
  close.setAttribute('aria-label', '关闭详情');
  close.innerHTML = closeIcon;
  close.addEventListener('click', () => closeDetail(true));
  detail.append(heading, close);
  detail.hidden = false;
  detailAnchor = anchor;
}

function closeDetail(restoreFocus = false) {
  if (detail.hidden) return;
  detail.hidden = true;
  activePlace = null;
  openGroup = null;
  if (restoreFocus) {
    if (detailAnchor?.isConnected) detailAnchor.focus({ preventScroll: true });
    else viewport.focus({ preventScroll: true });
  }
  detailAnchor = null;
  scheduleRender();
}

function showPlace(place, anchor) {
  activePlace = place;
  openGroup = null;
  openDetail(place.name, anchor);
  const rating = document.createElement('p');
  rating.className = 'rating-line';
  applyColor(rating, place.rating);
  const icon = document.createElement('span');
  icon.className = 'detail-glyph';
  icon.innerHTML = glyph(place.rating);
  rating.append(icon, place.rating);
  detail.append(rating);
  if (place.videoUrl && /^https:\/\/(?:www\.)?bilibili\.com\/video\//i.test(place.videoUrl)) {
    const link = document.createElement('a');
    link.className = 'video-link';
    link.href = place.videoUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.innerHTML = playIcon + '观看原视频';
    detail.append(link);
  }
  detail.querySelector('.close-detail').focus({ preventScroll: true });
  scheduleRender();
}

function showCluster(button) {
  const group = button.group;
  if (roadMap && roadMap.zoom() < roadMap.zoomRange[1] - 1) {
    closeDetail();
    if (button === document.activeElement) pendingFocus = new Set(group.places.map(place => place.id));
    const sum = group.places.reduce(([x, y], { coordinates: [lng, lat] }) => [x + lng, y + lat], [0, 0]);
    roadMap.zoomCluster(sum.map(value => value / group.places.length));
    return;
  }
  if (!roadMap && camera.z < maxZoom * .83) {
    closeDetail();
    const { width, height } = size();
    const mapX = (group.x - camera.x) / camera.z;
    const mapY = (group.y - camera.y) / camera.z;
    camera.z = Math.min(maxZoom, camera.z * 1.95);
    camera.x = width / 2 - mapX * camera.z;
    camera.y = height / 2 - mapY * camera.z;
    constrainCamera();
    if (button === document.activeElement) pendingFocus = new Set(group.places.map(place => place.id));
    scheduleRender();
    return;
  }
  activePlace = null;
  openGroup = group;
  openDetail(group.places.length + ' 个景点', button);
  const list = document.createElement('div');
  list.className = 'cluster-list';
  for (const place of group.places) {
    const row = document.createElement('button');
    row.className = 'cluster-row';
    row.type = 'button';
    applyColor(row, place.rating);
    const icon = document.createElement('span');
    icon.className = 'row-glyph';
    icon.innerHTML = glyph(place.rating);
    row.append(icon, place.name);
    row.addEventListener('click', () => showPlace(place, button));
    list.append(row);
  }
  detail.append(list);
  list.querySelector('button')?.focus({ preventScroll: true });
}

function attachControls() {
  $('.mode-reviews').addEventListener('click', () => setRouteMode(false));
  $('.mode-routes').addEventListener('click', () => setRouteMode(true));
  for (const button of $('.season-filters').querySelectorAll('button')) {
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') === 'false');
      showRouteView();
    });
  }
  $('.reset').addEventListener('click', () => { closeDetail(); fitAll(); });
  provinceFilter.addEventListener('change', () => {
    if (routeMode) {
      routeProvince = provinceFilter.value;
      showRouteView();
      return;
    }
    selectedProvince = provinceFilter.value;
    closeDetail();
    fitProvince();
  });
  $('.zoom-in').addEventListener('click', () => zoomCenter(1.45));
  $('.zoom-out').addEventListener('click', () => zoomCenter(1 / 1.45));
  viewport.addEventListener('wheel', event => {
    if (roadMap) {
      if (!event.target.closest('.markers')) return;
      const target = document.elementsFromPoint(event.clientX, event.clientY)
        .find(element => mapContainer.contains(element));
      if (!target) return;
      // Markers sit above the SDK's wheel listener. Forward once to the map beneath them.
      event.preventDefault();
      target.dispatchEvent(new WheelEvent('wheel', event));
      return;
    }
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const factor = Math.exp(-Math.sign(event.deltaY) * .23);
    zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false });

  const pointers = new Map();
  let lastGesture;
  let dragged = false;
  function gesture() {
    const [a, b] = pointers.values();
    if (!b) return a ? { ...a, span: 0 } : null;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) };
  }
  viewport.addEventListener('pointerdown', event => {
    if (roadMap || event.button !== 0 || !mapReady) return;
    if (!pointers.size) {
      dragged = false;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastGesture = gesture();
  });
  viewport.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const next = gesture();
    const dx = next.x - lastGesture.x;
    const dy = next.y - lastGesture.y;
    if (!dragged && !next.span && Math.hypot(dx, dy) < 4) return;
    if (!dragged) {
      dragged = true;
      for (const id of pointers.keys()) viewport.setPointerCapture(id);
      viewport.classList.add('dragging');
    }
    if (next.span && lastGesture.span) {
      const rect = viewport.getBoundingClientRect();
      zoomAt(next.span / lastGesture.span, lastGesture.x - rect.left, lastGesture.y - rect.top);
    }
    camera.x += dx;
    camera.y += dy;
    constrainCamera();
    lastGesture = next;
    scheduleRender();
  });
  function end(event) {
    if (!pointers.delete(event.pointerId)) return;
    lastGesture = gesture();
    if (!pointers.size) viewport.classList.remove('dragging');
  }
  viewport.addEventListener('pointerup', end);
  viewport.addEventListener('pointercancel', end);
  viewport.addEventListener('pointerleave', event => {
    if (!viewport.hasPointerCapture(event.pointerId) && event.pointerType === 'mouse') end(event);
  });
  viewport.addEventListener('click', event => {
    if (event.detail && dragged) {
      event.stopPropagation();
      dragged = false;
    } else if (!event.target.closest('.marker')) {
      closeDetail();
    }
  }, true);
  viewport.addEventListener('keydown', event => {
    if (event.target !== viewport) return;
    const movement = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    if (event.key === '+' || event.key === '=') zoomCenter(1.45);
    else if (event.key === '-') zoomCenter(1 / 1.45);
    else if (event.key === 'Home') fitAll();
    else if (movement[event.key]) {
      if (roadMap) roadMap.pan(...movement[event.key]);
      else {
        camera.x += movement[event.key][0];
        camera.y += movement[event.key][1];
        constrainCamera();
        scheduleRender();
      }
    } else return;
    event.preventDefault();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeDetail(true);
  });
  let measured;
  new ResizeObserver(() => {
    const next = size();
    if (!next.width || !next.height) return;
    if (!measured || next.width !== measured.width || next.height !== measured.height) {
      measured = next;
      if (roadMap) scheduleRender();
      else fitAll();
    }
  }).observe(viewport);
}

function routeGeometry(data) {
  const byId = new Map(places.map(place => [place.id, place.coordinates]));
  return (data.routes || []).flatMap(route => {
    const coordinates = Array.isArray(route.coordinates)
      ? route.coordinates.filter(validPoint)
      : (route.placeIds || []).map(id => byId.get(id)).filter(Boolean);
    return coordinates.length > 1 ? [{ name: route.name || '', coordinates, coords: coordinates.map(project) }] : [];
  });
}

function showSvgAtlas(svg) {
  if (routes.length) {
    const layer = document.createElementNS(svgNS, 'g');
    for (const route of routes) {
      const line = document.createElementNS(svgNS, 'polyline');
      line.setAttribute('points', route.coords.map(point => point.join(',')).join(' '));
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', '#16879a');
      line.setAttribute('stroke-width', '4');
      line.setAttribute('stroke-dasharray', '9 5');
      line.setAttribute('stroke-linecap', 'round');
      layer.append(line);
    }
    svg.append(layer);
  }
  $('.atlas').replaceChildren(document.importNode(svg, true));
}

async function useECharts() {
  let chart;
  try {
    if (!globalThis.echarts) {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/echarts@6.0.0/dist/echarts.min.js';
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    const echarts = globalThis.echarts;
    echarts.registerMap('changzhou', { svg: atlasSource });
    chart = echarts.init($('.chart'), null, { renderer: 'svg', width: scene.width, height: scene.height });
    chart.setOption({
      animation: false,
      geo: {
        map: 'changzhou', silent: true, roam: false,
        left: 0, right: 0, top: 0, bottom: 0,
        aspectScale: 1, emphasis: { disabled: true }, select: { disabled: true }
      },
      series: routes.length ? [{
        type: 'lines', coordinateSystem: 'geo', polyline: true, silent: true,
        lineStyle: { color: '#16879a', width: 4, type: 'dashed', opacity: 1 },
        data: routes
      }] : []
    });
    if ($('.chart svg')) $('.atlas').hidden = true;
  } catch {
    chart?.dispose();
  }
}

function validPoint(position) {
  return Array.isArray(position) && position.length === 2 && position.every(Number.isFinite)
    && Math.abs(position[0]) <= 180 && Math.abs(position[1]) <= 90;
}

async function load(url, type) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ' ' + response.status);
  return response[type]();
}

async function start() {
  stage.style.width = scene.width + 'px';
  stage.style.height = scene.height + 'px';
  buildFilters();
  attachControls();
  try {
    const data = await load('./data/places.json', 'json');
    places = data.places
      .filter(place => Object.hasOwn(colors, place.rating) && validPoint(place.coordinates))
      .map(place => ({ ...place, point: project(place.coordinates) }));
    atlasPlaces = places.filter(place => place.province === '江苏' && place.city === '常州');
    setupReviewRequests(places);
    routes = routeGeometry(data);
    message.textContent = '正在加载道路底图…';
    message.hidden = false;
    mapContainer.hidden = false;
    roadMap = await openRoadMap(mapContainer, routes, scheduleRender).catch(() => {
      $('.map-note').textContent = '在线底图加载失败 · 常州示意底图';
      return null;
    });
    roadMapFinished = true;
    if (roadMap) {
      mapReady = true;
      buildProvinceFilter();
      viewport.classList.add('live-map');
      $('.map-frame').classList.add('live-map');
      roadMap.resize?.();
      stage.hidden = true;
      $('.reset').title = '全国';
      $('.reset').setAttribute('aria-label', '回到全国地图');
      fitAll();
      if (routeMode) showRouteView();
      return;
    }
    mapContainer.hidden = true;
    atlasSource = await load('./assets/changzhou.svg', 'text');
    const svg = new DOMParser().parseFromString(atlasSource, 'image/svg+xml').documentElement;
    if (svg.localName !== 'svg') throw new Error('Invalid SVG');
    showSvgAtlas(svg);
    $('.map-note').hidden = false;
    mapReady = true;
    buildProvinceFilter();
    fitAll();
    if (routeMode) showRouteView();
    void useECharts();
  } catch {
    roadMapFinished = true;
    if (routeMode) showRouteView();
    message.textContent = '地图加载失败，请刷新重试。';
    message.hidden = false;
  }
}

void start();

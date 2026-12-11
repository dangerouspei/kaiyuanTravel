import { toGcj02 } from './road-map.js?v=3';

const svgNamespace = 'http://www.w3.org/2000/svg';

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(className, text, onClick) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export async function createRouteView(root, viewport, reviewMarkers, scale) {
  const response = await fetch(new URL('./data/tibet-route.json?v=2', import.meta.url));
  if (!response.ok) throw new Error('Route data unavailable');
  const route = await response.json();
  const $ = (selector) => root.querySelector(selector);
  const workspace = $('.route-workspace');
  const list = $('.route-day-list');
  const status = $('.route-status');
  const mapStatus = $('.route-map-status');
  const overview = $('.route-overview');
  const zoomIn = $('.route-zoom-in');
  const zoomOut = $('.route-zoom-out');
  const host = $('.route-map');
  const reviewFrame = viewport.parentElement;
  const overlay = element('div', 'markers route-markers');
  const lines = document.createElementNS(svgNamespace, 'svg');
  lines.classList.add('route-lines');
  lines.setAttribute('aria-hidden', 'true');
  const [outline, dashedLine, activeLine] = ['route-line-outline', 'route-line-dashes', 'route-line-active'].map(className => {
    const line = document.createElementNS(svgNamespace, 'polyline');
    line.classList.add(className);
    lines.append(line);
    return line;
  });
  overlay.append(lines);
  const photo = $('.route-photo-image');
  const photoControls = $('.route-photo-controls');
  const player = $('.route-video-player');
  const play = $('.route-play');
  const days = route.days;
  for (const day of days) {
    for (const stop of day.stops) {
      if (stop.coordinates) stop.coordinates = toGcj02(stop.coordinates);
    }
  }
  const pathByDay = days.map(day => day.stops.filter(stop => stop.coordinates).map(stop => stop.coordinates));
  const allPoints = pathByDay.flat();
  const dayControls = [];
  const markers = [];
  let selectedDay = 0;
  let selectedStop = days[0].defaultStop;
  let selectedPhoto = 0;
  let map;
  let restoreReviewCamera;
  let restoreRouteCamera;
  let pendingMove;

  const title = $('#route-title');
  if (route.articleUrl) {
    const link = element('a', 'route-article-link', route.title);
    link.href = route.articleUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    title.replaceChildren(link);
  } else {
    title.textContent = route.title;
  }
  $('.route-map-name').textContent = route.summary;
  $('.route-video-link').href = route.video;

  function showPhoto(index) {
    const { photos } = days[selectedDay];
    selectedPhoto = index;
    photo.src = photos[index].src;
    photo.alt = photos[index].caption;
    $('.route-photo-stage figcaption').textContent = photos[index].caption;
    [...photoControls.children].forEach((dot, i) => dot.setAttribute('aria-pressed', i === selectedPhoto));
  }

  function mapPadding() {
    const tabs = $('.route-mobile-tabs');
    if (tabs.offsetHeight) {
      const bottom = host.getBoundingClientRect().bottom - tabs.getBoundingClientRect().top;
      return { top: 54, right: 28, bottom: Math.round(bottom) + 22, left: 28 };
    }
    return { top: 62, right: $('.route-media').offsetWidth + 33,
      bottom: 54, left: $('.route-itinerary').offsetWidth + 33 };
  }

  function focus(point, zoom) {
    const padding = mapPadding();
    const x = (padding.left - padding.right) / 2;
    const y = (padding.top - padding.bottom) / 2;
    map.focus(point, zoom);
    if (x || y) map.pan(x, y);
  }

  function fit(points, maxZoom) {
    if (!map || !points.length) return;
    const bounds = [points[0].slice(), points[0].slice()];
    for (const [lng, lat] of points) {
      bounds[0][0] = Math.min(bounds[0][0], lng);
      bounds[0][1] = Math.min(bounds[0][1], lat);
      bounds[1][0] = Math.max(bounds[1][0], lng);
      bounds[1][1] = Math.max(bounds[1][1], lat);
    }
    if (bounds[0].every((value, i) => value === bounds[1][i])) focus(bounds[0], maxZoom);
    else map.fitBounds(bounds, { padding: mapPadding(), maxZoom });
  }

  function locate() {
    const stop = days[selectedDay].stops[selectedStop];
    if (map && stop.coordinates) focus(stop.coordinates, Math.max(10, map.zoom()));
  }

  function markerStop(group) {
    return group.stops.find(stop => stop.day === selectedDay && stop.index === selectedStop)
      ?? group.stops.find(stop => stop.day === selectedDay) ?? group.stops[0];
  }

  function render() {
    if (!map) return;
    const coordinates = points => points.map(point => map.project(point).join(',')).join(' ');
    const outlinePoints = coordinates(allPoints);
    outline.setAttribute('points', outlinePoints);
    dashedLine.setAttribute('points', outlinePoints);
    activeLine.setAttribute('points', coordinates(pathByDay[selectedDay]));
    for (const group of markers) {
      const stop = markerStop(group);
      const active = stop.day === selectedDay && stop.index === selectedStop;
      const [x, y] = map.project(group.point);
      group.pin.style.left = x + 'px';
      group.pin.style.top = y + 'px';
      group.pin.classList.toggle('is-selected', active);
      group.badge.textContent = 'D' + days[stop.day].day;
      group.label.textContent = days[stop.day].stops[stop.index].name;
      group.pin.setAttribute('aria-label', `第${days[stop.day].day}天 · ${group.label.textContent}`);
      group.pin.setAttribute('aria-pressed', active);
    }
    const [min, max] = map.zoomRange;
    zoomIn.disabled = map.zoom() >= max - .001;
    zoomOut.disabled = map.zoom() <= min + .001;
  }

  function select(dayIndex, stopIndex, move) {
    const day = days[dayIndex];
    const stop = day.stops[stopIndex];
    if (!stop.coordinates) return;
    const dayChanged = selectedDay !== dayIndex;
    selectedDay = dayIndex;
    selectedStop = stopIndex;
    dayControls.forEach(({ tab, card, stops }, i) => {
      const inDay = i === dayIndex;
      tab.setAttribute('aria-pressed', inDay);
      card.classList.toggle('is-selected', inDay);
      stops.forEach((control, j) => control.setAttribute('aria-pressed', inDay && j === stopIndex));
    });
    $('#route-photo-title').textContent = `${stop.name} · 第${day.day}天配图`;
    $('#route-video-title').textContent = `${stop.name} · 路线视频`;
    photoControls.replaceChildren(...day.photos.map((_, i) => {
      const dot = button('route-photo-dot', String(i + 1), () => showPhoto(i));
      dot.setAttribute('aria-label', `显示第${i + 1}张图片`);
      return dot;
    }));
    showPhoto(dayChanged ? 0 : selectedPhoto);
    render();
    if (!map && move) pendingMove = move;
    if (move === 'day') fit(pathByDay[dayIndex], 12);
    if (move === 'stop') locate();
    if (move) {
      const { top, bottom } = dayControls[dayIndex].card.getBoundingClientRect();
      const listBox = list.getBoundingClientRect();
      if (top < listBox.top || bottom > listBox.bottom) list.scrollTop += top - listBox.top;
    }
  }

  days.forEach((day, dayIndex) => {
    const selectDay = () => select(dayIndex, day.defaultStop, 'day');
    const tab = button('route-day-pill', `D${day.day}`, selectDay);
    tab.setAttribute('aria-label', `第${day.day}天`);
    const card = element('article', 'route-day-card');
    const heading = element('h3', 'route-day-heading');
    heading.append(button('route-day-select', `第${day.day}天 · ${day.title}`, selectDay));
    const steps = element('ol', 'route-stops');
    const stops = day.stops.map((stop, index) => {
      const item = element('li', 'route-stop');
      const control = button('route-stop-select', stop.name, () => select(dayIndex, index, 'stop'));
      control.disabled = !stop.coordinates;
      if (control.disabled) control.title = '坐标待补';
      item.append(control);
      if (stop.note) item.append(element('span', 'route-stop-note', stop.note));
      if (stop.drive) item.append(element('span', 'route-stop-drive', stop.drive));
      steps.append(item);
      return control;
    });
    const details = element('div', 'route-day-details');
    details.append(element('p', '', `餐食：${day.meals}`),
      element('p', '', `住宿：${day.hotel}${day.hotelDetails ? `（${day.hotelDetails}）` : ''}`));
    card.append(heading, steps, details);
    list.append(card);
    $('.route-days').append(tab);
    dayControls.push({ tab, card, stops });
  });

  const groups = new Map();
  days.forEach((day, dayIndex) => day.stops.forEach((stop, index) => {
    if (!stop.coordinates) return;
    const key = stop.coordinates.join(',');
    if (!groups.has(key)) groups.set(key, { point: stop.coordinates, stops: [] });
    groups.get(key).stops.push({ day: dayIndex, index });
  }));
  for (const group of groups.values()) {
    const pin = button('route-pin', '', () => {
      const stop = markerStop(group);
      select(stop.day, stop.index, 'stop');
    });
    const bubble = element('span', 'route-pin-bubble');
    const badge = element('span', 'route-pin-day');
    const label = element('span', 'route-pin-label');
    bubble.append(badge, label);
    pin.append(bubble);
    overlay.append(pin);
    markers.push({ ...group, pin, badge, label });
  }

  function placeMap(adapter) {
    if (map) return;
    map = adapter;
    restoreReviewCamera = adapter.saveView();
    reviewMarkers.hidden = true;
    host.append(viewport);
    viewport.append(overlay);
    host.parentElement.append(scale);
    adapter.resize?.();
    if (pendingMove === 'day') fit(pathByDay[selectedDay], 12);
    else if (pendingMove === 'stop') locate();
    else if (restoreRouteCamera) restoreRouteCamera();
    else fit(allPoints, 10);
    pendingMove = undefined;
    overview.disabled = false;
    render();
  }

  function returnMap() {
    if (!map) return;
    const adapter = map;
    map = undefined;
    restoreRouteCamera = adapter.saveView();
    overlay.remove();
    reviewFrame.prepend(viewport);
    reviewFrame.append(scale);
    reviewMarkers.hidden = false;
    adapter.resize?.();
    restoreReviewCamera();
  }

  overview.addEventListener('click', () => fit(allPoints, 10));
  zoomIn.addEventListener('click', () => map?.changeZoom(1));
  zoomOut.addEventListener('click', () => map?.changeZoom(-1));
  for (const control of root.querySelectorAll('.route-locate')) control.addEventListener('click', locate);
  for (const tab of root.querySelectorAll('[data-route-tab]')) {
    tab.addEventListener('click', () => {
      workspace.dataset.tab = tab.dataset.routeTab;
      for (const other of root.querySelectorAll('[data-route-tab]')) other.setAttribute('aria-pressed', other === tab);
    });
  }
  play.addEventListener('click', () => {
    const frame = element('iframe', 'route-video-frame');
    const source = new URL('https://player.bilibili.com/player.html');
    source.search = new URLSearchParams({ bvid: new URL(route.video).pathname.split('/').filter(Boolean).at(-1), autoplay: '1' });
    frame.src = source.href;
    frame.title = '西藏路线 · 哔哩哔哩视频';
    frame.allow = 'autoplay; fullscreen';
    frame.allowFullscreen = true;
    player.replaceChildren(frame);
    player.hidden = false;
    play.hidden = true;
  });

  function hide() {
    returnMap();
    player.replaceChildren();
    player.hidden = true;
    play.hidden = false;
  }

  select(selectedDay, selectedStop);
  return {
    show(province, seasons, adapter, settled) {
      const matches = (!province || province === route.province) && seasons.some(season => route.seasons.includes(season));
      workspace.hidden = !matches;
      status.hidden = matches;
      if (matches) {
        mapStatus.hidden = Boolean(adapter);
        if (adapter) placeMap(adapter);
        else mapStatus.textContent = settled ? '点评底图暂不可用，请刷新重试。' : '正在加载点评底图…';
      } else {
        status.textContent = '没有符合当前筛选的路线。';
        hide();
      }
    },
    render, hide
  };
}

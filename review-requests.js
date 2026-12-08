const regions = [
  '安徽', '北京', '福建', '甘肃', '广东', '广西', '贵州', '海南', '河北', '河南',
  '黑龙江', '湖北', '湖南', '吉林', '江苏', '江西', '辽宁', '内蒙古', '宁夏', '青海',
  '山东', '山西', '陕西', '上海', '四川', '台湾', '天津', '西藏', '香港', '新疆',
  '云南', '浙江', '重庆', '澳门'
];
const votesApi = 'https://myfmvisetwhowybkhxbr.supabase.co/rest/v1';
const publishableKey = 'sb_publishable_VxANgKbGjt_eHfpJToZlmg_MQXG8Rwu';
const chinese = new Intl.Collator('zh-CN');

function reviewedCities(places) {
  const byProvince = new Map();
  for (const { province, city = '', reviewDate, reviewYear, videoUrl } of places) {
    if (!province) continue;
    if (!byProvince.has(province)) byProvince.set(province, new Map());
    const cities = byProvince.get(province);
    if (!cities.has(city)) cities.set(city, { dates: new Set(), videos: new Map() });
    const { dates, videos } = cities.get(city);
    const date = String(reviewDate ?? reviewYear ?? '');
    const hasDate = /^\d{4}(?:-\d{2}-\d{2})?$/.test(date);
    if (hasDate) dates.add(date);
    if (typeof videoUrl === 'string' && /^https?:\/\//i.test(videoUrl) && !videos.has(hasDate ? date : '')) {
      videos.set(hasDate ? date : '', videoUrl);
    }
  }
  return byProvince;
}

async function votesRequest(path, body) {
  const headers = { apikey: publishableKey };
  if (body) headers['Content-Type'] = 'application/json';
  return fetch(`${votesApi}/${path}`, {
    headers,
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(10000)
  });
}

function validCount(count) {
  return Number.isSafeInteger(count) && count >= 0;
}

function textNode(tag, className, value) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = value;
  return element;
}

export function setupReviewRequests(places) {
  const dialog = document.querySelector('.request-dialog');
  const launcher = document.querySelector('.request-open');
  const reviewed = dialog.querySelector('.reviewed-list');
  const unreviewed = dialog.querySelector('.request-list');
  const note = dialog.querySelector('.request-storage-note');
  const search = dialog.querySelector('.request-city-search');
  const matches = dialog.querySelector('.request-city-matches');
  const citiesByProvince = reviewedCities(places);
  const labels = new Map(regions.filter(province => !citiesByProvince.has(province)).map(province => [province, province]));
  const voteRows = new Map();
  const actionButtons = new Map();
  const attemptedVotes = new Set();
  const pendingVotes = new Set();
  const cityOptions = new Map();
  let cityCatalog;
  let loadingVotes = false;

  function updateActionButtons(code) {
    for (const button of [voteRows.get(code)?.button, actionButtons.get(code)]) {
      if (button) button.disabled = attemptedVotes.has(code);
    }
  }

  function sortVotes() {
    const sorted = [...voteRows.entries()].sort(([a, first], [b, second]) =>
      second.count - first.count || chinese.compare(labels.get(a), labels.get(b)));
    for (const [, { row }] of sorted) unreviewed.append(row);
  }

  function showVote(code, count) {
    if (!voteRows.has(code)) {
      const row = document.createElement('li');
      const button = textNode('button', 'request-vote', '');
      const number = textNode('span', 'request-count', '');
      const counter = textNode('span', 'request-counter', '');
      button.type = 'button';
      number.setAttribute('aria-live', 'polite');
      number.setAttribute('aria-atomic', 'true');
      counter.append(number);
      button.append(textNode('span', '', labels.get(code)), counter);
      button.addEventListener('click', () => castVote(code));
      row.append(button);
      voteRows.set(code, { row, button, number, counter, count });
    }
    const item = voteRows.get(code);
    item.count = count;
    item.number.textContent = count;
    updateActionButtons(code);
    return item;
  }

  async function castVote(code) {
    if (loadingVotes || attemptedVotes.has(code)) return;
    const label = labels.get(code);
    attemptedVotes.add(code);
    pendingVotes.add(code);
    updateActionButtons(code);
    let count;
    try {
      const response = await votesRequest('rpc/cast_province_update_vote', { target_province: code });
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500 && response.status !== 408) {
          attemptedVotes.delete(code);
          updateActionButtons(code);
          note.textContent = `${label}投票未成功，请稍后重试`;
          return;
        }
        throw new Error('Could not confirm vote');
      }
      count = await response.json();
      if (!validCount(count)) throw new Error('Invalid vote count');
    } catch {
      note.textContent = `暂时无法确认${label}的投票结果，重新打开弹窗可更新票数`;
      return;
    } finally {
      pendingVotes.delete(code);
    }
    const { row, counter } = showVote(code, count);
    sortVotes();
    const increment = textNode('span', 'request-increment', '+1');
    increment.setAttribute('aria-hidden', 'true');
    counter.append(increment);
    row.scrollIntoView({ block: 'nearest' });
    note.textContent = '';
  }

  function loadCityCatalog() {
    cityCatalog ??= fetch('./data/request-cities.json')
      .then(response => {
        if (!response.ok) throw new Error('Could not load cities');
        return response.json();
      })
      .then(cities => {
        for (const { code, name, province } of cities) {
          const key = name === province && labels.has(name) ? name : `city:${code}`;
          labels.set(key, name);
          const reviewedName = matchReviewedCity(citiesByProvince.get(province), name);
          if (reviewedName) {
            cityOptions.get(`review:${province}:${reviewedName}`).names.add(name);
          } else {
            cityOptions.set(key, { name, province, names: new Set([name]) });
          }
        }
      })
      .catch(error => {
        cityCatalog = undefined;
        throw error;
      });
    return cityCatalog;
  }

  async function findCities() {
    matches.replaceChildren();
    matches.hidden = true;
    if (!search.value.trim()) return;
    try {
      await loadCityCatalog();
    } catch {
      note.textContent = '暂时无法读取完整城市名单';
    }
    matches.replaceChildren();
    const query = search.value.replace(/\s+/g, '');
    if (!query) return;
    const found = [...cityOptions].filter(([, { names, province }]) =>
      [...names].some(name => `${province}${name}`.includes(query)));
    found.sort(([, a], [, b]) => Number(b.names.has(query)) - Number(a.names.has(query)) ||
      chinese.compare(a.name, b.name));
    for (const [key, { name, province }] of found.slice(0, 10)) {
      const label = labels.get(key);
      const pick = textNode('button', 'request-city-option', name === province ? label : `${label} · ${province}`);
      pick.type = 'button';
      const item = document.createElement('li');
      pick.addEventListener('click', () => {
        if (loadingVotes || attemptedVotes.has(key)) return;
        search.value = '';
        matches.replaceChildren();
        matches.hidden = true;
        search.focus();
        castVote(key);
      });
      pick.disabled = attemptedVotes.has(key);
      item.append(pick);
      matches.append(item);
    }
    if (!found.length) matches.append(textNode('li', 'request-empty', '没有匹配的城市'));
    matches.hidden = false;
  }

  async function refreshVotes() {
    if (loadingVotes || pendingVotes.size) return;
    loadingVotes = true;
    note.textContent = '正在读取催更票数…';
    try {
      await loadCityCatalog().catch(() => {});
      const response = await votesRequest('province_update_requests?select=province_code,vote_count&enabled=eq.true');
      if (!response.ok) throw new Error('Could not load votes');
      const visible = new Set();
      for (const { province_code: code, vote_count: count } of await response.json()) {
        if (!labels.has(code) || !validCount(count)) continue;
        showVote(code, count);
        visible.add(code);
      }
      for (const [code, { row }] of voteRows) {
        if (visible.has(code)) continue;
        row.remove();
        voteRows.delete(code);
      }
      sortVotes();
      note.textContent = '';
    } catch {
      note.textContent = '暂时无法读取票数，请稍后重新打开弹窗';
    } finally {
      loadingVotes = false;
    }
  }

  for (const province of [...citiesByProvince.keys()].sort(chinese.compare)) {
    const cities = citiesByProvince.get(province);
    const group = document.createElement('li');
    group.append(textNode('h4', 'request-province', province));
    const list = document.createElement('ul');
    for (const city of [...cities.keys()].sort(chinese.compare)) {
      const review = cities.get(city);
      const dates = [...review.dates].sort();
      const latestWithVideo = [...review.videos.keys()].sort().at(-1);
      const videoUrl = review.videos.get(latestWithVideo);
      const name = city || province;
      const code = `review:${province}:${name}`;
      labels.set(code, `${name}（待更新）`);
      cityOptions.set(code, { name, province, names: new Set([name]) });
      const row = document.createElement('li');
      row.className = 'request-review-row';
      const title = textNode(videoUrl ? 'a' : 'span', 'request-city-name', name);
      if (videoUrl) {
        title.href = videoUrl;
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
      }
      const details = textNode('span', 'request-review-details', '');
      const update = textNode('button', 'request-update', '求更新');
      update.type = 'button';
      update.setAttribute('aria-label', `求更新：${name}的点评`);
      actionButtons.set(code, update);
      update.addEventListener('click', () => castVote(code));
      details.append(textNode('span', 'request-year', dates.join('、') || '日期待补'), update);
      row.append(title, details);
      list.append(row);
    }
    group.append(list);
    reviewed.append(group);
  }

  search.addEventListener('input', findCities);
  launcher.disabled = false;
  launcher.addEventListener('click', () => {
    dialog.showModal();
    refreshVotes();
  });
}

function matchReviewedCity(cities, officialName) {
  if (!cities) return;
  if (officialName === '克孜勒苏柯尔克孜自治州' && cities.has('克州')) return '克州';
  for (const city of cities.keys()) {
    if (city && (officialName === city || officialName === `${city}市` ||
      officialName === `${city}地区` || officialName === `${city}盟` ||
      (officialName.startsWith(city) && officialName.endsWith('自治州')))) return city;
  }
}

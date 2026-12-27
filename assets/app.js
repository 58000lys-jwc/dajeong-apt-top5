'use strict';
const $ = s => document.querySelector(s);
const { rows: DEALS, from: MIN_DATE, today: MAX_DATE, updated } = window.DEALS;
const { complexes, poi } = window.INFO;
const ST = window.STORES;
const CX = Object.fromEntries(complexes.map(c => [c.no, c]));
const KIND = { S: '매매', J: '전세', W: '월세' };
const PERIOD = { d: '일간', w: '주간', m: '월간', r: '기간' };
const S = { size: 59, kind: 'S', period: 'm', sort: 'p', from: null, to: null, apt: null, area: null, radius: 500, cat: null, q: '' };

/* ---------- 도구 ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = v => Math.round(v).toLocaleString('ko-KR');
const won = v => { // 만원 → 억/만
  v = Math.round(v); const e = Math.floor(v / 1e4), m = v % 1e4;
  return e ? `${e}억${m ? ' ' + n0(m) + '만' : ''}` : `${n0(m)}만`;
};
const price = r => r[0] === 'W' ? `${won(r[5])} / ${n0(r[6])}만` : won(r[5]);
const dot = d => d.replaceAll('-', '.');
const ymd = s => s && s.length === 8 ? `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6)}` : '-';
const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const fits = r => !S.size || Math.floor(r[3]) === S.size; // 59.00~59.99㎡ → 59㎡형
const sizeName = () => S.size ? `${S.size}㎡ ` : '';
const pyeong = a => Math.round(a / 3.3058);
const dist = (a, b, c, d) => {
  const R = Math.PI / 180, x = (d - b) * R * Math.cos((a + c) / 2 * R), y = (c - a) * R;
  return 6371000 * Math.hypot(x, y);
};
const mtr = m => m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`;
const walk = m => `${mtr(m)} · 도보 약 ${Math.max(1, Math.round(m * 1.3 / 67))}분`; // 직선거리×1.3, 분속 67m
const cmp = (a, b) => S.kind === 'W' ? b[6] - a[6] || b[5] - a[5] : b[5] - a[5];

/* ---------- 기간·순위 ---------- */
function range() {
  if (S.period === 'r' && S.from) return [S.from, S.to];
  const last = DEALS.find(r => r[0] === S.kind && fits(r))?.[2] ?? MAX_DATE; // 가장 최근 거래일 기준
  return [S.period === 'd' ? last : addDays(last, S.period === 'w' ? -6 : -29), last];
}
function ranking() {
  const [a, b] = range(), by = new Map();
  for (const r of DEALS) if (r[0] === S.kind && fits(r) && r[2] >= a && r[2] <= b) (by.get(r[1]) ?? by.set(r[1], []).get(r[1])).push(r);
  return [...by].map(([no, rs]) => ({ no, n: rs.length, best: [...rs].sort(cmp)[0] }))
    .sort((x, y) => S.sort === 'n' ? y.n - x.n || cmp(x.best, y.best) : cmp(x.best, y.best) || y.n - x.n);
}

/* ---------- TOP5 ---------- */
let top5 = [];
function renderTop(keep) {
  const all = ranking(), [a, b] = range();
  top5 = all.slice(0, 5);
  if (!keep || !top5.some(t => t.no === S.apt)) { S.apt = top5[0]?.no ?? S.apt ?? 1; S.area = null; }
  $('#topTitle').textContent = `다정동 아파트 ${sizeName()}${KIND[S.kind]} 실거래가 TOP5`;
  $('#range').textContent = `${PERIOD[S.period]} ${dot(a)}${a === b ? '' : ' ~ ' + dot(b)}, 총 ${n0(all.reduce((s, x) => s + x.n, 0))}건`;
  $('#list').innerHTML = top5.map((t, i) => {
    const c = CX[t.no], r = t.best;
    return `<li><button data-no="${t.no}" aria-pressed="${t.no === S.apt}"><span class="rk">${i + 1}</span>
      <span><b>${c.name}</b><small>${esc(c.brand)}<br>전용 ${r[3].toFixed(2)}㎡ (${pyeong(r[3])}평) ${r[4]}층, ${dot(r[2])}</small></span>
      <span class="pr"><b>${price(r)}</b><small>거래 ${t.n}건</small></span></button></li>`;
  }).join('') || `<li class="empty">이 기간에 신고된 ${sizeName()}${KIND[S.kind]} 거래가 없습니다.<br>기간을 넓혀 보세요.</li>`;
  $('#listNote').textContent = (S.sort === 'p'
    ? `단지별 최고 ${S.kind === 'W' ? '월세' : '금액'} 거래 1건씩 비교한 순위입니다.` : '거래 건수가 많은 단지 순위이며, 금액은 기간 내 최고가입니다.')
    + (S.period !== 'r' ? ' 가장 최근 거래일을 기준으로 합니다.' : '')
    + (top5.length && top5.length < 5 ? ` 이 기간에 거래된 단지가 ${top5.length}곳뿐입니다. 기간을 넓히면 더 나옵니다.` : '');
  for (const k of ['size', 'kind', 'period', 'sort']) for (const el of $('#' + k).children) el.setAttribute('aria-pressed', el.dataset.v === String(S[k]));
  renderApt();
}
function renderApt() { renderMap(); renderDetail(); renderInfra(); renderBiz(); }

/* ---------- 지도 ---------- */
let view = null; // { draw(c), fit() } 형태의 지도 (네이버 또는 OpenStreetMap)
const pinHtml = (i, on) => `<span class="pin${on ? ' on' : ''}">${i + 1}</span>`;

function initMap() {
  const id = window.NAVER_MAP_CLIENT_ID, el = $('#map');
  const use = make => { el.innerHTML = ''; el.removeAttribute('style'); view = make(el); view?.draw(CX[S.apt]); };
  let failed = false;
  const fallback = () => { if (failed) return; failed = true; console.warn('네이버 지도를 쓸 수 없어 기본 지도로 표시합니다. Client ID와 Web 서비스 URL을 확인하세요.'); use(osmMap); };
  if (id && location.protocol.startsWith('http')) { // 네이버 지도는 등록한 웹 주소에서만 동작
    window.navermap_authFailure = fallback;
    window.onNaverMap = () => { if (!window.naver?.maps) fallback(); else if (!failed) use(naverMap); };
    const sc = document.createElement('script');
    sc.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(id)}&callback=onNaverMap`;
    sc.onerror = fallback;
    document.head.append(sc);
  } else use(osmMap);
  const fit = print => { // 인쇄용 크기로 바꾼 뒤 선택 단지를 다시 가운데로
    Object.assign(el.style, print ? { width: '348px', height: '440px', flex: 'none', minHeight: '0' } : { width: '', height: '', flex: '', minHeight: '' });
    view?.fit(CX[S.apt]);
  };
  addEventListener('beforeprint', () => fit(true));
  addEventListener('afterprint', () => fit(false));
}

function naverMap(el) {
  const N = naver.maps, at = (a, o) => new N.LatLng(a, o);
  const box = document.createElement('div'); // 네이버가 크기를 직접 지정하므로 안쪽 요소에 그림
  box.style.cssText = 'position:absolute;inset:0';
  el.style.position = 'relative'; el.append(box);
  const map = new N.Map(box, { center: at(36.4945, 127.2482), zoom: 16, scrollWheel: false, zoomControl: true, zoomControlOptions: { position: N.Position.TOP_LEFT, style: N.ZoomControlStyle.SMALL } });
  const fit = c => { map.setSize(new N.Size(el.clientWidth, el.clientHeight)); map.setCenter(at(c.lat, c.lon)); };
  new ResizeObserver(() => fit(CX[S.apt])).observe(el);
  let items = [];
  return {
    fit,
    draw(c) {
      for (const x of items) x.setMap(null);
      items = [];
      const add = (x, no) => { N.Event.addListener(x, 'click', () => pick(no)); items.push(x); };
      for (const x of complexes) {
        const on = x.no === c.no;
        add(new N.Polygon({ map, paths: [x.poly.map(p => at(...p))], clickable: true, strokeColor: '#0f7a43', strokeWeight: on ? 3 : 1, fillColor: '#0f7a43', fillOpacity: on ? .3 : .08 }), x.no);
      }
      top5.forEach((t, i) => {
        const x = CX[t.no], on = t.no === c.no;
        add(new N.Marker({ map, position: at(x.lat, x.lon), title: `${i + 1}위 ${x.name}`, zIndex: on ? 1000 : 10, icon: { content: pinHtml(i, on), anchor: new N.Point(14, 14) } }), t.no);
      });
      map.setZoom(16); map.setCenter(at(c.lat, c.lon));
    },
  };
}

function osmMap(el) {
  if (!window.L) { el.innerHTML = '<p class="empty">인터넷에 연결되면 지도가 표시됩니다.</p>'; return null; }
  const map = L.map(el, { scrollWheelZoom: false, zoomSnap: .5 }).setView([36.4945, 127.2482], 15);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  const center = c => map.setView([c.lat, c.lon], 16, { animate: false });
  return {
    fit(c) { map.invalidateSize({ animate: false }); center(c); },
    draw(c) {
      layer.clearLayers();
      for (const x of complexes) {
        const on = x.no === c.no;
        L.polygon(x.poly, { color: '#0f7a43', weight: on ? 3 : 1, fillOpacity: on ? .3 : .08 }).addTo(layer)
          .bindTooltip(`${x.name} ${esc(x.brand)}`).on('click', () => pick(x.no));
      }
      top5.forEach((t, i) => {
        const x = CX[t.no], on = t.no === c.no;
        L.marker([x.lat, x.lon], { icon: L.divIcon({ className: '', iconSize: [28, 28], html: pinHtml(i, on) }), zIndexOffset: on ? 1000 : 0, title: `${i + 1}위 ${x.name}` })
          .addTo(layer).on('click', () => pick(t.no));
      });
      center(c);
    },
  };
}

function renderMap() {
  const c = CX[S.apt], q = encodeURIComponent(`세종시 다정동 ${c.name}`);
  $('#maplinks').innerHTML = `<b>${c.name} ${esc(c.brand)}</b>
    <a target="_blank" rel="noopener" href="https://map.naver.com/p/search/${q}">네이버 지도에서 보기</a>`;
  view?.draw(c);
}
function pick(no) {
  S.apt = no; S.area = null; S.cat = null;
  for (const b of document.querySelectorAll('#list button')) b.setAttribute('aria-pressed', +b.dataset.no === no);
  renderApt();
}

/* ---------- 단지 상세 ---------- */
const kv = o => `<dl class="kv">${o.filter(x => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
function renderDetail() {
  const c = CX[S.apt], mine = DEALS.filter(r => r[1] === c.no && r[0] === S.kind && fits(r));
  const lastOf = k => DEALS.find(r => r[1] === c.no && r[0] === k && fits(r));
  const groups = new Map();
  for (const r of mine) { const k = Math.floor(r[3]); (groups.get(k) ?? groups.set(k, []).get(k)).push(r); }
  const areas = [...groups].sort((a, b) => a[0] - b[0]);
  if (!groups.has(S.area)) S.area = [...groups].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
  const val = r => S.kind === 'W' ? r[6] : r[5];
  const f = c.fee, bandName = { 59: '60㎡ 이하', 84: '60㎡ ~ 85㎡ 이하' }[S.size];
  const feeRows = f.rows.filter(r => !bandName || r[0] === bandName);
  const recent = k => { const r = lastOf(k); return `<div><span>최근 ${sizeName()}${KIND[k]}</span><b>${r ? price(r) : '거래 없음'}</b><span>${r ? `${r[3].toFixed(2)}㎡, ${dot(r[2])}` : '최근 24개월'}</span></div>`; };
  $('#detail').innerHTML = `<div class="card">
  <div class="dhead"><div><h2>${c.name} ${esc(c.brand)}</h2><p>${c.addr} (${c.jibun})</p></div></div>
  <div class="stats">${recent('S')}${recent('J')}${recent('W')}
    <div><span>세대수</span><b>${n0(c.hh)}세대</b><span>${c.dong}개 동</span></div>
    <div><span>주차</span><b>세대당 ${(c.park / c.hh).toFixed(2)}대</b><span>총 ${n0(c.park)}대</span></div></div>
  <div class="grid">
    <div><h3>단지 정보</h3>${kv([['준공(사용승인)', ymd(c.apr)], ['입주 시작', `${c.apr.slice(0, 4)}년 ${+c.apr.slice(4, 6)}월경 (사용승인일 기준)`], ['착공', ymd(c.start)],
      ['층수', `지상 최고 ${c.maxF}층, 지하 ${c.ug}층`], ['주차대수', `지하·옥내 ${n0(c.parkIn)}대, 지상 ${n0(c.parkOut)}대`], ['난방', c.heat], ['시공사', c.con], ['시행사', c.dev],
      ['분양 형태', c.sale], ['용적률 / 건폐율', `${c.far}% / ${c.bcr}%`], ['대지면적', n0(c.plat) + '㎡'], ['연면적', n0(c.tot) + '㎡'], ['관리 방식', c.mng], ['관리사무소', c.tel]])}</div>
    <div><h3>관리비 (${f.ym})</h3>
      ${feeRows.length ? `<table><thead><tr><th>전용면적</th><th>세대수</th><th>월 관리비(추정)</th></tr></thead><tbody>${feeRows.map(r => `<tr><td>${r[0]}</td><td>${n0(r[1])}</td><td>${n0(r[2])}원</td></tr>`).join('')}</tbody></table>` : ''}
      ${kv([['㎡당 공용관리비', n0(f.common) + '원'], ['㎡당 개별사용료', n0(f.indiv) + '원'], ['㎡당 장기수선충당금', f.reserve ? n0(f.reserve) + '원' : ''], ['㎡당 합계', n0(f.total) + '원']])}
      <p class="note">K-apt 공개값을 면적 구간의 상한으로 환산한 금액이라 실제 고지액과 다를 수 있습니다.</p>
      <h3 style="margin-top:20px">커뮤니티·부대시설</h3><ul class="chips">${c.community.map(x => `<li>${x}</li>`).join('')}</ul>
      <p class="note" style="margin-top:8px">건축물대장 등재 시설 기준이며 운영 여부는 관리사무소에 확인하세요.</p></div>
    <div class="wide"><div class="row"><h3>${sizeName()}${KIND[S.kind]} 실거래 추이 (최근 24개월${S.kind === 'W' ? ', 월세 금액' : S.kind === 'J' ? ', 보증금' : ''})</h3>
      ${areas.length && !S.size ? `<label>전용면적 <select id="area">${areas.map(([k, v]) => `<option value="${k}"${k === S.area ? ' selected' : ''}>${k}㎡ (${pyeong(k)}평), ${v.length}건</option>`).join('')}</select></label>` : ''}</div>
      ${areas.length ? chart(groups.get(S.area), val) : `<p class="empty">${c.name}는 최근 24개월 ${sizeName()}${KIND[S.kind]} 거래가 없습니다.</p>`}</div>
    ${S.size ? compare(c) : ''}
    ${areas.length ? `${S.size ? '' : `<div><h3>면적별 ${KIND[S.kind]} 시세 (24개월)</h3><div class="scroll"><table><thead><tr><th>전용</th><th>건수</th><th>평균</th><th>최고</th></tr></thead><tbody>
      ${areas.map(([k, v]) => { const m = v.reduce((s, r) => s + val(r), 0) / v.length, x = Math.max(...v.map(val)); return `<tr><td>${k}㎡ (${pyeong(k)}평)</td><td>${v.length}</td><td>${won(m)}</td><td>${won(x)}</td></tr>`; }).join('')}</tbody></table></div></div>`}
    <div><h3>최근 ${sizeName()}${KIND[S.kind]} 거래</h3><div class="scroll"><table><thead><tr><th>계약일</th><th>전용</th><th>층</th><th>금액</th></tr></thead><tbody>
      ${mine.slice(0, 10).map(r => `<tr><td>${dot(r[2])}</td><td>${r[3].toFixed(2)}㎡</td><td>${r[4]}</td><td>${price(r)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
  </div></div>`;
  $('#area')?.addEventListener('change', e => { S.area = +e.target.value; renderDetail(); $('#area').focus(); });
}

function compare(c) { // 같은 면적의 단지별 시세
  const since = addDays(MAX_DATE, -365), val = r => S.kind === 'W' ? r[6] : r[5];
  const rows = complexes.map(x => ({ x, rs: DEALS.filter(r => r[1] === x.no && r[0] === S.kind && fits(r) && r[2] >= since) })).filter(o => o.rs.length)
    .map(o => ({ ...o, avg: o.rs.reduce((s, r) => s + val(r), 0) / o.rs.length })).sort((a, b) => b.avg - a.avg);
  return `<div><h3>단지별 ${sizeName()}${KIND[S.kind]} 비교 (최근 1년)</h3><div class="scroll cmp"><table><thead><tr><th>단지</th><th>건수</th><th>평균</th><th>최고</th><th>최저</th></tr></thead><tbody>
    ${rows.map(({ x, rs, avg }) => `<tr${x.no === c.no ? ' class="me"' : ''}><td>${x.no}단지 ${esc(x.brand)}</td><td>${rs.length}</td><td>${won(avg)}</td><td>${won(Math.max(...rs.map(val)))}</td><td>${won(Math.min(...rs.map(val)))}</td></tr>`).join('')}</tbody></table></div>
    ${S.kind === 'W' ? '<p class="note">월세 금액만 비교한 값이며 보증금 차이는 반영하지 않았습니다.</p>' : ''}</div>`;
}

function chart(rs, val) {
  const W = 1100, H = 250, l = 74, r = 14, t = 12, b = 28;
  const T = d => Date.parse(d), t0 = T(MIN_DATE), t1 = T(MAX_DATE);
  const vs = rs.map(val); let lo = Math.min(...vs), hi = Math.max(...vs);
  const raw = Math.max(hi - lo, hi * .1, 4) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 5, 10].find(k => k * p >= raw) * p);
  lo = Math.max(0, Math.floor(lo / step) * step); hi = Math.ceil(hi / step) * step; if (hi === lo) hi += step;
  const x = d => l + (T(d) - t0) / (t1 - t0) * (W - l - r), y = v => t + (hi - v) / (hi - lo) * (H - t - b);
  let g = '';
  for (let v = lo; v <= hi + .01; v += step) g += `<line x1="${l}" x2="${W - r}" y1="${y(v)}" y2="${y(v)}" stroke="#e4e9e5"/><text x="${l - 8}" y="${y(v) + 4}" text-anchor="end">${won(v)}</text>`;
  const ms = new Map(); for (const q of rs) (ms.get(q[2].slice(0, 7)) ?? ms.set(q[2].slice(0, 7), []).get(q[2].slice(0, 7))).push(val(q));
  for (let i = 0; i < 24; i += 3) { const d = new Date(MIN_DATE + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + i); const s = d.toISOString().slice(0, 10); g += `<text x="${x(s)}" y="${H - 6}">${s.slice(2, 4)}.${s.slice(5, 7)}</text>`; }
  const mid = m => { const e = m + '-15'; return e > MAX_DATE ? MAX_DATE : e; };
  const line = [...ms].sort((a, b) => a[0].localeCompare(b[0])).map(([m, v]) => `${x(mid(m)).toFixed(1)},${y(v.reduce((a, c) => a + c, 0) / v.length).toFixed(1)}`);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="월평균 금액 추이">${g}
    ${rs.map(q => `<circle cx="${x(q[2]).toFixed(1)}" cy="${y(val(q)).toFixed(1)}" r="4" fill="#008a17" fill-opacity=".3"/>`).join('')}
    <polyline points="${line.join(' ')}" fill="none" stroke="#008a17" stroke-width="2" stroke-linejoin="round"/>
    ${rs.map(q => `<circle cx="${x(q[2]).toFixed(1)}" cy="${y(val(q)).toFixed(1)}" r="11" fill="transparent" data-tip="${dot(q[2])}\n${price(q)}\n전용 ${q[3].toFixed(2)}㎡ ${q[4]}층"/>`).join('')}</svg>
    <p class="note">점은 개별 거래, 선은 월평균입니다.</p>`;
}

/* ---------- 생활 인프라 ---------- */
function near(c, kinds, k, max = 3000) {
  const best = new Map();
  for (const [kd, nm, a, o] of poi) if (kinds.includes(kd)) { const m = dist(c.lat, c.lon, a, o); if (m <= max && m < (best.get(nm) ?? 1e9)) best.set(nm, m); }
  return [...best].sort((a, b) => a[1] - b[1]).slice(0, k);
}
function nearStore(c, test, k) {
  return ST.rows.filter(s => test(ST.s[s[2]], s[0])).map(s => [s[0], dist(c.lat, c.lon, s[3], s[4])]).sort((a, b) => a[1] - b[1]).slice(0, k);
}
function renderInfra() {
  const c = CX[S.apt];
  const to = (n, a, o) => [n, dist(c.lat, c.lon, a, o)];
  const box = (h, l) => l.length ? `<div><h3>${h}</h3><ul>${l.map(([n, m]) => `<li><span>${esc(n)}</span><span>${walk(m)}</span></li>`).join('')}</ul></div>` : '';
  const far = (h, l) => `<div><h3>${h}</h3><ul>${l.map(([n, m]) => `<li><span>${esc(n)}</span><span>${mtr(m)}</span></li>`).join('')}</ul></div>`;
  $('#infra').innerHTML = `<div class="card"><h2>${c.name} 주변 생활 인프라</h2><p class="sub">가까운 순서, 단지 중심 기준 직선거리</p><div class="infra">
    ${box('BRT 정류장', near(c, ['brt'], 3))}${box('일반·지선버스 정류장', near(c, ['bus'], 4))}
    ${box('마트', nearStore(c, (s, n) => s === '슈퍼마켓' && /마트|에브리데이|슈퍼|노브랜드/.test(n) && n !== '슈퍼마켓', 4))}
    ${box('초등학교', near(c, ['elem'], 3))}${box('중학교', near(c, ['mid'], 3))}${box('고등학교', near(c, ['high'], 3))}
    ${box('유치원 (지도 등록분)', near(c, ['kinder'], 3))}${box('편의점', nearStore(c, s => s === '편의점', 3))}${box('약국', nearStore(c, s => s === '약국', 3))}
    ${box('병·의원', nearStore(c, s => /의원|병원/.test(s) && s !== '동물병원', 4))}${box('은행', near(c, ['bank'], 3))}${box('우체국·지구대·소방', near(c, ['post', 'safe'], 3))}
    ${box('도서관', near(c, ['lib'], 3))}${box('복합커뮤니티센터(주민센터)', near(c, ['center'], 2))}${box('공원', near(c, ['park'], 4))}
    ${far('주요 거점', [to('정부세종청사(남측)', 36.50089, 127.25964), to('국립세종도서관', 36.49886, 127.26836), to('세종호수공원', 36.49786, 127.27491), to('세종고속시외버스터미널', 36.47081, 127.27325), to('세종국제부동산', 36.48023, 127.26181)].sort((a, b) => a[1] - b[1]))}
  </div><p class="note" style="margin-top:12px">학교는 거리순이며 배정 학교와 다를 수 있습니다. 통학구역은 세종시교육청에서 확인하세요.</p></div>`;
}

/* ---------- 상권 ---------- */
let pool = [];
function renderBiz() {
  const c = CX[S.apt];
  pool = ST.rows.map(s => [s, dist(c.lat, c.lon, s[3], s[4])]).filter(x => x[1] <= S.radius).sort((a, b) => a[1] - b[1]);
  const count = i => { const m = new Map(); for (const [s] of pool) m.set(s[i], (m.get(s[i]) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  const big = count(1), small = count(2), max = big[0]?.[1] ?? 1;
  const cnt = re => pool.filter(([s]) => re.test(ST.s[s[2]])).length;
  const cell = (k, v) => `<div><span>${k}</span><b>${n0(v)}곳</b></div>`;
  const km2 = Math.PI * (S.radius / 1000) ** 2;
  $('#biz').innerHTML = `<div class="card"><div class="row"><div><h2>${c.name} 주변 상권</h2><p class="sub">소상공인시장진흥공단 상가정보 ${ST.ym.replace('-', '년 ')}월 기준</p></div>
    <div class="seg" id="radius" role="group" aria-label="반경">${[300, 500, 1000].map(r => `<button data-r="${r}" aria-pressed="${r === S.radius}">${r === 1000 ? '1km' : r + 'm'}</button>`).join('')}</div></div>
    <div class="stats"><div><span>전체 점포</span><b>${n0(pool.length)}곳</b><span>㎢당 ${n0(pool.length / km2)}곳</span></div>
      ${cell('카페·빵', cnt(/카페$|빵/))}${cell('학원·교습', cnt(/학원|교육/))}${cell('병·의원·약국', cnt(/의원|(?<!동물)병원|약국/))}${cell('미용·네일', cnt(/미용실|네일|피부 관리/))}${cell('운동시설', cnt(/헬스|필라테스|태권도|수영|골프|테니스|볼링|당구/))}${cell('편의점', cnt(/편의점/))}</div>
    <div class="grid"><div><h3>업종별 점포 수</h3><div class="bars" id="cats">${big.map(([i, v]) => `<button data-c="${i}" aria-pressed="${S.cat === i}"><span>${ST.l[i]}</span><span><i style="width:${v / max * 100}%"></i></span><em>${n0(v)}</em></button>`).join('')}</div>
      <p class="note noprint" style="margin-top:8px">업종을 누르면 오른쪽 목록이 걸러집니다.</p></div>
    <div><h3>많은 세부 업종 TOP 12</h3><div class="scroll"><table><tbody>${Array.from({ length: 6 }, (_, i) => `<tr>${[i, i + 6].map(j => small[j] ? `<td style="text-align:left">${j + 1}. ${ST.s[small[j][0]]}</td><td>${n0(small[j][1])}</td>` : '<td></td><td></td>').join('')}</tr>`).join('')}</tbody></table></div></div>
    <div class="wide"><div class="row"><h3 id="storeTitle"></h3><input type="search" id="q" class="noprint" placeholder="상호·업종·도로명 검색" aria-label="점포 검색" value="${esc(S.q)}"></div>
      <div class="stores scroll"><table><thead><tr><th>상호</th><th style="text-align:left">업종</th><th style="text-align:left">주소</th><th>거리</th></tr></thead><tbody id="stores"></tbody></table></div></div></div></div>`;
  renderStores();
}
let printing = false;
function renderStores() {
  const q = S.q.trim().toLowerCase();
  const l = pool.filter(([s]) => (S.cat === null || s[1] === S.cat) && (!q || `${s[0]} ${ST.s[s[2]]} ${s[5]}`.toLowerCase().includes(q)));
  const lim = printing ? 14 : 200;
  $('#storeTitle').textContent = `${S.cat === null ? '전체' : ST.l[S.cat]} 점포 ${n0(l.length)}곳${l.length > lim ? ` (가까운 ${lim}곳 표시)` : ''}`;
  $('#stores').innerHTML = l.slice(0, lim).map(([s, m]) => `<tr><td>${esc(s[0])}</td><td style="text-align:left">${ST.s[s[2]]}</td><td style="text-align:left">${esc(s[5])}${/^\d+$/.test(s[6]) ? ` ${s[6]}층` : ''}</td><td>${mtr(m)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">조건에 맞는 점포가 없습니다.</td></tr>';
}

/* ---------- 달력 ---------- */
let calMonth = MAX_DATE.slice(0, 7), pickFrom = null;
function renderCal() {
  const [y, m] = calMonth.split('-').map(Number), first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const has = new Set(DEALS.filter(r => r[0] === S.kind && fits(r) && r[2].startsWith(calMonth)).map(r => r[2]));
  const [a, b] = pickFrom ? [pickFrom, pickFrom] : [S.from, S.to];
  let h = '';
  for (let d = 1; d <= len; d++) {
    const s = `${calMonth}-${String(d).padStart(2, '0')}`;
    const k = [s === a || s === b ? 'end' : a && s > a && s < b ? 'in' : '', has.has(s) ? 'has' : ''].join(' ');
    h += `<button data-d="${s}" class="${k}" aria-label="${dot(s)}"${d === 1 ? ` style="grid-column:${first + 1}"` : ''}${s > MAX_DATE || s < MIN_DATE ? ' disabled' : ''}>${d}</button>`;
  }
  $('#cal').innerHTML = `<div class="calhead"><button data-m="-1" aria-label="이전 달"${calMonth <= MIN_DATE.slice(0, 7) ? ' disabled' : ''}>‹</button>${y}년 ${m}월<button data-m="1" aria-label="다음 달"${calMonth >= MAX_DATE.slice(0, 7) ? ' disabled' : ''}>›</button></div>
    <div class="days">${[...'일월화수목금토'].map(x => `<span>${x}</span>`).join('')}${h}</div>
    <p class="note">${pickFrom ? `${dot(pickFrom)}부터, 종료일을 선택하세요.` : '시작일을 선택하세요. 점은 거래가 있는 날입니다.'}</p>`;
}
const closeCal = () => { $('#cal').hidden = true; pickFrom = null; };
$('#cal').addEventListener('click', e => {
  e.stopPropagation();
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.m) { const [y, m] = calMonth.split('-').map(Number); calMonth = new Date(Date.UTC(y, m - 1 + +b.dataset.m, 1)).toISOString().slice(0, 7); return renderCal(); }
  if (!pickFrom) { pickFrom = b.dataset.d; return renderCal(); }
  [S.from, S.to] = [pickFrom, b.dataset.d].sort(); S.period = 'r'; closeCal(); renderTop();
});

/* ---------- 이벤트 ---------- */
$('.bar').addEventListener('click', e => {
  const b = e.target.closest('.seg button'); if (!b) return;
  const id = b.parentElement.id, v = b.dataset.v;
  if (id === 'period' && v === 'r') {
    e.stopPropagation();
    if (!$('#cal').hidden) return closeCal();
    calMonth = (S.to ?? MAX_DATE).slice(0, 7); $('#cal').hidden = false; return renderCal();
  }
  closeCal(); S[id] = id === 'size' ? +v : v; renderTop();
});
document.addEventListener('click', e => { if (!e.target.closest('#cal')) closeCal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCal(); });
$('#list').addEventListener('click', e => { const b = e.target.closest('button'); if (b) pick(+b.dataset.no); });
$('#biz').addEventListener('click', e => {
  const r = e.target.closest('[data-r]'), c = e.target.closest('[data-c]');
  if (r) { S.radius = +r.dataset.r; renderBiz(); }
  if (c) { S.cat = S.cat === +c.dataset.c ? null : +c.dataset.c; for (const b of $('#cats').children) b.setAttribute('aria-pressed', +b.dataset.c === S.cat); renderStores(); }
});
$('#biz').addEventListener('input', e => { if (e.target.id === 'q') { S.q = e.target.value; renderStores(); } });
document.addEventListener('pointermove', e => {
  const t = e.target.closest?.('[data-tip]'), tip = $('#tip'); tip.hidden = !t; if (!t) return;
  tip.textContent = t.dataset.tip; tip.style.left = Math.min(e.clientX + 14, innerWidth - 170) + 'px'; tip.style.top = e.clientY + 14 + 'px';
});
addEventListener('beforeprint', () => { printing = true; renderStores(); });
addEventListener('afterprint', () => { printing = false; renderStores(); });
$('#print').addEventListener('click', () => print());
$('#pdf').addEventListener('click', () => {
  const old = document.title, t = $('#toast');
  document.title = `다정동아파트TOP5_${S.size ? S.size + '㎡_' : ''}${KIND[S.kind]}_${CX[S.apt].name}_${MAX_DATE}`; // PDF 파일 이름
  t.textContent = "인쇄 창의 '대상'에서 'PDF로 저장'을 선택하세요."; t.hidden = false;
  setTimeout(() => { print(); document.title = old; t.hidden = true; }, 1200);
});

$('#asof').textContent = `국토교통부 실거래가, ${dot(updated)} 갱신`;
renderTop();
initMap();

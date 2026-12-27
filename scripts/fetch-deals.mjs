// 국토교통부 실거래가(매매/전월세) → data/deals.js   사용법: node scripts/fetch-deals.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = root + '.env';
const KEY = process.env.DATA_GO_KR_KEY ||
  (existsSync(envFile) && readFileSync(envFile, 'utf8').match(/^DATA_GO_KR_KEY=(\S+)/m)?.[1]);
if (!KEY) { console.error('DATA_GO_KR_KEY가 없습니다 (.env 또는 환경변수).'); process.exit(1); }

const MONTHS = 24, SIZE = 1000, DONG = '다정동', LAWD = '36110';
const API = {
  t: 'RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev',
  r: 'RTMSDataSvcAptRent/getRTMSDataSvcAptRent',
};
const now = new Date(Date.now() + 9 * 3600e3); // 한국시간
const months = Array.from({ length: MONTHS }, (_, i) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7).replace('-', ''));

const tag = (s, n) => (s.match(new RegExp(`<${n}>([^<]*)</${n}>`))?.[1] ?? '').trim();
const num = s => Number(s.replace(/,/g, '')) || 0;

async function page(kind, ym, p) {
  const url = `https://apis.data.go.kr/1613000/${API[kind]}?serviceKey=${KEY}&LAWD_CD=${LAWD}&DEAL_YMD=${ym}&numOfRows=${SIZE}&pageNo=${p}`;
  let err;
  for (let i = 0; i < 4; i++) {
    try {
      const x = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(40000) })).text();
      if (!/^0+$/.test(tag(x, 'resultCode'))) throw new Error(tag(x, 'resultMsg') || 'API 응답 오류');
      return x;
    } catch (e) { err = e; await new Promise(r => setTimeout(r, 1000 * (i + 1))); }
  }
  throw new Error(`${kind} ${ym} p${p}: ${err.message}`);
}

async function month([kind, ym]) {
  const out = [];
  for (let p = 1; ; p++) {
    const x = await page(kind, ym, p);
    for (const [, it] of x.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      if (tag(it, 'umdNm') !== DONG) continue;
      if (tag(it, 'cdealType') === 'O') continue; // 해제된 거래 제외
      const no = Number(tag(it, 'aptNm').match(/(\d+)단지/)?.[1]);
      if (!no) { console.warn('단지 번호 없음:', tag(it, 'aptNm')); continue; }
      const d = [tag(it, 'dealYear'), tag(it, 'dealMonth').padStart(2, '0'), tag(it, 'dealDay').padStart(2, '0')].join('-');
      const rent = num(tag(it, 'monthlyRent'));
      // [종류 S매매/J전세/W월세, 단지, 날짜, 전용㎡, 층, 금액·보증금(만원), 월세(만원), 비고]
      out.push([kind === 't' ? 'S' : rent ? 'W' : 'J', no, d, Number(tag(it, 'excluUseAr')), num(tag(it, 'floor')),
        num(tag(it, kind === 't' ? 'dealAmount' : 'deposit')), rent, tag(it, kind === 't' ? 'dealingGbn' : 'contractType')]);
    }
    if (p * SIZE >= num(tag(x, 'totalCount'))) return out;
  }
}

const jobs = months.flatMap(m => [['t', m], ['r', m]]);
const rows = [];
await Promise.all(Array.from({ length: 6 }, async () => { while (jobs.length) rows.push(...await month(jobs.shift())); }));
if (rows.length < 100) throw new Error(`거래가 너무 적어 저장하지 않습니다 (${rows.length}건)`);
rows.sort((a, b) => b[2].localeCompare(a[2]) || a[1] - b[1] || a[0].localeCompare(b[0]) || b[5] - a[5] || a[3] - b[3] || a[4] - b[4]);
const from = months.at(-1).replace(/(\d{4})(\d\d)/, '$1-$2-01');
writeFileSync(root + 'data/deals.js',
  `window.DEALS=${JSON.stringify({ updated: now.toISOString().slice(0, 16).replace('T', ' '), today: now.toISOString().slice(0, 10), from, rows }).replace(/\],\[/g, '],\n[')};\n`);
const c = k => rows.filter(r => r[0] === k).length;
console.log(`저장 완료: 매매 ${c('S')} / 전세 ${c('J')} / 월세 ${c('W')}, 최신 거래 ${rows[0][2]}`);

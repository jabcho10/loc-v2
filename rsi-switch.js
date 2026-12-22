/* QQQ 주간 RSI 스위치 지표 (order.html · usd-order.html 공용, tqqq-solid의 rsi-switch.js와 같은 계산)
 * - 주간 = 금요일에 끝나는 주의 마지막 종가. RSI(14, Wilder). 직전 완료 주 RSI ≤ 기준(50)이면 ON
 *   (tqqq-solid는 반대로 50 이상이 ON. RSI 값은 같고 ON 방향만 다르다)
 * - 참고 지표일 뿐 주문 계산에는 쓰지 않는다
 * - 시세는 prices.json의 QQQ. 휴장일 판정은 페이지의 isHoliday를 쓴다
 */
(function () {
  'use strict';
  const N = 14, TH = 50, SHOW = 10;
  const box = document.getElementById('rsiSwitch');
  if (!box) return;

  const css = `
#rsiSwitch { --mono: var(--f-body); --text: var(--ink); --faint: var(--muted); --pos: var(--good); --pos-weak: color-mix(in srgb, var(--good) 12%, transparent);
  --surface-2: var(--soft); --border: var(--hair); --border-strong: var(--axis); --warn: var(--warn-ink); --warn-weak: var(--warn-bg); font-variant-numeric: tabular-nums; }
#rsiSwitch { padding: 14px 18px; }
#rsiSwitch .rs-box { border: 0; border-radius: 0; background: none; box-shadow: none; padding: 0; margin: 0; }
#rsiSwitch .rs-box > summary { padding: 0; min-height: 0; }
#rsiSwitch .rs-box > summary::after { content: none; }
.rs-box > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rs-box > summary::-webkit-details-marker { display: none; }
.rs-num { font-family: var(--mono); font-size: 22px; font-weight: 700; color: var(--text); line-height: 1; }
.rs-chev { margin-left: auto; font-size: 12.5px; color: var(--faint); }
.rs-chev::after { content: '자세히 ▾'; }
.rs-box[open] .rs-chev::after { content: '접기 ▴'; }
.rs-box[open] > summary { margin-bottom: 12px; }
.rs { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
@media (min-width: 760px) { .rs { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); align-items: center; } }
.rs-title { font-size: 14px; font-weight: 700; color: var(--text); }
.rs-badge { font-size: 13px; font-weight: 800; letter-spacing: .04em; padding: 3px 12px; border-radius: 999px; }
.rs-badge.on { background: var(--pos-weak); color: var(--pos); border: 1px solid var(--pos); }
.rs-badge.off { background: var(--surface-2); color: var(--muted); border: 1px solid var(--border-strong); }
.rs-new { font-size: 12px; font-weight: 700; color: var(--warn); background: var(--warn-weak); padding: 2px 8px; border-radius: 999px; }
.rs-line { font-size: 13px; color: var(--muted); margin-top: 4px; line-height: 1.5; }
.rs-line b { color: var(--text); font-family: var(--mono); font-weight: 600; }
.rs-weeks { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.rs-wk { border-radius: 8px; padding: 6px 4px; text-align: center; border: 1px solid var(--border); background: var(--surface-2); }
.rs-wk.on { background: var(--pos-weak); border-color: transparent; }
.rs-wk .d { font-size: 11px; color: var(--faint); font-family: var(--mono); }
.rs-wk .v { font-size: 14px; font-weight: 700; font-family: var(--mono); color: var(--muted); }
.rs-wk.on .v { color: var(--pos); }
.rs-wk.flip { box-shadow: inset 0 0 0 2px var(--warn); }
.rs-wk.prov { border-style: dashed; }
.rs-note { font-size: 12px; color: var(--faint); margin-top: 6px; }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const pad = n => String(n).padStart(2, '0');
  const iso = t => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const friOf = s => { const t = Date.parse(s + 'T00:00:00Z'), w = new Date(t).getUTCDay(); return iso(t + ((5 - w + 7) % 7) * 864e5); };
  const md = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const f1 = x => x.toFixed(1), f2 = x => x.toFixed(2);

  // prices.json의 QQQ는 배당 조정가이고 400거래일뿐이라 그대로 쓰면 RSI가 tqqq-solid와 0.1~0.7 어긋난다.
  // 그래서 확정된 과거는 실제 주간 종가(H0 주부터 매주, tqqq-solid 데이터)를 쓰고, 그 뒤 주만 prices.json을 쓴다
  const H0 = '2021-01-08', H = [318.86,311.7,325.25,314.39,331.19,336.27,330.85,313.98,308.52,315.29,312.98,315.83,324.4,336.93,341.83,339.24,337.81,334.02,326.22,326.84,333.75,335.42,341.06,342.45,349.28,358.45,360.82,357.41,368.01,364.38,367.86,368.63,367.54,375.84,381.37,376.39,373.63,373.13,359.99,360.97,368.75,373.9,385.91,398.39,394.49,403.78,390.99,382.93,397.8,384.71,396.71,397.64,379.66,379.81,351.51,351.62,357.82,346.88,341.33,345.59,337.12,324.23,351.31,359.16,361.66,348.97,338.25,325.23,313.09,309.09,301.78,288.53,308.94,306.04,288.69,274.55,294.46,281.98,295.19,291.72,301.83,315.29,321.58,330.22,322.69,307.28,295.02,306.93,289.17,275.37,267.12,268.96,260.6,275.28,281.07,264.54,287.81,284.67,286.77,292.4,281.89,274.11,267.22,266.14,268.66,280.82,282.53,296.1,306.02,299.54,301,291.7,299.52,288.4,305.2,310.73,320.76,317.88,318.4,316.44,322.39,322.72,324.86,336.33,348.22,354.46,354.31,367.74,362.35,369.23,366.05,378.87,375.43,383.28,371.84,366.05,357.94,363.83,377.39,372.38,370.62,357.72,358.08,364.51,365.09,354.41,345.13,367.52,378.19,385.84,389.31,389.74,391.96,405.13,408.17,409.52,396.75,409.56,421.18,423.81,429.01,437.05,430.57,436.78,445.61,439.02,433.92,446.38,444.01,440.47,438.27,414.65,431,435.48,442.06,451.76,457.95,450.71,462.96,479.19,480.18,479.11,496.16,494.82,475.24,462.97,448.75,450.41,475.03,480,476.27,448.69,475.34,482.44,486.75,487.32,493.36,494.47,495.32,487.43,514.14,496.57,505.79,509.74,526.48,530.53,518.66,522.56,518.58,507.19,521.74,529.63,522.29,522.92,538.15,526.08,508.17,491.79,479.66,480.84,468.94,422.67,454.4,444.1,472.56,488.83,487.97,521.51,509.24,519.11,529.92,526.96,526.83,548.09,556.22,554.2,561.26,566.37,553.88,574.55,577.34,571.97,570.4,576.06,586.66,599.35,595.97,603.18,589.5,603.93,617.1,629.07,609.74,608.86,590.07,619.25,625.48,613.62,617.05,623.89,613.12,626.65,621.26,622.72,621.87,609.65,601.92,608.81,607.29,599.75,593.72,582.06,562.58,584.98,611.07,648.85,663.88,674.15,711.23,708.93,717.54,738.31,705.06,721.34,740.62,706.52,712.6,725.51,695.33,684.23,687.99,723.03,731.07,713.44,716.43,718.96,714.88,721.45,744.5,749.58,751.27,709.8,704.4,690.49,656.1,679.89,608.45,650.99,654.41,640.57,677.9];
  function withHistory(rows) {
    const at = i => iso(Date.parse(H0 + 'T00:00:00Z') + i * 7 * 864e5), end = at(H.length - 1);
    if (!rows.length || friOf(rows[0][0]) > at(H.length)) return rows;   // 이어지지 않으면 있는 시세만 쓴다
    return H.map((x, i) => [lastDay(at(i)), x]).concat(rows.filter(r => friOf(r[0]) > end));
  }

  // 주간 종가 → Wilder RSI. 반환: [{fri, last, close, rsi, ag, al}]
  function weekly(rows) {
    const wk = [];
    for (const [d, q] of rows) {
      const k = friOf(d), w = wk[wk.length - 1];
      if (w && w.fri === k) { w.close = q; w.last = d; } else wk.push({ fri: k, last: d, close: q });
    }
    let ag = null, al = null;
    for (let i = 1; i < wk.length; i++) {
      const dlt = wk[i].close - wk[i - 1].close, u = Math.max(dlt, 0), v = Math.max(-dlt, 0);
      if (ag == null) { ag = u; al = v; } else { ag += (u - ag) / N; al += (v - al) / N; }
      Object.assign(wk[i], { ag, al, rsi: al === 0 ? 100 : 100 - 100 / (1 + ag / al) });
    }
    return wk;
  }

  // 그 주의 마지막 거래일 (금요일이 휴장이면 그 전 거래일)
  const lastDay = fri => { let t = Date.parse(fri + 'T00:00:00Z'); while (isHoliday(iso(t))) t -= 864e5; return iso(t); };
  // 마지막 거래일 종가가 들어와야 완료. 시세 갱신이 늦으면 잠정으로 남긴다
  const done = w => w.last >= lastDay(w.fri);

  function render(wk) {
    let k = wk.length - 1;
    const prov = !done(wk[k]) ? wk[k] : null;      // 진행 중인 주 (잠정)
    if (prov) k--;
    const cur = wk[k], on = cur.rsi <= TH, prevOn = wk[k - 1] && wk[k - 1].rsi <= TH;
    const flip = wk[k - 1] && on !== prevOn;
    // 이번 주 금요일 종가가 얼마면 RSI가 기준과 같아지는지 (r = TH/(100−TH))
    //   오르는 경우 P* = 지난 주 종가 + (N−1)(r·AL − AG), 내리는 경우 P* = 지난 주 종가 − (N−1)(AG/r − AL)
    const r = TH / (100 - TH);
    const pStar = on ? cur.close + (N - 1) * (r * cur.al - cur.ag) : cur.close - (N - 1) * (cur.ag / r - cur.al);
    const pct = pStar / cur.close - 1;
    let seen = null; try { seen = localStorage.getItem('locv2-rsi-seen'); } catch (e) { /* 저장소 없음 */ }
    const isNew = flip && seen !== cur.fri;
    try { localStorage.setItem('locv2-rsi-seen', cur.fri); } catch (e) { /* 저장소 없음 */ }

    // 다음 판정일: 진행 중인 주, 없으면 다음 주의 마지막 거래일
    const dl = lastDay(prov ? prov.fri : iso(Date.parse(cur.fri + 'T00:00:00Z') + 7 * 864e5));
    const nextLine = on
      ? `${md(dl)} QQQ 종가가 <b>$${f2(pStar)}</b>를 넘으면(${md(cur.last)} 대비 +${f1(pct * 100)}%) 그다음 주 OFF`
      : `${md(dl)} QQQ 종가가 <b>$${f2(pStar)}</b> 이하면(${md(cur.last)} 대비 ${f1(pct * 100)}%) 그다음 주 ON`;
    let provLine = '';
    if (prov) {
      const pOn = prov.rsi <= TH;
      provLine = `<div class="rs-line">진행 중인 주 잠정 (${md(prov.last)} 종가 $${f2(prov.close)} 기준): RSI <b>${f1(prov.rsi)}</b> → ${pOn ? 'ON' : 'OFF'} 쪽</div>`;
    }
    const list = wk.slice(Math.max(1, k - SHOW + 1), k + 1);
    if (prov) list.push(prov);
    const chips = list.slice(-SHOW).map((w, i, a) => {
      const j = wk.indexOf(w), o = w.rsi <= TH, p = wk[j - 1] && wk[j - 1].rsi <= TH;
      const cls = ['rs-wk', o ? 'on' : '', w === prov ? 'prov' : '', (wk[j - 1] && o !== p && w !== prov) ? 'flip' : ''].join(' ');
      return `<div class="${cls}" title="${w.fri} 주 RSI ${f1(w.rsi)}${w === prov ? ' (잠정)' : ''}"><div class="d">${md(w.fri)}${w === prov ? '*' : ''}</div><div class="v">${f1(w.rsi)}</div></div>`;
    }).join('');

    box.innerHTML = `<details class="rs-box">
  <summary class="rs-sum">
    <span class="rs-title">QQQ 주간 RSI(${N})</span>
    <span class="rs-num">${f1(cur.rsi)}</span>
    <span class="rs-badge ${on ? 'on' : 'off'}">${on ? 'ON' : 'OFF'}</span>
    ${flip ? `<span class="rs-new">${isNew ? '새로 ' : ''}전환</span>` : ''}
    <span class="rs-chev" aria-hidden="true"></span>
  </summary>
  <div class="rs">
    <div>
      <div class="rs-line">기준 ${TH} · ${cur.rsi >= TH ? '+' : '−'}${f1(Math.abs(cur.rsi - TH))} · ${md(cur.fri)} 주 마감 (QQQ $${f2(cur.close)}) 기준, ${TH} 이하면 ON (다음 주 내내 유지)</div>
      <div class="rs-line">${nextLine}</div>
      ${provLine}
    </div>
    <div>
      <div class="rs-weeks" role="list" aria-label="최근 주간 RSI">${chips}</div>
      <div class="rs-note">초록 = ON(≤${TH}), 테두리 = 그 주에 전환, 점선* = 진행 중인 주(잠정). 주 마지막 거래일 종가로 끊고 Wilder 방식으로 계산. <b>참고 지표이며 주문 계산에는 반영되지 않습니다.</b></div>
    </div>
  </div>
</details>`;
    box.hidden = false;
  }

  fetch('prices.json?ts=' + Math.floor(Date.now() / 6e5), { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(j => {
    const wk = weekly(withHistory((j.prices || {}).QQQ || []));
    if (wk.length > N + 2) render(wk);
  }).catch(() => { box.hidden = true; });
})();

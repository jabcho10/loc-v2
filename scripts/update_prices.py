"""Fetch recent daily closes for SOXL/TQQQ/USD/QQQ and merge them into prices.json.

Yahoo is canonical: its 2-year chart re-adjusts every kept close for splits on each run.
Yahoo often publishes a session's daily bar late (sometimes a day or more), so any
recent session it lacks is filled from the first fill-in source that has it:
  1. Yahoo meta   - regularMarketPrice/regularMarketTime of the same chart response
                    (and of a separate 5d request), set as soon as the session closes.
  2. Nasdaq       - api.nasdaq.com historical table (official, unadjusted closes).
  3. CNBC         - quote web service, last regular-session price and its time.
  4. Google       - Finance quote page, embedded daily bars.
  5. Stooq        - daily CSV.
Each source is fetched independently, so one failure never blocks the others, and a
fill-in close that disagrees with another fill-in source by more than 1% is logged.
SOXL/TQQQ/USD closes are split-adjusted but not dividend-adjusted, which matches the
prices LOC orders are actually placed at. QQQ only feeds the 12-month return filter,
so it is stored dividend-adjusted like the backtest (Yahoo adjclose); a filled-in day
is the plain close, which Yahoo replaces with the adjusted one on a later run.
Today's bar is dropped until the closing auction has printed, so a partial close
never lands in the file.
"""
import csv, io, json, re, sys, time
import urllib.request
from datetime import datetime, timedelta, time as dtime
from pathlib import Path
from zoneinfo import ZoneInfo

TICKERS = {"SOXL": "NYSEARCA", "TQQQ": "NASDAQ", "USD": "NYSEARCA", "QQQ": "NASDAQ"}  # ticker -> Google exchange code
ADJUSTED = {"QQQ"}  # stored dividend-adjusted
KEEP = 400  # trading days kept per ticker; the QQQ 12-month filter needs 253
FILL_DAYS = 10  # calendar days back in which a session missing from Yahoo may be filled in
OUT = Path(__file__).resolve().parent.parent / "prices.json"
NY = ZoneInfo("America/New_York")
CLOSED_AFTER = dtime(16, 10)  # closing auction prints by ~16:01 ET; leave a margin
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
      "Accept": "text/html,application/json,text/csv,*/*"}


def get(url, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read().decode("utf-8", "replace")


def attempt(fn, *args, tries=2):
    """Call fn until it returns something non-empty; errors and empty results are retried."""
    for k in range(tries):
        try:
            out = fn(*args)
            if out:
                return out
        except Exception as e:  # network hiccups on shared runners
            print(f"  {fn.__name__}{args} failed: {e!r}"[:300], file=sys.stderr)
        if k + 1 < tries:
            time.sleep(2 * (k + 1))
    return {}


def closed_session(ts):
    """Date of a regular-session close given its timestamp, or None if not after the close."""
    t = datetime.fromtimestamp(ts, NY)
    return t.strftime("%Y-%m-%d") if t.time() >= dtime(16, 0) else None


# ---------- Yahoo (canonical) ----------

def yahoo_chart(t, host, rng):
    j = json.loads(get(f"https://{host}.finance.yahoo.com/v8/finance/chart/{t}?range={rng}&interval=1d"))
    res = j["chart"]["result"][0]
    ind = res["indicators"]
    closes = ind["adjclose"][0]["adjclose"] if t in ADJUSTED and "adjclose" in ind else ind["quote"][0]["close"]
    bars = {datetime.fromtimestamp(ts, NY).strftime("%Y-%m-%d"): round(c, 4)
            for ts, c in zip(res.get("timestamp") or [], closes) if c is not None}
    meta = {}
    m = res.get("meta", {})
    if m.get("regularMarketPrice") and m.get("regularMarketTime"):
        d = closed_session(m["regularMarketTime"])
        if d:
            meta[d] = round(float(m["regularMarketPrice"]), 4)
    return {"bars": bars, "meta": meta}


def yahoo_yf(t):
    import yfinance as yf
    df = yf.Ticker(t).history(period="2y", interval="1d", auto_adjust=False)
    col = "Adj Close" if t in ADJUSTED else "Close"
    return {"bars": {ts.strftime("%Y-%m-%d"): round(float(c), 4) for ts, c in df[col].dropna().items()},
            "meta": {}}


def yahoo(t):
    for host in ("query1", "query2"):
        out = attempt(yahoo_chart, t, host, "2y")
        if out.get("bars"):
            return out
    out = attempt(yahoo_yf, t)
    return out if out else {"bars": {}, "meta": {}}


def yahoo_5d(t):
    """Short-range chart: served from a different cache, often has the newest bar first."""
    for host in ("query2", "query1"):
        out = attempt(yahoo_chart, t, host, "5d", tries=1)
        if out:
            return {**out["bars"], **out["meta"]}
    return {}


# ---------- fill-in sources ----------

def num(s):
    return float(str(s).replace("$", "").replace(",", "").strip())


def nasdaq(t):
    start = (datetime.now(NY) - timedelta(days=FILL_DAYS + 5)).strftime("%Y-%m-%d")
    j = json.loads(get(
        f"https://api.nasdaq.com/api/quote/{t}/historical?assetclass=etf&fromdate={start}&limit=30",
        {"Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/", "Accept": "application/json"}))
    rows = ((j.get("data") or {}).get("tradesTable") or {}).get("rows") or []
    return {datetime.strptime(r["date"], "%m/%d/%Y").strftime("%Y-%m-%d"): round(num(r["close"]), 4) for r in rows}


def cnbc(t):
    j = json.loads(get(
        "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol"
        f"?symbols={t}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json"))
    q = j["FormattedQuoteResult"]["FormattedQuote"][0]
    # last_time is either a full timestamp ("2026-12-15T16:00:00.000-0500") or just a date ("2026-12-15");
    # "last" stays the regular-session close during extended hours
    lt = str(q.get("last_time", ""))
    m = re.match(r"(\d{4}-\d\d-\d\d)(?:T(\d\d):(\d\d))?", lt)
    if not m:
        return {}
    d = m.group(1)
    now = datetime.now(NY)
    if m.group(2):
        if (int(m.group(2)), int(m.group(3))) < (16, 0):
            return {}
    elif d == now.strftime("%Y-%m-%d") and now.time() < CLOSED_AFTER:
        return {}  # date only and today's session not yet closed
    return {d: round(num(q["last"]), 4)}


def google(t, ex):
    html = get(f"https://www.google.com/finance/quote/{t}:{ex}")
    # daily bars embedded as [open, close, high, low, "YYYY-MM-DDTHH:MM:SS-04:00", volume]
    bars = re.findall(r'\[[\d.]+,([\d.]+),[\d.]+,[\d.]+,"(\d{4}-\d\d-\d\d)T[\d:]+[-+]\d\d:\d\d",\d+\]', html)
    return {d: round(float(c), 4) for c, d in bars}


def stooq(t):
    text = get(f"https://stooq.com/q/d/l/?s={t.lower()}.us&i=d")
    rows = list(csv.DictReader(io.StringIO(text)))
    return {r["Date"]: round(float(r["Close"]), 4) for r in rows[-30:] if r.get("Close")}


# ---------- merge ----------

def main():
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"prices": {}}
    now = datetime.now(NY)
    today = now.strftime("%Y-%m-%d")
    session_open = now.weekday() < 5 and now.time() < CLOSED_AFTER
    fill_from = (now - timedelta(days=FILL_DAYS)).strftime("%Y-%m-%d")
    prices = dict(old.get("prices", {}))
    missing = []
    for t, ex in TICKERS.items():
        y = yahoo(t)
        bars = y["bars"]
        fills = [
            ("yahoo-meta", y["meta"]),
            ("yahoo-5d", yahoo_5d(t)),
            ("nasdaq", attempt(nasdaq, t)),
            ("cnbc", attempt(cnbc, t)),
            ("google", attempt(google, t, ex, tries=1)),
            ("stooq", attempt(stooq, t, tries=1)),
        ]
        if session_open:
            bars.pop(today, None)
            for _, src in fills:
                src.pop(today, None)
        merged = {d: c for d, c in prices.get(t, [])}
        merged.update(bars)  # Yahoo is canonical (full split-adjusted history)
        filled = {}
        for name, src in fills:
            for d, c in src.items():
                if d < fill_from or d in bars or datetime.strptime(d, "%Y-%m-%d").weekday() >= 5:
                    continue
                if d not in filled:
                    filled[d] = (c, name)
                elif t not in ADJUSTED and abs(filled[d][0] - c) > 0.01 * c:
                    print(f"::warning::{t} {d}: {filled[d][1]} {filled[d][0]} vs {name} {c}")
        for d, (c, _) in filled.items():
            # a day already filled earlier keeps its value unless a source now gives one
            merged[d] = c
        for name, src in fills:
            for d in set(bars) & set(src):
                if t not in ADJUSTED and abs(bars[d] - src[d]) > 0.01 * bars[d]:
                    print(f"::warning::{t} {d}: yahoo {bars[d]} vs {name} {src[d]}")
        if not bars and not filled:
            missing.append(t)
        status = ", ".join(f"{n} {max(s) if s else '-'}" for n, s in fills)
        print(f"{t}: yahoo last {max(bars) if bars else '-'} | {status}"
              + (f" | filled {sorted((d, n) for d, (_, n) in filled.items())}" if filled else ""))
        prices[t] = [list(x) for x in sorted(merged.items())[-KEEP:]]
    if missing:
        print(f"::warning::no data from any source for {missing}; kept existing closes")
    if OUT.exists() and prices == old.get("prices"):
        print("unchanged")
        return
    OUT.write_text(json.dumps({"updated": now.strftime("%Y-%m-%d %H:%M %Z"), "prices": prices},
                              separators=(",", ":")), encoding="utf-8")
    print("updated", {t: prices[t][-1] for t in TICKERS})


if __name__ == "__main__":
    main()

"use client";
import { useEffect, useState } from "react";
import { LayoutGrid, Globe, Wallet as WalletIcon, FlaskConical, Eye, EyeOff, BadgeCheck, ArrowLeftRight, ArrowUpRight, ArrowDownLeft } from "lucide-react";
import { newPhrase, cleanPhrase, phraseOk, seedOf, lock, unlock, hasVault } from "../lib/vault";
import { api, open, create, send, logoHex } from "../lib/chain";
import { Toaster, sileo } from "sileo";
import { MoodProvider, useMood } from "./mood-recognition";
import model from "./mood-recognition/MoodRecognition.json";

const Ok = () => <BadgeCheck size={16} aria-label="Verified" className="ml-1 inline text-bison" />;
const Loader = () => <div className="loader" role="status" aria-label="Loading">{[0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => <i key={i} style={{ animationDelay: `${(i % 3 + Math.floor(i / 3)) * 0.12}s` }} />)}</div>;

function MoodBadge() {
  const { mood } = useMood();
  return mood ? <span className="bg-zinc-100 px-4 py-3">Mood: {mood}</span> : null;
}

function SendForm({ coins, busy, me, onSend, opts }) {
  const { mood } = useMood();
  const [agreed, setAgreed] = useState(false);
  const [to, setTo] = useState("");
  const own = to.trim().toLowerCase() === me;
  const state = agreed ? 1 : mood === "frustrated" ? 3 : mood === "confused" || mood === "lost" ? 2 : 1;
  return <form data-state={state} onSubmit={onSend}>
    <Pick name="coin" options={opts(Object.keys(coins))} />
    <input name="to" placeholder="bsn1 address" value={to} onChange={e => { setTo(e.target.value); setAgreed(false); }} required />
    {own && <p className="mb-3 text-red-600">You can’t send coins to your own address.</p>}
    <input name="amount" type="number" min="1" step="1" placeholder="Amount" required />
    <button className="btn mb-3 w-full" disabled={!agreed || busy || own}>Send (fee 1 BSN)</button>
    <label className="terms flex gap-2 text-zinc-500"><input type="checkbox" className="!m-0 !w-auto" checked={agreed} onChange={e => setAgreed(e.target.checked)} />I checked the address. Transfers can’t be undone.</label>
    <p className="hint mt-2">Tick the box to unlock Send.</p>
  </form>;
}

const NAV = [["Overview", LayoutGrid], ["Explorer", Globe], ["Wallet", WalletIcon], ["Market", ArrowLeftRight], ["Playground", FlaskConical]];
const short = a => a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a;
const num = n => Number(n).toLocaleString("en-US");

function Row({ icon, title, sub, right, note, green, onClick }) {
  return <div onClick={onClick} onKeyDown={e => e.key === "Enter" && onClick?.()} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} className="cursor-pointer flex items-center gap-3 border-b border-zinc-200 p-4 last:border-0">
    <div className="grid size-11 shrink-0 place-items-center bg-zinc-100 font-display font-bold">{icon}</div>
    <div className="min-w-0 flex-1"><p className="font-semibold">{title}</p><p className="truncate text-sm text-zinc-500">{sub}</p></div>
    <div className="text-right"><p className={`font-display font-semibold ${green ? "text-green-600" : ""}`}>{right}</p><p className="text-sm text-zinc-500">{note}</p></div>
  </div>;
}

function Pick({ name, value, defaultValue, onChange, options }) {
  const [open, setOpen] = useState(false);
  const [inner, setInner] = useState(defaultValue);
  const val = value ?? inner ?? options[0]?.value;
  const cur = options.find(o => o.value === val) || options[0];
  return <div className="relative mb-3">
    {name && <input type="hidden" name={name} value={val ?? ""} />}
    <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-2 border border-zinc-300 bg-white p-3 text-left">
      <span className="flex items-center gap-2">{cur?.icon}{cur?.label}</span><span aria-hidden>▾</span></button>
    {open && <>
      <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
      <ul role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto border border-zinc-300 bg-white shadow-lg">
        {options.map(o => <li key={o.value}><button type="button" role="option" aria-selected={o.value === val} className={`flex w-full items-center gap-2 p-3 text-left hover:bg-zinc-100 ${o.value === val ? "bg-zinc-50 font-semibold" : ""}`}
          onClick={() => { setInner(o.value); onChange?.(o.value); setOpen(false); }}>{o.icon}{o.label}</button></li>)}
      </ul></>}
  </div>;
}

function Detail({ data, onClose }) {
  return <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4" onClick={onClose}>
    <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto bg-white p-5" onClick={e => e.stopPropagation()}>
      <div className="mb-3 flex justify-between"><h2 className="flex items-center gap-3 font-display text-xl font-bold">{data.logoUrl && <img src={data.logoUrl} alt="" className="size-10 object-cover" />}{data.title}{data.verified && <Ok />}</h2><button onClick={onClose}>Close</button></div>
      {data.fields.map(([k, v]) => <button key={k} className="block w-full border-t border-zinc-200 py-2 text-left" onClick={() => navigator.clipboard.writeText(String(v)).then(() => sileo.success({ title: `${k} copied` }))}>
        <span className="text-sm text-zinc-500">{k}</span><span className="block break-all">{v}</span></button>)}
    </div>
  </div>;
}

const txDetail = b => {
  const t = b.tx, made = t?.kind === "create";
  return { title: "Transaction", fields: [
    ["Type", t ? (made ? "Create coin" : "Send") : b.from === "genesis" ? "Genesis" : "Faucet claim"],
    ["Hash", b.hash], ["Block", b.height], ["Time", new Date(b.time * 1000).toLocaleString()],
    ...(t ? [["From", b.from], made ? ["Coin name", t.to] : t.kind === "deploy" ? ["Contract size", t.to] : ["To", t.to], [made ? "Supply" : "Amount", `${num(t.amount)} ${t.token}`], ["Fee", t.kind === "deploy" ? "50 BSN" : t.kind === "call" ? "2 BSN" : t.kind === "logo" ? "5 BSN" : made ? "40 BSN" : "1 BSN"], ["Nonce", t.nonce], ["Signature", t.sig]]
      : b.from === "genesis" ? [] : [["To", b.from], ["Amount", "1,000 BSN"]]),
    ["Previous hash", b.prev]] };
};

function Activity({ blocks, me, onPick }) {
  if (!blocks.length) return <p className="box p-4 text-zinc-500">No activity yet.</p>;
  return <div className="box">{blocks.map(b => {
    const t = b.tx, made = t?.kind === "create";
    const got = t ? !made && t.to === me && b.from !== me : b.from !== "genesis";
    const cx = ["deploy", "call", "logo", "addliq", "rmliq", "swap"].includes(t?.kind);
    const title = !t ? (got ? "Faucet claim" : "Genesis") : cx ? ({ deploy: "Deployed contract", call: "Called contract", logo: "Set coin logo", addliq: "Added liquidity", rmliq: "Removed liquidity", swap: "Swap" })[t.kind] : made ? "Created coin" : got ? "Received" : "Sent";
    const amount = !t ? (got ? "+1,000 BSN" : "") : cx ? ({ deploy: "Contract", call: `${t.token}(${t.amount})`, logo: t.token, addliq: `${num(t.amount)} ${t.token}`, rmliq: `${num(t.amount)} shares`, swap: `${num(t.amount)} ${t.token}` })[t.kind] : `${made || got ? "+" : "−"}${num(t.amount)} ${t.token}`;
    const who = t && !made && !cx ? short(got ? b.from : t.to) : `Block ${b.height}`;
    return <Row key={b.height} onClick={() => onPick(txDetail(b))} icon={got || made ? <ArrowDownLeft size={20} /> : <ArrowUpRight size={20} />} title={title} sub={who} right={amount} green={got} note={new Date(b.time * 1000).toLocaleDateString()} />;
  })}</div>;
}

function Head({ title, onAll }) {
  return <div className="mt-8 mb-3 flex justify-between"><h2 className="font-display text-xl font-bold">{title}</h2>{onAll && <button onClick={onAll}>View all →</button>}</div>;
}

function Chart({ pts, unit }) {
  const [h, setH] = useState(null);
  if (pts.length < 2) return <div className="mt-4 grid h-48 place-items-center bg-zinc-50 text-zinc-500">The chart appears after the first trades</div>;
  const W = 600, H = 200, ys = pts.map(q => q[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = (hi - lo || hi * 0.01 || 1) * 0.15, min = lo - pad, max = hi + pad;
  const X = i => (i / (pts.length - 1)) * W, Y = v => H - ((v - min) / (max - min)) * H;
  const line = pts.map((q, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(q[1]).toFixed(1)}`).join(" ");
  const up = ys[ys.length - 1] >= ys[0], col = up ? "#16a34a" : "#dc2626", i = h ?? pts.length - 1;
  return <div className="mt-4">
    <svg viewBox={`0 0 ${W} ${H}`} className="h-52 w-full touch-none" role="img" aria-label="Price chart"
      onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); setH(Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1))))); }} onPointerLeave={() => setH(null)}>
      <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={col} stopOpacity=".25" /><stop offset="1" stopColor={col} stopOpacity="0" /></linearGradient></defs>
      {[0.25, 0.5, 0.75].map(g => <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} stroke="#e4e4e7" strokeDasharray="4 4" />)}
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="url(#fill)" />
      <path d={line} fill="none" stroke={col} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      <line x1={X(i)} x2={X(i)} y1="0" y2={H} stroke="#a1a1aa" />
      <circle cx={X(i)} cy={Y(pts[i][1])} r="5" fill={col} />
    </svg>
    <p className="flex justify-between text-sm text-zinc-500"><span>{new Date(pts[i][0] * 1000).toLocaleString()}</span><span className="font-semibold text-ink">{pts[i][1] >= 1 ? pts[i][1].toLocaleString("en-US", { maximumFractionDigits: 4 }) : pts[i][1].toPrecision(4)} {unit}</span></p>
  </div>;
}

function Gate({ vault, run, onOpen }) {
  const legacy = localStorage.getItem("bsn");
  const [mode, setMode] = useState(vault ? "unlock" : legacy ? "legacy" : "start");
  const [phrase, setPhrase] = useState("");
  const [saved, setSaved] = useState(false);
  const titles = { start: "Set up your wallet", create: "Your recovery phrase", restore: "Restore wallet", unlock: "Unlock wallet", legacy: "Protect your wallet" };
  const submit = e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    run(async () => {
      if (mode === "unlock") return onOpen(await unlock(f.pw));
      if (f.pw.length < 8) throw new Error("Password needs 8 or more characters");
      if (f.pw !== f.pw2) throw new Error("Passwords don’t match");
      let d = { seed: legacy };
      if (mode === "create") d = { mnemonic: phrase, seed: seedOf(phrase) };
      if (mode === "restore") {
        const raw = f.words.trim();
        if (/^[0-9a-f]{64}$/i.test(raw)) d = { seed: raw.toLowerCase() };
        else {
          if (!phraseOk(raw)) throw new Error("That isn’t a valid recovery phrase or secret key");
          const m = cleanPhrase(raw); d = { mnemonic: m, seed: seedOf(m) };
        }
      }
      await lock(d, f.pw); localStorage.removeItem("bsn"); await onOpen(d);
    });
  };
  return <div className="box p-6">
    <h1 className="mb-4 font-display text-2xl font-bold">{titles[mode]}</h1>
    {mode === "start" && <div className="grid gap-3">
      <button className="btn" onClick={() => { setPhrase(newPhrase()); setMode("create"); }}>Create new wallet</button>
      <button className="soft" onClick={() => setMode("restore")}>I have a recovery phrase</button></div>}
    {mode !== "start" && <form onSubmit={submit}>
      {mode === "create" && <>
        <p className="mb-3 text-zinc-600">Write these 12 words down in order. Anyone with them can take your coins, and nobody can recover them for you.</p>
        <div className="mb-3 grid grid-cols-3 gap-2">{phrase.split(" ").map((w, i) => <span key={i} className="bg-zinc-100 p-2">{i + 1}. {w}</span>)}</div>
        <label className="mb-3 flex gap-2"><input type="checkbox" className="!m-0 !w-auto" checked={saved} onChange={e => setSaved(e.target.checked)} />I wrote my recovery phrase down</label></>}
      {mode === "restore" && <textarea name="words" rows={3} required placeholder="12 recovery words, or a 64-character secret key" className="mb-3 w-full border border-zinc-300 p-3" />}
      {mode === "legacy" && <p className="mb-3 text-zinc-600">This browser has an unprotected wallet. Add a password to lock it.</p>}
      <input name="pw" type="password" autoComplete={mode === "unlock" ? "current-password" : "new-password"} placeholder={mode === "unlock" ? "Password" : "New password (8+ characters)"} required />
      {mode !== "unlock" && <input name="pw2" type="password" autoComplete="new-password" placeholder="Repeat password" required />}
      <button className="btn w-full" disabled={mode === "create" && !saved}>{mode === "unlock" ? "Unlock" : mode === "restore" ? "Restore wallet" : mode === "legacy" ? "Protect wallet" : "Create wallet"}</button>
      {mode !== "unlock" && !vault && <button type="button" className="mt-3 underline" onClick={() => setMode(mode === "restore" ? "start" : "restore")}>{mode === "restore" ? "Back" : "Restore with a recovery phrase instead"}</button>}
      {mode === "unlock" && <button type="button" className="mt-3 underline" onClick={() => setMode("restore")}>Restore with recovery phrase instead</button>}
    </form>}
  </div>;
}

export default function Home() {
  const [tab, setTab] = useState("Overview");
  const [wtab, setWtab] = useState("Send");
  const [wallet, setWallet] = useState(null);
  const [data, setData] = useState(null);
  const [vault, setVault] = useState(null);
  const [stats, setStats] = useState(null);
  const [account, setAccount] = useState(null);
  const [found, setFound] = useState(null);
  const [hide, setHide] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState(null);
  const [quote, setQuote] = useState("USDT");
  const [pools, setPools] = useState([]);
  const [tr, setTr] = useState({ asset: "BSN", side: "buy", pay: "USDT", amt: "" });
  const sw = tr.side === "buy" ? { from: tr.pay, to: tr.asset, amt: tr.amt } : { from: tr.asset, to: tr.pay, amt: tr.amt };
  const [ptab, setPtab] = useState("Coin");
  const [contracts, setContracts] = useState([]);

  async function refresh(w = wallet) {
    setStats(await api("stats"));
    setContracts(await api("contracts"));
    setPools(await api("pools"));
    if (w) setAccount(await api("account/" + w.address));
  }
  async function run(fn, done = "") {
    setBusy(true);
    try { await fn(); if (done) sileo.success({ title: done }); } catch (e) { sileo.error({ title: "That didn’t work", description: e.message }); }
    setBusy(false);
  }
  const use = async d => { const w = await open(d.seed); setData(d); setWallet(w); setVault(true); await refresh(w); };
  useEffect(() => { setVault(hasVault()); setQuote(localStorage.getItem("bsn-quote") || "USDT"); run(() => refresh(null)); }, []);

  const submit = (fn, done) => e => {
    e.preventDefault();
    const form = e.currentTarget, f = Object.fromEntries(new FormData(form));
    run(async () => { await fn(f); form.reset(); }, done);
  };
  const go = t => { setTab(t); run(() => refresh()); };
  const copy = (text, done) => run(() => navigator.clipboard.writeText(text), done);
  const ico = k => k === "BSN" ? <img src="/logo.png" alt="" className="size-full object-cover" /> : stats?.tokens[k]?.logo ? <img src={`/api/logo/${k}?v=${stats.tokens[k].logo}`} alt="" className="size-full object-cover" /> : k[0];
  const coin = (k, t = stats?.tokens[k]) => setDetail({ title: k, verified: t?.verified, logoUrl: k === "BSN" ? "/logo.png" : t?.logo ? `/api/logo/${k}?v=${t.logo}` : null, fields: k === "BSN"
    ? [["Name", "BISON"], ["Address", "Native coin (no address)"], ["Creator", "Genesis"], ["Supply", "1,000,000,000"]]
    : [["Name", t?.name], ["Coin address", t?.address], ["Creator", t?.creator], ["Supply", num(t?.supply ?? 0)], ["Verified", t?.verified ? "Yes, issued by the verified BISON address" : "No"]] });
  const coins = { BSN: 0, ...account?.balances };
  const history = account?.history || [];
  const gate = vault === null ? null : <Gate vault={vault} run={run} onOpen={use} />;
  const blocks = list => <div className="box">{(list || []).map(b => <Row key={b.height} onClick={() => setDetail(txDetail(b))} icon="#" title={`Block ${b.height}`} sub={b.hash} right={b.tx ? b.tx.token : ""} note={new Date(b.time * 1000).toLocaleTimeString()} />)}</div>;
  const all = ["BSN", ...Object.keys(stats?.tokens || {})];
  const pool = pools.find(q => q.key === [sw.from, sw.to].sort().join("/"));
  const amtIn = Number(sw.amt);
  let est = null;
  if (pool && amtIn > 0) { const [i, o] = sw.from === pool.a ? [pool.ra, pool.rb] : [pool.rb, pool.ra]; est = Math.floor(amtIn * 997 * o / (i * 1000 + amtIn * 997)); }
  const px = (s, q) => {
    if (s === q) return 1;
    const pl = pools.find(x => x.key === [s, q].sort().join("/"));
    if (pl && pl.ra && pl.rb) return s === pl.a ? pl.rb / pl.ra : pl.ra / pl.rb;
    if (q !== "USDT") { const a = px(s, "USDT"), b = px(q, "USDT"); return a && b ? a / b : null; }
    return null;
  };
  const fp = n => n == null ? "–" : n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 4 }) : n.toPrecision(4);
  const tag = k => <span className="inline-flex items-center gap-2"><span className="grid size-7 place-items-center overflow-hidden bg-zinc-100 text-xs font-bold">{ico(k)}</span>{k}{stats?.tokens[k]?.verified && <Ok />}</span>;
  const pts = pool ? (pool.hist || []).map(([t, v]) => [t, tr.asset === pool.a ? v : 1 / v]) : [];
  const change = pts.length > 1 ? (pts[pts.length - 1][1] / pts[0][1] - 1) * 100 : null;
  const worth = Object.entries(coins).reduce((s, [k, v]) => s + v * (px(k, quote) || 0), 0);
  const traded = [...new Set(pools.flatMap(x => [x.a, x.b]))];
  const coinOpts = keys => keys.map(k => ({ value: k, label: <>{k}{stats?.tokens[k]?.verified && <Ok />}</>, icon: <span className="grid size-6 place-items-center overflow-hidden bg-zinc-100 text-xs font-bold">{ico(k)}</span> }));
  const quoteToggle = <div role="group" aria-label="Show prices in" className="inline-flex bg-zinc-100 p-1 text-sm">
    <span className="px-2 py-1 text-zinc-500">Prices in</span>
    {["USDC", "USDT"].map(q => <button key={q} onClick={() => { setQuote(q); localStorage.setItem("bsn-quote", q); }} className={`px-3 py-1 ${quote === q ? "bg-white font-semibold shadow" : ""}`}>{q}</button>)}
  </div>;
  const pick = k => setTr({ ...tr, asset: k, pay: k === tr.pay ? (k === "USDT" ? "USDC" : "USDT") : tr.pay, amt: "" });
  const buy = tr.side === "buy";
  const created = Object.keys(stats?.tokens || {}).length;

  return <MoodProvider model={model}><Toaster position="bottom-center" />{detail && <Detail data={detail} onClose={() => setDetail(null)} />}
    {busy && <div className="fixed inset-0 z-50 grid place-items-center bg-white/30 backdrop-blur-md"><Loader /></div>}
    <div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
      <aside className="border-b border-zinc-200 p-3 md:border-r md:border-b-0 md:p-5">
        <div className="flex items-center gap-3 font-display text-2xl font-bold"><img src="/logo.png" alt="" className="size-10" />BISON</div>
        <nav className="mt-3 flex gap-1 overflow-x-auto md:mt-8 md:flex-col">{NAV.map(([t, Icon]) =>
          <button key={t} onClick={() => go(t)} className={`flex shrink-0 items-center gap-3 px-4 py-3 ${t === tab ? "bg-zinc-100 font-semibold" : "text-zinc-600"}`}><Icon size={20} />{t}</button>)}</nav>
      </aside>
      <main className="flex w-full max-w-3xl flex-col p-4 md:p-8">
        <div className="mb-6 flex justify-between gap-2 text-sm font-semibold">
          <span className="bg-zinc-100 px-4 py-3"><span className="text-green-600">●</span> Testnet</span>
          <MoodBadge />
          {wallet && <button className="bg-zinc-100 px-4 py-3" onClick={() => copy(wallet.address, "Address copied")}>{short(wallet.address)}</button>}
        </div>
        <div className="flex-1">

        {tab === "Overview" && <>
          <div className="box grid grid-cols-3 divide-x divide-zinc-200">{[["Block height", stats?.height ?? "–"], ["Coins created", created], ["Faucet pool", num(stats?.pool ?? 0)]].map(([k, v]) =>
            <div key={k} className="p-4"><p className="text-sm text-zinc-500">{k}</p><p className="font-display text-2xl font-bold">{v}</p></div>)}</div>
          <Head title="Latest transactions" onAll={() => go("Explorer")} />{blocks(stats?.blocks.slice(0, 5))}
        </>}

        {tab === "Explorer" && <>
          <form onSubmit={e => { e.preventDefault(); const q = new FormData(e.currentTarget).get("q").trim();
            const hit = Object.entries(stats?.tokens || {}).find(([k, t]) => t.address === q || k === q.toUpperCase());
            if (hit) return coin(hit[0]);
            run(async () => setFound({ q, ...await api("account/" + encodeURIComponent(q.toLowerCase())) })); }}>
            <input name="q" placeholder="Wallet address, coin address or symbol" required /><button className="btn">Search</button></form>
          {found && <>
            <div className="box mt-4 p-5">
              <p className="text-sm text-zinc-500">Wallet</p>
              <button className="text-left font-display text-lg break-all" onClick={() => copy(found.q, "Address copied")}>{found.q}</button>
              <div className="mt-4 grid grid-cols-2 gap-3">{Object.entries(found.balances || { BSN: 0 }).map(([k, v]) => <div key={k} className="bg-zinc-100 p-3"><p className="text-sm text-zinc-500">{k}</p><p className="font-display text-xl font-bold">{num(v)}</p></div>)}</div>
              <p className="mt-3 text-sm text-zinc-500">{found.nonce} sent transactions</p>
            </div>
            <Head title="Transactions" /><Activity onPick={setDetail} blocks={found.history} me={found.q} />
          </>}
          <Head title="Latest blocks" />{blocks(stats?.blocks)}
        </>}

        {tab === "Wallet" && (!wallet ? gate : <>
          <div className="box p-6">
            <button className="flex items-center gap-2 text-zinc-500" onClick={() => setHide(!hide)}>Total balance {hide ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            <p className="my-3 font-display text-5xl font-bold break-all">{hide ? "••••••" : num(coins.BSN)} <span className="text-2xl">BSN</span></p>
            <p className="mb-3 text-zinc-500">Total worth ≈ {hide ? "••••" : fp(worth)} {quote}</p><div className="mb-3">{quoteToggle}</div>
            <button className="soft" disabled={busy} onClick={() => run(async () => { await api("faucet/" + wallet.address, { method: "POST" }); await refresh(); }, "1,000 BSN received")}>Claim faucet</button>
          </div>
          <div className="box mt-4">{Object.entries(coins).map(([k, v]) => <Row key={k} onClick={() => coin(k)} icon={ico(k)} title={<>{k}{stats?.tokens[k]?.verified && <Ok />}</>} sub={stats?.tokens[k]?.name || "BISON"} right={hide ? "••••" : `${num(v)} ${k}`} note={hide ? "" : px(k, quote) == null ? "No price" : `≈ ${fp(v * px(k, quote))} ${quote}`} />)}</div>
          <div className="mt-6 flex gap-1 overflow-x-auto">{["Send", "Receive", "History", "Backup"].map(t => <button key={t} onClick={() => setWtab(t)} className={`px-4 py-3 ${t === wtab ? "bg-zinc-100 font-semibold" : "text-zinc-600"}`}>{t}</button>)}</div>
          <div className="mt-4">
            {wtab === "Send" && <SendForm opts={coinOpts} coins={coins} busy={busy} me={wallet.address} onSend={submit(async f => {
              const to = f.to.trim().toLowerCase();
              if (to === wallet.address) throw new Error("You can’t send coins to your own address");
              await send(wallet, "send", to, f.coin, Number(f.amount)); await refresh(); setWtab("History");
            }, "Sent")} />}
            {wtab === "Receive" && <div className="box p-6"><p className="mb-4 font-display text-lg break-all">{wallet.address}</p><button className="btn" onClick={() => copy(wallet.address, "Address copied")}>Copy address</button></div>}
            {wtab === "History" && <Activity onPick={setDetail} blocks={history} me={wallet.address} />}
            {wtab === "Backup" && <div className="box grid gap-3 p-6">
              {data?.mnemonic ? <><button className="soft" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"} recovery phrase</button>
                {show && <div className="grid grid-cols-3 gap-2">{data.mnemonic.split(" ").map((w, i) => <span key={i} className="bg-zinc-100 p-2">{i + 1}. {w}</span>)}</div>}</>
                : <p className="text-zinc-600">This older wallet has no recovery phrase. Send your coins to a new wallet to get one.</p>}
              <button className="soft" onClick={() => { setWallet(null); setData(null); setAccount(null); setShow(false); }}>Lock wallet</button>
              <button className="soft" onClick={() => { if (confirm("Remove this wallet from this browser? You will need your recovery phrase to restore it.")) { localStorage.removeItem("bsn-vault"); localStorage.removeItem("bsn"); setWallet(null); setData(null); setAccount(null); setVault(false); sileo.success({ title: "Wallet removed" }); } }}>Remove wallet</button>
            </div>}
          </div>
        </>)}

        {tab === "Market" && <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h1 className="font-display text-2xl font-bold">Market</h1>{quoteToggle}</div>
          <div className="mb-4 flex gap-2 overflow-x-auto">{[...new Set(["BSN", ...traded])].map(k => <button key={k} onClick={() => pick(k)} className={`shrink-0 border px-3 py-2 ${k === tr.asset ? "border-bison bg-zinc-100" : "border-zinc-300"}`}>{tag(k)}</button>)}</div>
          <div className="box p-5">
            <p className="text-zinc-500">{tr.asset} price</p>
            <p className="font-display text-4xl font-bold">{fp(px(tr.asset, quote))} <span className="text-lg">{quote}</span></p>
            {change !== null && <p className={change >= 0 ? "text-green-600" : "text-red-600"}>{change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(2)}% since the first trade</p>}
            <Chart pts={pts} unit={tr.pay} />
          </div>

          <div className="box mt-4 p-5">
            {!wallet ? gate : <>
              <div className="mb-4 grid grid-cols-2 gap-2">
                <button onClick={() => setTr({ ...tr, side: "buy", amt: "" })} className={`py-3 font-semibold ${buy ? "bg-green-600 text-white" : "bg-zinc-100"}`}>Buy</button>
                <button onClick={() => setTr({ ...tr, side: "sell", amt: "" })} className={`py-3 font-semibold ${!buy ? "bg-red-600 text-white" : "bg-zinc-100"}`}>Sell</button>
              </div>
              <label className="text-sm text-zinc-500">{buy ? "Pay with" : "Receive in"}</label>
              <Pick value={tr.pay} onChange={v => setTr({ ...tr, pay: v, amt: "" })} options={coinOpts(all.filter(k => k !== tr.asset))} />
              <label className="text-sm text-zinc-500">{buy ? `Amount to pay · Balance ${num(coins[tr.pay] || 0)} ${tr.pay}` : `Amount to sell · Balance ${num(coins[tr.asset] || 0)} ${tr.asset}`}</label>
              <input type="number" min="1" step="1" placeholder="0" value={tr.amt} onChange={e => setTr({ ...tr, amt: e.target.value })} />
              <button className="mb-3 underline" onClick={() => setTr({ ...tr, amt: String(coins[sw.from] || 0) })}>Max</button>
              <div className="mb-3 bg-zinc-50 p-4">
                <p className="text-sm text-zinc-500">You {buy ? "receive" : "get"}</p>
                <p className="font-display text-2xl font-bold">{est !== null ? `≈ ${num(est)} ${sw.to}` : "–"}</p>
                {est !== null && <p className="text-sm text-zinc-500">Worth about {fp(est * (px(sw.to, quote) || 0))} {quote} · 0.3% fee · 1% slippage limit</p>}
              </div>
              {sw.amt && !pool && <p className="mb-3 text-red-600">No market for {tr.asset} and {tr.pay} yet.</p>}
              <button className={`w-full px-4 py-3 font-semibold text-white disabled:opacity-50 ${buy ? "bg-green-600" : "bg-red-600"}`} disabled={busy || !est} onClick={() => run(async () => { await send(wallet, "swap", `${sw.to}:${Math.floor(est * 0.99)}`, sw.from, amtIn); await refresh(); setTr({ ...tr, amt: "" }); }, buy ? "Purchase complete" : "Sale complete")}>{buy ? "Buy" : "Sell"} {tr.asset} (fee 1 BSN)</button>
            </>}
          </div>

          <Head title="Markets" />
          {traded.length ? <div className="box">{traded.map(k => <Row key={k} onClick={() => pick(k)} icon={ico(k)} title={<>{k}{stats?.tokens[k]?.verified && <Ok />}</>} sub={stats?.tokens[k]?.name || "BISON"} right={`${fp(px(k, quote))} ${quote}`} note={`Liquidity ${fp(pools.filter(x => x.a === k || x.b === k).reduce((s, x) => s + 2 * (k === x.a ? x.ra : x.rb) * (px(k, quote) || 0), 0))} ${quote}`} />)}</div> : <p>No markets yet. Add the first liquidity below.</p>}

          {wallet && <>
            <Head title="Add liquidity" />
            <form onSubmit={submit(async f => { await send(wallet, "addliq", `${f.b}:${Number(f.y)}`, f.a, Number(f.x)); await refresh(); }, "Liquidity added")}>
              <div className="grid grid-cols-2 gap-3">
                <Pick name="a" defaultValue="USDC" options={coinOpts(all)} />
                <Pick name="b" defaultValue="USDT" options={coinOpts(all)} />
              </div>
              <div className="grid grid-cols-2 gap-3"><input name="x" type="number" min="1" step="1" placeholder="Amount of first coin" required /><input name="y" type="number" min="1" step="1" placeholder="Amount of second coin" required /></div>
              <p className="mb-3 text-sm text-zinc-500">Every pool includes USDT. The first deposit sets the price, and later deposits are matched to the pool ratio.</p>
              <button className="btn w-full" disabled={busy}>Add liquidity (fee 1 BSN)</button></form>
            {pools.filter(x => x.lp[wallet.address]).map(x => { const sh = x.lp[wallet.address] / x.total; return <div key={x.key} className="box mt-3 flex items-center justify-between gap-3 p-4">
              <span>{x.a} / {x.b}<br /><span className="text-sm text-zinc-500">{(100 * sh).toFixed(2)}% of pool · ≈ {fp(sh * (x.ra * (px(x.a, quote) || 0) + x.rb * (px(x.b, quote) || 0)))} {quote}</span></span>
              <button className="soft" disabled={busy} onClick={() => run(async () => { await send(wallet, "rmliq", x.b, x.a, x.lp[wallet.address]); await refresh(); }, "Liquidity removed")}>Remove all</button></div>; })}
          </>}
        </>}

        {tab === "Playground" && (!wallet ? gate : <>
          <div className="mb-4 flex gap-1">{["Coin", "Contracts"].map(t => <button key={t} onClick={() => setPtab(t)} className={`px-4 py-3 ${t === ptab ? "bg-zinc-100 font-semibold" : "text-zinc-600"}`}>{t}</button>)}</div>
          {ptab === "Coin" && <><p className="mb-4 text-zinc-600">Create your own coin on BISON. It costs 40 BSN and the whole supply goes to your wallet.</p>
          <form onSubmit={submit(async f => { const sym = f.symbol.trim().toUpperCase();
            await send(wallet, "create", f.name.trim(), sym, Number(f.supply));
            if (f.logo?.size) await send(wallet, "logo", await logoHex(f.logo), sym, 1);
            await refresh(); }, "Coin created")}>
            <input name="name" placeholder="Name" required /><input name="symbol" placeholder="Symbol, 2–8 characters" required /><input name="supply" type="number" min="1" step="1" placeholder="Total supply" required />
            <label className="mb-1 block text-sm text-zinc-500">Logo (optional, +5 BSN)</label><input name="logo" type="file" accept="image/*" />
            <button className="btn w-full" disabled={busy}>Create coin (40 BSN)</button></form>
            {Object.entries(stats?.tokens || {}).some(([, t]) => t.creator === wallet.address) && <>
              <Head title="Change a coin logo" />
              <form onSubmit={submit(async f => { await send(wallet, "logo", await logoHex(f.logo), f.coin, 1); await refresh(); }, "Logo updated")}>
                <Pick name="coin" options={coinOpts(Object.entries(stats.tokens).filter(([, t]) => t.creator === wallet.address).map(([k]) => k))} />
                <input name="logo" type="file" accept="image/*" required /><button className="soft w-full" disabled={busy}>Set logo (5 BSN)</button></form></>}
        </>}
          {ptab === "Contracts" && <>
            <p className="mb-4 text-zinc-600">Upload a compiled .wasm contract. Deploying costs 50 BSN and each call 2 BSN. Contracts can import <b>bsn.get</b>, <b>bsn.set</b> and <b>bsn.caller</b>, and each function takes one number and returns one number. <a className="underline" href="/counter.wasm" download>Download an example</a></p>
            <form onSubmit={submit(async f => {
              if (!f.file?.size) throw new Error("Choose a .wasm file");
              const hex = [...new Uint8Array(await f.file.arrayBuffer())].map(x => x.toString(16).padStart(2, "0")).join("");
              await send(wallet, "deploy", hex, "WASM", 1); await refresh();
            }, "Contract deployed")}><input name="file" type="file" accept=".wasm" required /><button className="btn w-full" disabled={busy}>Deploy contract (50 BSN)</button></form>
            <Head title="Contracts" />
            {contracts.length ? <div className="box">{contracts.map(c => <Row key={c.address} onClick={() => setDetail({ title: "Contract", fields: [["Address", c.address], ["Creator", c.creator], ["Size", `${c.size} bytes`], ["Storage", JSON.stringify(c.state)]] })} icon="W" title={short(c.address)} sub={c.creator} />)}</div> : <p>No contracts yet.</p>}
            {contracts.length > 0 && <><Head title="Call a contract" /><form>
              <Pick name="addr" options={contracts.map(c => ({ value: c.address, label: short(c.address), icon: <span className="grid size-6 place-items-center bg-zinc-100 text-xs font-bold">W</span> }))} />
              <input name="fn" placeholder="Function name, e.g. inc" required /><input name="arg" type="number" step="1" placeholder="Number" required />
              <div className="grid grid-cols-2 gap-3">
                {[["Call (2 BSN)", true], ["Read (free)", false]].map(([label, write]) => <button key={label} type="button" className={write ? "btn" : "soft"} disabled={busy} onClick={e => {
                  const f = Object.fromEntries(new FormData(e.currentTarget.form));
                  run(async () => {
                    if (write) { await send(wallet, "call", f.addr, f.fn.trim(), Number(f.arg)); await refresh(); }
                    else sileo.success({ title: `Result: ${(await api(`view/${f.addr}/${encodeURIComponent(f.fn.trim())}/${f.arg}`)).result}` });
                  }, write ? "Contract called" : "");
                }}>{label}</button>)}
              </div></form></>}
          </>}
        </>)}
        </div>
        <footer className="mt-12 flex items-center justify-center gap-2 border-t border-zinc-200 pt-4 text-sm text-zinc-500"><span>Built by</span><img src="/builder.webp" alt="The builder of BISON" className="h-9" /></footer>
      </main>
    </div>
  </MoodProvider>;
}

"use client";
import { useEffect, useState } from "react";
import { LayoutGrid, Send, Download, CirclePlus, Globe, Clock, Settings, Eye, EyeOff, ArrowUpRight, ArrowDownLeft } from "lucide-react";
import { api, open, create, send } from "../lib/chain";
import { Toaster, sileo } from "sileo";
import { MoodProvider, useMood } from "./mood-recognition";
import model from "./mood-recognition/MoodRecognition.json";

const Loader = () => <div className="loader" role="status" aria-label="Loading">{[0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => <i key={i} style={{ animationDelay: `${(i % 3 + Math.floor(i / 3)) * 0.12}s` }} />)}</div>;

function MoodBadge() {
  const { mood } = useMood();
  return mood ? <span className="bg-zinc-100 px-4 py-3">Mood: {mood}</span> : null;
}

function SendForm({ coins, busy, me, onSend }) {
  const { mood } = useMood();
  const [agreed, setAgreed] = useState(false);
  const [to, setTo] = useState("");
  const own = to.trim().toLowerCase() === me;
  const state = agreed ? 1 : mood === "frustrated" ? 3 : mood === "confused" || mood === "lost" ? 2 : 1;
  return <form data-state={state} onSubmit={onSend}>
    <select name="coin">{Object.keys(coins).map(k => <option key={k}>{k}</option>)}</select>
    <input name="to" placeholder="bsn1 address" value={to} onChange={e => { setTo(e.target.value); setAgreed(false); }} required />
    {own && <p className="mb-3 text-red-600">You can’t send coins to your own address.</p>}
    <input name="amount" type="number" min="1" step="1" placeholder="Amount" required />
    <button className="btn mb-3 w-full" disabled={!agreed || busy || own}>Send (fee 1 BSN)</button>
    <label className="terms flex gap-2 text-zinc-500"><input type="checkbox" className="!m-0 !w-auto" checked={agreed} onChange={e => setAgreed(e.target.checked)} />I checked the address. Transfers can’t be undone.</label>
    <p className="hint mt-2">Tick the box to unlock Send.</p>
  </form>;
}

const NAV = [["Overview", LayoutGrid], ["Send", Send], ["Receive", Download], ["Create coin", CirclePlus], ["Explorer", Globe], ["Activity", Clock], ["Settings", Settings]];
const short = a => a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a;
const num = n => Number(n).toLocaleString("en-US");

function Row({ icon, title, sub, right, note, green, onClick }) {
  return <div onClick={onClick} onKeyDown={e => e.key === "Enter" && onClick?.()} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} className="cursor-pointer flex items-center gap-3 border-b border-zinc-200 p-4 last:border-0">
    <div className="grid size-11 shrink-0 place-items-center bg-zinc-100 font-display font-bold">{icon}</div>
    <div className="min-w-0 flex-1"><p className="font-semibold">{title}</p><p className="truncate text-sm text-zinc-500">{sub}</p></div>
    <div className="text-right"><p className={`font-display font-semibold ${green ? "text-green-600" : ""}`}>{right}</p><p className="text-sm text-zinc-500">{note}</p></div>
  </div>;
}

function Detail({ data, onClose }) {
  return <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4" onClick={onClose}>
    <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto bg-white p-5" onClick={e => e.stopPropagation()}>
      <div className="mb-3 flex justify-between"><h2 className="font-display text-xl font-bold">{data.title}</h2><button onClick={onClose}>Close</button></div>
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
    ...(t ? [["From", b.from], made ? ["Coin name", t.to] : ["To", t.to], [made ? "Supply" : "Amount", `${num(t.amount)} ${t.token}`], ["Fee", made ? "100 BSN" : "1 BSN"], ["Nonce", t.nonce], ["Signature", t.sig]]
      : b.from === "genesis" ? [] : [["To", b.from], ["Amount", "1,000 BSN"]]),
    ["Previous hash", b.prev]] };
};

function Activity({ blocks, me, onPick }) {
  if (!blocks.length) return <p className="box p-4 text-zinc-500">No activity yet.</p>;
  return <div className="box">{blocks.map(b => {
    const t = b.tx, made = t?.kind === "create";
    const got = t ? !made && t.to === me && b.from !== me : b.from !== "genesis";
    const title = !t ? (got ? "Faucet claim" : "Genesis") : made ? "Created coin" : got ? "Received" : "Sent";
    const amount = !t ? (got ? "+1,000 BSN" : "") : `${made || got ? "+" : "−"}${num(t.amount)} ${t.token}`;
    const who = t && !made ? short(got ? b.from : t.to) : `Block ${b.height}`;
    return <Row key={b.height} onClick={() => onPick(txDetail(b))} icon={got || made ? <ArrowDownLeft size={20} /> : <ArrowUpRight size={20} />} title={title} sub={who} right={amount} green={got} note={new Date(b.time * 1000).toLocaleDateString()} />;
  })}</div>;
}

function Head({ title, onAll }) {
  return <div className="mt-8 mb-3 flex justify-between"><h2 className="font-display text-xl font-bold">{title}</h2>{onAll && <button onClick={onAll}>View all →</button>}</div>;
}

export default function Home() {
  const [tab, setTab] = useState("Overview");
  const [wallet, setWallet] = useState(null);
  const [stats, setStats] = useState(null);
  const [account, setAccount] = useState(null);
  const [found, setFound] = useState(null);
  const [hide, setHide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState(null);

  async function refresh(w = wallet) {
    setStats(await api("stats"));
    if (w) setAccount(await api("account/" + w.address));
  }
  async function run(fn, done = "") {
    setBusy(true);
    try { await fn(); if (done) sileo.success({ title: done }); } catch (e) { sileo.error({ title: "That didn’t work", description: e.message }); }
    setBusy(false);
  }
  const use = async w => { setWallet(w); await refresh(w); };
  useEffect(() => { run(async () => {
    const seed = localStorage.getItem("bsn");
    if (seed) await use(await open(seed)); else await refresh(null);
  }); }, []);

  const submit = (fn, done) => e => {
    e.preventDefault();
    const form = e.currentTarget, f = Object.fromEntries(new FormData(form));
    run(async () => { await fn(f); form.reset(); }, done);
  };
  const go = t => { setTab(t); run(() => refresh()); };
  const copy = (text, done) => run(() => navigator.clipboard.writeText(text), done);
  const coins = { BSN: 0, ...account?.balances };
  const history = account?.history || [];
  const locked = !wallet && !["Explorer"].includes(tab);
  const coin = (k, t = stats?.tokens[k]) => setDetail({ title: k, fields: k === "BSN"
    ? [["Name", "BISON"], ["Address", "Native coin (no address)"], ["Creator", "Genesis"], ["Supply", "1,000,000,000"]]
    : [["Name", t?.name], ["Coin address", t?.address], ["Creator", t?.creator], ["Supply", num(t?.supply ?? 0)]] });
  const tokens = <div className="box">{Object.entries(coins).map(([k, v]) =>
    <Row key={k} onClick={() => coin(k)} icon={k === "BSN" ? <img src="/logo.png" alt="" /> : k[0]} title={k} sub={k === "BSN" ? "BISON" : stats?.tokens[k]?.name} right={hide ? "••••" : `${num(v)} ${k}`} />)}</div>;

  return <MoodProvider model={model}><Toaster position="bottom-center" />{detail && <Detail data={detail} onClose={() => setDetail(null)} />}<div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
    <aside className="border-b border-zinc-200 p-3 md:border-r md:border-b-0 md:p-5">
      <div className="flex items-center gap-3 font-display text-2xl font-bold"><img src="/logo.png" alt="" className="size-10" />BISON</div>
      <nav className="mt-3 flex gap-1 overflow-x-auto md:mt-8 md:flex-col">{NAV.map(([t, Icon]) =>
        <button key={t} onClick={() => go(t)} className={`flex shrink-0 items-center gap-3 px-4 py-3 ${t === tab ? "bg-zinc-100 font-semibold" : "text-zinc-600"}`}><Icon size={20} />{t}</button>)}</nav>
    </aside>
    <main className="w-full max-w-3xl p-4 md:p-8">
      <div className="mb-6 flex justify-between gap-2 text-sm font-semibold">
        <span className="bg-zinc-100 px-4 py-3"><span className="text-green-600">●</span> Testnet</span>
        <MoodBadge />
        {wallet && <button className="bg-zinc-100 px-4 py-3" onClick={() => copy(wallet.address, "Address copied")}>{short(wallet.address)}</button>}
      </div>
      {busy && <div className="fixed inset-0 z-50 grid place-items-center bg-white/30 backdrop-blur-md"><Loader /></div>}

      {locked && <div className="box p-6">
        <h1 className="mb-4 font-display text-2xl font-bold">Set up your wallet</h1>
        <button className="btn mb-4" disabled={busy} onClick={() => run(async () => use(await create()), "Wallet created. Back up your key in Settings.")}>Create wallet</button>
        <form onSubmit={submit(async f => use(await open(f.key.trim())))}><input name="key" type="password" placeholder="Secret key" required /><button className="soft">Restore wallet</button></form>
      </div>}

      {!locked && tab === "Overview" && <>
        <div className="box p-6">
          <button className="flex items-center gap-2 text-zinc-500" onClick={() => setHide(!hide)}>Total balance {hide ? <EyeOff size={18} /> : <Eye size={18} />}</button>
          <p className="my-3 font-display text-5xl font-bold break-all">{hide ? "••••••" : num(coins.BSN)} <span className="text-2xl">BSN</span></p>
          <div className="grid grid-cols-3 gap-3">
            <button className="btn" onClick={() => go("Send")}>Send</button>
            <button className="soft" onClick={() => go("Receive")}>Receive</button>
            <button className="soft" disabled={busy} onClick={() => run(async () => { await api("faucet/" + wallet.address, { method: "POST" }); await refresh(); }, "1,000 BSN received")}>Faucet</button>
          </div>
        </div>
        <div className="box mt-6 grid grid-cols-3 divide-x divide-zinc-200">{[["Coins", Object.keys(coins).length], ["Block height", stats?.height ?? "–"], ["Activity", history.length >= 20 ? "20+" : history.length]].map(([k, v]) =>
          <div key={k} className="p-4"><p className="text-sm text-zinc-500">{k}</p><p className="font-display text-2xl font-bold">{v}</p></div>)}</div>
        <Head title="Tokens" />{tokens}
        <Head title="Recent activity" onAll={() => go("Activity")} /><Activity onPick={setDetail} blocks={history.slice(0, 3)} me={wallet.address} />
      </>}

      {!locked && tab === "Send" && <SendForm coins={coins} busy={busy} me={wallet.address} onSend={submit(async f => {
        const to = f.to.trim().toLowerCase();
        if (to === wallet.address) throw new Error("You can’t send coins to your own address");
        await send(wallet, "send", to, f.coin, Number(f.amount)); await refresh(); setTab("Activity");
      }, "Sent")} />}

      {!locked && tab === "Receive" && <div className="box p-6"><p className="mb-4 font-display text-lg break-all">{wallet.address}</p><button className="btn" onClick={() => copy(wallet.address, "Address copied")}>Copy address</button></div>}

      {!locked && tab === "Create coin" && <form onSubmit={submit(async f => { await send(wallet, "create", f.name.trim(), f.symbol.trim().toUpperCase(), Number(f.supply)); await refresh(); }, "Coin created")}>
        <input name="name" placeholder="Name" required /><input name="symbol" placeholder="Symbol, 2–8 characters" required /><input name="supply" type="number" min="1" step="1" placeholder="Total supply" required />
        <button className="btn w-full" disabled={busy}>Create coin (100 BSN)</button></form>}

      {tab === "Explorer" && <>
        <form onSubmit={e => { e.preventDefault(); const q = new FormData(e.currentTarget).get("q").trim(); const hit = Object.entries(stats?.tokens || {}).find(([k, t]) => t.address === q || k === q.toUpperCase());
          if (hit) return coin(hit[0]);
          run(async () => setFound({ q, ...await api("account/" + encodeURIComponent(q)) })); }}>
          <input name="q" placeholder="Wallet address, coin address or symbol" required /><button className="btn">Search</button></form>
        {found && <><Head title={short(found.q)} /><p className="mb-3">{Object.entries(found.balances || {}).map(([k, v]) => `${num(v)} ${k}`).join(", ") || "Empty wallet"}</p><Activity onPick={setDetail} blocks={found.history} me={found.q} /></>}
        <Head title="Coins" />
        <div className="box">{["BSN", ...Object.keys(stats?.tokens || {})].map(k => <Row key={k} onClick={() => coin(k)} icon={k[0]} title={k} sub={k === "BSN" ? "BISON" : stats.tokens[k].address} />)}</div>
        <Head title="Latest blocks" />
        <div className="box">{stats?.blocks.map(b => <Row key={b.height} onClick={() => setDetail(txDetail(b))} icon="#" title={`Block ${b.height}`} sub={b.hash} right={b.tx ? b.tx.token : ""} note={new Date(b.time * 1000).toLocaleTimeString()} />)}</div>
      </>}

      {!locked && tab === "Activity" && <Activity onPick={setDetail} blocks={history} me={wallet.address} />}

      {!locked && tab === "Settings" && <div className="box grid gap-3 p-6">
        <button className="btn" onClick={() => copy(localStorage.getItem("bsn"), "Secret key copied. Keep it private.")}>Back up secret key</button>
        <button className="soft" onClick={() => { localStorage.removeItem("bsn"); setWallet(null); setAccount(null); sileo.success({ title: "Wallet removed from this browser" }); }}>Remove wallet</button>
        <p className="text-sm text-zinc-500">Back up your key first. Without it a removed wallet cannot be restored.</p></div>}
    </main>
  </div></MoodProvider>;
}

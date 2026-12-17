"use client";
import { useEffect, useState } from "react";
import { api, open, create, send } from "../lib/chain";

function Block({ b }) {
  const t = b.tx;
  return <div className="row">
    <b>Block {b.height}</b> · {new Date(b.time * 1000).toLocaleString()}
    <p>{t ? (t.kind === "create" ? `Created ${t.amount} ${t.token}` : `Sent ${t.amount} ${t.token} to ${t.to}`) : b.from === "genesis" ? "Genesis" : "Faucet claim"}</p>
    <p className="text-zinc-500">from {b.from}<br />hash {b.hash}</p>
  </div>;
}

export default function Home() {
  const [tab, setTab] = useState("Explorer");
  const [wallet, setWallet] = useState(null);
  const [stats, setStats] = useState(null);
  const [account, setAccount] = useState(null);
  const [found, setFound] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh(w = wallet) {
    setStats(await api("stats"));
    if (w) setAccount(await api("account/" + w.address));
  }
  async function run(fn, done = "") {
    setBusy(true); setMsg("");
    try { await fn(); setMsg(done); } catch (e) { setMsg(e.message); }
    setBusy(false);
  }
  const use = async w => { setWallet(w); await refresh(w); };
  useEffect(() => { run(async () => {
    const seed = localStorage.getItem("bsn");
    if (seed) await use(await open(seed)); else await refresh(null);
  }); }, []);

  const submit = (fn, done) => e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    run(() => fn(f), done);
  };
  const coins = { BSN: 0, ...account?.balances };

  return <div className="mx-auto max-w-5xl p-3 md:grid md:grid-cols-[200px_1fr] md:gap-4">
    <header className="col-span-2 flex items-center gap-3 py-2 text-lg">
      <img src="/logo.png" alt="" className="w-10 rounded-lg" />BISON <span className="text-zinc-500 text-sm">testnet</span>
    </header>
    <nav className="flex gap-1 md:flex-col md:self-start">
      {["Explorer", "Wallet", "Create coin"].map(t =>
        <button key={t} onClick={() => { setTab(t); run(() => refresh()); }} className={`rounded-lg px-3 py-2 text-left ${t === tab ? "bg-zinc-200" : ""}`}>{t}</button>)}
    </nav>
    <main className="mt-3 rounded-2xl border border-zinc-200 bg-white p-4 md:mt-0">
      <p role="status" className="text-deep">{busy ? "Working…" : msg}</p>

      {tab === "Explorer" && stats && <>
        <p className="mb-3">Height {stats.height} · Faucet pool {stats.pool} BSN</p>
        <form onSubmit={submit(async f => setFound(await api("account/" + encodeURIComponent(f.q.trim()))))}>
          <input name="q" placeholder="Search a bsn1 address" /><button className="btn">Search</button>
        </form>
        {found && <><div className="row">{Object.entries(found.balances || {}).map(([k, v]) => `${v} ${k}`).join(", ") || "Empty wallet"}</div>{found.history.map(b => <Block key={b.height} b={b} />)}</>}
        <h2 className="mt-4 text-lg">Coins</h2>
        {Object.entries(stats.tokens).map(([k, t]) => <div key={k} className="row"><b>{k}</b> {t.name} · supply {t.supply}</div>)}
        {!Object.keys(stats.tokens).length && <p>No coins yet. Create the first one.</p>}
        <h2 className="mt-4 text-lg">Latest blocks</h2>
        {stats.blocks.map(b => <Block key={b.height} b={b} />)}
      </>}

      {tab !== "Explorer" && !wallet && <>
        <button className="btn mb-4" disabled={busy} onClick={() => run(async () => use(await create()), "Wallet created. Back up your key.")}>Create wallet</button>
        <form onSubmit={submit(async f => use(await open(f.key.trim())))}>
          <input name="key" type="password" placeholder="Or paste your secret key" /><button className="btn">Restore wallet</button>
        </form>
      </>}

      {tab === "Wallet" && wallet && <>
        <div className="row">{wallet.address}</div>
        {Object.entries(coins).map(([k, v]) => <p key={k} className="text-2xl">{v} {k}</p>)}
        <div className="my-3 flex gap-2">
          <button className="btn" disabled={busy} onClick={() => run(async () => { await api("faucet/" + wallet.address, { method: "POST" }); await refresh(); }, "1000 BSN received")}>Claim 1000 BSN</button>
          <button className="btn" onClick={() => run(() => navigator.clipboard.writeText(localStorage.getItem("bsn")), "Secret key copied. Keep it private.")}>Copy key</button>
        </div>
        <form onSubmit={submit(async f => { await send(wallet, "send", f.to.trim(), f.coin, Number(f.amount)); await refresh(); }, "Sent")}>
          <select name="coin">{Object.keys(coins).map(k => <option key={k}>{k}</option>)}</select>
          <input name="to" placeholder="bsn1 address" required />
          <input name="amount" type="number" min="1" step="1" placeholder="Amount" required />
          <button className="btn" disabled={busy}>Send (fee 1 BSN)</button>
        </form>
        {account?.history.map(b => <Block key={b.height} b={b} />)}
      </>}

      {tab === "Create coin" && wallet && <form onSubmit={submit(async f => { await send(wallet, "create", f.name.trim(), f.symbol.trim().toUpperCase(), Number(f.supply)); await refresh(); }, "Coin created")}>
        <input name="name" placeholder="Name, e.g. Prairie Points" required />
        <input name="symbol" placeholder="Symbol, e.g. PRP" required />
        <input name="supply" type="number" min="1" step="1" placeholder="Total supply" required />
        <button className="btn" disabled={busy}>Create coin (100 BSN)</button>
      </form>}
    </main>
  </div>;
}

use axum::{extract::{Path, State}, http::header, response::IntoResponse, routing::{get, post}, Json, Router};
use bech32::{ToBase32, Variant};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use wasmi::{Caller, Config, Engine, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};
use std::{collections::*, sync::{Arc, Mutex}, time::{SystemTime, UNIX_EPOCH}};

const POOL: &str = "faucet";
const SEND_FEE: u64 = 1;
const CREATE_FEE: u64 = 1;
const DRIP: u64 = 1;
const DEPLOY_FEE: u64 = 1;
const CALL_FEE: u64 = 1;
const LOGO_FEE: u64 = 1;
const MARKET_EVERY: u64 = 10;
const VERIFIED: &str = "bsn1jt4jj8qha0lmv00m2t2ew95aqt6ln3se62vpl2";
const USDT_ADDR: &str = "bsnc1e2gqd0flkq7n2hdwalunkf97jzh65m3ucxeysh";
const KEEP: usize = 2000;

#[derive(Serialize, Deserialize, Clone)]
struct Tx { pk: String, kind: String, to: String, token: String, amount: u64, nonce: u64, sig: String }
#[derive(Serialize, Deserialize, Clone)]
struct Block { height: u64, time: u64, prev: String, hash: String, from: String, tx: Option<Tx> }
#[derive(Serialize, Deserialize)]
struct Token { name: String, supply: u64, creator: String, #[serde(default)] logo: String }
#[derive(Serialize, Deserialize)]
struct Contract { creator: String, code: String, #[serde(default)] state: BTreeMap<u64, i64> }
struct Host { store: BTreeMap<u64, i64>, caller: i64, limits: StoreLimits }

fn contract_address(from: &str, nonce: u64) -> String {
    bech32::encode("bsnx", Sha256::digest(format!("{from}:{nonce}"))[..20].to_vec().to_base32(), Variant::Bech32).unwrap_or_default()
}
fn caller_id(from: &str) -> i64 { i64::from_be_bytes(Sha256::digest(from)[..8].try_into().unwrap()) }
fn check_module(code: &[u8]) -> Result<(), &'static str> {
    let m = Module::new(&Engine::default(), code).map_err(|_| "invalid wasm module")?;
    for i in m.imports() {
        if i.module() != "bsn" || !["get", "set", "caller"].contains(&i.name()) { return Err("imports must be bsn.get, bsn.set or bsn.caller"); }
    }
    Ok(())
}
fn exec(code: &[u8], state: &mut BTreeMap<u64, i64>, caller: i64, func: &str, arg: i64) -> Result<i64, String> {
    let mut cfg = Config::default();
    cfg.consume_fuel(true);
    let engine = Engine::new(&cfg);
    let module = Module::new(&engine, code).map_err(|x| x.to_string())?;
    let limits = StoreLimitsBuilder::new().memory_size(1 << 20).instances(1).build();
    let mut store = Store::new(&engine, Host { store: state.clone(), caller, limits });
    store.limiter(|h| &mut h.limits);
    store.add_fuel(200_000).map_err(|x| x.to_string())?;
    let mut linker = <Linker<Host>>::new(&engine);
    linker.func_wrap("bsn", "get", |c: Caller<'_, Host>, k: i64| -> i64 { *c.data().store.get(&(k as u64)).unwrap_or(&0) }).map_err(|x| x.to_string())?;
    linker.func_wrap("bsn", "set", |mut c: Caller<'_, Host>, k: i64, v: i64| {
        let h = c.data_mut();
        if h.store.len() < 256 || h.store.contains_key(&(k as u64)) { h.store.insert(k as u64, v); }
    }).map_err(|x| x.to_string())?;
    linker.func_wrap("bsn", "caller", |c: Caller<'_, Host>| -> i64 { c.data().caller }).map_err(|x| x.to_string())?;
    let inst = linker.instantiate(&mut store, &module).map_err(|x| x.to_string())?.start(&mut store).map_err(|x| x.to_string())?;
    let f = inst.get_typed_func::<i64, i64>(&store, func).map_err(|x| x.to_string())?;
    let out = f.call(&mut store, arg).map_err(|x| x.to_string())?;
    *state = store.into_data().store;
    Ok(out)
}

#[derive(Serialize, Deserialize, Default)]
struct Pool { a: String, b: String, ra: u64, rb: u64, total: u64, lp: BTreeMap<String, u64>, #[serde(default)] hist: Vec<(u64, f64)> }
fn mark(p: &mut Pool) {
    if p.ra == 0 || p.rb == 0 { return; }
    let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    p.hist.push((t, p.rb as f64 / p.ra as f64));
    if p.hist.len() > 300 { p.hist.remove(0); }
}
fn pair(a: &str, b: &str) -> (String, String) { if a < b { (a.into(), b.into()) } else { (b.into(), a.into()) } }
fn isqrt(n: u128) -> u128 { if n < 2 { return n; } let (mut x, mut y) = (n, (n + 1) / 2); while y < x { x = y; y = (x + n / x) / 2; } x }

#[derive(Serialize, Deserialize, Default)]
struct Chain {
    #[serde(default)]
    seeded: bool,
    #[serde(default)]
    ticks: BTreeMap<String, u64>,
    #[serde(default)]
    claim_time: BTreeMap<String, u64>,
    #[serde(default)]
    pools: BTreeMap<String, Pool>,
    #[serde(default)]
    contracts: BTreeMap<String, Contract>,
    blocks: VecDeque<Block>,
    bal: BTreeMap<String, BTreeMap<String, u64>>,
    tokens: BTreeMap<String, Token>,
    nonces: BTreeMap<String, u64>,
    claimed: BTreeSet<String>,
}
type Db = Arc<Mutex<Chain>>;
type Res = Result<Json<Value>, (axum::http::StatusCode, String)>;

fn bad(m: &str) -> (axum::http::StatusCode, String) { (axum::http::StatusCode::BAD_REQUEST, m.into()) }
fn path() -> String { std::env::var("DATA_FILE").unwrap_or("bison.json".into()) }

fn address(pk: &str) -> Option<String> {
    let b = hex::decode(pk).ok()?;
    if b.len() != 32 { return None; }
    bech32::encode("bsn", Sha256::digest(&b)[..20].to_vec().to_base32(), Variant::Bech32).ok()
}
fn coin_address(symbol: &str) -> String {
    bech32::encode("bsnc", Sha256::digest(symbol)[..20].to_vec().to_base32(), Variant::Bech32).unwrap_or_default()
}
fn valid(a: &str) -> bool { a == a.to_ascii_lowercase() && matches!(bech32::decode(a), Ok((h, d, _)) if h == "bsn" && d.len() == 32) }

impl Chain {
    fn fee_due(&self, from: &str) -> u64 { if self.ticks.get(from).unwrap_or(&0) + 1 >= MARKET_EVERY { 1 } else { 0 } }
    fn tick(&mut self, from: &str, fee: u64) {
        { let t = self.ticks.entry(from.into()).or_default(); *t = if fee > 0 { 0 } else { *t + 1 }; }
        if fee > 0 { self.sub(from, "BSN", fee); self.add(POOL, "BSN", fee); }
    }
    fn can_pay(&self, from: &str, items: &[(&str, u64)]) -> bool {
        let mut need: BTreeMap<&str, u64> = BTreeMap::new();
        for (s, n) in items { *need.entry(*s).or_default() += n; }
        need.iter().all(|(s, n)| self.get(from, s) >= *n)
    }
    fn get(&self, a: &str, t: &str) -> u64 { *self.bal.get(a).and_then(|m| m.get(t)).unwrap_or(&0) }
    fn add(&mut self, a: &str, t: &str, n: u64) { *self.bal.entry(a.into()).or_default().entry(t.into()).or_default() += n; }
    fn sub(&mut self, a: &str, t: &str, n: u64) { *self.bal.entry(a.into()).or_default().entry(t.into()).or_default() -= n; }
    fn seal(&mut self, from: &str, tx: Option<Tx>) {
        let (height, prev) = self.blocks.back().map(|b| (b.height + 1, b.hash.clone())).unwrap_or((0, "0".repeat(64)));
        let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        let body = serde_json::to_string(&(height, time, &prev, from, &tx)).unwrap();
        let hash = hex::encode(Sha256::digest(body));
        self.blocks.push_back(Block { height, time, prev, hash, from: from.into(), tx });
        if self.blocks.len() > KEEP { self.blocks.pop_front(); }
    }
    fn save(&self) {
        let tmp = path() + ".tmp";
        if std::fs::write(&tmp, serde_json::to_vec(self).unwrap()).and_then(|_| std::fs::rename(&tmp, path())).is_err() {
            eprintln!("save failed");
        }
    }
    fn apply(&mut self, mut tx: Tx) -> Result<(), &'static str> {
        let from = address(&tx.pk).ok_or("bad public key")?;
        let pk: [u8; 32] = hex::decode(&tx.pk).map_err(|_| "bad key")?.try_into().map_err(|_| "bad key")?;
        let sig: [u8; 64] = hex::decode(&tx.sig).map_err(|_| "bad signature")?.try_into().map_err(|_| "bad signature")?;
        let msg = format!("bison-1|{}|{}|{}|{}|{}", tx.kind, tx.to, tx.token, tx.amount, tx.nonce);
        VerifyingKey::from_bytes(&pk).map_err(|_| "bad key")?
            .verify(msg.as_bytes(), &Signature::from_bytes(&sig)).map_err(|_| "signature does not match")?;
        if tx.nonce != *self.nonces.get(&from).unwrap_or(&0) { return Err("wrong nonce, try again"); }
        let mfee = self.fee_due(&from);
        if tx.amount == 0 || tx.amount > 1_000_000_000_000 { return Err("amount must be 1 to 1 trillion"); }
        match tx.kind.as_str() {
            "send" => {
                if !valid(&tx.to) { return Err("invalid bsn1 address"); }
                if tx.to == from { return Err("you cannot send to your own address"); }
                if tx.token != "BSN" && !self.tokens.contains_key(&tx.token) { return Err("unknown coin"); }
                let need = if tx.token == "BSN" { tx.amount + SEND_FEE } else { tx.amount };
                if self.get(&from, &tx.token) < need || self.get(&from, "BSN") < SEND_FEE { return Err("not enough balance (fee is 1 BSN)"); }
                self.sub(&from, "BSN", SEND_FEE);
                self.add(POOL, "BSN", SEND_FEE);
                self.sub(&from, &tx.token, tx.amount);
                self.add(&tx.to, &tx.token, tx.amount);
            }
            "create" => {
                let s = &tx.token;
                if !(2..=8).contains(&s.len()) || !s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) { return Err("symbol: 2-8 capitals or digits"); }
                if s == "BSN" || self.tokens.contains_key(s) { return Err("symbol already taken"); }
                if tx.to.is_empty() || tx.to.len() > 32 || !tx.to.chars().all(|c| c.is_ascii_alphanumeric() || c == ' ') { return Err("name: letters, numbers, spaces (max 32)"); }
                if self.get(&from, "BSN") < CREATE_FEE { return Err("creating a coin costs 1 BSN"); }
                self.sub(&from, "BSN", CREATE_FEE);
                self.add(POOL, "BSN", CREATE_FEE);
                self.add(&from, s, tx.amount);
                self.tokens.insert(s.clone(), Token { name: tx.to.clone(), supply: tx.amount, creator: from.clone(), logo: String::new() });
            }
            "deploy" => {
                if tx.to.len() > 65536 || tx.to.len() % 2 == 1 { return Err("contract too large (32 KB max)"); }
                let code = hex::decode(&tx.to).map_err(|_| "bad contract data")?;
                check_module(&code)?;
                if self.contracts.len() >= 300 { return Err("contract limit reached"); }
                if self.get(&from, "BSN") < DEPLOY_FEE { return Err("deploying costs 1 BSN"); }
                self.sub(&from, "BSN", DEPLOY_FEE);
                self.add(POOL, "BSN", DEPLOY_FEE);
                self.contracts.insert(contract_address(&from, tx.nonce), Contract { creator: from.clone(), code: tx.to.clone(), state: BTreeMap::new() });
                tx.to = format!("{} bytes", tx.to.len() / 2);
            }
            "call" => {
                if self.get(&from, "BSN") < CALL_FEE { return Err("calling costs 1 BSN"); }
                if tx.token.len() > 32 || !tx.token.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { return Err("bad function name"); }
                let c = self.contracts.get_mut(&tx.to).ok_or("unknown contract")?;
                let code = hex::decode(&c.code).map_err(|_| "corrupt contract")?;
                exec(&code, &mut c.state, caller_id(&from), &tx.token, tx.amount as i64).map_err(|_| "call failed: unknown function, out of gas or error")?;
                self.sub(&from, "BSN", CALL_FEE);
                self.add(POOL, "BSN", CALL_FEE);
            }
            "logo" => {
                if self.get(&from, "BSN") < LOGO_FEE { return Err("setting a logo costs 1 BSN"); }
                if self.tokens.get(&tx.token).ok_or("unknown coin")?.creator != from { return Err("only the coin creator can set its logo"); }
                if tx.to.len() > 32768 || tx.to.len() % 2 == 1 { return Err("logo too large (16 KB max)"); }
                let b = hex::decode(&tx.to).map_err(|_| "bad logo data")?;
                let ok = b.starts_with(&[0x89, b'P', b'N', b'G']) || b.starts_with(&[0xFF, 0xD8, 0xFF]) || (b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP");
                if !ok { return Err("logo must be PNG, JPEG or WebP"); }
                self.tokens.get_mut(&tx.token).unwrap().logo = tx.to.clone();
                self.sub(&from, "BSN", LOGO_FEE);
                self.add(POOL, "BSN", LOGO_FEE);
                tx.to = format!("{} bytes", tx.to.len() / 2);
            }
            "addliq" => {
                let (bs, ys) = tx.to.split_once(':').ok_or("bad pair")?;
                let ay: u64 = ys.parse().map_err(|_| "bad amount")?;
                let (a, b) = (tx.token.clone(), bs.to_string());
                let known = |s: &str| s == "BSN" || self.tokens.contains_key(s);
                if a == b || !known(&a) || !known(&b) { return Err("unknown coin pair"); }
                if coin_address(&a) != USDT_ADDR && coin_address(&b) != USDT_ADDR { return Err("every pool must include USDT"); }
                let (x, y) = pair(&a, &b);
                let (ax, ay) = if a < b { (tx.amount, ay) } else { (ay, tx.amount) };
                let key = format!("{x}/{y}");
                let (ra, rb, total) = self.pools.get(&key).map(|p| (p.ra, p.rb, p.total)).unwrap_or((0, 0, 0));
                let (ux, uy, mint) = if total == 0 { (ax, ay, isqrt(ax as u128 * ay as u128) as u64) } else {
                    let opt = (ax as u128 * rb as u128 / ra as u128) as u64;
                    let (ux, uy) = if opt <= ay { (ax, opt) } else { ((ay as u128 * ra as u128 / rb as u128) as u64, ay) };
                    (ux, uy, (ux as u128 * total as u128 / ra as u128) as u64)
                };
                if mint == 0 || ux == 0 || uy == 0 { return Err("amounts too small"); }
                if !self.can_pay(&from, &[(&x, ux), (&y, uy), ("BSN", mfee)]) { return Err("not enough balance (market fee: 1 BSN per 10 trades)"); }
                self.sub(&from, &x, ux); self.sub(&from, &y, uy);
                self.tick(&from, mfee);
                let p = self.pools.entry(key).or_insert_with(|| Pool { a: x.clone(), b: y.clone(), ..Default::default() });
                p.ra += ux; p.rb += uy; p.total += mint;
                *p.lp.entry(from.clone()).or_default() += mint;
                mark(p);
            }
            "rmliq" => {
                let (x, y) = pair(&tx.token, &tx.to);
                let key = format!("{x}/{y}");
                let (ra, rb, total, mine) = self.pools.get(&key).map(|p| (p.ra, p.rb, p.total, *p.lp.get(&from).unwrap_or(&0))).ok_or("no pool for this pair")?;
                if tx.amount > mine { return Err("you don't own that much liquidity"); }
                let (ox, oy) = ((ra as u128 * tx.amount as u128 / total as u128) as u64, (rb as u128 * tx.amount as u128 / total as u128) as u64);
                if !self.can_pay(&from, &[("BSN", mfee)]) { return Err("not enough BSN for the market fee"); }
                self.tick(&from, mfee);
                self.add(&from, &x, ox); self.add(&from, &y, oy);
                let p = self.pools.get_mut(&key).unwrap();
                p.ra -= ox; p.rb -= oy; p.total -= tx.amount;
                *p.lp.get_mut(&from).unwrap() -= tx.amount;
            }
            "swap" => {
                let (os, ms) = tx.to.split_once(':').ok_or("bad swap")?;
                let min_out: u64 = ms.parse().map_err(|_| "bad minimum")?;
                let (inn, outc) = (tx.token.clone(), os.to_string());
                let (x, y) = pair(&inn, &outc);
                let key = format!("{x}/{y}");
                let p = self.pools.get(&key).filter(|p| p.total > 0).ok_or("no pool for this pair")?;
                let (rin, rout) = if inn == p.a { (p.ra, p.rb) } else { (p.rb, p.ra) };
                let amt = tx.amount as u128;
                let out = (amt * 997 * rout as u128 / (rin as u128 * 1000 + amt * 997)) as u64;
                if out == 0 || out >= rout { return Err("swap too small or too large for this pool"); }
                if out < min_out { return Err("price moved: output below your minimum"); }
                if !self.can_pay(&from, &[(&inn, tx.amount), ("BSN", mfee)]) { return Err("not enough balance (market fee: 1 BSN per 10 trades)"); }
                self.sub(&from, &inn, tx.amount);
                self.tick(&from, mfee);
                self.add(&from, &outc, out);
                let p = self.pools.get_mut(&key).unwrap();
                if inn == p.a { p.ra += tx.amount; p.rb -= out; } else { p.rb += tx.amount; p.ra -= out; }
                mark(p);
            }
            _ => return Err("unknown transaction"),
        }
        *self.nonces.entry(from.clone()).or_default() += 1;
        self.seal(&from, Some(tx));
        self.save();
        Ok(())
    }
}

async fn stats(State(db): State<Db>) -> Json<Value> {
    let c = db.lock().unwrap();
    let tokens: BTreeMap<_, _> = c.tokens.iter().map(|(k, t)| (k.clone(),
        json!({"name": t.name, "supply": t.supply, "creator": t.creator, "address": coin_address(k), "logo": t.logo.len(), "verified": t.creator == VERIFIED}))).collect();
    Json(json!({"height": c.blocks.back().map(|b| b.height), "pool": c.get(POOL, "BSN"), "tokens": tokens,
        "blocks": c.blocks.iter().rev().take(20).collect::<Vec<_>>()}))
}
async fn account(State(db): State<Db>, Path(a): Path<String>) -> Res {
    if !valid(&a) { return Err(bad("invalid bsn1 address")); }
    let c = db.lock().unwrap();
    let history: Vec<_> = c.blocks.iter().rev().filter(|b| b.from == a || b.tx.as_ref().is_some_and(|t| t.to == a)).take(20).collect();
    Ok(Json(json!({"balances": c.bal.get(&a), "nonce": c.nonces.get(&a).unwrap_or(&0), "history": history})))
}
async fn contracts(State(db): State<Db>) -> Json<Value> {
    let c = db.lock().unwrap();
    Json(json!(c.contracts.iter().map(|(a, k)| json!({"address": a, "creator": k.creator, "size": k.code.len() / 2, "state": k.state})).collect::<Vec<_>>()))
}
async fn view(State(db): State<Db>, Path((a, f, x)): Path<(String, String, i64)>) -> Res {
    let c = db.lock().unwrap();
    let k = c.contracts.get(&a).ok_or(bad("unknown contract"))?;
    let code = hex::decode(&k.code).map_err(|_| bad("corrupt contract"))?;
    let mut st = k.state.clone();
    let r = exec(&code, &mut st, 0, &f, x).map_err(|e| bad(&e))?;
    Ok(Json(json!({"result": r})))
}
async fn logo(State(db): State<Db>, Path(s): Path<String>) -> impl IntoResponse {
    let c = db.lock().unwrap();
    match c.tokens.get(&s).filter(|t| !t.logo.is_empty()).and_then(|t| hex::decode(&t.logo).ok()) {
        Some(b) => {
            let ct = if b[0] == 0x89 { "image/png" } else if b[0] == 0xFF { "image/jpeg" } else { "image/webp" };
            ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "public, max-age=86400")], b).into_response()
        }
        None => axum::http::StatusCode::NOT_FOUND.into_response(),
    }
}
async fn pools(State(db): State<Db>) -> Json<Value> {
    let c = db.lock().unwrap();
    Json(json!(c.pools.iter().map(|(k, p)| json!({"key": k, "a": p.a, "b": p.b, "ra": p.ra, "rb": p.rb, "total": p.total, "lp": p.lp, "hist": p.hist})).collect::<Vec<_>>()))
}
async fn addr(Path(pk): Path<String>) -> Res { address(&pk).map(|a| Json(json!({"address": a}))).ok_or(bad("bad key")) }
async fn faucet(State(db): State<Db>, Path(a): Path<String>) -> Res {
    if !valid(&a) { return Err(bad("invalid bsn1 address")); }
    let mut c = db.lock().unwrap();
    if c.get(POOL, "BSN") < DRIP { return Err(bad("faucet is empty")); }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    if now.saturating_sub(*c.claim_time.get(&a).unwrap_or(&0)) < 86400 { return Err(bad("already claimed today, come back in 24 hours")); }
    c.claim_time.insert(a.clone(), now);
    c.sub(POOL, "BSN", DRIP);
    c.add(&a, "BSN", DRIP);
    c.seal(&a, None);
    c.save();
    Ok(Json(json!({"ok": true})))
}
async fn submit(State(db): State<Db>, Json(tx): Json<Tx>) -> Res {
    db.lock().unwrap().apply(tx).map_err(bad)?;
    Ok(Json(json!({"ok": true})))
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut chain: Chain = match std::fs::read(path()) {
        Ok(b) => serde_json::from_slice(&b).expect("data file is damaged; restore a backup"),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Chain::default(),
        Err(e) => panic!("cannot read data file: {e}"),
    };
    if chain.blocks.is_empty() {
        chain.add(POOL, "BSN", 1_000_000_000);
        chain.seal("genesis", None);
        chain.save();
    }
    if !chain.seeded && chain.get(POOL, "BSN") >= 10_000_000 {
        chain.sub(POOL, "BSN", 10_000_000);
        chain.add(VERIFIED, "BSN", 10_000_000);
        chain.seeded = true;
        chain.seal("owner-grant", None);
        chain.save();
    }
    let app = Router::new()
        .route("/api/stats", get(stats))
        .route("/api/account/:a", get(account))
        .route("/api/address/:pk", get(addr))
        .route("/api/faucet/:a", post(faucet))
        .route("/api/tx", post(submit))
        .route("/api/logo/:s", get(logo))
        .route("/api/pools", get(pools))
        .route("/api/contracts", get(contracts))
        .route("/api/view/:a/:f/:x", get(view))
        .with_state(Arc::new(Mutex::new(chain)));
    let port = std::env::var("PORT").or_else(|_| std::env::var("SERVER_PORT")).unwrap_or("8080".into());
    let l = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.expect("port in use");
    println!("BISON node on port {port}");
    axum::serve(l, app).await.unwrap();
}

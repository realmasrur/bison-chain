import nacl from "tweetnacl";
export const hex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const bytes = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
export async function api(path, options) {
  const r = await fetch("/api/" + path, options);
  if (!r.ok) throw new Error((await r.text()).slice(0, 120) || "Node is offline");
  return r.json();
}
export async function logoHex(file) {
  const bmp = await createImageBitmap(file), c = document.createElement("canvas");
  c.width = c.height = 96;
  const s = Math.min(bmp.width, bmp.height);
  c.getContext("2d").drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 96, 96);
  for (const q of [0.85, 0.6, 0.4]) {
    const b = await new Promise(r => c.toBlob(r, "image/webp", q));
    if (b && b.size <= 16384) return hex(new Uint8Array(await b.arrayBuffer()));
  }
  throw new Error("Logo is too detailed. Try a simpler image.");
}
export async function open(seed) {
  if (!/^[0-9a-f]{64}$/i.test(seed)) throw new Error("Key must be 64 hex characters");
  const kp = nacl.sign.keyPair.fromSeed(bytes(seed));
  const { address } = await api("address/" + hex(kp.publicKey));
  return { kp, address };
}
export const create = () => open(hex(nacl.randomBytes(32)));
export async function send(wallet, kind, to, token, amount) {
  const { nonce } = await api("account/" + wallet.address);
  const msg = `bison-1|${kind}|${to}|${token}|${amount}|${nonce}`;
  const sig = hex(nacl.sign.detached(new TextEncoder().encode(msg), wallet.kp.secretKey));
  await api("tx", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ pk: hex(wallet.kp.publicKey), kind, to, token, amount, nonce, sig }) });
}

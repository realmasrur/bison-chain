import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...b));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function key(pw, salt) {
  const m = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" }, m, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export const newPhrase = () => generateMnemonic(wordlist, 128);
export const cleanPhrase = p => p.trim().toLowerCase().split(/\s+/).join(" ");
export const phraseOk = p => validateMnemonic(cleanPhrase(p), wordlist);
export const seedOf = p => [...mnemonicToSeedSync(cleanPhrase(p)).slice(0, 32)].map(x => x.toString(16).padStart(2, "0")).join("");
export const hasVault = () => !!localStorage.getItem("bsn-vault");
export async function lock(data, pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(pw, salt), enc.encode(JSON.stringify(data))));
  localStorage.setItem("bsn-vault", JSON.stringify({ salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
}
export async function unlock(pw) {
  const v = JSON.parse(localStorage.getItem("bsn-vault"));
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(v.iv) }, await key(pw, unb64(v.salt)), unb64(v.ct)))); }
  catch { throw new Error("Wrong password"); }
}

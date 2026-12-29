// Web Push without a library: message encryption (RFC 8291) and the sender's signature (RFC 8292).
const text = new TextEncoder();
export const b64 = (x: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(x as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const EC = { name: "ECDH", namedCurve: "P-256" }, SIGN = { name: "ECDSA", namedCurve: "P-256" };

export async function makeKeys() {
  const pair = await crypto.subtle.generateKey(SIGN, true, ["sign", "verify"]);
  return { public: b64(await crypto.subtle.exportKey("raw", pair.publicKey)), private: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}

async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

export async function seal(message: string, p256dh: string, auth: string) {
  const theirs = unb64(p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const pair = await crypto.subtle.generateKey(EC, true, ["deriveBits"]) as CryptoKeyPair;
  const ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, EC, false, []) }, pair.privateKey, 256));
  const secret = await hkdf(unb64(auth), shared, join(text.encode("WebPush: info\0"), theirs, ours), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, secret, text.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, secret, text.encode("Content-Encoding: nonce\0"), 12);
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(text.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, box);
}

export async function signature(endpoint: string, keys: { public: string; private: JsonWebKey }, contact: string) {
  const part = (x: unknown) => b64(text.encode(JSON.stringify(x)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey("jwk", { ...keys.private, key_ops: ["sign"] }, SIGN, false, ["sign"]);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text.encode(head)))}, k=${keys.public}`;
}

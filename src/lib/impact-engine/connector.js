import { profile } from "./index.js";
import { seal, unseal } from "./vault.js";
export const maxCipherBytes = 8000;
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const bytes = (s) => Uint8Array.from(s.match(/../g), (pair) => parseInt(pair, 16));
export async function pairing(code = hex(crypto.getRandomValues(new Uint8Array(32)))) {
  if (!/^[a-f0-9]{64}$/.test(code)) throw Error("Invalid pairing code.");
  const key = await crypto.subtle.importKey("raw", bytes(code), "AES-GCM", false, ["encrypt", "decrypt"]);
  const token = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(code))));
  return {
    code,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    async encode(input) {
      const { iv, data } = await seal(key, profile(input), 1);
      if (data.byteLength > maxCipherBytes)
        throw Error("Proposal exceeds 8000 encrypted bytes. Send fewer entries.");
      return { iv: hex(iv), data: hex(new Uint8Array(data)) };
    },
    async decode(message) {
      const input = await unseal(key, { iv: bytes(message.iv), data: bytes(message.data), revision: 1 });
      return profile(input);
    },
  };
}

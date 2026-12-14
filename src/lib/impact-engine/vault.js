const enc = new TextEncoder();
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const aad = (revision) => enc.encode("live-map.private.v1/" + revision);
export async function derive(passphrase, salt) {
  if (typeof passphrase !== "string" || passphrase.length < 12) throw Error("Use at least 12 characters.");
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(key, value, revision) {
  const iv = random(12);
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(revision) },
    key,
    enc.encode(JSON.stringify(value)),
  );
  return { iv, data, revision };
}
export async function unseal(key, { iv, data, revision }) {
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aad(revision) },
    key,
    data,
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}
function database() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("live-map-personal", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("vault");
    req.onerror = () => reject(Error("Private storage unavailable."));
    req.onsuccess = () => resolve(req.result);
  });
}
async function transaction(expected, record) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("vault", record ? "readwrite" : "readonly");
      const store = tx.objectStore("vault"),
        get = store.get("local");
      get.onsuccess = () => {
        if (!record) return;
        if ((get.result?.revision ?? 0) !== expected) {
          tx.abort();
          return;
        }
        store.put(record, "local");
      };
      tx.oncomplete = () => resolve(get.result);
      tx.onabort = () => reject(Error("Save failed or another tab changed the vault. Lock and reopen."));
    });
  } finally {
    db.close();
  }
}
export async function hasProfile() {
  if (!globalThis.crypto?.subtle || !globalThis.indexedDB)
    throw Error("Use HTTPS or localhost and enable site storage for this browser.");
  return Boolean(await transaction());
}

export async function unlock(passphrase, { action = "unlock", name = "", backup } = {}) {
  const old = await transaction();
  if (action === "unlock" && !old)
    throw Error("No saved profile. Close and reopen My profile to create one.");
  if (action !== "unlock" && old)
    throw Error("A profile already exists. Close and reopen My profile to unlock it.");
  if (action === "create" && (!name.trim() || name.length > 40)) throw Error("Enter a short profile name.");
  if (!["unlock", "create", "restore"].includes(action)) throw Error("Invalid profile action.");
  if (action === "restore" && !backup) throw Error("Select a Live Map backup.");
  const salt = old?.salt || random(16),
    key = await derive(passphrase, salt);
  let current;
  try {
    current = old ? await unseal(key, old) : { name: name.trim(), profile: {}, keys: {}, receipts: [] };
  } catch {
    throw Error("Unable to open vault. Check your passphrase.");
  }
  if (action === "restore") {
    try {
      const { format, salt: rawSalt, data, iv, revision: version } = JSON.parse(backup);
      if (
        format !== "live-map.v1" ||
        rawSalt.length !== 16 ||
        iv.length !== 12 ||
        !Number.isSafeInteger(version)
      )
        throw Error();
      const oldKey = await derive(passphrase, Uint8Array.from(rawSalt));
      const restored = await unseal(oldKey, {
        iv: Uint8Array.from(iv),
        data: Uint8Array.from(data),
        revision: version,
      });
      const { profile } = await import("./index.js");
      if (!restored.keys || Array.isArray(restored.keys) || typeof restored.keys !== "object") throw Error();
      current = {
        name: String(restored.name || "My profile").slice(0, 40),
        profile: profile(restored.profile),
        keys: restored.keys,
        receipts: [],
      };
    } catch {
      throw Error("Cannot restore. Check the backup file and passphrase.");
    }
  }
  let revision = old?.revision || 0;
  const session = {
    get value() {
      return structuredClone(current);
    },
    async backup() {
      const record = await transaction();
      if (record?.revision !== revision || !record.salt.every((v, i) => v === salt[i]))
        throw Error("Profile changed. Lock and reopen before exporting.");
      return JSON.stringify({
        format: "live-map.v1",
        revision,
        salt: [...salt],
        iv: [...record.iv],
        data: [...new Uint8Array(record.data)],
      });
    },
    async save(next, operation) {
      const before = revision;
      const receipt = { operation, actor: "local owner", before, revision: before + 1, at: Date.now() };
      const value = structuredClone({
        name: current.name || "My profile",
        profile: next.profile,
        keys: next.keys,
        receipts: [...current.receipts.slice(-19), receipt],
      });
      const record = await seal(key, value, before + 1);
      await transaction(before, { ...record, salt });
      revision = before + 1;
      current = value;
      return receipt;
    },
  };
  if (!old) await session.save(current, action);
  return session;
}

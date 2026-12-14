import { profile } from "./index.js";
const names = { google: "Google", github: "GitHub", linkedin_oidc: "LinkedIn", "custom:chatgpt": "ChatGPT" };
export async function accountRequest(action, body) {
  const res = await fetch("/api/impact-account?action=" + action, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    redirect: "error",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!res.ok)
    throw Error(
      {
        401: "Session expired. Sign in again.",
        409: "Profile changed. Close and reopen your account.",
        413: "Profile too large. Remove some entries.",
        429: "Too many requests. Please wait and try again.",
      }[res.status] || "Account access unavailable. Guest search still works.",
    );
  return res.json();
}
export async function openAccount() {
  const state = await accountRequest("session");
  if (!state.signedIn)
    return {
      options: (state.providers || [])
        .filter((key) => Object.hasOwn(names, key))
        .map((id) => [id, names[id]]),
    };
  let current = profile(state.profile),
    revision = state.revision;
  return {
    get value() {
      return { name: "My account", profile: structuredClone(current), keys: {}, receipts: [{ revision }] };
    },
    async save(next) {
      const candidate = profile(next.profile);
      const result = await accountRequest("save", { owner: state.owner, revision, profile: candidate });
      current = candidate;
      revision = result.revision;
      return { revision };
    },
  };
}

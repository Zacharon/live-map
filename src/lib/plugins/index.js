// Only an owner-selected projection may cross this interface. No automatic
// network calls, vault access, or ambient subscription to profile edits.
export const slots = Object.freeze(["briefing", "connectivity", "supplyChain"]);
export function plugins() {
  const installed = new Map();
  return {
    register(name, fn) {
      if (!slots.includes(name) || typeof fn !== "function") throw Error("Unsupported plugin");
      installed.set(name, fn);
    },
    async preview(name, reports) {
      if (!installed.has(name)) return { status: "not-configured" };
      const data = reports
        .filter((r) => r.scope === "public")
        .map(({ category, timestamp, severity, sourceUrl }) => ({
          category,
          timestamp,
          severity,
          sourceUrl,
        }));
      return { status: "preview", data: await installed.get(name)(data) };
    },
  };
}

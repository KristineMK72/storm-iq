import { useEffect, useState } from "react";

type Counts = {
  tor: number;
  svr: number;
  ffw: number;
  wsw: number;
  blz: number;
  wwa: number;
  watches: number;
  other: number;
};

export default function ThreatStrip() {
  const [c, setC] = useState<Counts | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        // Prefer smaller targeted endpoints so mobile doesn't choke on full national feed
        const urls = [
          "https://api.weather.gov/alerts/active?event=Tornado%20Warning",
          "https://api.weather.gov/alerts/active?event=Severe%20Thunderstorm%20Warning",
          "https://api.weather.gov/alerts/active?event=Flash%20Flood%20Warning",
          "https://api.weather.gov/alerts/active?event=Winter%20Storm%20Warning",
          "https://api.weather.gov/alerts/active?event=Blizzard%20Warning",
          "https://api.weather.gov/alerts/active?event=Winter%20Weather%20Advisory",
          "https://api.weather.gov/alerts/active?event=Ice%20Storm%20Warning",
          "https://api.weather.gov/alerts/active?event=Tornado%20Watch",
          "https://api.weather.gov/alerts/active?event=Severe%20Thunderstorm%20Watch",
          "https://api.weather.gov/alerts/active?event=Winter%20Storm%20Watch",
        ];

        const results = await Promise.allSettled(
          urls.map(async (url) => {
            const res = await fetch(url, {
              headers: { Accept: "application/geo+json" },
              cache: "no-store",
            });
            if (!res.ok) return [] as any[];
            const data = await res.json();
            return data?.features || [];
          })
        );

        const next: Counts = {
          tor: 0,
          svr: 0,
          ffw: 0,
          wsw: 0,
          blz: 0,
          wwa: 0,
          watches: 0,
          other: 0,
        };

        for (const r of results) {
          if (r.status !== "fulfilled") continue;
          for (const f of r.value) {
            const p = f.properties || {};
            const e = (p.event || "").toLowerCase();
            if (e.includes("test") || p.status === "Test") continue;
            if (e.includes("tornado warning")) next.tor++;
            else if (e.includes("severe thunderstorm warning")) next.svr++;
            else if (e.includes("flash flood warning")) next.ffw++;
            else if (e.includes("blizzard")) next.blz++;
            else if (e.includes("ice storm")) next.wsw++;
            else if (e.includes("winter storm warning")) next.wsw++;
            else if (e.includes("winter weather advisory")) next.wwa++;
            else if (e.includes("winter storm watch") || e.includes("watch")) next.watches++;
            else if (e.includes("warning") || e.includes("advisory")) next.other++;
          }
        }

        if (!cancelled) {
          setC(next);
          setErr(false);
        }
      } catch {
        if (!cancelled) setErr(true);
      }
    }

    load();
    const id = window.setInterval(load, 90_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const chip = (label: string, n: number, color: string) => (
    <div
      style={{
        flex: "1 1 70px",
        minWidth: 70,
        padding: "10px 12px",
        borderRadius: 12,
        border: `1px solid ${color}44`,
        background: `${color}14`,
        textAlign: "center",
      }}
    >
      <div
        style={{
          fontSize: 22,
          fontWeight: 800,
          color,
          fontFamily: "Barlow Condensed, sans-serif",
        }}
      >
        {c ? n : "—"}
      </div>
      <div
        style={{
          fontSize: 10,
          fontWeight: 800,
          letterSpacing: "0.08em",
          color: "var(--muted)",
        }}
      >
        {label}
      </div>
    </div>
  );

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="section-title">
        <div>
          <div className="eyebrow">National pulse</div>
          <h2>Active warning counts</h2>
        </div>
        <span className="small muted">{err ? "RETRY" : "LIVE NWS"}</span>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {chip("TOR", c?.tor ?? 0, "#ff5c5c")}
        {chip("SVR", c?.svr ?? 0, "#ff9f43")}
        {chip("FFW", c?.ffw ?? 0, "#52e0d0")}
        {chip("WSW", c?.wsw ?? 0, "#7eb6ff")}
        {chip("BLZ", c?.blz ?? 0, "#c4b5fd")}
        {chip("WWA", c?.wwa ?? 0, "#a5b4fc")}
        {chip("WATCH", c?.watches ?? 0, "#ffd166")}
        {chip("OTHER", c?.other ?? 0, "#8fa6a8")}
      </div>

      <p className="small muted" style={{ marginTop: 10 }}>
        WSW = Winter Storm / Ice Storm Warning · BLZ = Blizzard · WWA = Winter
        Weather Advisory. Counts refresh about every 90s. Official NWS products
        always win.
      </p>
    </div>
  );
}

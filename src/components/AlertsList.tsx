import { useEffect, useState } from "react";

type Alert = {
  id: string;
  event: string;
  headline?: string;
  areaDesc?: string;
  severity?: string;
  urgency?: string;
  expires?: string;
};

function isWinterEvent(event: string): boolean {
  const e = event.toLowerCase();
  return (
    e.includes("winter") ||
    e.includes("blizzard") ||
    e.includes("ice storm") ||
    e.includes("freezing") ||
    e.includes("snow") ||
    e.includes("wind chill") ||
    e.includes("lake effect") ||
    e.includes("hard freeze") ||
    e.includes("freeze warning") ||
    e.includes("freeze watch")
  );
}

function rankSeverity(s?: string): number {
  if (s === "Extreme") return 0;
  if (s === "Severe") return 1;
  if (s === "Moderate") return 2;
  return 3;
}

function mapFeatures(features: any[]): Alert[] {
  return (features || [])
    .map((f: any) => {
      const p = f.properties || {};
      return {
        id: String(f.id || p.id || crypto.randomUUID()),
        event: p.event || "Weather Alert",
        headline: p.headline,
        areaDesc: p.areaDesc,
        severity: p.severity,
        urgency: p.urgency,
        expires: p.expires,
      } as Alert;
    })
    .filter((a) => !a.event.toLowerCase().includes("test"));
}

async function fetchAlerts(url: string): Promise<Alert[]> {
  const res = await fetch(url, {
    headers: {
      Accept: "application/geo+json",
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`NWS ${res.status}`);
  const data = await res.json();
  return mapFeatures(data?.features || []);
}

function mergeAlerts(lists: Alert[][]): Alert[] {
  const seen = new Set<string>();
  const out: Alert[] = [];
  for (const list of lists) {
    for (const a of list) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      out.push(a);
    }
  }
  out.sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity));
  return out;
}

export default function AlertsList() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorDetail, setErrorDetail] = useState("");
  const [filter, setFilter] = useState("all");
  const [region, setRegion] = useState<"mn" | "nearby" | "us">("mn");

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setStatus("loading");
      setErrorDetail("");
      try {
        const urls: string[] = [];

        if (region === "mn") {
          urls.push("https://api.weather.gov/alerts/active?area=MN");
        } else if (region === "nearby") {
          // Upper Midwest: MN + WI + ND + SD + IA
          urls.push(
            "https://api.weather.gov/alerts/active?area=MN",
            "https://api.weather.gov/alerts/active?area=WI",
            "https://api.weather.gov/alerts/active?area=ND",
            "https://api.weather.gov/alerts/active?area=SD",
            "https://api.weather.gov/alerts/active?area=IA"
          );
        } else {
          // National is huge — prefer status=actual and still merge winter events
          urls.push("https://api.weather.gov/alerts/active?status=actual");
        }

        // Always pull dedicated winter products so Winter filter is never empty when NWS has them
        const winterUrls = [
          "https://api.weather.gov/alerts/active?event=Winter%20Storm%20Warning",
          "https://api.weather.gov/alerts/active?event=Winter%20Storm%20Watch",
          "https://api.weather.gov/alerts/active?event=Winter%20Weather%20Advisory",
          "https://api.weather.gov/alerts/active?event=Blizzard%20Warning",
          "https://api.weather.gov/alerts/active?event=Ice%20Storm%20Warning",
        ];

        const primary = await Promise.allSettled(urls.map((u) => fetchAlerts(u)));
        const winter =
          region === "us"
            ? await Promise.allSettled(winterUrls.map((u) => fetchAlerts(u)))
            : [];

        const lists: Alert[][] = [];
        for (const r of [...primary, ...winter]) {
          if (r.status === "fulfilled") lists.push(r.value);
        }

        if (!lists.length) {
          throw new Error("All NWS requests failed");
        }

        let list = mergeAlerts(lists);

        // For MN / nearby, also keep winter events that fall in those states via areaDesc when
        // the national winter endpoints were not fetched — area endpoints already include them.

        if (cancelled) return;
        setAlerts(list);
        setStatus("ready");
      } catch (e: any) {
        if (cancelled) return;
        setStatus("error");
        setErrorDetail(e?.message || "Could not reach api.weather.gov");
        setAlerts([]);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [region]);

  const filtered = alerts.filter((a) => {
    if (filter === "all") return true;
    const e = a.event.toLowerCase();
    if (filter === "warning") return e.includes("warning");
    if (filter === "watch") return e.includes("watch");
    if (filter === "tornado") return e.includes("tornado");
    if (filter === "tstm") return e.includes("thunderstorm");
    if (filter === "winter") return isWinterEvent(a.event);
    return true;
  });

  const winterCount = alerts.filter((a) => isWinterEvent(a.event)).length;

  return (
    <div className="card">
      <div className="section-title">
        <h2>NWS alerts</h2>
        <span className="small muted">
          {status === "loading"
            ? "LOADING…"
            : status === "error"
            ? "ERROR"
            : `${filtered.length} shown`}
        </span>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        {(
          [
            ["mn", "Minnesota"],
            ["nearby", "Upper Midwest"],
            ["us", "National"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setRegion(id)}
            style={{
              background:
                region === id ? "rgba(82,224,208,0.14)" : "rgba(0,0,0,0.25)",
              border:
                region === id
                  ? "1px solid rgba(82,224,208,0.4)"
                  : "1px solid var(--line)",
              color: region === id ? "#52e0d0" : "var(--muted)",
              borderRadius: 8,
              padding: "6px 10px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {[
          ["all", "All"],
          ["warning", "Warnings"],
          ["watch", "Watches"],
          ["winter", winterCount ? `Winter (${winterCount})` : "Winter"],
          ["tornado", "Tornado"],
          ["tstm", "Thunderstorm"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            style={{
              background:
                filter === id ? "rgba(217,255,74,0.14)" : "rgba(0,0,0,0.25)",
              border:
                filter === id
                  ? "1px solid rgba(217,255,74,0.4)"
                  : "1px solid var(--line)",
              color: filter === id ? "#d9ff4a" : "var(--muted)",
              borderRadius: 8,
              padding: "6px 10px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {status === "loading" && <p className="muted">Loading live alerts…</p>}

      {status === "error" && (
        <div className="notice">
          Live NWS alerts could not be loaded{errorDetail ? `: ${errorDetail}` : ""}.
          Try switching region or refreshing.{" "}
          <a
            href="https://www.weather.gov"
            target="_blank"
            rel="noopener"
            style={{ color: "var(--cyan)", fontWeight: 700 }}
          >
            weather.gov →
          </a>
        </div>
      )}

      {status === "ready" && filtered.length === 0 && (
        <p className="muted">
          No alerts match this filter for {region === "mn" ? "Minnesota" : region === "nearby" ? "the Upper Midwest" : "the national feed"} right now.
          Try <strong>Winter</strong> or switch region to <strong>Upper Midwest</strong>.
        </p>
      )}

      {filtered.slice(0, 60).map((alert) => (
        <div className="alert" key={alert.id}>
          <strong>{alert.event}</strong>
          <p>{alert.headline ?? alert.areaDesc ?? "Active National Weather Service alert."}</p>
          <div className="small muted" style={{ marginTop: 7 }}>
            {alert.areaDesc ?? ""}
            {alert.severity ? ` · ${alert.severity}` : ""}
            {alert.expires
              ? ` · expires ${new Date(alert.expires).toLocaleString()}`
              : ""}
          </div>
        </div>
      ))}

      {status === "ready" && filtered.length > 60 && (
        <p className="small muted" style={{ marginTop: 10 }}>
          Showing first 60 of {filtered.length}. Refine with Winter / Warnings or a tighter region.
        </p>
      )}
    </div>
  );
}

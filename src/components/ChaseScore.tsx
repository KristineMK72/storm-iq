import { useEffect, useState } from "react";

type LiveTarget = {
  name: string;
  score: number;
  event: string;
  severity: string;
  urgency?: string;
  area: string;
  headline?: string;
};

function isWinterEvent(event: string): boolean {
  const e = event.toLowerCase();
  return (
    e.includes("winter") ||
    e.includes("blizzard") ||
    e.includes("ice storm") ||
    e.includes("freezing rain") ||
    e.includes("lake effect") ||
    e.includes("wind chill")
  );
}

function scoreFromAlert(event: string, severity?: string, urgency?: string): number {
  const e = (event || "").toLowerCase();
  const s = (severity || "").toLowerCase();
  const u = (urgency || "").toLowerCase();

  let base = 45;

  if (s === "extreme") base = 92;
  else if (s === "severe") base = 84;
  else if (s === "moderate") base = 70;
  else if (s === "minor") base = 58;

  if (e.includes("tornado")) base = Math.min(99, base + 10);
  else if (e.includes("blizzard")) base = Math.min(98, base + 9);
  else if (e.includes("ice storm")) base = Math.min(96, base + 7);
  else if (e.includes("winter storm warning")) base = Math.min(95, base + 6);
  else if (e.includes("severe thunderstorm")) base = Math.min(96, base + 6);
  else if (e.includes("flash flood")) base = Math.min(93, base + 4);
  else if (e.includes("winter weather advisory")) base = Math.min(82, Math.max(base, 68) + 2);
  else if (e.includes("winter storm watch")) base = Math.min(80, Math.max(base, 65) + 2);
  else if (e.includes("warning")) base = Math.min(90, base + 2);

  if (u === "immediate") base = Math.min(99, base + 3);
  else if (u === "expected") base = Math.min(97, base + 1);

  return Math.round(base);
}

function eventTypeMetric(event: string): number {
  const e = event.toLowerCase();
  if (e.includes("tornado")) return 96;
  if (e.includes("blizzard")) return 95;
  if (e.includes("ice storm")) return 92;
  if (e.includes("winter storm warning")) return 90;
  if (e.includes("severe thunderstorm")) return 88;
  if (e.includes("winter weather advisory")) return 72;
  return 78;
}

function shortArea(areaDesc?: string): string {
  if (!areaDesc) return "Multiple areas";
  const first = areaDesc.split(";")[0]?.trim() || areaDesc;
  return first.length > 42 ? first.slice(0, 40) + "…" : first;
}

function getCentroid(geometry: any): [number, number] | null {
  if (!geometry) return null;
  let coords: number[][] = [];
  if (geometry.type === "Point") return [geometry.coordinates[1], geometry.coordinates[0]];
  if (geometry.type === "Polygon") coords = geometry.coordinates[0] || [];
  else if (geometry.type === "MultiPolygon") coords = geometry.coordinates?.[0]?.[0] || [];
  else return null;
  if (!coords.length) return null;
  let lat = 0,
    lng = 0,
    n = 0;
  for (const c of coords) {
    if (Array.isArray(c) && c.length >= 2) {
      lng += c[0];
      lat += c[1];
      n++;
    }
  }
  return n ? [lat / n, lng / n] : null;
}

function isContiguousUS(
  lat?: number,
  lng?: number,
  areaDesc?: string,
  event?: string
): boolean {
  const e = (event || "").toLowerCase();
  const a = (areaDesc || "").toLowerCase();

  if (
    a.includes("hawaii") ||
    a.includes("kauai") ||
    a.includes("oahu") ||
    a.includes("maui") ||
    a.includes("honolulu") ||
    a.includes("alaska") ||
    a.includes("puerto rico") ||
    a.includes("guam") ||
    a.includes("virgin islands") ||
    /\bhi\b/.test(a) ||
    /\bak\b/.test(a)
  ) {
    return false;
  }

  if (lat != null && lng != null) {
    if (lat < 24.5 || lat > 49.5 || lng < -125 || lng > -66.5) return false;
  }

  if (lat == null && (e.includes("hurricane") || e.includes("tropical"))) {
    return false;
  }

  return true;
}

async function fetchFeatures(url: string): Promise<any[]> {
  const res = await fetch(url, {
    headers: { Accept: "application/geo+json" },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  return data?.features ?? [];
}

export default function ChaseScore() {
  const [target, setTarget] = useState<LiveTarget | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");

  useEffect(() => {
    async function load() {
      try {
        // Targeted pulls first (works better on mobile than full national dump)
        const batches = await Promise.allSettled([
          fetchFeatures("https://api.weather.gov/alerts/active?event=Blizzard%20Warning"),
          fetchFeatures("https://api.weather.gov/alerts/active?event=Winter%20Storm%20Warning"),
          fetchFeatures("https://api.weather.gov/alerts/active?event=Ice%20Storm%20Warning"),
          fetchFeatures("https://api.weather.gov/alerts/active?event=Winter%20Weather%20Advisory"),
          fetchFeatures("https://api.weather.gov/alerts/active?event=Tornado%20Warning"),
          fetchFeatures("https://api.weather.gov/alerts/active?event=Severe%20Thunderstorm%20Warning"),
          fetchFeatures("https://api.weather.gov/alerts/active?event=Flash%20Flood%20Warning"),
          fetchFeatures("https://api.weather.gov/alerts/active?status=actual"),
        ]);

        const seen = new Set<string>();
        const features: any[] = [];
        for (const b of batches) {
          if (b.status !== "fulfilled") continue;
          for (const f of b.value) {
            const id = String(f.id || f.properties?.id || "");
            if (id && seen.has(id)) continue;
            if (id) seen.add(id);
            features.push(f);
          }
        }

        let best: LiveTarget | null = null;
        let bestScore = 0;

        for (const f of features) {
          const p = f.properties ?? {};
          if ((p.event || "").toLowerCase().includes("test") || p.status === "Test") continue;

          const event = p.event || "Weather Alert";
          const severity = p.severity || "Unknown";
          const center = getCentroid(f.geometry);

          if (!isContiguousUS(center?.[0], center?.[1], p.areaDesc, event)) continue;

          // Skip pure advisories for primary target unless nothing stronger exists later
          const score = scoreFromAlert(event, severity, p.urgency);

          if (score > bestScore) {
            bestScore = score;
            best = {
              name: shortArea(p.areaDesc),
              score,
              event,
              severity,
              urgency: p.urgency,
              area: p.areaDesc || "",
              headline: p.headline,
            };
          }
        }

        if (best) {
          setTarget(best);
          setStatus("ready");
        } else {
          setStatus("empty");
        }
      } catch {
        setStatus("error");
      }
    }
    load();
  }, []);

  if (status === "loading") {
    return (
      <div className="card target-card">
        <div className="eyebrow">Primary target</div>
        <div className="target-name" style={{ opacity: 0.5 }}>
          Loading live data…
        </div>
      </div>
    );
  }

  if (status === "error" || status === "empty" || !target) {
    return (
      <div className="card target-card">
        <div className="eyebrow">Primary target · LIVE</div>
        <div className="target-name">No high-impact CONUS alerts</div>
        <div className="target-meta">
          All clear or data unavailable · check SPC / WPC outlooks
        </div>
        <div className="score-wrap">
          <div className="score">
            <b>—</b>
            <small>Chase Score</small>
          </div>
        </div>
      </div>
    );
  }

  const winter = isWinterEvent(target.event);
  const metrics = [
    [
      "Severity",
      target.severity === "Extreme" ? 98 : target.severity === "Severe" ? 88 : 68,
    ],
    ["Event type", eventTypeMetric(target.event)],
    ["Urgency", target.urgency === "Immediate" ? 92 : 75],
    ["Coverage", winter ? 80 : 72],
  ];

  const shortEvent = target.event
    .replace(/ Warning$/i, "")
    .replace(/ Watch$/i, "")
    .replace(/ Advisory$/i, "");

  return (
    <div className="card target-card">
      <div className="eyebrow">Primary target · LIVE</div>

      <div className="target-name">{target.name}</div>

      <div className="target-meta">
        {target.event} · {target.severity.toUpperCase()} · VERIFY OFFICIAL WARNINGS
      </div>

      <div className="score-wrap">
        <div className="score">
          <b>{target.score}</b>
          <small>Chase Score</small>
        </div>

        <div className="metric-list">
          {metrics.map(([label, value]) => (
            <div className="metric" key={label as string}>
              <label>{label}</label>
              <div className="bar">
                <i style={{ width: `${value}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        className="kpis"
        style={{
          marginTop: 22,
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 12,
        }}
      >
        <div className="kpi">
          <span style={{ display: "block", fontSize: 11, color: "var(--muted)" }}>Event</span>
          <b style={{ fontSize: 15, display: "block" }}>{shortEvent}</b>
        </div>
        <div className="kpi">
          <span style={{ display: "block", fontSize: 11, color: "var(--muted)" }}>Severity</span>
          <b style={{ fontSize: 15, display: "block" }}>{target.severity}</b>
        </div>
        <div className="kpi">
          <span style={{ display: "block", fontSize: 11, color: "var(--muted)" }}>Urgency</span>
          <b style={{ fontSize: 15, display: "block" }}>{target.urgency || "—"}</b>
        </div>
        <div className="kpi">
          <span style={{ display: "block", fontSize: 11, color: "var(--muted)" }}>Source</span>
          <b style={{ fontSize: 15, display: "block" }}>NWS</b>
        </div>
      </div>
    </div>
  );
}

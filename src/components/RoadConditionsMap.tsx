import { useEffect, useMemo, useRef, useState } from "react";
import { loadHomeBase, type HomeBase } from "../lib/homeBase";

type RoadEvent = {
  id: string;
  lat: number;
  lng: number;
  headline: string;
  route?: string;
  style?: string;
  phrase?: string;
  restrict?: string;
  cause?: string;
  link?: string;
  update?: string;
};

type RwisObs = {
  station: string;
  name: string;
  lat: number;
  lng: number;
  scond?: string | null;
  tmpf?: number | null;
  tsf0?: number | null;
  vsby?: number | null;
  sknt?: number | null;
  gust?: number | null;
  valid?: string | null;
  dist?: number | null;
};

type ForecastPeriod = {
  name: string;
  shortForecast: string;
  detailedForecast: string;
  temperature: number;
  temperatureUnit: string;
  windSpeed?: string;
  windDirection?: string;
  isDaytime?: boolean;
};

const MN511_URL =
  "https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/CARS511_MN_Events_View/FeatureServer/0/query" +
  "?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=2000";

const RWIS_META = "https://mesonet.agron.iastate.edu/geojson/network.py?network=MN_RWIS";
const RWIS_CURRENT = "https://mesonet.agron.iastate.edu/api/1/currents.json?network=MN_RWIS";

function styleColor(style?: string): string {
  const s = (style || "").toLowerCase();
  if (s.includes("closure") || s.includes("closed")) return "#ff5c5c";
  if (s.includes("winter") || s.includes("ice") || s.includes("snow")) return "#a5b4fc";
  if (s.includes("restriction") || s.includes("weight")) return "#ffd166";
  if (s.includes("roadwork") || s.includes("construction")) return "#ff9f43";
  if (s.includes("incident") || s.includes("crash")) return "#ff2d55";
  return "#52e0d0";
}

function pavementColor(scond?: string | null): string {
  const s = (scond || "").toLowerCase();
  if (!s) return "#6b7280";
  if (s.includes("ice") || s.includes("frost")) return "#c4b5fd";
  if (s.includes("snow") || s.includes("slush")) return "#93c5fd";
  if (s.includes("wet") || s.includes("moist") || s.includes("chemical")) return "#38bdf8";
  if (s.includes("dry")) return "#4ade80";
  return "#94a3b8";
}

function haversineMi(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) *
      Math.cos((bLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function fmtNum(n?: number | null, digits = 0): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toFixed(digits);
}

export default function RoadConditionsMap() {
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const eventLayerRef = useRef<any>(null);
  const rwisLayerRef = useRef<any>(null);
  const [events, setEvents] = useState<RoadEvent[]>([]);
  const [rwis, setRwis] = useState<RwisObs[]>([]);
  const [periods, setPeriods] = useState<ForecastPeriod[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [filter, setFilter] = useState<"all" | "near" | "winterish">("near");
  const [showRwis, setShowRwis] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [home, setHome] = useState<HomeBase | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setHome(loadHomeBase());
    const onHome = () => setHome(loadHomeBase());
    window.addEventListener("stormiq-home-updated", onHome);
    return () => window.removeEventListener("stormiq-home-updated", onHome);
  }, []);

  // 511 events
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setStatus("loading");
      setError("");
      try {
        const res = await fetch(MN511_URL, { cache: "no-store" });
        if (!res.ok) throw new Error(`511 feed ${res.status}`);
        const data = await res.json();
        const list: RoadEvent[] = [];
        for (const f of data?.features || []) {
          const g = f.geometry;
          const p = f.properties || {};
          if (!g || g.type !== "Point" || !Array.isArray(g.coordinates)) continue;
          const [lng, lat] = g.coordinates;
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          list.push({
            id: String(p.ID || p.OBJECTID || f.id || `${lat},${lng}`),
            lat,
            lng,
            headline: p.headline || p.phrase || "Road event",
            route: p.Route || p.AltRoute || undefined,
            style: p.STYLE || undefined,
            phrase: p.phrase || undefined,
            restrict: p.Restrict_ || undefined,
            cause: p.cause || undefined,
            link: p.linktxt || undefined,
            update: [p.UpdateDate, p.UpdateTime].filter(Boolean).join(" ") || undefined,
          });
        }
        if (cancelled) return;
        setEvents(list);
        setStatus("ready");
      } catch (e: any) {
        if (cancelled) return;
        setStatus("error");
        setError(e?.message || "Could not load MN 511 events");
      }
    }
    load();
    const id = window.setInterval(load, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // RWIS stations + currents
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [metaRes, curRes] = await Promise.all([
          fetch(RWIS_META, { cache: "no-store" }),
          fetch(RWIS_CURRENT, { cache: "no-store" }),
        ]);
        if (!metaRes.ok || !curRes.ok) return;
        const meta = await metaRes.json();
        const cur = await curRes.json();
        const locById: Record<string, { lat: number; lng: number; name: string }> = {};
        for (const f of meta?.features || []) {
          const id = String(f.id || f.properties?.sid || "");
          const coords = f.geometry?.coordinates;
          if (!id || !coords) continue;
          locById[id] = {
            lng: coords[0],
            lat: coords[1],
            name: f.properties?.sname || id,
          };
        }
        const list: RwisObs[] = [];
        for (const row of cur?.data || []) {
          const id = String(row.station || "");
          const loc = locById[id];
          if (!loc) continue;
          list.push({
            station: id,
            name: row.name || loc.name,
            lat: loc.lat,
            lng: loc.lng,
            scond: row.scond0 ?? null,
            tmpf: typeof row.tmpf === "number" ? row.tmpf : null,
            tsf0: typeof row.tsf0 === "number" ? row.tsf0 : null,
            vsby: typeof row.vsby === "number" ? row.vsby : null,
            sknt: typeof row.sknt === "number" ? row.sknt : null,
            gust: typeof row.gust === "number" ? row.gust : null,
            valid: row.local_valid || row.utc_valid || null,
          });
        }
        if (!cancelled) setRwis(list);
      } catch {
        // non-fatal
      }
    }
    load();
    const id = window.setInterval(load, 10 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // NWS "what to expect" at home (or Brainerd)
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const lat = home?.lat ?? 46.35;
        const lng = home?.lng ?? -94.2;
        const pt = await fetch(`https://api.weather.gov/points/${lat.toFixed(4)},${lng.toFixed(4)}`, {
          headers: { Accept: "application/geo+json" },
          cache: "no-store",
        });
        if (!pt.ok) return;
        const pj = await pt.json();
        const forecastUrl = pj?.properties?.forecast;
        if (!forecastUrl) return;
        const fr = await fetch(forecastUrl, {
          headers: { Accept: "application/geo+json" },
          cache: "no-store",
        });
        if (!fr.ok) return;
        const fj = await fr.json();
        const list: ForecastPeriod[] = (fj?.properties?.periods || []).slice(0, 6).map((p: any) => ({
          name: p.name,
          shortForecast: p.shortForecast,
          detailedForecast: p.detailedForecast,
          temperature: p.temperature,
          temperatureUnit: p.temperatureUnit,
          windSpeed: p.windSpeed,
          windDirection: p.windDirection,
          isDaytime: p.isDaytime,
        }));
        if (!cancelled) setPeriods(list);
      } catch {
        // non-fatal
      }
    }
    load();
  }, [home]);

  const filteredEvents = useMemo(() => {
    return events
      .map((e) => {
        const dist = home != null ? haversineMi(home.lat, home.lng, e.lat, e.lng) : null;
        return { ...e, dist };
      })
      .filter((e) => {
        if (filter === "near") return e.dist == null || e.dist <= 120;
        if (filter === "winterish") {
          const t = `${e.headline} ${e.phrase} ${e.style} ${e.cause}`.toLowerCase();
          return /winter|snow|ice|icy|slick|plow|slippery|frost|packed/.test(t);
        }
        return true;
      })
      .sort((a, b) => (a.dist ?? 9999) - (b.dist ?? 9999));
  }, [events, home, filter]);

  const nearbyRwis = useMemo(() => {
    const origin = home ?? { lat: 46.35, lng: -94.2 };
    return rwis
      .map((r) => ({
        ...r,
        dist: haversineMi(origin.lat, origin.lng, r.lat, r.lng),
      }))
      .filter((r) => r.dist <= 150)
      .sort((a, b) => a.dist - b.dist);
  }, [rwis, home]);

  // Map init + layers
  useEffect(() => {
    let cancelled = false;

    async function init() {
      if (!mapEl.current) return;
      const L = (await import("leaflet")).default;
      // @ts-expect-error css side-effect
      await import("leaflet/dist/leaflet.css");
      if (cancelled) return;

      if (!mapRef.current) {
        const center: [number, number] = home ? [home.lat, home.lng] : [46.35, -94.2];
        const map = L.map(mapEl.current, {
          zoomControl: true,
          attributionControl: true,
        }).setView(center, home ? 8 : 7);

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 18,
          attribution: "&copy; OpenStreetMap",
        }).addTo(map);

        mapRef.current = map;
        eventLayerRef.current = L.layerGroup().addTo(map);
        rwisLayerRef.current = L.layerGroup().addTo(map);

        if (home) {
          L.circleMarker([home.lat, home.lng], {
            radius: 7,
            color: "#d9ff4a",
            fillColor: "#d9ff4a",
            fillOpacity: 0.9,
            weight: 2,
          })
            .bindPopup("Home base")
            .addTo(map);
        }
      }

      const map = mapRef.current;
      const eventLayer = eventLayerRef.current;
      const rwisLayer = rwisLayerRef.current;
      if (!map || !eventLayer || !rwisLayer) return;

      eventLayer.clearLayers();
      rwisLayer.clearLayers();

      if (showEvents) {
        for (const e of filteredEvents.slice(0, 400)) {
          const color = styleColor(e.style);
          const m = L.circleMarker([e.lat, e.lng], {
            radius: 6,
            color,
            fillColor: color,
            fillOpacity: 0.85,
            weight: 1,
          });
          const distLine =
            e.dist != null ? `<div style="opacity:.75">~${e.dist.toFixed(0)} mi from home</div>` : "";
          m.bindPopup(
            [
              e.route ? `<strong>${e.route}</strong>` : "",
              e.headline,
              e.restrict || "",
              e.cause || "",
              distLine,
              e.link ? `<a href="${e.link}" target="_blank" rel="noopener">511 details →</a>` : "",
            ]
              .filter(Boolean)
              .join("<br/>")
          );
          eventLayer.addLayer(m);
        }
      }

      if (showRwis) {
        for (const r of nearbyRwis.slice(0, 120)) {
          const color = pavementColor(r.scond);
          const m = L.circleMarker([r.lat, r.lng], {
            radius: 8,
            color: "#0f172a",
            fillColor: color,
            fillOpacity: 0.95,
            weight: 1.5,
          });
          m.bindPopup(
            [
              `<strong>${r.name}</strong>`,
              `Pavement: <b>${r.scond || "n/a"}</b>`,
              `Air ${fmtNum(r.tmpf, 0)}°F · Road ${fmtNum(r.tsf0, 0)}°F`,
              `Vis ${fmtNum(r.vsby, 1)} mi · Wind ${fmtNum(r.sknt, 0)} kt (g ${fmtNum(r.gust, 0)})`,
              r.dist != null ? `~${r.dist.toFixed(0)} mi from home` : "",
              r.valid ? `Obs ${r.valid}` : "",
              "Source: MnDOT RWIS via IEM",
            ]
              .filter(Boolean)
              .join("<br/>")
          );
          rwisLayer.addLayer(m);
        }
      }
    }

    init();
    return () => {
      cancelled = true;
    };
  }, [filteredEvents, nearbyRwis, home, showEvents, showRwis]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        eventLayerRef.current = null;
        rwisLayerRef.current = null;
      }
    };
  }, []);

  const hazardHint = useMemo(() => {
    const bad = nearbyRwis.filter((r) => {
      const s = (r.scond || "").toLowerCase();
      return /ice|snow|slush|frost|wet|moist|chemical/.test(s);
    });
    if (!bad.length) return null;
    const worst = bad.find((r) => /ice|snow|frost|slush/.test((r.scond || "").toLowerCase())) || bad[0];
    return `${bad.length} nearby RWIS site${bad.length > 1 ? "s" : ""} report non-dry pavement (e.g. ${worst.name}: ${worst.scond}).`;
  }, [nearbyRwis]);

  return (
    <div className="card" style={{ marginTop: 0 }}>
      <div className="section-title">
        <div>
          <div className="eyebrow">Minnesota 511 · RWIS · NWS</div>
          <h2>Road weather & incidents</h2>
        </div>
        <span className="small muted">
          {status === "loading" ? "LOADING…" : status === "error" ? "ERROR" : "LIVE"}
        </span>
      </div>

      <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, margin: "0 0 12px" }}>
        Driving-app style situational awareness: live pavement sensors (RWIS),
        511 incidents, and NWS forecast periods for what to expect near home base.
      </p>

      {periods.length > 0 && (
        <div
          style={{
            marginBottom: 14,
            padding: "12px 14px",
            borderRadius: 12,
            border: "1px solid rgba(217,255,74,0.25)",
            background: "rgba(217,255,74,0.06)",
          }}
        >
          <div className="eyebrow" style={{ marginBottom: 6 }}>
            What to expect · NWS periods
          </div>
          {periods.slice(0, 3).map((p) => (
            <div key={p.name} style={{ marginBottom: 10 }}>
              <strong style={{ fontSize: 14 }}>
                {p.name}: {p.shortForecast}
              </strong>
              <div className="small muted" style={{ marginTop: 2 }}>
                {p.temperature}°{p.temperatureUnit}
                {p.windSpeed ? ` · Wind ${p.windDirection || ""} ${p.windSpeed}` : ""}
              </div>
              <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--muted)" }}>
                {p.detailedForecast}
              </p>
            </div>
          ))}
          {hazardHint && (
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "#a5b4fc" }}>{hazardHint}</p>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {(
          [
            ["near", "Near home (120 mi)"],
            ["winterish", "Winter-related events"],
            ["all", "Statewide events"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            style={{
              background:
                filter === id ? "rgba(82,224,208,0.14)" : "rgba(0,0,0,0.25)",
              border:
                filter === id
                  ? "1px solid rgba(82,224,208,0.4)"
                  : "1px solid var(--line)",
              color: filter === id ? "#52e0d0" : "var(--muted)",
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
        <button
          type="button"
          onClick={() => setShowRwis((v) => !v)}
          style={{
            background: showRwis ? "rgba(74,222,128,0.14)" : "rgba(0,0,0,0.25)",
            border: showRwis ? "1px solid rgba(74,222,128,0.4)" : "1px solid var(--line)",
            color: showRwis ? "#4ade80" : "var(--muted)",
            borderRadius: 8,
            padding: "6px 10px",
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          RWIS pavement {showRwis ? "ON" : "OFF"}
        </button>
        <button
          type="button"
          onClick={() => setShowEvents((v) => !v)}
          style={{
            background: showEvents ? "rgba(82,224,208,0.14)" : "rgba(0,0,0,0.25)",
            border: showEvents ? "1px solid rgba(82,224,208,0.4)" : "1px solid var(--line)",
            color: showEvents ? "#52e0d0" : "var(--muted)",
            borderRadius: 8,
            padding: "6px 10px",
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          511 events {showEvents ? "ON" : "OFF"}
        </button>
        <a
          href="https://511mn.org"
          target="_blank"
          rel="noopener"
          style={{
            marginLeft: "auto",
            fontSize: 12,
            fontWeight: 700,
            color: "var(--cyan)",
            alignSelf: "center",
          }}
        >
          Official 511mn.org →
        </a>
      </div>

      {status === "error" && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Could not load the MN 511 feed{error ? `: ${error}` : ""}. RWIS/NWS may still load.
        </div>
      )}

      <div
        ref={mapEl}
        style={{
          height: 420,
          borderRadius: 12,
          border: "1px solid var(--line)",
          overflow: "hidden",
          background: "#0a1214",
        }}
      />

      <div style={{ marginTop: 12, display: "flex", gap: 10, flexWrap: "wrap", fontSize: 11 }}>
        <span><span style={{ color: "#4ade80" }}>●</span> Dry pavement</span>
        <span><span style={{ color: "#38bdf8" }}>●</span> Wet / moist</span>
        <span><span style={{ color: "#93c5fd" }}>●</span> Snow / slush</span>
        <span><span style={{ color: "#c4b5fd" }}>●</span> Ice / frost</span>
        <span><span style={{ color: "#ff5c5c" }}>●</span> 511 closure</span>
        <span><span style={{ color: "#ff9f43" }}>●</span> Roadwork</span>
      </div>

      {nearbyRwis.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Nearby pavement sensors (RWIS)
          </div>
          <div style={{ maxHeight: 220, overflow: "auto" }}>
            {nearbyRwis.slice(0, 20).map((r) => (
              <div
                key={r.station}
                className="alert"
                style={{ marginBottom: 8, cursor: "pointer" }}
                onClick={() => {
                  if (mapRef.current) mapRef.current.setView([r.lat, r.lng], 11);
                }}
              >
                <strong>{r.name}</strong>
                <p style={{ margin: "4px 0 0" }}>
                  Pavement <b style={{ color: pavementColor(r.scond) }}>{r.scond || "n/a"}</b>
                  {" · "}
                  Air {fmtNum(r.tmpf, 0)}°F · Road {fmtNum(r.tsf0, 0)}°F
                  {" · "}
                  Vis {fmtNum(r.vsby, 1)} mi
                </p>
                <div className="small muted" style={{ marginTop: 6 }}>
                  ~{fmtNum(r.dist, 0)} mi
                  {r.valid ? ` · ${r.valid}` : ""}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginTop: 14, maxHeight: 240, overflow: "auto" }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          511 events ({filteredEvents.length})
        </div>
        {filteredEvents.slice(0, 30).map((e) => (
          <div
            key={e.id}
            className="alert"
            style={{ marginBottom: 8, cursor: "pointer" }}
            onClick={() => {
              if (mapRef.current) mapRef.current.setView([e.lat, e.lng], 11);
            }}
          >
            <strong>
              {e.route ? `${e.route}: ` : ""}
              {e.headline}
            </strong>
            <p style={{ margin: "4px 0 0" }}>
              {[e.restrict, e.cause].filter(Boolean).join(" ") || e.phrase || "Active 511 event"}
            </p>
            <div className="small muted" style={{ marginTop: 6 }}>
              {e.dist != null ? `~${e.dist.toFixed(0)} mi · ` : ""}
              {e.style || "event"}
              {e.update ? ` · updated ${e.update}` : ""}
            </div>
          </div>
        ))}
        {status === "ready" && filteredEvents.length === 0 && (
          <p className="muted">No 511 events match this filter right now.</p>
        )}
      </div>

      <p className="small muted" style={{ marginTop: 12 }}>
        Sources: MnDOT 511 events · MnDOT RWIS via Iowa Environmental Mesonet · NWS forecast API.
        Not a substitute for{" "}
        <a href="https://511mn.org" target="_blank" rel="noopener" style={{ color: "var(--cyan)" }}>
          511mn.org
        </a>{" "}
        or official warnings.
      </p>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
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

const MN511_URL =
  "https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/CARS511_MN_Events_View/FeatureServer/0/query" +
  "?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=2000";

function styleColor(style?: string): string {
  const s = (style || "").toLowerCase();
  if (s.includes("closure") || s.includes("closed")) return "#ff5c5c";
  if (s.includes("winter") || s.includes("ice") || s.includes("snow")) return "#a5b4fc";
  if (s.includes("restriction") || s.includes("weight")) return "#ffd166";
  if (s.includes("roadwork") || s.includes("construction")) return "#ff9f43";
  if (s.includes("incident") || s.includes("crash")) return "#ff2d55";
  return "#52e0d0";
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

export default function RoadConditionsMap() {
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const [events, setEvents] = useState<RoadEvent[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [filter, setFilter] = useState<"all" | "near" | "winterish">("near");
  const [home, setHome] = useState<HomeBase | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setHome(loadHomeBase());
    const onHome = () => setHome(loadHomeBase());
    window.addEventListener("stormiq-home-updated", onHome);
    return () => window.removeEventListener("stormiq-home-updated", onHome);
  }, []);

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

  const filtered = events
    .map((e) => {
      const dist =
        home != null ? haversineMi(home.lat, home.lng, e.lat, e.lng) : null;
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

  useEffect(() => {
    let cancelled = false;

    async function init() {
      if (!mapEl.current) return;
      const L = (await import("leaflet")).default;
      // @ts-expect-error css side-effect
      await import("leaflet/dist/leaflet.css");

      if (cancelled) return;

      if (!mapRef.current) {
        const center: [number, number] = home
          ? [home.lat, home.lng]
          : [46.35, -94.2]; // Brainerd area default
        const map = L.map(mapEl.current, {
          zoomControl: true,
          attributionControl: true,
        }).setView(center, home ? 8 : 7);

        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 18,
          attribution: "&copy; OpenStreetMap",
        }).addTo(map);

        mapRef.current = map;
        layerRef.current = L.layerGroup().addTo(map);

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

      const layer = layerRef.current;
      const map = mapRef.current;
      if (!layer || !map) return;

      layer.clearLayers();

      for (const e of filtered.slice(0, 400)) {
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
        const body = [
          e.route ? `<strong>${e.route}</strong>` : "",
          e.headline,
          e.restrict || "",
          e.cause || "",
          distLine,
          e.link
            ? `<a href="${e.link}" target="_blank" rel="noopener">511 details →</a>`
            : "",
        ]
          .filter(Boolean)
          .join("<br/>");
        m.bindPopup(body);
        layer.addLayer(m);
      }
    }

    init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, home]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerRef.current = null;
      }
    };
  }, []);

  return (
    <div className="card" style={{ marginTop: 0 }}>
      <div className="section-title">
        <div>
          <div className="eyebrow">Minnesota 511</div>
          <h2>Road conditions & incidents</h2>
        </div>
        <span className="small muted">
          {status === "loading" ? "LOADING…" : status === "error" ? "ERROR" : `${filtered.length} shown`}
        </span>
      </div>

      <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, margin: "0 0 12px" }}>
        Live MnDOT 511 events (closures, restrictions, roadwork, incidents).
        Winter surface reports are strongest on the official 511 map — this
        layer is the open events feed for field awareness.
      </p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {(
          [
            ["near", "Near home (120 mi)"],
            ["winterish", "Winter-related"],
            ["all", "Statewide"],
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
          Open 511mn.org →
        </a>
      </div>

      {status === "error" && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Could not load the MN 511 feed{error ? `: ${error}` : ""}. Use{" "}
          <a href="https://511mn.org" target="_blank" rel="noopener" style={{ color: "var(--cyan)" }}>
            511mn.org
          </a>{" "}
          for official conditions.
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
        <span><span style={{ color: "#ff5c5c" }}>●</span> Closure</span>
        <span><span style={{ color: "#ff9f43" }}>●</span> Roadwork</span>
        <span><span style={{ color: "#ffd166" }}>●</span> Restriction</span>
        <span><span style={{ color: "#a5b4fc" }}>●</span> Winter-ish</span>
        <span><span style={{ color: "#52e0d0" }}>●</span> Other</span>
      </div>

      <div style={{ marginTop: 14, maxHeight: 280, overflow: "auto" }}>
        {filtered.slice(0, 40).map((e) => (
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
              {e.link ? (
                <>
                  {" · "}
                  <a href={e.link} target="_blank" rel="noopener" style={{ color: "var(--cyan)" }}>
                    details
                  </a>
                </>
              ) : null}
            </div>
          </div>
        ))}
        {status === "ready" && filtered.length === 0 && (
          <p className="muted">No events match this filter right now.</p>
        )}
      </div>

      <p className="small muted" style={{ marginTop: 12 }}>
        Source: MnDOT 511 via public ArcGIS events feed (Iowa DOT mirror).
        Always verify with{" "}
        <a href="https://511mn.org" target="_blank" rel="noopener" style={{ color: "var(--cyan)" }}>
          511mn.org
        </a>{" "}
        or 511 before you drive.
      </p>
    </div>
  );
}

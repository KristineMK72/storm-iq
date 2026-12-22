import { useEffect, useState } from "react";

type Block = {
  key: string;
  label: string;
  window: string;
  summary: string;
  href: string;
  kind?: "spc" | "winter";
};

function extractSummary(raw: string): string {
  let text = raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  if (text.includes("<pre")) {
    const pre = text.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
    if (pre?.[1]) {
      text = pre[1]
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&/g, "&");
    }
  }

  // Strip HTML chrome from WPC discussion pages
  if (text.includes("<") && text.includes(">")) {
    text = text
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&/g, "&")
      .replace(/\s+/g, " ")
      .trim();
  }

  const sumIdx = text.search(/\.\.\.SUMMARY\.\.\./i);
  if (sumIdx >= 0) text = text.slice(sumIdx);

  // Prefer the meat of the WPC heavy-snow discussion
  const wpcStart = text.search(
    /Probabilistic Heavy Snow and Icing Discussion|Significant winter storm|Valid 12Z/i
  );
  if (wpcStart >= 0) text = text.slice(wpcStart);

  const lines = text
    .split(/\n|(?<=\.)\s+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const useful: string[] = [];
  for (const line of lines) {
    if (/^\.\.\./.test(line) && useful.length > 0) break;
    if (/^SPC |^NWS |^AC[0-9]|VALID |^DAY |^NOAA\/|^National |^Weather Prediction|^Page last|^Version Selection|^Geographic Boundaries/i.test(line))
      continue;
    if (line.length < 12) continue;
    useful.push(line);
    if (useful.join(" ").length > 520) break;
  }

  let out = useful.join(" ").replace(/\s+/g, " ").trim();
  if (out.length > 560) out = out.slice(0, 560) + "…";
  return out || text.slice(0, 420) + "…";
}

async function fetchText(txtUrl: string, htmlUrl: string): Promise<string | null> {
  for (const url of [txtUrl, htmlUrl]) {
    try {
      const res = await fetch(url, { mode: "cors", cache: "no-cache" });
      if (!res.ok) continue;
      const summary = extractSummary(await res.text());
      if (summary.length > 40) return summary;
    } catch {
      // try next
    }
  }
  return null;
}

export default function UpcomingPotential() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [status, setStatus] = useState<"loading" | "ready">("loading");

  useEffect(() => {
    async function load() {
      const [d1, d2, d3, winter] = await Promise.all([
        fetchText(
          "https://www.spc.noaa.gov/products/outlook/day1otlk.txt",
          "https://www.spc.noaa.gov/products/outlook/day1otlk.html"
        ),
        fetchText(
          "https://www.spc.noaa.gov/products/outlook/day2otlk.txt",
          "https://www.spc.noaa.gov/products/outlook/day2otlk.html"
        ),
        fetchText(
          "https://www.spc.noaa.gov/products/outlook/day3otlk.txt",
          "https://www.spc.noaa.gov/products/outlook/day3otlk.html"
        ),
        fetchText(
          "https://www.wpc.ncep.noaa.gov/discussions/hpcdiscussions.php?disc=qpfhsd",
          "https://www.wpc.ncep.noaa.gov/discussions/hpcdiscussions.php?disc=qpfhsd&fmt=plain"
        ),
      ]);

      const next: Block[] = [];

      // Winter first when active — more relevant in the cold season for MN users
      if (winter) {
        next.push({
          key: "winter",
          label: "Winter storms",
          window: "WPC Days 1–3",
          summary: winter,
          href: "https://www.wpc.ncep.noaa.gov/discussions/hpcdiscussions.php?disc=qpfhsd",
          kind: "winter",
        });
      } else {
        next.push({
          key: "winter",
          label: "Winter storms",
          window: "WPC",
          summary:
            "WPC heavy snow / icing discussion couldn’t load in-browser. Open the official Winter Weather desk for snow, ice, and Winter Storm Outlook maps.",
          href: "https://www.wpc.ncep.noaa.gov/wwd/winter_wx.shtml",
          kind: "winter",
        });
      }

      if (d1) {
        next.push({
          key: "d1",
          label: "Today / tonight",
          window: "Day 1",
          summary: d1,
          href: "https://www.spc.noaa.gov/products/outlook/day1otlk.html",
          kind: "spc",
        });
      } else {
        next.push({
          key: "d1",
          label: "Today / tonight",
          window: "Day 1",
          summary: "Summary text couldn’t load in-browser. Open the full Day 1 product on SPC.",
          href: "https://www.spc.noaa.gov/products/outlook/day1otlk.html",
          kind: "spc",
        });
      }

      if (d2) {
        next.push({
          key: "d2",
          label: "Tomorrow",
          window: "Day 2",
          summary: d2,
          href: "https://www.spc.noaa.gov/products/outlook/day2otlk.html",
          kind: "spc",
        });
      } else {
        next.push({
          key: "d2",
          label: "Tomorrow",
          window: "Day 2",
          summary: "Open the full Day 2 product on SPC for the official discussion.",
          href: "https://www.spc.noaa.gov/products/outlook/day2otlk.html",
          kind: "spc",
        });
      }

      if (d3) {
        next.push({
          key: "d3",
          label: "Day after",
          window: "Day 3",
          summary: d3,
          href: "https://www.spc.noaa.gov/products/outlook/day3otlk.html",
          kind: "spc",
        });
      } else {
        next.push({
          key: "d3",
          label: "Day after",
          window: "Day 3",
          summary: "Open the full Day 3 product on SPC for the official discussion.",
          href: "https://www.spc.noaa.gov/products/outlook/day3otlk.html",
          kind: "spc",
        });
      }

      next.push({
        key: "d48",
        label: "Rest of the week",
        window: "Day 4–8",
        summary:
          "SPC extended-range severe outlook plus WPC Day 4–7 Winter Weather Outlook (probability of ≥0.25\" liquid-equivalent snow/sleet). Use both for multi-day planning.",
        href: "https://www.wpc.ncep.noaa.gov/wwd/pwpf_d47/pwpf_medr.php",
        kind: "winter",
      });

      setBlocks(next);
      setStatus("ready");
    }
    load();
  }, []);

  return (
    <div className="card" style={{ marginTop: 18 }}>
      <div className="section-title">
        <div>
          <div className="eyebrow">Forecast horizon</div>
          <h2>Upcoming potential</h2>
        </div>
        <span className="small muted">{status === "loading" ? "LOADING…" : "SPC · WPC"}</span>
      </div>

      <p className="muted" style={{ fontSize: 13, lineHeight: 1.55, margin: "0 0 14px" }}>
        Convective outlooks from the Storm Prediction Center and winter storm
        guidance from the Weather Prediction Center — useful for travel and
        watch windows in every season.
      </p>

      {status === "loading" && <p className="muted">Loading outlook summaries…</p>}

      <div className="grid" style={{ gap: 12 }}>
        {blocks.map((b) => (
          <div
            key={b.key}
            style={{
              border:
                b.kind === "winter"
                  ? "1px solid rgba(130, 190, 255, 0.35)"
                  : "1px solid var(--line)",
              borderRadius: 12,
              padding: "14px 16px",
              background:
                b.kind === "winter"
                  ? "rgba(80, 140, 220, 0.08)"
                  : "rgba(0,0,0,0.2)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                gap: 10,
                marginBottom: 8,
              }}
            >
              <strong style={{ fontSize: 15 }}>{b.label}</strong>
              <span className="small muted">{b.window}</span>
            </div>
            <p
              style={{
                margin: 0,
                color: "var(--muted)",
                fontSize: 13,
                lineHeight: 1.55,
              }}
            >
              {b.summary}
            </p>
            <a
              href={b.href}
              target="_blank"
              rel="noopener"
              style={{
                display: "inline-block",
                marginTop: 10,
                fontSize: 12,
                fontWeight: 700,
                color: "var(--cyan)",
              }}
            >
              Full {b.window} product →
            </a>
          </div>
        ))}
      </div>

      <p className="small muted" style={{ marginTop: 12 }}>
        Outlooks are not warnings. When a watch or warning is issued, treat that
        as the controlling guidance. Winter maps:{" "}
        <a
          href="https://www.wpc.ncep.noaa.gov/wwd/wso/"
          target="_blank"
          rel="noopener"
          style={{ color: "var(--cyan)" }}
        >
          Winter Storm Outlook
        </a>
        {" · "}
        <a
          href="https://www.wpc.ncep.noaa.gov/wwd/winter_wx.shtml"
          target="_blank"
          rel="noopener"
          style={{ color: "var(--cyan)" }}
        >
          WPC Winter Weather desk
        </a>
        .
      </p>
    </div>
  );
}

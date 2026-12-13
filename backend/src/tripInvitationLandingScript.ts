// The script receives only static translations and first-party paths. Invite
// material comes from the current fragment, outside the static HTML and metadata.
export function invitationPageScript(
  translations: unknown,
  appOrigin: string,
  previewPath: string,
  appPath: string,
  compactPath: string,
): string {
  return `(() => {
  const labels = ${JSON.stringify(translations)};
  const appOrigin = ${JSON.stringify(appOrigin)};
  const appPath = ${JSON.stringify(appPath)};
  const compactPath = ${JSON.stringify(compactPath)};
  const byId = id => document.getElementById(id);
  const heading = byId("intro");
  const status = byId("status");
  const accept = byId("accept");
  const fallback = byId("fallback");
  const handoff = byId("handoff");
  // Same-origin web navigation can stay in the browser. Only open the
  // credential-free native paste route from a user gesture.
  const openPasteRoute = location.origin === appOrigin;
  if (openPasteRoute) accept.dataset.copy = "openApp";
  const card = byId("preview");
  let language = document.documentElement.lang;
  let summary;
  let copyState;
  let state = "loading";
  const isWeChat = /MicroMessenger/i.test(navigator.userAgent);
  const browser = byId("wechat");
  browser.hidden = !isWeChat && !/FBAN|FBAV|Instagram|Line\\//i.test(navigator.userAgent);
  if (!isWeChat && !browser.hidden) byId("browser-hint").dataset.copy = "inApp";

  function links() {
    const fragment = location.hash;
    if (!fragment || fragment.length > 4150) return null;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const packed = /^#1\\.([A-Za-z0-9_-]{43})\\.([A-Za-z0-9_-]{1,512})$/.exec(fragment);
    let params;
    let verification;
    if (packed && packed[0] === fragment) {
      const bytes = atob(packed[1].replace(/-/g, "+").replace(/_/g, "/") + "=");
      if (bytes.length !== 32 || btoa(bytes).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=$/, "") !== packed[1]) return null;
      const hex = Array.from(bytes, byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("");
      const id = value => value.replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
      params = new URLSearchParams({ tripId: id(hex.slice(0, 32)), inviteId: id(hex.slice(32)), token: packed[2] });
      verification = appOrigin + compactPath + fragment;
    } else {
      params = new URLSearchParams(fragment.slice(1));
      const keys = [...params.keys()];
      if (keys.length !== 3 || new Set(keys).size !== 3 || !uuid.test(params.get("tripId") ?? "") ||
          !uuid.test(params.get("inviteId") ?? "") || !params.get("token")) return null;
    }
    const original = appOrigin + appPath + "#" + params.toString();
    return { original, verification: verification ?? original, targeted: /^tml1_[a-f0-9]{64}$/.test(params.get("token")) };
  }

  function setText(id, value) {
    const node = byId(id);
    node.textContent = typeof value === "string" ? value : "";
    node.hidden = !node.textContent;
  }

  function paint() {
    const words = labels[language];
    document.documentElement.lang = language;
    document.title = "Trip.XO · " + words.valid;
    byId("language").textContent = words.toggle;
    for (const element of document.querySelectorAll("[data-copy]")) element.textContent = words[element.dataset.copy];
    const showCard = state === "valid" && summary;
    const usable = state === "valid" || state === "temporary" || state === "targeted";
    heading.textContent = showCard && summary.issuerName ? words.issuer.replace("{name}", summary.issuerName) : words.title;
    status.textContent = state === "valid" ? "" : words[state] +
      (state === "expired" || state === "unavailable" ? " " + words.help : "");
    status.hidden = !status.textContent;
    accept.hidden = !usable;
    handoff.hidden = !usable || !openPasteRoute;
    fallback.hidden = !usable;
    byId("install").hidden = !usable;
    card.hidden = !showCard;
    const stats = byId("stats");
    stats.replaceChildren();
    stats.hidden = true;
    if (showCard) {
      setText("trip", summary.tripName);
      setText("destination", summary.destination);
      const day = value => typeof value === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(value)
        ? new Date(value + "T00:00:00Z") : undefined;
      const start = day(summary.startDate);
      const end = day(summary.endDate);
      const format = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" });
      const valid = date => date instanceof Date && Number.isFinite(date.getTime());
      const from = valid(start);
      const to = valid(end);
      const duration = from && to && end >= start ? Math.round((end - start) / 86400000) + 1 : undefined;
      setText("dates", from && to && end >= start
        ? (typeof format.formatRange === "function" ? format.formatRange(start, end) : format.format(start) + " – " + format.format(end))
        : from ? format.format(start) : to ? format.format(end) : undefined);
      const joined = Number.isInteger(summary.people) && summary.joined > summary.people ? undefined : summary.joined;
      for (const [key, value] of [["days", duration], ["people", summary.people], ["joined", joined]]) {
        if (!Number.isSafeInteger(value) || value < 0) continue;
        const tile = document.createElement("div");
        tile.className = "stat";
        const label = document.createElement("dt");
        label.textContent = words[key];
        const amount = document.createElement("dd");
        amount.textContent = new Intl.NumberFormat(language).format(value);
        tile.append(label, amount);
        stats.append(tile);
      }
      stats.hidden = !stats.childElementCount;
      card.hidden = byId("trip").hidden && byId("destination").hidden && byId("dates").hidden && stats.hidden;
    }
    document.querySelector("output").textContent = copyState ? words[copyState] : "";
  }

  byId("language").addEventListener("click", () => {
    language = language === "en" ? "zh-Hans" : "en";
    paint();
  });
  let existing;
  let activeRead;
  byId("copy").addEventListener("click", async () => {
    const link = existing;
    if (!link || (state !== "valid" && state !== "temporary" && state !== "targeted")) return;
    try {
      await navigator.clipboard.writeText(link.original);
      if (existing === link) copyState = "copied";
    } catch { if (existing === link) copyState = "copyFailed"; }
    paint();
  });

  function refresh() {
    activeRead?.abort();
    activeRead = undefined;
    accept.removeAttribute("href");
    summary = undefined;
    copyState = undefined;
    try { existing = links(); } catch { existing = null; }
    if (!existing) { state = "unavailable"; paint(); return; }
    accept.href = openPasteRoute ? "otrmobile://" + appPath : existing.original;
    // Targeted links disclose no preview before sign-in. Leave verification to the App.
    if (existing.targeted) { state = "targeted"; paint(); return; }
    state = "loading";
    paint();
    const read = new AbortController();
    activeRead = read;
    const timeout = setTimeout(() => read.abort(), 3500);
    fetch(${JSON.stringify(previewPath)}, {
      method: "POST", cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      signal: read.signal,
      body: JSON.stringify({ link: existing.verification }),
    }).then(async response => {
      if (activeRead !== read) return;
      if (response.status === 404) { state = "unavailable"; return; }
      if (!response.ok) { state = "temporary"; return; }
      const result = await response.json();
      if (activeRead !== read) return;
      summary = result;
      state = result.status === "VALID" ? "valid" : result.status === "EXPIRED" ? "expired" : "temporary";
    }).catch(() => { if (activeRead === read) state = "temporary"; }).finally(() => {
      clearTimeout(timeout);
      if (activeRead === read) paint();
    });
  }
  addEventListener("hashchange", refresh);
  addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  refresh();
})();`;
}

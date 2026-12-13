// Home-screen map of all facilities in the database, limited to Abia State.
window.FacilityMap = (() => {
  const C = window.APP_CONFIG;
  const ABIA = window.ABIA_BOUNDARY || [];
  let map, layer, legendEl, abiaBounds, lastFitKey = "";
  let card, expandBtn, expanded = false;

  const ICON_EXPAND = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';

  // Full-screen map. Uses a CSS overlay (works on iPhone, where element fullscreen doesn't),
  // and a history entry so the phone's Back button closes it.
  function setExpanded(on, fromHistory = false) {
    if (!card || on === expanded) return;
    expanded = on;
    card.classList.toggle("expanded", on);
    document.body.classList.toggle("map-open", on);
    expandBtn.innerHTML = on ? ICON_CLOSE : ICON_EXPAND;
    expandBtn.title = on ? "Close full-screen map" : "Expand map";
    expandBtn.setAttribute("aria-label", expandBtn.title);
    if (on && !fromHistory) history.pushState({ mapExpanded: true }, "");
    if (!on && !fromHistory && history.state?.mapExpanded) history.back();
    setTimeout(() => {
      map.invalidateSize();
      // Re-fit to the new size: the whole state, or the filtered results.
      const b = layer.getBounds();
      if (lastFitKey !== "all" && b.isValid()) map.fitBounds(b, { padding: [28, 28], maxZoom: 15 });
      else map.fitBounds(abiaBounds);
    }, 60);
  }
  addEventListener("popstate", () => { if (expanded) setExpanded(false, true); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && expanded) setExpanded(false); });

  // ---------- symbols: shape = facility type, colour = license status ----------
  const UNKNOWN_COLOR = "#9ca3af";
  const statusColor = (status) => C.licenseStatusColors?.[status] || UNKNOWN_COLOR;
  const typeShape = (type) => C.facilityTypeShapes?.[type] || "circle";

  const star = (() => {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 4.2 : 9.2, a = -Math.PI / 2 + (i * Math.PI) / 5;
      pts.push(`${(10 + r * Math.cos(a)).toFixed(2)},${(10.6 + r * Math.sin(a)).toFixed(2)}`);
    }
    return pts.join(" ");
  })();
  const SHAPES = {
    circle: (a) => `<circle cx="10" cy="10" r="7.6" ${a}/>`,
    square: (a) => `<rect x="2.8" y="2.8" width="14.4" height="14.4" rx="1.5" ${a}/>`,
    triangle: (a) => `<polygon points="10,1.6 18.6,17.4 1.4,17.4" stroke-linejoin="round" ${a}/>`,
    diamond: (a) => `<polygon points="10,1.2 18.8,10 10,18.8 1.2,10" stroke-linejoin="round" ${a}/>`,
    star: (a) => `<polygon points="${star}" stroke-linejoin="round" ${a}/>`,
  };

  // Inline SVG symbol, reused by the map, legend and list.
  function symbol(type, status, size = 20, { shape, color } = {}) {
    const draw = SHAPES[shape || typeShape(type)] || SHAPES.circle;
    const fill = color || statusColor(status);
    return `<svg class="sym" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true">` +
      draw(`fill="${fill}" stroke="#fff" stroke-width="1.8"`) + `</svg>`;
  }

  // Ray-casting point-in-polygon against the Abia boundary.
  function inAbia(lat, lng) {
    if (!ABIA.length) return true;
    let inside = false;
    for (let i = 0, j = ABIA.length - 1; i < ABIA.length; j = i++) {
      const [yi, xi] = ABIA[i], [yj, xj] = ABIA[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // ---------- "my location" ----------
  const ICON_LOCATE = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  let notify = () => {}, locateBtn, meLayer;

  function locate() {
    if (!("geolocation" in navigator)) return notify("Location isn't available on this device.");
    locateBtn.classList.add("busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locateBtn.classList.remove("busy");
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        meLayer.clearLayers();
        L.circle([lat, lng], { radius: accuracy, color: "#2563eb", weight: 1, fillColor: "#2563eb", fillOpacity: 0.12, interactive: false }).addTo(meLayer);
        L.circleMarker([lat, lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 })
          .bindTooltip(`You are here (±${Math.round(accuracy)} m)`).addTo(meLayer);
        if (!inAbia(lat, lng)) {
          notify("You're outside Abia State, so the map can't centre on you.");
          return;
        }
        map.setView([lat, lng], Math.max(map.getZoom(), 16));
      },
      (err) => {
        locateBtn.classList.remove("busy");
        notify(err.code === 1
          ? "Location permission is off. Allow location for this app in your phone or browser settings."
          : "Couldn't get your location. Move to an open area and try again.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  }

  function init(el, legend, opts = {}) {
    if (opts.notify) notify = opts.notify;
    if (!window.L) {
      el.innerHTML = '<p class="hint" style="padding:12px">Map unavailable.</p>';
      return;
    }
    legendEl = legend;
    card = el.closest(".map-card");
    abiaBounds = L.latLngBounds(ABIA);
    map = L.map(el, {
      maxBounds: abiaBounds.pad(0.08),   // can't pan away from Abia
      maxBoundsViscosity: 1,
      minZoom: 8,
    });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      bounds: abiaBounds.pad(0.1),       // don't download tiles outside the state
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Boundary: geoBoundaries',
    }).addTo(map);

    if (ABIA.length) {
      // Grey out everything outside Abia, and outline the state.
      const world = [[-90, -180], [-90, 180], [90, 180], [90, -180]];
      L.polygon([world, ABIA], { stroke: false, fillColor: "#1b2420", fillOpacity: 0.35, interactive: false }).addTo(map);
      L.polygon(ABIA, { color: "#0b6b3a", weight: 2, fill: false, interactive: false }).addTo(map);
    }
    layer = L.featureGroup().addTo(map);
    map.fitBounds(abiaBounds);
    map.setMinZoom(8);

    const Fit = L.Control.extend({
      options: { position: "topright" },
      onAdd() {
        const b = L.DomUtil.create("button", "map-fit");
        b.type = "button";
        b.title = "Show all of Abia State";
        b.textContent = "⤢";
        L.DomEvent.on(b, "click", (e) => { L.DomEvent.stop(e); map.fitBounds(abiaBounds); });
        return b;
      },
    });
    map.addControl(new Fit());

    const Expand = L.Control.extend({
      options: { position: "topright" },
      onAdd() {
        expandBtn = L.DomUtil.create("button", "map-fit map-expand");
        expandBtn.type = "button";
        expandBtn.innerHTML = ICON_EXPAND;
        expandBtn.title = "Expand map";
        expandBtn.setAttribute("aria-label", "Expand map");
        L.DomEvent.on(expandBtn, "click", (e) => { L.DomEvent.stop(e); setExpanded(!expanded); });
        return expandBtn;
      },
    });
    map.addControl(new Expand());

    meLayer = L.layerGroup().addTo(map);
    const Locate = L.Control.extend({
      options: { position: "topleft" },
      onAdd() {
        locateBtn = L.DomUtil.create("button", "map-fit map-locate");
        locateBtn.type = "button";
        locateBtn.innerHTML = ICON_LOCATE;
        locateBtn.title = "Zoom to my location";
        locateBtn.setAttribute("aria-label", "Zoom to my location");
        L.DomEvent.on(locateBtn, "click", (e) => { L.DomEvent.stop(e); locate(); });
        return locateBtn;
      },
    });
    map.addControl(new Locate());
  }

  // records: already filtered list; popupHtml(r) builds popup content; onOpen(id) opens a record.
  function update(records, { popupHtml, onOpen, filtered }) {
    if (!map) return;
    map.invalidateSize();
    layer.clearLayers();
    const counts = { type: {}, status: {} };
    for (const r of records) {
      if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) continue;
      counts.type[r.facilityType] = (counts.type[r.facilityType] || 0) + 1;
      counts.status[r.licenseStatus] = (counts.status[r.licenseStatus] || 0) + 1;
      const m = L.marker([r.lat, r.lng], {
        icon: L.divIcon({
          className: "fac-marker",
          html: symbol(r.facilityType, r.licenseStatus, 22),
          iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -10],
        }),
        title: r.stationName,
        riseOnHover: true,
      });
      m.bindPopup(() => popupHtml(r), { maxWidth: 240 });
      m.on("popupopen", (e) => {
        e.popup.getElement()?.querySelector("[data-open]")?.addEventListener("click", () => { setExpanded(false); onOpen(r.id); });
      });
      m.addTo(layer);
    }

    // Zoom to results when a search/filter narrows them; otherwise show the whole state.
    const key = filtered ? records.map((r) => r.id).join(",") : "all";
    if (key !== lastFitKey) {
      lastFitKey = key;
      const b = layer.getBounds();
      if (filtered && b.isValid()) map.fitBounds(b, { padding: [28, 28], maxZoom: 15 });
      else map.fitBounds(abiaBounds);
    }

    if (legendEl) {
      const others = Object.keys(counts.status).filter((s) => !C.licenseStatusColors?.[s]);
      const otherCount = others.reduce((n, s) => n + counts.status[s], 0);
      const statusItems = C.licenseStatuses.map((s) => [s, statusColor(s), counts.status[s] || 0]);
      if (otherCount) statusItems.push(["Other status", UNKNOWN_COLOR, otherCount]);
      legendEl.innerHTML = `
        <div class="legend-group"><span class="legend-title">License status (colour)</span>
          ${statusItems.map(([s, c, n]) => `
            <span class="legend-item">${symbol(null, null, 14, { shape: "circle", color: c })}${s} <b>${n}</b></span>`).join("")}
        </div>
        <div class="legend-group"><span class="legend-title">Facility type (shape)</span>
          ${C.facilityTypes.map((t) => `
            <span class="legend-item">${symbol(t, null, 14, { color: "#6b7280" })}${t} <b>${counts.type[t] || 0}</b></span>`).join("")}
        </div>`;
    }
  }

  return { init, update, inAbia, symbol, statusColor, collapse: () => setExpanded(false), refresh: () => map?.invalidateSize() };
})();

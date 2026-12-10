// Home-screen map of all facilities in the database, limited to Abia State.
window.FacilityMap = (() => {
  const C = window.APP_CONFIG;
  const ABIA = window.ABIA_BOUNDARY || [];
  let map, layer, legendEl, abiaBounds, lastFitKey = "";

  const color = (type) => C.facilityTypeColors[type] || "#555";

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

  function init(el, legend) {
    if (!window.L) {
      el.innerHTML = '<p class="hint" style="padding:12px">Map unavailable.</p>';
      return;
    }
    legendEl = legend;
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
    map.setMinZoom(Math.max(8, map.getBoundsZoom(abiaBounds.pad(0.08)) - 0));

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
  }

  // records: already filtered list; popupHtml(r) builds popup content; onOpen(id) opens a record.
  function update(records, { popupHtml, onOpen, filtered }) {
    if (!map) return;
    map.invalidateSize();
    layer.clearLayers();
    const counts = {};
    for (const r of records) {
      if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) continue;
      counts[r.facilityType] = (counts[r.facilityType] || 0) + 1;
      const m = L.circleMarker([r.lat, r.lng], {
        radius: 7, weight: 1.5, color: "#fff", fillColor: color(r.facilityType), fillOpacity: 0.95,
      });
      m.bindPopup(() => popupHtml(r), { maxWidth: 240 });
      m.on("popupopen", (e) => {
        e.popup.getElement()?.querySelector("[data-open]")?.addEventListener("click", () => onOpen(r.id));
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
      legendEl.innerHTML = C.facilityTypes.map((t) => `
        <span class="legend-item"><i style="background:${color(t)}"></i>${t} <b>${counts[t] || 0}</b></span>`).join("");
    }
  }

  return { init, update, inAbia, refresh: () => map?.invalidateSize() };
})();

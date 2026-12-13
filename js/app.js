(() => {
  const C = window.APP_CONFIG;
  const $ = (sel) => document.querySelector(sel);

  // ---------- state ----------
  let editingId = null;          // id of record being edited, or null for new
  let photos = [null, null];     // Blob | null for each slot
  let photoChanged = [false, false]; // replaced in this editing session?
  let gps = { lat: null, lng: null, accuracy: null, capturedAt: null };
  let gpsWatch = null;
  let gpsTimer = null;
  const objectUrls = new Set();

  // ---------- helpers ----------
  const uid = () =>
    (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  function toast(msg, ms = 2500) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), ms);
  }

  function url(blob) {
    const u = URL.createObjectURL(blob);
    objectUrls.add(u);
    return u;
  }
  function releaseUrls() {
    objectUrls.forEach((u) => URL.revokeObjectURL(u));
    objectUrls.clear();
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function slug(s) {
    return String(s || "facility").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  }

  function download(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function stamp() {
    return new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  }

  // ---------- build static options ----------
  function chips(container, name, values) {
    container.innerHTML = values.map((v) => `
      <label class="chip">
        <input type="radio" name="${name}" value="${esc(v)}" />
        <span>${esc(v)}</span>
      </label>`).join("");
  }
  chips($("#typeOptions"), "facilityType", C.facilityTypes);
  chips($("#licenseOptions"), "licenseStatus", C.licenseStatuses);
  $("#lga").insertAdjacentHTML("beforeend", C.lgas.map((l) => `<option>${esc(l)}</option>`).join(""));
  $("#filterType").insertAdjacentHTML("beforeend", C.facilityTypes.map((t) => `<option>${esc(t)}</option>`).join(""));

  // ---------- officer identity ----------
  // The field officer is always the signed-in Supabase user (name comes from their profile).
  const configured = window.Cloud.enabled;
  const currentOfficer = () => Cloud.user()?.fullName || "";
  const mine = (r) => !r.ownerId || r.ownerId === Cloud.user()?.id;

  function timeAgo(iso) {
    if (!iso) return "never";
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(iso).toLocaleDateString();
  }

  async function renderSyncStatus() {
    if (!Cloud.user()) return;
    const st = Cloud.state();
    const pending = (await DB.all()).filter((r) => mine(r) && r.syncStatus !== "synced").length;
    let msg;
    if (st.syncing) msg = "Syncing…";
    else if (!navigator.onLine) msg = pending ? `Offline · ${pending} waiting to upload` : "Offline · all uploaded";
    else if (st.lastError) msg = `Sync problem: ${st.lastError}`;
    else msg = pending ? `${pending} waiting to upload` : `All uploaded · updated ${timeAgo(st.lastFetchAt || st.lastSyncAt)}`;
    $("#syncStatus").textContent = msg;
    $("#syncBtn").disabled = st.syncing || !navigator.onLine;
    $("#syncBtn").textContent = st.syncing ? "Syncing…" : "Sync now";
  }

  // Upload this phone's pending records, then refresh the shared copy of the database.
  // The full download runs at most every 5 minutes unless forced or something was just uploaded.
  const FETCH_EVERY_MS = 5 * 60 * 1000;
  async function sync({ quiet = true, force = false } = {}) {
    if (!configured || !Cloud.user()) return;
    const res = await Cloud.syncAll();
    // Online but couldn't get a session yet (token still renewing after being offline): retry soon.
    clearTimeout(sync.retry);
    if (res.skipped && navigator.onLine) {
      sync.attempts = (sync.attempts || 0) + 1;
      if (sync.attempts <= 5) sync.retry = setTimeout(() => sync(), 3000 * sync.attempts);
    } else {
      sync.attempts = 0;
    }
    syncAvatar({ force });
    const last = Date.parse(Cloud.state().lastFetchAt || 0) || 0;
    let fetchError = null;
    if (force || res.synced > 0 || Date.now() - last > FETCH_EVERY_MS) {
      try { await Cloud.fetchAll(); } catch (err) { fetchError = err; console.warn("Download failed", err); }
    }
    if (!$("#listView").hidden) renderList();
    if (!quiet && !res.skipped) {
      if (fetchError) toast("Could not download facilities: " + fetchError.message, 4000);
      else toast(res.failed ? `${res.synced} uploaded, ${res.failed} failed` : res.synced ? `${res.synced} uploaded` : "Up to date");
    }
  }

  if (!configured) {
    $("#loginError").textContent = "Server not configured: add the Supabase URL and anon key in js/supabase-config.js.";
    $("#loginForm button").disabled = true;
  } else {
    Cloud.init({ onSignedOut: () => showLogin(), onSessionRestored: () => sync() });
    Cloud.onChange(renderSyncStatus);
    $("#syncBtn").addEventListener("click", () => sync({ quiet: false, force: true }));
    addEventListener("online", () => sync());
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
    setInterval(() => sync(), 60000);
    setInterval(renderSyncStatus, 30000);

    $("#loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector("button");
      $("#loginError").textContent = "";
      if (!navigator.onLine) { $("#loginError").textContent = "You're offline. Connect to sign in."; return; }
      btn.disabled = true;
      btn.textContent = "Signing in…";
      try {
        await Cloud.signIn($("#loginEmail").value.trim(), $("#loginPassword").value);
        $("#loginPassword").value = "";
        showList();
        sync({ force: true });
      } catch (err) {
        $("#loginError").textContent = /invalid/i.test(err.message) ? "Wrong email or password." : err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = "Sign in";
      }
    });

    $("#signOutBtn").addEventListener("click", async () => {
      const pending = (await DB.all()).filter((r) => mine(r) && r.syncStatus !== "synced").length;
      const msg = pending
        ? `${pending} record(s) haven't uploaded yet. They stay on this phone and upload the next time you sign in. Sign out?`
        : "Sign out?";
      if (!confirm(msg)) return;
      await Cloud.signOut();
      showLogin();
    });
  }

  function setHeader(title, logo = false) {
    $("#title").textContent = title;
    $("#brandLogo").hidden = !logo;
  }

  // ---------- profile picture ----------
  // Kept on the phone (so it shows offline) and in Supabase Storage (avatars/<user id>/avatar.jpg).
  const avatarKey = () => `avatar:${Cloud.user()?.id}`;
  const avatarPendingKey = () => `avatarPending:${Cloud.user()?.id}`;
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };
  const avatarVersionKey = () => `avatarVersion:${Cloud.user()?.id}`;
  let avatarLastCheck = 0; // when we last compared with the server copy

  function renderAvatar() {
    const name = currentOfficer();
    const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
    const data = store.get(avatarKey());
    $("#avatarImg").hidden = !data;
    if (data) $("#avatarImg").src = data; else $("#avatarImg").removeAttribute("src");
    $("#avatarInitials").hidden = Boolean(data);
    $("#avatarInitials").textContent = initials || "?";
  }

  // Centre-crop to a 256px square JPEG data URL.
  async function squareAvatar(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const side = Math.min(bmp.width, bmp.height);
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
    bmp.close?.();
    return c.toDataURL("image/jpeg", 0.85);
  }

  const dataUrlToBlob = (u) => fetch(u).then((r) => r.blob());
  const blobToDataUrl = (b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });

  // Upload a new picture taken on this device, or pull a newer one set on another device.
  // Returns an error message if the upload failed, otherwise null.
  async function syncAvatar({ force = false } = {}) {
    if (!Cloud.user() || !navigator.onLine) return null;
    const data = store.get(avatarKey());
    if (data && store.get(avatarPendingKey())) {
      try {
        await Cloud.uploadAvatar(await dataUrlToBlob(data));
        store.set(avatarPendingKey(), null);
        store.set(avatarVersionKey(), await Cloud.avatarVersion().catch(() => null));
        return null;
      } catch (err) {
        console.warn("Avatar upload failed", err);
        return err.message;
      }
    }
    // Compare with the server copy at most every 5 minutes (or when asked).
    if (!force && Date.now() - avatarLastCheck < FETCH_EVERY_MS) return null;
    avatarLastCheck = Date.now();
    try {
      const version = await Cloud.avatarVersion();
      if (version && version !== store.get(avatarVersionKey())) {
        const blob = await Cloud.downloadAvatar();
        if (blob) {
          store.set(avatarKey(), await blobToDataUrl(blob));
          store.set(avatarVersionKey(), version);
          renderAvatar();
        }
      }
    } catch (err) {
      console.warn("Avatar check failed", err);
    }
    return null;
  }

  $("#avatarBtn").addEventListener("click", () => $("#avatarInput").click());
  $("#avatarInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const btn = $("#avatarBtn");
    btn.classList.add("busy");
    try {
      const data = await squareAvatar(file);
      store.set(avatarKey(), data);
      store.set(avatarPendingKey(), "1");
      renderAvatar();
      if (navigator.onLine) {
        const error = await syncAvatar();
        toast(error ? `Picture saved on this phone, but upload failed: ${error}` : "Profile picture updated", error ? 6000 : 2500);
      } else {
        toast("Picture saved · uploads when online");
      }
    } catch (err) {
      console.error(err);
      toast("Could not use that picture. Try another.");
    } finally {
      btn.classList.remove("busy");
    }
  });

  function showLogin() {
    FacilityMap.collapse();
    closeLightbox();
    stopGps();
    avatarLastCheck = 0;
    ["#listView", "#formView", "#detailView", "#backBtn"].forEach((s) => ($(s).hidden = true));
    $("#loginView").hidden = false;
    setHeader("");
  }

  // ---------- network indicator ----------
  function updateNet() {
    const el = $("#netStatus");
    el.textContent = navigator.onLine ? "Online" : "Offline";
    el.className = "net " + (navigator.onLine ? "on" : "off");
  }
  addEventListener("online", () => { updateNet(); renderSyncStatus(); });
  addEventListener("offline", () => { updateNet(); renderSyncStatus(); });
  updateNet();

  // ---------- views ----------
  function showList() {
    stopGps();
    releaseUrls();
    if (!configured || !Cloud.user()) return showLogin();
    $("#accountName").textContent = currentOfficer();
    $("#loginView").hidden = true;
    $("#formView").hidden = true;
    $("#detailView").hidden = true;
    $("#listView").hidden = false;
    $("#backBtn").hidden = true;
    setHeader("Abia State Asset Register", true);
    renderAvatar();
    checkDraft();
    backfillThumbs();
    renderList();
    scrollTo(0, 0);
  }

  // Put saved values (a record or a draft) into the form.
  function fillForm(v) {
    const form = $("#recordForm");
    form.elements.facilityType.value = v.facilityType || "";
    form.elements.licenseStatus.value = v.licenseStatus || "";
    $("#stationName").value = v.stationName || "";
    $("#lga").value = v.lga || "";
    $("#address").value = v.address || "";
    $("#lat").value = v.lat ?? "";
    $("#lng").value = v.lng ?? "";
    $("#licenseNo").value = v.licenseNo || "";
    $("#licenseExpiry").value = v.licenseExpiry || "";
    $("#remarks").value = v.remarks || "";
    $("#accuracy").textContent = v.accuracy != null ? `±${Math.round(v.accuracy)} m` : (v.lat != null && v.lat !== "" ? "manual entry" : "—");
    document.querySelectorAll(".photo-slot").forEach((slot, i) => setSlotPreview(slot, photos[i]));
  }

  async function showForm(id = null, draft = null) {
    if (!Cloud.user()) return showLogin();
    if (draft) id = draft.editingId || null;
    editingId = id;
    photos = [null, null];
    photoChanged = [false, false];
    gps = { lat: null, lng: null, accuracy: null, capturedAt: null };
    const form = $("#recordForm");
    form.reset();
    $("#formError").textContent = "";
    $("#gpsStatus").textContent = "";
    $("#accuracy").textContent = "—";
    document.querySelectorAll(".photo-slot").forEach((slot) => setSlotPreview(slot, null));

    if (draft) {
      gps = draft.gps || gps;
      photos = draft.photos || [null, null];
      photoChanged = draft.photoChanged || [false, false];
      fillForm({ ...draft.values, accuracy: gps.accuracy });
    } else if (id) {
      const r = await DB.get(id);
      if (!r) return showList();
      gps = { lat: r.lat, lng: r.lng, accuracy: r.accuracy, capturedAt: r.gpsCapturedAt };
      photos = [r.photo1 || null, r.photo2 || null];
      fillForm(r);
    }

    // Officers can't delete records that are already on the server (audit trail).
    const rec = id ? await DB.get(id) : null;
    $("#deleteBtn").hidden = !id || rec?.syncStatus === "synced";
    $("#listView").hidden = true;
    $("#detailView").hidden = true;
    $("#formView").hidden = false;
    $("#backBtn").hidden = false;
    setHeader(id ? "Edit facility" : "New facility");
    scrollTo(0, 0);
  }

  $("#newBtn").addEventListener("click", async () => {
    const d = await DB.draftGet(draftKey()).catch(() => null);
    if (d && !d.editingId) { toast("Continuing your unfinished facility"); return showForm(null, d); }
    showForm();
  });

  // ---------- drafts: the form survives the app being closed ----------
  // Android can close the app to free memory while the camera is open; the form is saved
  // to the phone as it's filled in and comes back when the app reopens.
  const draftKey = () => `draft:${Cloud.user()?.id}`;
  let draftTimer;
  function formValues() {
    const f = $("#recordForm").elements;
    return {
      facilityType: f.facilityType.value, licenseStatus: f.licenseStatus.value,
      stationName: $("#stationName").value, lga: $("#lga").value, address: $("#address").value,
      lat: $("#lat").value, lng: $("#lng").value, licenseNo: $("#licenseNo").value,
      licenseExpiry: $("#licenseExpiry").value, remarks: $("#remarks").value,
    };
  }
  async function saveDraftNow() {
    clearTimeout(draftTimer);
    if ($("#formView").hidden || !Cloud.user()) return;
    const values = formValues();
    const hasContent = photos.some(Boolean) || Object.entries(values).some(([k, v]) => v && k !== "lga");
    if (!hasContent) return;
    await DB.draftPut({ key: draftKey(), editingId, values, gps, photos, photoChanged, savedAt: Date.now() }).catch(() => {});
  }
  const saveDraftSoon = () => { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraftNow, 400); };
  async function clearDraft() {
    clearTimeout(draftTimer);
    await DB.draftDelete(draftKey()).catch(() => {});
  }
  $("#recordForm").addEventListener("input", saveDraftSoon);
  $("#recordForm").addEventListener("change", saveDraftSoon);
  // Opening the camera sends the app to the background: save immediately.
  document.addEventListener("visibilitychange", () => { if (document.hidden) saveDraftNow(); });
  addEventListener("pagehide", () => saveDraftNow());

  // Records saved before thumbnails existed: make theirs once, one at a time, in the background.
  let backfilling = false;
  async function backfillThumbs() {
    if (backfilling) return;
    backfilling = true;
    let made = 0;
    try {
      for (const r of await DB.all()) {
        if (r.thumb1 || !r.photo1) continue;
        const thumb1 = await makeThumb(r.photo1).catch(() => null);
        const latest = await DB.get(r.id);
        if (thumb1 && latest) { await DB.put({ ...latest, thumb1 }); made++; }
      }
    } finally {
      backfilling = false;
    }
    if (made && !$("#listView").hidden) renderList();
  }

  let draftChecked = false;
  async function checkDraft() {
    const d = Cloud.user() ? await DB.draftGet(draftKey()).catch(() => null) : null;
    $("#draftBanner").hidden = !d;
    if (!d) return;
    $("#draftName").textContent = `${d.values?.stationName || "Untitled"}${d.editingId ? " (edit)" : ""} · saved ${timeAgo(new Date(d.savedAt).toISOString())}`;
    // First open after the app was closed mid-form: go straight back to it.
    if (!draftChecked && Date.now() - d.savedAt < 30 * 60 * 1000) {
      draftChecked = true;
      toast("Restored your unfinished facility");
      showForm(null, d);
    }
    draftChecked = true;
  }
  $("#draftContinue").addEventListener("click", async () => {
    const d = await DB.draftGet(draftKey()).catch(() => null);
    if (d) showForm(null, d); else checkDraft();
  });
  $("#draftDiscard").addEventListener("click", async () => {
    if (!confirm("Discard the unfinished facility?")) return;
    await clearDraft();
    checkDraft();
  });
  $("#backBtn").addEventListener("click", () => {
    if (!$("#formView").hidden) {
      if (!confirm("Leave this form? Unsaved changes will be lost.")) return;
      clearDraft();
    }
    showList();
  });

  // ---------- full-screen photo viewer ----------
  const lb = { srcs: [], captions: [], i: 0, open: false };
  function lbShow() {
    $("#lbImg").src = lb.srcs[lb.i];
    $("#lbStage").classList.remove("zoomed");
    const many = lb.srcs.length > 1;
    $("#lbPrev").hidden = $("#lbNext").hidden = !many;
    $("#lbCaption").textContent = `${lb.captions[lb.i] || `Photo ${lb.i + 1}`}${many ? ` · ${lb.i + 1} of ${lb.srcs.length}` : ""} · tap to zoom`;
  }
  function openLightbox(srcs, index = 0, captions = []) {
    if (!srcs.length) return;
    Object.assign(lb, { srcs, captions, i: Math.max(0, index) });
    lbShow();
    $("#lightbox").hidden = false;
    document.body.classList.add("lb-open");
    if (!lb.open) history.pushState({ lightbox: true }, ""); // phone Back closes it
    lb.open = true;
  }
  function closeLightbox(fromHistory = false) {
    if (!lb.open) return;
    lb.open = false;
    $("#lightbox").hidden = true;
    $("#lbImg").removeAttribute("src");
    document.body.classList.remove("lb-open");
    if (!fromHistory && history.state?.lightbox) history.back();
  }
  const lbStep = (d) => { lb.i = (lb.i + d + lb.srcs.length) % lb.srcs.length; lbShow(); };
  $("#lbClose").addEventListener("click", () => closeLightbox());
  $("#lbPrev").addEventListener("click", () => lbStep(-1));
  $("#lbNext").addEventListener("click", () => lbStep(1));
  // Tap the photo: toggle between fit-to-screen and full size (scroll to look around).
  $("#lbImg").addEventListener("click", (e) => { e.stopPropagation(); $("#lbStage").classList.toggle("zoomed"); });
  // Tap the dark background: close.
  $("#lbStage").addEventListener("click", (e) => { if (e.target === e.currentTarget && !e.currentTarget.classList.contains("zoomed")) closeLightbox(); });
  addEventListener("popstate", () => closeLightbox(true));
  addEventListener("keydown", (e) => {
    if (!lb.open) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowLeft") lbStep(-1);
    if (e.key === "ArrowRight") lbStep(1);
  });
  // Swipe left/right between photos (when not zoomed).
  let touchX = null;
  $("#lbStage").addEventListener("touchstart", (e) => { touchX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  $("#lbStage").addEventListener("touchend", (e) => {
    if (touchX == null || $("#lbStage").classList.contains("zoomed") || lb.srcs.length < 2) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) lbStep(dx < 0 ? 1 : -1);
    touchX = null;
  });

  // Saved record: tap a photo on the details page.
  $("#dPhotos").addEventListener("click", (e) => {
    const img = e.target.closest("img");
    if (!img) return;
    const imgs = [...$("#dPhotos").querySelectorAll("img")];
    openLightbox(imgs.map((im) => im.src), imgs.indexOf(img), [`${$("#dName").textContent} · Photo 1`, `${$("#dName").textContent} · Photo 2`]);
  });

  // ---------- detail view (any facility in the database) ----------
  async function findFacility(id) {
    const local = await DB.get(id);
    if (local && mine(local)) return { ...(await DB.remoteGet(id)), ...local, officerId: Cloud.user()?.id, local: true };
    const remote = await DB.remoteGet(id);
    return remote ? { ...remote, local: false } : null;
  }

  async function showDetail(id) {
    FacilityMap.collapse();
    closeLightbox();
    const r = await findFacility(id);
    if (!r) return toast("Record not found");
    releaseUrls();
    $("#dName").textContent = r.stationName;
    const badge = $("#dBadge");
    badge.textContent = r.licenseStatus;
    badge.className = "badge";
    badge.style.setProperty("--c", FacilityMap.statusColor(r.licenseStatus));
    const fields = [
      ["Facility type", r.facilityType],
      ["LGA", r.lga],
      ["Address", r.address],
      ["Coordinates", `${r.lat.toFixed(6)}, ${r.lng.toFixed(6)}`],
      ["License no.", r.licenseNo],
      ["License expiry", r.licenseExpiry],
      ["Remarks", r.remarks],
      ["Field officer", r.officer],
      ["Captured", r.createdAt ? new Date(r.createdAt).toLocaleString() : ""],
    ];
    if (r.local && r.syncStatus !== "synced") fields.push(["Upload", r.syncStatus === "error" ? `Failed: ${r.syncError}` : "Waiting to upload"]);
    $("#dFields").innerHTML = fields.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    $("#dDirections").href = `https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lng}`;
    $("#dEdit").hidden = !r.local;
    $("#dEdit").onclick = () => showForm(r.id);

    // Photos: from this phone if we have them, otherwise temporary links from the server.
    const box = $("#dPhotos");
    const note = $("#dPhotoNote");
    note.textContent = "";
    if (r.photo1 || r.photo2) {
      box.innerHTML = [r.photo1, r.photo2].filter(Boolean).map((b) => `<img src="${url(b)}" alt="Facility photo (tap to enlarge)" />`).join("");
    } else if (!navigator.onLine) {
      box.innerHTML = "";
      note.textContent = "Photos load when you're online.";
    } else {
      box.innerHTML = "";
      note.textContent = "Loading photos…";
      Cloud.photoUrls([r.photo1Path, r.photo2Path]).then((urls) => {
        if ($("#detailView").hidden) return;
        box.innerHTML = [r.photo1Path, r.photo2Path].filter((p) => urls[p]).map((p) => `<img src="${esc(urls[p])}" alt="Facility photo (tap to enlarge)" />`).join("");
        note.textContent = box.innerHTML ? "" : "No photos available.";
      }).catch((err) => { note.textContent = "Could not load photos: " + err.message; });
    }

    $("#listView").hidden = true;
    $("#formView").hidden = true;
    $("#detailView").hidden = false;
    $("#backBtn").hidden = false;
    setHeader("Facility");
    scrollTo(0, 0);
  }

  // ---------- GPS ----------
  function stopGps() {
    if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch);
    clearTimeout(gpsTimer);
    gpsWatch = null;
    $("#gpsBtn").disabled = false;
  }

  $("#gpsBtn").addEventListener("click", () => {
    if (!("geolocation" in navigator)) {
      $("#gpsStatus").textContent = "GPS not available on this device. Enter coordinates manually.";
      return;
    }
    stopGps();
    let best = null;
    $("#gpsBtn").disabled = true;
    $("#gpsStatus").textContent = "Getting location… stand still outdoors for best accuracy.";

    const finish = (msg) => {
      stopGps();
      if (best) $("#gpsStatus").textContent = msg || `Location captured (±${Math.round(best.accuracy)} m).`;
    };

    gpsWatch = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (!best || accuracy < best.accuracy) {
          best = { lat: +latitude.toFixed(7), lng: +longitude.toFixed(7), accuracy };
          gps = { ...best, capturedAt: new Date(pos.timestamp).toISOString() };
          $("#lat").value = best.lat;
          $("#lng").value = best.lng;
          $("#accuracy").textContent = `±${Math.round(accuracy)} m`;
          $("#gpsStatus").textContent = `Improving fix… ±${Math.round(accuracy)} m`;
          saveDraftSoon();
        }
        if (accuracy <= C.gpsTargetAccuracy) finish();
      },
      (err) => {
        stopGps();
        const msgs = {
          1: "Location permission denied. Allow location access in your browser settings.",
          2: "Location unavailable. Move to an open area and try again.",
          3: "Location timed out. Try again.",
        };
        $("#gpsStatus").textContent = msgs[err.code] || err.message;
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: C.gpsTimeoutMs }
    );
    gpsTimer = setTimeout(() => finish(best ? `Best fix after ${C.gpsTimeoutMs / 1000}s: ±${Math.round(best.accuracy)} m.` : null), C.gpsTimeoutMs);
  });

  // Manual edits to coordinates clear the GPS accuracy figure.
  ["#lat", "#lng"].forEach((sel) =>
    $(sel).addEventListener("input", () => {
      gps.accuracy = null;
      gps.capturedAt = null;
      $("#accuracy").textContent = "manual entry";
    })
  );

  // ---------- photos ----------
  function setSlotPreview(slot, blob) {
    const img = slot.querySelector("img");
    slot.querySelector("[data-camera-label]").textContent = blob ? "Retake" : "Camera";
    if (blob) {
      img.src = url(blob);
      img.hidden = false;
      slot.classList.add("filled");
    } else {
      img.removeAttribute("src");
      img.hidden = true;
      slot.classList.remove("filled");
    }
  }

  // Pixel size of a JPEG or PNG from its header, without decoding the image.
  async function imageSize(file) {
    const buf = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    const dv = new DataView(buf.buffer);
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf.length > 24) return { w: dv.getUint32(16), h: dv.getUint32(20) }; // PNG
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return null; // not a JPEG
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: dv.getUint16(i + 5), w: dv.getUint16(i + 7) }; // start-of-frame
      }
      i += 2 + dv.getUint16(i + 2);
    }
    return null;
  }

  // Decode an image already shrunk to about `maxEdge`, instead of at full camera resolution.
  // A 50 MP photo decoded at full size needs ~200 MB, enough for Android to kill the app.
  // Only resizeWidth is given, so the aspect ratio is kept however the browser applies EXIF rotation;
  // the canvas step below trims anything still over the limit.
  async function decodeSmall(file, maxEdge) {
    const size = await imageSize(file).catch(() => null);
    const opts = { imageOrientation: "from-image" };
    if (size) {
      const s = Math.min(1, maxEdge / Math.max(size.w, size.h));
      if (s < 1) Object.assign(opts, { resizeWidth: Math.max(1, Math.round(size.w * s)), resizeQuality: "high" });
    }
    let bmp = await createImageBitmap(file, opts).catch(() => null);
    if (!bmp && opts.resizeWidth) bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
    if (bmp) return bmp;
    // Last resort for browsers without createImageBitmap support for this file.
    const u = URL.createObjectURL(file);
    try {
      return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = u; });
    } finally {
      URL.revokeObjectURL(u);
    }
  }

  // Small JPEG for list thumbnails, so the list never holds full photos in memory.
  async function makeThumb(blob, edge = 200) {
    if (!blob) return null;
    const src = await decodeSmall(blob, edge);
    const s = Math.min(1, edge / Math.max(src.width, src.height));
    const c = document.createElement("canvas");
    c.width = Math.round(src.width * s);
    c.height = Math.round(src.height * s);
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    src.close?.();
    const out = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.7));
    c.width = c.height = 0; // release the canvas memory now
    return out;
  }

  // source: "camera" (taken now, here) or "gallery" (picked from the phone; may be older/elsewhere).
  async function compress(file, source = "camera") {
    const src = await decodeSmall(file, C.photoMaxEdge);
    const bitmap = src.close ? src : null;
    const w = src.width, h = src.height;
    const scale = Math.min(1, C.photoMaxEdge / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);

    // Burn a small timestamp + coordinates into the photo as field evidence.
    // Gallery photos are labelled as such, with the file's own date, since they may not have
    // been taken at this place or time.
    const lat = $("#lat").value, lng = $("#lng").value;
    const text = source === "gallery"
      ? `Gallery · file date ${new Date(file.lastModified || Date.now()).toLocaleString()}`
      : `${new Date().toLocaleString()}${lat && lng ? `  ${lat}, ${lng}` : ""}`;
    const fs = Math.max(14, Math.round(canvas.width / 45));
    ctx.font = `${fs}px sans-serif`;
    const pad = fs * 0.5;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(0, canvas.height - fs - pad * 2, tw + pad * 2, fs + pad * 2);
    ctx.fillStyle = "#fff";
    ctx.fillText(text, pad, canvas.height - pad - fs * 0.15);

    bitmap?.close?.();
    const out = await new Promise((res) => canvas.toBlob(res, "image/jpeg", C.photoQuality));
    canvas.width = canvas.height = 0; // release the canvas memory now
    return out;
  }

  document.querySelectorAll(".photo-slot").forEach((slot) => {
    const i = +slot.dataset.slot;
    slot.querySelectorAll("input[type=file]").forEach((input) => input.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        photos[i] = await compress(file, input.dataset.source);
        photoChanged[i] = true;
        setSlotPreview(slot, photos[i]);
        saveDraftNow();
      } catch (err) {
        console.error(err);
        toast(/heic|heif/i.test(file.type + file.name)
          ? "This phone saved the photo as HEIC, which can't be read here. Use Camera, or set the camera to save JPEG."
          : "Could not read that photo. Try again.", 5000);
      }
    }));
    // Tap the preview to see it full size.
    slot.querySelector("img").addEventListener("click", () => {
      const imgs = [...document.querySelectorAll(".photo-slot img")].filter((im) => !im.hidden && im.src);
      openLightbox(imgs.map((im) => im.src), imgs.indexOf(slot.querySelector("img")), ["Photo 1", "Photo 2"]);
    });
  });

  // ---------- save / delete ----------
  $("#recordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    const facilityType = f.facilityType.value;
    const licenseStatus = f.licenseStatus.value;
    const stationName = $("#stationName").value.trim();
    const lat = parseFloat($("#lat").value);
    const lng = parseFloat($("#lng").value);

    const errors = [];
    if (!facilityType) errors.push("facility type");
    if (!stationName) errors.push("station name");
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) errors.push("coordinates");
    else if (Math.abs(lat) > 90 || Math.abs(lng) > 180) errors.push("valid coordinates");
    if (!photos[0] || !photos[1]) errors.push("both photos");
    if (!licenseStatus) errors.push("license status");
    if (errors.length) {
      $("#formError").textContent = "Missing: " + errors.join(", ") + ".";
      $("#formError").scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (!FacilityMap.inAbia(lat, lng) &&
        !confirm(`These coordinates (${lat.toFixed(5)}, ${lng.toFixed(5)}) are outside Abia State. Save anyway?`)) return;

    const now = new Date().toISOString();
    const existing = editingId ? await DB.get(editingId) : null;
    const rec = {
      id: editingId || uid(),
      facilityType,
      stationName,
      lga: $("#lga").value,
      address: $("#address").value.trim(),
      lat, lng,
      accuracy: gps.accuracy ?? null,
      gpsCapturedAt: gps.capturedAt ?? null,
      licenseStatus,
      licenseNo: $("#licenseNo").value.trim(),
      licenseExpiry: $("#licenseExpiry").value,
      remarks: $("#remarks").value.trim(),
      photo1: photos[0],
      photo2: photos[1],
      officer: existing?.officer || currentOfficer(),
      ownerId: existing?.ownerId || Cloud.user()?.id || null,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      exported: false,
      syncStatus: "pending",
      syncError: null,
      // Skip re-uploading a photo that hasn't changed since the last sync.
      // Each photo gets a version id; unchanged photos aren't re-uploaded on the next sync.
      photoIds: [0, 1].map((i) => (photoChanged[i] || !existing?.photoIds?.[i] ? uid() : existing.photoIds[i])),
      photosUploaded: [0, 1].map((i) => Boolean(!photoChanged[i] && existing?.photoIds?.[i] && existing.photosUploaded?.[i])),
      thumb1: !photoChanged[0] && existing?.thumb1 ? existing.thumb1 : await makeThumb(photos[0]).catch(() => null),
    };
    try {
      await DB.put(rec);
      await clearDraft();
      toast(navigator.onLine ? "Saved · uploading…" : "Saved on this phone · uploads when online");
      showList();
      sync();
    } catch (err) {
      console.error(err);
      $("#formError").textContent = "Could not save: " + err.message;
    }
  });

  $("#deleteBtn").addEventListener("click", async () => {
    if (!editingId || !confirm("Delete this record permanently from this device?")) return;
    await DB.remove(editingId);
    await clearDraft();
    toast("Deleted");
    showList();
  });

  // ---------- list ----------
  // License badge, coloured to match the map markers.
  const badge = (status) =>
    `<span class="badge" style="--c:${FacilityMap.statusColor(status)}">${esc(status)}</span>`;

  let scope = "all"; // "all" | "mine"
  // Home list: the 5 most recent. When searching/filtering, show more matches.
  const LIST_LIMIT = 5;
  const SEARCH_LIMIT = 50;

  // Every facility in the database (cached copy), with this phone's own records on top:
  // a local record replaces the server copy so unsynced edits show straight away.
  async function loadFacilities() {
    const me = Cloud.user()?.id;
    const byId = new Map((await DB.remoteAll()).map((r) => [r.id, r]));
    for (const r of (await DB.all()).filter(mine)) byId.set(r.id, { ...byId.get(r.id), ...r, officerId: me, local: true });
    return [...byId.values()].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  }

  const SEARCH_FIELDS = ["stationName", "lga", "address", "licenseNo", "officer", "facilityType", "licenseStatus"];
  function matches(r, terms) {
    const hay = SEARCH_FIELDS.map((f) => r[f] || "").join(" ").toLowerCase();
    return terms.every((t) => hay.includes(t));
  }

  async function renderList() {
    releaseUrls();
    const me = Cloud.user()?.id;
    const all = await loadFacilities();
    const mineAll = all.filter((r) => r.local || r.officerId === me);
    const terms = $("#search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const type = $("#filterType").value;
    const base = scope === "mine" ? mineAll : all;
    const list = base.filter((r) => (!type || r.facilityType === type) && (!terms.length || matches(r, terms)));
    const filtered = Boolean(type || terms.length || scope === "mine");

    $("#statTotal").textContent = all.length;
    $("#statToday").textContent = mineAll.length;
    $("#statPending").textContent = mineAll.filter((r) => r.local && r.syncStatus !== "synced").length;
    renderSyncStatus();

    const marker = (r) => {
      if (!r.local || r.syncStatus === "synced") return "";
      if (r.syncStatus === "error") return `<span class="dot err" title="Upload failed: ${esc(r.syncError)}"></span>`;
      return `<span class="dot" title="Waiting to upload"></span>`;
    };

    FacilityMap.update(list, {
      filtered,
      popupHtml: (r) => `
        <div class="map-popup">
          <strong>${esc(r.stationName)}</strong>
          <span>${esc(r.facilityType)}${r.lga ? " · " + esc(r.lga) : ""}</span>
          ${badge(r.licenseStatus)}
          ${r.officer ? `<span class="muted">By ${esc(r.officer)}</span>` : ""}
          <button type="button" class="btn" data-open>View details</button>
        </div>`,
      onOpen: (id) => showDetail(id),
    });

    Summary.render($("#summary"), list, {
      caption: filtered ? `${list.length} facilities matching your filters` : `All ${list.length} facilities in the register`,
    });

    const limit = filtered ? SEARCH_LIMIT : LIST_LIMIT;
    $("#resultInfo").textContent = filtered
      ? `${list.length} of ${all.length} facilities match` + (list.length > limit ? ` · showing first ${limit}` : "")
      : list.length > limit ? `Latest ${limit} of ${list.length} facilities. Search or use the map to find others.` : "";
    $("#emptyState").hidden = list.length > 0;
    $("#emptyState").innerHTML = all.length
      ? "No facilities match your search."
      : navigator.onLine ? "No facilities captured yet.<br />Tap <b>+ New facility</b> to start." : "No facilities on this phone yet.<br />Connect to download the database.";

    $("#recordList").innerHTML = list.slice(0, limit).map((r) => `
      <li>
        <button class="record" data-id="${esc(r.id)}">
          ${r.thumb1 || r.photo1 ? `<img src="${url(r.thumb1 || r.photo1)}" alt="" loading="lazy" />` : `<div class="noimg">${FacilityMap.symbol(r.facilityType, r.licenseStatus, 30)}</div>`}
          <div class="meta">
            <strong>${esc(r.stationName)}</strong>
            <span>${esc(r.facilityType)}${r.lga ? " · " + esc(r.lga) : ""}</span>
            <span>${r.local || r.officerId === me ? "You" : esc(r.officer || "")}${r.createdAt ? " · " + new Date(r.createdAt).toLocaleDateString() : ""}</span>
          </div>
          <div class="right">
            ${badge(r.licenseStatus)}
            ${marker(r)}
          </div>
        </button>
      </li>`).join("");
  }

  $("#recordList").addEventListener("click", (e) => {
    const btn = e.target.closest(".record");
    if (btn) showDetail(btn.dataset.id);
  });
  document.querySelectorAll("#scopeToggle button").forEach((b) =>
    b.addEventListener("click", () => {
      scope = b.dataset.scope;
      document.querySelectorAll("#scopeToggle button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      renderList();
    }));
  let searchTimer;
  $("#search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderList, 200); });
  $("#filterType").addEventListener("change", renderList);

  // ---------- export ----------
  const COLUMNS = [
    "id", "stationName", "facilityType", "lga", "address", "lat", "lng", "accuracy",
    "gpsCapturedAt", "licenseStatus", "licenseNo", "licenseExpiry", "remarks",
    "officer", "createdAt", "updatedAt", "photo1File", "photo2File",
  ];

  function photoName(r, n) {
    return `photos/${slug(r.stationName)}_${r.id.slice(0, 8)}_${n}.jpg`;
  }

  function toCsv(records) {
    const cell = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = records.map((r) => {
      const row = { ...r, photo1File: r.photo1 ? photoName(r, 1) : "", photo2File: r.photo2 ? photoName(r, 2) : "" };
      return COLUMNS.map((c) => cell(row[c])).join(",");
    });
    return "﻿" + [COLUMNS.join(","), ...rows].join("\r\n"); // BOM so Excel reads UTF-8
  }

  function toGeoJson(records) {
    return JSON.stringify({
      type: "FeatureCollection",
      features: records.map((r) => {
        const props = {};
        COLUMNS.forEach((c) => { if (!["lat", "lng", "photo1File", "photo2File"].includes(c)) props[c] = r[c] ?? null; });
        props.photo1File = r.photo1 ? photoName(r, 1) : null;
        props.photo2File = r.photo2 ? photoName(r, 2) : null;
        return { type: "Feature", geometry: { type: "Point", coordinates: [r.lng, r.lat] }, properties: props };
      }),
    }, null, 2);
  }

  async function markExported(records) {
    for (const r of records) if (!r.exported) await DB.put({ ...r, exported: true });
    renderList();
  }

  async function getForExport() {
    const all = (await DB.all()).filter(mine).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!all.length) toast("Nothing to export yet");
    return all;
  }

  $("#exportCsv").addEventListener("click", async () => {
    const all = await getForExport();
    if (!all.length) return;
    download(new Blob([toCsv(all)], { type: "text/csv;charset=utf-8" }), `facilities_${stamp()}.csv`);
    markExported(all);
  });

  $("#exportGeo").addEventListener("click", async () => {
    const all = await getForExport();
    if (!all.length) return;
    download(new Blob([toGeoJson(all)], { type: "application/geo+json" }), `facilities_${stamp()}.geojson`);
  });

  $("#exportZip").addEventListener("click", async () => {
    const all = await getForExport();
    if (!all.length) return;
    toast("Building ZIP…", 10000);
    const files = [
      { name: "facilities.csv", data: toCsv(all) },
      { name: "facilities.geojson", data: toGeoJson(all) },
    ];
    all.forEach((r) => {
      if (r.photo1) files.push({ name: photoName(r, 1), data: r.photo1 });
      if (r.photo2) files.push({ name: photoName(r, 2), data: r.photo2 });
    });
    const zip = await makeZip(files);
    download(zip, `facilities_${stamp()}.zip`);
    toast(`Exported ${all.length} record(s)`);
    markExported(all);
  });

  // ---------- service worker (offline / PWA) ----------
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("SW registration failed", err));
  }

  // Ask the browser not to evict our stored data.
  navigator.storage?.persist?.();

  FacilityMap.init($("#map"), $("#mapLegend"), { notify: (msg) => toast(msg, 4000) });
  Summary.initTooltip($("#summary"));
  showList();
  sync();
})();

// Supabase auth + background sync. Records are always saved locally first
// (IndexedDB) and uploaded whenever the device is online and signed in.
window.Cloud = (() => {
  const cfg = window.SUPABASE_CONFIG || {};
  const enabled = Boolean(cfg.url && cfg.anonKey && window.supabase);
  const PROFILE_KEY = "cloudProfile";
  let client = null;
  let syncing = null;              // in-flight sync promise
  const listeners = new Set();
  let state = { syncing: false, lastSyncAt: null, lastError: null };

  try { state.lastSyncAt = localStorage.getItem("lastSyncAt"); state.lastFetchAt = localStorage.getItem("lastFetchAt"); } catch {}

  function emit() { listeners.forEach((fn) => fn({ ...state })); }

  // Profile cached on the device so the app knows who is signed in while offline.
  function cachedProfile() {
    try { return JSON.parse(localStorage.getItem(PROFILE_KEY)) || null; } catch { return null; }
  }
  function cacheProfile(p) {
    try { p ? localStorage.setItem(PROFILE_KEY, JSON.stringify(p)) : localStorage.removeItem(PROFILE_KEY); } catch {}
  }

  function init({ onSignedOut, onSessionRestored } = {}) {
    if (!enabled) return;
    client = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    client.auth.onAuthStateChange((event) => {
      // Fires on explicit sign-out and when the refresh token is revoked/expired.
      if (event === "SIGNED_OUT") {
        cacheProfile(null);
        onSignedOut?.();
      }
      // A token renewed after being offline: upload anything waiting straight away.
      if (event === "TOKEN_REFRESHED") onSessionRestored?.();
    });
  }

  async function loadProfile(user) {
    const { data } = await client.from("profiles").select("full_name, role").eq("id", user.id).maybeSingle();
    const profile = {
      id: user.id,
      email: user.email,
      fullName: data?.full_name || user.user_metadata?.full_name || user.email,
      role: data?.role || "officer",
    };
    cacheProfile(profile);
    return profile;
  }

  async function signIn(email, password) {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return loadProfile(data.user);
  }

  async function signOut() {
    cacheProfile(null);
    await client.auth.signOut({ scope: "local" });
  }

  // A usable session. After a long time offline the stored token may have expired and its
  // automatic renewal may still be in flight when the network returns, so try renewing once.
  async function liveSession() {
    const { data } = await client.auth.getSession();
    if (data?.session) return data.session;
    if (!cachedProfile()) return null;
    const res = await client.auth.refreshSession().catch(() => null);
    return res?.data?.session || null;
  }

  // ---------- sync ----------
  function toRow(r, user, paths) {
    return {
      id: r.id,
      officer_name: r.officer || user.fullName,
      facility_type: r.facilityType,
      station_name: r.stationName,
      lga: r.lga || null,
      address: r.address || null,
      lat: r.lat,
      lng: r.lng,
      gps_accuracy_m: r.accuracy ?? null,
      gps_captured_at: r.gpsCapturedAt || null,
      license_status: r.licenseStatus,
      license_no: r.licenseNo || null,
      license_expiry: r.licenseExpiry || null,
      remarks: r.remarks || null,
      photo1_path: paths[0],
      photo2_path: paths[1],
      captured_at: r.createdAt,
      device_updated_at: r.updatedAt,
    };
  }

  async function syncOne(r, user) {
    const bucket = client.storage.from(cfg.photoBucket);
    const uploaded = r.photosUploaded || [false, false];
    const paths = [];
    for (const n of [1, 2]) {
      const path = `${user.id}/${r.id}/photo${n}.jpg`;
      paths.push(path);
      const blob = r[`photo${n}`];
      if (blob && !uploaded[n - 1]) {
        const { error } = await bucket.upload(path, blob, { upsert: true, contentType: "image/jpeg" });
        if (error) throw new Error(`Photo ${n}: ${error.message}`);
      }
    }
    const { error } = await client.from("facilities").upsert(toRow(r, user, paths), { onConflict: "id" });
    if (error) throw new Error(error.message);

    // Only mark synced if the record wasn't edited while we were uploading.
    const latest = await DB.get(r.id);
    if (!latest) return;
    if (latest.updatedAt === r.updatedAt) {
      await DB.put({ ...latest, ownerId: user.id, syncStatus: "synced", syncError: null,
        syncedAt: new Date().toISOString(), photosUploaded: [true, true] });
    } else {
      // Edited mid-sync: keep pending, but remember which photos are already up.
      const still = [0, 1].map((i) => Boolean(r.photoIds?.[i]) && latest.photoIds?.[i] === r.photoIds[i]);
      await DB.put({ ...latest, photosUploaded: still });
    }
  }

  async function runSync() {
    const user = cachedProfile();
    if (!enabled || !user || !navigator.onLine) return { synced: 0, failed: 0, skipped: true };
    const session = await liveSession();
    if (!session) return { synced: 0, failed: 0, skipped: true };

    state = { ...state, syncing: true, lastError: null };
    emit();
    let synced = 0, failed = 0;
    try {
      const pending = (await DB.all()).filter((r) =>
        r.syncStatus !== "synced" && (!r.ownerId || r.ownerId === user.id));
      for (const r of pending) {
        try {
          await syncOne(r, user);
          synced++;
        } catch (err) {
          failed++;
          state.lastError = err.message;
          const latest = await DB.get(r.id);
          if (latest) await DB.put({ ...latest, syncStatus: "error", syncError: err.message });
          // Network dropped: stop trying the rest of the queue.
          if (!navigator.onLine || /fetch|network/i.test(err.message)) break;
        }
      }
      if (!failed) {
        state.lastSyncAt = new Date().toISOString();
        try { localStorage.setItem("lastSyncAt", state.lastSyncAt); } catch {}
      }
    } finally {
      state = { ...state, syncing: false };
      emit();
    }
    return { synced, failed };
  }

  // Coalesce concurrent calls into one run; a call that arrives mid-run triggers one more run after it
  // (e.g. the token was renewed while the previous attempt was still waiting for a session).
  let rerun = false;
  function syncAll() {
    if (syncing) { rerun = true; return syncing; }
    syncing = runSync().finally(() => {
      syncing = null;
      if (rerun) { rerun = false; syncAll(); }
    });
    return syncing;
  }

  // ---------- download all facilities (shared map + search) ----------
  const COLS = "id, officer_id, officer_name, facility_type, station_name, lga, address, lat, lng, " +
    "license_status, license_no, license_expiry, remarks, photo1_path, photo2_path, captured_at, server_updated_at";

  function fromRow(r) {
    return {
      id: r.id,
      officerId: r.officer_id,
      officer: r.officer_name,
      facilityType: r.facility_type,
      stationName: r.station_name,
      lga: r.lga,
      address: r.address,
      lat: r.lat,
      lng: r.lng,
      licenseStatus: r.license_status,
      licenseNo: r.license_no,
      licenseExpiry: r.license_expiry,
      remarks: r.remarks,
      photo1Path: r.photo1_path,
      photo2Path: r.photo2_path,
      createdAt: r.captured_at,
      serverUpdatedAt: r.server_updated_at,
    };
  }

  let fetching = null;
  async function runFetch() {
    if (!enabled || !cachedProfile() || !navigator.onLine) return { skipped: true };
    const session = await liveSession();
    if (!session) return { skipped: true };
    const PAGE = 1000;
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client.from("facilities").select(COLS)
        .order("captured_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      rows.push(...data);
      if (data.length < PAGE) break;
    }
    await DB.remoteReplace(rows.map(fromRow));
    state.lastFetchAt = new Date().toISOString();
    try { localStorage.setItem("lastFetchAt", state.lastFetchAt); } catch {}
    emit();
    return { count: rows.length };
  }
  function fetchAll() {
    if (!fetching) fetching = runFetch().finally(() => { fetching = null; });
    return fetching;
  }

  // Temporary links to private photos (valid 1 hour).
  async function photoUrls(paths) {
    const list = paths.filter(Boolean);
    if (!enabled || !list.length || !navigator.onLine) return {};
    const { data, error } = await client.storage.from(cfg.photoBucket).createSignedUrls(list, 3600);
    if (error) throw new Error(error.message);
    return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
  }

  // ---------- profile picture (avatars/<user id>/avatar.jpg) ----------
  const avatarPath = () => `${cachedProfile()?.id}/avatar.jpg`;

  async function uploadAvatar(blob) {
    const { error } = await client.storage.from("avatars")
      .upload(avatarPath(), blob, { upsert: true, contentType: "image/jpeg", cacheControl: "0" });
    if (error) throw new Error(error.message);
  }

  // Version stamp of the server copy (its last-modified time), or null if there's no picture yet.
  async function avatarVersion() {
    const { data, error } = await client.storage.from("avatars")
      .list(cachedProfile()?.id, { search: "avatar.jpg", limit: 1 });
    if (error) throw new Error(error.message);
    const f = data?.find((x) => x.name === "avatar.jpg");
    return f ? f.updated_at || f.created_at || "exists" : null;
  }

  // Returns a Blob, or null if the user has no picture yet.
  async function downloadAvatar() {
    const { data, error } = await client.storage.from("avatars").download(avatarPath(), { cacheNonce: Date.now() });
    if (error) return null;
    return data;
  }

  return {
    enabled,
    fetchAll,
    photoUrls,
    uploadAvatar,
    downloadAvatar,
    avatarVersion,
    init,
    signIn,
    signOut,
    syncAll,
    user: cachedProfile,
    state: () => ({ ...state }),
    onChange: (fn) => listeners.add(fn),
  };
})();

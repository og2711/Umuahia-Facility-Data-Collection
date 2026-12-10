// Dropdown values in one place, so they can change without touching app logic.
window.APP_CONFIG = {
  facilityTypes: [
    "LPG Add-On",
    "LPG Plant",
    "Filling Station",
    "PMS/AGO Storage",
  ],
  // Marker colours on the home-screen map
  facilityTypeColors: {
    "LPG Add-On": "#f59e0b",
    "LPG Plant": "#dc2626",
    "Filling Station": "#2563eb",
    "PMS/AGO Storage": "#7c3aed",
  },
  licenseStatuses: [
    "Licensed (Valid)",
    "Expired",
    "Under Renewal",
    "Not Licensed",
  ],
  // Abia State LGAs (Umuahia is the state capital)
  lgas: [
    "Aba North", "Aba South", "Arochukwu", "Bende", "Ikwuano",
    "Isiala Ngwa North", "Isiala Ngwa South", "Isuikwuato", "Obi Ngwa",
    "Ohafia", "Osisioma", "Ugwunagbo", "Ukwa East", "Ukwa West",
    "Umuahia North", "Umuahia South", "Umu Nneochi",
  ],
  // GPS: stop once a fix is at least this accurate (metres), or after the timeout.
  gpsTargetAccuracy: 10,
  gpsTimeoutMs: 30000,
  // Photos are resized to this longest edge (px) and JPEG quality before storing.
  photoMaxEdge: 1600,
  photoQuality: 0.8,
};

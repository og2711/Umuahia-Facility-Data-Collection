// Dropdown values in one place, so they can change without touching app logic.
window.APP_CONFIG = {
  facilityTypes: [
    "LPG Add-On",
    "LPG Plant",
    "Filling Station",
    "PMS/AGO Storage",
    "Industrial Facility",
  ],
  // Map marker SHAPE for each facility type: circle | square | triangle | diamond | star
  facilityTypeShapes: {
    "Filling Station": "circle",
    "PMS/AGO Storage": "square",
    "LPG Plant": "triangle",
    "LPG Add-On": "diamond",
    "Industrial Facility": "star",
  },
  licenseStatuses: [
    "Licensed (Valid)",
    "Unlicensed (Expired)",
    "Illegal Facility",
    "Under Renewal",
    "Abandoned",
  ],
  // COLOUR for each license status (map markers, badges, legend).
  // Any status not listed here (e.g. older records) shows in grey.
  licenseStatusColors: {
    "Licensed (Valid)": "#16a34a",
    "Under Renewal": "#f97316",
    "Unlicensed (Expired)": "#7c3aed",
    "Illegal Facility": "#dc2626",
    "Abandoned": "#1f2937",
  },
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

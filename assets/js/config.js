// Central configuration. Change the data source here only.
window.FOD = window.FOD || {};

window.FOD.config = {
  title: "FOD Monitoring Dashboard",
  subtitle: "Field Operations Division — targets vs. accomplishments",

  // Published-to-web CSV of the monitoring tab (File → Share → Publish to web → CSV).
  // When data entry moves into our own system, point data-source.js at the API instead.
  sheetCsvUrl:
    "https://docs.google.com/spreadsheets/d/e/2PACX-1vT0UWBsgFhvcSayro_G0xfNxL_kLF4p52IgLlcz9Mn8I7yRfUkmcEXMBzUVX6iAovKhda-5TkXDI4nM/pub?gid=0&single=true&output=csv",

  // Column positions in the sheet (0-based). Read by position because the last
  // column (MACHINERIES / INFRA) has no header. Update if columns are moved.
  columns: {
    banner: 0, // BANNER
    mfo: 1, // MFO/SUBPROGRAM
    province: 2, // PROVINCE
    municipality: 3, // MUNICIPALITY
    activity: 4, // ACTIVITY
    reportType: 5, // REPORT TYPE: TARGET | ACCOMPLISHMENT
    unit: 6, // UNIT OF MEASURE
    quantity: 7, // QUANTITY
    male: 8, // MALE
    female: 9, // FEMALE
    total: 10, // TOTAL (beneficiaries)
    groups: 11, // GROUP
    amount: 12, // AMOUNT
    month: 13, // MONTH ("6.June")
    mfoGroup: 17, // MFO (PSS, AMEFSS, ESETS, …)
    category: 19, // MACHINERIES | INFRA (unlabelled column)
  },

  // The sheet's AMOUNT column is entered in thousands of pesos (1,063.50 = ₱1,063,500).
  amountMultiplier: 1000,

  // Simple login (see assets/js/auth.js — a convenience gate, not real security).
  // Add or change accounts with tools/make-user.html and paste the generated entry here.
  auth: {
    iterations: 150000, // PBKDF2-SHA-256 rounds; must match tools/make-user.html
    sessionHours: 12, // signed-in time without "Keep me signed in"
    rememberDays: 7, // signed-in time with "Keep me signed in"
    // role: "superadmin" (settings + accounts), "admin" (settings) or "viewer" (dashboard only).
    users: [
      { username: "admin", name: "Administrator", role: "superadmin", salt: "00331006393eee3a2f9709237562d0b7", hash: "bf349b0bbe8d1519a726caa96979e04145aacd55d4eb6d79d3ff2f24dc2a10d0" },
    ],
  },

  // Completion levels (Kankanaey with English). Thresholds are set in data-source.js statusOf().
  // Which levels count toward the completion rate is a setting (settings.countedLevels below).
  levels: [
    { key: "done", name: "Nakdeng", english: "Completed", range: "100%", color: "#1a8a42" },
    { key: "nearly", name: "Makmakdeng", english: "Nearly completed", range: "90–99%", color: "#8db62c" },
    { key: "partial", name: "Daan makdeng", english: "Partially completed", range: "50–89%", color: "#f0962a" },
    { key: "behind", name: "Manrugi pay lang", english: "Not yet completed", range: "0–49%", color: "#d9432f" },
    { key: "notarget", name: "No target set", english: "Accomplishment without a target", range: "", color: "#9aa19b" },
  ],

  // Display name and crop icon per BANNER value (after "_PROGRAM" is removed).
  // Icons: rice, corn, vegetable, sprout, leaf, livestock, pot, mountain, basket, cloud, shield, cluster, road.
  programs: {
    RICE: { label: "Rice", full: "Rice Program", icon: "rice" },
    CORN: { label: "Corn", full: "Corn Program", icon: "corn" },
    HVCDP: { label: "HVCDP", full: "High Value Crops Development Program", icon: "vegetable" },
    SAAD: { label: "SAAD", full: "Special Area for Agricultural Development", icon: "sprout" },
    OA: { label: "Organic Agriculture", full: "Organic Agriculture Program", icon: "leaf" },
    LIVESTOCK: { label: "Livestock", full: "Livestock Program", icon: "livestock" },
    NUPAP: { label: "NUPAP", full: "National Urban and Peri-Urban Agriculture Program", icon: "pot" },
    "4K": { label: "4K", full: "Kabuhayan at Kaunlaran ng Kababayang Katutubo", icon: "mountain" },
    APA: { label: "APA", full: "APA", icon: "basket" },
    "AMIA-CRA": { label: "AMIA-CRA", full: "Adaptation and Mitigation Initiative in Agriculture", icon: "cloud" },
    DRRM: { label: "DRRM", full: "Disaster Risk Reduction and Management", icon: "shield" },
    F2C2: { label: "F2C2", full: "Farm and Fisheries Clustering and Consolidation", icon: "cluster" },
    FMR: { label: "FMR", full: "Farm-to-Market Roads", icon: "road" },
  },

  // Dashboard settings for everyone. An admin can change them in Settings (saved on that computer)
  // and use "Copy settings for everyone" there to get a replacement for this block.
  settings: {
    hiddenPrograms: [], // BANNER values left out of the whole dashboard, e.g. ["LIVESTOCK"]
    hiddenProvinces: [], // provinces left out, e.g. ["Region-wide"]
    showNoTarget: true, // show activity lines that have an accomplishment but no target
    countedLevels: ["done", "nearly", "partial"], // levels counted in the completion rate
    autoRefreshMinutes: 10, // reload the sheet while the page is open (0 = off); paused while the tab is hidden
    pageSize: 50, // activities per page in Monitoring details
    defaultView: "table", // "table" or "cards"
  },

  cacheKey: "fod-monitoring-cache-v2",
};

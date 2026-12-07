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

  pageSize: 50,
  cacheKey: "fod-monitoring-cache-v2",
};

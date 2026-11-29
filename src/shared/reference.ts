export const REGIONS = { NAM: "North America", EUR: "Europe", APAC: "Asia-Pacific", LATAM: "Latin America", MEA: "Middle East & Africa", CIS: "Caucasus & Central Asia" } as const;

export const CURRENCIES: Record<string, string> = {
  USD: "US dollar", EUR: "Euro", GBP: "Pound sterling", CHF: "Swiss franc", JPY: "Japanese yen", CAD: "Canadian dollar",
  AUD: "Australian dollar", SGD: "Singapore dollar", SEK: "Swedish krona", NOK: "Norwegian krone", DKK: "Danish krone",
  HKD: "Hong Kong dollar", PLN: "Polish zloty", CZK: "Czech koruna", HUF: "Hungarian forint", RON: "Romanian leu",
  TRY: "Turkish lira", BRL: "Brazilian real", MXN: "Mexican peso", INR: "Indian rupee", IDR: "Indonesian rupiah",
  MYR: "Malaysian ringgit", THB: "Thai baht", KRW: "South Korean won", ZAR: "South African rand", SAR: "Saudi riyal",
  AED: "UAE dirham", QAR: "Qatari riyal", BHD: "Bahraini dinar", KWD: "Kuwaiti dinar", CNY: "Chinese yuan", AZN: "Azerbaijani manat", NZD: "New Zealand dollar", RUB: "Russian rouble",
};

/** [iso3, iso2, isoNumeric, name, region, currency, phase, lat, lon] */
export const COUNTRIES: [string, string, string, string, keyof typeof REGIONS, string, number, number, number][] = [
  ["USA","US","840","United States","NAM","USD",1,39,-98], ["GBR","GB","826","United Kingdom","EUR","GBP",1,54,-2],
  ["DEU","DE","276","Germany","EUR","EUR",1,51,10], ["FRA","FR","250","France","EUR","EUR",1,46.5,2.5],
  ["CHE","CH","756","Switzerland","EUR","CHF",1,46.8,8.2], ["JPN","JP","392","Japan","APAC","JPY",1,36,138],
  ["CAN","CA","124","Canada","NAM","CAD",1,56,-106], ["AUS","AU","036","Australia","APAC","AUD",1,-25,134],
  ["SGP","SG","702","Singapore","APAC","SGD",1,1.35,103.8], ["NLD","NL","528","Netherlands","EUR","EUR",1,52.2,5.5],
  ["LUX","LU","442","Luxembourg","EUR","EUR",1,49.8,6.1], ["SWE","SE","752","Sweden","EUR","SEK",1,62,15],
  ["NOR","NO","578","Norway","EUR","NOK",1,61,9], ["DNK","DK","208","Denmark","EUR","DKK",1,56,9.5],
  ["IRL","IE","372","Ireland","EUR","EUR",1,53,-8], ["BEL","BE","056","Belgium","EUR","EUR",1,50.6,4.6],
  ["AUT","AT","040","Austria","EUR","EUR",1,47.5,14], ["ITA","IT","380","Italy","EUR","EUR",1,42.8,12.8],
  ["ESP","ES","724","Spain","EUR","EUR",1,40,-3.5], ["HKG","HK","344","Hong Kong","APAC","HKD",1,22.3,114.2],
  ["POL","PL","616","Poland","EUR","PLN",2,52,19], ["CZE","CZ","203","Czech Republic","EUR","CZK",2,49.8,15.5],
  ["HUN","HU","348","Hungary","EUR","HUF",2,47,19.5], ["ROU","RO","642","Romania","EUR","RON",2,46,25],
  ["TUR","TR","792","Türkiye","MEA","TRY",2,39,35], ["BRA","BR","076","Brazil","LATAM","BRL",2,-10,-55],
  ["MEX","MX","484","Mexico","LATAM","MXN",2,23,-102], ["IND","IN","356","India","APAC","INR",2,22,79],
  ["IDN","ID","360","Indonesia","APAC","IDR",2,-2,118], ["MYS","MY","458","Malaysia","APAC","MYR",2,4,109],
  ["THA","TH","764","Thailand","APAC","THB",2,15,101], ["KOR","KR","410","South Korea","APAC","KRW",2,36,128],
  ["ZAF","ZA","710","South Africa","MEA","ZAR",2,-29,25], ["SAU","SA","682","Saudi Arabia","MEA","SAR",2,24,45],
  ["ARE","AE","784","United Arab Emirates","MEA","AED",2,24,54], ["QAT","QA","634","Qatar","MEA","QAR",2,25.3,51.2],
  ["BHR","BH","048","Bahrain","MEA","BHD",2,26,50.5], ["KWT","KW","414","Kuwait","MEA","KWD",2,29.3,47.6],
  ["CHN","CN","156","China","APAC","CNY",2,35,104], ["AZE","AZ","031","Azerbaijan","CIS","AZN",2,40.3,47.6], ["NZL","NZ","554","New Zealand","APAC","NZD",2,-41,174],
  ["RUS","RU","643","Russia","EUR","RUB",2,60,90],
];

/** [code, name, unit, category, World Bank series id or null] */
export const INDICATORS: [string, string, string, string, string | null][] = [
  ["gdp_nominal","GDP, nominal","USD","macro","NY.GDP.MKTP.CD"],
  ["gdp_real","GDP, real (constant 2015 USD)","USD","macro","NY.GDP.MKTP.KD"],
  ["gdp_growth","Real GDP growth","%","macro","NY.GDP.MKTP.KD.ZG"],
  ["gdp_per_capita","GDP per capita","USD","macro","NY.GDP.PCAP.CD"],
  ["inflation","Inflation (CPI, annual)","%","macro","FP.CPI.TOTL.ZG"],
  ["unemployment","Unemployment","%","macro","SL.UEM.TOTL.ZS"],
  ["gov_debt_gdp","Central government debt","% GDP","fiscal","GC.DOD.TOTL.GD.ZS"],
  ["fiscal_balance_gdp","Fiscal balance (net lending, central)","% GDP","fiscal","GC.NLD.TOTL.GD.ZS"],
  ["current_account_gdp","Current account balance","% GDP","external","BN.CAB.XOKA.GD.ZS"],
  ["fx_reserves_usd","Reserves including gold","USD","external","FI.RES.TOTL.CD"],
  ["fx_reserves_months","Reserves in months of imports","months","external","FI.RES.TOTL.MO"],
  ["gov_yield_10y","10-year government bond yield","%","rates",null],
  ["bank_credit_gdp","Bank credit to private sector (sector size proxy)","% GDP","banking","FD.AST.PRVT.GD.ZS"],
  ["bank_capital_assets","Banking sector capital to assets","%","banking","FB.BNK.CAPA.ZS"],
  ["bank_car","Banking sector capital adequacy (CAR)","%","banking",null],
  ["bank_npl","Banking sector non-performing loans","%","banking","FB.AST.NPER.ZS"],
  ["bank_cet1","Banking sector CET1 ratio","%","banking",null],
  ["bank_liquid_assets","Banking system liquid assets ratio","%","banking",null],
  ["capital_controls","Capital controls (0 open - 1 strict)","index","institutional",null],
  ["foreign_ownership_restrictions","Foreign ownership restrictions (0 none - 1 strict)","index","institutional",null],
  ["gov_effectiveness","Government effectiveness","index","institutional","GOV_WGI_GE.EST"],
  ["rule_of_law","Rule of law","index","institutional","GOV_WGI_RL.EST"],
];

/** Indicators counted when assigning a coverage tier. */
export const CORE_INDICATORS = ["gdp_nominal","gdp_growth","inflation","unemployment","gov_debt_gdp","fiscal_balance_gdp","current_account_gdp","fx_reserves_months","gov_yield_10y","bank_car","bank_npl","gov_effectiveness","rule_of_law"];

/** Headline limits per depositor per institution, checked 2026-11-28. EU members: EUR 100,000 or national equivalent. */
export const DEPOSIT_LIMITS: Record<string, [number, string]> = {
  USA: [250000, "USD"], GBR: [120000, "GBP"], CAN: [100000, "CAD"], AUS: [250000, "AUD"], SGP: [100000, "SGD"], HKG: [800000, "HKD"],
  CHE: [100000, "CHF"], NOR: [2000000, "NOK"], JPN: [10000000, "JPY"],
  ...Object.fromEntries(["DEU","FRA","NLD","LUX","SWE","DNK","IRL","BEL","AUT","ITA","ESP"].map((c) => [c, [100000, "EUR"] as [number, string]])),
};

/** Scheme names and sites are reference pointers. */
export const DEPOSIT_SCHEMES: Record<string, [string, string]> = {
  USA: ["FDIC deposit insurance", "https://www.fdic.gov"], GBR: ["Financial Services Compensation Scheme", "https://www.fscs.org.uk"],
  DEU: ["Entschädigungseinrichtung deutscher Banken (EdB)", "https://www.edb-banken.de"], FRA: ["Fonds de Garantie des Dépôts et de Résolution", "https://www.garantiedesdepots.fr"],
  CHE: ["esisuisse", "https://www.esisuisse.ch"], JPN: ["Deposit Insurance Corporation of Japan", "https://www.dic.go.jp"],
  CAN: ["Canada Deposit Insurance Corporation", "https://www.cdic.ca"], AUS: ["Financial Claims Scheme", "https://www.apra.gov.au"],
  SGP: ["Singapore Deposit Insurance Corporation", "https://www.sdic.org.sg"], NLD: ["Dutch Deposit Guarantee (DNB)", "https://www.dnb.nl"],
  LUX: ["Fonds de garantie des dépôts Luxembourg", "https://www.fgdl.lu"], SWE: ["Swedish deposit insurance (Riksgälden)", "https://www.riksgalden.se"],
  NOR: ["Norwegian Banks' Guarantee Fund", "https://www.bankenessikringsfond.no"], DNK: ["Guarantee Fund (Garantiformuen)", "https://www.gii.dk"],
  IRL: ["Deposit Guarantee Scheme", "https://www.depositguarantee.ie"], BEL: ["Guarantee Fund for financial services", "https://www.garantiefonds.belgium.be"],
  AUT: ["Einlagensicherung Austria", "https://www.einlagensicherung.at"], ITA: ["Fondo Interbancario di Tutela dei Depositi", "https://www.fitd.it"],
  ESP: ["Fondo de Garantía de Depósitos", "https://www.fgd.es"], HKG: ["Deposit Protection Scheme", "https://www.dps.org.hk"],
};

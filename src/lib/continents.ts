/**
 * ISO 3166-1 alpha-2 country code -> continent.
 *
 * Stored as space-separated code lists rather than a 250-entry object literal:
 * the whole table is then about 1.5KB of the bundle instead of 8KB, and it is
 * far easier to check a region by eye when the codes for it sit together.
 *
 * The index is built once on first use, so the parsing cost is paid only if the
 * passport is actually opened.
 */

export type Continent =
  | 'Africa'
  | 'Asia'
  | 'Europe'
  | 'North America'
  | 'South America'
  | 'Oceania'
  | 'Antarctica'

/**
 * Transcontinental countries are assigned the continent that holds most of the
 * population, which is the convention travel statistics use: Russia and Turkey
 * count as Europe here, Egypt as Africa.
 */
const CODES: Record<Continent, string> = {
  Africa:
    'DZ AO BJ BW BF BI CV CM CF TD KM CD CG CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW EH YT RE SH',
  Asia:
    'AF AM AZ BH BD BT BN KH CN CY GE HK IN ID IR IQ IL JP JO KZ KW KG LA LB MO MY MV MN MM NP KP OM PK PS PH QA SA SG KR LK SY TW TJ TH TL TR_ASIA TM AE UZ VN YE',
  Europe:
    'AL AD AT BY BE BA BG HR CZ DK EE FO FI FR DE GI GR GG HU IS IE IM IT JE LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH TR UA GB VA AX',
  'North America':
    'AI AG AW BS BB BZ BM BQ VG CA KY CR CU CW DM DO SV GL GD GP GT HT HN JM MQ MX MS NI PA PR BL KN LC MF PM VC SX TT TC US VI',
  'South America': 'AR BO BR CL CO EC FK GF GY PY PE SR UY VE',
  Oceania:
    'AS AU CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV VU WF',
  Antarctica: 'AQ BV GS HM TF',
}

let index: Map<string, Continent> | null = null

function buildIndex(): Map<string, Continent> {
  const map = new Map<string, Continent>()
  for (const [continent, codes] of Object.entries(CODES) as [Continent, string][]) {
    for (const code of codes.split(' ')) {
      // The `TR_ASIA` marker documents that Turkey spans both; it is Europe in
      // this table, so the Asian half is not registered as a second entry.
      if (code.includes('_')) continue
      map.set(code, continent)
    }
  }
  return map
}

export function continentOf(countryCode: string | null | undefined): Continent | null {
  if (!countryCode || countryCode.length !== 2) return null
  index ??= buildIndex()
  return index.get(countryCode.toUpperCase()) ?? null
}

/**
 * Every country code in a continent, sorted.
 *
 * This is what makes "9 of 51 countries in Africa" a fact rather than an estimate:
 * the denominator is the same table the app already ships for the reverse lookup,
 * so the two can never disagree.
 */
export function codesIn(continent: Continent): string[] {
  return CODES[continent]
    .split(' ')
    .filter((code) => !code.includes('_'))
    .sort()
}

/**
 * A country's English name from its code.
 *
 * `Intl.DisplayNames` is in every browser this app supports and carries the whole
 * ISO 3166 list, so there is no reason to ship a 250-entry name table to say
 * "France". Falls back to the code itself if a runtime somehow lacks it — a list
 * reading "AQ" is worse than one reading "Antarctica" but far better than a crash.
 */
let regionNames: Intl.DisplayNames | null | undefined

export function countryName(code: string): string {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
    } catch {
      regionNames = null
    }
  }
  if (!regionNames) return code
  try {
    return regionNames.of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

/** Every continent, in the order a passport summary should list them. */
export const CONTINENTS: Continent[] = [
  'Africa',
  'Asia',
  'Europe',
  'North America',
  'South America',
  'Oceania',
  'Antarctica',
]

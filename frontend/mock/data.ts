// Dev-only mock data (npm run dev:mock). Synthetic and unverified: coordinates are approximate,
// stroke-unit / thrombectomy roles are a draft from public sources (PLAN.md §6). Replace with backend data.
import type { Hospital } from '../src/api/types.ts'
import type { Scenario, Unit } from '../src/api/client.ts'

const SOURCE = 'mock data, unverified'

function h(
  id: string,
  name: string,
  city: string,
  state: string,
  lat: number,
  lng: number,
  thrombectomy: boolean,
  level: string,
  verified = false,
): Hospital {
  return { id, name, city, state, lat, lng, stroke_unit: true, thrombectomy, level, verified, source: SOURCE }
}

export const HOSPITALS: Hospital[] = [
  h('UKMD', 'Universitätsklinikum Magdeburg', 'Magdeburg', 'ST', 52.1005, 11.617, true, 'supraregional', true),
  h('KMD', 'Klinikum Magdeburg', 'Magdeburg', 'ST', 52.156, 11.577, true, 'supraregional', true),
  h('BGH', 'BG Klinikum Bergmannstrost Halle', 'Halle (Saale)', 'ST', 51.4626, 11.989, true, 'supraregional', true),
  h('MMH', 'Krankenhaus Martha-Maria Halle-Dölau', 'Halle (Saale)', 'ST', 51.4935, 11.901, true, 'supraregional', true),
  h('UKH', 'Universitätsklinikum Halle (Saale)', 'Halle (Saale)', 'ST', 51.5, 11.942, true, 'supraregional'),
  h('HBS', 'AMEOS Klinikum Halberstadt', 'Halberstadt', 'ST', 51.895, 11.047, false, 'regional'),
  h('HKQ', 'Harzklinikum Dorothea Christiane Erxleben', 'Quedlinburg', 'ST', 51.782, 11.152, false, 'regional'),
  h('AMB', 'AMEOS Klinikum Bernburg', 'Bernburg', 'ST', 51.796, 11.727, false, 'regional'),
  h('JST', 'Johanniter-Krankenhaus Stendal', 'Stendal', 'ST', 52.601, 11.856, false, 'regional'),
  h('DES', 'Städtisches Klinikum Dessau', 'Dessau-Roßlau', 'ST', 51.842, 12.244, false, 'supraregional'),
  h('WIT', 'Paul Gerhardt Diakonie Klinikum Wittenberg', 'Lutherstadt Wittenberg', 'ST', 51.871, 12.649, false, 'regional'),
  h('NMB', 'Saale-Unstrut Klinikum Naumburg', 'Naumburg', 'ST', 51.153, 11.804, false, 'regional'),
  h('SGH', 'Helios Klinik Sangerhausen', 'Sangerhausen', 'ST', 51.471, 11.308, false, 'regional'),
  h('UEL', 'Helios Klinikum Uelzen', 'Uelzen', 'NI', 52.964, 10.556, false, 'regional'),
  h('KWOB', 'Klinikum Wolfsburg', 'Wolfsburg', 'NI', 52.418, 10.76, true, 'supraregional'),
  h('UKL', 'Universitätsklinikum Leipzig', 'Leipzig', 'SN', 51.3305, 12.386, true, 'supraregional'),
]

export const UNITS: Unit[] = [
  { id: 'RTW-MD-1', name: 'RTW Magdeburg 1', base_lat: 52.13, base_lng: 11.64 },
  { id: 'RTW-SAW-1', name: 'RTW Salzwedel 1', base_lat: 52.85, base_lng: 11.15 },
  { id: 'RTW-HAL-1', name: 'RTW Halle 1', base_lat: 51.48, base_lng: 11.97 },
  { id: 'RTW-WR-1', name: 'RTW Wernigerode 1', base_lat: 51.835, base_lng: 10.785 },
  { id: 'RTW-SDL-1', name: 'RTW Stendal 1', base_lat: 52.6, base_lng: 11.86 },
  { id: 'RTW-DE-1', name: 'RTW Dessau 1', base_lat: 51.835, base_lng: 12.24 },
  { id: 'RTW-SBK-1', name: 'RTW Schönebeck 1', base_lat: 52.02, base_lng: 11.73 },
]

export const SCENARIOS: Scenario[] = [
  {
    id: 'salzwedel',
    name: 'Salzwedel, Altmark',
    description: 'RACE 7 far from any stroke unit. The nearest one is Uelzen, across the state border.',
    lat: 52.8545,
    lng: 11.1596,
    race: 7,
    lkw_minutes_ago: 40,
    anticoagulants: false,
  },
  {
    id: 'harz',
    name: 'Wernigerode, Harz',
    description: 'Anticoagulated, so no thrombolysis: thrombectomy is the only treatment left.',
    lat: 51.8331,
    lng: 10.7902,
    race: 6,
    lkw_minutes_ago: 60,
    anticoagulants: true,
  },
  {
    id: 'jessen',
    name: 'Jessen, eastern edge',
    description: 'Wittenberg stroke unit first, or straight to Leipzig or Halle?',
    lat: 51.795,
    lng: 12.96,
    race: 6,
    lkw_minutes_ago: 45,
    anticoagulants: false,
  },
  {
    id: 'halle-wake-up',
    name: 'Halle, wake-up stroke',
    description: 'Onset unknown and on Marcumar. A thrombectomy centre is a few minutes away.',
    lat: 51.4962,
    lng: 11.9618,
    race: 8,
    lkw_minutes_ago: 600,
    anticoagulants: true,
  },
]

/** Rough outline of Saxony-Anhalt as [lat, lng], clockwise from the north-west. Only used to clip the mock grid. */
export const STATE_OUTLINE: [number, number][] = [
  [52.98, 11.13], [53.03, 11.36], [53.04, 11.6], [52.99, 11.82], [52.88, 12.03], [52.78, 12.23],
  [52.62, 12.27], [52.45, 12.25], [52.3, 12.25], [52.13, 12.35], [51.98, 12.55], [51.93, 12.85],
  [51.86, 13.1], [51.73, 13.17], [51.62, 12.95], [51.58, 12.62], [51.47, 12.42], [51.36, 12.2],
  [51.24, 12.18], [51.12, 12.3], [50.95, 12.2], [51.02, 11.95], [51.1, 11.65], [51.25, 11.4],
  [51.38, 11.05], [51.48, 10.85], [51.6, 10.62], [51.76, 10.56], [51.95, 10.62], [52.1, 10.93],
  [52.3, 11.0], [52.48, 10.86], [52.62, 10.75], [52.8, 10.8], [52.9, 10.92],
]

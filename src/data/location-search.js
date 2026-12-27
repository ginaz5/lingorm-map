// ═══════════════════════════════════════════════════
// LOCATION SEARCH — query matching and ranking
// ═══════════════════════════════════════════════════
// Every word of the query has to appear somewhere in the place: its names, its
// category / city / country / collection labels, or its notes. Word order,
// accents and apostrophes do not matter, and Simplified and Traditional
// Chinese match each other once the character table has loaded.

import { countryLabel, COUNTRIES, destinationLabel, getDestination } from './destinations.js';
import { locationCategoryLabel } from './location-categories.js';
import { locationTypeLabel } from './location-types.js';

/** @typedef {import('./csv-parser.js').LocationRow} LocationRow */
/** @typedef {{ names: string, labels: string, notes: string }} SearchFields */

/** @type {ReadonlyMap<string, string>|null} */
let toSimplified = null;
/** @type {WeakMap<LocationRow, SearchFields>} */
let fieldCache = new WeakMap();

/**
 * Fold text to the form both sides of a comparison use. Only Latin accents are
 * removed: Thai vowels and tone marks are also combining characters, and
 * dropping them would make different words equal.
 * @param {unknown} value
 */
export function foldSearchText(value) {
  const folded = String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/đ/g, 'd')
    .replace(/['’‘ʼ`]/g, '');
  const table = toSimplified;
  return table ? folded.replace(/\p{Script=Han}/gu, character => table.get(character) ?? character) : folded;
}

/** Fields are separated by newlines, which a query word can never contain.
 * @param {unknown[]} values */
function joinFields(values) {
  return values.map(foldSearchText).join('\n');
}

/** @param {LocationRow} row @returns {SearchFields} */
function searchFields(row) {
  const cached = fieldCache.get(row);
  if (cached) return cached;
  const destination = getDestination(row.destinationKey);
  const country = COUNTRIES.find(item => item.code === row.countryCode);
  const fields = {
    names: joinFields([row.nameEn, row.nameZh, row.alt]),
    labels: joinFields([
      row.catEn, row.catZh, locationCategoryLabel(row.catEn, 'zh'),
      ...(destination ? [destinationLabel(destination, 'en'), destinationLabel(destination, 'zh')] : []),
      ...(country ? [countryLabel(country, 'en'), countryLabel(country, 'zh')] : []),
      // "LingOrm" is the default collection. Matching it would return most of
      // the map for "Ling" or "Orm" and bury the notes that mention them.
      ...(row.type && row.type !== 'LingOrm'
        ? [locationTypeLabel(row.type, 'en'), locationTypeLabel(row.type, 'zh')] : []),
    ]),
    notes: joinFields([row.notesEn, row.notesZh]),
  };
  fieldCache.set(row, fields);
  return fields;
}

/** @param {string} query @returns {string[]} */
export function searchWords(query) {
  return foldSearchText(query).split(/\s+/).filter(Boolean);
}

/**
 * How well a place matches: 0 when its own names contain every word, 1 when
 * its labels are needed too, 2 when only the notes complete the match, and -1
 * for no match. An empty query matches every place equally.
 * @param {LocationRow} row
 * @param {readonly string[]} words from {@link searchWords}
 */
export function locationSearchRank(row, words) {
  if (words.length === 0) return 0;
  const { names, labels, notes } = searchFields(row);
  let rank = 0;
  for (const word of words) {
    if (names.includes(word)) continue;
    if (labels.includes(word)) rank = Math.max(rank, 1);
    else if (notes.includes(word)) rank = 2;
    else return -1;
  }
  return rank;
}

/** @type {Promise<boolean>|null} */
let variantsRequest = null;

/**
 * Load the Traditional/Simplified table the first time a query contains
 * Chinese. Searching works without it, so a failed download only means the two
 * scripts do not match each other until a later search retries.
 * @param {string} query
 * @returns {Promise<boolean>} whether the table became available just now
 */
export function loadChineseVariantsFor(query) {
  if (toSimplified || variantsRequest || !/\p{Script=Han}/u.test(query)) return Promise.resolve(false);
  variantsRequest = import('./chinese-variants.js').then(module => {
    toSimplified = module.TO_SIMPLIFIED;
    fieldCache = new WeakMap();
    return true;
  }, error => {
    console.warn('Chinese search table failed to load', error);
    return false;
  }).finally(() => { variantsRequest = null; });
  return variantsRequest;
}

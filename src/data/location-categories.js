import { ZH_BY_CAT } from './csv-parser.js';

/** Keep the normalized Category (catEn) as the filter value in both languages.
 * @param {string} category
 * @param {'zh'|'en'} language
 * @returns {string}
 */
export function locationCategoryLabel(category, language) {
  return language === 'zh' ? ZH_BY_CAT[category] || category : category;
}

export type BillLanguage = 'en' | 'si' | 'both';
export function billLanguage(): BillLanguage {
  const value = localStorage.getItem('bill-language');
  return value === 'si' || value === 'both' ? value : 'en';
}
// Keep both names searchable in the existing name field and in immutable order snapshots.
const separator = ' ‖ ';
export function productNames(name = '') {
  const parts = name.split(separator);
  if (parts.length === 2 && parts[0] && parts[1]) return { en: parts[0], si: parts[1] };
  return /\p{Script=Sinhala}/u.test(name) ? { en: '', si: name } : { en: name, si: '' };
}
export function joinNames(english: string, sinhala: string) {
  const en = english.trim(),
    si = sinhala.trim();
  if (!en && !si) throw Error('Enter an English or Sinhala name.');
  if (en.includes(separator) || si.includes(separator)) throw Error('Use separate name fields instead of ‖.');
  const name = en && si && en !== si ? en + separator + si : en || si;
  if (name.length > 200)
    throw Error(
      'Both names and the separator must fit within 200 characters. Shorten the names by ' +
        (name.length - 200) +
        '.',
    );
  return name;
}
export function printedName(name: string, language: BillLanguage) {
  const { en, si } = productNames(name);
  if (!en || !si) return name;
  return language === 'both' ? en + ' / ' + si : language === 'si' ? si : en;
}

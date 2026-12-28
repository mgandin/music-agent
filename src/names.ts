/** Makes "bjork" equal "Björk", "ACDC" equal "AC/DC" and "beatles" equal "The Beatles". */
export const normalizeName = (name: string): string => {
  const lower = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
  const simplified = lower
    .replace(/^the\s+/, '')
    .replaceAll('&', 'and')
    .replace(/[^\p{L}\p{N}]/gu, '')
  return simplified === '' ? lower : simplified
}

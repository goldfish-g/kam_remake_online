// The game's language on a player's first visit: the first of the browser's languages the game has,
// English otherwise (the owner's decision of 2026-12-25; Docs/WebPort/WORK.md P6.7). After that the
// game's own settings hold it.

/** The browser's language codes, and the game's (data/locales.txt). There is one Portuguese, the
 *  Brazilian, and one Chinese, in simplified characters; they serve readers of the others better than
 *  English. */
const GAMES: Record<string, string> = {
  be: 'bel', bg: 'bul', cs: 'cze', de: 'ger', en: 'eng', es: 'spa', et: 'est', fi: 'fin', fr: 'fre', hu: 'hun',
  it: 'ita', ja: 'jpn', ko: 'kor', lt: 'lit', nb: 'nor', nl: 'dut', nn: 'nor', no: 'nor', pl: 'pol', pt: 'ptb',
  ro: 'rom', ru: 'rus', sk: 'svk', sl: 'slv', sr: 'srb', sv: 'swe', tr: 'tur', uk: 'ukr', zh: 'chn',
};

export function firstLanguage(wanted: readonly string[]): string {
  for (const tag of wanted) {
    const code = GAMES[tag.toLowerCase().split(/[-_]/)[0]];
    if (code) return code;
  }
  return 'eng';
}

/** Whether its letters are among those the start leaves out (tools/pack.ts, fonts-rest): 12 MB. */
export const needsAllLetters = (language: string): boolean => ['chn', 'jpn', 'kor'].includes(language);

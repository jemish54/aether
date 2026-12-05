/**
 * Audio languages from a provider's release info, e.g.
 *   "The Matrix (1999) 2160p … [Hindi NF DDP 5.1 + English TrueHD 7.1] ESub" → Hindi, English
 *   "S01E01 2160p … [Hindi-Tamil-Telugu-Kannada DDP 2.0 + English …]"     → Hindi, Tamil, Telugu, Kannada, English
 *   "MovieBlast - 720P (English)"                                         → English
 *
 * Only the release-info part is read: whatever follows the year, resolution or episode tag,
 * plus bracketed groups. A movie's own name ("The English Patient", "The Italian Job") is
 * left out that way.
 */

const NAMES: Record<string, string> = {
  english: 'English', eng: 'English', engl: 'English',
  hindi: 'Hindi', hin: 'Hindi',
  tamil: 'Tamil', tam: 'Tamil',
  telugu: 'Telugu', tel: 'Telugu',
  malayalam: 'Malayalam', mal: 'Malayalam',
  kannada: 'Kannada', kan: 'Kannada',
  bengali: 'Bengali', bangla: 'Bengali',
  marathi: 'Marathi',
  punjabi: 'Punjabi',
  gujarati: 'Gujarati',
  urdu: 'Urdu',
  spanish: 'Spanish', español: 'Spanish', espanol: 'Spanish', castellano: 'Spanish', spa: 'Spanish',
  latino: 'Latino',
  french: 'French', français: 'French', francais: 'French', fre: 'French',
  german: 'German', deutsch: 'German', ger: 'German',
  italian: 'Italian', italiano: 'Italian', ita: 'Italian',
  portuguese: 'Portuguese', português: 'Portuguese', portugues: 'Portuguese',
  russian: 'Russian', rus: 'Russian',
  japanese: 'Japanese', jpn: 'Japanese', jap: 'Japanese',
  korean: 'Korean', kor: 'Korean',
  chinese: 'Chinese', mandarin: 'Chinese',
  cantonese: 'Cantonese',
  arabic: 'Arabic',
  turkish: 'Turkish',
  polish: 'Polish',
  dutch: 'Dutch',
  thai: 'Thai',
  indonesian: 'Indonesian',
  vietnamese: 'Vietnamese',
  ukrainian: 'Ukrainian',
  persian: 'Persian', farsi: 'Persian',
};

/** A language followed by one of these names subtitles, not audio ("English Subs"). */
const SUBTITLE_WORDS = new Set(['sub', 'subs', 'subbed', 'subtitle', 'subtitles', 'sdh']);

const RELEASE_INFO = /\b(?:19|20)\d{2}\b|\b\d{3,4}p\b|\b4k\b|\bS\d{1,2}E\d{1,3}\b/i;

function releaseInfo(text: string): string {
  const groups = text.match(/\[[^\]]*\]|\([^)]*\)/g) ?? [];
  const at = text.search(RELEASE_INFO);
  return [at >= 0 ? text.slice(at) : '', ...groups].join(' ');
}

export function parseLanguages(...texts: (string | null | undefined)[]): string[] {
  const found: string[] = [];
  let multi = false;
  let dual = false;
  for (const text of texts) {
    if (!text) continue;
    const info = releaseInfo(text);
    if (/\bmulti(?:[\s._-]?audio)?\b/i.test(info)) multi = true;
    if (/\bdual[\s._-]?audio\b/i.test(info)) dual = true;
    const words = info.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
    words.forEach((word, i) => {
      const name = NAMES[word];
      if (!name || found.includes(name)) return;
      if (SUBTITLE_WORDS.has(words[i + 1] ?? '')) return;
      found.push(name);
    });
  }
  if (found.length) return found;
  if (multi) return ['Multi audio'];
  if (dual) return ['Dual audio'];
  return [];
}

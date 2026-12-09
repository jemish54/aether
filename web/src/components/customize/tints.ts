import type { PresetCategory } from '@aether/shared';

/** One colour per kind of row. Covers, chips and glows all draw from it, so a category reads at a glance. */
export const TINT: Record<PresetCategory | 'custom', string> = {
  popular: '#7c83ff',
  charts: '#f5b86b',
  now: '#6ee7b7',
  moods: '#f08bd0',
  'movie-genres': '#6fb7ff',
  'tv-genres': '#b48cff',
  world: '#ff9e7a',
  decades: '#e6c667',
  custom: '#aeb3ff',
};

/** A cover: tinted glow in one corner, deep canvas elsewhere. */
export const cover = (tint: string): string =>
  `radial-gradient(120% 140% at 100% 0%, ${tint}55 0%, ${tint}12 42%, transparent 70%), linear-gradient(160deg, #161924, #0d0f15)`;

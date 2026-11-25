import type { Floor } from '@net-os/layout';

export interface CategoryColor {
  label: string;
  color: string;
}

export const FLOOR_CATEGORIES: readonly CategoryColor[] = [
  { label: 'Code (ts, js, py, rs, go)', color: '#38bdf8' },
  { label: 'Markup / Docs (md, txt, html, css)', color: '#fbbf24' },
  { label: 'Config / Data (json, yaml, toml, sql)', color: '#a78bfa' },
  { label: 'Media (png, jpg, svg, mp4)', color: '#34d399' },
  { label: 'Archive / Binary', color: '#94a3b8' },
  { label: 'Symlink', color: '#2dd4bf' },
  { label: 'Error', color: '#f87171' },
];

const CODE_EXT = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'rs',
  'go',
  'c',
  'cpp',
  'h',
  'hpp',
  'java',
  'kt',
  'rb',
  'php',
  'sh',
  'zsh',
  'bash',
]);

const DOC_EXT = new Set(['md', 'mdx', 'txt', 'rst', 'adoc', 'html', 'htm', 'css', 'scss', 'pdf']);

const CONFIG_EXT = new Set([
  'json',
  'yaml',
  'yml',
  'toml',
  'ini',
  'env',
  'xml',
  'sql',
  'lock',
  'csv',
]);

const MEDIA_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'ico',
  'mp3',
  'mp4',
  'wav',
  'mov',
  'woff',
  'woff2',
]);

export function floorColor(floor: Floor): string {
  if (floor.error) return '#f87171';
  if (floor.kind === 'symlink') return '#2dd4bf';
  const ext = floor.ext?.toLowerCase();
  if (!ext) return '#64748b';
  if (CODE_EXT.has(ext)) return '#38bdf8';
  if (DOC_EXT.has(ext)) return '#fbbf24';
  if (CONFIG_EXT.has(ext)) return '#a78bfa';
  if (MEDIA_EXT.has(ext)) return '#34d399';
  return '#94a3b8';
}

export function blockColor(depth: number): string {
  const palette = ['#1e293b', '#273549', '#314159', '#3b4e68', '#465c78'];
  return palette[depth % palette.length]!;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatTime(ms: number): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString();
}

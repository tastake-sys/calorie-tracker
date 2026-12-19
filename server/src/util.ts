import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  MCP_RESOURCE: string;
}

// 日本の日付（YYYY-MM-DD）。サーバーの時計は世界標準時なので、日本時間に直す
export function todayJst(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

export function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const uid = () => Date.now().toString(36) + randomHex(4);

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const r0 = (n: number) => Math.round(n);
export const r1 = (n: number) => Math.round(n * 10) / 10;

export const MEALS: Record<string, string> = { breakfast: '朝食', lunch: '昼食', dinner: '夕食', snack: '間食' };

// アプリの days[日付] の形
export interface Day {
  weight?: number | null;
  steps?: number | null;
  foods: FoodEntry[];
  exercises?: { kcal?: number; name?: string }[];
  workouts?: Workout[];
  u?: number;
  [k: string]: unknown;
}
export interface FoodEntry {
  id: string;
  meal: string;
  name: string;
  unit?: string;
  g?: number | null;
  base?: { kcal: number; p: number; f: number; c: number };
  mode?: string;
  qty?: number;
  grams?: number;
  kcal: number;
  p: number;
  f: number;
  c: number;
  key?: string;
  by?: string;
}
export interface Workout {
  id?: string;
  type?: string;
  title?: string;
  min?: number;
  kcal?: number;
  intensity?: string;
  hr?: number | null;
  items?: { ex: string; sets: { w: number; r: number }[] }[];
  by?: string;
}
// AI が作るその日の筋トレメニュー（アプリの「今日のメニュー」から始められる）
export interface Plan {
  id: string;
  title: string;
  items: { ex: string; sets: number; rmin: number | null; rmax: number | null; w: number | null }[];
  note?: string;
  by?: string;
  edited?: boolean; // アプリで本人が直した
}
export const emptyDay = (): Day => ({ weight: null, steps: null, foods: [], exercises: [], workouts: [] });

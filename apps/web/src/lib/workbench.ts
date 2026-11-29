import { DISCLOSURE_LEVELS, PRIVACY_CATEGORIES, type DisclosureLevel, type PrivacyCategory, type PrivacyPolicy, type Region } from '@veilmetry/privacy-core';

export const categoryLabels = {
  identity: '身分',
  location: '地點',
  time: '時間',
} satisfies Record<PrivacyCategory, string>;

export const levelLabels = {
  identity: ['完整身分', '間接身分線索', '一般身分特徵', '僅保留概括描述', '完全隱藏'],
  location: ['完整地址', '街道', '城市', '國家', '完全隱藏'],
  time: ['精確時間', '日期', '月份', '年份', '完全隱藏'],
} satisfies Record<PrivacyCategory, Readonly<Record<DisclosureLevel, string>>>;

export type PrivacyProfile = { id: string; name: string; policy: PrivacyPolicy };

export function uniformPolicy(level: DisclosureLevel): PrivacyPolicy {
  return Object.fromEntries(PRIVACY_CATEGORIES.map((category) => [category, level])) as PrivacyPolicy;
}

export function equalPolicies(a: PrivacyPolicy, b: PrivacyPolicy): boolean {
  return PRIVACY_CATEGORIES.every((category) => a[category] === b[category]);
}

export const maxDisclosureLevel = DISCLOSURE_LEVELS.at(-1)!;

export const exampleText = '林小雨將於 2026 年 11 月 28 日 14:30 前往臺灣臺北市青松測試路 314 號。聯絡電話是 02-0000-0147，帳號為 @xiaoyu_demo。';

export function describeRegion(region: Region): string {
  if (region.kind === 'text') return `文字 ${region.start}–${region.end}`;
  if (region.kind === 'image-quad') {
    const corners = region.points.map(({ x, y }) => `(${Number(x.toFixed(2))}, ${Number(y.toFixed(2))})`);
    return `四角範圍 · ${corners.join(' ')}`;
  }
  return `(${region.x}, ${region.y}) · ${region.width} × ${region.height} px`;
}

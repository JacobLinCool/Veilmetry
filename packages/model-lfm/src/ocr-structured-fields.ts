import type { MinimumDisclosureLevel, TextSpan } from '@veilmetry/privacy-core';

interface Component {
  readonly start: number;
  readonly end: number;
  readonly level: MinimumDisclosureLevel;
}

function groups(match: RegExpExecArray, levels: Readonly<Record<string, MinimumDisclosureLevel>>): Component[] {
  return Object.entries(levels).flatMap(([name, level]) => {
    const indices = match.indices?.groups?.[name];
    return indices ? [{ start: indices[0], end: indices[1], level }] : [];
  });
}

function splitAddress(value: string): Component[] {
  const commaSeparated = /^(?<house>\d+[a-z]?(?:[-/]\d+[a-z]?)?)\s+(?<street>[^,\n]+?)(?:,\s*(?<city>[^,\n]+?))?(?:,\s*(?<country>[^,\n]+?))?$/diu.exec(value);
  if (commaSeparated) return groups(commaSeparated, { house: 1, street: 2, city: 3, country: 4 });
  const suffixNumber = /^(?<street>[^\n]+[路街道段巷弄])\s*(?<house>\d+(?:[-－之]\d+)?\s*[號号])$/du.exec(value);
  return suffixNumber ? groups(suffixNumber, { house: 1, street: 2 }) : [];
}

function splitDate(value: string): Component[] {
  const formats = [
    /^(?<year>\d{4})\s*年\s*(?<month>\d{1,2})\s*月\s*(?<day>\d{1,2})\s*[日號号](?:\s*(?<clock>\d{1,2}:\d{2}(?::\d{2})?))?$/du,
    /^(?<year>\d{4})[-/](?<month>\d{1,2})[-/](?<day>\d{1,2})(?:[T ](?<clock>\d{1,2}:\d{2}(?::\d{2})?))?$/du,
    /^(?<day>\d{1,2})\s+(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<year>\d{4})(?:\s+(?:at\s+)?(?<clock>\d{1,2}:\d{2}(?::\d{2})?))?$/diu,
    /^(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<day>\d{1,2}),?\s+(?<year>\d{4})(?:\s+(?:at\s+)?(?<clock>\d{1,2}:\d{2}(?::\d{2})?))?$/diu,
  ];
  for (const pattern of formats) {
    const match = pattern.exec(value);
    if (match) return groups(match, { year: 4, month: 3, day: 2, clock: 1 });
  }
  return [];
}

export function splitApprovedField(source: string, span: TextSpan, type: 'address' | 'date'): readonly Component[] {
  const original = source.slice(span.start, span.end);
  const value = original.trim();
  const offset = span.start + original.length - original.trimStart().length;
  const components = type === 'address' ? splitAddress(value) : splitDate(value);
  return components.map(({ start, end, level }) => ({ start: offset + start, end: offset + end, level }));
}

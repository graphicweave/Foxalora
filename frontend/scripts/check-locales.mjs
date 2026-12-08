#!/usr/bin/env node
// Compares every locale against English: missing keys, extra keys, and
// interpolation placeholders that differ from the English value.
// Exit 1 on any finding, so CI can gate on it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n', 'locales');
const BASE = 'en';
// A plural key exists per language: ar has zero/one/two/few/many/other, en only one/other.
const PLURAL = /_(zero|one|two|few|many|other)$/;
const canon = (k) => k.replace(PLURAL, '_#');

const flat = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flat(v, `${prefix}${k}.`) : [[`${prefix}${k}`, String(v)]],
  );
const placeholders = (s) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');

const read = (lng) => {
  const out = new Map();
  for (const file of readdirSync(join(root, lng)).filter((f) => f.endsWith('.json'))) {
    const ns = file.replace(/\.json$/, '');
    for (const [k, v] of flat(JSON.parse(readFileSync(join(root, lng, file), 'utf8')))) out.set(`${ns}:${k}`, v);
  }
  return out;
};

const base = read(BASE);
const baseCanon = new Set([...base.keys()].map(canon));
let failed = false;
const report = (lng, kind, keys) => {
  if (!keys.length) return;
  failed = true;
  console.error(`${lng}: ${kind} (${keys.length})\n  ${keys.slice(0, 20).join('\n  ')}${keys.length > 20 ? '\n  …' : ''}`);
};

for (const lng of readdirSync(root).filter((l) => l !== BASE)) {
  const other = read(lng);
  const otherCanon = new Set([...other.keys()].map(canon));
  report(lng, 'missing keys', [...baseCanon].filter((k) => !otherCanon.has(k)));
  report(lng, 'extra keys', [...otherCanon].filter((k) => !baseCanon.has(k)));
  const mismatched = [];
  for (const [k, v] of other) {
    const baseVal = base.get(k) ?? base.get(k.replace(PLURAL, '_other'));
    if (baseVal !== undefined && placeholders(baseVal) !== placeholders(v)) mismatched.push(`${k}: en has {${placeholders(baseVal)}}, ${lng} has {${placeholders(v)}}`);
  }
  report(lng, 'placeholder mismatches', mismatched);
}

if (failed) process.exit(1);
console.log('locales in sync');

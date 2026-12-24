/**
 * The page before publishing, its words and its fingerprint at work: drawn
 * with nothing asked of the network, in English and in Turkish.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { captureConsole, installFakeNetwork, CONTRACT_ID } from './fixtures/stellar/fake-network.mjs';
import { leaveAll, openPage } from './fixtures/press/page.mjs';

const { createElement, useState } = await import('react');
const { renderToString } = await import('react-dom/server');
const { t } = await import('../lib/i18n/index.js');
const { fingerprintOfText, inFours } = await import('../lib/fingerprint/sha256.ts');
const { BeforePublishing } = await import('../app/before-publishing.tsx');
const { LetterLab } = await import('../app/letter-lab.tsx');
const { SealCard, WhatASealShows } = await import('../app/seal-parts.tsx');
const { SealsArea } = await import('../app/seals-area.tsx');
const { useReading } = await import('../app/reading.ts');
const { default: Page } = await import('../app/page.tsx');
const { Button } = await import('../components/ui/button.jsx');

const root = fileURLToPath(new URL('../', import.meta.url));
const wordsOf = (locale) => JSON.parse(readFileSync(`${root}lib/i18n/locales/${locale}.json`, 'utf8'));
const plain = (html) => html.replaceAll(/<!--.*?-->/gu, '').replaceAll('&#x27;', "'");

/** Draws as the server does, and holds that nothing was asked or written to the console meanwhile. */
function drawn(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return plain(renderToString(element));
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual([network.requests, quiet.seen], [[], []]);
  }
}

test('before publishing: the text’s real fingerprint, an example marked as one, and what to do next', () => {
  for (const locale of ['en', 'tr']) {
    const page = drawn(createElement(BeforePublishing, { locale, children: createElement(LetterLab, { locale }) }));
    for (const key of ['seal.labTitle', 'seal.exampleBadge', 'seal.exampleNote', 'seal.publishTitle', 'seal.publishWords', 'seal.stamp']) {
      assert.ok(page.includes(t(key, locale)), `${locale} ${key}`);
    }
    for (const group of inFours(fingerprintOfText(t('seal.labSample', locale)))) assert.equal(page.split(`${group} `).length, 3, `${locale} ${group}`);
    // Nothing here can seal or check: no drop place that would refuse every file.
    assert.ok(!page.includes('type="file"') && !page.includes(t('seal.sealAction', locale)));
  }
});

test('the first page shows the example with no record, and the two jobs once Tellop has written one', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'file-seal-'));
  const here = process.cwd();
  try {
    process.chdir(folder);
    const before = drawn(await Page());
    assert.ok(before.includes('data-tellop-app-marker="ok"') && before.includes(t('app.title', 'en')) && before.includes(t('stellar.testNetwork', 'en')));
    assert.ok(before.includes(t('seal.exampleBadge', 'en')) && !before.includes(t('seal.checkTitle', 'en')));
    mkdirSync('stellar/contracts', { recursive: true });
    writeFileSync('stellar/contracts/seals.json', JSON.stringify({ contractId: CONTRACT_ID, publishedAt: '2026-12-01T09:00:00Z', wasmSha256: fingerprintOfText('seals'), checked: false }));
    const after = drawn(await Page());
    assert.ok(after.includes(t('seal.checkTitle', 'en')) && !after.includes(t('seal.exampleBadge', 'en')));
    assert.ok(after.includes(t('seal.labTitle', 'en')) && after.includes(t('seal.provesNotTitle', 'en')));
  } finally {
    process.chdir(here);
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a published page asks nothing while the server draws it', () => {
  const page = drawn(createElement(SealsArea, { contractId: CONTRACT_ID, locale: 'en' }));
  assert.ok(page.includes(t('seal.sealTitle', 'en')) && page.includes(t('seal.checkTitle', 'en')));
});

test('what a seal does not show is on the page', () => {
  const page = drawn(createElement(WhatASealShows, { locale: 'en' }));
  for (const key of ['seal.proves1', 'seal.proves2', 'seal.provesNot1', 'seal.provesNot2', 'seal.provesNot3', 'seal.keep1', 'seal.keep2', 'seal.keep3']) assert.ok(page.includes(t(key, 'en')), key);
});

test('the card of a seal shows the whole address of the wallet that sealed, because the short one can be imitated', () => {
  const [sealer, beside] = ['GA'.padEnd(56, 'B'), 'GC'.padEnd(56, 'D')];
  const seal = { number: 1, fingerprint: fingerprintOfText(''), by: sealer, label: 'Plan', sealedAt: new Date('2026-12-01T09:00:00Z'), names: [{ wallet: beside, addedAt: new Date('2026-12-02T09:00:00Z') }] };
  // Without what only shows under the mouse.
  const seen = drawn(createElement(SealCard, { locale: 'en', seal })).replaceAll(/title="[^"]*"/gu, '');
  assert.ok(seen.includes(sealer));
  assert.equal(seen.includes(beside), false, 'the names beside it stay short');
});

test('another person’s label is drawn as plain words', () => {
  const seal = { number: 1, fingerprint: fingerprintOfText(''), by: 'GEXAMPLE', sealedAt: new Date('2026-12-01T09:00:00Z'), names: [] };
  const label = (words) => drawn(createElement(SealCard, { locale: 'en', seal: { ...seal, label: words } }));
  assert.ok(label('<b>me</b>\u202E').includes('>&lt;b&gt;me&lt;/b&gt;</h3>'));
  assert.ok(label('\u200B').includes(t('seal.noLabel', 'en')));
});

test('one changed letter: the page counts what is different, and the first text comes back', () => {
  try {
    const page = openPage(createElement(LetterLab, { locale: 'en' }));
    const back = t('seal.labBack', 'en');
    const sample = t('seal.labSample', 'en');
    assert.ok(page.text().includes(t('seal.labSame', 'en')));
    assert.equal(page.press(back), false);
    page.type(back, sample.replace('12', '13'));
    const now = fingerprintOfText(sample.replace('12', '13'));
    const count = [...now].filter((character, at) => character !== fingerprintOfText(sample)[at]).length;
    assert.ok(count > 40, `${count} of 64 changed`);
    assert.ok(page.text().includes(t('seal.labChanged', 'en', { count: String(count) })));
    assert.ok(page.text().includes(inFours(now)[0]));
    assert.equal(page.press(back), true);
    assert.ok(page.text().includes(t('seal.labSame', 'en')));
  } finally {
    leaveAll();
  }
});

test('a new question is never drawn with the last one’s answer', async () => {
  const seen = [];
  function Shown({ about }) {
    const { state } = useReading(about, async () => ({ ok: true, answers: about }));
    seen.push([about, state.kind === 'read' ? state.value.answers : state.kind]);
    return null;
  }
  function Asking() {
    const [about, setAbout] = useState('one');
    return [createElement(Button, { key: 'b', onClick: () => setAbout('two') }, 'next'), createElement(Shown, { about, key: 's' })];
  }
  try {
    const page = openPage(createElement(Asking));
    await page.settle();
    page.press('next');
    await page.settle();
    assert.deepEqual(seen.at(-1), ['two', 'two']);
    assert.deepEqual(seen.filter(([about, answer]) => answer !== 'reading' && answer !== about), []);
  } finally {
    leaveAll();
  }
});

test('the app’s own words: the same names in both languages, each used, each with the same places to fill', () => {
  const [en, tr] = [wordsOf('en'), wordsOf('tr')];
  const own = Object.keys(en).filter((key) => key.startsWith('seal.'));
  assert.deepEqual(Object.keys(tr).filter((key) => key.startsWith('seal.')).sort(), [...own].sort());
  const code = readdirSync(`${root}app`).filter((name) => name.endsWith('.tsx')).map((name) => readFileSync(`${root}app/${name}`, 'utf8')).join('\n');
  const places = (words) => (words.match(/\{\w+\}/gu) ?? []).sort();
  for (const key of own) {
    assert.ok(code.includes(`t('${key}'`), `${key} is used`);
    assert.deepEqual(places(tr[key]), places(en[key]), key);
    assert.notEqual(tr[key] === en[key] && places(en[key]).length === 0, true, `${key} is written in Turkish`);
  }
});

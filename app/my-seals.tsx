'use client';

/** The files the connected wallet sealed, newest first, ten at a time. */

import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { formatDecimal } from '../lib/format.js';
import { inFours } from '../lib/fingerprint/sha256.ts';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readSealsOf } from '../lib/stellar/seals.ts';
import type { Seal } from '../lib/stellar/seals.ts';

import { useReading } from './reading.ts';
import { missedBy, useAskedAgain, walletFirst } from './seal-desk.ts';
import type { SealDesk } from './seal-desk.ts';
import { Missed, sealLabel, whenWords } from './seal-parts.tsx';
import { problemWords } from './stellar-problems.ts';

export function MySeals({ contractId, desk, locale }: { readonly contractId: string; readonly desk: SealDesk; readonly locale: Locale }) {
  const wallet = desk.wallet.kind === 'connected' ? desk.wallet.address : null;
  return (
    <section className="seal-sheet seal-mine">
      <h2>{t('seal.mineTitle', locale)}</h2>
      {wallet === null ? <p>{walletFirst(desk.wallet, t('seal.mineConnect', locale), locale)}</p> : <SealsOf contractId={contractId} desk={desk} key={wallet} locale={locale} wallet={wallet} />}
    </section>
  );
}

function SealsOf({ contractId, wallet, desk, locale }: { readonly contractId: string; readonly wallet: string; readonly desk: SealDesk; readonly locale: Locale }) {
  /** Where the part shown starts; `undefined` is the newest. */
  const [before, setBefore] = useState<number | undefined>(undefined);
  const { state, again } = useReading(`${contractId} ${wallet} ${before ?? 'newest'}`, () => readSealsOf(contractId, wallet, before));
  useAskedAgain(desk, again);

  const missed = missedBy(state);
  if (missed !== null) return <Missed locale={locale} onAgain={() => void again(true)} words={problemWords(missed, locale)} />;
  if (state.kind !== 'read') return <p role="status">{t('seal.mineReading', locale)}</p>;
  const { count, seals, next } = state.value;
  if (count === 0) return <p>{t('seal.mineNone', locale)}</p>;
  return (
    <>
      <p>{t('seal.mineCount', locale, { count: formatDecimal(String(count), locale) })}</p>
      <ol>
        {seals.map((seal) => (
          <SealRow key={seal.number} locale={locale} seal={seal} />
        ))}
      </ol>
      {next === null && before === undefined ? null : (
        <div className="seal-mine-parts">
          {before === undefined ? null : (
            <Button className="seal-plain" onClick={() => setBefore(undefined)} variant="outline">
              {t('seal.newest', locale)}
            </Button>
          )}
          {next === null ? null : (
            <Button className="seal-plain" onClick={() => setBefore(next)} variant="outline">
              {t('seal.older', locale)}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function SealRow({ seal, locale }: { readonly seal: Seal; readonly locale: Locale }) {
  return (
    <li>
      <span className="seal-mine-number">{t('seal.number', locale, { number: String(seal.number) })}</span>
      <strong dir="auto">{sealLabel(seal, locale)}</strong>
      <span>{whenWords(seal.sealedAt, locale)}</span>
      <code title={seal.fingerprint}>{inFours(seal.fingerprint).slice(0, 3).join(' ')}…</code>
      <span>{t('seal.mineNames', locale, { count: String(seal.names.length) })}</span>
    </li>
  );
}

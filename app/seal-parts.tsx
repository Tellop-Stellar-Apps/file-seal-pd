/** The pieces a seal is drawn with: the fingerprint, the stamp, one seal with its facts, and what a seal shows. They only draw. */

import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

import { formatDate, formatTime } from '../lib/format.js';
import { inFours } from '../lib/fingerprint/sha256.ts';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readableLabel } from '../lib/stellar/seals.ts';
import type { Seal } from '../lib/stellar/seals.ts';

import { NoticeLine } from './notice-line.tsx';
import { shortAddress } from './wallet-card.tsx';

/** A fingerprint in groups of four. A group that is not as it is in `first` is marked as changed. */
export function Fingerprint({ value, title, first = value }: { readonly value: string; readonly title: string; readonly first?: string }) {
  const before = inFours(first);
  return (
    <div className="seal-print">
      <p>{title}</p>
      <code>
        {inFours(value).map((group, at) => (
          <span data-changed={group === before[at] ? undefined : ''} key={at}>
            {group}{' '}
          </span>
        ))}
      </code>
    </div>
  );
}

/** The red stamp of a seal. `landing` lets it come down once, as it is found. */
export function Stamp({ number, locale, landing = false }: { readonly number: number; readonly locale: Locale; readonly landing?: boolean }) {
  return (
    <p className="seal-stamp" data-landing={landing ? '' : undefined}>
      <strong>{t('seal.stamp', locale)}</strong>
      <span>{t('seal.number', locale, { number: String(number) })}</span>
    </p>
  );
}

/** The network gave no answer: why, and the button that asks again. */
export function Missed(props: { readonly words: string; readonly locale: Locale; readonly onAgain: () => void; readonly kind?: 'flag' | 'refused' }) {
  return (
    <div className="seal-missed">
      <NoticeLine kind={props.kind ?? 'refused'}>{props.words}</NoticeLine>
      <Button className="seal-plain" onClick={props.onAgain} variant="outline">
        {t('seal.tryAgain', props.locale)}
      </Button>
    </div>
  );
}

/** A seal's label as the page shows it. It is another person's words: plain text, without what cannot be seen. */
export function sealLabel(seal: Seal, locale: Locale): string {
  return readableLabel(seal.label) || t('seal.noLabel', locale);
}

/** A moment of the network's clock, in the reader's own day and hour. */
export function whenWords(moment: Date, locale: Locale): string {
  return t('seal.whenValue', locale, { date: formatDate(moment, locale), time: formatTime(moment, locale) });
}

/** One seal: its stamp, its label, when and by whom, and the names beside it. `own` is the connected wallet. */
export function SealCard({ seal, locale, own = null, landing }: { readonly seal: Seal; readonly locale: Locale; readonly own?: string | null; readonly landing?: boolean }) {
  const you = (address: string) => (address === own ? ` (${t('seal.you', locale)})` : '');
  return (
    <div className="seal-card">
      <Stamp landing={landing} locale={locale} number={seal.number} />
      <div className="seal-card-facts">
        <h3 dir="auto">{sealLabel(seal, locale)}</h3>
        <dl>
          <dt>{t('seal.when', locale)}</dt>
          <dd>{whenWords(seal.sealedAt, locale)}</dd>
          <dt>{t('seal.by', locale)}</dt>
          {/* Whole: somebody can make a wallet whose first and last letters are the same. */}
          <dd className="seal-whole">
            {seal.by}
            {you(seal.by)}
          </dd>
          <dt>{t('seal.beside', locale)}</dt>
          {seal.names.length === 0 ? <dd>{t('seal.besideNone', locale)}</dd> : null}
          {seal.names.map((name) => (
            <dd key={name.wallet}>
              <span title={name.wallet}>
                {shortAddress(name.wallet)}
                {you(name.wallet)}
              </span>
              , {formatDate(name.addedAt, locale)}
            </dd>
          ))}
        </dl>
      </div>
    </div>
  );
}

/** What a seal shows, what it does not, and what to remember. */
export function WhatASealShows({ locale }: { readonly locale: Locale }) {
  const part = (title: string, lines: readonly string[]): ReactNode => (
    <div>
      <h2>{title}</h2>
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <section className="seal-shows">
      {part(t('seal.provesTitle', locale), [t('seal.proves1', locale), t('seal.proves2', locale)])}
      {part(t('seal.provesNotTitle', locale), [t('seal.provesNot1', locale), t('seal.provesNot2', locale), t('seal.provesNot3', locale)])}
      {part(t('seal.keepTitle', locale), [t('seal.keep1', locale), t('seal.keep2', locale), t('seal.keep3', locale)])}
    </section>
  );
}

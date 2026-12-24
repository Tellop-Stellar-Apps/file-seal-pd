'use client';

/** The page before its contract is published: the fingerprint at work, an example of a seal marked as one, and what to do next. No network. */

import type { ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';

import { fingerprintOfText } from '../lib/fingerprint/sha256.ts';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Seal } from '../lib/stellar/seals.ts';

import { Fingerprint, SealCard } from './seal-parts.tsx';

/** Made-up wallets, in words nobody can take for real ones. */
const ADA = 'GEXAMPLE-WALLET-ADA1';
const BO = 'GEXAMPLE-WALLET-BO22';

export function BeforePublishing({ locale, children }: { readonly locale: Locale; readonly children: ReactNode }) {
  const example: Seal = {
    number: 1,
    fingerprint: fingerprintOfText(t('seal.labSample', locale)),
    by: ADA,
    sealedAt: new Date('2026-12-01T09:00:00Z'),
    label: t('seal.labelPlaceholder', locale),
    names: [{ wallet: BO, addedAt: new Date('2026-12-02T09:00:00Z') }],
  };
  return (
    <>
      <div className="seal-pair">
        {children}
        <section className="seal-sheet">
          <div className="seal-sheet-top">
            <h2>{t('seal.exampleTitle', locale)}</h2>
            <Badge variant="outline">{t('seal.exampleBadge', locale)}</Badge>
          </div>
          <SealCard locale={locale} seal={example} />
          <Fingerprint title={t('seal.fingerprint', locale)} value={example.fingerprint} />
          <p>{t('seal.exampleNote', locale)}</p>
        </section>
      </div>
      <section className="seal-next">
        <h2>{t('seal.publishTitle', locale)}</h2>
        <p>{t('seal.publishWords', locale)}</p>
      </section>
    </>
  );
}

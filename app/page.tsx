/**
 * The first page of File Seal. The seals live in the `seals` contract; its
 * address comes from the record that Tellop writes when the person publishes
 * it, read here on every request. This server code asks no network: every
 * question to Stellar goes out from the browser.
 */

import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { BeforePublishing } from './before-publishing.tsx';
import { LetterLab } from './letter-lab.tsx';
import { WhatASealShows } from './seal-parts.tsx';
import { SealsArea } from './seals-area.tsx';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('seals');

  return (
    <main className="seal-page" data-tellop-app-marker="ok">
      <div className="seal-shell">
        <header className="seal-head">
          <div>
            <h1>{t('app.title', locale)}</h1>
            <p>{t('app.tagline', locale)}</p>
          </div>
          <div className="seal-head-facts">
            <Badge variant="outline">{t('stellar.testNetwork', locale)}</Badge>
            <p>{t('seal.staysHere', locale)}</p>
          </div>
        </header>

        {/* A contract published again has a new address: the working part starts afresh for it. */}
        {record.published ? (
          <SealsArea contractId={record.contractId} key={record.contractId} locale={locale}>
            <LetterLab locale={locale} />
          </SealsArea>
        ) : (
          <BeforePublishing locale={locale}>
            <LetterLab locale={locale} />
          </BeforePublishing>
        )}

        <WhatASealShows locale={locale} />
      </div>
    </main>
  );
}

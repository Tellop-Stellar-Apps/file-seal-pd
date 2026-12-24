'use client';

/**
 * The working part of the page once the contract is published: check a file,
 * seal a file, the wallet, and the wallet's own seals.
 *
 * It keeps what they share: the wallet, one change at a time, and the list of
 * questions to ask again after a change.
 */

import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { readTotal } from '../lib/stellar/seals.ts';

import { FileJob } from './file-job.tsx';
import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import { MySeals } from './my-seals.tsx';
import { useReading } from './reading.ts';
import { missedBy, useAskedAgain } from './seal-desk.ts';
import type { Again, SealDesk } from './seal-desk.ts';
import { Missed } from './seal-parts.tsx';
import { problemWords } from './stellar-problems.ts';
import { WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export function SealsArea({ contractId, locale, children }: { readonly contractId: string; readonly locale: Locale; readonly children?: ReactNode }) {
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  const [working, setWorking] = useState(false);
  const [changes, setChanges] = useState(0);
  const questions = useRef(new Set<Again>());

  const keepAsking = useCallback((again: Again) => {
    questions.current.add(again);
    return () => {
      questions.current.delete(again);
    };
  }, []);
  const onChanged = useCallback(async () => {
    setChanges((count) => count + 1);
    await Promise.all([...questions.current].map((again) => again()));
  }, []);

  const held = useHeldChange(wallet.kind === 'connected' ? wallet.address : null, () => void onChanged());
  const desk: SealDesk = { wallet, busy: working || held.hash !== null, onBusy: setWorking, holds: held.holds, wentThrough: held.wentThrough, onChanged, keepAsking };

  const total = useReading(contractId, () => readTotal(contractId));
  useAskedAgain(desk, total.again);
  const missed = missedBy(total.state);
  const gone = missed === 'contract-not-found';

  return (
    <>
      {missed === null ? null : (
        <Missed kind="flag" locale={locale} onAgain={() => void total.again(true)} words={gone ? t('seal.gone', locale) : problemWords(missed, locale)} />
      )}
      <div className="seal-desk">
        {/* With no contract there is nothing to seal in or check: only what works stays. */}
        {gone ? null : (
          <div className="seal-pair">
            <FileJob contractId={contractId} desk={desk} job="seal" locale={locale} />
            <FileJob contractId={contractId} desk={desk} job="check" locale={locale} />
          </div>
        )}
        <aside className="seal-side">
          <WalletCard locale={locale} onWallet={setWallet} readAgain={changes} />
          <HeldChangeLine busy={working} held={held} locale={locale} />
          {total.state.kind === 'read' ? <p className="seal-total">{t('seal.total', locale, { count: formatDecimal(String(total.state.value.total), locale) })}</p> : null}
        </aside>
        {gone ? null : <MySeals contractId={contractId} desk={desk} locale={locale} />}
        {children}
      </div>
    </>
  );
}

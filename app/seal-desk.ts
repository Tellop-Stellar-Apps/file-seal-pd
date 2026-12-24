/** What the parts of the page share: the wallet and what stands in its way, one change at a time, and the questions to ask again after a change. */

import { useEffect } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { StellarProblem } from '../lib/stellar/network.ts';

import type { Reading } from './reading.ts';
import { problemWords } from './stellar-problems.ts';
import type { ChangeDesk } from './use-change.ts';
import type { WalletSeen } from './wallet-seen.ts';

export type Again = () => Promise<unknown>;

export type SealDesk = ChangeDesk & {
  readonly wallet: WalletSeen;
  /** Keeps a question to ask again after each change; answers how to forget it. */
  readonly keepAsking: (again: Again) => () => void;
};

/** Asks `again` after each change on the page, for as long as this part is drawn. */
export function useAskedAgain({ keepAsking }: Pick<SealDesk, 'keepAsking'>, again: Again): void {
  useEffect(() => keepAsking(again), [keepAsking, again]);
}

/** Why the last question got no answer, or `null`. What is still drawn may then be older than a change that went through. */
export function missedBy(state: Reading<unknown>): StellarProblem | null {
  if (state.kind === 'read') return state.missed;
  return state.kind === 'problem' ? state.reason : null;
}

/** What a person without a connected wallet has to do first. `connect` is this part's own way to ask for it, where pressing Connect is enough. */
export function walletFirst(wallet: WalletSeen, connect: string, locale: Locale): string {
  if (wallet.kind === 'preview') return problemWords('open-in-browser', locale);
  if (wallet.kind === 'missing') return problemWords('wallet-missing', locale);
  return wallet.kind === 'wrong-network' ? t('wallet.wrongNetwork', locale) : connect;
}

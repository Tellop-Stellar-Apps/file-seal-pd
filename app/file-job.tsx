'use client';

/**
 * One of the page's two jobs with a file: seal it, or check it. Both work out
 * its fingerprint here, on this computer, then ask the contract for its seal.
 */

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { FileUpload } from '@/components/ui/file-upload';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';

import { fingerprintOfFile } from '../lib/fingerprint/sha256.ts';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ChangeRefused } from '../lib/stellar/change.ts';
import { LONGEST_LABEL, MOST_NAMES, SEAL_REFUSALS, addName, labelBytes, readSeal, readableLabel, sealFile } from '../lib/stellar/seals.ts';
import type { Seal } from '../lib/stellar/seals.ts';

import { NoticeLine } from './notice-line.tsx';
import { useReading } from './reading.ts';
import { missedBy, useAskedAgain, walletFirst } from './seal-desk.ts';
import type { SealDesk } from './seal-desk.ts';
import { Fingerprint, Missed, SealCard } from './seal-parts.tsx';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';

type Job = 'seal' | 'check';

type Picked =
  | { readonly kind: 'none' }
  | { readonly kind: 'reading'; readonly name: string; readonly done: number }
  | { readonly kind: 'refused'; readonly name: string; readonly why: 'too-large' | 'unreadable' | 'empty' }
  | { readonly kind: 'known'; readonly name: string; readonly fingerprint: string };

/** The app's words for a number the contract said no with, and for a change that somebody else's change got ahead of. */
export function refusalWords(end: ChangeRefused, locale: Locale): string | undefined {
  // Another name came first and made the seal's record longer: the network turns the later one down by itself.
  if (end.reason === 'rejected') return t('seal.refused.sameMoment', locale);
  if (end.reason !== 'call-refused') return undefined;
  switch (end.code) {
    case SEAL_REFUSALS.fingerprintNotValid:
      return t('seal.refused.fingerprint', locale);
    case SEAL_REFUSALS.labelLength:
      return t('seal.refused.label', locale);
    case SEAL_REFUSALS.alreadySealed:
      return t('seal.refused.alreadySealed', locale);
    case SEAL_REFUSALS.noSuchSeal:
      return t('seal.refused.noSuchSeal', locale);
    case SEAL_REFUSALS.alreadyBeside:
      return t('seal.refused.alreadyBeside', locale);
    case SEAL_REFUSALS.namesFull:
      return t('seal.refused.namesFull', locale);
    case undefined:
      // The contract said yes in the trial run and no a moment later. The network does not always pass its number on.
      return t('seal.refused.sameMoment', locale);
    default:
      return undefined;
  }
}

function refusedFileWords({ name, why }: Extract<Picked, { readonly kind: 'refused' }>, locale: Locale): string {
  if (why === 'too-large') return t('seal.tooLarge', locale, { name });
  return why === 'empty' ? t('seal.empty', locale, { name }) : t('seal.unreadable', locale, { name });
}

export function FileJob({ job, contractId, desk, locale }: { readonly job: Job; readonly contractId: string; readonly desk: SealDesk; readonly locale: Locale }) {
  const [picked, setPicked] = useState<Picked>({ kind: 'none' });
  /** Stops the file being read now. */
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);

  const take = async (file: File) => {
    const { name } = file;
    reading.current?.abort();
    const mine = new AbortController();
    reading.current = mine;
    if (file.size === 0) {
      setPicked({ kind: 'refused', name, why: 'empty' });
      return;
    }
    setPicked({ kind: 'reading', name, done: 0 });
    const answer = await fingerprintOfFile(file, {
      signal: mine.signal,
      onProgress: (done) => setPicked({ kind: 'reading', name, done }),
    });
    // Another file was chosen meanwhile, or the person pressed Stop.
    if (mine.signal.aborted) return;
    if (answer.ok) setPicked({ kind: 'known', name, fingerprint: answer.fingerprint });
    else if (answer.reason !== 'stopped') setPicked({ kind: 'refused', name, why: answer.reason });
  };
  const stop = () => {
    reading.current?.abort();
    setPicked({ kind: 'none' });
  };

  return (
    <section className="seal-sheet" data-job={job}>
      <h2>{job === 'seal' ? t('seal.sealTitle', locale) : t('seal.checkTitle', locale)}</h2>
      <p>{job === 'seal' ? t('seal.sealIntro', locale) : t('seal.checkIntro', locale)}</p>

      {picked.kind === 'reading' ? (
        <div className="seal-reading">
          <p>{t('seal.reading', locale, { name: picked.name })}</p>
          <Progress aria-label={t('seal.reading', locale, { name: picked.name })} locale={locale} value={Math.round(picked.done * 100)} />
          <Button className="seal-plain" onClick={stop} variant="outline">
            {t('seal.stop', locale)}
          </Button>
        </div>
      ) : (
        <FileUpload
          accept={undefined}
          chooseLabel={t('seal.choose', locale)}
          className={picked.kind === 'none' ? 'seal-drop' : 'seal-drop seal-drop-small'}
          files={[]}
          hint={t('seal.dropHint', locale)}
          label={t('seal.drop', locale)}
          onFiles={(files: File[]) => void take(files[0])}
          onRejected={undefined}
          tooManyLabel={t('seal.oneFile', locale)}
        />
      )}

      {picked.kind === 'refused' ? <NoticeLine kind="refused">{refusedFileWords(picked, locale)}</NoticeLine> : null}
      {picked.kind === 'known' ? (
        <>
          <Fingerprint title={t('seal.fingerprintOf', locale, { name: picked.name })} value={picked.fingerprint} />
          {/* Another file is another question, with nothing left of the last one. */}
          <FileResult contractId={contractId} desk={desk} fingerprint={picked.fingerprint} job={job} key={picked.fingerprint} locale={locale} />
        </>
      ) : null}
    </section>
  );
}

function FileResult(props: { readonly job: Job; readonly contractId: string; readonly fingerprint: string; readonly desk: SealDesk; readonly locale: Locale }) {
  const { job, contractId, fingerprint, desk, locale } = props;
  const { state, again } = useReading(`${contractId} ${fingerprint}`, () => readSeal(contractId, fingerprint));
  useAskedAgain(desk, again);
  const change = useChange(desk, (end) => refusalWords(end, locale));
  const wallet = desk.wallet.kind === 'connected' ? desk.wallet : null;

  const missed = missedBy(state);
  if (missed === null && state.kind !== 'read') return <p role="status">{t('seal.looking', locale)}</p>;

  // A seal that was read stays true. "Not sealed" and the buttons need an answer that is newer than the last change.
  const seal = state.kind === 'read' ? state.value.seal : null;
  return (
    <div className="seal-result" data-sealed={seal === null ? undefined : ''}>
      {seal === null ? null : <SealCard landing locale={locale} own={wallet?.address} seal={seal} />}
      {missed === null ? null : <Missed locale={locale} onAgain={() => void again(true)} words={problemWords(missed, locale)} />}
      {seal === null && missed === null ? (
        <div role="status">
          <h3>{t('seal.notSealed', locale)}</h3>
          <p>{job === 'seal' ? t('seal.notSealedSeal', locale) : t('seal.notSealedCheck', locale)}</p>
        </div>
      ) : null}
      {seal === null && missed === null && job === 'seal' ? (
        <SealForm
          busy={desk.busy}
          locale={locale}
          onSeal={(label) => wallet !== null && void change.start((onStage) => sealFile(contractId, wallet.address, fingerprint, label, onStage), t('seal.done', locale))}
          wait={change.wait}
          wallet={desk.wallet}
        />
      ) : null}
      {seal === null || missed !== null ? null : (
        <NameBeside
          busy={desk.busy}
          locale={locale}
          onAdd={() => wallet !== null && void change.start((onStage) => addName(contractId, wallet.address, fingerprint, onStage), t('seal.added', locale))}
          seal={seal}
          wait={change.wait}
          wallet={desk.wallet}
        />
      )}
      <OutcomeLine locale={locale} outcome={change.outcome} />
    </div>
  );
}

type Wait = ReturnType<typeof useChange>['wait'];

/** The label and the button that seals. It is there only for a wallet that can pay the network's small fee. */
function SealForm(props: { readonly wallet: SealDesk['wallet']; readonly busy: boolean; readonly wait: Wait; readonly locale: Locale; readonly onSeal: (label: string) => void }) {
  const { wallet, locale } = props;
  const [typed, setTyped] = useState('');
  const field = useId();
  if (wallet.kind !== 'connected') return <p>{walletFirst(wallet, t('seal.connectToSeal', locale), locale)}</p>;
  if (wallet.testMoney === BigInt(0)) return <p>{t('seal.needsTestMoney', locale)}</p>;

  const label = typed.trim();
  const tooLong = labelBytes(label) > LONGEST_LABEL;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    props.onSeal(label);
  };
  return (
    <form className="seal-form" onSubmit={submit}>
      <div className="seal-field">
        <label htmlFor={field}>{t('seal.label', locale)}</label>
        <Input
          aria-describedby={`${field}-hint`}
          aria-invalid={tooLong}
          autoComplete="off"
          id={field}
          onChange={(event) => setTyped(event.target.value)}
          placeholder={t('seal.labelPlaceholder', locale)}
          value={typed}
        />
        <p id={`${field}-hint`}>{tooLong ? t('seal.labelTooLong', locale) : t('seal.labelHint', locale)}</p>
      </div>
      <WaitButton busy={props.busy || tooLong || readableLabel(label) === ''} locale={locale} size="lg" type="submit" wait={props.wait}>
        {t('seal.sealAction', locale)}
      </WaitButton>
    </form>
  );
}

/** Where the connected wallet stands with a seal, and the button that puts its name beside it. */
function NameBeside(props: { readonly seal: Seal; readonly wallet: SealDesk['wallet']; readonly busy: boolean; readonly wait: Wait; readonly locale: Locale; readonly onAdd: () => void }) {
  const { seal, wallet, locale } = props;
  if (wallet.kind !== 'connected') return <p>{walletFirst(wallet, t('seal.connectToAdd', locale), locale)}</p>;
  if (seal.by === wallet.address) return <p>{t('seal.yours', locale)}</p>;
  if (seal.names.some((name) => name.wallet === wallet.address)) return <p>{t('seal.alreadyBesideLine', locale)}</p>;
  if (seal.names.length >= MOST_NAMES) return <p>{t('seal.namesFullLine', locale)}</p>;
  if (wallet.testMoney === BigInt(0)) return <p>{t('seal.needsTestMoney', locale)}</p>;
  return (
    <div className="seal-form">
      <p>{t('seal.addHint', locale)}</p>
      <WaitButton busy={props.busy} className="seal-plain" locale={locale} onClick={props.onAdd} variant="outline" wait={props.wait}>
        {t('seal.addAction', locale)}
      </WaitButton>
    </div>
  );
}

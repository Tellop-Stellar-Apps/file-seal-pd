'use client';

/** A short text and its real fingerprint, worked out here as the person types: one changed letter changes it all. No network. */

import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { fingerprintOfText } from '../lib/fingerprint/sha256.ts';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { Fingerprint } from './seal-parts.tsx';

export function LetterLab({ locale }: { readonly locale: Locale }) {
  const sample = t('seal.labSample', locale);
  const [text, setText] = useState(sample);
  const field = useId();
  const first = fingerprintOfText(sample);
  const now = fingerprintOfText(text);
  const different = [...now].filter((character, at) => character !== first[at]).length;
  return (
    <section className="seal-sheet seal-lab">
      <h2>{t('seal.labTitle', locale)}</h2>
      <p>{t('seal.labIntro', locale)}</p>
      <div className="seal-field">
        <label htmlFor={field}>{t('seal.labText', locale)}</label>
        <Input autoComplete="off" id={field} maxLength={200} onChange={(event) => setText(event.target.value)} value={text} />
      </div>
      <Fingerprint first={first} title={t('seal.fingerprint', locale)} value={now} />
      <div className="seal-lab-foot">
        <p role="status">{different === 0 ? t('seal.labSame', locale) : t('seal.labChanged', locale, { count: String(different) })}</p>
        <Button className="seal-plain" disabled={text === sample} onClick={() => setText(sample)} variant="outline">
          {t('seal.labBack', locale)}
        </Button>
      </div>
    </section>
  );
}

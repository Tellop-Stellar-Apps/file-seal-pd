/**
 * The page's working part, pressed as a person presses it, on the stand-in
 * network: a file is sealed once however slow the network is, a name is added
 * once, checking needs no wallet, and every way a file or a call can fail has
 * its words.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { xdr } from '@stellar/stellar-sdk';

import { nothing, sealAnswer, sealsOfAnswer, times, u32 } from './fixtures/press/answers.mjs';
import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { connected, goesThroughOnce, words } from './fixtures/press/twice.mjs';
import { CONTRACT_ID, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { t } = await import('../lib/i18n/index.js');
const { fingerprintOfText } = await import('../lib/fingerprint/sha256.ts');
const { MOST_NAMES, SEAL_REFUSALS } = await import('../lib/stellar/seals.ts');
const { FileJob, refusalWords } = await import('../app/file-job.tsx');
const { MySeals } = await import('../app/my-seals.tsx');
const { SealsArea } = await import('../app/seals-area.tsx');

const ME = WALLET.publicKey();
const BO = FRIEND.publicKey();
const SEAL = 0;
const CHECK = 1;
const area = () => createElement(SealsArea, { contractId: CONTRACT_ID, locale: 'en' });
const file = (text, name = 'plan.pdf') => new File([text], name);
const said = (page, key, params) => page.text().includes(t(key, 'en', params));

/** A contract that keeps what was sealed: `seals` starts it, and each change that went through is added to it. */
function contract(seals = {}) {
  const kept = new Map(Object.entries(seals).map(([text, seal]) => [fingerprintOfText(text), { number: 1, by: BO, names: [], ...seal }]));
  /** What the change now under way will do, once the network says it went through. */
  let next = null;
  let done = 0;
  return ({ name, args }, state) => {
    if (state.landed.length > done) {
      next();
      done = state.landed.length;
    }
    const text = (at) => args[at].str().toString();
    if (name === 'total') return u32(kept.size);
    if (name === 'find') {
      const seal = kept.get(text(0));
      return seal === undefined ? nothing : sealAnswer({ fingerprint: text(0), ...seal });
    }
    if (name === 'seals_of') {
      const mine = [...kept].filter(([, seal]) => seal.by === ME).sort((one, other) => other[1].number - one[1].number);
      return sealsOfAnswer({ count: mine.length, seals: mine.map(([fingerprint, seal]) => sealAnswer({ fingerprint, ...seal })) });
    }
    if (name === 'seal') {
      const [fingerprint, label] = [text(1), text(2)];
      if (kept.has(fingerprint)) return { refused: SEAL_REFUSALS.alreadySealed };
      next = () => kept.set(fingerprint, { number: kept.size + 1, by: ME, label, names: [] });
      return u32(kept.size + 1);
    }
    assert.equal(name, 'add_name');
    const fingerprint = text(1);
    next = () => kept.get(fingerprint).names.push(ME);
    return nothing;
  };
}

async function withPage(answer, check, { open = (tabs) => connected(tabs, area, 'seal.choose'), holds } = {}) {
  const network = standInNetwork(answer, holds);
  try {
    const page = await open(browser());
    await check(page, network);
    page.leave();
  } finally {
    leaveAll();
    network.restore();
  }
}

/** Chooses a file in a drop place and waits for the page's answer about it. */
async function choose(page, at, chosen) {
  page.choose(at, chosen);
  await page.settle();
}

const sealIt = async (page, chosen, label = 'Bridge plan') => {
  await choose(page, SEAL, chosen);
  if (page.button(words('seal.sealAction')) === undefined) return false;
  page.type(words('seal.sealAction'), label);
  return page.press(words('seal.sealAction'));
};

let files = 0;
goesThroughOnce({
  what: 'sealing a file',
  call: 'seal',
  // One contract for each stand-in network: it starts again when nothing has landed there.
  answer: (() => {
    let of = null;
    let made = null;
    return (call, state) => {
      if (of !== state) [of, made] = [state, contract()];
      return made(call, state);
    };
  })(),
  holds: (state) => 10_000 - times(state, 'seal'),
  left: '9,999 test XLM',
  element: area,
  ready: 'seal.choose',
  // A sealed file cannot be sealed again, so each press brings another file: from this wallet still nothing goes twice.
  start: (page) => sealIt(page, file(`file ${(files += 1)}`)),
  goes: true,
});

test('a sealed file shows its stamp, its label and whose seal it is, everywhere on the page', async () => {
  const kept = contract();
  const labels = new Set();
  const answer = (call, state) => {
    if (call.name === 'seal') labels.add(call.args[2].str().toString());
    return kept(call, state);
  };
  await withPage(answer, async (page, network) => {
    assert.ok(said(page, 'seal.total', { count: '0' }));
    assert.ok(said(page, 'seal.mineNone'));
    assert.equal(await sealIt(page, file('my plan'), '  Köprü planı '), true);
    await page.until(() => said(page, 'seal.done'), 'it is sealed');
    assert.deepEqual(network.state.landed, ['seal']);
    assert.ok(said(page, 'seal.stamp') && said(page, 'seal.number', { number: '1' }));
    assert.ok(said(page, 'seal.yours') && said(page, 'seal.you'));
    assert.equal(page.button(words('seal.sealAction')), undefined);
    // The label went without the spaces around it.
    assert.deepEqual([...labels], ['Köprü planı']);
    // The wallet's own list and the total were read again.
    assert.equal(page.text().split('\n').filter((line) => line === 'Köprü planı').length, 2);
    assert.ok(said(page, 'seal.mineCount', { count: '1' }) && said(page, 'seal.total', { count: '1' }));
  });
});

test('the button to seal rests until the label fits', async () => {
  await withPage(contract(), async (page, network) => {
    await choose(page, SEAL, file('my plan'));
    const rests = (label) => {
      page.type(words('seal.sealAction'), label);
      return page.button(words('seal.sealAction')).disabled;
    };
    assert.deepEqual(['', '   ', '\u200B', 'ş'.repeat(31), 'a'.repeat(61)].map(rests), [true, true, true, true, true]);
    assert.ok(said(page, 'seal.labelTooLong'));
    assert.deepEqual(['a', 'ş'.repeat(30), 'a'.repeat(60)].map(rests), [false, false, false]);
    assert.equal(network.state.approvals, 0);
  });
});

test('someone else was faster: the page says so and shows the seal that stays', async () => {
  let faster = false;
  const other = contract({ plan: { by: BO, label: 'Bo was first' } });
  const answer = (call, state) => {
    if (call.name === 'find' && !faster) return nothing;
    if (call.name === 'seal') faster = true;
    return other(call, state);
  };
  await withPage(answer, async (page, network) => {
    assert.equal(await sealIt(page, file('plan')), true);
    await page.until(() => said(page, 'seal.refused.alreadySealed'), 'the page says who was first');
    assert.ok(page.text().includes('Bo was first'));
    assert.equal(network.state.approvals, 0);
    assert.equal(page.button(words('seal.sealAction')), undefined);
  });
});

test('the page cannot be read again after a change: it says so, and nothing that the change made untrue stays', async () => {
  const lost = async (seals, job, key, act) => {
    const kept = contract(seals);
    let cut = false;
    const answer = (call, state) => {
      if (state.landed.length > 0) cut = true;
      if (cut) throw new TypeError('fetch failed');
      return kept(call, state);
    };
    await withPage(answer, async (page, network) => {
      await choose(page, job, file('plan'));
      act(page);
      await page.until(() => said(page, key), 'it went through');
      assert.equal(network.state.landed.length, 1);
      assert.ok(page.button(words('seal.tryAgain')) !== undefined);
      assert.deepEqual([said(page, 'seal.notSealed'), said(page, 'seal.mineNone')], [false, false]);
      assert.deepEqual([page.button(words('seal.sealAction')), page.button(words('seal.addAction'))], [undefined, undefined]);
    });
  };
  await lost({}, SEAL, 'seal.done', (page) => {
    page.type(words('seal.sealAction'), 'Plan');
    page.press(words('seal.sealAction'));
  });
  // The seal itself stays drawn: nobody can change it. Only the names beside it may be old.
  await lost({ plan: { by: BO } }, CHECK, 'seal.added', (page) => page.press(words('seal.addAction')));
});

test('a name goes beside another wallet’s seal once', async () => {
  await withPage(contract({ plan: { by: BO } }), async (page, network) => {
    await choose(page, CHECK, file('plan'));
    assert.equal(page.press(words('seal.addAction')), true);
    await page.until(() => said(page, 'seal.added'), 'the name is there');
    assert.deepEqual(network.state.landed, ['add_name']);
    assert.ok(said(page, 'seal.alreadyBesideLine'));
    assert.equal(page.button(words('seal.addAction')), undefined);
  });
});

test('a slow network never adds a name twice', async () => {
  await withPage(contract({ plan: { by: BO } }), async (page, network) => {
    await choose(page, CHECK, file('plan'));
    network.state.slow = true;
    page.press(words('seal.addAction'));
    await page.until(() => page.text().includes(words('error.stellarStillPending')), 'it may still go through');
    assert.equal(page.press(words('seal.addAction')), false);
    network.land();
    page.lineButton().onClick();
    await page.until(() => said(page, 'seal.alreadyBesideLine'), 'the seal is read again');
    assert.deepEqual([network.state.landed, network.state.approvals], [['add_name'], 1]);
  });
});

test('twenty names leave no place for another', async () => {
  await withPage(contract({ plan: { by: BO, names: Array.from({ length: MOST_NAMES }, () => BO) } }), async (page) => {
    await choose(page, CHECK, file('plan'));
    assert.ok(said(page, 'seal.namesFullLine'));
    assert.equal(page.button(words('seal.addAction')), undefined);
  });
});

test('checking asks no wallet, and tells sealed from not sealed', async () => {
  const open = async (tabs) => {
    tabs.openTab();
    const page = openPage(area());
    await page.settle();
    return page;
  };
  await withPage(contract({ plan: { by: BO } }), async (page, network) => {
    await choose(page, CHECK, file('plan'));
    assert.ok(said(page, 'seal.stamp') && said(page, 'seal.connectToAdd'));
    // One letter more is another file.
    await choose(page, CHECK, file('plan.'));
    assert.ok(said(page, 'seal.notSealedCheck') && !said(page, 'seal.stamp'));
    assert.ok(said(page, 'seal.mineConnect'));
    await choose(page, SEAL, file('another'));
    assert.ok(said(page, 'seal.connectToSeal'));
    assert.equal(page.button(words('seal.sealAction')), undefined);
    assert.equal(network.state.approvals, 0);
  }, { open });
});

test('each way a wallet can be missing has the words that help there, and no button that could only refuse', async () => {
  const network = standInNetwork(contract({ plan: { by: BO } }));
  const first = {
    preview: 'error.stellarOpenInBrowser',
    missing: 'error.stellarWalletMissing',
    'wrong-network': 'wallet.wrongNetwork',
    'not-connected': null,
  };
  try {
    browser().openTab();
    for (const [kind, key] of Object.entries(first)) {
      const desk = { wallet: { kind }, busy: false, onBusy() {}, holds: () => false, wentThrough: () => false, onChanged() {}, keepAsking: () => () => {} };
      const parts = [
        ['seal', 'new', 'seal.connectToSeal'],
        ['check', 'plan', 'seal.connectToAdd'],
      ];
      for (const [job, text, own] of parts) {
        const page = openPage(createElement(FileJob, { job, contractId: CONTRACT_ID, desk, locale: 'en' }));
        await choose(page, 0, file(text));
        assert.ok(said(page, key ?? own), `${kind} ${job}`);
        assert.deepEqual([page.button(words('seal.sealAction')), page.button(words('seal.addAction'))], [undefined, undefined]);
        page.leave();
      }
      const mine = openPage(createElement(MySeals, { contractId: CONTRACT_ID, desk, locale: 'en' }));
      assert.ok(said(mine, key ?? 'seal.mineConnect'), `${kind} mine`);
      mine.leave();
    }
  } finally {
    leaveAll();
    network.restore();
  }
});

test('every number the contract refuses with has words of its own', () => {
  const said = [...Object.values(SEAL_REFUSALS), undefined].map((code) => refusalWords({ ok: false, reason: 'call-refused', hash: null, code }, 'en'));
  assert.equal(new Set(said).size, 7);
  assert.ok(!said.includes(undefined));
  assert.equal(refusalWords({ ok: false, reason: 'unreachable', hash: null }, 'en'), undefined);
});

/** The network's result for a call that failed where the contract runs, as `outcome` names it. It gives no number. */
function failedAs(outcome) {
  const inner = xdr.OperationResultTr.invokeHostFunction(xdr.InvokeHostFunctionResult[outcome]());
  const result = xdr.TransactionResultResult.txFailed([xdr.OperationResult.opInner(inner)]);
  return new xdr.TransactionResult({ feeCharged: new xdr.Int64(100), result, ext: new xdr.TransactionResultExt(0) }).toXDR('base64');
}

test('someone else came at the same moment: a name or a seal that the network then turns down has the words that help', async () => {
  // A second seal of one file is refused where the contract runs; a second name makes the record longer than its trial run did.
  const cases = [
    [CHECK, 'invokeHostFunctionResourceLimitExceeded', (page) => page.press(words('seal.addAction')), 'plan'],
    [SEAL, 'invokeHostFunctionTrapped', (page) => (page.type(words('seal.sealAction'), 'Plan'), page.press(words('seal.sealAction'))), 'new'],
  ];
  for (const [job, outcome, act, text] of cases) {
    await withPage(contract({ plan: { by: BO } }), async (page) => {
      const real = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const answer = await real(input, init);
        const body = await answer.clone().json();
        if (body.result?.status !== 'SUCCESS') return answer;
        return Response.json({ ...body, result: { ...body.result, status: 'FAILED', resultXdr: failedAs(outcome) } });
      };
      await choose(page, job, file(text));
      act(page);
      await page.until(() => said(page, 'seal.refused.sameMoment'), outcome);
    });
  }
});

test('a wallet with no test XLM is told where to get some', async () => {
  await withPage(contract({ plan: { by: BO } }), async (page) => {
    await choose(page, SEAL, file('new'));
    assert.ok(said(page, 'seal.needsTestMoney'));
    assert.equal(page.button(words('seal.sealAction')), undefined);
  }, { holds: () => 0 });
});

test('a file that is empty, too large, cannot be read or is stopped has its words, and nothing is asked', async () => {
  await withPage(contract(), async (page) => {
    await choose(page, SEAL, file('', 'nothing.txt'));
    assert.ok(said(page, 'seal.empty', { name: 'nothing.txt' }));
    await choose(page, SEAL, { name: 'film.mov', size: 500_000_001 });
    assert.ok(said(page, 'seal.tooLarge', { name: 'film.mov' }));
    await choose(page, SEAL, { name: 'a folder', size: 96, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) });
    assert.ok(said(page, 'seal.unreadable', { name: 'a folder' }));

    let go;
    page.choose(SEAL, { name: 'slow.bin', size: 4, slice: () => ({ arrayBuffer: () => new Promise((done) => (go = done)) }) });
    assert.ok(said(page, 'seal.reading', { name: 'slow.bin' }));
    page.press(words('seal.stop'));
    go(new ArrayBuffer(4));
    await page.settle();
    assert.ok(!page.text().includes('slow.bin'));
    // Stopped, and only then found unreadable: the page is done with that file.
    page.choose(SEAL, { name: 'gone.bin', size: 4, slice: () => ({ arrayBuffer: () => new Promise((_, refuse) => (go = refuse)) }) });
    page.press(words('seal.stop'));
    go(new Error('gone'));
    await page.settle();
    assert.ok(!page.text().includes('gone.bin'));
  });
});

test('a cleared test network leaves only what still works', async () => {
  const network = standInNetwork(() => nothing);
  const fetched = globalThis.fetch;
  try {
    const { simulationError } = await import('./fixtures/stellar/fake-network.mjs');
    globalThis.fetch = async (input, init) => {
      const body = init?.body ?? (await input.text?.());
      const asked = typeof body === 'string' && body.startsWith('{') ? JSON.parse(body) : null;
      if (asked?.method !== 'simulateTransaction') return fetched(input, init);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: asked.id, result: simulationError('Error(Storage, MissingValue)') }), { headers: { 'content-type': 'application/json' } });
    };
    browser().openTab();
    const page = openPage(area());
    await page.until(() => said(page, 'seal.gone'), 'the page says that the contract is gone');
    assert.equal(page.button(words('seal.choose')), undefined);
    assert.equal(page.button(words('seal.tryAgain'))?.disabled, undefined);
    page.leave();
  } finally {
    leaveAll();
    network.restore();
  }
});

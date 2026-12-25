'use strict';
// Sends updates to the real function, as Telegram would.
const { after, before, beforeEach, mock, test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const { catalystHeaders, startDataStore, startTelegram } = require('./fakes');

const TOKEN = '123456:TEST-not-a-real-token-0000000000';
const SECRET = 'test_secret-0123456789-0123456789';
const GROUP = -1001234567890;
const SENT = 1766650000;
const ANN = { id: 7, first_name: 'Ann', is_bot: false };
const BO = { id: 8, first_name: 'Bo', is_bot: false };
let store;
let telegram;
let server;
let logged;
let nextId;

before(async () => {
  store = await startDataStore(); // First, because the SDK reads the address when it loads.
  telegram = await startTelegram(TOKEN);
  const handler = require('../functions/expense_bot');
  server = http.createServer((req, res) => handler(Object.assign(req, { headers: { ...req.headers, ...catalystHeaders } }), res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
after(() => { store.stop(); telegram.stop(); server.closeAllConnections(); server.close(); });
beforeEach(() => {
  Object.assign(process.env, {
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_BOT_USERNAME: 'Lunch_bot',
    TELEGRAM_WEBHOOK_SECRET: SECRET,
    ALLOWED_CHAT_IDS: `${GROUP}, 7`,
    TELEGRAM_API_URL: telegram.url,
  });
  Object.assign(store, { rows: [], queries: [], refuse: () => undefined });
  Object.assign(telegram, { calls: [], respond: () => undefined });
  nextId = 10;
  mock.restoreAll();
  logged = mock.method(console, 'error', () => {}).mock;
});

async function post(update, { secret = SECRET, path = '/webhook', method = 'POST' } = {}) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) },
    body: method === 'GET' ? undefined : typeof update === 'string' ? update : JSON.stringify(update),
  });
  return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
}
const update = (text, { from = ANN, chat = { id: GROUP, type: 'supergroup' }, ...rest } = {}) => {
  nextId += 1; // A later message has a higher number and a later time here.
  return { update_id: 5000 + nextId, message: { message_id: nextId, date: SENT + nextId, from, chat, text, ...rest } };
};
const texts = () => telegram.calls.map((c) => c.text);
// Sends one message and returns the answers in the chat.
async function say(text, options) {
  const from = telegram.calls.length;
  assert.equal((await post(update(text, options))).status, 200);
  return texts().slice(from);
}
const logText = () => JSON.stringify(logged.calls.map((c) => c.arguments));

test('adds, lists, removes and settles', async () => {
  assert.deepEqual(await say('/add 12.50 pizza for   all'), ['Added: #11 12.50 pizza for all']);
  assert.deepEqual(await say('/add@lunch_BOT 3,5 tea', { from: BO }), ['Added: #12 3.50 tea']);
  assert.deepEqual(await say('/add 20 taxi', { from: BO }), ['Added: #13 20.00 taxi']);
  assert.deepEqual(await say('/list'), [
    'Total: 36.00\nBo paid 23.50\nAnn paid 12.50\n\n#11 12.50 pizza for all (Ann)\n#12 3.50 tea (Bo)\n#13 20.00 taxi (Bo)',
  ]);
  assert.deepEqual(await say('/remove 12'), ['#12 is not on the list any more.']);
  assert.deepEqual(await say('/remove #99'), ['There is no #99 in this chat.']);
  assert.match((await say('/settle'))[0], /^Total: 32\.50\n[\s\S]*#13 20\.00 taxi \(Bo\)\n\nThis list is closed now/);
  assert.deepEqual(await say('/list'), ['The list is empty. Add something with /add 12.50 pizza']);
  assert.deepEqual(await say('/settle'), ['There is nothing to settle.']);
  assert.equal(store.rows.length, 3); // Closed rows are kept.
});

test('only a request with the secret does anything', async () => {
  for (const secret of [undefined, '', 'wrong', `${SECRET}x`]) {
    assert.equal((await post(update('/add 5 tea'), { secret: secret ?? null })).status, 401);
  }
  assert.equal((await post({}, { path: '/' })).status, 404);
  assert.equal((await post({}, { method: 'GET' })).status, 405);
  assert.deepEqual([store.rows, telegram.calls], [[], []]);
});

test('a missing or odd setting closes the bot, and the log names it without its value', async () => {
  for (const [name, value] of [['TELEGRAM_WEBHOOK_SECRET', ''], ['TELEGRAM_WEBHOOK_SECRET', 'short-value'], ['TELEGRAM_BOT_TOKEN', 'odd/value'], ['TELEGRAM_BOT_USERNAME', '@odd-value']]) {
    const good = process.env[name];
    process.env[name] = value;
    assert.equal((await post(update('/add 5 tea'), { secret: value })).status, 500);
    assert.match(logText(), new RegExp(name));
    assert.doesNotMatch(logText(), /-value|\/value/);
    process.env[name] = good;
  }
  assert.deepEqual([store.rows, telegram.calls], [[], []]);
});

test('the same update again adds nothing, but is answered', async () => {
  const same = update('/add 12.50 pizza');
  await post(same);
  await post(same);
  assert.deepEqual(texts(), ['Added: #11 12.50 pizza', 'Already saved: #11 12.50 pizza']);
  assert.equal(store.rows.length, 1);

  const other = update('/add 1 tea');
  const statuses = await Promise.all(Array.from({ length: 20 }, () => post(other)));
  assert.ok(statuses.every((s) => s.status === 200));
  assert.equal(store.rows.length, 2);
  assert.equal(texts().filter((t) => t === 'Added: #12 1.00 tea').length, 1);
});

test('the same message number in another chat is another expense', async () => {
  const first = update('/add 1 tea');
  await post(first);
  await post({ ...first, message: { ...first.message, chat: { id: 7, type: 'private' } } });
  assert.equal(store.rows.length, 2);
  assert.match((await say('/list'))[0], /^Total: 1\.00\n/);
});

test('a late repeat of /add does not bring back what was removed', async () => {
  const add = update('/add 12.50 pizza');
  await post(add);
  await say('/remove 11');
  await post(add);
  assert.match((await say('/list'))[0], /empty/);
});

test('a late repeat of /settle does not close newer expenses', async () => {
  await say('/add 1 tea');
  const settle = update('/settle');
  await post(settle);
  await say('/add 2 cake');
  await post(settle);
  assert.equal(texts().at(-1), 'There is nothing to settle.');
  assert.match((await say('/list'))[0], /^Total: 2\.00\n/);
});

test('the time decides what /settle closes, not the message number', async () => {
  await say('/add 1 tea', { message_id: 900, date: SENT + 100 });
  const settle = update('/settle', { message_id: 20, date: SENT + 200 }); // A lower number, but later.
  await post(settle);
  assert.match(texts().at(-1), /^Total: 1\.00\n/);
  await say('/add 2 cake', { message_id: 3, date: SENT + 300 }); // The lowest number, but the latest.
  await say('/add 4 jam', { message_id: 4, date: SENT + 200 }); // The same second as /settle: stays open.
  await post(settle);
  assert.equal(texts().at(-1), 'There is nothing to settle.');
  assert.match((await say('/list'))[0], /^Total: 6\.00\n[\s\S]*#4 4\.00 jam \(Ann\)\n#3 2\.00 cake/);
});

test('a list is closed only after it was shown, and only what was shown', async () => {
  await say('/add 1 tea');
  telegram.respond = () => ({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 3 } } });
  const settle = update('/settle');
  assert.equal((await post(settle)).status, 500); // So Telegram sends it again.
  assert.equal(store.rows[0].is_open, 'true');

  // An expense that was sent earlier is stored late, while the list is being shown.
  telegram.respond = () => {
    if (store.rows.length === 1) store.rows.push({ ...store.rows[0], expense_key: `${GROUP}:5`, ROWID: '5', note: 'late' });
  };
  assert.equal((await post(settle)).status, 200);
  assert.deepEqual(store.rows.map((r) => r.is_open), ['false', 'true']);
});

test('answers the way Telegram needs it to stop or to repeat', async () => {
  const cases = [
    [{ status: 403, body: { ok: false, error_code: 403, description: 'Forbidden: bot was kicked' } }, 200],
    [{ status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } }, 200],
    [{ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests' } }, 500],
    [{ status: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' } }, 500],
    [{ status: 502, body: '<html>Bad Gateway</html>' }, 500],
    ['drop', 500],
  ];
  for (const [verdict, status] of cases) {
    telegram.respond = () => verdict;
    assert.equal((await post(update('/help'))).status, status, JSON.stringify(verdict));
  }
  telegram.respond = () => undefined;
  store.refuse = () => ({ status: 500, code: 'INTERNAL_SERVER_ERROR' });
  const add = update('/add 5 tea');
  assert.equal((await post(add)).status, 500);
  store.refuse = () => undefined;
  assert.equal((await post(add)).status, 200);
  assert.equal(store.rows.length, 1);
  // Telegram reads a JSON answer as a method call.
  assert.deepEqual(await post(update('/help')), { status: 200, type: 'text/plain; charset=utf-8', text: 'ok' });
});

test('an answer from Data Store that gets lost does not add twice', async () => {
  let lost = 0;
  store.refuse = ({ method }) => (method === 'POST' && lost++ === 0 ? 'drop' : undefined);
  await post(update('/add 5 tea'));
  assert.equal(lost, 2); // The SDK has sent the insert again by itself.
  assert.equal(store.rows.length, 1);
  assert.deepEqual(texts(), ['Already saved: #11 5.00 tea']);
});

test('the token is never in the log', async () => {
  telegram.respond = () => ({ status: 500, body: { ok: false, error_code: 500, description: `see /bot${TOKEN}/sendMessage` } });
  await post(update('/help'));
  telegram.respond = () => 'drop';
  await post(update('/help'));
  process.env.TELEGRAM_API_URL = 'not an address'; // fetch quotes the whole address in this error.
  await post(update('/help'));
  assert.equal(logged.calls.length, 3);
  assert.doesNotMatch(logText(), /not-a-real-token/);
  assert.match(logText(), /500 see \/bot\[token\]\/sendMessage/);
});

test('a long list is split into messages that fit, and nothing is missing', async () => {
  for (let i = 0; i < 105; i++) {
    store.rows.push({
      ROWID: String(1000 - i), expense_key: `${GROUP}:${i + 1}`, sent_at: String(SENT - 1000 + i), chat_id: String(GROUP), user_id: '7', user_name: 'Ann', amount_cents: '1', note: '🍕'.repeat(50), is_open: 'true',
    });
  }
  const parts = await say('/list');
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 4096));
  const lines = parts.join('\n').split('\n');
  assert.equal(lines[0], 'Total: 1.05'); // All 105, although only the newest 100 are listed.
  assert.match(lines[3], /5 older ones/);
  assert.deepEqual(lines.slice(4).map((l) => Number(/^#(\d+) 0\.01 (?:🍕){50} \(Ann\)$/u.exec(l)[1])), Array.from({ length: 100 }, (_, i) => i + 6));
});

test('reads and closes more than 300 expenses', async () => {
  for (let i = 1; i <= 650; i++) {
    store.rows.push({
      ROWID: String(9007199254740993n + BigInt(i)), expense_key: `${GROUP}:${i}`, sent_at: String(SENT + i), chat_id: String(GROUP), user_id: '7', user_name: 'Ann', amount_cents: '1', note: 'x', is_open: 'true',
    });
  }
  nextId = 1000;
  assert.match((await say('/settle'))[0], /^Total: 6\.50\n/);
  assert.ok(store.rows.every((r) => r.is_open === 'false'));
});

test('refuses amounts and texts that are not clear', async () => {
  for (const text of ['/add', '/add pizza', '/add 12.50', '/add 0 tea', '/add -5 tea', '/add 1,000 tea', '/add 1.234 tea', '/add 1e3 tea', '/add 12345678 tea', `/add 5 ${'x'.repeat(101)}`]) {
    assert.match((await say(text))[0], /^Write it like this/, text);
  }
  assert.match((await say("/remove 1' OR '1'='1"))[0], /^Write it like this/);
  assert.match((await say('/add 5 tea', { message_id: 0 }))[0], /normal message/);
  assert.deepEqual([store.rows, store.queries], [[], []]);
  await say(`/add 0.05 O'Brien's ${'x'.repeat(90)}`);
  assert.equal(store.rows[0].amount_cents, '5');
  assert.equal(store.rows[0].note, `O'Brien's ${'x'.repeat(90)}`);
});

test('a chat that is not allowed learns its ID and nothing else', async () => {
  const chat = { id: 99, type: 'private' };
  assert.deepEqual(await say('/start', { chat }), ['This chat is not allowed yet. Its ID is 99. The owner of the bot can add it to ALLOWED_CHAT_IDS.']);
  for (const text of ['/add 5 tea', '/list', '/help', '/settle', '/remove 1']) assert.deepEqual(await say(text, { chat }), []);
  assert.deepEqual([store.rows, store.queries], [[], []]);
  process.env.ALLOWED_CHAT_IDS = '';
  assert.deepEqual(await say('/add 5 tea'), []);
});

test('ignores what is not for this bot', async () => {
  assert.deepEqual(await say('/add@other_bot 5 tea'), []);
  assert.deepEqual(await say('lunch was 12.50 pizza'), []);
  assert.deepEqual(await say('/unknown'), []);
  assert.deepEqual(await say('/add 5 tea', { from: { id: 1, is_bot: true, first_name: 'Bot' } }), []);
  assert.deepEqual(await say(undefined, { photo: [] }), []);
  assert.equal((await post({ update_id: 1, edited_message: update('/add 5 tea').message })).status, 200);
  assert.equal((await post('no json')).status, 400);
  assert.deepEqual([store.rows, telegram.calls], [[], []]);
  assert.match((await say('/unknown', { chat: { id: 7, type: 'private' } }))[0], /shared list/);
});

test('answers in the same chat and topic, without formatting or previews', async () => {
  await say('/add 5 *tea* <b> https://example.com', { is_topic_message: true, message_thread_id: 3 });
  assert.deepEqual(telegram.calls, [{
    method: 'sendMessage', chat_id: GROUP, message_thread_id: 3, text: 'Added: #11 5.00 *tea* <b> https://example.com', link_preview_options: { is_disabled: true },
  }]);
  await say('/help', { message_thread_id: 3 }); // A thread that is not a topic.
  assert.equal(telegram.calls[1].message_thread_id, undefined);
});

test('every Catalyst service class gets the app', () => {
  const source = readFileSync(require.resolve('../functions/expense_bot/lib/store'), 'utf8');
  assert.deepEqual(source.match(/new (?!Error)\w+\(.*?\)/g), ['new Datastore(app)']);
});

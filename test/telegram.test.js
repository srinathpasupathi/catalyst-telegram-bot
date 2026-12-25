'use strict';
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const { createTelegram, splitText } = require('../functions/expense_bot/lib/telegram');
const { run } = require('../scripts/webhook');
const { listen, startTelegram } = require('./fakes');

const TOKEN = '123456:TEST-not-a-real-token-0000000000';
let telegram;
let env;

before(async () => { telegram = await startTelegram(TOKEN); });
after(() => telegram.stop());
beforeEach(() => {
  telegram.calls = [];
  telegram.respond = () => undefined;
  telegram.results = { getMe: { username: 'lunch_bot' }, getWebhookInfo: { url: 'https://example.com/webhook', pending_update_count: 2 } };
  env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_BOT_USERNAME: 'Lunch_bot', TELEGRAM_WEBHOOK_SECRET: 's'.repeat(32), TELEGRAM_API_URL: telegram.url };
});

test('splits at line ends, and never inside an emoji', () => {
  assert.deepEqual(splitText(''), []);
  assert.deepEqual(splitText('abcd', 4), ['abcd']);
  assert.deepEqual(splitText('ab\ncd', 4), ['ab', 'cd']);
  assert.deepEqual(splitText('abcd\nef', 4), ['abcd', 'ef']);
  assert.deepEqual(splitText('abcdef', 4), ['abcd', 'ef']);
  assert.deepEqual(splitText('abc🍕d', 4), ['abc', '🍕d']);
  assert.deepEqual(splitText('\nabcdef', 4), ['\nabc', 'def']);
});

test('an error holds the token nowhere, also not in its cause', async (t) => {
  const reached = [];
  const other = await listen((req, res) => { reached.push(req.url); res.end('{"ok":true}'); });
  const redirect = await listen((req, res) => { res.writeHead(307, { Location: other.url + req.url }); res.end(); });
  t.after(() => { other.stop(); redirect.stop(); });
  const check = async (apiUrl) => {
    const err = await createTelegram({ token: TOKEN, apiUrl }).call('getMe').then(() => assert.fail('must reject'), (e) => e);
    assert.equal(err.code, 'TELEGRAM_ERROR');
    assert.equal(err.permanent, false);
    assert.doesNotMatch(inspect(err, { depth: 9, showHidden: true }), /not-a-real-token/);
  };
  for (const apiUrl of ['not an address', 'http://127.0.0.1:1', redirect.url]) await check(apiUrl);
  assert.deepEqual(reached, []); // A redirect would carry the token to another server.
  telegram.respond = () => ({ status: 500, body: { ok: false, error_code: 500, description: `see /bot${TOKEN}/getMe` } });
  await check(telegram.url);
});

test('webhook set sends the secret and the right address, and prints neither secret nor token', async () => {
  const lines = [];
  await run(['set', 'https://example.com/server/expense_bot/'], env, (line) => lines.push(line));
  assert.deepEqual(telegram.calls.map((c) => c.method), ['getMe', 'setWebhook', 'setMyCommands', 'getWebhookInfo']);
  assert.deepEqual(telegram.calls[1], {
    method: 'setWebhook', url: 'https://example.com/server/expense_bot/webhook', secret_token: 's'.repeat(32), allowed_updates: ['message'], max_connections: 5,
  });
  assert.deepEqual(lines, ['Webhook: https://example.com/webhook', 'Waiting updates: 2']);
});

test('webhook refuses a wrong address, a wrong bot and a wrong action before it changes anything', async () => {
  await assert.rejects(run(['set', 'http://example.com'], env), /https/);
  await assert.rejects(run(['set'], env), /https/);
  await assert.rejects(run(['toString'], env), /Use: set/);
  await assert.rejects(run(['set', 'https://example.com'], { ...env, TELEGRAM_BOT_USERNAME: 'other_bot' }), /belongs to lunch_bot/);
  assert.deepEqual(telegram.calls.map((c) => c.method), ['getMe']);
});

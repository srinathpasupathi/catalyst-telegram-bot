'use strict';
// The webhook. Telegram sends one update per request and repeats it if the answer is not a 2xx.
const { createHash, timingSafeEqual } = require('node:crypto');
const { handleMessage } = require('./lib/bot');
const { readSettings } = require('./lib/settings');
const { openStore } = require('./lib/store');
const { createTelegram, TelegramError } = require('./lib/telegram');

const MAX_BODY_BYTES = 1024 * 1024;

module.exports = async (req, res) => {
  let settings;
  try {
    settings = readSettings(process.env);
    if (new URL(`http://local${req.url}`).pathname !== '/webhook') return answer(res, 404);
    if (req.method !== 'POST') return answer(res, 405);
    // Anybody can call this address. Only Telegram and you know the secret.
    if (!sameText(req.headers['x-telegram-bot-api-secret-token'], settings.secret)) return answer(res, 401);

    const update = await readJson(req);
    if (!update) return answer(res, 400);
    if (update.message) {
      const telegram = createTelegram(settings);
      await handleMessage(update.message, {
        settings,
        openStore: () => openStore(req),
        reply: (text) => telegram.sendText(update.message, text),
      });
    }
    // Other kinds of updates are accepted and ignored. An error would only bring them back.
    return answer(res, 200);
  } catch (err) {
    log(err, settings);
    // Telegram refuses this message for good, for example because the bot was removed from the chat.
    if (err instanceof TelegramError && err.permanent) return answer(res, 200);
    // Everything else may work later, so let Telegram send the update again.
    return answer(res, 500);
  }
};

function sameText(given, expected) {
  const digest = (text) => createHash('sha256').update(String(text)).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

function answer(res, status) {
  // Plain text on purpose: Telegram reads a JSON answer as a method call.
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(status === 200 ? 'ok' : 'error');
}

// Log chosen fields only, never the whole error. TelegramError never holds the
// address, which has the bot token in it. The replacement is a second line of defence.
function log(err, settings) {
  const message = String(err?.message);
  console.error('expense_bot failed', {
    code: err?.code,
    status: err?.statusCode,
    message: settings ? message.replaceAll(settings.token, '[token]') : message,
  });
}

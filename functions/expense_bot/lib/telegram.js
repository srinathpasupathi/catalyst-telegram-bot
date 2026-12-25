'use strict';
// The only file that talks to Telegram. https://core.telegram.org/bots/api

const MAX_TEXT = 4096; // https://core.telegram.org/bots/api#sendmessage
const TIMEOUT_MS = 15_000; // For all parts of one answer. The function has 30 seconds.

class TelegramError extends Error {
  constructor(method, status, reason) {
    super(`Telegram ${method}: ${status || 'no answer'} ${reason}`);
    this.code = 'TELEGRAM_ERROR';
    this.statusCode = status;
    // 400: Telegram cannot send this message. 403: the bot may not write in this chat.
    this.permanent = status === 400 || status === 403;
  }
}

function createTelegram({ token, apiUrl }) {
  async function call(method, params = {}, signal = AbortSignal.timeout(TIMEOUT_MS)) {
    let status;
    let body;
    try {
      const res = await fetch(`${apiUrl}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        redirect: 'error',
        signal,
      });
      status = res.status;
      body = await res.json();
    } catch (err) {
      // The token is part of the address, and an error from fetch can quote the address.
      // So nothing of the original error is passed on, not even as its cause.
      throw new TelegramError(method, 0, err?.name === 'TimeoutError' ? 'timeout' : 'connection failed or unreadable answer');
    }
    if (body?.ok !== true) {
      throw new TelegramError(method, Number(body?.error_code) || status, String(body?.description || '').replaceAll(token, '[token]').slice(0, 200));
    }
    return body.result;
  }

  return {
    call,
    // Answers in the chat, and in the topic, that the message came from.
    async sendText(message, text) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      for (const part of splitText(text)) {
        await call('sendMessage', {
          chat_id: message.chat.id,
          ...(message.is_topic_message ? { message_thread_id: message.message_thread_id } : {}),
          // No parse_mode, so what people typed is never read as formatting.
          text: part,
          link_preview_options: { is_disabled: true },
        }, signal);
      }
    },
  };
}

// Cuts at the end of a line if possible. A line that is too long itself is cut between two characters.
function splitText(text, max = MAX_TEXT) {
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    let end = rest.lastIndexOf('\n', max);
    if (end <= 0) {
      end = max;
      // An emoji can take two places. Do not cut it in half.
      if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end -= 1;
    }
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).replace(/^\n/, '');
  }
  if (rest) parts.push(rest);
  return parts;
}

module.exports = { createTelegram, splitText, TelegramError };

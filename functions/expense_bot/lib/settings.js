'use strict';

// Fails closed: with a missing or odd value the bot answers nobody. Messages name the variable, never the value.
function readSettings(env) {
  const need = (name, pattern, rule) => {
    if (!pattern.test(env[name] || '')) throw new Error(`${name} must be ${rule}`);
    return env[name];
  };
  return {
    token: need('TELEGRAM_BOT_TOKEN', /^\d+:[\w-]{20,}$/, 'the token from BotFather'),
    username: need('TELEGRAM_BOT_USERNAME', /^\w{3,32}$/, 'the username of the bot, without @'),
    secret: need('TELEGRAM_WEBHOOK_SECRET', /^[\w-]{32,256}$/, '32 to 256 letters, digits, _ or -'),
    allowedChats: (env.ALLOWED_CHAT_IDS || '').split(',').map((id) => id.trim()).filter(Boolean),
    // Only for tests and for your own Bot API server.
    apiUrl: env.TELEGRAM_API_URL || 'https://api.telegram.org',
  };
}

module.exports = { readSettings };

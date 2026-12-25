'use strict';
// Tells Telegram where the bot is. Reads the token from catalyst-config.json, so it does not end up
// in your shell history.
//   npm run webhook -- set https://YOUR_FUNCTION_URL
//   npm run webhook -- info
//   npm run webhook -- delete
const { readSettings } = require('../functions/expense_bot/lib/settings');
const { createTelegram } = require('../functions/expense_bot/lib/telegram');

const COMMANDS = [
  { command: 'add', description: 'Add what you paid: /add 12.50 pizza' },
  { command: 'list', description: 'Show open expenses and totals' },
  { command: 'remove', description: 'Take an expense off the list: /remove 12' },
  { command: 'settle', description: 'Show the list, close it and start a new one' },
  { command: 'help', description: 'Show what I can do' },
];

async function run([action, address], env, print = console.log) {
  const settings = readSettings(env);
  const { call } = createTelegram(settings);
  if (action === 'set') {
    if (!/^https:\/\/[^\s?#]+$/.test(address || '')) throw new Error('Give the function URL. It starts with https://');
    const me = await call('getMe');
    if (me.username.toLowerCase() !== settings.username.toLowerCase()) {
      throw new Error(`TELEGRAM_BOT_USERNAME is ${settings.username}, but the token belongs to ${me.username}`);
    }
    await call('setWebhook', {
      url: `${address.replace(/\/+$/, '')}/webhook`,
      secret_token: settings.secret,
      allowed_updates: ['message'],
      max_connections: 5, // The default is 40. Fewer at once are less likely to meet a limit.
    });
    await call('setMyCommands', { commands: COMMANDS });
  } else if (action === 'delete') {
    await call('deleteWebhook');
  } else if (action !== 'info') {
    throw new Error('Use: set URL, info or delete');
  }
  const info = await call('getWebhookInfo');
  print(`Webhook: ${info.url || 'none'}`);
  print(`Waiting updates: ${info.pending_update_count}`);
  if (info.last_error_message) print(`Last error: ${new Date(info.last_error_date * 1000).toISOString()} ${info.last_error_message}`);
}

module.exports = { run, COMMANDS };

if (require.main === module) {
  let env = {};
  try {
    env = require('../functions/expense_bot/catalyst-config.json').deployment.env_variables;
  } catch {
    console.error('Cannot read functions/expense_bot/catalyst-config.json. Copy the example and fill it in.');
    process.exit(1);
  }
  run(process.argv.slice(2), env).catch((err) => {
    console.error(err.message); // Our own messages only, without the token.
    process.exitCode = 1;
  });
}

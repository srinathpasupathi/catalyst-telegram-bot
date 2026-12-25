'use strict';
// What the bot does with a message. No Catalyst and no Telegram calls in here.

const SHOWN = 100; // Expenses in one list. The totals always count all of them.
const HELP = [
  'I keep a shared list of expenses for this chat.',
  '',
  '/add 12.50 pizza - add what you paid',
  '/list - all open expenses and what each person paid',
  '/remove 12 - take number 12 off the list',
  '/settle - show the list, then close it and start a new one',
].join('\n');

async function handleMessage(message, { settings, openStore, reply }) {
  const command = readCommand(message.text, settings.username);
  if (!command || !message.from || message.from.is_bot) return undefined;

  const chatId = String(message.chat.id);
  if (!settings.allowedChats.includes(chatId)) {
    // Anybody can find a bot. A stranger learns only the ID, which the owner needs for the setup.
    if (command.name !== 'start') return undefined;
    return reply(`This chat is not allowed yet. Its ID is ${chatId}. The owner of the bot can add it to ALLOWED_CHAT_IDS.`);
  }

  switch (command.name) {
    case 'start':
    case 'help':
      return reply(HELP);

    case 'add': {
      const expense = readExpense(command.rest);
      if (!expense) return reply('Write it like this: /add 12.50 pizza\nThe text may have 100 characters. Use a point or a comma for the cents, and nothing for thousands.');
      // The number comes from Telegram and is the same each time an update is repeated. 0 is not a number:
      // Telegram uses it for messages that only you and the bot can see.
      if (!(message.message_id > 0)) return reply('Please send this as a normal message.');
      const isNew = await (await openStore()).add({
        chatId,
        number: message.message_id,
        sentAt: message.date,
        userId: String(message.from.id),
        userName: shorten(message.from.first_name || 'Unknown', 60),
        ...expense,
      });
      // A repeat gets an answer too, because the first answer may never have arrived.
      return reply(`${isNew ? 'Added' : 'Already saved'}: #${message.message_id} ${money(expense.cents)} ${expense.note}`);
    }

    case 'list': {
      const expenses = await (await openStore()).openExpenses(chatId);
      return reply(expenses.length ? listText(expenses) : 'The list is empty. Add something with /add 12.50 pizza');
    }

    case 'remove': {
      const [, number] = /^#?(\d{1,15})$/.exec(command.rest) || [];
      if (!number) return reply('Write it like this: /remove 12\n/list shows the numbers.');
      const found = await (await openStore()).close(chatId, Number(number));
      return reply(found ? `#${Number(number)} is not on the list any more.` : `There is no #${Number(number)} in this chat.`);
    }

    case 'settle': {
      const store = await openStore();
      // Telegram can repeat this update later. Only what was sent before it may be closed. The time decides,
      // not the message number: Telegram promises that numbers are unique in a chat, not that they go up.
      const expenses = (await store.openExpenses(chatId)).filter((e) => e.sentAt < message.date);
      if (!expenses.length) return reply('There is nothing to settle.');
      // First show the list, then close it. The other way round, a lost answer would lose the totals.
      await reply(`${listText(expenses)}\n\nThis list is closed now. The next /add starts a new one.`);
      return store.closeAll(expenses);
    }

    default:
      return message.chat.type === 'private' ? reply(HELP) : undefined;
  }
}

// "/add@my_bot 5 tea" gives { name: 'add', rest: '5 tea' }. Commands for other bots give null.
function readCommand(text, username) {
  const [, name, bot, rest = ''] = /^\/(\w{1,32})(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(typeof text === 'string' ? text : '') || [];
  if (!name || (bot && bot.toLowerCase() !== username.toLowerCase())) return null;
  return { name: name.toLowerCase(), rest: rest.trim() };
}

// Whole cents, never fractions: 0.1 + 0.2 is not 0.3 in JavaScript.
function readExpense(text) {
  const [, whole, cents = '', rest] = /^(\d{1,7})(?:[.,](\d{1,2}))?\s+([\s\S]+)$/.exec(text) || [];
  if (!whole) return null;
  const note = rest.replace(/\s+/g, ' ').trim();
  const total = Number(whole) * 100 + Number(cents.padEnd(2, '0'));
  // Check the length here. Do not leave it to the database.
  return total > 0 && note.length <= 100 ? { cents: total, note } : null;
}

function listText(expenses) {
  const sorted = [...expenses].sort((a, b) => a.sentAt - b.sentAt || a.number - b.number);
  const people = new Map();
  for (const { userId, userName, cents } of sorted) {
    people.set(userId, { name: userName, cents: (people.get(userId)?.cents || 0) + cents });
  }
  const older = sorted.length - SHOWN;
  return [
    `Total: ${money(sorted.reduce((sum, e) => sum + e.cents, 0))}`,
    ...[...people.values()].sort((a, b) => b.cents - a.cents).map((p) => `${p.name} paid ${money(p.cents)}`),
    '',
    ...(older > 0 ? [`The newest ${SHOWN} expenses. ${older} older ones are in the totals.`] : []),
    ...sorted.slice(-SHOWN).map((e) => `#${e.number} ${money(e.cents)} ${e.note} (${e.userName})`),
  ].join('\n');
}

const money = (cents) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const shorten = (text, max) => Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, max).join('');

module.exports = { handleMessage };

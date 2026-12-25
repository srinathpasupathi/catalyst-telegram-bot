'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const TABLE = 'Expenses';
const PAGE = 300; // A query returns 300 rows at most.
const BATCH = 100;

async function openStore(req) {
  // Admin scope, because Telegram has no Catalyst sign-in. index.js has checked the secret,
  // and bot.js the chat, before this runs.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);
  const table = datastore.table(TABLE);
  const query = async (zcql) => (await datastore.executeZCQLQuery(zcql)).map((row) => row[TABLE]);

  return {
    // False if this message is in the table already. The unique column decides, also when Telegram
    // sends the update again while the first request is still running.
    async add({ chatId, number, sentAt, userId, userName, cents, note }) {
      try {
        await table.insertRow({
          expense_key: key(chatId, number),
          chat_id: chatId,
          sent_at: sentAt,
          user_id: userId,
          user_name: userName,
          amount_cents: cents,
          note,
          is_open: true,
        });
        return true;
      } catch (err) {
        if (err?.code === 'DUPLICATE_VALUE') return false;
        throw err;
      }
    },

    async openExpenses(chatId) {
      const expenses = [];
      let last = '0';
      let rows;
      do {
        // ROWID is not in the order of writing. A row that arrives while this runs can be missed.
        // It stays open, so the next list has it.
        rows = await query(`SELECT ROWID, expense_key, sent_at, user_id, user_name, amount_cents, note FROM ${TABLE}`
          + ` WHERE chat_id = ${id(chatId)} AND is_open = true AND ROWID > ${last} ORDER BY ROWID ASC LIMIT ${PAGE}`);
        for (const row of rows) {
          last = String(row.ROWID); // Too long for a JavaScript number.
          expenses.push({
            rowId: last,
            number: Number(row.expense_key.split(':')[1]),
            sentAt: Number(row.sent_at),
            userId: row.user_id,
            userName: row.user_name,
            cents: Number(row.amount_cents),
            note: row.note,
          });
        }
      } while (rows.length === PAGE);
      return expenses;
    },

    // The row stays and is only marked. If it were deleted, a late repeat of its /add would bring it back.
    // Closing twice does no harm, so this needs no lock.
    async close(chatId, number) {
      const rows = await query(`UPDATE ${TABLE} SET is_open = false WHERE expense_key = ${id(key(chatId, number))}`);
      return rows.length > 0;
    },

    // Exactly these rows, and not "all open ones": an expense that arrived meanwhile was not in the totals.
    async closeAll(expenses) {
      for (let i = 0; i < expenses.length; i += BATCH) {
        await table.updateRows(expenses.slice(i, i + BATCH).map((e) => ({ ROWID: e.rowId, is_open: false })));
      }
    },
  };
}

const key = (chatId, number) => `${chatId}:${number}`;

// ZCQL has no bound parameters. Only IDs go into a query. What people type goes in with insertRow.
function id(value) {
  if (!/^-?\d{1,19}(:\d{1,19})?$/.test(value)) throw new Error('Unsafe value for a ZCQL query');
  return `'${value}'`;
}

module.exports = { openStore };

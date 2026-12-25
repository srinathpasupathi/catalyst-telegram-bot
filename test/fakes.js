'use strict';
// Small in-memory stand-ins for the Data Store REST API and the Telegram Bot API. The tests run the
// real @zcatalyst packages and real HTTP requests against them. They copy only what this bot relies
// on, and are not proof of how the real services behave.
const http = require('node:http');

const LENGTHS = { expense_key: 40, chat_id: 20, user_id: 20, user_name: 255, note: 255 };
const COLUMNS = [...Object.keys(LENGTHS), 'sent_at', 'amount_cents', 'is_open'];
const fail = (status, code) => Object.assign(new Error(code), { status, code });

async function listen(handle) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    handle(req, res, Buffer.concat(chunks).toString('utf8'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}

async function startDataStore() {
  // refuse(call) may return { status, code }, or 'drop' to do the work and lose the answer.
  const fake = { rows: [], queries: [], refuse: () => undefined };
  let count = 0;

  function insert(values) {
    if (Object.keys(values).some((c) => !COLUMNS.includes(c))) throw fail(400, 'INVALID_INPUT');
    if (fake.rows.some((r) => r.expense_key === values.expense_key)) throw fail(409, 'DUPLICATE_VALUE');
    // Numbers and booleans become text. Longer text does not fit, so the bot must check the length.
    const row = Object.fromEntries(Object.entries(values).map(([c, v]) => [c, String(v).slice(0, LENGTHS[c])]));
    // Row IDs are longer than a JavaScript number, and not in the order of writing.
    count += 1;
    row.ROWID = String(9007199254740993n + BigInt((count * 7919) % 100003));
    fake.rows.push(row);
    return { ...row };
  }

  function query(zcql) {
    fake.queries.push(zcql);
    const update = /^UPDATE Expenses SET is_open = false WHERE expense_key = '([-\d:]+)'$/.exec(zcql);
    if (update) {
      return fake.rows.filter((r) => r.expense_key === update[1])
        .map((r) => ({ Expenses: { ...Object.assign(r, { is_open: 'false' }), is_open: false } }));
    }
    const [, columns, chatId, after, limit] =
      /^SELECT (.+) FROM Expenses WHERE chat_id = '(-?\d+)' AND is_open = true AND ROWID > (\d+) ORDER BY ROWID ASC LIMIT (\d+)$/.exec(zcql) || [];
    if (!columns || Number(limit) > 300) throw fail(400, 'ZCQL_ERROR');
    return fake.rows.filter((r) => r.chat_id === chatId && r.is_open === 'true' && BigInt(r.ROWID) > BigInt(after))
      .sort((a, b) => (BigInt(a.ROWID) < BigInt(b.ROWID) ? -1 : 1))
      .slice(0, Number(limit))
      .map((r) => ({ Expenses: Object.fromEntries(columns.split(', ').map((c) => [c, r[c]])) }));
  }

  function updateRows(changes) {
    return changes.flatMap(({ ROWID, ...values }) => {
      const row = fake.rows.find((r) => r.ROWID === ROWID);
      if (!row) return []; // The live service leaves a missing row out of its answer, without an error.
      for (const [c, v] of Object.entries(values)) row[c] = String(v);
      return { ROWID, ...values };
    });
  }

  const server = await listen((req, res, text) => {
    const path = req.url.replace(/^\/baas\/v1\/project\/\w+/, '').split('?')[0];
    const verdict = fake.refuse({ method: req.method, path });
    let status = 200;
    let data;
    try {
      if (req.headers.authorization !== 'Zoho-oauthtoken admin') throw fail(401, 'NO_ACCESS');
      if (verdict?.status) throw fail(verdict.status, verdict.code);
      const body = JSON.parse(text);
      if (path === '/query') data = query(body.query);
      else if (path === '/table/Expenses/row' && req.method === 'POST') data = body.map(insert);
      else if (path === '/table/Expenses/row' && req.method === 'PATCH') data = updateRows(body);
      else throw fail(400, 'BAD_REQUEST');
    } catch (err) {
      if (!err.status) throw err;
      status = err.status;
      data = { error_code: err.code, message: err.message };
    }
    if (verdict === 'drop') return req.socket.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ data }));
  });
  process.env.X_ZOHO_CATALYST_CONSOLE_URL = server.url; // The SDK reads its API address from here.
  return Object.assign(fake, { stop: server.stop });
}

async function startTelegram(token) {
  // respond(method, params) may return { status, body }, 'drop' or 'redirect'.
  const fake = { calls: [], respond: () => undefined, results: {} };
  const server = await listen((req, res, text) => {
    const [, given, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url) || [];
    const params = JSON.parse(text || '{}');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    fake.calls.push({ method, ...params });
    const verdict = fake.respond(method, params);
    if (verdict === 'drop') return req.socket.destroy();
    if (verdict) return send(verdict.status, verdict.body);
    if (given !== token) return send(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    if (method === 'sendMessage' && (!params.text || params.text.length > 4096)) {
      return send(400, { ok: false, error_code: 400, description: 'Bad Request: message is too long' });
    }
    return send(200, { ok: true, result: fake.results[method] ?? true });
  });
  return Object.assign(fake, { url: server.url, stop: server.stop });
}

// What Catalyst adds to a request before the function sees it. Telegram is not signed in.
const catalystHeaders = {
  'x-zc-projectid': '1',
  'x-zc-project-key': '1',
  'x-zc-environment': 'Development',
  'x-zc-project-domain': 'example.test',
  'x-zc-admin-cred-type': 'token',
  'x-zc-admin-cred-token': 'admin',
};

module.exports = { catalystHeaders, listen, startDataStore, startTelegram };

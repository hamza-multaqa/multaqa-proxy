/**
 * Multaqa Telegram proxy - Netlify Function.
 * Forwards /bot<TOKEN>/<method> and /file/bot<TOKEN>/<path> to https://api.telegram.org
 * unchanged, and answers / with {ok:true}. Refuses any token other than TOKEN.
 */
const UPSTREAM = 'https://api.telegram.org';
const BOT_PATH = /^\/(file\/)?bot(\d{6,}:[A-Za-z0-9_-]{30,})(\/|$)/;
const STRIP = new Set([
  'host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade',
  'content-length', 'accept-encoding',
  'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host',
  'x-nf-client-connection-ip', 'x-nf-request-id', 'x-nf-geo',
]);

exports.handler = async (event) => {
  const path = event.path || '/';
  const qs = event.rawQuery ? '?' + event.rawQuery : '';

  if (path === '/' || path === '') {
    return json(200, { ok: true, service: 'multaqa-telegram-proxy', forwards: UPSTREAM });
  }

  const m = path.match(BOT_PATH);
  if (!m) {
    return json(404, { ok: false, error: 'only /bot<token>/... and /file/bot<token>/... are proxied' });
  }

  const token = m[2];
  const expected = process.env.TOKEN;
  if (!expected) {
    return json(403, { ok: false, error: 'proxy is not configured: set the TOKEN variable' });
  }
  if (token !== expected) {
    return json(403, { ok: false, error: 'unknown bot token for this proxy' });
  }

  const headers = {};
  for (const [k, v] of Object.entries(event.headers || {})) {
    if (!STRIP.has(k.toLowerCase())) headers[k] = v;
  }

  const init = { method: event.httpMethod, headers, redirect: 'follow' };
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    init.body = event.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64')
      : (event.body || undefined);
  }

  let res;
  try {
    res = await fetch(UPSTREAM + path + qs, init);
  } catch (error) {
    return json(502, { ok: false, error: 'upstream unreachable', detail: String(error) });
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const outHeaders = {};
  res.headers.forEach((v, k) => {
    const lk = k.toLowerCase();
    if (lk === 'content-encoding' || lk === 'transfer-encoding' || lk === 'connection') return;
    outHeaders[k] = v;
  });

  const ct = String(outHeaders['content-type'] || '');
  const isText = /^text\/|application\/json|application\/xml/.test(ct);
  return {
    statusCode: res.status,
    headers: outHeaders,
    body: isText ? buf.toString('utf8') : buf.toString('base64'),
    isBase64Encoded: !isText,
  };
};

function json(status, body) {
  return {
    statusCode: status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  };
}

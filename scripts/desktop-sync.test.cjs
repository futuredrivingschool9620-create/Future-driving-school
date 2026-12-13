// Run with Electron against the built renderer. Network fixtures stay inside each session.
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'fds-desktop-test-')));
app.commandLine.appendSwitch('allow-file-access-from-files');
const host = 'future-driving-school-client.vercel.app';
const index = path.resolve(process.argv[2] || 'client/dist/index.html');
const streams = new Set();
const customers = [];
let localRequests = 0;

async function until(win, expression, timeout = 35000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await win.webContents.executeJavaScript(expression)) return;
    await delay(150);
  }
  throw Error('Timed out waiting for ' + expression);
}

async function openClient(name) {
  const partition = session.fromPartition(name);
  partition.protocol.handle('http', () => { localRequests++; return new Response(null, { status: 503 }); });
  partition.protocol.handle('https', async req => {
    const url = new URL(req.url);
    const headers = {
      'Access-Control-Allow-Origin': req.headers.get('origin') || 'null',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'authorization, content-type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    const json = (body, status = 200) => Response.json(body, { headers, status });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (url.hostname !== host) return json({});
    if (url.pathname === '/api/auth/login') {
      assert.equal((await req.json()).username, 'fixture');
      return json({ accessToken: name, refreshToken: name + '-refresh' });
    }
    if (url.pathname === '/api/events' && url.searchParams.get('token') === name) {
      const stream = new ReadableStream({ start(c) { streams.add(c); } });
      return new Response(stream, { headers: { ...headers, 'Content-Type': 'text/event-stream' } });
    }
    if (req.headers.get('authorization') !== 'Bearer ' + name) return json({}, 401);
    if (url.pathname === '/api/admin/me') return json({ id: name, username: 'fixture' });
    if (url.pathname === '/api/customers' && req.method === 'POST') {
      const row = await req.json();
      customers.push({ ...row, id: row.firstName, vehicles: [], documents: [], createdAt: new Date() });
      return json({ success: true });
    }
    if (url.pathname === '/api/customers') return json({ data: customers, pagination: { page: 1, totalPages: 1, total: customers.length } });
    if (url.pathname.includes('expiring')) return json([]);
    return json({});
  });
  const win = new BrowserWindow({ show: false, webPreferences: { session: partition, backgroundThrottling: false } });
  await win.loadFile(index);
  await until(win, "!!document.getElementById('login-form')");
  await win.webContents.executeJavaScript(`
    for (const [id,value] of [['username','fixture'],['password','test-only']]) {
      const el = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el,value);
      el.dispatchEvent(new Event('input',{bubbles:true}));
    }
    document.querySelector('#login-form').requestSubmit();
  `);
  await until(win, "Array.from(document.links).some(a => a.hash === '#/customers')");
  await win.webContents.executeJavaScript("location.hash='/customers'");
  await until(win, "document.body.innerText.includes('No customers found')");
  return win;
}

async function saveFrom(win, name) {
  const ok = await win.webContents.executeJavaScript(`
    fetch('https://future-driving-school-client.vercel.app/api/customers', {
      method: 'POST', headers: { 'Content-Type':'application/json', Authorization:'Bearer first' },
      body: JSON.stringify({ firstName: ${JSON.stringify(name)}, phoneNumber:'0000000000' })
    }).then(r => r.ok)
  `);
  assert.ok(ok);
}

app.whenReady().then(async () => {
  const first = await openClient('first');
  const second = await openClient('second');
  await saveFrom(first, 'CountdownFixture');
  await until(second, "document.body.innerText.includes('CountdownFixture')");
  await saveFrom(first, 'PushFixture');
  assert.ok(streams.size >= 2);
  for (const stream of streams) {
    stream.enqueue(new TextEncoder().encode('data: {"type":"CUSTOMER_UPDATE"}\n\n'));
  }
  await until(second, "document.body.innerText.includes('PushFixture')", 5000);
  assert.equal(localRequests, 0);
  console.log('PASS: two desktop profiles signed in and synchronized using periodic refresh and push.');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });

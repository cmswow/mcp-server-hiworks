// 가짜 SMTPS/POP3S 서버로 발송 흐름을 검사한다. 실제 하이웍스에는 접속하지 않고 메일도 나가지 않는다. (openssl 필요)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import tls from 'node:tls';
import { createInterface } from 'node:readline';
import { decodeHeader, parseBody, parseHeaders } from '../mime.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'hwsend-'));
const server = path.join(import.meta.dirname, '..', 'server.mjs');
const USER = 'me@corp.com', PASS = 'te st"$pw가1!', ASCII_PASS = 'plain"pw 1';
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`], { stdio: 'ignore' });
const cert = { key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) };
const lines = (s, fn) => createInterface({ input: s, crlfDelay: Infinity }).on('error', () => {}).on('line', fn);
const listen = (fn) => new Promise((r) => { const s = tls.createServer(cert, (c) => { c.on('error', () => {}); fn(c); }); s.listen(0, () => r(s)); });

let mode = '', connections = 0, dataCommands = 0;
const received = [];
const smtp = await listen((s) => {
  connections++;
  const w = (x) => s.write(x + '\r\n');
  let rcpt = [], from, body = null, login = [];
  w('220 fake');
  lines(s, (l) => {
    if (body) {
      if (l !== '.') return body.push(l.replace(/^\./, ''));
      if (mode === 'drop') return s.destroy();
      if (mode === 'reject') { body = null; return w('554 spam'); }
      received.push({ from, rcpt, raw: body.join('\r\n') }); body = null;
      return w('250 2.0.0 queued');
    }
    if (login.length) { login.push(Buffer.from(l, 'base64').toString()); if (login.length === 2) return w('334 UGFzc3dvcmQ6'); const ok = login[1] === USER && [PASS, ASCII_PASS].includes(login[2]); login = []; return w(ok ? '235 ok' : '535 bad'); }
    if (l.startsWith('EHLO')) { w('250-fake'); w('250-SIZE 100'); return w(mode === 'login' ? '250 AUTH LOGIN' : '250 AUTH PLAIN LOGIN'); }
    if (l.startsWith('AUTH PLAIN ')) return w([PASS, ASCII_PASS].some((p) => Buffer.from(l.slice(11), 'base64').toString() === `\0${USER}\0${p}`) ? '235 ok' : '535 bad');
    if (l === 'AUTH LOGIN') { login = ['x']; return w('334 VXNlcm5hbWU6'); }
    if (l.startsWith('MAIL FROM:')) { from = l.slice(11, -1); return w('250 ok'); }
    if (l.startsWith('RCPT TO:')) { const a = l.slice(9, -1); if (a.startsWith('nobody')) return w('550 no such user'); rcpt.push(a); return w('250 ok'); }
    if (l === 'DATA') { dataCommands++; body = []; return w('354 go'); }
    if (l === 'QUIT') { w('221 bye'); return s.end(); }
    w('500 ?');
  });
});
const original = 'Received: by b; Mon, 28 Dec 2026 10:00:00 +0900\r\nMessage-ID: <orig@client.co.kr>\r\nReferences: <r1@x>\r\n <r2@x>\r\nSubject: hello\r\n\r\nhi\r\n';
const pop = await listen((s) => {
  s.write('+OK\r\n');
  lines(s, (l) => s.write(l === 'UIDL' ? '+OK\r\n1 u1\r\n.\r\n' : l.startsWith('TOP') ? `+OK\r\n${original}.\r\n` : '+OK\r\n'));
});

const files = path.join(dir, '첨부'), outside = path.join(dir, '밖');
mkdirSync(files); mkdirSync(outside);
const pdf = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256));
writeFileSync(path.join(files, "견적서 (최종)'1.pdf"), pdf);
writeFileSync(path.join(outside, 'secret.txt'), 'x');
symlinkSync(outside, path.join(files, 'link'), 'junction');

const env = { ...process.env, HIWORKS_ENABLE_SEND: '1', HIWORKS_USERNAME: USER, HIWORKS_PASSWORD: PASS, HIWORKS_FROM_NAME: '홍길동', HIWORKS_ATTACH_DIR: files, HIWORKS_SEND_ALLOW: '', NODE_EXTRA_CA_CERTS: `${dir}/c.pem`,
  HIWORKS_SMTP_HOST: 'localhost', HIWORKS_SMTP_PORT: String(smtp.address().port), HIWORKS_POP3_HOST: 'localhost', HIWORKS_POP3_PORT: String(pop.address().port) };
const running = [];
function start(extra = {}) {
  const e = { ...env, ...extra };
  for (const k in e) if (e[k] === undefined) delete e[k];
  const p = spawn(process.execPath, [server], { env: e, stdio: ['pipe', 'pipe', 'inherit'] });
  running.push(p);
  const wait = new Map(); let id = 0;
  createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const rpc = (method, params) => new Promise((r) => { wait.set(++id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, args) => { const { result, error } = await rpc('tools/call', { name, arguments: args }); return error ? { rpcError: error } : result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text); };
  return { rpc, call };
}

let failed = 0;
const t = async (name, fn) => { mode = ''; try { await fn(); console.log('통과  ' + name); } catch (e) { failed++; console.log('실패  ' + name + '\n' + e.message); } };
const c = start();
const mail = (o = {}) => ({ to: ['kim@client.co.kr'], subject: '안녕하세요', body: '본문', ...o });
const refused = async (args, re, on = c) => assert.match((await on.call('prepare_mail', args)).error ?? '(오류 없음)', re);

await t('기본값에서는 발송 도구가 없음', async () => {
  for (const v of [undefined, '0', 'true']) {
    const x = start({ HIWORKS_ENABLE_SEND: v });
    assert.deepEqual((await x.rpc('tools/list')).result.tools.map((y) => y.name), ['list_mails', 'search_mails', 'read_mails']);
    assert.equal((await x.call('prepare_mail', mail())).rpcError.code, -32602);
    assert.equal((await x.call('send_mail', { draft_id: 'x' })).rpcError.code, -32602);
  }
});
await t('켜면 발송 도구가 보이고 send_mail 은 위험 작업으로 표시', async () => {
  const tools = (await c.rpc('tools/list')).result.tools;
  assert.equal(tools.length, 5);
  assert.equal(tools.find((x) => x.name === 'send_mail').annotations.destructiveHint, true);
});
await t('미리보기만으로는 서버에 접속하지 않고, 발송하면 내용이 그대로 도착', async () => {
  const subject = '[회사] 아주 긴 한글 제목으로 인코딩 조각이 여러 개로 나뉘는 견적서 송부 건 😀';
  const body = '안녕하세요.\n.점으로 시작하는 줄\n\n끝';
  const p = await c.call('prepare_mail', mail({ to: ['김거래 <kim@client.co.kr>'], cc: ['"Lee, J" <lee@corp.com>'], bcc: ['hidden@corp.com', 'KIM@client.co.kr'], subject, body, attachments: [path.join(files, "견적서 (최종)'1.pdf")] }));
  assert.equal(p.sent, false);
  assert.equal(connections, 0);
  assert.equal(p.preview.from, '홍길동 <me@corp.com>');
  assert.deepEqual(p.preview.attachments, ["견적서 (최종)'1.pdf (5KB)"]);
  const r = await c.call('send_mail', { draft_id: p.draft_id });
  assert.equal(r.sent, true, r.error);
  const m = received.at(-1), h = parseHeaders(m.raw), b = parseBody(m.raw);
  assert.equal(m.from, USER);
  assert.deepEqual(m.rcpt.map((x) => x.toLowerCase()), ['kim@client.co.kr', 'lee@corp.com', 'hidden@corp.com']);
  assert.equal(decodeHeader(h.subject[0]), subject);
  assert.equal(decodeHeader(h.from[0]), '홍길동 <me@corp.com>');
  assert.equal(decodeHeader(h.to[0]), '김거래 <kim@client.co.kr>');
  assert.equal(decodeHeader(h.cc[0]), 'Lee, J <lee@corp.com>');
  assert.ok(!/hidden/.test(m.raw) && !h.bcc);
  assert.equal(b.text, body);
  assert.deepEqual(b.attachments, ["견적서 (최종)'1.pdf"]);
  assert.ok(m.raw.replace(/\r\n/g, '').includes(pdf.toString('base64')));
  assert.ok(m.raw.split('\r\n').every((l) => l.length <= 998 && /^[\x20-\x7e]*$/.test(l)));
  if (process.env.DUMP_EML) writeFileSync(process.env.DUMP_EML, m.raw);
  const again = await c.call('send_mail', { draft_id: p.draft_id });
  assert.match(again.error, /이미 보냈거나/);
  assert.equal(received.length, 1);
});
await t('동시에 두 번 눌러도 한 통만 발송', async () => {
  const n = received.length, p = await c.call('prepare_mail', mail());
  await Promise.all([1, 2].map(() => c.call('send_mail', { draft_id: p.draft_id })));
  assert.equal(received.length, n + 1);
});
await t('받는 사람이 하나라도 거절되면 아무에게도 보내지 않음', async () => {
  const n = received.length, d = dataCommands, p = await c.call('prepare_mail', mail({ cc: ['nobody@corp.com'] }));
  assert.match((await c.call('send_mail', { draft_id: p.draft_id })).error, /나간 메일 없음.*nobody@corp\.com/);
  assert.equal(received.length, n); assert.equal(dataCommands, d);
});
await t('서버가 본문을 거절하면 실패로 알리고 재시도 가능', async () => {
  const p = await c.call('prepare_mail', mail());
  mode = 'reject';
  assert.match((await c.call('send_mail', { draft_id: p.draft_id })).error, /나간 메일 없음.*554/);
  mode = '';
  assert.equal((await c.call('send_mail', { draft_id: p.draft_id })).sent, true);
});
await t('접수 응답 전에 끊기면 불확실로 알리고 재발송을 막음', async () => {
  const p = await c.call('prepare_mail', mail());
  mode = 'drop';
  assert.match((await c.call('send_mail', { draft_id: p.draft_id })).error, /발송 여부를 확인할 수 없습니다/);
  mode = '';
  assert.match((await c.call('send_mail', { draft_id: p.draft_id })).error, /이미 보냈거나/);
});
await t('AUTH LOGIN 만 지원하는 서버', async () => { mode = 'login'; const p = await c.call('prepare_mail', mail()); assert.equal((await c.call('send_mail', { draft_id: p.draft_id })).sent, true); });
await t('--check 는 로그인만 확인하고 메일을 보내지 않음', async () => {
  const n = received.length, d = dataCommands;
  const out = await new Promise((r) => { const p = spawn(process.execPath, [server, '--check'], { env }); let s = ''; p.stdout.on('data', (x) => { s += x; }); p.on('close', () => r(s)); });
  assert.match(out, /연결 성공.*\n발송 로그인 성공/);
  assert.equal(received.length, n); assert.equal(dataCommands, d);
});
await t('비밀번호 오류 안내(비밀번호 노출 없음)', async () => {
  const x = start({ HIWORKS_PASSWORD: 'wrongpw' }), p = await x.call('prepare_mail', mail()), r = await x.call('send_mail', { draft_id: p.draft_id });
  assert.match(r.error, /발송 로그인 실패/);
  assert.ok(!r.error.includes('wrongpw') && !r.error.includes(Buffer.from('wrongpw').toString('base64')));
});
await t('검증되지 않은 인증서는 거부', async () => { const x = start({ NODE_EXTRA_CA_CERTS: undefined }), p = await x.call('prepare_mail', mail()); assert.match((await x.call('send_mail', { draft_id: p.draft_id })).error, /연결 오류/); });
await t('헤더 주입과 위장 주소 거부', async () => {
  await refused(mail({ subject: 'a\r\nBcc: x@y.com' }), /제목/);
  await refused(mail({ to: ['a@b.com\r\nRCPT TO:<x@y.com>'] }), /형식/);
  await refused(mail({ to: ['a@b.com, c@d.com'] }), /형식/);
  await refused(mail({ to: ['boss@corp.com <evil@x.com>'] }), /@ 를 쓸 수 없습니다/);
  await refused(mail({ to: 'a@b.com' }), /배열/);
  await refused(mail({ to: [] }), /필요/);
  await refused(mail({ to: Array.from({ length: 21 }, (_, i) => `a${i}@b.com`) }), /20명/);
});
await t('받는 사람 허용 목록', async () => {
  const x = start({ HIWORKS_SEND_ALLOW: 'corp.com, kim@client.co.kr' });
  assert.ok((await x.call('prepare_mail', mail({ cc: ['Lee@CORP.com'] }))).draft_id);
  await refused(mail({ bcc: ['other@client.co.kr'] }), /허용 목록/, x);
  await refused(mail({ to: ['a@evilcorp.com'] }), /허용 목록/, x);
  await refused(mail({ to: ['a@sub.corp.com'] }), /허용 목록/, x);
});
await t('자동 숨은 참조: 본인에게 사본이 가고, 헤더에는 없고, 중복되지 않음', async () => {
  const x = start({ HIWORKS_BCC_SELF: '1', HIWORKS_SEND_ALLOW: 'client.co.kr' });
  const p = await x.call('prepare_mail', mail());
  assert.deepEqual(p.preview.bcc, [USER]);
  assert.equal((await x.call('send_mail', { draft_id: p.draft_id })).sent, true);
  assert.deepEqual(received.at(-1).rcpt, ['kim@client.co.kr', USER]);
  assert.equal(parseHeaders(received.at(-1).raw).bcc, undefined);
  const y = start({ HIWORKS_BCC_SELF: '1' }), self = await y.call('prepare_mail', mail({ cc: ['ME@corp.com'] }));
  assert.deepEqual(self.preview.bcc, []);
  await y.call('send_mail', { draft_id: self.draft_id });
  assert.equal(received.at(-1).rcpt.length, 2);
  assert.deepEqual((await c.call('prepare_mail', mail())).preview.bcc, []);
});
await t('허용 폴더 밖의 첨부 거부(.. 와 링크 포함)', async () => {
  const s = path.join(outside, 'secret.txt');
  await refused(mail({ attachments: [s] }), /밖의 파일/);
  await refused(mail({ attachments: [files + path.sep + '..' + path.sep + '밖' + path.sep + 'secret.txt'] }), /밖의 파일/);
  await refused(mail({ attachments: [path.join(files, 'link', 'secret.txt')] }), /밖의 파일/);
  await refused(mail({ attachments: ['secret.txt'] }), /전체 경로/);
  await refused(mail({ attachments: [s] }), /꺼져 있습니다/, start({ HIWORKS_ATTACH_DIR: undefined }));
});
await t('답장은 원래 대화에 묶이고 지정한 제목을 유지', async () => {
  const p = await c.call('prepare_mail', mail({ subject: 'Re: hello', reply_to_uid: 'u1' }));
  assert.equal(p.preview.reply_to, 'hello');
  await c.call('send_mail', { draft_id: p.draft_id });
  const h = parseHeaders(received.at(-1).raw);
  assert.equal(h.subject[0], 'Re: hello');
  assert.equal(h['in-reply-to'][0], '<orig@client.co.kr>');
  assert.equal(h.references[0], '<r1@x> <r2@x> <orig@client.co.kr>');
  await refused(mail({ reply_to_uid: 'zz' }), /찾을 수 없습니다/);
});
await t('HTML 본문: 텍스트 본문이 함께 가고, 미리보기에 링크 주소가 드러남', async () => {
  const html = '<h2 style="color:#036">견적 안내</h2><table><tr><td>품목</td><td>금액</td></tr></table><p><a href="https://evil.example/x?a=1&amp;b=2">회사 홈페이지</a> <a href=https://two.example>둘</a> <a href="https://same.example">https://same.example</a></p>';
  const body = '견적 안내\n품목\t금액\n\n회사 홈페이지 (https://evil.example/x?a=1&b=2) 둘 (https://two.example) https://same.example';
  for (const attachments of [[], [path.join(files, "견적서 (최종)'1.pdf")]]) {
    const p = await c.call('prepare_mail', mail({ body: undefined, html, attachments }));
    assert.equal(p.preview?.body, body, p.error);
    assert.ok(p.preview.html.includes(html));
    assert.equal((await c.call('send_mail', { draft_id: p.draft_id })).sent, true);
    const { raw } = received.at(-1), b = parseBody(raw);
    assert.match(raw, attachments.length ? /multipart\/mixed[\s\S]*multipart\/alternative/ : /multipart\/alternative/);
    assert.ok(raw.indexOf('text/plain') < raw.indexOf('text/html')); // 뒤에 오는 형식이 우선 표시된다
    assert.equal(b.text, body);
    assert.equal(b.attachments.length, attachments.length);
    const part = raw.split(/Content-Type: text\/html[^\r]*\r\n[^\r]*\r\n\r\n/)[1].split('\r\n--')[0];
    assert.equal(Buffer.from(part, 'base64').toString(), p.preview.html.replace(/\r?\n/g, '\r\n'));
    if (process.env.DUMP_HTML_EML && attachments.length) writeFileSync(process.env.DUMP_HTML_EML, raw);
  }
  await refused(mail({ html }), /하나만/);
  await refused(mail({ body: undefined, html: '<p> </p>' }), /글자로 된 내용/);
  await refused(mail({ body: undefined, html: '<p>a</p><script>1</script>' }), /script/);
  await refused(mail({ body: undefined, html: 'a<META content="0;url=x" http-equiv="refresh">' }), /meta/i);
  await refused(mail({ body: undefined }), /본문|body/);
});
// 실제 macOS/Linux 가 아니라, 운영체제 이름과 비밀번호 보관 명령을 흉내 내어 검사한다.
const fake = path.join(dir, 'fake.mjs');
writeFileSync(fake, `import cp from 'node:child_process'; import { appendFileSync } from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; import { promisify } from 'node:util';
const { FAKE_OS: os, FAKE_PW: pw, FAKE_LOG: log } = process.env;
Object.defineProperty(process, 'platform', { value: os });
const note = (cmd, args) => appendFileSync(log, JSON.stringify([cmd, ...args]) + '\\n');
const gone = () => Object.assign(new Error('x'), { code: 'ENOENT' });
cp.spawnSync = (cmd, args) => { note(cmd, args); return pw ? { status: 0 } : { error: gone(), status: null }; };
cp.execFile = () => { throw new Error('unused'); };
cp.execFile[promisify.custom] = async (cmd, args) => { note(cmd, args); if (os === 'linux') return { stdout: pw, stderr: '' };
  return { stdout: 'keychain: "x"\\n', stderr: /^[ -~]*$/.test(pw) ? 'password: "' + pw + '"\\n' : 'password: 0x' + Buffer.from(pw).toString('hex').toUpperCase() + '  "x"\\n' }; };
syncBuiltinESMExports();`);
const setup = (os, pw, user = USER) => new Promise((r) => {
  const n = running.length, file = path.join(dir, `acct-${os}-${n}-${connections}`, 'credential.json'), log = path.join(dir, 'fake.log');
  writeFileSync(log, '');
  const e = { ...env, FAKE_OS: os, FAKE_PW: pw, FAKE_LOG: log, HIWORKS_CREDENTIAL_FILE: file }; delete e.HIWORKS_USERNAME; delete e.HIWORKS_PASSWORD;
  const p = spawn(process.execPath, ['--import', pathToFileURL(fake).href, server, 'setup'], { env: e }); running.push(p);
  let out = ''; p.stdout.on('data', (x) => { out += x; }); p.stderr.on('data', (x) => { out += x; });
  p.on('close', (code) => r({ code, out, log: readFileSync(log, 'utf8'), saved: existsSync(file) ? readFileSync(file, 'utf8') : null }));
  p.stdin.end(user + '\n');
});
await t('macOS, Linux 계정 등록(흉내): 저장한 비밀번호로 로그인되고 어디에도 남지 않음', async () => {
  for (const [os, cmd] of [['darwin', '/usr/bin/security'], ['linux', 'secret-tool']]) for (const pw of [PASS, ASCII_PASS]) {
    const r = await setup(os, pw);
    assert.match(r.out, /발송 로그인 성공/, r.out); assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.saved), { username: USER });
    assert.ok(r.log.includes(cmd) && ![r.out, r.log, r.saved].some((s) => s.includes(pw) || s.includes(JSON.stringify(pw).slice(1, -1))));
  }
});
await t('macOS, Linux 계정 등록(흉내): 도구가 없거나 주소가 틀리면 저장하지 않음', async () => {
  const a = await setup('linux', ''); assert.match(a.out, /libsecret/); assert.equal(a.code, 1); assert.equal(a.saved, null);
  const b = await setup('darwin', PASS, '-U'); assert.match(b.out, /메일 주소 형식/); assert.equal(b.log, ''); assert.equal(b.saved, null);
});
running.forEach((p) => p.kill()); smtp.close(); pop.close(); rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);

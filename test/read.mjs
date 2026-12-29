// 가짜 POP3S 서버를 띄워 MCP 전체 흐름을 검사한다. 실제 하이웍스에는 접속하지 않는다. (openssl 필요)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { createInterface } from 'node:readline';

const dir = mkdtempSync(path.join(tmpdir(), 'hwtest-'));
const server = path.join(import.meta.dirname, '..', 'server.mjs');
const PASS = 'te st"$pw가1!';
const ps = (cmd, env) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { env: { ...process.env, PSModulePath: '', ...env }, encoding: 'utf8' }).trim();

const euc = new Map(), td = new TextDecoder('euc-kr');
for (let a = 0x81; a < 0xff; a++) for (let b = 0x41; b < 0xff; b++) { const c = td.decode(Buffer.from([a, b])); if (c.length === 1 && c !== '\ufffd') euc.set(c, [a, b]); }
const toEuc = (s) => Buffer.from([...s].flatMap((c) => euc.get(c) ?? [c.charCodeAt(0)]));
const b64 = (b) => Buffer.from(b).toString('base64');
const ago = (h) => new Date(Date.now() - h * 3600e3).toUTCString().replace('GMT', '+0000');
const utf = (s) => Buffer.from(s).toString('latin1');

const half = Buffer.from('회의 일정 안내');
const mails = [
  ...Array.from({ length: 29 }, (_, i) => `Received: from x by y; ${ago(24 * 40 + 30 - i)}\r\nFrom: old@x.com\r\nSubject: old ${i}\r\n\r\nold\r\n`),
  // 본문 검색이 앞부분만 받는 긴 메일
  `Received: from x by y; ${ago(24 * 10)}\r\nFrom: big@x.com\r\nSubject: big\r\n\r\n${utf('앞단어')}\r\n${'x\r\n'.repeat(4000)}${utf('끝단어')}\r\n`,
  // EUC-KR 제목(B)과 본문(8bit), 보낸 쪽 Date 는 엉터리
  `Received: from a\r\n by b; ${ago(5)} (KST)\r\nDate: Mon, 1 Jan 2001 00:00:00 +0900\r\nFrom: =?ks_c_5601-1987?B?${b64(toEuc('김거래'))}?= <kim@client.co.kr>\r\nTo: me@corp.com\r\nSubject: =?EUC-KR?B?${b64(toEuc('견적서 요청'))}?=\r\nContent-Type: text/plain; charset="cp949"\r\n\r\n${toEuc('견적 부탁드립니다\r\n..점으로 시작').toString('latin1')}\r\n`,
  // 글자 중간에서 잘린 UTF-8 제목, multipart, HTML 전용, 한글 첨부 이름
  `Received: by b; ${ago(3)}\r\nFrom: "Lee" <lee@corp.com>\r\nTo: me@corp.com\r\nSubject: =?UTF-8?B?${b64(half.subarray(0, 4))}?=\r\n =?UTF-8?B?${b64(half.subarray(4))}?=\r\nContent-Type: multipart/mixed;\r\n boundary="b1"\r\n\r\n--b1\r\nContent-Type: multipart/alternative; boundary=b2\r\n\r\n--b2\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('<style>p{}</style><p>내일 <b>3시</b>&nbsp;회의</p><p>A&amp;B</p>')}\r\n--b2--\r\n--b1\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename*0*=UTF-8''${encodeURIComponent('회의')};\r\n filename*1*=${encodeURIComponent('록')}.pdf\r\n\r\nxxx\r\n--b1--\r\n`,
  // QP 본문, 인코딩 안 된 UTF-8 제목
  `Received: by b; ${ago(1)}\r\nFrom: news@shop.com\r\nSubject: ${utf('할인 소식')}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n=EA=B0=80=\r\n=EB=82=98 a=3Db\r\n`,
];
// 맨 앞 점은 전송 시 두 개로 바뀐다. 위의 '..점' 은 원문 '.점' 을 뜻하지 않고 원문 그대로 '..점' 이다.
const stuff = (s) => s.replace(/^\./gm, '..');

const cmds = [];
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`], { stdio: 'ignore' });
const srv = tls.createServer({ key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) }, (s) => {
  s.on('error', () => {});
  // 응답을 둘로 쪼개 보낸다. 요청이 이어서 와도 순서는 지킨다.
  let last = Promise.resolve();
  const w = (x) => { const b = Buffer.from(x, 'latin1'), h = b.length >> 1; last = last.then(() => { s.write(b.subarray(0, h)); return new Promise((r) => setTimeout(r, 1)); }).then(() => { s.write(b.subarray(h)); }); };
  const multi = (x) => w(`+OK\r\n${x}${x && !x.endsWith('\r\n') ? '\r\n' : ''}.\r\n`);
  w('+OK fake\r\n');
  createInterface({ input: s }).on('line', (l) => {
    const [c, a, b] = l.split(' '); cmds.push(c);
    const raw = mails[a - 1];
    if (c === 'PASS') w(l.slice(5) === PASS ? '+OK\r\n' : '-ERR bad password\r\n');
    else if (c === 'UIDL') multi(mails.map((_, i) => `${i + 1} u${i + 1}`).join('\r\n'));
    else if (c === 'LIST') multi(mails.map((m, i) => `${i + 1} ${m.length}`).join('\r\n'));
    else if (c === 'RETR') multi(stuff(raw));
    else if (c === 'TOP') { const i = raw.indexOf('\r\n\r\n') + 4; multi(stuff(raw.slice(0, i) + raw.slice(i).split('\r\n').slice(0, +b).join('\r\n'))); }
    else w('+OK\r\n');
  });
});
await new Promise((r) => srv.listen(0, r));

const cred = path.join(dir, 'credential.json');
const save = (pw) => writeFileSync(cred, '\ufeff' + JSON.stringify({ username: 'me@corp.com', password: ps('ConvertFrom-SecureString (ConvertTo-SecureString $env:P -AsPlainText -Force)', { P: pw }) }));
save(PASS);
const env = { ...process.env, HIWORKS_CREDENTIAL_FILE: cred, HIWORKS_POP3_HOST: 'localhost', HIWORKS_POP3_PORT: String(srv.address().port), NODE_EXTRA_CA_CERTS: `${dir}/c.pem` };

function start(e = env) {
  const p = spawn(process.execPath, [server], { env: e, stdio: ['pipe', 'pipe', 'inherit'] });
  const wait = new Map(); let id = 0;
  createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const rpc = (method, params) => new Promise((r) => { wait.set(++id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, args) => { const { result } = await rpc('tools/call', { name, arguments: args }); return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text); };
  return { p, rpc, call };
}

let failed = 0;
const t = async (name, fn) => { try { await fn(); console.log('통과  ' + name); } catch (e) { failed++; console.log('실패  ' + name + '\n' + e.message); } };
const c = start();
await t('초기화와 도구 목록', async () => {
  assert.equal((await c.rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.deepEqual((await c.rpc('tools/list')).result.tools.map((x) => x.name), ['list_mails', 'search_mails', 'read_mails']);
  assert.equal((await c.rpc('nope')).error.code, -32601);
});
await t('최근 24시간 목록, 한글 제목, 수신 시각 우선', async () => {
  const r = await c.call('list_mails', {});
  assert.deepEqual(r.mails.map((m) => m.subject), ['할인 소식', '회의 일정 안내', '견적서 요청']);
  assert.equal(r.mails[2].from, '김거래 <kim@client.co.kr>');
  assert.equal(r.complete, true);
});
await t('limit 에 걸리면 불완전으로 표시', async () => { const r = await c.call('list_mails', { limit: 2 }); assert.equal(r.count, 2); assert.equal(r.complete, false); });
await t('since 형식 오류', async () => assert.match((await c.call('list_mails', { since: 'abc' })).error, /형식/));
await t('검색', async () => { const r = await c.call('search_mails', { query: '견적서 KIM' }); assert.deepEqual(r.mails.map((m) => m.uid), ['u31']); });
await t('본문 검색: 켰을 때만 본문과 첨부 이름을 찾고, 걸린 곳을 보여줌', async () => {
  assert.equal((await c.call('search_mails', { query: '내일' })).count, 0);
  const r = await c.call('search_mails', { query: '내일 3시', in_body: true });
  assert.deepEqual(r.mails.map((m) => [m.uid, m.snippet]), [['u32', '내일 3시 회의 A&B']]);
  assert.equal(r.complete, true);
  const both = await c.call('search_mails', { query: '견적서 점으로', in_body: true }); // 하나는 제목, 하나는 EUC-KR 본문
  assert.deepEqual(both.mails.map((m) => m.uid), ['u31']);
  const file = await c.call('search_mails', { query: '회의록', in_body: true });
  assert.deepEqual(file.mails.map((m) => m.matched_attachments), [['회의록.pdf']]);
});
await t('본문 검색: 다 확인하지 못하면 알림', async () => {
  assert.equal((await c.call('search_mails', { query: '앞단어', in_body: true })).count, 1);
  const cut = await c.call('search_mails', { query: '끝단어', in_body: true });
  assert.equal(cut.count, 0); assert.match(cut.note, /큰 메일 1통은 앞부분/);
  const x = start({ ...env, HIWORKS_BODY_SEARCH_MS: '-1' }), late = await x.call('search_mails', { query: '앞단어', in_body: true });
  assert.equal(late.complete, false); assert.match(late.incomplete_reason, /시간 제한/); x.p.kill();
});
await t('본문 읽기: EUC-KR, HTML, QP, 첨부 이름, 점 복원', async () => {
  const { mails: m } = await c.call('read_mails', { uids: ['u31', 'u32', 'u33', 'zz'] });
  assert.equal(m[0].body, '견적 부탁드립니다\n..점으로 시작');
  assert.equal(m[1].body, '내일 3시\u00a0회의\nA&B'.replace('\u00a0', ' '));
  assert.deepEqual(m[1].attachments, ['회의록.pdf']);
  assert.equal(m[2].body, '가나 a=b');
  assert.ok(m[3].error);
});
await t('동시 요청', async () => { const r = await Promise.all([c.call('list_mails', {}), c.call('search_mails', { query: '회의' })]); assert.equal(r[0].count, 3); assert.equal(r[1].count, 1); });
await t('비밀번호 오류 안내(비밀번호 노출 없음)', async () => { save('wrongpw'); const r = await c.call('list_mails', {}); assert.match(r.error, /로그인 실패/); assert.ok(!r.error.includes('wrongpw')); save(PASS); });
await t('검증되지 않은 인증서는 거부', async () => { const { NODE_EXTRA_CA_CERTS, ...e } = env; const x = start(e); assert.match((await x.call('list_mails', {})).error, /연결 오류/); x.p.kill(); });
await t('삭제 명령을 보내지 않음', async () => assert.deepEqual([...new Set(cmds)].sort(), ['LIST', 'PASS', 'QUIT', 'RETR', 'TOP', 'UIDL', 'USER']));
c.p.kill(); srv.close(); rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed}개 실패` : '\n모두 통과');
process.exit(failed ? 1 : 0);

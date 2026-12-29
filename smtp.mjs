// 발송용 SMTPS 클라이언트(처음부터 TLS). 받는 사람이 한 명이라도 거절되면 본문을 보내지 않고 중단한다.
import tls from 'node:tls';

const TIMEOUT_MS = 60_000;

export async function smtpSend({ host, port, username, password, from, recipients, data }) {
  let buf = '', lines = [], pending = null, error = null;
  const fail = (e) => { error ??= e; const p = pending; pending = null; p?.reject(error); sock.destroy(); };
  const pump = () => {
    let i;
    while (pending && (i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      lines.push(line);
      if (!/^\d{3}( |$)/.test(line)) continue; // 250- 처럼 이어지는 줄
      const p = pending, reply = { code: Number(line.slice(0, 3)), lines: lines.map((l) => l.slice(4)) };
      pending = null; lines = [];
      p.resolve(reply);
    }
  };
  // 인증서 검증은 Node 기본값(켜짐)을 그대로 쓴다.
  const sock = tls.connect({ host, port, servername: host });
  sock.setTimeout(TIMEOUT_MS, () => fail(new Error('메일 서버 응답 시간 초과')));
  sock.on('data', (d) => { buf += d.toString('utf8'); pump(); });
  sock.on('error', (e) => fail(new Error(`메일 서버 연결 오류: ${e.message}`)));
  sock.on('close', () => fail(new Error('메일 서버가 연결을 끊었습니다')));

  const reply = () => new Promise((resolve, reject) => { if (error) return reject(error); pending = { resolve, reject }; pump(); });
  const expect = async (code, what) => {
    const r = await reply();
    if (r.code !== code) throw new Error(`${what}: ${r.code} ${r.lines.join(' ')}`);
    return r;
  };
  const cmd = (line, code, what) => { if (!error) sock.write(line + '\r\n'); return expect(code, what); };
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

  try {
    await expect(220, '메일 서버 접속 실패');
    const auth = (await cmd('EHLO [127.0.0.1]', 250, '메일 서버 인사 실패')).lines.find((l) => /^AUTH[ =]/i.test(l))?.toUpperCase() ?? '';
    const denied = '발송 로그인 실패 (아이디/비밀번호와 하이웍스의 POP3/SMTP 사용 설정을 확인하세요)';
    if (/\bPLAIN\b/.test(auth)) await cmd(`AUTH PLAIN ${b64(`\0${username}\0${password}`)}`, 235, denied);
    else if (/\bLOGIN\b/.test(auth)) {
      await cmd('AUTH LOGIN', 334, denied);
      await cmd(b64(username), 334, denied);
      await cmd(b64(password), 235, denied);
    } else throw new Error('메일 서버가 지원하는 로그인 방식(PLAIN, LOGIN)이 없습니다');
    if (data === undefined) { await cmd('QUIT', 221, '종료 실패'); return; } // 로그인 확인만
    await cmd(`MAIL FROM:<${from}>`, 250, '보내는 주소 거절');
    for (const r of recipients) await cmd(`RCPT TO:<${r}>`, 250, `받는 주소 거절(${r})`);
    await cmd('DATA', 354, '본문 전송 거절');

    let sent;
    if (!error) sock.write(data.replace(/^\./gm, '..') + '\r\n.\r\n');
    // 여기서 연결이 끊기면 서버가 이미 접수했을 수도 있다. 거절 응답과 구분해서 알린다.
    try { sent = await reply(); } catch (e) { e.uncertain = true; throw e; }
    if (sent.code !== 250) throw new Error(`메일 서버가 접수를 거절: ${sent.code} ${sent.lines.join(' ')}`);
    try { await cmd('QUIT', 221, ''); } catch { /* 이미 접수됨 */ }
    return sent.lines.join(' ');
  } finally { error ??= new Error('연결이 닫혔습니다'); sock.destroy(); }
}

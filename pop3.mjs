// 읽기 전용 POP3S 클라이언트. 허용 목록에 없는 명령(DELE 등)은 보내지 않는다.
import tls from 'node:tls';

const ALLOWED = new Set(['USER', 'PASS', 'STAT', 'LIST', 'UIDL', 'TOP', 'RETR', 'QUIT']);
const TIMEOUT_MS = 30_000;

export class Pop3 {
  #sock; #buf = ''; #seen = 0; #queue = []; #error = null; // 응답은 요청 순서대로 오므로 여러 명령을 이어 보내고 차례로 짝짓는다

  static async open({ host, port, username, password }) {
    const c = new Pop3();
    await c.#connect(host, port);
    try {
      await c.#cmd('USER', [username]);
      try {
        await c.#cmd('PASS', [password]);
      } catch (e) {
        throw new Error(`로그인 실패: ${e.message} (아이디/비밀번호와 하이웍스의 POP3 사용 설정을 확인하세요)`);
      }
    } catch (e) { c.close(); throw e; }
    return c;
  }

  async #connect(host, port) {
    const greeting = this.#wait(false);
    // 인증서 검증은 Node 기본값(켜짐)을 그대로 쓴다.
    this.#sock = tls.connect({ host, port, servername: host });
    this.#sock.setTimeout(TIMEOUT_MS, () => this.#fail(new Error('메일 서버 응답 시간 초과')));
    this.#sock.on('data', (d) => { this.#buf += d.toString('latin1'); this.#check(); });
    this.#sock.on('error', (e) => this.#fail(new Error(`메일 서버 연결 오류: ${e.message}`)));
    this.#sock.on('close', () => this.#fail(new Error('메일 서버가 연결을 끊었습니다')));
    await greeting;
  }

  #fail(e) {
    this.#error ??= e;
    for (const p of this.#queue.splice(0)) p.reject(this.#error);
    this.#sock?.destroy();
  }

  #wait(multi) {
    return new Promise((resolve, reject) => {
      if (this.#error) return reject(this.#error);
      this.#queue.push({ multi, resolve, reject });
    });
  }

  #check() {
    while (this.#queue.length) {
      const eol = this.#buf.indexOf('\r\n');
      if (eol < 0) return;
      const status = this.#buf.slice(0, eol), ok = status.startsWith('+OK'), multi = ok && this.#queue[0].multi;
      let next = eol + 2, body = '';
      if (multi) {
        const end = this.#buf.indexOf('\r\n.\r\n', Math.max(eol, this.#seen - 4));
        if (end < 0) { this.#seen = this.#buf.length; return; } // 이미 본 부분은 다시 찾지 않는다
        body = this.#buf.slice(next, end + 2); next = end + 5;
      }
      this.#buf = this.#buf.slice(next); this.#seen = 0;
      const p = this.#queue.shift();
      if (!ok) p.reject(new Error(status.replace(/^-ERR\s*/, '') || '서버 오류'));
      else p.resolve(multi ? body.replace(/^\.\./gm, '.') : status);
    }
  }

  #cmd(name, args = [], multi = false) {
    if (!ALLOWED.has(name)) throw new Error(`허용되지 않은 명령: ${name}`);
    if (args.some((a) => /[\r\n]/.test(String(a)))) throw new Error('잘못된 입력값');
    const reply = this.#wait(multi);
    if (!this.#error) this.#sock.write([name, ...args].join(' ') + '\r\n', 'utf8');
    return reply;
  }

  async #table(name) {
    const m = new Map();
    for (const line of (await this.#cmd(name, [], true)).split('\r\n')) {
      const [n, v] = line.trim().split(/\s+/);
      if (n && v) m.set(Number(n), v);
    }
    return m;
  }
  uidl() { return this.#table('UIDL'); }
  async sizes() {
    const t = await this.#table('LIST');
    return new Map([...t].map(([n, v]) => [n, Number(v)]));
  }
  top(n, lines) { return this.#cmd('TOP', [n, lines], true); }
  retr(n) { return this.#cmd('RETR', [n], true); }

  async quit() { try { await this.#cmd('QUIT'); } catch { /* 이미 끊김 */ } this.close(); }
  close() { this.#error ??= new Error('연결이 닫혔습니다'); this.#sock?.destroy(); }
}

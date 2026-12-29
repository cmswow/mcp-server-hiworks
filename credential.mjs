// 환경 변수(HIWORKS_USERNAME, HIWORKS_PASSWORD)가 있으면 그것을, 없으면 setup 이 저장한 계정을 읽는다.
// 비밀번호 보관: Windows 는 DPAPI 로 암호화한 파일, macOS 는 키체인, Linux 는 Secret Service(secret-tool).
import { execFile, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const credentialFile = () => process.env.HIWORKS_CREDENTIAL_FILE || path.join(homedir(), '.hiworks-mail', 'credential.json');

const SERVICE = 'mcp-server-hiworks';
// 저장할 때 비밀번호는 각 도구가 직접 묻는다. 명령줄 인자나 이 프로그램을 거치지 않는다.
const STORES = {
  darwin: {
    cmd: '/usr/bin/security',
    save: (u) => ['add-generic-password', '-U', '-s', SERVICE, '-a', u, '-w'],
    // -w 는 한글 등이 섞인 비밀번호를 표시 없이 16진수로 바꿔 내보낸다. -g 는 그 경우 0x 를 붙여 구분할 수 있다.
    read: (u) => ['find-generic-password', '-s', SERVICE, '-a', u, '-g'],
    parse: ({ stderr }) => { const m = stderr.match(/^password: (?:0x([0-9A-F]+)|"(.*)"$)/mi); return m?.[1] ? Buffer.from(m[1], 'hex').toString() : m?.[2]; },
    missing: 'macOS 의 security 명령을 찾을 수 없습니다.',
  },
  linux: {
    cmd: 'secret-tool',
    save: (u) => ['store', '--label=Hiworks Mail', 'service', SERVICE, 'username', u],
    read: (u) => ['lookup', 'service', SERVICE, 'username', u],
    parse: ({ stdout }) => stdout.replace(/\r?\n$/, ''),
    missing: 'secret-tool 이 없습니다. libsecret-tools(Debian/Ubuntu) 또는 libsecret(Fedora/Arch)을 설치하세요.',
  },
};

export async function saveCredential(username) {
  const store = STORES[process.platform];
  if (!store) throw new Error('이 운영체제에서는 HIWORKS_USERNAME, HIWORKS_PASSWORD 환경 변수를 쓰세요.');
  if (!/^[^\s@]+@[^\s@]+$/.test(username)) throw new Error('메일 주소 형식이 아닙니다.');
  const r = spawnSync(store.cmd, store.save(username), { stdio: 'inherit' });
  if (r.error?.code === 'ENOENT') throw new Error(store.missing);
  if (r.error || r.status !== 0) throw new Error('비밀번호를 저장하지 못했습니다.');
  await mkdir(path.dirname(credentialFile()), { recursive: true, mode: 0o700 });
  await writeFile(credentialFile(), JSON.stringify({ username }) + '\n', { mode: 0o600 });
}

export async function loadCredential() {
  const { HIWORKS_USERNAME: username, HIWORKS_PASSWORD: password } = process.env;
  if (username && password) return { username, password };
  let data;
  try { data = JSON.parse((await readFile(credentialFile(), 'utf8')).replace(/^\ufeff/, '')); }
  catch { throw new Error('등록된 하이웍스 계정이 없습니다. setup 을 먼저 실행하세요.'); }
  if (process.platform !== 'win32') {
    const store = STORES[process.platform];
    if (!store) throw new Error('이 운영체제에서는 HIWORKS_USERNAME, HIWORKS_PASSWORD 환경 변수를 쓰세요.');
    let out;
    try { out = store.parse(await promisify(execFile)(store.cmd, store.read(data.username))); }
    catch (e) { if (e.code === 'ENOENT') throw new Error(store.missing); }
    if (!out) throw new Error('저장된 비밀번호를 읽지 못했습니다. setup 을 다시 실행하세요.');
    return { username: data.username, password: out };
  }
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;$s=ConvertTo-SecureString $env:HW_ENC;[Console]::Out.Write((New-Object Net.NetworkCredential("",$s)).Password)';
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    // PowerShell 7 에서 물려받은 PSModulePath 는 5.1 의 모듈 로딩을 깨뜨릴 수 있어 뺀다.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
    const { stdout } = await promisify(execFile)(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...env, HW_ENC: data.password }, windowsHide: true });
    if (!stdout) throw new Error();
    return { username: data.username, password: stdout.replace(/^\ufeff/, '') };
  } catch { throw new Error('저장된 비밀번호를 풀지 못했습니다. setup 을 다시 실행하세요.'); }
}

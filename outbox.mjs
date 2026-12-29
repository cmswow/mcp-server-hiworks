// 발송은 두 단계다. prepare 가 내용을 확정해 보관하고, send 는 확정된 그 내용만 한 번 보낸다.
import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { buildMessage, parseAddress, showAddress } from './compose.mjs';
import { htmlToText, tidy } from './mime.mjs';
import { smtpSend } from './smtp.mjs';

const TTL_MS = 30 * 60_000;
const MAX_RECIPIENTS = 20;
const MAX_ATTACH_BYTES = 25_000_000; // 하이웍스 한도 40MB 에서 base64 로 늘어나는 양을 뺀 값

export const sendEnabled = () => process.env.HIWORKS_ENABLE_SEND === '1';
const list = (name, sep) => (process.env[name] ?? '').split(sep).map((s) => s.trim()).filter(Boolean);
const drafts = new Map();

function addresses(v, name) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Error(`${name} 은(는) 주소 배열이어야 합니다`);
  return v.map(parseAddress);
}

function checkAllowed(email) {
  const allow = list('HIWORKS_SEND_ALLOW', ',').map((s) => s.toLowerCase().replace(/^@/, ''));
  const e = email.toLowerCase();
  if (allow.length && !allow.some((a) => (a.includes('@') ? e === a : e.endsWith('@' + a)))) throw new Error(`허용 목록(HIWORKS_SEND_ALLOW)에 없는 주소입니다: ${email}`);
}

async function loadAttachments(files) {
  if (files === undefined || files === null) return [];
  if (!Array.isArray(files)) throw new Error('attachments 는 파일 경로 배열이어야 합니다');
  if (!files.length) return [];
  const roots = await Promise.all(list('HIWORKS_ATTACH_DIR', path.delimiter).map((d) => realpath(d).catch(() => { throw new Error(`첨부 폴더(HIWORKS_ATTACH_DIR)를 찾을 수 없습니다: ${d}`); })));
  if (!roots.length) throw new Error('첨부가 꺼져 있습니다. HIWORKS_ATTACH_DIR 에 첨부를 허용할 폴더를 지정하세요.');
  const out = [];
  let total = 0;
  for (const f of files) {
    if (typeof f !== 'string' || !path.isAbsolute(f)) throw new Error(`첨부는 전체 경로로 지정하세요: ${f}`);
    // 링크를 따라간 실제 위치로 검사해야 허용 폴더 밖의 파일이 섞이지 않는다.
    const real = await realpath(f).catch(() => { throw new Error(`첨부 파일을 찾을 수 없습니다: ${f}`); });
    const inside = roots.some((r) => { const rel = path.relative(r, real); return rel && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel); });
    if (!inside) throw new Error(`허용된 첨부 폴더(HIWORKS_ATTACH_DIR) 밖의 파일입니다: ${f}`);
    const info = await stat(real), name = path.basename(real);
    if (!info.isFile()) throw new Error(`파일이 아닙니다: ${f}`);
    if (name.length > 100) throw new Error(`첨부 파일 이름이 너무 깁니다(100자까지): ${name}`);
    if ((total += info.size) > MAX_ATTACH_BYTES) throw new Error(`첨부 합계가 ${MAX_ATTACH_BYTES / 1e6}MB 를 넘습니다`);
    out.push({ name, content: await readFile(real) });
  }
  return out;
}

// 미리보기의 본문이 실제로 보일 내용과 달라지지 않도록, 텍스트 본문은 따로 받지 않고 HTML 에서 만든다. 링크는 주소까지 드러낸다.
function readHtml(html) {
  if (typeof html !== 'string' || !html.trim() || html.length > 500_000) throw new Error('html 은 1~500000자여야 합니다');
  const banned = html.match(/<\s*(script|iframe|object|embed|form|base|meta\s[^>]*http-equiv\s*=\s*["']?refresh)\b/i);
  if (banned) throw new Error(`메일에 쓸 수 없는 태그입니다: ${banned[1].split(/\s/)[0]}`);
  const linked = html.replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, x, y, z, label) => {
    const url = (x ?? y ?? z).trim();
    return htmlToText(label).trim() === htmlToText(url).trim() ? label : `${label} (${url})`;
  });
  const body = tidy(htmlToText(linked));
  if (!body) throw new Error('html 에 글자로 된 내용이 없습니다');
  const full = /<html[\s>]/i.test(html) ? html : `<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head><body>\n${html}\n</body></html>`;
  return { body, html: full };
}

export async function prepare(a, { username, getThread }) {
  const to = addresses(a.to, 'to'), cc = addresses(a.cc, 'cc'), bcc = addresses(a.bcc, 'bcc');
  if (!to.length) throw new Error('받는 사람(to)이 필요합니다');
  const recipients = [...new Map([...to, ...cc, ...bcc].map((x) => [x.email.toLowerCase(), x.email])).values()];
  if (recipients.length > MAX_RECIPIENTS) throw new Error(`받는 사람은 모두 합쳐 ${MAX_RECIPIENTS}명까지입니다`);
  recipients.forEach(checkAllowed);
  const { subject } = a;
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 300 || /[\x00-\x1f\x7f]/.test(subject)) throw new Error('제목(subject)은 줄바꿈 없이 1~300자여야 합니다');
  const isHtml = a.html !== undefined && a.html !== null;
  if (isHtml && a.body) throw new Error('body 와 html 중 하나만 쓰세요. html 을 쓰면 텍스트 본문은 자동으로 만들어집니다.');
  const { body, html } = isHtml ? readHtml(a.html) : { body: a.body };
  if (typeof body !== 'string' || !body.trim() || body.length > 200_000) throw new Error('본문(body)은 1~200000자여야 합니다');
  let from;
  try { from = parseAddress(username); } catch { throw new Error('등록된 계정이 메일 주소 형식이 아니라 발송할 수 없습니다. setup 을 다시 실행해 전체 메일 주소로 등록하세요.'); }
  from.name = (process.env.HIWORKS_FROM_NAME ?? '').replace(/[\x00-\x1f\x7f<>@"]/g, '').trim();
  // SMTP 로 보낸 메일은 웹메일의 보낸 메일함에 남지 않아서, 켜 두면 자신에게 사본을 보낸다. 사용자가 정한 설정이라 허용 목록과 인원 제한은 적용하지 않는다.
  if (process.env.HIWORKS_BCC_SELF === '1' && !recipients.some((r) => r.toLowerCase() === from.email.toLowerCase())) {
    bcc.push({ name: '', email: from.email });
    recipients.push(from.email);
  }
  const attachments = await loadAttachments(a.attachments);
  const { subject: original, ...thread } = a.reply_to_uid ? await getThread(String(a.reply_to_uid)) : {};

  const now = Date.now();
  for (const [id, d] of drafts) if (d.expires < now) drafts.delete(id);
  const id = randomUUID();
  drafts.set(id, { expires: now + TTL_MS, from: from.email, recipients, subject, build: () => buildMessage({ from, to, cc, subject, body, html, attachments, ...thread }) });
  return {
    draft_id: id, sent: false,
    preview: {
      from: showAddress(from), to: to.map(showAddress), cc: cc.map(showAddress), bcc: bcc.map(showAddress), subject, body, ...(html && { html }),
      attachments: attachments.map((f) => `${f.name} (${Math.ceil(f.content.length / 1024)}KB)`),
      ...(original && { reply_to: original }),
    },
    next: '아직 보내지 않았습니다. 미리보기를 사용자에게 그대로 보여주고, 보내라는 답을 받은 뒤 send_mail 을 호출하세요. 30분 뒤 만료됩니다.',
  };
}

export async function send(a, { host, port, credential }) {
  const id = String(a.draft_id ?? ''), d = drafts.get(id);
  drafts.delete(id); // 같은 메일이 두 번 나가지 않도록 보내기 전에 지운다
  if (!d || d.expires < Date.now()) throw new Error('보낼 메일을 찾을 수 없습니다. 이미 보냈거나 만료됐습니다. prepare_mail 부터 다시 하세요.');
  try {
    const { username, password } = await credential();
    if (username.trim() !== d.from) throw new Error('미리보기 뒤에 등록된 계정이 바뀌었습니다. prepare_mail 부터 다시 하세요.');
    const response = await smtpSend({ host, port, username, password, from: d.from, recipients: d.recipients, data: d.build() });
    return { sent: true, subject: d.subject, recipients: d.recipients, server_response: response };
  } catch (e) {
    if (e.uncertain) throw new Error(`발송 여부를 확인할 수 없습니다: ${e.message}. 이미 나갔을 수 있으니 다시 보내지 말고, 사용자에게 받는 사람이나 반송 메일로 확인하라고 알리세요.`);
    drafts.set(id, d); // 나가지 않은 것이 확실하므로 같은 draft_id 로 다시 시도할 수 있다
    throw new Error(`발송하지 못했습니다(나간 메일 없음): ${e.message}`);
  }
}

// 보낼 메일의 주소 검사와 원문(MIME) 작성. 본문과 첨부는 base64, 한글 헤더는 encoded-word 로 만든다.
import { randomUUID } from 'node:crypto';

const ADDR = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z0-9-]{2,63}$/;

export function parseAddress(input) {
  const s = String(input).trim();
  const m = s.match(/^([^<>]*)<([^<>]+)>$/);
  const email = (m ? m[2] : s).trim(), name = m ? m[1].trim().replace(/^"(.*)"$/, '$1') : '';
  if (s.length > 320 || /[\x00-\x1f\x7f]/.test(s) || !ADDR.test(email)) throw new Error(`메일 주소 형식이 아닙니다: ${JSON.stringify(s.slice(0, 100))}`);
  // "사장님@회사 <다른주소>" 처럼 이름을 주소로 위장하거나 주소 여러 개를 한 칸에 넣은 경우를 막는다.
  if (name.includes('@')) throw new Error(`이름에 @ 를 쓸 수 없습니다. 주소는 하나씩 나눠 넣으세요: ${JSON.stringify(s)}`);
  return { name, email };
}
export const showAddress = ({ name, email }) => (name ? `${name} <${email}>` : email);

function encodeWords(s) {
  const parts = [];
  let cur = '';
  for (const ch of s) { // 글자 중간에서 자르지 않는다
    if (Buffer.byteLength(cur + ch) > 42) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n ');
}
const header = (s) => (/^[\x20-\x7e]{0,60}$/.test(s) && !s.includes('=?') ? s : encodeWords(s));
const address = ({ name, email }) => (!name ? email : `${/^[A-Za-z0-9 ]{1,60}$/.test(name) ? name : encodeWords(name)} <${email}>`);
const base64 = (buf) => buf.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');
const rfc5987 = (s) => encodeURIComponent(s).replace(/['()*!]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

const textPart = (type, s) => `Content-Type: text/${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64(Buffer.from(s.replace(/\r\n?|\n/g, '\r\n')))}`;
function multipart(kind, parts) {
  const boundary = `=_${randomUUID()}`;
  return `Content-Type: multipart/${kind}; boundary="${boundary}"\r\n\r\n${parts.map((p) => `--${boundary}\r\n${p}\r\n`).join('')}--${boundary}--`;
}

export function buildMessage({ from, to, cc = [], subject, body, html, attachments = [], inReplyTo, references = [] }) {
  const content = html ? multipart('alternative', [textPart('plain', body), textPart('html', html)]) : textPart('plain', body);
  const head = [
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `From: ${address(from)}`,
    `To: ${to.map(address).join(',\r\n ')}`,
    ...(cc.length ? [`Cc: ${cc.map(address).join(',\r\n ')}`] : []),
    `Subject: ${header(subject)}`,
    `Message-ID: <${randomUUID()}@${from.email.split('@')[1]}>`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${[...references, inReplyTo].join('\r\n ')}`] : []),
    'MIME-Version: 1.0',
  ].join('\r\n');
  if (!attachments.length) return `${head}\r\n${content}`;
  const files = attachments.map(({ name, content }) =>
    `Content-Type: application/octet-stream;\r\n name="${encodeWords(name)}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment;\r\n filename*=UTF-8''${rfc5987(name)}\r\n\r\n${base64(content)}`);
  return `${head}\r\n${multipart('mixed', [content, ...files])}`;
}

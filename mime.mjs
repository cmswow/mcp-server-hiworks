// 메일 원문(latin1 문자열) 해석: 헤더, 본문, 첨부 이름. 한글 인코딩(UTF-8, EUC-KR/CP949)을 처리한다.
function decodeBytes(buf, charset) {
  if (charset) {
    const cs = charset.trim().toLowerCase().replace(/^(cp949|ms949|uhc|x-windows-949)$/, 'euc-kr');
    if (cs !== 'us-ascii') try { return new TextDecoder(cs).decode(buf); } catch { /* 모르는 이름이면 추정 */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('euc-kr').decode(buf); }
}
const fromQP = (s) => Buffer.from(
  s.replace(/[ \t]+$/gm, '').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');

export function decodeHeader(raw = '') {
  // 이어진 조각은 바이트로 합친 뒤 디코딩해야 글자가 조각 경계에서 깨지지 않는다.
  const re = /=\?([^?*]+)(?:\*[^?]*)?\?([BbQq])\?([^?]*)\?=/g;
  let out = '', last = 0, run = null, m;
  const flush = () => { if (run) out += decodeBytes(Buffer.concat(run.parts), run.cs); run = null; };
  while ((m = re.exec(raw))) {
    const gap = raw.slice(last, m.index);
    const cs = m[1].toLowerCase();
    if (!run || gap.trim() || run.cs !== cs) {
      flush();
      if (gap.trim() || last === 0) out += decodeBytes(Buffer.from(gap, 'latin1'));
      run = { cs, parts: [] };
    }
    run.parts.push(m[2].toUpperCase() === 'B' ? Buffer.from(m[3], 'base64') : fromQP(m[3].replace(/_/g, ' ').replace(/ /g, '=20')));
    last = re.lastIndex;
  }
  flush();
  return (out + decodeBytes(Buffer.from(raw.slice(last), 'latin1'))).replace(/\s+/g, ' ').trim();
}

function split(raw) {
  if (raw.startsWith('\r\n')) return ['', raw.slice(2)];
  const i = raw.indexOf('\r\n\r\n');
  return i < 0 ? [raw, ''] : [raw.slice(0, i), raw.slice(i + 4)];
}
export function parseHeaders(raw) {
  const h = {};
  for (const line of split(raw)[0].replace(/\r\n[ \t]+/g, ' ').split('\r\n')) {
    const i = line.indexOf(':');
    if (i > 0) (h[line.slice(0, i).trim().toLowerCase()] ??= []).push(line.slice(i + 1).trim());
  }
  return h;
}

function params(value = '') {
  const p = {}, cont = {};
  for (const m of value.matchAll(/;\s*([^=;\s]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) {
    const key = m[1].toLowerCase(), v = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3].trim();
    const c = key.match(/^([^*]+)\*(?:(\d+)(\*)?)?$/);
    if (c) (cont[c[1]] ??= []).push({ n: Number(c[2] ?? 0), ext: c[2] === undefined || !!c[3], v });
    else p[key] = decodeHeader(v);
  }
  for (const [k, list] of Object.entries(cont)) {
    list.sort((a, b) => a.n - b.n);
    let cs;
    const bytes = list.map((x, i) => {
      let v = x.v;
      if (x.ext && i === 0) { const m = v.match(/^([^']*)'[^']*'(.*)$/s); if (m) { cs = m[1]; v = m[2]; } }
      return x.ext ? v.replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : v;
    }).join('');
    p[k] = decodeBytes(Buffer.from(bytes, 'latin1'), cs);
  }
  return p;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', copy: '©' };
export function htmlToText(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, '\t').replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
      if (e[0] !== '#') return ENT[e.toLowerCase()] ?? all;
      const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : '';
    });
}
export const tidy = (s) => s.replace(/\r\n?/g, '\n').replace(/[\u200b-\u200d\u034f\ufeff]/g, '').replace(/[ \t\u00a0]+\n/g, '\n').replace(/\n[ \u00a0]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function parseBody(raw) {
  const plain = [], html = [], attachments = [];
  (function walk(part, depth) {
    const h = parseHeaders(part), body = split(part)[1];
    const ctype = h['content-type']?.[0] ?? 'text/plain';
    const type = ctype.split(';')[0].trim().toLowerCase();
    const cp = params(ctype), disp = h['content-disposition']?.[0] ?? '', dp = params(disp);
    if (type.startsWith('multipart/') && cp.boundary && depth < 12) {
      const chunks = ('\r\n' + body).split('\r\n--' + cp.boundary);
      for (const c of chunks.slice(1)) {
        if (c.startsWith('--')) break;
        walk(c.replace(/^[ \t]*\r\n/, ''), depth + 1);
      }
      return;
    }
    const name = dp.filename ?? cp.name;
    if (/^\s*attachment/i.test(disp) || name || !type.startsWith('text/')) {
      if (name || /^\s*attachment/i.test(disp) || type === 'message/rfc822') attachments.push(name ?? `(이름 없음, ${type})`);
      return;
    }
    const enc = (h['content-transfer-encoding']?.[0] ?? '').toLowerCase();
    const bytes = enc.includes('base64') ? Buffer.from(body, 'base64') : enc.includes('quoted-printable') ? fromQP(body) : Buffer.from(body, 'latin1');
    const text = decodeBytes(bytes, cp.charset);
    if (type === 'text/html') html.push(text); else plain.push(text);
  })(raw, 0);
  const p = tidy(plain.join('\n'));
  return { text: p || tidy(htmlToText(html.join('\n'))), attachments };
}

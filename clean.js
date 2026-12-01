/* Pasted text clean-up. The app stores plain text only: pasted HTML / RTF (e.g. from Apple Notes, Word,
   web pages) is turned into plain lines — bullets and checklists kept as "- " / "- [ ] " lines — and is
   never rendered as HTML. DOMParser documents are inert: no scripts run, no images load. */
'use strict';
const Clean = (() => {
  const TAG_RE = /<\/?(div|span|p|br|ul|ol|li|body|html|head|meta|style|font|strong|b|i|em|table|tr|td|h[1-6]|a|img|object)\b[^>]*>/gi;
  const looksHTML = (s) => /<!doctype html|<html[\s>]|<meta\s/i.test(s || '') || ((s || '').match(TAG_RE) || []).length >= 2;
  const looksRTF = (s) => /^\s*\{\\rtf1/.test(s || '');
  const looksMarkup = (s) => typeof s === 'string' && (looksHTML(s) || looksRTF(s));

  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,head,title,meta,object,iframe').forEach((n) => n.remove());
    const out = [];
    let line = '';
    const flush = () => { out.push(line.replace(/[ \t\u00a0]+/g, ' ').trim()); line = ''; };
    const BLOCK = /^(P|DIV|H[1-6]|TR|TABLE|UL|OL|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER)$/;
    const walk = (n) => {
      if (n.nodeType === 3) { line += n.nodeValue.replace(/\s+/g, ' '); return; }
      if (n.nodeType !== 1) return;
      const tag = n.tagName;
      if (tag === 'BR') { flush(); return; }
      if (tag === 'LI') {
        if (line.trim()) flush();
        const box = n.querySelector('input[type=checkbox]');
        const checklist = box || /check/i.test(n.className + ' ' + (n.parentElement?.className || ''));
        const done = box ? box.checked || box.hasAttribute('checked') : /checked|done/i.test(n.className);
        line = checklist ? `- [${done ? 'x' : ' '}] ` : '- ';
        n.childNodes.forEach(walk); flush(); return;
      }
      if (tag === 'TD' || tag === 'TH') { n.childNodes.forEach(walk); line += '\t'; return; }
      if (BLOCK.test(tag) && line.trim()) flush();
      n.childNodes.forEach(walk);
      if (BLOCK.test(tag) && line.trim()) flush();
    };
    walk(doc.body || doc.documentElement);
    if (line.trim()) flush();
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function rtfToText(rtf) {
    let s = rtf.replace(/\{\\\*[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, '')          // ignorable destinations
      .replace(/\{\\(fonttbl|colortbl|stylesheet|info)[\s\S]*?\}\s*(?=\\|\{|$)/g, '');
    s = s.replace(/\\par[d]?\b ?/g, '\n').replace(/\\line\b ?/g, '\n').replace(/\\tab\b ?/g, '\t')
      .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? 65536 + +n : +n))
      .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/\\([{}\\])/g, '$1').replace(/[{}]/g, '');
    return s.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // Plain lines with a few inline tags (<b>, <i>, <span>): strip the tags but keep the line breaks
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  const inlineOnly = (s) => !/<(p|div|br|li|tr|td|h[1-6]|ul|ol|table|body|html)\b/i.test(s);
  const stripInline = (s) => s.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, k) => ENT[k]);
  const toText = (s) => looksRTF(s) ? rtfToText(s) : looksHTML(s) ? (inlineOnly(s) ? stripInline(s) : htmlToText(s)) : s;

  // Paste: plain text unless the plain text itself is markup, or there is only HTML / RTF
  document.addEventListener('paste', (e) => {
    const el = e.target;
    if (!el || !(el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|url|email|tel|)$/.test(el.type)) || el.isContentEditable)) return;
    const cd = e.clipboardData; if (!cd) return;
    const plain = cd.getData('text/plain'), html = cd.getData('text/html'), rtf = cd.getData('text/rtf');
    if (plain && !looksMarkup(plain) && !el.isContentEditable) return;   // the browser pastes plain text: fine
    let text = plain && !looksMarkup(plain) ? plain : plain ? toText(plain) : html ? htmlToText(html) : rtf ? rtfToText(rtf) : '';
    e.preventDefault();
    if (el.tagName === 'INPUT') text = text.replace(/\s*\n\s*/g, ' ');
    if (el.isContentEditable) { document.execCommand('insertText', false, text); return; }
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, true);

  return { looksMarkup, toText, htmlToText, rtfToText };
})();

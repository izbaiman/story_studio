import type { Line } from './types.ts';

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
export const decode = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});

const tidy = (s: string) => s.replace(/\r/g, '').replace(/[​﻿]/g, '').replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function htmlToText(html: string) {
  return tidy(decode(html
    .replace(/<(script|style|figure|iframe)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li|blockquote)>/gi, '\n\n').replace(/<[^>]+>/g, '')));
}

export function cleanReddit(md: string) {
  return tidy(decode(decode(md))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '')
    .replace(/^\s{0,3}(#{1,6}|>!?)\s*/gm, '').replace(/^\s*([-*_]\s*){3,}$/gm, '')
    .replace(/!</g, '').replace(/(\*\*|__|~~)/g, '').replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, '$1$2').replace(/\\([^\w\s])/g, '$1'));
}

export const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
export const sentences = (s: string) => (s.replace(/\s+/g, ' ').match(/[^.!?…]*(?:[.!?…]+["”’)]*|$)/g) ?? []).map(x => x.trim()).filter(Boolean);

/** Captions arrive as fragments; rebuild readable paragraphs. */
export function captionsToText(parts: string[]) {
  const all = tidy(decode(decode(parts.join(' '))).replace(/\[[^\]]{1,30}\]|>>|♪/g, ' ').replace(/\s+/g, ' '));
  const out: string[] = [];
  if ((all.match(/[.!?]/g)?.length ?? 0) > words(all) / 60) {
    const s = sentences(all);
    for (let i = 0; i < s.length; i += 5) out.push(s.slice(i, i + 5).join(' '));
  } else {
    const w = all.split(' ');
    for (let i = 0; i < w.length; i += 40) out.push(w.slice(i, i + 40).join(' '));
  }
  return out.join('\n\n');
}

/** A transcript copied from YouTube has a timestamp on every line; other pasted text is left alone. */
export function cleanPasted(text: string) {
  const stamp = /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\s*(?:\d+ (?:hour|minute|second)s?,?\s*)*/;
  const lines = text.split(/\r?\n/).filter(l => l.trim()), stamped = lines.filter(l => stamp.test(l)).length;
  if (stamped < 3 || stamped < lines.length * 0.3) return text.trim();
  return captionsToText(lines.map(l => l.replace(stamp, '')));
}

/** Voice models handle short passages best. */
export function chunk(text: string, max = 280): string[] {
  const out: string[] = [];
  let cur = '';
  const push = (s: string) => {
    if (cur && cur.length + s.length + 1 > max) { out.push(cur); cur = ''; }
    cur = cur ? `${cur} ${s}` : s;
  };
  for (const s of sentences(text)) {
    if (s.length <= max) push(s);
    else for (const w of s.split(' ')) for (let i = 0; i < w.length; i += max) push(w.slice(i, i + max));
  }
  if (cur) out.push(cur);
  return out;
}

const VERBS = 'said|says|asked|asks|replied|whispered|shouted|yelled|screamed|muttered|answered|told|snapped|cried|called|growled|laughed|sighed|added|continued|demanded|murmured|explained|responded|hissed|groaned|begged|exclaimed';
const WHO = 'I|[Hh]e|[Ss]he|[Tt]hey|[Mm]y [a-z]+|[Tt]he [a-z]+|[A-Z][a-z]{1,14}';
const BEFORE = new RegExp(`\\b(${WHO}) (?:[a-z]+ly )?(?:${VERBS})\\b`);
const AFTER = new RegExp(`\\b(?:${VERBS}) (${WHO})\\b`);

function who(raw: string): string {
  const s = raw.toLowerCase();
  if (s === 'i') return 'Narrator';
  if (s === 'he') return 'Man';
  if (s === 'she') return 'Woman';
  if (s === 'they') return 'Other voice';
  const n = raw.replace(/^(my|the) /i, '');
  return n[0].toUpperCase() + n.slice(1);
}

export function toLines(text: string): Line[] {
  const out: Omit<Line, 'id'>[] = [];
  const add = (speaker: string, t: string) => {
    for (const c of chunk(t)) if (/[\p{L}\p{N}]/u.test(c)) out.push({ speaker, text: c });
  };
  let recent: string[] = [];
  for (const p of text.split(/\n+/).map(x => x.trim()).filter(Boolean)) {
    const parts = p.split(/([“"][^“”"]+[”"]?)/).filter(x => x.trim());
    const isQuote = (x: string) => /^[“"]/.test(x) && (words(x) > 2 || /[.!?,…—-][”"]?$/.test(x));
    if (!parts.some(isQuote)) { add('Narrator', p); if (words(p) > 40) recent = []; continue; }
    const tag = parts.filter(x => !isQuote(x)).join(' ');
    const m = tag.match(BEFORE) ?? tag.match(AFTER);
    let speaker = m ? who(m[1]) : '';
    // An untagged reply is most likely the other person in the conversation.
    if (!speaker) speaker = recent.length > 1 ? recent[0] : recent[0] ?? 'Other voice';
    recent = [...recent.filter(r => r !== speaker), speaker].slice(-2);
    let buf = '';
    for (const x of parts) {
      if (isQuote(x)) { add('Narrator', buf); buf = ''; add(speaker, x.replace(/[“”"]/g, '')); }
      else buf += (buf ? ' ' : '') + x.trim();
    }
    add('Narrator', buf);
  }
  return out.map((l, i) => ({ ...l, id: `l${i}` }));
}

const STOP = new Set("the a an and or but of to in on at for with was were is are be been had has have i me my we our you your he him his she her it its they them that this there then so as if not no just from up out about into what when who would could did do didn't don't said like all one get got back over after before because".split(' '));

/** Instant summary: the most representative sentence from each stretch of the story. */
export function quickSummary(text: string, n = 5): string {
  const ss = text.split(/\n+/).flatMap(sentences).filter(s => words(s) >= 6 && words(s) <= 45);
  if (ss.length <= n) return ss.join(' ') || text.slice(0, 400);
  const toks = (s: string) => s.toLowerCase().replace(/’/g, "'").match(/[\p{L}']{3,}/gu)?.filter(w => !STOP.has(w)) ?? [];
  const f = new Map<string, number>();
  for (const s of ss) for (const w of new Set(toks(s))) f.set(w, (f.get(w) ?? 0) + 1);
  const score = (s: string) => { const t = toks(s); return t.reduce((a, w) => a + Math.log(1 + f.get(w)!), 0) / Math.sqrt(t.length + 4) - (/[“”"]/.test(s) ? 1 : 0); };
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const part = ss.slice(Math.floor(i * ss.length / n), Math.floor((i + 1) * ss.length / n));
    out.push(part.reduce((a, b) => (score(b) > score(a) ? b : a)));
  }
  return out.join(' ');
}

const stamp = (s: number) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace('.', ',');
export const toSrt = (items: { text: string; start: number; end: number }[]) =>
  items.map((x, i) => `${i + 1}\n${stamp(x.start)} --> ${stamp(x.end)}\n${x.text}\n`).join('\n');

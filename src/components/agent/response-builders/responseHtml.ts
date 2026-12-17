// HTML for the Info Card and Lead Form response types.
//
// The web widget (ChatUI) renders this markup as-is and the Flutter SDK parses it
// (card_payload.dart, form_payload.dart), so the structure must stay stable. User
// text is escaped; URLs are validated and kept raw (the SDK reads them verbatim,
// so `&` must not become `&amp;`).

export interface CardFields {
  title: string;
  desc: string;
  url: string;
  cta: string;
}

export interface FormFieldDef {
  label: string;
  placeholder: string;
  type: string;
  required: boolean;
}

export interface FormState {
  intro: string;
  fields: FormFieldDef[];
  webhookUrl: string;
}

export const DEFAULT_FORM_INTRO = 'Silakan lengkapi form berikut:';
const LINK_PREFIX = '<br/><br/>Explore this space in detail here: ';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, '');
}

/** Parses `raw` as a URL with one of `protocols`; returns it with quotes and backslashes percent-encoded, or null. */
function normalizeUrl(raw: string, protocols: string[]): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (!protocols.includes(parsed.protocol)) return null;
  return parsed.href.replace(/'/g, '%27').replace(/"/g, '%22').replace(/\\/g, '%5C').replace(/</g, '%3C').replace(/>/g, '%3E');
}

/** A card link: http(s) or mailto. */
export function normalizeCardUrl(raw: string): string | null {
  return normalizeUrl(raw, ['http:', 'https:', 'mailto:']);
}

/** A form webhook: http(s) only, safe to place inside the inline `fetch('...')`. */
export function normalizeWebhookUrl(raw: string): string | null {
  return normalizeUrl(raw, ['http:', 'https:']);
}

// ---------------------------------------------------------------- Info Card

export function buildCardHtml({ title, desc, url, cta }: CardFields): string {
  const descHtml = escapeHtml(desc.trim()).replace(/\r?\n/g, '<br/>');
  const link = url.trim() ? normalizeCardUrl(url) : null;
  const linkHtml = link ? `${LINK_PREFIX}${link}` : '';
  const ctaHtml = cta.trim() ? `<div class='cta-note'>${escapeHtml(cta.trim())}</div>` : '';
  return (
    `<div class='card'><div class='card-title'>${escapeHtml(title.trim())}</div>` +
    `<div class='small'>${descHtml}${linkHtml}</div></div>${ctaHtml}`
  );
}

function match(html: string, re: RegExp): string | null {
  const m = re.exec(html);
  return m ? m[1] : null;
}

/** Reads the builder fields back from a stored card answer (also tolerates hand-edited cards). */
export function parseCardHtml(html: string): CardFields | null {
  const title = match(html, /class=['"]card-title['"][^>]*>([\s\S]*?)<\/div>/i);
  if (title === null) return null;

  let small = match(html, /class=['"]small['"][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i) ?? '';
  let url = '';
  const linkIdx = small.indexOf(LINK_PREFIX);
  if (linkIdx !== -1) {
    url = small.slice(linkIdx + LINK_PREFIX.length).trim();
    small = small.slice(0, linkIdx);
  }
  const desc = unescapeHtml(stripTags(small.replace(/<br\s*\/?>/gi, '\n')));
  const cta = match(html, /class=['"]cta-note['"][^>]*>([\s\S]*?)<\/div>/i) ?? '';

  return {
    title: unescapeHtml(stripTags(title)).trim(),
    desc,
    url,
    cta: unescapeHtml(stripTags(cta)).trim(),
  };
}

/** True when `answer` holds HTML the card fields cannot reproduce, so Generate would lose it. */
export function cardHasManualEdits(answer: string): boolean {
  if (!answer.trim()) return false;
  const parsed = parseCardHtml(answer);
  return parsed === null || buildCardHtml(parsed) !== answer;
}

// ---------------------------------------------------------------- Lead Form

function fieldName(label: string): string {
  return label.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
}

function submitScript(webhook: string | null): string {
  let code = 'event.preventDefault();';
  if (webhook) {
    code +=
      ` var btn=this.querySelector('button[type=submit]'); if(btn){btn.disabled=true;btn.textContent='Sending...';}` +
      ` var fd=new FormData(this); var d=Object.fromEntries(fd);` +
      ` fetch('${webhook}',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)})` +
      `.then(()=>{alert('Data berhasil dikirim!'); this.reset(); if(btn){btn.disabled=false;btn.textContent='Submit';}})` +
      `.catch(e=>{console.error(e); alert('Gagal mengirim data'); if(btn){btn.disabled=false;btn.textContent='Submit';}});`;
  }
  return code;
}

export function buildFormHtml({ intro, fields, webhookUrl }: FormState): string {
  const webhook = webhookUrl.trim() ? normalizeWebhookUrl(webhookUrl) : null;
  let html = `<form class='form-card' onsubmit="${submitScript(webhook)}">`;
  for (const field of fields) {
    const label = field.label.trim();
    if (!label) continue;
    const name = fieldName(label);
    const req = field.required ? 'required' : '';
    const ph = escapeHtml(field.placeholder.trim() || `Enter ${label}`);
    html += `<label class='form-card_label'>${escapeHtml(label)}${field.required ? ' <span class="required">*</span>' : ''}</label>`;
    if (field.type === 'tel') {
      html += `<input type='tel' name='${name}' placeholder='${ph}' class='form-card_input' pattern='[0-9]+' title='Please enter only numbers' oninput='this.value = this.value.replace(/[^0-9]/g, "")' ${req}/>`;
    } else if (field.type === 'textarea') {
      html += `<textarea name='${name}' placeholder='${ph}' class='form-card_input' ${req}></textarea>`;
    } else {
      html += `<input type='${escapeHtml(field.type)}' name='${name}' placeholder='${ph}' class='form-card_input' ${req}/>`;
    }
  }
  html += `<button type='submit' class='submit-btn'>Submit</button></form>`;
  return escapeHtml(intro.trim() || DEFAULT_FORM_INTRO) + html;
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>/]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

/** Reads the builder state back from a stored form answer. */
export function parseFormHtml(html: string): FormState | null {
  const formIdx = html.indexOf('<form');
  if (formIdx === -1 || !/class=['"]form-card['"]/.test(html)) return null;

  const intro = unescapeHtml(stripTags(html.slice(0, formIdx))).trim();
  const webhookUrl = match(html, /fetch\(\s*'(https?:\/\/[^']+)'/i) ?? '';

  const fields: FormFieldDef[] = [];
  const labels = Array.from(html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi));
  labels.forEach((m, i) => {
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < labels.length ? labels[i + 1].index ?? html.length : html.length;
    const control = /<(input|textarea|select)\b([^>]*)>/i.exec(html.slice(start, end));
    if (!control) return;
    const label = unescapeHtml(stripTags(m[1].replace(/<span class="required">\*<\/span>/, ''))).trim();
    if (!label) return;
    const tag = control[1].toLowerCase();
    const attrs = control[2];
    const placeholder = unescapeHtml(attr(attrs, 'placeholder') ?? '');
    fields.push({
      label,
      placeholder: placeholder === `Enter ${label}` ? '' : placeholder,
      type: tag === 'input' ? (attr(attrs, 'type') ?? 'text').toLowerCase() : tag,
      required: /(?:^|\s)required(?=[\s=/>]|$)/i.test(attrs),
    });
  });

  return { intro, fields, webhookUrl };
}

/** True when `answer` holds HTML the form fields cannot reproduce, so Generate would lose it. */
export function formHasManualEdits(answer: string): boolean {
  if (!answer.trim()) return false;
  const parsed = parseFormHtml(answer);
  return parsed === null || buildFormHtml(parsed) !== answer;
}

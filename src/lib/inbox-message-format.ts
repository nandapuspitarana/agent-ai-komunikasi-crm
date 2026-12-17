// Inbox-only presentation of chat messages. The inbox is a transcript, so besides sanitizing
// (sanitize-message-html.ts) it shows what happened around each message:
//   - a bot form is filled with what the visitor submitted, or marked as not submitted yet;
//   - the quick-reply button the visitor picked is highlighted;
//   - a visitor's form submission or report ("📝 [Form Submitted]\n- key: value") is parsed so the
//     inbox can show it as a field list instead of raw lines;
//   - plain http(s) URLs become links and **text** becomes bold.
//
// The parsing and pairing helpers are pure. decorateInboxHtml needs a DOM and works on HTML that
// sanitizeMessageHtml already cleaned; everything it adds goes through DOM APIs (setAttribute,
// textContent), never through string concatenation, so visitor values cannot inject markup.

import { isAllowedMessageUrl } from '@/lib/sanitize-message-html';

export interface FormSubmissionEntry {
  key: string;
  value: string;
}

export interface FormSubmission {
  /** 'form': a bot form the visitor filled in; 'report': the widget's own contact / issue form. */
  kind: 'form' | 'report';
  /** The bracketed title, e.g. "Form Submitted" or "Inquiry / Issue Report to Company". */
  title: string;
  entries: FormSubmissionEntry[];
}

export interface MessageContext {
  /** Set on a bot form message: what the visitor submitted, or null when nothing was submitted (yet). */
  submission?: FormSubmission | null;
  /** Set on a bot message with quick replies: the text of the visitor's next message. */
  chosenReply?: string;
}

export interface ThreadMessage {
  id: string;
  sender: string;
  text: string;
}

const SUBMISSION_HEAD = /^📝\s*\[([^\]\n]+)\]\s*$/;
const SUBMISSION_LINE = /^\s*[-•]\s*([^:\n]+?)\s*:\s?(.*)$/;
const FORM_CARD = /class\s*=\s*['"][^'"]*\bform-card\b(?![-_])/i;
const QUICK_REPLY = /widget_quick_reply/;

/**
 * Parses a visitor's form submission or report message (written by the widget and
 * /api/widget/form-proxy). Returns null for any other message.
 */
export function parseFormSubmission(text: unknown): FormSubmission | null {
  if (typeof text !== 'string') return null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const head = SUBMISSION_HEAD.exec(lines[0].trim());
  if (!head) return null;

  const entries: FormSubmissionEntry[] = [];
  for (const line of lines.slice(1)) {
    const m = SUBMISSION_LINE.exec(line);
    if (m) {
      entries.push({ key: m[1].trim(), value: m[2].trim() });
    } else if (entries.length > 0 && line.trim()) {
      // A multi-line value (a report description) continues on the next lines.
      const last = entries[entries.length - 1];
      last.value = last.value ? `${last.value}\n${line.trim()}` : line.trim();
    }
  }
  if (entries.length === 0) return null;

  const title = head[1].trim();
  return { kind: /form\s+submitted/i.test(title) ? 'form' : 'report', title, entries };
}

/** True when a message holds a bot form (form-card). */
export function isFormMessage(text: unknown): boolean {
  return typeof text === 'string' && FORM_CARD.test(text);
}

/** True when a message holds quick-reply buttons. */
export function hasQuickReplies(text: unknown): boolean {
  return typeof text === 'string' && QUICK_REPLY.test(text);
}

/**
 * What the inbox shows around each bot message: a form gets the first form submission the
 * visitor sent after it (before the next form), quick replies get the visitor's next message.
 */
export function threadContext(messages: ThreadMessage[]): Map<string, MessageContext> {
  const context = new Map<string, MessageContext>();

  messages.forEach((msg, i) => {
    if (msg.sender !== 'bot') return;
    const entry: MessageContext = {};

    if (isFormMessage(msg.text)) {
      entry.submission = null;
      for (let j = i + 1; j < messages.length; j++) {
        const next = messages[j];
        if (next.sender === 'bot' && isFormMessage(next.text)) break;
        if (next.sender !== 'user') continue;
        const parsed = parseFormSubmission(next.text);
        if (parsed?.kind === 'form') {
          entry.submission = parsed;
          break;
        }
      }
    }

    if (hasQuickReplies(msg.text)) {
      for (let j = i + 1; j < messages.length; j++) {
        const next = messages[j];
        if (next.sender === 'system') continue;
        if (next.sender === 'user' && typeof next.text === 'string') entry.chosenReply = next.text.trim();
        break;
      }
    }

    if (entry.submission !== undefined || entry.chosenReply !== undefined) context.set(msg.id, entry);
  });

  return context;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

interface FormControl {
  keys: string[];
}

/**
 * Pairs each form control with a submitted value: first by key (the payload uses the field's
 * name, its placeholder or its type), then the remaining values in order.
 */
export function matchSubmissionValues(controls: FormControl[], entries: FormSubmissionEntry[]): Array<string | null> {
  const used = new Set<number>();
  const result: Array<string | null> = controls.map((control) => {
    const keys = control.keys.map(norm).filter(Boolean);
    const idx = entries.findIndex((e, k) => !used.has(k) && keys.includes(norm(e.key)));
    if (idx === -1) return null;
    used.add(idx);
    return entries[idx].value;
  });
  let next = 0;
  return result.map((value) => {
    if (value !== null) return value;
    while (next < entries.length && used.has(next)) next++;
    if (next >= entries.length) return null;
    used.add(next);
    return entries[next++].value;
  });
}

/** Splits text into plain parts, http(s) links and **bold** runs. */
export function tokenizeText(text: string): Array<{ type: 'text' | 'link' | 'bold'; value: string }> {
  const out: Array<{ type: 'text' | 'link' | 'bold'; value: string }> = [];
  const re = /\*\*([^*\n]+?)\*\*|https?:\/\/[^\s<>"']+/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let value = m[0];
    let end = m.index + value.length;
    if (m[1] === undefined) {
      // Leave sentence punctuation after a URL outside the link.
      const trimmed = value.replace(/[).,!?;:]+$/, '');
      end -= value.length - trimmed.length;
      value = trimmed;
      if (!isAllowedMessageUrl(value)) continue;
    }
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { type: 'bold', value: m[1] } : { type: 'link', value });
    last = end;
    re.lastIndex = end;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

export interface DecorateLabels {
  submitted: string;
  notSubmitted: string;
}

type DocLike = Pick<Document, 'createElement' | 'createTextNode'>;

function decorateText(root: ParentNode, doc: DocLike): void {
  const walker = (root as Node).ownerDocument!.createTreeWalker(root as Node, 4 /* NodeFilter.SHOW_TEXT */);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = (n as Text).parentElement;
    if (parent?.closest('a, button, textarea, code, pre')) continue;
    nodes.push(n as Text);
  }
  for (const node of nodes) {
    const parts = tokenizeText(node.data);
    if (parts.length === 1 && parts[0].type === 'text') continue;
    const frag = (root as Node).ownerDocument!.createDocumentFragment();
    for (const part of parts) {
      if (part.type === 'text') {
        frag.appendChild(doc.createTextNode(part.value));
      } else if (part.type === 'bold') {
        const strong = doc.createElement('strong');
        strong.textContent = part.value;
        frag.appendChild(strong);
      } else {
        const a = doc.createElement('a');
        a.setAttribute('href', part.value);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer nofollow');
        a.textContent = part.value;
        frag.appendChild(a);
      }
    }
    node.replaceWith(frag);
  }
}

function fillForm(form: Element, submission: FormSubmission | null, labels: DecorateLabels, doc: DocLike): void {
  const controls = Array.from(form.querySelectorAll('input, textarea, select')).filter((el) => {
    const type = norm(el.getAttribute('type'));
    return !['submit', 'button', 'hidden', 'reset', 'image'].includes(type);
  });

  if (submission) {
    const values = matchSubmissionValues(
      controls.map((el) => ({ keys: [el.getAttribute('name') ?? '', el.getAttribute('placeholder') ?? '', el.getAttribute('type') ?? el.tagName] })),
      submission.entries,
    );
    controls.forEach((el, k) => {
      const value = values[k];
      if (value === null) return;
      if (el.tagName === 'TEXTAREA') {
        el.textContent = value;
      } else if (el.tagName === 'SELECT') {
        for (const option of Array.from(el.querySelectorAll('option'))) {
          if (norm(option.getAttribute('value') ?? option.textContent) === norm(value)) option.setAttribute('selected', '');
          else option.removeAttribute('selected');
        }
      } else if (['checkbox', 'radio'].includes(norm(el.getAttribute('type')))) {
        if (value && !['false', 'off', '0'].includes(norm(value))) el.setAttribute('checked', '');
      } else {
        el.setAttribute('value', value);
      }
    });
  }

  form.setAttribute('data-inbox-form', submission ? 'submitted' : 'pending');
  const note = doc.createElement('div');
  note.setAttribute('class', 'form-card_note');
  note.setAttribute('data-state', submission ? 'submitted' : 'pending');
  note.textContent = submission ? labels.submitted : labels.notSubmitted;
  form.appendChild(note);
}

function markChosenReply(root: ParentNode, chosen: string): void {
  const buttons = Array.from(root.querySelectorAll('button')).filter((b) => !b.closest('.form-card'));
  const pick = norm(chosen);
  if (!buttons.some((b) => norm(b.textContent) === pick)) return;
  for (const b of buttons) b.setAttribute(norm(b.textContent) === pick ? 'data-chosen' : 'data-not-chosen', '');
}

const cache = new Map<string, string>();
const CACHE_LIMIT = 500;

/**
 * Adds the transcript details to already sanitized inbox HTML. Without a DOM (server render,
 * node tests) the HTML is returned unchanged.
 */
export function decorateInboxHtml(cleanHtml: string, context: MessageContext | undefined, labels: DecorateLabels): string {
  if (!cleanHtml || typeof document === 'undefined') return cleanHtml;
  const key = JSON.stringify([cleanHtml, context ?? null, labels]);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const tpl = document.createElement('template');
  tpl.innerHTML = cleanHtml;
  const root = tpl.content;

  decorateText(root, document);
  if (context?.submission !== undefined) {
    const form = root.querySelector('.form-card');
    if (form) fillForm(form, context.submission, labels, document);
  }
  if (context?.chosenReply) markChosenReply(root, context.chosenReply);

  const out = tpl.innerHTML;
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  return out;
}

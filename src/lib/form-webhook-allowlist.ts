import { prisma } from '@/lib/prisma';

// /api/widget/form-proxy is public: the widget sends it any URL. It may only forward to a webhook
// domain the tenant itself put in one of its forms, so the server cannot be used to reach internal
// addresses or arbitrary third parties.
//
// Webhooks live in the intent responses of the tenant's flows, in two shapes:
//   builder form  <form onsubmit="...fetch('<webhook>', ...)">
//   flow form     onclick="...postMessage({type:'widget_form_submit', url:'<webhook>', ...})"
const WEBHOOK_PATTERNS = [
  /\bfetch\(\s*['"](https?:\/\/[^'"\s]+)['"]/gi,
  /\burl\s*:\s*['"](https?:\/\/[^'"\s]+)['"]/gi,
];

/** Parses a webhook URL the widget sent. Null when it is not a plain http(s) URL. */
export function parseWebhookUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return url;
}

/** The origins (scheme, host and port) of the form webhooks in a piece of bot markup. */
export function webhookOriginsIn(html: string): Set<string> {
  const origins = new Set<string>();
  for (const pattern of WEBHOOK_PATTERNS) {
    for (const match of Array.from(html.matchAll(pattern))) {
      const url = parseWebhookUrl(match[1].replace(/&amp;/g, '&'));
      if (url) origins.add(url.origin);
    }
  }
  return origins;
}

/** True when one of the tenant's forms posts to the same origin as `url`. */
export async function isAllowedFormWebhook(tenantId: string, url: URL): Promise<boolean> {
  const intents = await prisma.intent.findMany({
    where: { flow: { tenantId }, response: { contains: url.hostname, mode: 'insensitive' } },
    select: { response: true },
  });
  return intents.some((intent) => webhookOriginsIn(intent.response).has(url.origin));
}

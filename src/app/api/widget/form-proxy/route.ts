import { NextRequest, NextResponse } from 'next/server';
import { updateVisitorFromExtraction } from '@/lib/visitor-service';

import { prisma } from '@/lib/prisma';
import { isAllowedFormWebhook, parseWebhookUrl } from '@/lib/form-webhook-allowlist';

const WEBHOOK_TIMEOUT_MS = 10_000;

export async function POST(req: NextRequest) {
  try {
    const { url, payload, sessionId, tenantId } = await req.json();

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return NextResponse.json({ error: 'Missing payload' }, { status: 400 });
    }
    const webhook = url ? parseWebhookUrl(url) : null;
    if (url && !webhook) {
      return NextResponse.json({ error: 'Invalid url' }, { status: 400 });
    }

    // The conversation decides the tenant; the tenantId the client sends only counts without one.
    const session = sessionId
      ? await prisma.chatSession.findUnique({
          where: { id: String(sessionId) },
          select: { tenantId: true, contactId: true }
        })
      : null;
    const ownerTenantId = sessionId ? session?.tenantId : typeof tenantId === 'string' ? tenantId : undefined;

    // Only forward to a webhook domain one of the tenant's own forms uses.
    if (webhook && !(ownerTenantId && (await isAllowedFormWebhook(ownerTenantId, webhook)))) {
      return NextResponse.json({ error: 'Webhook not allowed' }, { status: 403 });
    }

    // A form without a webhook (built without one in the agent builder) is only recorded in
    // the conversation, so the agent still sees what the visitor entered.
    const response = webhook
      ? await fetch(webhook.href, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          redirect: 'manual',
          signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS)
        })
      : null;

    if (!response || response.ok) {
      // Save form submission to DB if sessionId is provided
      if (sessionId && session) {
        const formSummary = Object.entries(payload)
          .map(([key, value]) => `- ${key}: ${value}`)
          .join('\n');
        const content = `📝 [Form Submitted]\n${formSummary}`;

        const savedMsg = await prisma.message.create({
          data: {
            sessionId,
            senderType: 'user',
            content
          }
        });

        // Extract and update visitor profile
        if (session.contactId) {
          const extractionData: any = {};
          
          // Look for common field names in payload (case insensitive)
          for (const [key, value] of Object.entries(payload)) {
            const lowerKey = key.toLowerCase();
            if (lowerKey.includes('name') || lowerKey === 'nama') {
              extractionData.name = value;
            } else if (lowerKey.includes('email')) {
              extractionData.email = value;
            } else if (lowerKey.includes('phone') || lowerKey.includes('telepon') || lowerKey.includes('whatsapp') || lowerKey === 'no. hp') {
              extractionData.phone = value;
            }
          }
          
          if (Object.keys(extractionData).length > 0) {
            await updateVisitorFromExtraction(session.tenantId, session.contactId, extractionData);
          }
        }

        // Broadcast to inbox
        // Supabase Realtime handles this automatically.
      }

      return NextResponse.json({ success: true });
    } else {
      // A redirect counts as a failure too: following it could lead anywhere.
      return NextResponse.json({ error: 'Failed to submit to webhook' }, { status: 502 });
    }
  } catch (error) {
    console.error('[Form Proxy API] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

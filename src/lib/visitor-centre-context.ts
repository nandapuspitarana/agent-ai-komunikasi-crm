// The visitor profile block of the widget's AI prompt (src/app/api/widget/message/route.ts).
//
// Two kinds of centre:
// - the visitor's own workspace centre: only the host app knows it and sends it with the message
//   (centre / workspace / email_center from a signed-in member's account; see findMemberCentre);
// - a centre the visitor asks about: named in a message or opened from a centre card. That says nothing
//   about where they work, so the AI must not call it "your workspace".
// Both used to be listed as "Workspace Centre" with an instruction to personalise answers to "their
// workspace centre", so "What time does the IDX centre open?" was answered "...the Indonesia Stock
// Exchange Tower 2 centre, where your workspace is located...".
import { findCentre, findCentresByEmail, type CentreInfo } from '@/lib/centres-directory';

/**
 * The visitor's own centre, from what the host app sent now or earlier (visitor metadata keeps
 * `workspace` and `emailCenter` only from the request payload). Never from the message text.
 */
export function findMemberCentre(params: {
  requestCentre?: string | null;
  requestWorkspace?: string | null;
  emailCenter?: string | null;
  storedWorkspace?: string | null;
  storedEmailCenter?: string | null;
}): CentreInfo | undefined {
  const byEmail = (email?: string | null) => {
    const matches = findCentresByEmail(email);
    return matches.length === 1 ? matches[0] : undefined;
  };
  return (
    findCentre(params.requestCentre) ||
    findCentre(params.requestWorkspace) ||
    byEmail(params.emailCenter) ||
    findCentre(params.storedWorkspace) ||
    byEmail(params.storedEmailCenter)
  );
}

export interface VisitorContextParams {
  /** The visitor's own workspace centre (findMemberCentre). */
  memberCentre?: CentreInfo;
  /** Centre named in the message or earlier in the conversation, by name. */
  askedCentre?: string | null;
  city?: string | null;
  visitorName?: string | null;
  visitorEmail?: string | null;
  visitorCompany?: string | null;
  /** Workspace name as the host app sent it. */
  workspace?: string | null;
}

/** The "[USER PROFILE & MEMORIZED CENTRE CONTEXT]" prompt block, or '' when there is nothing to say. */
export function buildVisitorContext(p: VisitorContextParams): string {
  const member = p.memberCentre;
  const asked = findCentre(p.askedCentre) ?? undefined;
  const askedOther = asked && asked.name !== member?.name ? asked : undefined;
  if (!member && !askedOther && !p.askedCentre && !p.city && !p.visitorName && !p.visitorCompany && !p.workspace) {
    return '';
  }

  const details = (c: CentreInfo, label: string) =>
    `• ${label} Front Desk Phone: ${c.phone}\n` +
    `• ${label} Email: ${c.email}\n` +
    `• ${label} Operating Hours: ${c.hours}\n` +
    `• ${label} Address: ${c.address}\n`;

  let out =
    `\n\n[USER PROFILE & MEMORIZED CENTRE CONTEXT]\n` +
    (p.visitorName ? `• Visitor Name: ${p.visitorName}\n` : '') +
    (p.visitorCompany ? `• Company: ${p.visitorCompany}\n` : '') +
    (p.visitorEmail ? `• Email: ${p.visitorEmail}\n` : '') +
    (p.city ? `• City / Location: ${p.city}\n` : '');

  if (member) {
    out += `• Visitor's Own Workspace Centre (from their account): ${member.name}\n` +
      (p.workspace ? `• Active Workspace: ${p.workspace}\n` : '') +
      details(member, 'Their Centre');
  } else if (p.workspace) {
    out += `• Active Workspace: ${p.workspace}\n`;
  }
  if (askedOther) {
    out += `• Centre The Visitor Is Asking About: ${askedOther.name}\n` + details(askedOther, 'Asked Centre');
  } else if (!asked && p.askedCentre && p.askedCentre !== member?.name) {
    out += `• Centre The Visitor Is Asking About: ${p.askedCentre}\n`;
  }

  out += `\nGUIDANCE FOR AI CONVERSATION:\n`;
  if (member) {
    out +=
      `- The visitor works at ${member.name}. Personalize your answers to that centre whenever relevant, ` +
      `and use its details above for facilities, operating hours, reception or urgent assistance.\n`;
    if (askedOther) {
      out += `- They are asking about ${askedOther.name}, which is not their own centre: answer about ${askedOther.name} by name.\n`;
    }
  } else {
    out +=
      `- The visitor has not told us which centre they work at. Do not call any centre "your workspace", ` +
      `"your centre" or "your office"; refer to a centre by its name.\n` +
      ((askedOther || p.askedCentre)
        ? `- When they ask about ${askedOther?.name ?? p.askedCentre}, use its details above.\n`
        : '');
  }
  out +=
    `- Address the user respectfully by name if known.\n` +
    `- Maintain a warm, highly professional, executive concierge demeanor.`;
  return out;
}

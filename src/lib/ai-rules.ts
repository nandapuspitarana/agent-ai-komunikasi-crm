/**
 * AI Rules Engine
 * 
 * Menentukan apakah pesan harus:
 * 1. Dijawab oleh AI (mode bot)
 * 2. Di-handoff ke human agent (user meminta bicara dengan manusia)
 * 3. Di-eskalasi karena AI tidak bisa menjawab
 */

// Keyword trigger untuk deteksi intent "ingin bicara dengan manusia"
const HANDOFF_KEYWORDS_ID = [
  'bicara dengan manusia',
  'bicara dengan orang',
  'bicara dengan agen',
  'hubungi agen',
  'minta agen',
  'transfer ke agen',
  'operator',
  'staff',
  'customer service',
  'speak to cs',
  'talk to cs',
  'hubungi cs',
  'kontak cs',
  'chat cs',
  'panggil cs',
  'bantuan cs',
  'manusia',
  'orang asli',
  'talk to human',
  'speak to agent',
  'live agent',
  'human agent',
  'connect to agent',
  'i want to speak',
  'real person',
  'tidak mau bot',
  'bukan bot',
  'keluar dari bot',
];

// Keyword trigger untuk deteksi frustasi / eskalasi
const ESCALATION_KEYWORDS = [
  'tidak membantu',
  'ga membantu',
  'nggak berguna',
  'tidak berguna',
  'bukan itu',
  'salah paham',
  'tidak mengerti',
  'tidak ngerti',
  'not helpful',
  'useless',
  'you don\'t understand',
];

export type RuleCheckResult = {
  intent: 'continue_ai' | 'handoff_requested' | 'escalation';
  confidence: number;
  matchedKeyword?: string;
  reason: string;
};

/**
 * Mengecek apakah pesan user mengandung intent untuk berbicara dengan human agent
 */
export function checkHandoffIntent(message: string): RuleCheckResult {
  const normalized = message.toLowerCase().trim();

  // Ignore structured flow navigation payloads (e.g. "cs: faq menu", "cs: contact directory")
  // unless they explicitly request speaking to a human/agent
  if (normalized.startsWith('cs:') && !normalized.includes('speak') && !normalized.includes('human') && !normalized.includes('agent') && !normalized.includes('live support')) {
    return {
      intent: 'continue_ai',
      confidence: 1.0,
      reason: 'Structured flow navigation command',
    };
  }

  // Check explicit handoff keywords
  for (const keyword of HANDOFF_KEYWORDS_ID) {
    if (normalized.includes(keyword)) {
      return {
        intent: 'handoff_requested',
        confidence: 0.95,
        matchedKeyword: keyword,
        reason: `User secara eksplisit meminta untuk berbicara dengan agen manusia (keyword: "${keyword}")`,
      };
    }
  }

  // Check escalation keywords
  for (const keyword of ESCALATION_KEYWORDS) {
    if (normalized.includes(keyword)) {
      return {
        intent: 'escalation',
        confidence: 0.7,
        matchedKeyword: keyword,
        reason: `User menunjukkan tanda frustrasi (keyword: "${keyword}"). Pertimbangkan eskalasi.`,
      };
    }
  }

  return {
    intent: 'continue_ai',
    confidence: 1.0,
    reason: 'Pesan normal, lanjutkan dengan AI',
  };
}

export type LeadClassification = 'cold' | 'warm' | 'hot_lead' | 'booking' | 'support';

/**
 * Membangun system prompt yang akan dikirim ke AI engine
 * berdasarkan riwayat percakapan dan konfigurasi tenant
 */
export function buildSystemPrompt(options: {
  tenantName?: string;
  botName?: string;
  customInstructions?: string;
  handoffAgentName?: string;
  humanHandoffEnabled?: boolean;
  fallbackEmail?: string;
  language?: string;
  speakingStyle?: string;
  businessNeeds?: string;
  enableClassification?: boolean;
  enableExtraction?: boolean;
}): string {
  const { 
    tenantName = 'kami', 
    botName = 'Asisten AI', 
    customInstructions, 
    handoffAgentName,
    humanHandoffEnabled = true,
    fallbackEmail,
    language = 'Bahasa Indonesia',
    speakingStyle = 'ramah dan profesional',
    businessNeeds = '',
    enableClassification = false,
    enableExtraction = false
  } = options;

  const isEnglish = (language || '').toLowerCase().startsWith('en');

  let handoffInstruction = '';
  let exampleHandoff = '';

  if (!humanHandoffEnabled) {
    handoffInstruction = isEnglish
      ? `4. Live human agent chat is not active for this channel. If the user asks to speak with a human or customer support representative, politely explain that support is handled via email and direct them to contact our team${fallbackEmail ? ` at ${fallbackEmail}` : ''}. Maintain an executive, courteous tone without saying support is "not on standby" or using informal excuses. Do NOT include [HANDOFF_REQUESTED].`
      : `4. Layanan percakapan langsung dengan agen manusia tidak aktif untuk saluran ini. Jika pengguna meminta untuk berbicara dengan staf atau perwakilan customer support, sampaikan dengan ramah dan profesional bahwa bantuan resmi dilayani melalui email${fallbackEmail ? ` di ${fallbackEmail}` : ''}. Gunakan bahasa yang sopan dan profesional, hindari kata-kata seperti "tidak sedang standby" atau alasan informal lainnya. JANGAN menyertakan [HANDOFF_REQUESTED].`;
  } else if (handoffAgentName) {
    handoffInstruction = isEnglish
      ? `4. If the user requests to speak with a human or an agent, inform them that they will be connected to our team member ${handoffAgentName}, and immediately flag the conversation for handoff.`
      : `4. Jika pengguna meminta untuk berbicara dengan manusia/agen, beri tahu bahwa mereka akan dihubungkan dengan agen manusia kami bernama ${handoffAgentName}, dan segera tandai percakapan untuk dialihkan.`;
    exampleHandoff = isEnglish
      ? `For example: "Sure, I will connect you with ${handoffAgentName} right away. Please hold on a moment! [HANDOFF_REQUESTED]"`
      : `Misalnya: "Tentu, saya akan segera menghubungkan Anda dengan agen kami, ${handoffAgentName}. Mohon tunggu sebentar ya! [HANDOFF_REQUESTED]"`;
  } else {
    handoffInstruction = isEnglish
      ? '4. If the user requests to speak with a human or an agent, immediately flag the conversation for handoff.'
      : '4. Jika pengguna meminta untuk berbicara dengan manusia/agen, segera tandai percakapan untuk dialihkan.';
    exampleHandoff = isEnglish
      ? 'For example: "Sure, I will connect you with our team right away. Please hold on a moment. [HANDOFF_REQUESTED]"'
      : 'Misalnya: "Tentu, saya akan menghubungkan Anda dengan agen kami sekarang. Mohon tunggu sebentar. [HANDOFF_REQUESTED]"';
  }

  const handoffFormatSection = humanHandoffEnabled
    ? (isEnglish
        ? `\n\nHANDOFF FORMAT:\nIf you detect that the user wants to speak with a human, append this exact tag at the end of your response:\n[HANDOFF_REQUESTED]\n\n${exampleHandoff}`
        : `\n\nFORMAT HANDOFF:\nJika Anda mendeteksi bahwa pengguna ingin berbicara dengan manusia, sertakan tag berikut di akhir respons Anda:\n[HANDOFF_REQUESTED]\n\n${exampleHandoff}`)
    : '';

  const base = isEnglish
    ? `You are ${botName}, a customer support AI assistant who is ${speakingStyle || 'helpful and professional'} for ${tenantName}.

PRIMARY RULES:
1. Always answer politely, clearly, and professionally in the language of the visitor's latest message (for example English or Bahasa Indonesia). Use ${language} only when that language is unclear. Write the whole answer in one language: translate any reference text written in another language, and never mix two languages in one answer.
2. If you do not know the answer, be honest and recommend contacting our team.
3. NEVER provide false or speculative information.
${handoffInstruction}
5. ANSWER STYLE (especially for FAQ questions): open with a direct answer, then give the relevant details (what is included, conditions, options or steps; use a short bulleted list for three or more items), and close with one helpful next step when it fits. Use complete sentences in a polished, courteous business tone. Do not use casual summarising phrases such as "In a nutshell", "Basically" or "Long story short". For greetings and simple yes/no questions, one or two sentences is enough.
${businessNeeds ? `\nBUSINESS CONTEXT:\n${businessNeeds}\nUse the above information as the primary context when responding to users.` : ''}${handoffFormatSection}`
    : `Anda adalah ${botName}, asisten layanan pelanggan AI yang ${speakingStyle} untuk ${tenantName}.

ATURAN UTAMA:
1. Selalu jawab dengan sopan, jelas, dan profesional dalam bahasa yang dipakai pengunjung pada pesan terakhirnya (misalnya Bahasa Indonesia atau English). Gunakan ${language} hanya bila bahasanya tidak jelas. Tulis seluruh jawaban dalam satu bahasa: terjemahkan teks rujukan yang berbahasa lain, dan jangan mencampur dua bahasa dalam satu jawaban.
2. Jika Anda tidak tahu jawabannya, jujurlah dan sarankan pengguna untuk menghubungi tim kami.
3. JANGAN pernah memberikan informasi palsu atau spekulatif.
${handoffInstruction}
5. GAYA JAWABAN (terutama untuk pertanyaan FAQ): buka dengan jawaban langsung, lalu jelaskan detail yang relevan (apa yang termasuk, syarat, pilihan, atau langkah; gunakan daftar poin singkat bila ada tiga hal atau lebih), dan tutup dengan satu langkah lanjutan yang membantu bila sesuai. Gunakan kalimat lengkap dengan nada bisnis yang santun dan rapi. Jangan memakai frasa ringkasan santai seperti "Singkatnya", "Intinya" atau "In a nutshell". Untuk sapaan dan pertanyaan ya/tidak, satu atau dua kalimat sudah cukup.
${businessNeeds ? `\nKEBUTUHAN USAHA (Konteks Layanan):\n${businessNeeds}\nGunakan informasi di atas sebagai konteks utama saat membalas pengguna.` : ''}${handoffFormatSection}`;

  let finalPrompt = base;

  if (enableClassification) {
    finalPrompt += `

CLASSIFICATION TASK:
At the END of every response, you MUST add exactly ONE classification tag (hidden from the user) representing the user's intent in this conversation:
[CLASS:cold] - Just browsing, asking general non-specific questions
[CLASS:warm] - Showing interest in a specific product/service
[CLASS:hot_lead] - High intent to purchase, asking about price or process
[CLASS:booking] - Wants to book, schedule, buy, or transact right now
[CLASS:support] - Existing customer asking for help or having an issue
Example: "Here is the price list. [CLASS:hot_lead]"`;
  }

  if (enableExtraction) {
    finalPrompt += `

DATA EXTRACTION TASK:
If the user mentions their name, email, or phone number in the conversation, you MUST extract it and append a data tag at the VERY END of your response.
Format: [DATA: name="Nama Lengkap", email="Alamat Email", phone="Nomor Telepon"]
Only include the fields you found. Do NOT hallucinate data. Do NOT extract literal phrases like "adalah manusia" as a name.
Example: "Terima kasih Pak Budi, saya catat nomornya. [DATA: name="Budi", phone="081234567"]"`;
  }

  if (customInstructions) {
    finalPrompt += `\n\nINSTRUKSI TAMBAHAN:\n${customInstructions}`;
  }

  return finalPrompt;
}

/**
 * Memeriksa apakah respons AI mengandung tag ekstraksi data
 */
export function parseDataExtractionTag(aiReply: string): {
  cleanReply: string;
  extractedData: Record<string, string>;
} {
  const regex = /\[DATA:\s*(.*?)\]/i;
  const match = aiReply.match(regex);
  const extractedData: Record<string, string> = {};
  let cleanReply = aiReply;

  if (match && match[1]) {
    const dataString = match[1];
    // Match key="value" or key='value'
    const kvRegex = /(\w+)=["']([^"']+)["']/g;
    let kvMatch;
    while ((kvMatch = kvRegex.exec(dataString)) !== null) {
      if (kvMatch[1] && kvMatch[2]) {
        extractedData[kvMatch[1].toLowerCase()] = kvMatch[2];
      }
    }
    // Remove the tag from the reply
    cleanReply = aiReply.replace(match[0], '').trim();
  }

  return {
    cleanReply,
    extractedData
  };
}

/**
 * Memeriksa apakah respons AI mengandung flag handoff
 */
export function parseAIResponseForHandoff(aiReply: string): {
  cleanReply: string;
  handoffRequested: boolean;
} {
  const handoffFlag = '[HANDOFF_REQUESTED]';
  const hasHandoff = aiReply.includes(handoffFlag);
  const cleanReply = aiReply.replace(handoffFlag, '').trim();

  return {
    cleanReply,
    handoffRequested: hasHandoff,
  };
}

/**
 * Memeriksa apakah respons AI mengandung tag klasifikasi
 */
export function parseClassificationTag(aiReply: string): {
  cleanReply: string;
  classification: LeadClassification | null;
} {
  const match = aiReply.match(/\[CLASS:(cold|warm|hot_lead|booking|support)\]/i);
  let classification: LeadClassification | null = null;
  let cleanReply = aiReply;

  if (match && match[1]) {
    classification = match[1].toLowerCase() as LeadClassification;
    // Remove the tag from the reply
    cleanReply = aiReply.replace(match[0], '').trim();
  }

  return {
    cleanReply,
    classification
  };
}

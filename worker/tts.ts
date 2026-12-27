/**
 * Natural Gemini TTS ("Voorlezen" / Read Aloud) for Archivist (Family Archivist)
 *
 * Calls Gemini 2.5 Flash TTS (`gemini-2.5-flash-preview-tts`, voice `Charon`)
 * and wraps the returned 24 kHz mono 16-bit PCM bytes in a standard 44-byte
 * RIFF/WAV header so Chrome, Safari, and iOS play it natively with zero quirks.
 */

import { logActivity } from './telemetry';

const TTS_MODELS = ['gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview'];
const ALLOWED_VOICES = new Set([
  'Charon',
  'Orus',
  'Fenrir',
  'Puck',
  'Kore',
  'Aoede',
  'Zephyr',
  'Leda',
  'Fenrir',
]);
const MAX_TTS_CHARS = 3200;

export function cleanTextForSpeech(raw: string): string {
  const cleaned = raw
    .replace(/\[\[(?:(?:person|film:branch|film:person|doc):)?[^|\]]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^\s*([-*_]){3,}\s*$/gm, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= MAX_TTS_CHARS) return cleaned;
  const cut = cleaned.slice(0, MAX_TTS_CHARS);
  const lastSentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (lastSentence > MAX_TTS_CHARS * 0.5) {
    return cut.slice(0, lastSentence + 1).trim();
  }
  return cut.trim();
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM bytes in a standard 44-byte RIFF/WAV header.
 */
export function wrapPcm16AsWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const dataSize = pcm.byteLength;
  const wav = new Uint8Array(44 + dataSize);
  const view = new DataView(wav.buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[offset + i] = s.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  wav.set(pcm, 44);
  return wav;
}

export async function handleArchivistTts(params: {
  request: Request;
  env: { DB: D1Database; AUTH_KV: KVNamespace; GEMINI_API_KEY?: string };
  viewer: { email: string; name: string; role: string };
}): Promise<Response> {
  const { request, env, viewer } = params;

  const jsonErr = (msg: string, status: number) =>
    new Response(JSON.stringify({ error: msg }), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });

  if (!env.GEMINI_API_KEY) {
    return jsonErr('Voorlezen is niet geconfigureerd.', 503);
  }

  const rlHour = Math.floor(Date.now() / 3_600_000);
  const rlKey = `archivist:tts:${viewer.email.toLowerCase()}:${rlHour}`;
  const rlCurr = Number((await env.AUTH_KV.get(rlKey)) || '0');
  if (rlCurr >= 90) {
    return jsonErr('Uurslimiet voor voorlezen bereikt.', 429);
  }
  await env.AUTH_KV.put(rlKey, String(rlCurr + 1), { expirationTtl: 3900 });

  let body: { text?: string; lang?: string; voice?: string };
  try {
    body = (await request.json()) as { text?: string; lang?: string; voice?: string };
  } catch {
    return jsonErr('Ongeldig verzoek.', 400);
  }

  const cleaned = cleanTextForSpeech(String(body.text || ''));
  if (!cleaned) {
    return jsonErr('Geen tekst om voor te lezen.', 400);
  }

  const lang = body.lang === 'en' ? 'en' : 'nl';
  const reqVoice = typeof body.voice === 'string' && ALLOWED_VOICES.has(body.voice.trim())
    ? body.voice.trim()
    : 'Charon';

  const promptPrefix =
    lang === 'nl'
      ? 'Lees de volgende tekst rustig, warm en natuurlijk voor in het Nederlands, als een betrokken familie-archivaris:\n\n'
      : 'Read the following text warmly, calmly, and naturally in English, as an engaging family archivist:\n\n';

  for (const model of TTS_MODELS) {
    try {
      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': env.GEMINI_API_KEY,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${promptPrefix}${cleaned}` }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: reqVoice,
                  },
                },
              },
            },
          }),
        },
      );
      if (!gRes.ok) {
        console.error(`/api/archivist/tts (${model}) error:`, gRes.status, await gRes.text().catch(() => ''));
        continue;
      }
      const gJson = (await gRes.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
          };
        }>;
      };
      const inline = gJson.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) continue;

      const rawBytes = base64ToBytes(inline.data);
      const mime = (inline.mimeType || '').toLowerCase();
      const wavBytes = mime.includes('wav') ? rawBytes : wrapPcm16AsWav(rawBytes, 24000, 1);

      await logActivity(env.DB, {
        userEmail: viewer.email,
        userName: viewer.name,
        userRole: viewer.role,
        eventType: 'archivist_tts',
        targetType: 'tts',
        targetLabel: cleaned.slice(0, 80),
        metadata: { lang, voice: reqVoice, model, chars: cleaned.length },
        country: request.headers.get('cf-ipcountry') ?? '',
        userAgent: request.headers.get('user-agent') ?? '',
      });

      return new Response(wavBytes.buffer as ArrayBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'private, max-age=3600',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    } catch (err) {
      console.error(`/api/archivist/tts (${model}) exception:`, err);
    }
  }

  return jsonErr(
    lang === 'nl'
      ? 'Kon de tekst even niet voorlezen.'
      : 'Could not generate speech right now.',
    502,
  );
}

/**
 * Real-Time Full-Duplex Voice-to-Voice WebSocket Bridge for Archivist (Family Archivist)
 * powered by Google Gemini Multimodal Live API (`gemini-2.5-flash-native-audio-latest`).
 *
 * SECURITY INVARIANTS:
 *   - Requires authenticated session (enforced in `worker/index.ts`) + same-origin check
 *     against Cross-Site WebSocket Hijacking (CSWSH).
 *   - `GEMINI_API_KEY` stays strictly server-side inside Cloudflare Workers.
 *   - Every archive tool call executes strictly against `filterArchiveForTrees(master, viewer.allowedTrees)`
 *     and parameterized `WHERE tree_scope IN (...)` on D1.
 */

import { buildAllowedSets } from './chatSearch';
import {
  CitationRegistry,
  GEMINI_TOOL_DECLARATIONS,
  executeGenealogyTool,
  getToolDoneLabel,
  getToolRunningLabel,
  type ToolExecutionContext,
} from './chatTools';
import type {
  ArchiveSource,
  ChatArtifactChip,
  ChatLang,
  ChatPersonChip,
  ChatViewerContext,
  ChatWorkerEnv,
  FilteredArchive,
} from './chatTypes';

const LIVE_MODEL = 'models/gemini-2.5-flash-native-audio-latest';
const LIVE_VOICE_NAME = 'Charon';

const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    bin += String.fromCharCode(...sub);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function buildVoiceSystemPrompt(
  viewer: ChatViewerContext,
  filtered: FilteredArchive,
  lang: ChatLang,
  activePersonSummary: string | null,
): string {
  const stats = `${(filtered.people || []).length} people, ${(filtered.stories || []).length} stories, ${(filtered.artifacts || []).length} artifacts`;
  if (lang === 'nl') {
    return `Je bent de Archivaris, de warme, wijze en rustige familie-archivaris van deze privé-stamboom in een live spraakgesprek met ${viewer.name} (${viewer.relation || 'familielid'}).
Zichtbare takken: ${viewer.allowedTrees.join(', ')} (${stats}).${activePersonSummary ? ` Huidig geopende persoon: ${activePersonSummary}.` : ''}

REGELS VOOR SPRAAKGESPREK:
1. Spreek warm, natuurlijk, rustig Nederlands (of schakel vloeiend over naar Engels als de gebruiker Engels spreekt).
2. Houd je antwoorden beknopt en prettig om naar te luisteren: meestal 2 tot 4 heldere zinnen per beurt, zodat het een echt heen-en-weergesprek blijft.
3. Gebruik NOOIT markdown, sterretjes, haakjes, URL's of blokhaken zoals [[...]] of [1] in je gesproken tekst.
4. Roep altijd je archieftools aan zodra een vraag gaat over een familielid, jaartal, verhaal, plaats of bron. Verzin NOOIT een feit of familierelatie!
5. Zeg kort iets warms voordat je een tool aanroept (bijv. "Momentje, ik kijk even in het archief.") zodat het gesprek levendig blijft.
6. Respecteer privacy van levende familieleden.`;
  }

  return `You are the Archivist, the warm, wise, calm family archivist of this private family tree in a live voice conversation with ${viewer.name} (${viewer.relation || 'family member'}).
Visible branches: ${viewer.allowedTrees.join(', ')} (${stats}).${activePersonSummary ? ` Currently opened person: ${activePersonSummary}.` : ''}

VOICE CONVERSATION RULES:
1. Speak warm, natural, unhurried English (or switch seamlessly to Dutch if the speaker speaks Dutch).
2. Keep each reply concise and pleasant to hear: usually 2 to 4 clear sentences so it feels like a genuine two-way conversation.
3. NEVER speak markdown, asterisks, URLs, or bracket notation like [[...]] or [1] aloud.
4. Always use your archive tools whenever asked about any family member, date, story, place, or document. NEVER invent facts or kinship!
5. Say a brief warm line before invoking a tool (e.g. "One moment, let me check the archive.") so the conversation feels alive.
6. Respect the privacy of living family members.`;
}

export async function handleVoiceLiveWebSocket(params: {
  request: Request;
  url: URL;
  env: ChatWorkerEnv;
  viewer: ChatViewerContext;
  filtered: FilteredArchive;
}): Promise<Response> {
  const { request, url, env, viewer, filtered } = params;

  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
    return new Response(JSON.stringify({ error: 'Expected WebSocket upgrade' }), {
      status: 426,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  // Strict same-origin guard against Cross-Site WebSocket Hijacking (CSWSH)
  const originHeader = request.headers.get('Origin');
  if (!originHeader || originHeader !== url.origin) {
    return new Response(JSON.stringify({ error: 'Forbidden origin' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  if (!env.GEMINI_API_KEY) {
    return new Response(JSON.stringify({ error: 'Voice service not configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const lang: ChatLang = url.searchParams.get('lang') === 'en' ? 'en' : 'nl';
  const activePersonId = url.searchParams.get('activePersonId') || null;

  const allowed = buildAllowedSets(filtered);
  const sourcesById = new Map<string, ArchiveSource>();
  for (const s of filtered.sources || []) {
    if (s?.id) sourcesById.set(s.id, s);
  }

  let activePersonSummary: string | null = null;
  if (activePersonId && allowed.peopleById.has(activePersonId)) {
    const ap = allowed.peopleById.get(activePersonId)!;
    activePersonSummary = `${ap.displayName} [ID=${ap.id}]`;
  }

  // Open upstream Gemini Live WebSocket using Cloudflare Workers fetch Upgrade API
  const upstreamUrl = `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
  let upstreamWs: WebSocket | null = null;
  try {
    const upstreamRes = await fetch(upstreamUrl, {
      headers: { Upgrade: 'websocket' },
    });
    upstreamWs = upstreamRes.webSocket ?? null;
  } catch (err) {
    console.error('/api/archivist/voice-live upstream connect error:', err);
  }

  if (!upstreamWs) {
    return new Response(JSON.stringify({ error: 'Could not connect to Gemini Live' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const pair = new WebSocketPair();
  const clientWs = pair[0];
  const serverWs = pair[1];
  serverWs.accept();
  upstreamWs.accept();

  const safeSendJson = (ws: WebSocket, obj: Record<string, unknown>) => {
    try {
      ws.send(JSON.stringify(obj));
    } catch {
      // socket closed
    }
  };

  let setupComplete = false;
  let closed = false;
  const pendingAudioFrames: string[] = [];

  // Per-turn accumulators (reset on turn_complete)
  let currentUserTranscript = '';
  let currentAssistantTranscript = '';
  let turnCitations = new CitationRegistry();
  let turnPeopleMap = new Map<string, ChatPersonChip>();
  let turnArtifactsMap = new Map<string, ChatArtifactChip>();

  const resetTurn = () => {
    currentUserTranscript = '';
    currentAssistantTranscript = '';
    turnCitations = new CitationRegistry();
    turnPeopleMap = new Map<string, ChatPersonChip>();
    turnArtifactsMap = new Map<string, ChatArtifactChip>();
  };

  const closeBoth = (code = 1000, reason = 'closed') => {
    if (closed) return;
    closed = true;
    try {
      serverWs.close(code, reason);
    } catch {}
    try {
      upstreamWs?.close(code, reason);
    } catch {}
  };

  // Send initial Gemini Live setup frame
  const systemPrompt = buildVoiceSystemPrompt(viewer, filtered, lang, activePersonSummary);
  safeSendJson(upstreamWs, {
    setup: {
      model: LIVE_MODEL,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: LIVE_VOICE_NAME,
            },
          },
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      tools: GEMINI_TOOL_DECLARATIONS,
    },
  });

  const forwardAudioB64 = (b64: string) => {
    if (!setupComplete) {
      if (pendingAudioFrames.length < 16) pendingAudioFrames.push(b64);
      return;
    }
    safeSendJson(upstreamWs!, {
      realtimeInput: {
        audio: {
          mimeType: 'audio/pcm;rate=16000',
          data: b64,
        },
      },
    });
  };

  // Browser -> Upstream
  serverWs.addEventListener('message', (event: MessageEvent) => {
    if (closed) return;
    const data = event.data;
    if (data instanceof ArrayBuffer) {
      if (data.byteLength === 0) return;
      forwardAudioB64(bytesToBase64(new Uint8Array(data)));
      return;
    }
    if (typeof data === 'string') {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === 'ping') {
        safeSendJson(serverWs, { type: 'pong' });
      } else if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data) {
        forwardAudioB64(msg.data);
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        safeSendJson(upstreamWs!, {
          clientContent: {
            turns: [{ role: 'user', parts: [{ text: msg.text.trim().slice(0, 800) }] }],
            turnComplete: true,
          },
        });
      }
    }
  });

  serverWs.addEventListener('close', () => closeBoth(1000, 'client_closed'));
  serverWs.addEventListener('error', () => closeBoth(1011, 'client_error'));

  // Upstream -> Browser (+ In-Worker Tool Execution Bridge)
  upstreamWs.addEventListener('message', async (event: MessageEvent) => {
    if (closed) return;
    let rawText = '';
    if (typeof event.data === 'string') {
      rawText = event.data;
    } else if (event.data instanceof ArrayBuffer) {
      rawText = textDecoder.decode(new Uint8Array(event.data));
    } else {
      return;
    }

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return;
    }

    // 1. Setup complete
    if ('setupComplete' in msg) {
      setupComplete = true;
      safeSendJson(serverWs, {
        type: 'ready',
        model: LIVE_MODEL.replace(/^models\//, ''),
        sampleRateIn: 16000,
        sampleRateOut: 24000,
      });
      while (pendingAudioFrames.length > 0) {
        const b64 = pendingAudioFrames.shift()!;
        forwardAudioB64(b64);
      }
      return;
    }

    // 2. Live tool calls from Gemini -> execute strictly scoped archive tools in parallel
    const toolCall = msg.toolCall as
      | { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> }
      | undefined;
    if (toolCall && Array.isArray(toolCall.functionCalls) && toolCall.functionCalls.length > 0) {
      const toolCtx: ToolExecutionContext = {
        env,
        origin: url.origin,
        filtered,
        allowed,
        sourcesById,
        allowedTrees: viewer.allowedTrees,
        isAdmin: viewer.role === 'admin',
        lang,
        activePersonId,
        citations: turnCitations,
      };

      const responses = await Promise.all(
        toolCall.functionCalls.map(async (fc) => {
          const name = String(fc.name || '');
          const args = fc.args && typeof fc.args === 'object' ? fc.args : {};
          const { label: runningLabel } = getToolRunningLabel(name, args, lang);
          safeSendJson(serverWs, {
            type: 'tool_status',
            status: 'running',
            name,
            label: runningLabel,
          });

          const res = await executeGenealogyTool(toolCtx, name, args);
          for (const p of res.discoveredPeople) {
            if (!turnPeopleMap.has(p.id)) turnPeopleMap.set(p.id, p);
          }
          for (const a of res.discoveredArtifacts) {
            if (!turnArtifactsMap.has(a.id)) turnArtifactsMap.set(a.id, a);
          }

          safeSendJson(serverWs, {
            type: 'tool_status',
            status: 'done',
            name,
            label: getToolDoneLabel(name, args, lang),
            count: res.count,
          });

          return {
            ...(fc.id ? { id: fc.id } : {}),
            name,
            response: { result: res.resultForLlm },
          };
        }),
      );

      safeSendJson(serverWs, {
        type: 'sources',
        citations: turnCitations.list(),
        people: Array.from(turnPeopleMap.values()).slice(0, 8),
        artifacts: Array.from(turnArtifactsMap.values()).slice(0, 6),
      });

      safeSendJson(upstreamWs!, {
        toolResponse: {
          functionResponses: responses,
        },
      });
      return;
    }

    // 3. Server content: audio PCM chunks, live transcripts, barge-in interruption, turnComplete
    const sc = msg.serverContent as
      | {
          interrupted?: boolean;
          turnComplete?: boolean;
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          modelTurn?: {
            parts?: Array<{
              text?: string;
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }
      | undefined;

    if (sc) {
      if (sc.interrupted) {
        safeSendJson(serverWs, { type: 'interrupted' });
      }

      if (sc.inputTranscription?.text) {
        currentUserTranscript += sc.inputTranscription.text;
        safeSendJson(serverWs, {
          type: 'user_transcript',
          text: currentUserTranscript.trim(),
        });
      }

      if (sc.outputTranscription?.text) {
        currentAssistantTranscript += sc.outputTranscription.text;
        safeSendJson(serverWs, {
          type: 'assistant_transcript',
          text: currentAssistantTranscript.trim(),
        });
      }

      if (Array.isArray(sc.modelTurn?.parts)) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData?.data && (part.inlineData.mimeType || '').startsWith('audio/pcm')) {
            try {
              const pcmBytes = base64ToBytes(part.inlineData.data);
              serverWs.send(pcmBytes);
            } catch {
              // ignore malformed audio frame
            }
          }
        }
      }

      if (sc.turnComplete) {
        safeSendJson(serverWs, {
          type: 'turn_complete',
          userTranscript: currentUserTranscript.trim(),
          assistantTranscript: currentAssistantTranscript.trim(),
          citations: turnCitations.list(),
          people: Array.from(turnPeopleMap.values()).slice(0, 8),
          artifacts: Array.from(turnArtifactsMap.values()).slice(0, 6),
        });
        resetTurn();
      }
    }
  });

  upstreamWs.addEventListener('close', (ev: CloseEvent) => {
    if (!closed) {
      if (ev.code !== 1000) {
        safeSendJson(serverWs, {
          type: 'error',
          message:
            lang === 'nl'
              ? 'Spraakverbinding werd verbroken. Tik om opnieuw te verbinden.'
              : 'Voice connection closed. Tap to reconnect.',
        });
      }
      closeBoth(1000, 'upstream_closed');
    }
  });

  upstreamWs.addEventListener('error', () => {
    if (!closed) {
      safeSendJson(serverWs, {
        type: 'error',
        message:
          lang === 'nl'
            ? 'Kon geen verbinding maken met de spraakdienst.'
            : 'Could not connect to the live voice service.',
      });
      closeBoth(1011, 'upstream_error');
    }
  });

  return new Response(null, { status: 101, webSocket: clientWs });
}

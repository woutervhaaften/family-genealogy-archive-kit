/**
 * Multi-Step Agentic Chat Engine for Archivist (Family Archivist) with Claude.ai-style Interleaved SSE Streaming.
 *
 * Streams ordered events:
 *   - `event: text_delta`  -> { blockId, delta }
 *   - `event: tool_start`  -> { id, name, label, query }
 *   - `event: tool_result` -> { id, name, label, query, durationMs, count, summary, previewItems }
 *   - `event: sources`     -> { sources, people, artifacts }
 *   - `event: done`        -> { conversationId, messageId, blocks, reply, sources, people, artifacts, providerLabel }
 *
 * Supports BOTH Anthropic Messages API streaming (`tools` + `tool_use`) AND
 * Google Gemini SSE streaming (`functionDeclarations` + `functionCall`, preserving
 * raw parts including `thoughtSignature` across turns).
 */

import { buildAllowedSets } from './chatSearch';
import { loadVerifiedChatAttachments, type VerifiedChatAttachment } from './contributions';
import {
  ANTHROPIC_TOOLS,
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
  ChatBlock,
  ChatDonePayload,
  ChatLang,
  ChatPersonChip,
  ChatRequestBody,
  ChatSourceChip,
  ChatTextBlock,
  ChatToolBlock,
  ChatViewerContext,
  ChatWorkerEnv,
  FilteredArchive,
  ReasoningEffort,
  ArchivistModelOption,
  ArchivistModelsResponse,
} from './chatTypes';

export function getAvailableArchivistModels(env: ChatWorkerEnv): ArchivistModelsResponse {
  const hasAnthropic = Boolean(env.ANTHROPIC_API_KEY && env.ANTHROPIC_API_KEY.trim());
  const hasGemini = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim());

  const models: ArchivistModelOption[] = [
    {
      id: 'claude-sonnet-5-6',
      label: 'Sonnet 5.6',
      provider: 'anthropic',
      available: hasAnthropic,
      supportsReasoning: true,
      descriptionNl: 'Snel en scherp · standaard voor dagelijkse archiefvragen',
      descriptionEn: 'Fast and sharp · default for everyday archive questions',
    },
    {
      id: 'claude-opus-5-6',
      label: 'Opus 5.6',
      provider: 'anthropic',
      available: hasAnthropic,
      supportsReasoning: true,
      descriptionNl: 'Diepste genealogische analyse & rijkste vertelstijl',
      descriptionEn: 'Deepest archival reasoning & warmest storytelling',
    },
    {
      id: 'gemini-3.1-pro-preview',
      label: 'Gemini 3.1 Pro',
      provider: 'gemini',
      available: hasGemini,
      supportsReasoning: true,
      descriptionNl: 'Nieuwste & slimste Gemini Pro voor diep archiefonderzoek',
      descriptionEn: 'Newest & smartest Gemini Pro for deep archival reasoning',
    },
    {
      id: 'gemini-flash-latest',
      label: 'Gemini Flash',
      provider: 'gemini',
      available: hasGemini,
      supportsReasoning: true,
      recommendedForVoice: true,
      descriptionNl: 'Razendsnel · standaard voor spraakgesprekken',
      descriptionEn: 'Ultra-fast · default for voice conversations',
    },
  ];

  const override = env.ARCHIVIST_MODEL?.trim();
  // Only an operator-configured model may extend the client selection list.
  if (override && /^(claude|gemini)-[a-z0-9._-]+$/.test(override) && !models.some((m) => m.id === override)) {
    const provider = override.startsWith('claude-') ? 'anthropic' : 'gemini';
    models.push({
      id: override,
      label: formatHumanModelLabel(override),
      provider,
      available: provider === 'anthropic' ? hasAnthropic : hasGemini,
      supportsReasoning: true,
      descriptionNl: 'Ingesteld door de beheerder',
      descriptionEn: 'Configured by the administrator',
    });
  }
  const defaultTextModel = models.find((m) => m.available && m.id === override)?.id
    ?? (hasAnthropic || !hasGemini ? 'claude-sonnet-5-6' : 'gemini-3.1-pro-preview');

  return {
    models,
    defaultTextModel,
    defaultVoiceModel: 'gemini-flash-latest',
    defaultReasoning: 'medium',
    reasoningLevels: [
      { id: 'low', labelNl: 'Laag', labelEn: 'Low' },
      { id: 'medium', labelNl: 'Gemiddeld', labelEn: 'Medium' },
      { id: 'high', labelNl: 'Hoog', labelEn: 'High' },
    ],
    anthropicConfigured: hasAnthropic,
    geminiConfigured: hasGemini,
  };
}

function normalizeReasoningEffort(raw: unknown, voiceMode: boolean): ReasoningEffort {
  if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  return voiceMode ? 'low' : 'medium';
}

function formatHumanModelLabel(modelId: string): string {
  switch (modelId) {
    case 'claude-opus-5-6':
      return 'Opus 5.6';
    case 'claude-sonnet-5-6':
      return 'Sonnet 5.6';
    case 'claude-opus-4-6':
      return 'Opus 4.6';
    case 'claude-sonnet-4-6':
      return 'Sonnet 4.6';
    case 'gemini-3.1-pro-preview':
    case 'gemini-pro-latest':
      return 'Gemini 3.1 Pro';
    case 'gemini-flash-latest':
    case 'gemini-3.8-flash':
    case 'gemini-flash-lite-latest':
      return 'Gemini Flash';
    default:
      return modelId;
  }
}

function resolveModelSelection(
  env: ChatWorkerEnv,
  requestedModel: string | undefined,
  voiceMode: boolean,
): { modelId: string; provider: 'anthropic' | 'gemini' } | null {
  const catalog = getAvailableArchivistModels(env);
  const byId = new Map(catalog.models.map((m) => [m.id, m]));

  // Voice-to-voice defaults to fast Gemini unless user explicitly chose an available model
  if (voiceMode && !requestedModel) {
    const voiceOpt = byId.get(catalog.defaultVoiceModel);
    if (voiceOpt?.available) {
      return { modelId: voiceOpt.id, provider: voiceOpt.provider };
    }
  }

  if (requestedModel) {
    const opt = byId.get(requestedModel.trim());
    if (opt?.available) {
      return { modelId: opt.id, provider: opt.provider };
    }
  }

  const def = byId.get(catalog.defaultTextModel);
  if (def?.available) {
    return { modelId: def.id, provider: def.provider };
  }

  const firstAvail = catalog.models.find((m) => m.available);
  if (firstAvail) {
    return { modelId: firstAvail.id, provider: firstAvail.provider };
  }
  return null;
}

export type SseEmitter = (eventName: string, data: Record<string, unknown>) => Promise<void>;

interface EngineParams {
  env: ChatWorkerEnv;
  origin: string;
  viewer: ChatViewerContext;
  filtered: FilteredArchive;
  body: ChatRequestBody;
  question: string;
  lang: ChatLang;
  voiceMode: boolean;
  conversationId: string;
  messageId: string;
  emit: SseEmitter;
}

function buildSystemPrompt(
  viewer: ChatViewerContext,
  filtered: FilteredArchive,
  lang: ChatLang,
  voiceMode: boolean,
  activePersonSummary: string | null,
): string {
  const branchFilmsHint = filtered.config?.branches
    .filter((branch) => viewer.allowedTrees.includes(branch.treeScope))
    .map((branch) => branch.id)
    .join(', ') || viewer.allowedTrees.join(', ');

  const viewerLine =
    lang === 'nl'
      ? `BEKIJKER: ${viewer.name} (${viewer.relation || 'familielid'}). Zichtbare takken: ${viewer.allowedTrees.join(', ')} (${(filtered.people || []).length} personen, ${(filtered.stories || []).length} verhalen, ${(filtered.artifacts || []).length} archiefstukken).${activePersonSummary ? ` Huidig geopende persoon in de stamboom: ${activePersonSummary}.` : ''}`
      : `VIEWER: ${viewer.name} (${viewer.relation || 'family member'}). Visible branches: ${viewer.allowedTrees.join(', ')} (${(filtered.people || []).length} people, ${(filtered.stories || []).length} stories, ${(filtered.artifacts || []).length} artifacts).${activePersonSummary ? ` Currently viewed person in the tree: ${activePersonSummary}.` : ''}`;

  const voiceRule = voiceMode
    ? lang === 'nl'
      ? '\nSPRAAKMODUS ACTIEF: Geef na het zoeken een warm, natuurlijk, vlot voorleesbaar antwoord in 3 tot 5 heldere zinnen (max ~110 woorden), zonder opsommingstekens of kopjes. Gebruik hooguit 1 of 2 [[person:ID|Naam]] chips.'
      : '\nVOICE MODE ACTIVE: After searching, give a warm, natural spoken answer in 3 to 5 clear sentences (max ~110 words), with no bullet lists or headers.'
    : '';

  if (lang === 'nl') {
    return `Je bent de Archivaris, de warme, wijze, vertelgrage familie-archivaris van deze privé-stamboom.
${viewerLine}

WERKWIJZE (BELANGRIJK):
1. Gebruik je archieftools (\`hybrid_search_archive\`, \`get_person_dossier\`, \`trace_lineage\`, \`search_sources_and_documents\`, \`read_document_content\`, \`query_family_tree\`, \`get_place_history\`) om elk feit, jaartal, aantal, verwantschap en archiefstuk te verifiëren. Gebruik \`read_document_content\` wanneer je een origineel archiefstuk, verhaal, kroniekhoofdstuk of transcriptie diep wilt lezen, en \`query_family_tree\` voor tel- of filtervragen.
2. Schrijf op een natuurlijke manier eerst één korte, warme introductiezin VOORDAT je een tool aanroept (bijv. "Ik duik even de archieven in om dit voor je na te zoeken." of "Laat me het persoonsdossier en de archiefstukken erbij pakken."), zodat de gebruiker je stap voor stap ziet meedenken. Doe dit kort en natuurlijk (1 zin), niet overdreven.
3. Wees doelgericht met je tools: meestal zijn 1 tot 3 gerichte aanroepen genoeg (bijv. \`hybrid_search_archive\` -> \`get_person_dossier\` of \`read_document_content\`). Zodra je de benodigde feiten hebt, schrijf direct je complete, warme, inhoudelijke antwoord.
4. Baseer ELK feit, jaartal, adres, naam en citaat UITSLUITEND op de resultaten uit je tools. Verzin NOOIT een persoon, datum of familierelatie! Als iets niet in de stukken staat, zeg dat eerlijk en kort.
5. Respecteer privacy van levende familieleden: deel geen gevoelige privé-details.
6. Antwoord altijd in de taal van de vraag van de gebruiker en gebruik heldere, rustige Markdown (\`##\`/\`###\` kopjes, opsommingstekens, **vetgedrukt**) waar dat de leesbaarheid helpt. Gebruik NOOIT horizontale scheidingslijnen (\`---\` of \`***\`) tussen secties — gebruik schone kopjes en witregels.
7. **Bronvermelding (BELANGRIJK):** Verwijs naar bronnen met korte genummerde inline-verwijzingen zoals \`[1]\`, \`[2]\` (of \`[1, 2]\`) die exact overeenkomen met de \`[ref:N]\`-nummers uit je toolresultaten! Zet NOOIT ruwe URL's, bestandsnamen of interne ID's in de lopende tekst.
8. Voeg waar het helpt KLIKBARE chips toe in EXACT dit formaat (vergeet de prefix "person:" NOOIT!):
   - Persoon openen: [[person:EXACT_ID|Volledige Naam]]
   - Takfilm starten: [[film:branch:BRANCH_ID|Bekijk takfilm ...]] (beschikbaar: ${branchFilmsHint})
   - Persoonsfilm starten: [[film:person:EXACT_ID|Bekijk levensfilm ...]]
9. **Correcties, herinneringen & documenten vastleggen (\`submit_archive_suggestion\`):** Als een familielid een foutje meldt, een nieuwe herinnering/persoon/datum deelt, of een foto/document uploadt, help hen warm en actief door de suggestie vast te leggen via \`submit_archive_suggestion\` (met het bijbehorende \`attachment_id\` als ze iets hebben geüpload). Zeg NOOIT dat het live archief al is gewijzigd — leg altijd vriendelijk uit dat de suggestie klaarstaat in de beoordelingsinbox van de beheerder voor goedkeuring.${voiceRule}`;
  }

  return `You are the Archivist, the warm, wise family archivist of this private family tree.
${viewerLine}

WORKFLOW (IMPORTANT):
1. Use your archive tools (\`hybrid_search_archive\`, \`get_person_dossier\`, \`trace_lineage\`, \`search_sources_and_documents\`, \`read_document_content\`, \`query_family_tree\`, \`get_place_history\`, \`submit_archive_suggestion\`) to verify every fact, date, count, kinship link, and source. Use \`read_document_content\` to read full primary source copies, stories, chapters, or transcripts, and \`query_family_tree\` for exact counts and filtered lists.
2. Before calling your first tool, naturally write one brief, warm sentence (e.g. "Let me check the family archives for that." or "I'll pull up the dossier and source records for you.") so the reader sees your thinking step by step. Keep it concise (1 sentence).
3. Be purposeful with tools: 1 to 3 targeted calls are usually enough (e.g. \`hybrid_search_archive\` followed by \`get_person_dossier\` or \`read_document_content\`). Once you have the dossier and key sources, write your complete, warm, well-grounded answer immediately.
4. Ground EVERY fact, year, address, name, and quote STRICTLY in tool results. NEVER invent any person, date, or relationship!
5. Respect living relatives' privacy: never share sensitive personal details.
6. Always answer in the language of the user's question using clean Markdown (\`##\`/\`###\` headings, bullet lists, **bold**) where helpful. NEVER emit horizontal rule divider lines (\`---\` or \`***\`) between sections — use clean headings and blank lines instead.
7. **Citations (IMPORTANT):** Cite sources cleanly inline with numbered markers like \`[1]\`, \`[2]\` (or \`[1, 2]\`) matching the exact \`[ref:N]\` numbers returned by your tools! NEVER dump raw URLs or internal IDs in prose.
8. Use clickable chips in this EXACT format (always keep the prefix!):
   - Open person: [[person:EXACT_ID|Full Name]]
   - Play branch film: [[film:branch:BRANCH_ID|Watch branch film ...]] (available: ${branchFilmsHint})
   - Play person film: [[film:person:EXACT_ID|Watch life film ...]]
   - Open document: [[doc:URL|Document title]]
9. **Submitting corrections, memories & uploads (\`submit_archive_suggestion\`):** When a family member shares a correction, memory, new relative, date, or uploads a photo/document, warmly help them record it via \`submit_archive_suggestion\` (passing \`attachment_id\` if they attached a file). NEVER claim the live archive was modified immediately — always explain that it is queued in the admin review inbox for approval.${voiceRule}`;
}

// ---------------------------------------------------------------------------
// Block & Discovered-Source Accumulator
// ---------------------------------------------------------------------------
class TurnState {
  blocks: ChatBlock[] = [];
  private textSeq = 0;
  private toolSeq = 0;
  private activeTextBlock: ChatTextBlock | null = null;
  private sourcesMap = new Map<string, ChatSourceChip>();
  private peopleMap = new Map<string, ChatPersonChip>();
  private artifactsMap = new Map<string, ChatArtifactChip>();

  constructor(private emit: SseEmitter) {}

  async appendTextDelta(delta: string): Promise<void> {
    if (!delta) return;
    if (!this.activeTextBlock) {
      this.textSeq += 1;
      const block: ChatTextBlock = {
        type: 'text',
        id: `txt_${this.textSeq}`,
        text: delta,
      };
      this.blocks.push(block);
      this.activeTextBlock = block;
      await this.emit('text_delta', { blockId: block.id, delta });
    } else {
      this.activeTextBlock.text += delta;
      await this.emit('text_delta', { blockId: this.activeTextBlock.id, delta });
    }
  }

  closeCurrentTextBlock(): void {
    this.activeTextBlock = null;
  }

  async startTool(name: string, label: string, query: string): Promise<ChatToolBlock> {
    this.closeCurrentTextBlock();
    this.toolSeq += 1;
    const block: ChatToolBlock = {
      type: 'tool',
      id: `tc_${this.toolSeq}`,
      name,
      label,
      query,
      status: 'running',
    };
    this.blocks.push(block);
    await this.emit('tool_start', {
      id: block.id,
      name: block.name,
      label: block.label,
      query: block.query,
    });
    return block;
  }

  async finishTool(
    block: ChatToolBlock,
    doneLabel: string,
    durationMs: number,
    res: {
      count: number;
      summary: string;
      previewItems: ChatToolBlock['previewItems'];
      discoveredSources: ChatSourceChip[];
      discoveredPeople: ChatPersonChip[];
      discoveredArtifacts: ChatArtifactChip[];
    },
  ): Promise<void> {
    block.status = 'done';
    block.label = doneLabel;
    block.durationMs = durationMs;
    block.count = res.count;
    block.summary = res.summary;
    block.previewItems = res.previewItems;

    for (const s of res.discoveredSources) {
      const key = `${s.kind}:${s.id || s.title}`;
      if (!this.sourcesMap.has(key)) this.sourcesMap.set(key, s);
    }
    for (const p of res.discoveredPeople) {
      if (!this.peopleMap.has(p.id)) this.peopleMap.set(p.id, p);
    }
    for (const a of res.discoveredArtifacts) {
      if (!this.artifactsMap.has(a.id)) this.artifactsMap.set(a.id, a);
    }

    await this.emit('tool_result', {
      id: block.id,
      name: block.name,
      label: block.label,
      query: block.query,
      durationMs,
      count: res.count,
      summary: res.summary,
      previewItems: res.previewItems || [],
    });
  }

  getSources() {
    return {
      sources: Array.from(this.sourcesMap.values()).slice(0, 10),
      people: Array.from(this.peopleMap.values()).slice(0, 12),
      artifacts: Array.from(this.artifactsMap.values()).slice(0, 8),
    };
  }

  getConcatenatedReply(): string {
    return this.blocks
      .filter((b): b is ChatTextBlock => b.type === 'text')
      .map((b) => b.text.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
  }
}

// ---------------------------------------------------------------------------
// Anthropic Streaming Multi-Turn Agent Loop
// ---------------------------------------------------------------------------
async function runAnthropicLoop(
  env: ChatWorkerEnv,
  selectedModel: string,
  reasoningEffort: ReasoningEffort,
  systemPrompt: string,
  priorHist: Array<{ role: string; text: string }>,
  question: string,
  verifiedAttachments: VerifiedChatAttachment[],
  toolCtx: ToolExecutionContext,
  state: TurnState,
  emit: SseEmitter,
  maxRounds: number,
  voiceMode: boolean,
): Promise<{ providerLabel: string; modelUsed: string } | null> {
  if (!env.ANTHROPIC_API_KEY) return null;

  const fallbackAliases =
    selectedModel === 'claude-sonnet-5-6'
      ? ['claude-sonnet-5-6', 'claude-sonnet-4-6']
      : selectedModel === 'claude-opus-5-6'
        ? ['claude-opus-5-6', 'claude-opus-4-6', 'claude-sonnet-4-6']
        : [selectedModel, 'claude-sonnet-4-6'];

  const thinkingBudget =
    voiceMode || reasoningEffort === 'low' ? 0 : reasoningEffort === 'high' ? 6144 : 2048;

  // Build user turn content (with optional multimodal vision blocks for uploaded images)
  const buildInitialUserContent = (): unknown => {
    if (verifiedAttachments.length === 0) return question;
    const blocks: Array<Record<string, unknown>> = [];
    const attSummaryLines: string[] = [];
    for (const att of verifiedAttachments) {
      attSummaryLines.push(
        `- Uploaded file: "${att.filename}" (${att.mimeType}, ${Math.round(att.byteSize / 1024)} KB, attachment_id=${att.attachmentId}, tree_scope=${att.treeScope})${att.textPreview ? `\n  Text preview:\n${att.textPreview.slice(0, 3000)}` : ''}`,
      );
      if (att.isImage && att.dataBase64) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: att.mimeType,
            data: att.dataBase64,
          },
        });
      }
    }
    blocks.push({
      type: 'text',
      text: `${question}\n\n[VERIFIED USER ATTACHMENTS]\n${attSummaryLines.join('\n')}`,
    });
    return blocks;
  };

  for (const model of Array.from(new Set(fallbackAliases))) {
    const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [
      ...priorHist.map((h) => ({
        role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
        content: h.text.slice(0, 1400),
      })),
      { role: 'user', content: buildInitialUserContent() },
    ];

    let tryNextAlias = false;
    let useThinking = thinkingBudget > 0;

    for (let round = 1; round <= maxRounds + 1; round++) {
      const isFinalForced = round > maxRounds;
      if (round > 1) {
        await emit('status', {
          phase: 'writing',
          label:
            toolCtx.lang === 'nl'
              ? 'De archivaris verwerkt de archiefstukken…'
              : 'Archivist is reviewing the records…',
        });
      }

      const isV5 = model.includes('-5-');
      const cachedTools = ANTHROPIC_TOOLS.map((t, idx) =>
        idx === ANTHROPIC_TOOLS.length - 1
          ? { ...t, cache_control: { type: 'ephemeral' as const } }
          : t,
      );

      // Attach a single rolling ephemeral cache breakpoint to the latest user / tool_result turn
      // Total breakpoints = 3 (last tool + system + latest user/tool_result), strictly <= Anthropic's max 4.
      const buildCachedMessages = () => {
        const lastUserIdx = (() => {
          for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i]?.role === 'user') return i;
          }
          return -1;
        })();
        return messages.map((m, idx) => {
          if (idx !== lastUserIdx) return m;
          if (typeof m.content === 'string') {
            return {
              role: m.role,
              content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }],
            };
          }
          if (Array.isArray(m.content) && m.content.length > 0) {
            const arr = m.content as Array<Record<string, unknown>>;
            return {
              role: m.role,
              content: arr.map((blk, bi) =>
                bi === arr.length - 1
                  ? { ...blk, cache_control: { type: 'ephemeral' } }
                  : blk,
              ),
            };
          }
          return m;
        });
      };

      const buildReqBody = (withThinking: boolean): Record<string, unknown> => {
        const baseMaxTokens = voiceMode ? 520 : 1800;
        const body: Record<string, unknown> = {
          model,
          max_tokens: withThinking ? baseMaxTokens + thinkingBudget : baseMaxTokens,
          system: [
            {
              type: 'text',
              text: systemPrompt,
              cache_control: { type: 'ephemeral' },
            },
          ],
          messages: buildCachedMessages(),
          stream: true,
          tools: cachedTools,
          tool_choice: isFinalForced ? { type: 'none' } : { type: 'auto' },
        };
        if (withThinking) {
          body.temperature = 1;
          if (isV5) {
            body.thinking = { type: 'adaptive' };
            body.output_config = { effort: reasoningEffort };
          } else {
            body.thinking = { type: 'enabled', budget_tokens: thinkingBudget };
          }
        } else {
          body.temperature = 0.3;
        }
        return body;
      };

      let res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify(buildReqBody(useThinking)),
      });

      // If thinking parameter is rejected (400), retry cleanly without thinking
      if (res.status === 400 && useThinking && state.blocks.length === 0) {
        useThinking = false;
        res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify(buildReqBody(false)),
        });
      }

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => '');
        console.error(`/api/archivist/chat Anthropic (${model}) round ${round} error:`, res.status, errText);
        if (round === 1 && state.blocks.length === 0 && (res.status === 404 || res.status === 400 || res.status === 529)) {
          tryNextAlias = true;
          break;
        }
        return null;
      }

      // Parse Anthropic SSE stream, accumulating thinking, text, and tool_use blocks by index
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamError = false;
      let roundText = '';

      interface AccBlock {
        type: 'text' | 'tool_use' | 'thinking';
        text?: string;
        thinking?: string;
        signature?: string;
        id?: string;
        name?: string;
        inputJson?: string;
        input?: Record<string, unknown>;
      }
      const blockMap = new Map<number, AccBlock>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });

        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, '').trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;

          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            continue;
          }

          const evtType = evt.type;
          if (evtType === 'error') {
            console.error(`/api/archivist/chat Anthropic round ${round} SSE error:`, evt.error ?? evt);
            streamError = true;
            break;
          } else if (evtType === 'content_block_start') {
            const idx = Number(evt.index);
            const cb = evt.content_block as Record<string, unknown> | undefined;
            if (cb?.type === 'text') {
              blockMap.set(idx, { type: 'text', text: '' });
            } else if (cb?.type === 'thinking') {
              blockMap.set(idx, { type: 'thinking', thinking: '', signature: '' });
            } else if (cb?.type === 'tool_use') {
              blockMap.set(idx, {
                type: 'tool_use',
                id: String(cb.id || `tool_${round}_${idx}`),
                name: String(cb.name || ''),
                inputJson: '',
              });
            }
          } else if (evtType === 'content_block_delta') {
            const idx = Number(evt.index);
            const delta = evt.delta as Record<string, unknown> | undefined;
            const acc = blockMap.get(idx);
            if (!acc || !delta) continue;
            if (delta.type === 'text_delta' && typeof delta.text === 'string') {
              acc.text = (acc.text || '') + delta.text;
              roundText += delta.text;
              await state.appendTextDelta(delta.text);
            } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              acc.thinking = (acc.thinking || '') + delta.thinking;
              await emit('thinking_delta', { delta: delta.thinking });
            } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
              acc.signature = (acc.signature || '') + delta.signature;
            } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
              acc.inputJson = (acc.inputJson || '') + delta.partial_json;
            }
          } else if (evtType === 'content_block_stop') {
            const idx = Number(evt.index);
            const acc = blockMap.get(idx);
            if (acc?.type === 'tool_use') {
              const rawJson = (acc.inputJson || '').trim();
              try {
                acc.input = rawJson ? (JSON.parse(rawJson) as Record<string, unknown>) : {};
              } catch {
                acc.input = {};
              }
            }
          }
        }
        if (streamError) break;
      }

      if (streamError) return null;

      const ordered = Array.from(blockMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, b]) => b);

      const toolCalls = ordered.filter((b) => b.type === 'tool_use' && b.name);
      if (toolCalls.length === 0 || isFinalForced) {
        if (!roundText.trim()) return null;
        return { providerLabel: formatHumanModelLabel(model), modelUsed: model };
      }

      // Build assistant content blocks for conversation replay (preserving signed thinking blocks!)
      const assistantContent = ordered
        .map((b) => {
          if (b.type === 'thinking') {
            return b.signature
              ? { type: 'thinking', thinking: b.thinking || '', signature: b.signature }
              : null;
          }
          if (b.type === 'text') {
            return b.text ? { type: 'text', text: b.text } : null;
          }
          return { type: 'tool_use', id: b.id, name: b.name, input: b.input || {} };
        })
        .filter(Boolean);
      messages.push({ role: 'assistant', content: assistantContent });

      await emit('status', {
        phase: 'searching',
        label:
          toolCtx.lang === 'nl'
            ? 'Doorzoekt familiearchief…'
            : 'Searching family archive…',
      });

      // Start all tool blocks in UI, execute in parallel, emit results
      const started = await Promise.all(
        toolCalls.map(async (tc) => {
          const args = tc.input || {};
          const { label, query } = getToolRunningLabel(tc.name!, args, toolCtx.lang);
          const uiBlock = await state.startTool(tc.name!, label, query);
          return { tc, args, uiBlock, t0: Date.now() };
        }),
      );

      const toolResults = await Promise.all(
        started.map(async ({ tc, args, uiBlock, t0 }) => {
          const res = await executeGenealogyTool(toolCtx, tc.name!, args);
          const durationMs = Date.now() - t0;
          await state.finishTool(uiBlock, getToolDoneLabel(tc.name!, args, toolCtx.lang), durationMs, res);
          return {
            type: 'tool_result',
            tool_use_id: tc.id,
            content: res.resultForLlm,
          };
        }),
      );

      messages.push({ role: 'user', content: toolResults });
    }

    if (!tryNextAlias) {
      return { providerLabel: formatHumanModelLabel(model), modelUsed: model };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Gemini Streaming Multi-Turn Agent Loop (preserves raw parts + thoughtSignature)
// ---------------------------------------------------------------------------
async function runGeminiLoop(
  env: ChatWorkerEnv,
  selectedModel: string,
  reasoningEffort: ReasoningEffort,
  systemPrompt: string,
  priorHist: Array<{ role: string; text: string }>,
  question: string,
  verifiedAttachments: VerifiedChatAttachment[],
  toolCtx: ToolExecutionContext,
  state: TurnState,
  emit: SseEmitter,
  maxRounds: number,
  voiceMode: boolean,
): Promise<{ providerLabel: string; modelUsed: string } | null> {
  if (!env.GEMINI_API_KEY) return null;

  const candidateModels = Array.from(
    new Set(
      selectedModel === 'gemini-3.1-pro-preview' || selectedModel === 'gemini-2.5-pro'
        ? ['gemini-3.1-pro-preview', 'gemini-pro-latest', 'gemini-3.8-flash', 'gemini-flash-latest']
        : selectedModel === 'gemini-flash-latest'
          ? ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-flash-lite-latest']
          : [selectedModel, 'gemini-3.1-pro-preview', 'gemini-flash-latest'],
    ),
  );

  const buildInitialGeminiParts = (): Array<Record<string, unknown>> => {
    if (verifiedAttachments.length === 0) return [{ text: question }];
    const parts: Array<Record<string, unknown>> = [];
    const attLines: string[] = [];
    for (const att of verifiedAttachments) {
      attLines.push(
        `- Uploaded file: "${att.filename}" (${att.mimeType}, ${Math.round(att.byteSize / 1024)} KB, attachment_id=${att.attachmentId}, tree_scope=${att.treeScope})${att.textPreview ? `\n  Text preview:\n${att.textPreview.slice(0, 3000)}` : ''}`,
      );
      if (att.dataBase64 && (att.isImage || att.mimeType === 'application/pdf')) {
        parts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: att.dataBase64,
          },
        });
      }
    }
    parts.push({ text: `${question}\n\n[VERIFIED USER ATTACHMENTS]\n${attLines.join('\n')}` });
    return parts;
  };

  for (const gModel of candidateModels) {
    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [
      ...priorHist.map((h) => ({
        role: (h.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: h.text.slice(0, 1400) }],
      })),
      { role: 'user', parts: buildInitialGeminiParts() },
    ];

    const isGemini3Pro = gModel.includes('3.1-pro') || gModel === 'gemini-pro-latest';
    const thinkingConfig = (() => {
      if (isGemini3Pro) {
        const level =
          voiceMode || reasoningEffort === 'low'
            ? 'LOW'
            : reasoningEffort === 'high'
              ? 'HIGH'
              : 'MEDIUM';
        return { thinkingLevel: level, includeThoughts: !voiceMode };
      }
      if (voiceMode || reasoningEffort === 'low') {
        return { thinkingBudget: 0 };
      }
      if (reasoningEffort === 'high') {
        return { thinkingBudget: 8192, includeThoughts: true };
      }
      return { thinkingBudget: 2048, includeThoughts: true };
    })();

    let modelFailedEarly = false;

    for (let round = 1; round <= maxRounds + 1; round++) {
      const isFinalForced = round > maxRounds;
      if (round > 1) {
        await emit('status', {
          phase: 'writing',
          label:
            toolCtx.lang === 'nl'
              ? 'De archivaris verwerkt de archiefstukken…'
              : 'Archivist is reviewing the records…',
        });
      }

      const payload: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: voiceMode ? 480 : 1800,
          thinkingConfig,
        },
      };
      if (!isFinalForced) {
        payload.tools = GEMINI_TOOL_DECLARATIONS;
        payload.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
      } else {
        payload.tools = GEMINI_TOOL_DECLARATIONS;
        payload.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
      }

      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: {
            'x-goog-api-key': env.GEMINI_API_KEY,
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
      );

      if (!gRes.ok || !gRes.body) {
        console.error(
          `/api/archivist/chat Gemini (${gModel}) round ${round} error:`,
          gRes.status,
          await gRes.text().catch(() => ''),
        );
        if (round === 1 && state.blocks.length === 0) {
          modelFailedEarly = true;
          break; // try next fallback model
        }
        return null;
      }

      const reader = gRes.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      // Preserve raw model parts verbatim (including `thoughtSignature` for Gemini 2.5/3!)
      const rawModelParts: Array<Record<string, unknown>> = [];
      const functionCalls: Array<{ id?: string; name: string; args: Record<string, unknown> }> = [];
      let roundText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });

        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, '').trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;

          try {
            const chunk = JSON.parse(raw) as {
              candidates?: Array<{
                content?: { parts?: Array<Record<string, unknown>> };
              }>;
            };
            const parts = chunk.candidates?.[0]?.content?.parts || [];
            for (const part of parts) {
              // Stream internal thoughts as `thinking_delta`, while preserving raw part verbatim
              if (part.thought === true && typeof part.text === 'string' && !part.functionCall) {
                rawModelParts.push(part);
                if (part.text) {
                  await emit('thinking_delta', { delta: part.text });
                }
                continue;
              }
              if (typeof part.text === 'string' && part.text.length > 0) {
                roundText += part.text;
                await state.appendTextDelta(part.text);
                // Merge consecutive plain text parts for cleaner replay, preserving any thoughtSignature
                const prev = rawModelParts[rawModelParts.length - 1];
                if (prev && typeof prev.text === 'string' && !prev.functionCall && !part.thoughtSignature && !prev.thoughtSignature) {
                  prev.text = `${prev.text}${part.text}`;
                } else {
                  rawModelParts.push({ ...part });
                }
              } else if (part.functionCall && typeof part.functionCall === 'object') {
                rawModelParts.push(part);
                const fc = part.functionCall as { id?: string; name?: string; args?: Record<string, unknown> };
                if (fc.name) {
                  functionCalls.push({
                    ...(typeof fc.id === 'string' && fc.id ? { id: fc.id } : {}),
                    name: fc.name,
                    args: fc.args && typeof fc.args === 'object' ? fc.args : {},
                  });
                }
              } else if (Object.keys(part).length > 0) {
                rawModelParts.push(part);
              }
            }
          } catch {
            // ignore partial SSE JSON line
          }
        }
      }

      // Detect tool calls by presence of functionCall (NOT finishReason, which can be STOP!)
      if (functionCalls.length === 0 || isFinalForced) {
        if (!roundText.trim()) {
          if (round === 1 && state.blocks.length === 0) {
            modelFailedEarly = true;
            break;
          }
          return null;
        }
        return { providerLabel: formatHumanModelLabel(gModel), modelUsed: gModel };
      }

      // Replay exact model parts verbatim into contents
      contents.push({ role: 'model', parts: rawModelParts });

      await emit('status', {
        phase: 'searching',
        label:
          toolCtx.lang === 'nl'
            ? 'Doorzoekt familiearchief…'
            : 'Searching family archive…',
      });

      // Start UI tool blocks and execute tools in parallel
      const started = await Promise.all(
        functionCalls.map(async (fc) => {
          const { label, query } = getToolRunningLabel(fc.name, fc.args, toolCtx.lang);
          const uiBlock = await state.startTool(fc.name, label, query);
          return { fc, uiBlock, t0: Date.now() };
        }),
      );

      const fnResponseParts = await Promise.all(
        started.map(async ({ fc, uiBlock, t0 }) => {
          const res = await executeGenealogyTool(toolCtx, fc.name, fc.args);
          const durationMs = Date.now() - t0;
          await state.finishTool(uiBlock, getToolDoneLabel(fc.name, fc.args, toolCtx.lang), durationMs, res);
          return {
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { result: res.resultForLlm },
            },
          };
        }),
      );

      contents.push({ role: 'user', parts: fnResponseParts });
    }

    if (!modelFailedEarly) {
      return { providerLabel: formatHumanModelLabel(gModel), modelUsed: gModel };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Public Entrypoint
// ---------------------------------------------------------------------------
export async function runAgenticChat(params: EngineParams): Promise<ChatDonePayload> {
  const {
    env,
    origin,
    viewer,
    filtered,
    body,
    question,
    lang,
    voiceMode,
    conversationId,
    messageId,
    emit,
  } = params;

  const allowed = buildAllowedSets(filtered);
  const sourcesById = new Map<string, ArchiveSource>();
  for (const s of filtered.sources || []) {
    if (s?.id) sourcesById.set(s.id, s);
  }

  let activePersonSummary: string | null = null;
  if (body.activePersonId && allowed.peopleById.has(body.activePersonId)) {
    const ap = allowed.peopleById.get(body.activePersonId)!;
    activePersonSummary = `${ap.displayName} [ID=${ap.id}]`;
  }

  const systemPrompt = buildSystemPrompt(viewer, filtered, lang, voiceMode, activePersonSummary);

  const rawHist = Array.isArray(body.history)
    ? body.history
        .slice(-8)
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
    : [];
  const priorHist =
    rawHist.length > 0 &&
    rawHist[rawHist.length - 1]!.role === 'user' &&
    rawHist[rawHist.length - 1]!.text.trim() === question
      ? rawHist.slice(0, -1)
      : rawHist;

  const verifiedAttachments = await loadVerifiedChatAttachments(env.DB, viewer, body.attachments, env.MEDIA_BUCKET);

  const citationsRegistry = new CitationRegistry();
  const toolCtx: ToolExecutionContext = {
    env,
    origin,
    filtered,
    allowed,
    sourcesById,
    allowedTrees: viewer.allowedTrees,
    isAdmin: viewer.role === 'admin',
    lang,
    activePersonId: body.activePersonId,
    citations: citationsRegistry,
    viewerEmail: viewer.email,
    viewerName: viewer.name,
    viewerRole: viewer.role,
    conversationId,
  };

  const state = new TurnState(emit);
  const maxRounds = voiceMode ? 2 : 6;
  const reasoningEffort = normalizeReasoningEffort(body.reasoningEffort, voiceMode);
  const selection = resolveModelSelection(env, body.model, voiceMode);

  // Immediately emit live status so the UI never appears frozen while awaiting first token
  await emit('status', {
    phase: 'thinking',
    label: lang === 'nl' ? 'De archivaris denkt even na…' : 'Archivist is thinking…',
  });

  let outcome: { providerLabel: string; modelUsed: string } | null = null;
  if (selection?.provider === 'anthropic') {
    outcome = await runAnthropicLoop(
      env,
      selection.modelId,
      reasoningEffort,
      systemPrompt,
      priorHist,
      question,
      verifiedAttachments,
      toolCtx,
      state,
      emit,
      maxRounds,
      voiceMode,
    );
    // Only fall back to Gemini if Anthropic failed BEFORE emitting any partial blocks
    if (!outcome && state.blocks.length === 0 && env.GEMINI_API_KEY) {
      outcome = await runGeminiLoop(
        env,
        voiceMode ? 'gemini-flash-latest' : 'gemini-3.1-pro-preview',
        reasoningEffort,
        systemPrompt,
        priorHist,
        question,
        verifiedAttachments,
        toolCtx,
        state,
        emit,
        maxRounds,
        voiceMode,
      );
    }
  } else if (selection?.provider === 'gemini') {
    outcome = await runGeminiLoop(
      env,
      selection.modelId,
      reasoningEffort,
      systemPrompt,
      priorHist,
      question,
      verifiedAttachments,
      toolCtx,
      state,
      emit,
      maxRounds,
      voiceMode,
    );
  }

  const providerLabel = outcome?.providerLabel || '';
  const { people, artifacts } = state.getSources();
  const citations = citationsRegistry.list();
  if (providerLabel) {
    await emit('sources', { citations, sources: citations, people, artifacts });
  }

  const donePayload: ChatDonePayload = {
    conversationId,
    messageId,
    blocks: state.blocks,
    reply: providerLabel ? state.getConcatenatedReply() : '',
    citations,
    sources: citations,
    people,
    artifacts,
    providerLabel,
    modelUsed: outcome?.modelUsed,
    reasoningEffort,
  };

  return donePayload;
}

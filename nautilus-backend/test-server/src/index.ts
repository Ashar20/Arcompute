import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import OpenAI from 'openai';
import { ethers } from 'ethers';

// Import services
import { EncryptionService } from './services/EncryptionService';
import { WalrusService } from './services/WalrusService';
import { EvmService } from './services/EvmService';
import { ModelService } from './services/ModelService';
import { CircleWalletService } from './services/CircleWalletService';
import { ProcurementService } from './services/ProcurementService';
import { WalrusBrokerService } from './services/WalrusBrokerService';

// Define SessionData interface for fine-tuning
interface SessionData {
  sessionId: string;
  createdAt: string;
  closedAt?: string;
  status: 'active' | 'closed' | 'error' | 'waiting';
  messages: Array<{
    type?: string;
    content: string;
    direction?: 'incoming' | 'outgoing';
    timestamp?: string;
  }>;
  clientCount: number;
  metadata?: Record<string, unknown>;
}

// Import types
import { ModelUploadRequest, BackendWallet, ServerConfig } from './types';

type SessionDirection = 'incoming' | 'outgoing';

interface SessionMessage {
  type?: string;
  content: string;
  direction?: SessionDirection;
  timestamp?: string;
}

interface ConversationMessage {
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp?: string;
}

interface SessionPayload {
  sessionId: string;
  messages?: SessionMessage[];
  conversation?: ConversationMessage[];
  metadata?: Record<string, unknown>;
  status?: string;
  createdAt?: string;
  closedAt?: string;
}

interface RegistryModelMetadata {
  name: string;
  company?: string;
  parameters?: string;
  goodAt?: string;
  needsImprovement?: string;
  [key: string]: unknown;
}

interface RegistryEntry {
  id: string;
  metadata: RegistryModelMetadata;
  [key: string]: unknown;
}

interface SummaryResult {
  summary: string;
  intents: string[];
  entities: string[];
  topics: string[];
  pii: string[];
  language?: string;
  piiRedacted: boolean;
  raw: string;
}

type RecommendedAction = 'ingest' | 'review' | 'skip';

interface ModelEvaluation {
  modelId: string;
  name: string;
  relevanceScore: number;
  reasons: string[];
  matchedSignals?: string[];
  similarityScore?: number;
  recommendedAction: RecommendedAction;
}

interface EvaluationOptions {
  topK?: number;
  redactPII?: boolean;
  useEmbeddings?: boolean;
  prefilterLimit?: number;
  maxConcurrency?: number;
  similarityThreshold?: number;
  reloadRegistry?: boolean;
}

interface EvaluationResponse {
  sessionId: string;
  summary: string;
  summaryMeta: {
    length: number;
    piiRedacted: boolean;
    language?: string;
  };
  evaluations: ModelEvaluation[];
  timestamp: string;
  diagnostics: {
    registrySize: number;
    candidatesConsidered: number;
    evaluatedCount: number;
    prefilterLimit: number;
    similarityApplied: boolean;
    redactionApplied: boolean;
  };
}

interface RegistryEmbeddingCacheEntry {
  vector: number[];
  fingerprint: string;
}

interface CandidateModel {
  entry: RegistryEntry;
  similarity?: number;
}

// Load environment variables
dotenv.config();

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const SUMMARY_MODEL = process.env.OPENAI_SUMMARY_MODEL || 'gpt-4o-mini';
const EVAL_MODEL = process.env.OPENAI_EVAL_MODEL || 'gpt-4o-mini';
const EMBED_MODEL = process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small';
const PREFILTER_LIMIT = Number.isFinite(parseInt(process.env.EVAL_PREFILTER_LIMIT || '', 10))
  ? Math.max(1, parseInt(process.env.EVAL_PREFILTER_LIMIT || '10', 10))
  : 10;
const MAX_CONCURRENCY = Number.isFinite(parseInt(process.env.EVAL_MAX_CONCURRENCY || '', 10))
  ? Math.max(1, parseInt(process.env.EVAL_MAX_CONCURRENCY || '3', 10))
  : 3;
const openaiClient = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

const registryFilePath = path.join(__dirname, '../registry/message.txt');

const loadRegistryEntries = (): RegistryEntry[] => {
  try {
    if (!fs.existsSync(registryFilePath)) {
      console.warn(`Registry file not found at ${registryFilePath}`);
      return [];
    }

    const raw = fs.readFileSync(registryFilePath, 'utf-8');
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed)) {
      return parsed.filter((entry): entry is RegistryEntry => Boolean(entry && entry.id && entry.metadata));
    }

    if (parsed && typeof parsed === 'object') {
      return Object.values(parsed as Record<string, RegistryEntry>).filter(
        (entry) => Boolean(entry && entry.id && entry.metadata)
      );
    }
  } catch (error) {
    console.warn('Failed to load registry entries:', error);
  }

  return [];
};

let registryEntries = loadRegistryEntries();
const registryEmbeddingCache = new Map<string, RegistryEmbeddingCacheEntry>();

const reloadRegistryEntries = (): RegistryEntry[] => {
  registryEntries = loadRegistryEntries();
  registryEmbeddingCache.clear();
  console.log(`Registry reloaded. Entries: ${registryEntries.length}`);
  return registryEntries;
};

const parseRegistryPayload = (payload: unknown): RegistryEntry[] => {
  if (!payload) {
    return [];
  }

  const isValidEntry = (entry: any): entry is RegistryEntry =>
    Boolean(entry && typeof entry.id === 'string' && entry.metadata && typeof entry.metadata === 'object');

  if (Array.isArray(payload)) {
    return payload.filter(isValidEntry);
  }

  if (payload && typeof payload === 'object') {
    return Object.values(payload as Record<string, unknown>).filter(isValidEntry);
  }

  return [];
};

const getRegistrySource = (
  inlineRegistry: unknown,
  reloadRequested?: boolean
): {
  entries: RegistryEntry[];
  cache: Map<string, RegistryEmbeddingCacheEntry>;
  source: 'inline' | 'file';
} => {
  if (inlineRegistry) {
    return {
      entries: parseRegistryPayload(inlineRegistry),
      cache: new Map<string, RegistryEmbeddingCacheEntry>(),
      source: 'inline'
    };
  }

  if (reloadRequested) {
    return {
      entries: reloadRegistryEntries(),
      cache: registryEmbeddingCache,
      source: 'file'
    };
  }

  return {
    entries: registryEntries,
    cache: registryEmbeddingCache,
    source: 'file'
  };
};

const scrubSensitiveContent = (text: string): { text: string; redacted: boolean } => {
  let mutated = text;
  let redacted = false;

  const replacements: Array<{ regex: RegExp; placeholder: string }> = [
    { regex: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, placeholder: '[REDACTED_EMAIL]' },
    { regex: /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, placeholder: '[REDACTED_PHONE]' },
    { regex: /\b(?:\d[ -]*?){13,16}\b/g, placeholder: '[REDACTED_CARD]' },
    { regex: /\b[A-Z]{2,4}\d{6,}\b/g, placeholder: '[REDACTED_ID]' }
  ];

  replacements.forEach(({ regex, placeholder }) => {
    const hasMatch = regex.test(mutated);
    regex.lastIndex = 0;
    if (hasMatch) {
      redacted = true;
      mutated = mutated.replace(regex, placeholder);
    }
  });

  return { text: mutated, redacted };
};

const cosineSimilarity = (a: number[], b: number[]): number => {
  if (!a.length || !b.length || a.length !== b.length) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  if (!normA || !normB) {
    return 0;
  }

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

const buildModelEmbeddingText = (entry: RegistryEntry): string => {
  const metadata = entry.metadata || {};
  const parts = [
    metadata.name,
    metadata.company,
    metadata.parameters,
    metadata.goodAt,
    metadata.needsImprovement,
    JSON.stringify(metadata)
  ]
    .filter((value) => typeof value === 'string' && value.trim().length > 0)
    .join(' | ');

  return `${entry.id} | ${parts}`;
};

const getModelFingerprint = (entry: RegistryEntry): string => {
  return JSON.stringify({ id: entry.id, metadata: entry.metadata });
};

const getModelEmbedding = async (
  entry: RegistryEntry,
  client: OpenAI,
  cache: Map<string, RegistryEmbeddingCacheEntry>
): Promise<number[] | null> => {
  const fingerprint = getModelFingerprint(entry);
  const cached = cache.get(entry.id);

  if (cached && cached.fingerprint === fingerprint) {
    return cached.vector;
  }

  try {
    const text = buildModelEmbeddingText(entry);
    const embedding = await client.embeddings.create({
      model: EMBED_MODEL,
      input: text
    });

    const vector = embedding.data[0]?.embedding || null;

    if (vector) {
      cache.set(entry.id, { vector, fingerprint });
    }

    return vector;
  } catch (error) {
    console.warn(`Failed to compute embedding for model ${entry.id}:`, error);
    return null;
  }
};

const getTextEmbedding = async (text: string, client: OpenAI): Promise<number[] | null> => {
  try {
    const embedding = await client.embeddings.create({
      model: EMBED_MODEL,
      input: text
    });
    return embedding.data[0]?.embedding || null;
  } catch (error) {
    console.warn('Failed to compute summary embedding:', error);
    return null;
  }
};

const selectCandidateModels = async (
  models: RegistryEntry[],
  summaryEmbedding: number[] | null,
  client: OpenAI,
  cache: Map<string, RegistryEmbeddingCacheEntry>,
  options: EvaluationOptions
): Promise<CandidateModel[]> => {
  if (!summaryEmbedding || !options.useEmbeddings) {
    return models.map((entry) => ({ entry }));
  }

  const scored: CandidateModel[] = [];

  for (const entry of models) {
    const embedding = await getModelEmbedding(entry, client, cache);
    if (!embedding) {
      scored.push({ entry });
      continue;
    }

    const similarity = cosineSimilarity(summaryEmbedding, embedding);

    if (
      typeof options.similarityThreshold === 'number' &&
      similarity < options.similarityThreshold
    ) {
      continue;
    }

    scored.push({ entry, similarity });
  }

  scored.sort((a, b) => (b.similarity ?? -1) - (a.similarity ?? -1));
  const limit = options.prefilterLimit || PREFILTER_LIMIT;

  return scored.slice(0, Math.min(limit, scored.length));
};

const runWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> => {
  if (!items.length) {
    return [];
  }

  const concurrency = Math.max(1, Math.min(limit, items.length));
  const results: R[] = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) {
        break;
      }

      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);

  return results;
};

const ensureStringArray = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === 'string') {
          return entry.trim();
        }
        if (typeof entry === 'number' && Number.isFinite(entry)) {
          return entry.toString();
        }
        if (entry === null || entry === undefined) {
          return '';
        }
        try {
          return JSON.stringify(entry);
        } catch {
          return '';
        }
      })
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  if (typeof value === 'string') {
    return value.trim() ? [value.trim()] : [];
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return [value.toString()];
  }

  return [];
};

const normalizeEvaluationOptions = (options?: Partial<EvaluationOptions>): EvaluationOptions => {
  const normalized: EvaluationOptions = {
    useEmbeddings: options?.useEmbeddings !== false,
    redactPII: Boolean(options?.redactPII),
    prefilterLimit: PREFILTER_LIMIT,
    maxConcurrency: MAX_CONCURRENCY
  };

  if (!options) {
    return normalized;
  }

  if (typeof options.topK === 'number' && Number.isFinite(options.topK) && options.topK > 0) {
    normalized.topK = Math.floor(options.topK);
  }

  if (typeof options.prefilterLimit === 'number' && Number.isFinite(options.prefilterLimit) && options.prefilterLimit > 0) {
    normalized.prefilterLimit = Math.floor(options.prefilterLimit);
  }

  if (
    typeof options.maxConcurrency === 'number' &&
    Number.isFinite(options.maxConcurrency) &&
    options.maxConcurrency > 0
  ) {
    normalized.maxConcurrency = Math.floor(options.maxConcurrency);
  }

  if (typeof options.similarityThreshold === 'number' && Number.isFinite(options.similarityThreshold)) {
    const threshold = Math.max(-1, Math.min(1, options.similarityThreshold));
    normalized.similarityThreshold = threshold;
  }

  if (options.reloadRegistry) {
    normalized.reloadRegistry = true;
  }

  return normalized;
};

const buildSessionTranscript = (session: SessionPayload): string => {
  const lines: string[] = [];

  if (Array.isArray(session.messages)) {
    session.messages.forEach((message, index) => {
      if (!message || typeof message.content !== 'string') {
        return;
      }

      let speaker = `message-${index}`;
      if (message.type === 'system') {
        speaker = 'system';
      } else if (message.direction === 'incoming') {
        speaker = 'user';
      } else if (message.direction === 'outgoing') {
        speaker = 'assistant';
      }

      lines.push(`${speaker}: ${message.content}`);
    });
  }

  if (Array.isArray(session.conversation)) {
    session.conversation.forEach((message) => {
      if (!message || typeof message.text !== 'string') {
        return;
      }

      lines.push(`${message.role}: ${message.text}`);
    });
  }

  if (!lines.length && session.metadata) {
    lines.push(`metadata: ${JSON.stringify(session.metadata)}`);
  }

  return lines.join('\n');
};

const clampScore = (score: number): number => {
  if (!Number.isFinite(score)) {
    return 0;
  }

  if (score < 0) {
    return 0;
  }

  if (score > 100) {
    return 100;
  }

  return Math.round(score);
};

const deriveRecommendedAction = (score: number): RecommendedAction => {
  if (score >= 75) {
    return 'ingest';
  }

  if (score >= 40) {
    return 'review';
  }

  return 'skip';
};

const toSessionPayload = (input: unknown): SessionPayload => {
  if (!input || typeof input !== 'object') {
    throw new Error('session payload must be an object');
  }

  const raw = input as Record<string, unknown>;
  const sessionId = raw.sessionId;

  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new Error('sessionId is required');
  }

  const session: SessionPayload = {
    sessionId,
    metadata:
      raw.metadata && typeof raw.metadata === 'object' ? (raw.metadata as Record<string, unknown>) : undefined,
    status: typeof raw.status === 'string' ? raw.status : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    closedAt: typeof raw.closedAt === 'string' ? raw.closedAt : undefined
  };

  if (Array.isArray(raw.messages)) {
    session.messages = raw.messages
      .filter((message): message is SessionMessage => Boolean(message && typeof message.content === 'string'))
      .map((message) => ({
        content: message.content,
        direction: message.direction,
        type: message.type,
        timestamp: message.timestamp
      }));
  }

  if (Array.isArray(raw.conversation)) {
    session.conversation = raw.conversation
      .filter(
        (message): message is ConversationMessage =>
          Boolean(message && typeof message.text === 'string' && typeof message.role === 'string')
      )
      .map((message) => ({
        role: message.role as ConversationMessage['role'],
        text: message.text,
        timestamp: message.timestamp
      }));
  }

  return session;
};

const summarizeSession = async (
  session: SessionPayload,
  client: OpenAI,
  options?: EvaluationOptions
): Promise<SummaryResult> => {
  const transcript = buildSessionTranscript(session);

  if (!transcript.trim()) {
    throw new Error('Session contains no conversation messages to summarize');
  }

  const { text: sanitizedTranscript, redacted } = options?.redactPII
    ? scrubSensitiveContent(transcript)
    : { text: transcript, redacted: false };

  const trimmedTranscript =
    sanitizedTranscript.length > 8000 ? sanitizedTranscript.slice(-8000) : sanitizedTranscript;

  const completion = await client.chat.completions.create({
    model: SUMMARY_MODEL,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'You are a concise summarizer that only outputs JSON with keys: summary, intents, entities, topics, pii, language.'
      },
      {
        role: 'user',
        content: `Summarize the following session transcript in no more than 3 sentences and return JSON.\nTranscript:\n${trimmedTranscript}`
      }
    ]
  });

  const content = completion.choices[0]?.message?.content;

  if (!content) {
    throw new Error('OpenAI did not return a summary response');
  }

  let parsed: {
    summary?: string;
    intents?: unknown;
    entities?: unknown;
    topics?: unknown;
    pii?: unknown;
    language?: string;
  };

  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Failed to parse summary response from OpenAI');
  }

  if (!parsed.summary) {
    throw new Error('Summary text missing in OpenAI response');
  }

  return {
    summary: parsed.summary,
    intents: ensureStringArray(parsed.intents),
    entities: ensureStringArray(parsed.entities),
    topics: ensureStringArray(parsed.topics),
    pii: ensureStringArray(parsed.pii),
    language: typeof parsed.language === 'string' ? parsed.language : undefined,
    piiRedacted: redacted,
    raw: content
  };
};

const evaluateSessionAgainstRegistry = async (
  session: SessionPayload,
  summary: SummaryResult,
  models: RegistryEntry[],
  client: OpenAI,
  options: EvaluationOptions,
  embeddingCache: Map<string, RegistryEmbeddingCacheEntry>
): Promise<EvaluationResponse> => {
  if (!models.length) {
    return {
      sessionId: session.sessionId,
      summary: summary.summary,
      summaryMeta: {
        length: summary.summary.length,
        piiRedacted: summary.piiRedacted,
        language: summary.language
      },
      evaluations: [],
      timestamp: new Date().toISOString(),
      diagnostics: {
        registrySize: 0,
        candidatesConsidered: 0,
        evaluatedCount: 0,
        prefilterLimit: options.prefilterLimit || PREFILTER_LIMIT,
        similarityApplied: false,
        redactionApplied: summary.piiRedacted
      }
    };
  }

  const structuredInsights = {
    intents: summary.intents,
    entities: summary.entities,
    topics: summary.topics,
    pii: summary.pii
  };

  let summaryEmbedding: number[] | null = null;
  let similarityApplied = false;

  if (options.useEmbeddings) {
    summaryEmbedding = await getTextEmbedding(summary.summary, client);
    similarityApplied = Boolean(summaryEmbedding && summaryEmbedding.length);
  }

  let candidateModels: CandidateModel[];

  if (similarityApplied && summaryEmbedding) {
    candidateModels = await selectCandidateModels(
      models,
      summaryEmbedding,
      client,
      embeddingCache,
      options
    );
  } else {
    candidateModels = models.map((entry) => ({ entry }));
  }

  if (!candidateModels.length) {
    candidateModels = models.map((entry) => ({ entry }));
    similarityApplied = false;
  }

  const concurrency = options.maxConcurrency || MAX_CONCURRENCY;

  const evaluationsList = await runWithConcurrency<CandidateModel, ModelEvaluation>(
    candidateModels,
    concurrency,
    async (candidate) => {
      const model = candidate.entry;
      const metadataSnippet = model.metadata || {};

      try {
        const completion = await client.chat.completions.create({
          model: EVAL_MODEL,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You evaluate if a session should be ingested to improve a model. Reply with JSON: { "score": 0-100, "reasons": string[], "matchedSignals": string[] }.'
            },
            {
              role: 'user',
              content: `Session summary: ${summary.summary}\nStructured insights: ${JSON.stringify(
                structuredInsights
              )}\nModel metadata: ${JSON.stringify(metadataSnippet)}\nConsider whether this session helps the model's needs or gaps.`
            }
          ]
        });

        const payload = completion.choices[0]?.message?.content;

        if (!payload) {
          throw new Error('Model evaluation response missing content');
        }

        const parsed = JSON.parse(payload) as {
          score?: number;
          reasons?: unknown;
          matchedSignals?: unknown;
          matchedTags?: unknown;
        };

        const normalizedScore = clampScore(
          typeof parsed.score === 'number' ? parsed.score : Number(parsed.score ?? 0)
        );

        const reasons = ensureStringArray(parsed.reasons);
        const matchedSignals = ensureStringArray(parsed.matchedSignals ?? parsed.matchedTags);

        return {
          modelId: model.id,
          name: metadataSnippet.name || model.id,
          relevanceScore: normalizedScore,
          reasons: reasons.length ? reasons : ['LLM did not supply reasons'],
          matchedSignals: matchedSignals.length ? matchedSignals : undefined,
          similarityScore: typeof candidate.similarity === 'number' ? candidate.similarity : undefined,
          recommendedAction: deriveRecommendedAction(normalizedScore)
        } as ModelEvaluation;
      } catch (error) {
        console.error(`Failed to evaluate model ${model.id}:`, error);
        return {
          modelId: model.id,
          name: metadataSnippet.name || model.id,
          relevanceScore: 0,
          reasons: ['Evaluation failed. Please retry.'],
          similarityScore: typeof candidate.similarity === 'number' ? candidate.similarity : undefined,
          recommendedAction: 'review'
        } as ModelEvaluation;
      }
    }
  );

  const evaluations = evaluationsList.sort((a, b) => b.relevanceScore - a.relevanceScore);

  const trimmedEvaluations =
    options.topK && options.topK > 0
      ? evaluations.slice(0, Math.min(options.topK, evaluations.length))
      : evaluations;

  return {
    sessionId: session.sessionId,
    summary: summary.summary,
    summaryMeta: {
      length: summary.summary.length,
      piiRedacted: summary.piiRedacted,
      language: summary.language
    },
    evaluations: trimmedEvaluations,
    timestamp: new Date().toISOString(),
    diagnostics: {
      registrySize: models.length,
      candidatesConsidered: candidateModels.length,
      evaluatedCount: trimmedEvaluations.length,
      prefilterLimit: options.prefilterLimit || PREFILTER_LIMIT,
      similarityApplied,
      redactionApplied: summary.piiRedacted
    }
  };
};

// Container management utilities
interface ContainerInfo {
  modelId: string;
  containerName: string;
  port: number;
  createdAt: string;
}

const CONTAINER_REGISTRY_FILE = './container-registry.json';

async function loadContainerRegistry(): Promise<ContainerInfo[]> {
  try {
    const fsPromises = require('fs').promises;
    const data = await fsPromises.readFile(CONTAINER_REGISTRY_FILE, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    return [];
  }
}

async function saveContainerRegistry(containers: ContainerInfo[]): Promise<void> {
  const fsPromises = require('fs').promises;
  await fsPromises.writeFile(CONTAINER_REGISTRY_FILE, JSON.stringify(containers, null, 2));
}

async function getNextAvailablePort(): Promise<number> {
  const containers = await loadContainerRegistry();
  const usedPorts = new Set(containers.map(c => c.port));

  let port = 8000;
  while (usedPorts.has(port)) {
    port++;
  }
  return port;
}

async function addContainer(modelId: string, containerName: string, port: number): Promise<void> {
  const containers = await loadContainerRegistry();
  const containerInfo: ContainerInfo = {
    modelId,
    containerName,
    port,
    createdAt: new Date().toISOString()
  };

  const filteredContainers = containers.filter(c => c.modelId !== modelId);
  filteredContainers.push(containerInfo);

  await saveContainerRegistry(filteredContainers);
}

async function removeContainer(modelId: string): Promise<void> {
  const containers = await loadContainerRegistry();
  const filteredContainers = containers.filter(c => c.modelId !== modelId);
  await saveContainerRegistry(filteredContainers);
}

async function getAllContainers(): Promise<ContainerInfo[]> {
  return await loadContainerRegistry();
}

// Helper function to decrypt session data using EncryptionService
async function decryptSessionData(
  blobId: string,
  encryptionService: EncryptionService
): Promise<SessionData> {
  // Retrieve blob from Walrus
  const aggregatorUrl = process.env.WALRUS_AGGREGATOR_URL || 'https://walrus-aggregator-testnet.cetus.zone';
  const response = await fetch(`${aggregatorUrl}/v1/blobs/${blobId}`);
  if (!response.ok) {
    throw new Error(`Failed to retrieve blob ${blobId} from Walrus: ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const blobData = Buffer.from(arrayBuffer);
  const storedData = JSON.parse(blobData.toString('utf-8'));

  // Decrypt using EncryptionService
  const decryptedJson = encryptionService.decrypt(
    storedData.encryptedData,
    storedData.encryptionKey,
    storedData.iv,
    storedData.authTag
  );

  return JSON.parse(decryptedJson) as SessionData;
}

// Helper function to transform session data to fine-tuning format
function transformSessionToFineTuneFormat(sessionData: SessionData): Array<{text: string}> {
  const messages = sessionData.messages || [];

  const validMessages = messages.filter(m => m.type === 'message');

  const pairs = [];

  for (let i = 0; i < validMessages.length; i += 2) {
    const userMsg = validMessages[i];
    const assistantMsg = validMessages[i + 1];

    if (userMsg && assistantMsg) {
      pairs.push({
        text: `User: ${userMsg.content}\nAssistant: ${assistantMsg.content}\n`
      });
    }
  }

  return pairs;
}

// Helper function to get deployment port from container registry
function getDeploymentPort(modelId: string): number | null {
  const registryPath = path.join(__dirname, '../container-registry.json');
  if (!fs.existsSync(registryPath)) {
    return null;
  }

  try {
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf-8'));
    const container = registry.find((c: ContainerInfo) => c.modelId === modelId);
    return container ? container.port : null;
  } catch (error) {
    console.error('Failed to read container registry:', error);
    return null;
  }
}

async function main() {
  try {
    // Load configuration
    const config: ServerConfig = {
      port: parseInt(process.env.PORT || '3001', 10),
      evmRpcUrl: process.env.EVM_RPC_URL || 'http://127.0.0.1:8545',
      registryAddress: process.env.REGISTRY_ADDRESS || ethers.ZeroAddress,
      accessControlAddress: process.env.ACCESS_CONTROL_ADDRESS || ethers.ZeroAddress,
      finetuneProofRegistryAddress: process.env.FINETUNE_PROOF_REGISTRY_ADDRESS || ethers.ZeroAddress,
      walrusPublisherUrl: process.env.WALRUS_PUBLISHER_URL || 'http://walrus-publisher-testnet.cetus.zone:9001',
      walrusAggregatorUrl: process.env.WALRUS_AGGREGATOR_URL || 'https://walrus-aggregator-testnet.cetus.zone',
      walrusEpochs: parseInt(process.env.WALRUS_EPOCHS || '5', 10),
    };

    // Load backend wallet
    const walletPath = path.join(__dirname, '../wallets/backend.json');
    if (!fs.existsSync(walletPath)) {
      throw new Error('Backend wallet not found. Run "npm run generate-wallet" first.');
    }

    const backendWallet: BackendWallet = JSON.parse(fs.readFileSync(walletPath, 'utf-8'));

    // Initialize ethers.js provider and wallet
    const provider = new ethers.JsonRpcProvider(config.evmRpcUrl);
    const signer = new ethers.Wallet(backendWallet.privateKey, provider);

    // Initialize services
    const encryptionService = new EncryptionService();

    const walrusService = new WalrusService({
      publisherUrl: config.walrusPublisherUrl,
      aggregatorUrl: config.walrusAggregatorUrl,
      epochs: config.walrusEpochs,
    });

    const evmService = new EvmService(
      provider,
      signer,
      config.registryAddress,
      config.accessControlAddress,
      config.finetuneProofRegistryAddress
    );

    const modelService = new ModelService(
      encryptionService,
      walrusService,
      evmService,
      backendWallet
    );

    const circleWalletService = process.env.CIRCLE_API_KEY && process.env.CIRCLE_ENTITY_SECRET
      ? new CircleWalletService(process.env.CIRCLE_API_KEY, process.env.CIRCLE_ENTITY_SECRET)
      : null;
    const procurementService = circleWalletService && process.env.ARCOMPUTE_TREASURY_ADDRESS
      ? new ProcurementService(
          circleWalletService,
          process.env.ARC_USDC_ADDRESS || '0x3600000000000000000000000000000000000000',
          process.env.ARCOMPUTE_TREASURY_ADDRESS
        )
      : null;
    const walrusBrokerService = circleWalletService && process.env.ARCOMPUTE_TREASURY_ADDRESS
      ? new WalrusBrokerService(
          provider,
          signer,
          circleWalletService,
          walrusService,
          process.env.ARCOMPUTE_TREASURY_ADDRESS,
          process.env.WALRUS_RECEIPTS_FILE || path.join(process.cwd(), 'walrus-receipts.json')
        )
      : null;

    // Initialize Express app
    const app = express();

    // Middleware
    app.use(helmet());
    app.use(cors());
    app.use(express.json({ limit: '50mb' }));
    app.use(express.urlencoded({ extended: true, limit: '50mb' }));

    // Health check endpoint
    app.get('/health', (req, res) => {
      res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        services: {
          encryption: encryptionService.isConfigured(),
          walrus: true,
          evm: true,
          arc: config.evmRpcUrl.includes('arc.network'),
          circleWallets: Boolean(circleWalletService),
          procurementTreasury: Boolean(procurementService),
          walrusBroker: Boolean(walrusBrokerService),
        }
      });
    });

    app.post('/api/treasury/wallets', async (req, res) => {
      try {
        if (!circleWalletService) return res.status(503).json({ error: 'Circle Wallets is not configured' });
        const result = await circleWalletService.createAgentWallet(req.body.name || 'Arcompute Agent');
        res.status(201).json(result);
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Wallet creation failed' });
      }
    });

    app.post('/api/treasury/procurements', async (req, res) => {
      try {
        if (!procurementService) return res.status(503).json({ error: 'Arcompute Treasury is not configured' });
        const { walletId, provider, amountUsdc, requestHash, deadline } = req.body;
        if (!walletId || !provider || !amountUsdc || !ethers.isHexString(requestHash, 32) || !deadline) {
          return res.status(400).json({ error: 'walletId provider amountUsdc requestHash and deadline are required' });
        }
        res.status(202).json(await procurementService.fund({ walletId, provider, amountUsdc, requestHash, deadline }));
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Procurement funding failed' });
      }
    });

    app.post('/api/treasury/procurements/:id/settle', async (req, res) => {
      try {
        if (!procurementService || !walrusBrokerService) {
          return res.status(503).json({ error: 'Arcompute Treasury or Walrus Broker is not configured' });
        }
        const receipt = await walrusBrokerService.verifyDelivery(req.params.id);
        const settlement = await procurementService.settle(req.body.walletId, req.params.id);
        res.status(202).json({ receipt, settlement });
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Settlement failed' });
      }
    });

    app.post('/api/walrus/procurements/:id/deliver', async (req, res) => {
      try {
        if (!walrusBrokerService) return res.status(503).json({ error: 'Walrus Broker is not configured' });
        const { providerWalletId, payload, resultProofHash } = req.body;
        if (!providerWalletId || !payload || !resultProofHash) {
          return res.status(400).json({ error: 'providerWalletId payload and resultProofHash are required' });
        }
        const receipt = await walrusBrokerService.storeFundedDelivery({
          procurementId: req.params.id,
          providerWalletId,
          payload,
          resultProofHash,
        });
        res.status(202).json(receipt);
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Walrus delivery failed' });
      }
    });

    app.get('/api/walrus/procurements/:id/receipt', (req, res) => {
      if (!walrusBrokerService) return res.status(503).json({ error: 'Walrus Broker is not configured' });
      const receipt = walrusBrokerService.getReceipt(req.params.id);
      if (!receipt) return res.status(404).json({ error: 'Receipt not found' });
      res.json(receipt);
    });

    app.post('/api/treasury/procurements/:id/refund', async (req, res) => {
      try {
        if (!procurementService) return res.status(503).json({ error: 'Arcompute Treasury is not configured' });
        res.status(202).json(await procurementService.refund(req.body.walletId, req.params.id));
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Refund failed' });
      }
    });

    // GET /miner - Return server public address
    app.get('/miner', (req, res) => {
      try {
        const serverAddress = modelService.getServerAddress();
        res.json({
          serverAddress,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error('Error in /miner endpoint:', error);
        res.status(500).json({ error: 'Internal server error' });
      }
    });

    // GET /models - Get all models (metadata only)
    app.get('/models', async (req, res) => {
      try {
        const models = await modelService.getModels();
        res.json({
          models,
          count: models.length,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error('Error in /models endpoint:', error);
        res.status(500).json({ error: 'Failed to retrieve models' });
      }
    });

    // GET /models/:id - Get model metadata by ID
    app.get('/models/:id', async (req, res) => {
      try {
        const { id } = req.params;
        const model = await modelService.getModelById(id);

        if (!model) {
          return res.status(404).json({ error: 'Model not found' });
        }

        res.json({
          model,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id} endpoint:`, error);
        res.status(500).json({ error: 'Failed to retrieve model' });
      }
    });

    // GET /models/:id/training-data - Get training data count and hashes
    app.get('/models/:id/training-data', async (req, res) => {
      try {
        const { id } = req.params;
        const model = await modelService.getModelById(id);

        if (!model) {
          return res.status(404).json({ error: 'Model not found' });
        }

        const trainingData = model.trainingData || [];
        const count = trainingData.length;

        res.json({
          count,
          trainingData,
          modelId: id,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/training-data endpoint:`, error);
        res.status(500).json({ error: 'Failed to retrieve training data' });
      }
    });

    // GET /models/:id/deployment - Get deployment info for a model
    app.get('/models/:id/deployment', async (req, res) => {
      try {
        const { id } = req.params;

        if (!id) {
          return res.status(400).json({ error: 'Model ID is required' });
        }

        const model = await modelService.getModelById(id);
        if (!model) {
          return res.status(404).json({ error: 'Model not found' });
        }

        const registry = await loadContainerRegistry();
        const container = registry.find((c: ContainerInfo) => c.modelId === id);

        if (!container) {
          return res.status(404).json({ error: 'Model not deployed' });
        }

        res.json({
          modelId: id,
          port: container.port,
          containerName: container.containerName,
          status: 'running',
          createdAt: container.createdAt,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/deployment endpoint:`, error);
        res.status(500).json({ error: 'Failed to retrieve deployment info' });
      }
    });

    // GET /models/:id/dockerfile - Get decrypted dockerfile (requires authorization)
    app.get('/models/:id/dockerfile', async (req, res) => {
      try {
        const { id } = req.params;
        const { requester } = req.query;

        if (!requester || typeof requester !== 'string') {
          return res.status(400).json({ error: 'requester address required' });
        }

        const dockerfile = await modelService.getModelDockerfile(id, requester);

        res.json({
          dockerfile,
          modelId: id,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/dockerfile endpoint:`, error);
        res.status(500).json({ error: 'Failed to retrieve dockerfile' });
      }
    });

    // GET /models/:id/encrypted - Get encrypted dockerfile data (for client-side decryption)
    app.get('/models/:id/encrypted', async (req, res) => {
      try {
        const { id } = req.params;
        const { requester } = req.query;

        if (!requester || typeof requester !== 'string') {
          return res.status(400).json({ error: 'requester address required' });
        }

        const encryptedData = await modelService.getEncryptedModelData(id, requester);

        res.json({
          encryptedData,
          modelId: id,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/encrypted endpoint:`, error);
        res.status(500).json({ error: 'Failed to retrieve encrypted dockerfile data' });
      }
    });

    // GET /test-decrypt/:id - Test decryption endpoint
    app.get('/test-decrypt/:id', async (req, res) => {
      try {
        const { id } = req.params;
        const { requester } = req.query;

        if (!requester || typeof requester !== 'string') {
          return res.status(400).json({ error: 'requester address required' });
        }

        const dockerfile = await modelService.getModelDockerfile(id, requester);

        res.json({
          dockerfile,
          modelId: id,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in test-decrypt endpoint:`, error);
        res.status(500).json({ error: `Decryption failed: ${error instanceof Error ? error.message : String(error)}` });
      }
    });

    // POST /models - Upload and register a new model (JSON)
    app.post('/models', async (req, res) => {
      try {
        const { metadata, uploaderAddress } = req.body;

        if (!metadata || !uploaderAddress) {
          return res.status(400).json({ error: 'metadata and uploaderAddress required' });
        }

        let dockerfileContent: string;

        if (req.file) {
          dockerfileContent = req.file.buffer.toString('base64');
        } else if (req.body.dockerfile) {
          dockerfileContent = req.body.dockerfile;
        } else {
          return res.status(400).json({ error: 'dockerfile required (upload file or provide base64 string)' });
        }

        const uploadRequest: ModelUploadRequest = {
          dockerfile: dockerfileContent,
          metadata: metadata,
          uploaderAddress
        };

        const modelResponse = await modelService.uploadModel(uploadRequest);

        res.status(201).json({
          success: true,
          model: modelResponse,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error('Error in /models POST endpoint:', error);
        res.status(500).json({ error: 'Failed to upload model' });
      }
    });

    // PUT /models/:id/allowlist - Update allowlist for a model
    app.put('/models/:id/allowlist', async (req, res) => {
      try {
        const { id } = req.params;
        const { serverAddresses } = req.body;

        if (!Array.isArray(serverAddresses)) {
          return res.status(400).json({ error: 'serverAddresses must be an array' });
        }

        await modelService.updateAllowlist(id, serverAddresses);

        res.json({
          success: true,
          modelId: id,
          allowlist: serverAddresses,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/allowlist endpoint:`, error);
        res.status(500).json({ error: 'Failed to update allowlist' });
      }
    });

    // PUT /models/:id/training-data - Add session hash to model's training data
    app.put('/models/:id/training-data', async (req, res) => {
      try {
        const { id } = req.params;
        const { sessionHash } = req.body;

        if (!sessionHash || typeof sessionHash !== 'string') {
          return res.status(400).json({ error: 'sessionHash is required and must be a string' });
        }

        await modelService.addTrainingData(id, sessionHash);

        res.json({
          success: true,
          modelId: id,
          sessionHash,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/training-data endpoint:`, error);
        res.status(500).json({ error: 'Failed to add training data' });
      }
    });

    // POST /models/:id/deploy - Deploy a model docker container
    app.post('/models/:id/deploy', async (req, res) => {
      try {
        const { id } = req.params;
        const { requester } = req.body;

        if (!id || id === 'undefined') {
          return res.status(400).json({ error: 'Invalid model ID' });
        }

        if (!requester || typeof requester !== 'string') {
          return res.status(400).json({ error: 'requester address required' });
        }

        const dockerfileContent = await modelService.getModelDockerfile(id, requester);

        if (!dockerfileContent) {
          return res.status(404).json({ error: 'Dockerfile not found or access denied' });
        }

        const modelDir = `/tmp/arcompute-model-${id}`;
        const dockerfilePath = `${modelDir}/Dockerfile`;

        await new Promise<void>((resolve, reject) => {
          const { exec } = require('child_process');
          exec(`mkdir -p ${modelDir}`, (error: any) => {
            if (error) reject(error);
            else resolve();
          });
        });

        const fsPromises = require('fs').promises;
        await fsPromises.writeFile(dockerfilePath, dockerfileContent);

        const containerName = `arcompute-model-${id}`;
        const imageName = `arcompute-model-${id}:latest`;

        await new Promise<void>((resolve, reject) => {
          const { exec } = require('child_process');
          exec(`cd ${modelDir} && docker build -t ${imageName} .`, (error: any, stdout: string, stderr: string) => {
            if (error) {
              console.error('Docker build failed:', stderr);
              reject(new Error(`Docker build failed: ${stderr}`));
            } else {
              console.log('Docker build successful:', stdout);
              resolve();
            }
          });
        });

        const port = await getNextAvailablePort();

        await new Promise<void>((resolve) => {
          const { exec } = require('child_process');
          exec(`docker stop ${containerName} && docker rm ${containerName}`, () => {
            resolve();
          });
        });

        await new Promise<void>((resolve, reject) => {
          const { exec } = require('child_process');
          exec(`docker run -d --name ${containerName} -p ${port}:8000 ${imageName}`, (error: any, stdout: string, stderr: string) => {
            if (error) {
              console.error('Docker run failed:', stderr);
              reject(new Error(`Docker run failed: ${stderr}`));
            } else {
              console.log('Docker container started:', stdout.trim());
              resolve();
            }
          });
        });

        await addContainer(id, containerName, port);

        res.json({
          success: true,
          modelId: id,
          containerName,
          port,
          message: 'Model deployed successfully',
          timestamp: new Date().toISOString()
        });

      } catch (error) {
        console.error(`Error in /models/${req.params.id}/deploy endpoint:`, error);
        res.status(500).json({ error: `Failed to deploy model: ${error instanceof Error ? error.message : String(error)}` });
      }
    });

    // POST /containers/stop-all - Stop all running containers
    app.post('/containers/stop-all', async (req, res) => {
      try {
        const containers = await getAllContainers();

        if (containers.length === 0) {
          return res.json({
            success: true,
            message: 'No containers to stop',
            stoppedContainers: [],
            timestamp: new Date().toISOString()
          });
        }

        const stoppedContainers: string[] = [];

        for (const container of containers) {
          try {
            await new Promise<void>((resolve) => {
              const { exec } = require('child_process');
              exec(`docker stop ${container.containerName} && docker rm ${container.containerName}`, (error: any) => {
                if (!error) {
                  stoppedContainers.push(container.containerName);
                } else {
                  console.warn(`Failed to stop container ${container.containerName}:`, error.message);
                }
                resolve();
              });
            });
          } catch (error) {
            console.warn(`Error stopping container ${container.containerName}:`, error);
          }
        }

        await saveContainerRegistry([]);

        res.json({
          success: true,
          message: `Stopped ${stoppedContainers.length} containers`,
          stoppedContainers,
          totalContainers: containers.length,
          timestamp: new Date().toISOString()
        });

      } catch (error) {
        console.error('Error in /containers/stop-all endpoint:', error);
        res.status(500).json({ error: 'Failed to stop containers' });
      }
    });

    // POST /fine-tune - Fine-tune a deployed model
    app.post('/fine-tune', async (req, res) => {
      try {
        const { modelId } = req.body;

        if (!modelId) {
          return res.status(400).json({ error: 'modelId is required' });
        }

        const model = await modelService.getModelById(modelId);
        if (!model) {
          return res.status(404).json({ error: 'Model not found' });
        }

        const trainingDataHashes = model.trainingData || [];
        if (!trainingDataHashes.length) {
          return res.status(400).json({ error: 'No training data available for this model' });
        }

        // Decrypt and transform all training sessions
        const fineTuneData = [];
        for (const blobId of trainingDataHashes) {
          try {
            const sessionData = await decryptSessionData(blobId, encryptionService);
            const transformed = transformSessionToFineTuneFormat(sessionData);
            fineTuneData.push(...transformed);
          } catch (error) {
            console.error(`Failed to decrypt session ${blobId}:`, error);
          }
        }

        if (!fineTuneData.length) {
          return res.status(400).json({ error: 'Failed to decrypt any training data' });
        }

        // Get deployment port
        const port = getDeploymentPort(modelId);
        if (!port) {
          return res.status(400).json({ error: 'Model is not deployed' });
        }

        // Call Docker model fine-tune endpoint
        const dockerResponse = await fetch(`http://localhost:${port}/fine-tune`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ data: fineTuneData }),
        });

        if (!dockerResponse.ok) {
          const responseText = await dockerResponse.text();
          throw new Error(`Docker model returned ${dockerResponse.status}: ${responseText}`);
        }

        const result = await dockerResponse.json();

        // NOTE: Proof generation via Nautilus has been removed.
        // On-chain proof storage will be added via Chainlink CRE later.

        res.json({
          success: true,
          modelId,
          trainingDataCount: fineTuneData.length,
          result,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error('Error in /fine-tune endpoint:', error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        res.status(500).json({ error: `Failed to fine-tune model: ${errorMessage}` });
      }
    });

    // GET /models/:id/proofs - Get fine-tuning proofs for a model
    app.get('/models/:id/proofs', async (req, res) => {
      try {
        const { id } = req.params;

        if (!id) {
          return res.status(400).json({ error: 'Model ID is required' });
        }

        const proofs = await evmService.getFineTuneProofs(id);

        res.json({
          modelId: id,
          proofs,
          count: proofs.length,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error(`Error in /models/${req.params.id}/proofs endpoint:`, error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        res.status(500).json({ error: `Failed to retrieve proofs: ${errorMessage}` });
      }
    });

    app.post('/api/evaluate-session', async (req, res) => {
      if (!openaiClient) {
        return res.status(503).json({ error: 'OpenAI API key is not configured on the server' });
      }

      try {
        const { session, options, registry, reloadRegistry } = req.body || {};

        if (!session) {
          return res.status(400).json({ error: 'session payload is required' });
        }

        const normalizedSession = toSessionPayload(session);

        if (
          (!normalizedSession.messages || !normalizedSession.messages.length) &&
          (!normalizedSession.conversation || !normalizedSession.conversation.length)
        ) {
          return res.status(400).json({ error: 'session must include messages or conversation entries' });
        }

        const normalizedOptions = normalizeEvaluationOptions({
          ...options,
          reloadRegistry: Boolean(reloadRegistry) || options?.reloadRegistry
        });

        const registryContext = getRegistrySource(registry, normalizedOptions.reloadRegistry);

        if (!registryContext.entries.length) {
          return res.status(400).json({ error: 'No registry entries available for evaluation' });
        }

        const summary = await summarizeSession(normalizedSession, openaiClient, normalizedOptions);
        const evaluation = await evaluateSessionAgainstRegistry(
          normalizedSession,
          summary,
          registryContext.entries,
          openaiClient,
          normalizedOptions,
          registryContext.cache
        );

        res.json(evaluation);
      } catch (error) {
        console.error('Error in /api/evaluate-session endpoint:', error);
        const message = error instanceof Error ? error.message : 'Failed to evaluate session';
        const statusCode = message.toLowerCase().includes('session') ? 400 : 500;
        res.status(statusCode).json({ error: message });
      }
    });

    // Start server
    app.listen(config.port, () => {
      console.log(`Server running on port ${config.port}`);
    });

  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

main();

import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// --- SRS (間隔反復) 期限到来判定ヘルパー ---
function isWeaknessDueSrs(nextReviewAt: string | null | undefined, now = new Date()): boolean {
  if (!nextReviewAt) return true;
  const dueTime = new Date(nextReviewAt).getTime();
  if (Number.isNaN(dueTime)) return true;
  const endOfTodayJst = new Date(now);
  endOfTodayJst.setUTCHours(14, 59, 59, 999); // JST 23:59:59
  return dueTime <= endOfTodayJst.getTime();
}


dotenv.config({ path: '.env.local' });

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const SKIP_AI = args.has('--skip-ai');
const AI_PROVIDER_ARG = [...args].find((a) => a.startsWith('--provider='))?.split('=')[1]?.trim().toLowerCase();
const AI_PROVIDER = (AI_PROVIDER_ARG || process.env.AI_PROVIDER || 'lmstudio').trim().toLowerCase();

interface StudyPlan {
  planName: string;
  targetDate: string;
  targets: {
    tantouPastExamAttempts: number;
    tantoIchimonAnswered: number;
    ichimonMastered: number;
    problemsStarted: number;
    problemsSubmitted: number;
    ronshoCards: number;
    ankiCards: number;
  };
  weaknessMasteryThreshold: number;
  aiTopWeaknessLimit: number;
}

interface SystemProgressItem {
  key: string;
  label: string;
  done: number;
  target: number;
  pct: number;
  detail: string;
}

interface WeaknessRecord {
  id: string;
  subject: string;
  topic: string;
  mastery_raw: string | number | null;
  mastery_score: number | null;
  is_weak: boolean;
  is_due: boolean;
  review_count: number;
  next_review_at: string | null;
  created_at: string | null;
  norm_snippet: string;
  application_snippet: string;
  priority_score: number;
}

interface AiReport {
  overall_summary: string;
  pace_assessment: string;
  lagging_areas: string[];
  weakness_clusters: Array<{
    theme: string;
    subject: string;
    weakness_ids: string[];
    reason: string;
  }>;
  weekly_priorities: Array<{
    priority: number;
    action: string;
    target_system: string;
    related_weakness_ids: string[];
  }>;
}

interface AiValidationMeta {
  sentWeaknessCount: number;
  referencedValidIds: string[];
  droppedInvalidIds: string[];
  fenceStripped: boolean;
  completionTokens: number;
  reasoningTokens: number;
  tps: number | null;
  error?: string;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

function getJstDateStr(date: Date = new Date()): string {
  const jst = new Date(date.getTime() + JST_OFFSET_MS);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(jst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysBetweenDates(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = fromDateStr.split('-').map(Number);
  const [ty, tm, td] = toDateStr.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

function pct(done: number, target: number): number {
  if (target <= 0) return 0;
  return Number(Math.min(100, (done / target) * 100).toFixed(1));
}

function toText(value: unknown, maxLen = 180): string {
  if (value === null || value === undefined) return '';
  const raw = Array.isArray(value)
    ? value.map((v) => String(v)).join(' / ')
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  const clean = raw.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

async function fetchAllRows<T = Record<string, unknown>>(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  filter?: (q: any) => any
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    let query: any = supabase.from(table).select(columns).range(from, from + pageSize - 1);
    if (filter) query = filter(query);
    const { data, error } = await query;
    if (error) throw new Error(`${table} 取得失敗: ${error.message}`);
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }
  return rows;
}

async function countRows(
  supabase: SupabaseClient,
  table: string,
  filter?: (q: any) => any
): Promise<number> {
  let query: any = supabase.from(table).select('*', { count: 'exact', head: true });
  if (filter) query = filter(query);
  const { count, error } = await query;
  if (error) throw new Error(`${table} 件数取得失敗: ${error.message}`);
  return count ?? 0;
}

function parseMasteryScore(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    if (/(完全|克服|マスター|済|定着|high|mastered)/i.test(trimmed)) return 5;
    if (/(概ね|良好|中|medium|good)/i.test(trimmed)) return 3;
    if (/(未|弱|要復習|低|苦手|low|weak)/i.test(trimmed)) return 1;
  }
  return null;
}

function extractJsonObject(raw: string): { text: string; fenceStripped: boolean } {
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { text: trimmed, fenceStripped: false };
    }
  } catch {
    // 続行してフェンス・前後テキスト除去を試す
  }

  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) {
    return { text: fenced[1].trim(), fenceStripped: true };
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return { text: trimmed.slice(start, end + 1), fenceStripped: true };
  }

  return { text: trimmed, fenceStripped: false };
}

function sanitizeAiReport(
  rawObj: Record<string, unknown>,
  validIdSet: Set<string>,
  aliasMap?: Map<string, string>
): { report: AiReport; referencedValidIds: string[]; droppedInvalidIds: string[] } {
  const referenced = new Set<string>();
  const dropped = new Set<string>();

  const filterIds = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
      const rawId = String(item).trim();
      const mapped = aliasMap?.get(rawId) ?? (validIdSet.has(rawId) ? rawId : null);
      if (mapped) {
        out.push(mapped);
        referenced.add(mapped);
      } else {
        dropped.add(rawId);
      }
    }
    return [...new Set(out)];
  };

  const clustersRaw = Array.isArray(rawObj.weakness_clusters)
    ? rawObj.weakness_clusters
    : [];
  const weakness_clusters = clustersRaw
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => ({
      theme: toText(c.theme, 80) || '未分類テーマ',
      subject: toText(c.subject, 40) || '未設定',
      weakness_ids: filterIds(c.weakness_ids),
      reason: toText(c.reason, 220),
    }));

  const prioritiesRaw = Array.isArray(rawObj.weekly_priorities)
    ? rawObj.weekly_priorities
    : [];
  const weekly_priorities = prioritiesRaw
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map((p, idx) => ({
      priority: typeof p.priority === 'number' ? p.priority : idx + 1,
      action: toText(p.action, 220),
      target_system: toText(p.target_system, 60),
      related_weakness_ids: filterIds(p.related_weakness_ids),
    }));

  const lagging_areas = Array.isArray(rawObj.lagging_areas)
    ? rawObj.lagging_areas.map((x) => toText(x, 180)).filter(Boolean)
    : [];

  return {
    report: {
      overall_summary: toText(rawObj.overall_summary, 400),
      pace_assessment: toText(rawObj.pace_assessment, 40) || '要確認',
      lagging_areas,
      weakness_clusters,
      weekly_priorities,
    },
    referencedValidIds: [...referenced],
    droppedInvalidIds: [...dropped],
  };
}

const STATUS_REPORT_JSON_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'study_status_report',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: [
        'overall_summary',
        'pace_assessment',
        'lagging_areas',
        'weakness_clusters',
        'weekly_priorities',
      ],
      properties: {
        overall_summary: { type: 'string' },
        pace_assessment: {
          type: 'string',
          enum: ['順調', 'やや遅れ', '要立て直し'],
        },
        lagging_areas: {
          type: 'array',
          items: { type: 'string' },
        },
        weakness_clusters: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['theme', 'subject', 'weakness_ids', 'reason'],
            properties: {
              theme: { type: 'string' },
              subject: { type: 'string' },
              weakness_ids: {
                type: 'array',
                items: { type: 'string' },
              },
              reason: { type: 'string' },
            },
          },
        },
        weekly_priorities: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['priority', 'action', 'target_system', 'related_weakness_ids'],
            properties: {
              priority: { type: 'integer' },
              action: { type: 'string' },
              target_system: { type: 'string' },
              related_weakness_ids: {
                type: 'array',
                items: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

async function callLocalAiSummary(input: {
  snapshotDate: string;
  targetDate: string;
  daysLeft: number;
  overallProgressPct: number;
  paceAssessment: string;
  systems: SystemProgressItem[];
  weaknessSummary: {
    total: number;
    weakCount: number;
    dueCount: number;
    bySubject: Record<string, number>;
  };
  topWeaknesses: Array<{
    id: string;
    subject: string;
    topic: string;
    mastery_raw: string | number | null;
    review_count: number;
    is_due: boolean;
  }>;
}): Promise<{
  report: AiReport | null;
  modelName: string | null;
  elapsedSec: number;
  aiStatus: string;
  meta: AiValidationMeta;
}> {
  const baseUrl = (
    process.env.LM_STUDIO_BASE_URL ?? 'http://127.0.0.1:1234/v1'
  ).replace(/\/+$/, '');
  const model = process.env.LM_STUDIO_MODEL ?? 'qwen/qwen3.5-9b';
  const timeoutMs = Number(process.env.LM_STUDIO_TIMEOUT_MS ?? 150000);

  const shortToReal = new Map<string, string>();
  const compactWeaknesses = input.topWeaknesses.map((w, idx) => {
    const shortId = `W${String(idx + 1).padStart(2, '0')}`;
    shortToReal.set(shortId, w.id);
    return {
      id: shortId,
      subject: w.subject,
      topic: w.topic,
      mastery: w.mastery_raw,
      reviews: w.review_count,
      due: w.is_due,
    };
  });

  const compactPayload = {
    snapshotDate: input.snapshotDate,
    targetDate: input.targetDate,
    daysLeft: input.daysLeft,
    overallProgressPct: input.overallProgressPct,
    paceAssessment: input.paceAssessment,
    systemsProgress: input.systems.map((s) => ({
      system_name: s.label,
      done: s.done,
      target: s.target,
      pct: s.pct,
    })),
    weaknessStats: {
      totalCount: input.weaknessSummary.total,
      weakCount: input.weaknessSummary.weakCount,
      dueCount: input.weaknessSummary.dueCount,
      countBySubject: input.weaknessSummary.bySubject,
    },
    topWeaknesses: compactWeaknesses,
  };
  const payloadText = JSON.stringify(compactPayload);

  const systemPrompt = `あなたは予備試験学習の進捗分析アシスタントです。
提供された【集計済みJSON】の事実のみを使い、現状の総括・遅延領域・弱点グルーピング・今週の優先アクションを簡潔に出力してください。

【厳守ルール】
1. 数値・件数・割合・残り日数はJSONの値をそのまま使い、勝手に計算・変更しないこと。
2. systemsProgress の system_name（短答過去問、一問一答ドリル、短答復習カード、論文起案、論証カード、暗記カード）は学習機能の名前であり、決して科目名（商法・民法等）に置き換えないこと。
3. 科目ごとの弱点件数は weaknessStats.countBySubject の値のみを使い、systemsProgress の進捗数と混同しないこと。
4. weakness_ids / related_weakness_ids は topWeaknesses の短い id（例: W01）だけを一字一句変えずに指定し、存在しない id を作らないこと。
5. JSONにない判例名・条文番号・事実を創作しないこと。
6. lagging_areas は最大3件、weakness_clusters は最大3件、weekly_priorities は3件。各文は50〜90文字程度で簡潔にまとめ、文字列内に半角のダブルクォートを入れないこと。
7. pace_assessment は必ず入力の paceAssessment の値をそのまま出力すること。
8. overall_summary・lagging_areas・reason・action の文章中に「W01」「W04〜W15」などの内部記号IDを書かず、科目名や論点テーマで表現すること（W01等は *_ids 配列内のみ使用）。
9. 純粋なJSONオブジェクトのみを出力すること。`;

  console.log(`  → LM Studio送信: model=${model} / payload=${payloadText.length}文字 / timeout=${Math.round(timeoutMs / 1000)}s`);

  const startedAt = performance.now();
  let raw = '';
  let finishReason = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let usedSchema = true;

  const baseBody = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `【集計済みJSON】\n${payloadText}` },
    ],
    temperature: 0.2,
    max_tokens: 1200,
    stream: false,
    // Qwen3.5 9B の長考ループ防止
    reasoning_effort: 'none',
  };

  try {
    let res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ ...baseBody, response_format: STATUS_REPORT_JSON_SCHEMA }),
    });

    if (!res.ok && (res.status === 400 || res.status === 422)) {
      const schemaErr = await res.text().catch(() => '');
      console.warn(`  ! json_schema 非対応または拒否のため通常JSON出力へ切替 (HTTP ${res.status}): ${schemaErr.slice(0, 160)}`);
      usedSchema = false;
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(baseBody),
      });
    }

    const elapsedSec = Number(((performance.now() - startedAt) / 1000).toFixed(2));
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        report: null,
        modelName: model,
        elapsedSec,
        aiStatus: 'error',
        meta: {
          sentWeaknessCount: input.topWeaknesses.length,
          referencedValidIds: [],
          droppedInvalidIds: [],
          fenceStripped: false,
          completionTokens: 0,
          reasoningTokens: 0,
          tps: null,
          error: `LM Studio HTTP ${res.status}: ${errBody.slice(0, 200)}`,
        },
      };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      };
    };
    finishReason = data.choices?.[0]?.finish_reason ?? '';
    raw = data.choices?.[0]?.message?.content ?? '';
    promptTokens = data.usage?.prompt_tokens ?? 0;
    completionTokens = data.usage?.completion_tokens ?? 0;
    reasoningTokens =
      data.usage?.completion_tokens_details?.reasoning_tokens ?? 0;

    console.log(`  ← LM Studio応答: ${elapsedSec}s / schema=${usedSchema} / finish=${finishReason || '-'} / prompt=${promptTokens} / completion=${completionTokens} / reasoning=${reasoningTokens}`);

    const { text, fenceStripped } = extractJsonObject(raw);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const validIdSet = new Set(input.topWeaknesses.map((w) => w.id));
    const sanitized = sanitizeAiReport(parsed, validIdSet, shortToReal);
    sanitized.report.pace_assessment = input.paceAssessment;
    const proseText = [sanitized.report.overall_summary, ...sanitized.report.lagging_areas, ...sanitized.report.weakness_clusters.map((c) => c.reason), ...sanitized.report.weekly_priorities.map((p) => p.action)].join(" ");
    if (/\bW\d{2}\b/.test(proseText)) console.warn("  ! 本文中に W01 等の内部ID表現が含まれています");

    const tps =
      completionTokens > 0 && elapsedSec > 0
        ? Number((completionTokens / elapsedSec).toFixed(1))
        : null;

    return {
      report: sanitized.report,
      modelName: model,
      elapsedSec,
      aiStatus: 'ok',
      meta: {
        sentWeaknessCount: input.topWeaknesses.length,
        referencedValidIds: sanitized.referencedValidIds,
        droppedInvalidIds: sanitized.droppedInvalidIds,
        fenceStripped,
        completionTokens,
        reasoningTokens,
        tps,
      },
    };
  } catch (err) {
    const elapsedSec = Number(((performance.now() - startedAt) / 1000).toFixed(2));
    const baseMsg = err instanceof Error ? err.message : String(err);
    if (raw) {
      const posMatch = baseMsg.match(/position (\d+)/);
      console.error('  --- raw output (最大2000文字) ---\n' + raw.slice(0, 2000));
      if (posMatch) {
        const pos = Number(posMatch[1]);
        console.error(
          `  --- エラー位置 ${pos} 周辺 ---\n` +
            raw.slice(Math.max(0, pos - 60), pos + 60)
        );
      }
    }
    return {
      report: null,
      modelName: model,
      elapsedSec,
      aiStatus: 'error',
      meta: {
        sentWeaknessCount: input.topWeaknesses.length,
        referencedValidIds: [],
        droppedInvalidIds: [],
        fenceStripped: false,
        completionTokens,
        reasoningTokens,
        tps: null,
        error: `${baseMsg} (schema=${usedSchema}, finish=${finishReason || '-'}, tokens=${completionTokens}, reasoning=${reasoningTokens})`,
      },
    };
  }
}


const STATUS_REPORT_GEMINI_SCHEMA = {
  type: 'OBJECT',
  required: [
    'overall_summary',
    'pace_assessment',
    'lagging_areas',
    'weakness_clusters',
    'weekly_priorities',
  ],
  properties: {
    overall_summary: { type: 'STRING' },
    pace_assessment: {
      type: 'STRING',
      enum: ['順調', 'やや遅れ', '要立て直し'],
    },
    lagging_areas: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    weakness_clusters: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['theme', 'subject', 'weakness_ids', 'reason'],
        properties: {
          theme: { type: 'STRING' },
          subject: { type: 'STRING' },
          weakness_ids: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          reason: { type: 'STRING' },
        },
      },
    },
    weekly_priorities: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['priority', 'action', 'target_system', 'related_weakness_ids'],
        properties: {
          priority: { type: 'INTEGER' },
          action: { type: 'STRING' },
          target_system: { type: 'STRING' },
          related_weakness_ids: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
      },
    },
  },
};

async function callGeminiSummary(
  input: Parameters<typeof callLocalAiSummary>[0]
): ReturnType<typeof callLocalAiSummary> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY が未設定です。');
  }
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const timeoutMs = Number(process.env.GEMINI_TIMEOUT_MS ?? 90000);

  const shortToReal = new Map<string, string>();
  const compactWeaknesses = input.topWeaknesses.map((w, idx) => {
    const shortId = `W${String(idx + 1).padStart(2, '0')}`;
    shortToReal.set(shortId, w.id);
    return {
      id: shortId,
      subject: w.subject,
      topic: w.topic,
      mastery: w.mastery_raw,
      reviews: w.review_count,
      due: w.is_due,
    };
  });

  const compactPayload = {
    snapshotDate: input.snapshotDate,
    targetDate: input.targetDate,
    daysLeft: input.daysLeft,
    overallProgressPct: input.overallProgressPct,
    paceAssessment: input.paceAssessment,
    systemsProgress: input.systems.map((s) => ({
      system_name: s.label,
      done: s.done,
      target: s.target,
      pct: s.pct,
    })),
    weaknessStats: {
      totalCount: input.weaknessSummary.total,
      weakCount: input.weaknessSummary.weakCount,
      dueCount: input.weaknessSummary.dueCount,
      countBySubject: input.weaknessSummary.bySubject,
    },
    topWeaknesses: compactWeaknesses,
  };
  const payloadText = JSON.stringify(compactPayload);

  const systemPrompt = `あなたは予備試験学習の進捗分析アシスタントです。
提供された【集計済みJSON】の事実のみを使い、現状の総括・遅延領域・弱点グルーピング・今週の優先アクションを簡潔に出力してください。

【厳守ルール】
1. 数値・件数・割合・残り日数はJSONの値をそのまま使い、勝手に計算・変更しないこと。
2. systemsProgress の system_name（短答過去問、一問一答ドリル、短答復習カード、論文起案、論証カード、暗記カード）は学習機能の名前であり、決して科目名（商法・民法等）に置き換えないこと。
3. 科目ごとの弱点件数は weaknessStats.countBySubject の値のみを使い、systemsProgress の進捗数と混同しないこと。
4. weakness_ids / related_weakness_ids は topWeaknesses の短い id（例: W01）だけを一字一句変えずに指定し、存在しない id や重複 id を入れないこと。
5. JSONにない判例名・条文番号・事実を創作しないこと。
6. lagging_areas は最大3件、weakness_clusters は最大3件、weekly_priorities は3件。各文は50〜90文字程度で簡潔にまとめ、文字列内に半角のダブルクォートを入れないこと。
7. pace_assessment は必ず入力の paceAssessment の値をそのまま出力すること。
8. overall_summary・lagging_areas・reason・action の文章中に「W01」「W04〜W15」などの内部記号IDを書かず、科目名や論点テーマで表現すること（W01等は *_ids 配列内のみ使用）。
9. 純粋なJSONオブジェクトのみを出力すること。`;

  console.log(`  → Gemini API送信: model=${model} / payload=${payloadText.length}文字 / timeout=${Math.round(timeoutMs / 1000)}s`);

  const startedAt = performance.now();
  let raw = '';
  let finishReason = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let usedSchema = true;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const baseBody = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [
      { role: 'user', parts: [{ text: `【集計済みJSON】\n${payloadText}` }] },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
    },
  };

  try {
    let res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        ...baseBody,
        generationConfig: {
          ...baseBody.generationConfig,
          responseSchema: STATUS_REPORT_GEMINI_SCHEMA,
        },
      }),
    });

    if (!res.ok && (res.status === 400 || res.status === 422)) {
      const schemaErr = await res.text().catch(() => '');
      console.warn(`  ! responseSchema 非対応または拒否のため通常JSON出力へ切替 (HTTP ${res.status}): ${schemaErr.slice(0, 160)}`);
      usedSchema = false;
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(baseBody),
      });
    }

    const elapsedSec = Number(((performance.now() - startedAt) / 1000).toFixed(2));
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        report: null,
        modelName: model,
        elapsedSec,
        aiStatus: 'error',
        meta: {
          sentWeaknessCount: input.topWeaknesses.length,
          referencedValidIds: [],
          droppedInvalidIds: [],
          fenceStripped: false,
          completionTokens: 0,
          reasoningTokens: 0,
          tps: null,
          error: `Gemini HTTP ${res.status}: ${errBody.slice(0, 200)}`,
        },
      };
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        finishReason?: string;
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
      };
    };

    finishReason = data.candidates?.[0]?.finishReason ?? '';
    raw = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('');
    promptTokens = data.usageMetadata?.promptTokenCount ?? 0;
    completionTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
    reasoningTokens = data.usageMetadata?.thoughtsTokenCount ?? 0;

    console.log(`  ← Gemini API応答: ${elapsedSec}s / schema=${usedSchema} / finish=${finishReason || '-'} / prompt=${promptTokens} / completion=${completionTokens} / thoughts=${reasoningTokens}`);

    const { text, fenceStripped } = extractJsonObject(raw);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const validIdSet = new Set(input.topWeaknesses.map((w) => w.id));
    const sanitized = sanitizeAiReport(parsed, validIdSet, shortToReal);
    sanitized.report.pace_assessment = input.paceAssessment;

    const proseText = [
      sanitized.report.overall_summary,
      ...sanitized.report.lagging_areas,
      ...sanitized.report.weakness_clusters.map((c) => c.reason),
      ...sanitized.report.weekly_priorities.map((p) => p.action),
    ].join(' ');
    if (/\bW\d{2}\b/.test(proseText)) {
      console.warn('  ! 本文中に W01 等の内部ID表現が含まれています');
    }

    const tps =
      completionTokens > 0 && elapsedSec > 0
        ? Number((completionTokens / elapsedSec).toFixed(1))
        : null;

    return {
      report: sanitized.report,
      modelName: model,
      elapsedSec,
      aiStatus: 'ok',
      meta: {
        sentWeaknessCount: input.topWeaknesses.length,
        referencedValidIds: sanitized.referencedValidIds,
        droppedInvalidIds: sanitized.droppedInvalidIds,
        fenceStripped,
        completionTokens,
        reasoningTokens,
        tps,
      },
    };
  } catch (err) {
    const elapsedSec = Number(((performance.now() - startedAt) / 1000).toFixed(2));
    const baseMsg = err instanceof Error ? err.message : String(err);
    if (raw) {
      console.error('  --- raw output (最大2000文字) ---\n' + raw.slice(0, 2000));
    }
    return {
      report: null,
      modelName: model,
      elapsedSec,
      aiStatus: 'error',
      meta: {
        sentWeaknessCount: input.topWeaknesses.length,
        referencedValidIds: [],
        droppedInvalidIds: [],
        fenceStripped: false,
        completionTokens,
        reasoningTokens,
        tps: null,
        error: `${baseMsg} (schema=${usedSchema}, finish=${finishReason || '-'}, tokens=${completionTokens}, thoughts=${reasoningTokens})`,
      },
    };
  }
}

async function main() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('.env.local に NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY がありません。');
  }

  const planPath = path.join(process.cwd(), 'data', 'study-plan.json');
  const plan = JSON.parse(await fs.readFile(planPath, 'utf8')) as StudyPlan;

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  const now = new Date();
  const snapshotDate = getJstDateStr(now);
  const daysLeft = diffDaysBetweenDates(snapshotDate, plan.targetDate);

  console.log(`📊 Supabase から学習データを集計中... (${snapshotDate} / 目標日まで残り ${daysLeft}日)`);

  const [
    tantouQuestions,
    syncStates,
    ichimonCards,
    tantoQuestionsCount,
    userSyncRows,
    problems,
    drafts,
    submissions,
    weaknessesRaw,
    subProblemsCount,
    anatomiesCount,
    ronshoCount,
    ankiCardsCount,
    legacyAnkiCount,
  ] = await Promise.all([
    fetchAllRows<{ id: number; subject: string | null; answer: string | null }>(
      supabase,
      'tantou_questions',
      'id, subject, answer',
      (q) => q.neq('answer', '')
    ),
    fetchAllRows<Record<string, unknown>>(supabase, 'tantou_sync_state', '*'),
    fetchAllRows<Record<string, unknown>>(supabase, 'tantou_ichimon_cards', 'id, subject, is_mastered, review_count'),
    countRows(supabase, 'tanto_questions'),
    fetchAllRows<Record<string, unknown>>(supabase, 'user_sync_progress', '*'),
    fetchAllRows<{ id: string | number; subject: string | null }>(supabase, 'problems', 'id, subject'),
    fetchAllRows<{ problem_id: string | number; user_draft: string | null; updated_at: string | null }>(
      supabase,
      'practice_drafts',
      'problem_id, user_draft, updated_at'
    ),
    fetchAllRows<{ id: string | number; problem_id: string | number; cost_jpy: number | null; created_at: string | null }>(
      supabase,
      'submissions',
      'id, problem_id, cost_jpy, created_at'
    ),
    fetchAllRows<Record<string, unknown>>(supabase, 'weaknesses', '*'),
    countRows(supabase, 'sub_problems'),
    countRows(supabase, 'model_answer_anatomies'),
    countRows(supabase, 'ronsho_cards'),
    countRows(supabase, 'anki_cards'),
    countRows(supabase, 'anki'),
  ]);

  // 1. 短答過去問
  const primarySync =
    syncStates.find((s) => String(s.id) === 'default_user') ??
    [...syncStates].sort((a, b) =>
      String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? ''))
    )[0] ??
    null;

  const tantouTotalAttempts = Number(primarySync?.total_attempts ?? 0);
  const tantouCorrectAttempts = Number(primarySync?.correct_attempts ?? 0);
  const tantouAccuracyPct =
    tantouTotalAttempts > 0
      ? Number(((tantouCorrectAttempts / tantouTotalAttempts) * 100).toFixed(1))
      : 0;
  const mistakeIdsRaw = Array.isArray(primarySync?.mistake_ids)
    ? primarySync.mistake_ids.map((id) => String(id))
    : [];
  const mistakeIdSet = new Set(mistakeIdsRaw);
  const tantouMistakeBySubject: Record<string, number> = {};
  for (const q of tantouQuestions) {
    if (mistakeIdSet.has(String(q.id))) {
      const s = q.subject || '未分類';
      tantouMistakeBySubject[s] = (tantouMistakeBySubject[s] ?? 0) + 1;
    }
  }

  // 2. 一問一答ドリル（tanto_questions / user_sync_progress）
  let tantoTotalCount = 0;
  let tantoCorrectCount = 0;
  let tantoUniqueAnswered = 0;
  for (const row of userSyncRows) {
    tantoTotalCount += Number(row.total_count ?? 0);
    tantoCorrectCount += Number(row.correct_count ?? 0);
    const ans = row.user_answers;
    if (Array.isArray(ans)) {
      tantoUniqueAnswered += ans.filter((x) => x !== null && x !== undefined && x !== '').length;
    } else if (ans && typeof ans === 'object') {
      tantoUniqueAnswered += Object.keys(ans as Record<string, unknown>).length;
    }
  }
  const tantoAccuracyPct =
    tantoTotalCount > 0 ? Number(((tantoCorrectCount / tantoTotalCount) * 100).toFixed(1)) : 0;

  // 3. 短答復習カード
  const ichimonTotal = ichimonCards.length;
  const ichimonMastered = ichimonCards.filter((c) => Boolean(c.is_mastered)).length;

  // 4. 論文起案（problems / practice_drafts / submissions）
  const nonEmptyDraftIds = new Set(
    drafts
      .filter((d) => typeof d.user_draft === 'string' && d.user_draft.trim().length > 0)
      .map((d) => String(d.problem_id))
  );
  const submittedProblemIds = new Set(submissions.map((s) => String(s.problem_id)));
  const startedProblemIds = new Set<string>([...nonEmptyDraftIds, ...submittedProblemIds]);
  const totalGeminiCostJpy = Number(
    submissions.reduce((sum, s) => sum + Number(s.cost_jpy ?? 0), 0).toFixed(2)
  );
  const recordedCostCount = submissions.filter((s) => Number(s.cost_jpy ?? 0) > 0).length;
  const costSummaryLabel = recordedCostCount > 0 ? `累計Gemini API費 約¥${totalGeminiCostJpy}（記録 ${recordedCostCount}/${submissions.length}件）` : 'Gemini API費 未記録';

  // 5. 弱点DB（weaknesses）全件集計＋優先スコア算出
  const masteryDistribution: Record<string, number> = {};
  const weaknessBySubject: Record<string, number> = {};
  const weaknessItems: WeaknessRecord[] = weaknessesRaw.map((w) => {
    const id = String(w.id ?? '');
    const subject = String(w.subject ?? '未分類');
    const topic = String(w.topic ?? '無題');
    const rawMastery =
      w.mastery_level === undefined ? null : (w.mastery_level as string | number | null);
    const distKey = rawMastery === null ? '(null)' : String(rawMastery);
    masteryDistribution[distKey] = (masteryDistribution[distKey] ?? 0) + 1;
    weaknessBySubject[subject] = (weaknessBySubject[subject] ?? 0) + 1;

    const score = parseMasteryScore(rawMastery);
    const reviewCount = Number(w.review_count ?? 0);
    const nextReviewAt = w.next_review_at ? String(w.next_review_at) : null;
    const nextReviewTime = nextReviewAt ? Date.parse(nextReviewAt) : NaN;
    const isDue = !Number.isNaN(nextReviewTime) && nextReviewTime <= now.getTime();
    const isWeak = score === null ? true : score <= plan.weaknessMasteryThreshold;

    let priorityScore = 0;
    if (isDue) priorityScore += 50;
    if (isWeak) priorityScore += 30;
    if (score !== null) priorityScore += Math.max(0, 6 - score) * 5;
    if (reviewCount === 0) priorityScore += 10;

    return {
      id,
      subject,
      topic,
      mastery_raw: rawMastery,
      mastery_score: score,
      is_weak: isWeak,
      is_due: isDue,
      review_count: reviewCount,
      next_review_at: nextReviewAt,
      created_at: w.created_at ? String(w.created_at) : null,
      norm_snippet: toText(w.norm, 180),
      application_snippet: toText(w.application_points, 180),
      priority_score: priorityScore,
    };
  });

  weaknessItems.sort((a, b) => {
    // 1. 期限到来 (is_due / SRS) を最優先
    const dueA = a.is_due || isWeaknessDueSrs(a.next_review_at);
    const dueB = b.is_due || isWeaknessDueSrs(b.next_review_at);
    if (dueA !== dueB) return dueA ? -1 : 1;
    // 2. priority_score が高い順
    if (b.priority_score !== a.priority_score) return b.priority_score - a.priority_score;
    // 3. next_review_at が古い順（未設定は先頭）
    const msA = a.next_review_at ? new Date(a.next_review_at).getTime() : 0;
    const msB = b.next_review_at ? new Date(b.next_review_at).getTime() : 0;
    if (msA !== msB) return msA - msB;
    return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
  });

  const weakCount = weaknessItems.filter((w) => w.is_weak).length;
  const dueCount = weaknessItems.filter((w) => w.is_due).length;

  // 全体計画進捗（各モジュールの達成率の単純平均）
  const systems: SystemProgressItem[] = [
    {
      key: 'tantou_past',
      label: '短答過去問（演習数）',
      done: tantouTotalAttempts,
      target: plan.targets.tantouPastExamAttempts,
      pct: pct(tantouTotalAttempts, plan.targets.tantouPastExamAttempts),
      detail: `登録問題 ${tantouQuestions.length}問 / 正答率 ${tantouAccuracyPct}% / 未克服 ${mistakeIdsRaw.length}問`,
    },
    {
      key: 'tanto_ichimon',
      label: '一問一答ドリル（解答累計）',
      done: tantoTotalCount,
      target: plan.targets.tantoIchimonAnswered,
      pct: pct(tantoTotalCount, plan.targets.tantoIchimonAnswered),
      detail: `問題在庫 ${tantoQuestionsCount}問 / 同期行 ${userSyncRows.length} / ユニーク回答目安 ${tantoUniqueAnswered} / 正答率 ${tantoAccuracyPct}%`,
    },
    {
      key: 'ichimon_cards',
      label: '短答復習カード（習得済）',
      done: ichimonMastered,
      target: plan.targets.ichimonMastered,
      pct: pct(ichimonMastered, plan.targets.ichimonMastered),
      detail: `カード総数 ${ichimonTotal}枚`,
    },
    {
      key: 'essay_started',
      label: '論文起案（着手済問題数）',
      done: startedProblemIds.size,
      target: plan.targets.problemsStarted,
      pct: pct(startedProblemIds.size, plan.targets.problemsStarted),
      detail: `登録問題 ${problems.length}問 / 本文あり下書き ${nonEmptyDraftIds.size}問`,
    },
    {
      key: 'essay_submitted',
      label: '論文起案（提出・採点済問題数）',
      done: submittedProblemIds.size,
      target: plan.targets.problemsSubmitted,
      pct: pct(submittedProblemIds.size, plan.targets.problemsSubmitted),
      detail: `提出履歴 ${submissions.length}件 / ${costSummaryLabel}`,
    },
    {
      key: 'ronsho_cards',
      label: '論証カード（登録数）',
      done: ronshoCount,
      target: plan.targets.ronshoCards,
      pct: pct(ronshoCount, plan.targets.ronshoCards),
      detail: `補助在庫: サブ問題 ${subProblemsCount} / 模範答案解剖 ${anatomiesCount}`,
    },
    {
      key: 'anki_cards',
      label: '暗記カード（anki_cards）',
      done: ankiCardsCount,
      target: plan.targets.ankiCards,
      pct: pct(ankiCardsCount, plan.targets.ankiCards),
      detail: `参考（旧ankiテーブル）: ${legacyAnkiCount}件`,
    },
  ];

  const overallProgressPct = Number(
    (systems.reduce((sum, s) => sum + s.pct, 0) / systems.length).toFixed(1)
  );
  const paceAssessment =
    overallProgressPct >= 65 || (daysLeft > 180 && overallProgressPct >= 35)
      ? '順調'
      : overallProgressPct >= 35 || (daysLeft > 180 && overallProgressPct >= 20)
        ? 'やや遅れ'
        : '要立て直し';

  const summaryJson = {
    planName: plan.planName,
    snapshotDate,
    targetDate: plan.targetDate,
    daysLeft,
    overallProgressPct,
    systems,
    notes: {
      tantouSyncRows: syncStates.length,
      selectedSyncId: primarySync ? String(primarySync.id) : null,
      tantouStudyLogsNote: 'tantou_study_logs が0件のため tantou_sync_state を採用',
      weaknessMasteryThreshold: plan.weaknessMasteryThreshold,
      masteryDistribution,
      tantouMistakeBySubject,
      inventory: {
        tantouQuestions: tantouQuestions.length,
        tantoQuestions: tantoQuestionsCount,
        problems: problems.length,
        subProblems: subProblemsCount,
        modelAnswerAnatomies: anatomiesCount,
        ronshoCards: ronshoCount,
        ankiCards: ankiCardsCount,
        legacyAnki: legacyAnkiCount,
      },
      totalGeminiCostJpy,
    },
    weaknessSummary: {
      total: weaknessItems.length,
      weakCount,
      dueCount,
      bySubject: weaknessBySubject,
    },
    weaknessItems,
  };

  console.log(`\n=== 集計サマリ ===`);
  console.log(`全体進捗率（7指標平均）: ${overallProgressPct}% / 残り ${daysLeft}日 / 判定: ${paceAssessment}`);
  for (const s of systems) {
    console.log(`- ${s.label}: ${s.done}/${s.target} (${s.pct}%) | ${s.detail}`);
  }
  console.log(`weaknesses: 総数 ${weaknessItems.length} / 未克服判定 ${weakCount} / 期限到来 ${dueCount}`);
  console.log('mastery_level 分布:', masteryDistribution);
  console.log('tantou_sync_state 採用ID:', summaryJson.notes.selectedSyncId, `(全${syncStates.length}行)`);
  console.log('weaknesses 科目別件数:', weaknessBySubject);

  let aiReport: AiReport | null = null;
  let modelName: string | null = null;
  let elapsedSec = 0;
  let aiStatus = 'skipped';
  let aiMeta: AiValidationMeta | null = null;

  if (!SKIP_AI) {
    const topWeaknesses = weaknessItems.slice(0, plan.aiTopWeaknessLimit).map((w) => ({
      id: w.id,
      subject: w.subject,
      topic: w.topic,
      mastery_raw: w.mastery_raw,
      review_count: w.review_count,
      is_due: w.is_due,
    }));

    const aiInput = {
      snapshotDate,
      targetDate: plan.targetDate,
      daysLeft,
      overallProgressPct,
      paceAssessment,
      systems,
      weaknessSummary: summaryJson.weaknessSummary,
      topWeaknesses,
    };
    let aiResult;
    if (AI_PROVIDER === 'gemini') {
      console.log(`\n🤖 Gemini API へ総括と弱点グルーピングを依頼中... (上位 ${topWeaknesses.length}件を投入)`);
      aiResult = await callGeminiSummary(aiInput);
    } else {
      console.log(`\n🤖 LM Studio へ総括と弱点グルーピングを依頼中... (上位 ${topWeaknesses.length}件を投入)`);
      aiResult = await callLocalAiSummary(aiInput);
    }
    aiReport = aiResult.report;
    modelName = aiResult.modelName;
    elapsedSec = aiResult.elapsedSec;
    aiStatus = aiResult.aiStatus;
    aiMeta = aiResult.meta;

    console.log(`AI結果: status=${aiStatus} / time=${elapsedSec}s / tps=${aiMeta.tps ?? '-'} / validIds=${aiMeta.referencedValidIds.length} / droppedIds=${aiMeta.droppedInvalidIds.length}`);
    if (aiMeta.error) console.warn('AIエラー詳細:', aiMeta.error);
  }

  const aiReportPayload = aiReport
    ? { ...aiReport, meta: aiMeta }
    : { meta: aiMeta };

  if (DRY_RUN) {
    console.log('\n🧪 --dry-run のため Supabase 保存をスキップしました。');
    if (aiReport) {
      console.log('\n--- AI総括JSON ---\n' + JSON.stringify(aiReportPayload, null, 2));
    }
    return;
  }

  const { data: inserted, error: insertError } = await supabase
    .from('study_status_snapshots')
    .insert([
      {
        snapshot_date: snapshotDate,
        model_name: modelName,
        elapsed_sec: elapsedSec,
        ai_status: aiStatus,
        summary_json: summaryJson,
        ai_report_json: aiReportPayload,
      },
    ])
    .select('id, generated_at')
    .single();

  if (insertError) throw new Error(`スナップショット保存失敗: ${insertError.message}`);
  console.log(`\n✅ Supabase 保存完了: id=${inserted.id} / generated_at=${inserted.generated_at}`);
}

main().catch((err) => {
  console.error('❌ 実行エラー:', err instanceof Error ? err.message : err);
  process.exit(1);
});

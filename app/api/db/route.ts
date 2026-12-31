import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAdminRequest } from '@/lib/adminAuth';

const PUBLIC_READ_TABLES = new Set([
  'tantou_questions',
  'tanto_questions',
  'problems',
  'sub_problems',
  'model_answer_anatomies',
  'ronsho_cards',
  'statutes',
  'tantou_ichimon_cards',
  'anki_cards',
  'anki',
]);

const PUBLIC_INSERT_ONLY_TABLES = new Set([
  'question_reports',
]);

const ADMIN_READ_ONLY_TABLES = new Set([
  'study_status_snapshots',
]);

const ADMIN_PRIVATE_TABLES = new Set([
  'weaknesses',
  'submissions',
  'practice_drafts',
  'tantou_study_logs',
  'tantou_sync_state',
  'user_sync_progress',
]);

const ALLOWED_TABLES = new Set([
  ...PUBLIC_READ_TABLES,
  ...PUBLIC_INSERT_ONLY_TABLES,
  ...ADMIN_READ_ONLY_TABLES,
  ...ADMIN_PRIVATE_TABLES,
]);

const READ_METHODS = new Set([
  'select',
  'order',
  'limit',
  'range',
  'single',
  'maybeSingle',
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'like',
  'ilike',
  'is',
  'in',
  'not',
  'or',
  'match',
  'filter',
]);

const MUTATION_METHODS = new Set(['insert', 'upsert', 'update', 'delete']);
const FILTER_METHODS = new Set(['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'match', 'filter']);

type DbOperation = {
  method?: unknown;
  args?: unknown;
};

function sanitizePublicReportPayload(
  args: unknown[]
): { row?: Record<string, unknown>; error?: string } {
  if (args.length !== 1) {
    return { error: '報告データの形式が不正です' };
  }
  const raw = args[0];
  const candidate = Array.isArray(raw) ? (raw.length === 1 ? raw[0] : null) : raw;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { error: '報告は1件ずつ送信してください' };
  }
  const entries = Object.entries(candidate as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 20) {
    return { error: '報告項目の数が不正です' };
  }
  const row: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string' && v.length > 4000) {
      return { error: '入力文字数が長すぎます（4000文字以内）' };
    }
    row[k] = v;
  }
  row.status = 'pending';
  return { row };
}

export async function POST(req: Request) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      return NextResponse.json(
        { data: null, error: { message: 'SUPABASE_SERVICE_ROLE_KEY が未設定です' } },
        { status: 500 }
      );
    }

    const { table, operations } = await req.json();
    if (typeof table !== 'string' || !ALLOWED_TABLES.has(table) || !Array.isArray(operations)) {
      return NextResponse.json(
        { data: null, error: { message: `許可されていない操作です: ${String(table)}` } },
        { status: 403 }
      );
    }

    const typedOps = operations as DbOperation[];
    if (
      typedOps.length === 0 ||
      typedOps.some((op) => !op || typeof op.method !== 'string')
    ) {
      return NextResponse.json(
        { data: null, error: { message: '不正な操作指定です' } },
        { status: 400 }
      );
    }

    const firstMethod = typedOps[0].method as string;
    const restAreRead = typedOps
      .slice(1)
      .every((op) => READ_METHODS.has(op.method as string));
    const isReadOnlyQuery = firstMethod === 'select' && restAreRead;
    const isAdmin = isAdminRequest(req);

    // 1. study_status_snapshots：admin のみ・読み取り専用
    if (ADMIN_READ_ONLY_TABLES.has(table)) {
      if (!isAdmin) {
        return NextResponse.json(
          {
            data: null,
            error: {
              message: '管理者認証が必要です（?admin=... 付きで1回アクセスしてください）',
            },
          },
          { status: 403 }
        );
      }
      if (!isReadOnlyQuery) {
        return NextResponse.json(
          { data: null, error: { message: `${table} は読み取り専用です` } },
          { status: 403 }
        );
      }
    }

    // 2. 個人進捗テーブル：admin のみ
    if (ADMIN_PRIVATE_TABLES.has(table) && !isAdmin) {
      return NextResponse.json(
        {
          data: null,
          error: {
            message: '管理者認証が必要です（?admin=... 付きで1回アクセスしてください）',
          },
        },
        { status: 403 }
      );
    }

    let finalOps: { method: string; args: unknown[] }[] = typedOps.map((op) => ({
      method: op.method as string,
      args: Array.isArray(op.args) ? op.args : [],
    }));

    // 3. question_reports：未認証は1件の insert のみ許可
    if (PUBLIC_INSERT_ONLY_TABLES.has(table) && !isAdmin) {
      if (finalOps.length !== 1 || finalOps[0].method !== 'insert') {
        return NextResponse.json(
          { data: null, error: { message: 'この操作には管理者認証が必要です' } },
          { status: 403 }
        );
      }
      const { row, error } = sanitizePublicReportPayload(finalOps[0].args);
      if (error || !row) {
        return NextResponse.json(
          { data: null, error: { message: error || '報告データの検証に失敗しました' } },
          { status: 400 }
        );
      }
      finalOps = [{ method: 'insert', args: [[row]] }];
    }

    // 4. 公開教材テーブル：未認証は select のみ許可
    if (PUBLIC_READ_TABLES.has(table) && !isAdmin && !isReadOnlyQuery) {
      return NextResponse.json(
        { data: null, error: { message: '編集・削除には管理者認証が必要です' } },
        { status: 403 }
      );
    }

    // 5. メソッド制限と条件なしの update / delete ブロック
    if ((!READ_METHODS.has(firstMethod) && !MUTATION_METHODS.has(firstMethod)) || !restAreRead) {
      return NextResponse.json(
        { data: null, error: { message: `未対応または許可されていないメソッドです: ${firstMethod}` } },
        { status: 400 }
      );
    }

    const isUpdateOrDelete = firstMethod === 'update' || firstMethod === 'delete';
    const hasFilter = finalOps.slice(1).some((op) => FILTER_METHODS.has(op.method));
    if (isUpdateOrDelete && !hasFilter) {
      return NextResponse.json(
        { data: null, error: { message: '条件指定なしの更新・削除はブロックされました' } },
        { status: 403 }
      );
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    let query: any = admin.from(table);
    for (const op of finalOps) {
      if (typeof query[op.method] !== 'function') {
        return NextResponse.json(
          { data: null, error: { message: `未対応メソッド: ${op.method}` } },
          { status: 400 }
        );
      }
      query = query[op.method](...op.args);
    }

    const result = await query;
    return NextResponse.json({
      data: result.data ?? null,
      error: result.error ? { message: result.error.message } : null,
      count: result.count ?? null,
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'DBプロキシエラー';
    return NextResponse.json(
      { data: null, error: { message } },
      { status: 500 }
    );
  }
}

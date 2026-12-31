import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const ALLOWED_TABLES = new Set([
  "tantou_questions",
  "tantou_sync_state",
  "tantou_study_logs",
  "tantou_ichimon_cards",
  "ronsho_cards",
  "question_reports",
  "anki_cards",
  "anki",
  "submissions",
  "sub_problems",
  "model_answer_anatomies",
  "statutes",
  "problems",
  "practice_drafts",
  "user_sync_progress",
  "tanto_questions",
  "weaknesses",
  "study_status_snapshots",
]);

const READ_ONLY_TABLES = new Set([
  "study_status_snapshots",
]);

const READ_ONLY_METHODS = new Set([
  "select",
  "order",
  "limit",
  "range",
  "single",
  "maybeSingle",
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "is",
]);

const MUTATION_METHODS = new Set(["update", "delete"]);
const FILTER_METHODS = new Set([
  "eq",
  "neq",
  "in",
  "gt",
  "gte",
  "lt",
  "lte",
  "match",
  "filter",
]);

type DbOperation = {
  method?: unknown;
  args?: unknown;
};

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

    if (READ_ONLY_TABLES.has(table)) {
      const isValidRead =
        typedOps[0].method === 'select' &&
        typedOps.every((op) => READ_ONLY_METHODS.has(op.method as string));
      if (!isValidRead) {
        return NextResponse.json(
          { data: null, error: { message: `${table} は読み取り専用です` } },
          { status: 403 }
        );
      }
    }

    const hasMutation = typedOps.some((op) => MUTATION_METHODS.has(op.method as string));
    const hasFilter = typedOps.some((op) => FILTER_METHODS.has(op.method as string));
    if (hasMutation && !hasFilter) {
      return NextResponse.json(
        { data: null, error: { message: '条件指定なしの更新・削除はブロックされました' } },
        { status: 403 }
      );
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    let query: any = admin.from(table);
    for (const op of typedOps) {
      const method = op.method as string;
      const args = Array.isArray(op.args) ? op.args : [];
      if (typeof query[method] !== 'function') {
        return NextResponse.json(
          { data: null, error: { message: `未対応メソッド: ${method}` } },
          { status: 400 }
        );
      }
      query = query[method](...args);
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

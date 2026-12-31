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
    if (!ALLOWED_TABLES.has(table) || !Array.isArray(operations)) {
      return NextResponse.json(
        { data: null, error: { message: `許可されていない操作です: ${table}` } },
        { status: 403 }
      );
    }

    const hasMutation = operations.some((op: any) => ['update', 'delete'].includes(op.method));
    const hasFilter = operations.some((op: any) =>
      ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'match', 'filter'].includes(op.method)
    );
    if (hasMutation && !hasFilter) {
      return NextResponse.json(
        { data: null, error: { message: '条件指定なしの更新・削除はブロックされました' } },
        { status: 403 }
      );
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    let query: any = admin.from(table);
    for (const op of operations) {
      if (typeof query[op.method] !== 'function') {
        return NextResponse.json(
          { data: null, error: { message: `未対応メソッド: ${op.method}` } },
          { status: 400 }
        );
      }
      query = query[op.method](...(op.args || []));
    }

    const result = await query;
    return NextResponse.json({
      data: result.data ?? null,
      error: result.error ? { message: result.error.message } : null,
      count: result.count ?? null,
    });
  } catch (e: any) {
    return NextResponse.json(
      { data: null, error: { message: e?.message || 'DBプロキシエラー' } },
      { status: 500 }
    );
  }
}

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAdminRequest } from '@/lib/adminAuth';

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('サーバー側（Vercel）に NEXT_PUBLIC_SUPABASE_URL または SUPABASE_SERVICE_ROLE_KEY が設定されていません');
  }
  return createClient(url, serviceKey);
}

export async function PUT(req: Request) {
  try {
    if (!isAdminRequest(req)) {
      return NextResponse.json({ error: '認証に失敗しました' }, { status: 401 });
    }

    const body = await req.json();
    const {
      id,
      question_text,
      answer,
      subject,
      year,
      question_num,
      explanation_a,
      explanation_b,
      explanation_c,
      explanation_d,
      explanation_e,
    } = body;

    if (!id) {
      return NextResponse.json({ error: '問題IDが必要です' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin
      .from('tantou_questions')
      .update({
        question_text,
        answer,
        subject,
        year,
        question_num,
        explanation_a: explanation_a || '',
        explanation_b: explanation_b || '',
        explanation_c: explanation_c || '',
        explanation_d: explanation_d || '',
        explanation_e: explanation_e || '',
      })
      .eq('id', id);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '更新エラー';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    if (!isAdminRequest(req)) {
      return NextResponse.json({ error: '認証に失敗しました' }, { status: 401 });
    }

    const { id } = await req.json();

    if (!id) {
      return NextResponse.json({ error: '問題IDが必要です' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin
      .from('tantou_questions')
      .delete()
      .eq('id', id);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '削除エラー';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

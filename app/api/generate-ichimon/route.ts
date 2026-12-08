import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { supabase } from '@/lib/supabase';

export async function POST(req: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return NextResponse.json({ error: 'GEMINI_API_KEY が未設定です' }, { status: 500 });
    const { question, wrongLabels = [], userId = 'default_user' } = await req.json();
    if (!question?.id) return NextResponse.json({ error: '問題データ不足' }, { status: 400 });

    const ai = new GoogleGenAI({ apiKey });
    const exps = ['a', 'b', 'c', 'd', 'e']
      .map((c, i) => (question[`explanation_${c}`] ? `【肢${['ア', 'イ', 'ウ', 'エ', 'オ'][i]}】${question[`explanation_${c}`]}` : ''))
      .filter(Boolean).join('\n');
    const target = Array.isArray(wrongLabels) && wrongLabels.length > 0
      ? `受験生が間違えた次の選択肢のみを対象: 【${wrongLabels.join('・')}】`
      : `試験で合否を分ける重要な選択肢を最大4問厳選`;

    const prompt = `あなたは司法試験・予備試験の専属講師です。以下の短答過去問から復習用の「重要度・法益解説付き一問一答（○×問題）」をJSON配列で作成してください。
【対象】${target}
【問題】${question.subject || ''} ${question.year || ''} 第${question.question_num || ''}問（正解:${question.answer || ''}）
${question.question_text || ''}
【各肢解説】${exps || 'なし'}
【ルール】
1. statement: 前提事実を補い単体で○×判断できる断定文。
2. is_true: 正しければtrue、誤りならfalse。
3. importance: 出題頻度・論文直結度から "A"(最重要) / "B"(重要) / "C"(発展) の1文字。
4. importance_reason: 判定理由を30字以内で記載。
5. legal_interest_purpose: 保護法益・法目的（制度趣旨）からの核心解説を2〜4文で記載。
6. explanation: 判例の規範定立・当てはめ基準と結論の根拠を簡潔に記載。
【出力JSON形式】[{"choice_label":"ア","statement":"...","is_true":true,"importance":"A","importance_reason":"...","legal_interest_purpose":"...","explanation":"..."}]`;

    const res = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });
    const parsed = JSON.parse((res.text || '[]').replace(/```json|```/g, '').trim());
    const items = Array.isArray(parsed) ? parsed : [parsed];

    const rows = items.map((item: any, idx: number) => ({
      user_id: userId,
      source_question_id: Number(question.id),
      subject: String(question.subject || '未設定'),
      year: String(question.year || ''),
      question_num: String(question.question_num ?? ''),
      choice_label: String(item.choice_label || `肢${idx + 1}`),
      statement: String(item.statement || ''),
      is_true: Boolean(item.is_true),
      importance: ['A', 'B', 'C'].includes(String(item.importance).toUpperCase()) ? String(item.importance).toUpperCase() : 'B',
      importance_reason: String(item.importance_reason || ''),
      legal_interest_purpose: String(item.legal_interest_purpose || ''),
      explanation: String(item.explanation || ''),
      is_mastered: false,
    }));

    const { data, error } = await supabase
      .from('tantou_ichimon_cards')
      .upsert(rows, { onConflict: 'user_id,source_question_id,choice_label' })
      .select();
    if (error) throw new Error(error.message);
    return NextResponse.json({ cards: data || rows });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || '生成エラー' }, { status: 500 });
  }
}

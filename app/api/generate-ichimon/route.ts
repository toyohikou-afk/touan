import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { supabase } from '@/lib/supabase';

export async function POST(req: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY が設定されていません。' },
        { status: 500 }
      );
    }

    const { question, wrongLabels = [], userId = 'default_user' } = await req.json();
    if (!question || !question.id) {
      return NextResponse.json({ error: '問題データが不足しています。' }, { status: 400 });
    }

    const ai = new GoogleGenAI({ apiKey });

    const explanationsText = [
      question.explanation_a ? `【肢アの解説】${question.explanation_a}` : '',
      question.explanation_b ? `【肢イの解説】${question.explanation_b}` : '',
      question.explanation_c ? `【肢ウの解説】${question.explanation_c}` : '',
      question.explanation_d ? `【肢エの解説】${question.explanation_d}` : '',
      question.explanation_e ? `【肢オの解説】${question.explanation_e}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const targetInstruction =
      Array.isArray(wrongLabels) && wrongLabels.length > 0
        ? `受験生が間違えた次の選択肢のみを対象にしてください: 【${wrongLabels.join('・')}】`
        : `問題文中の各選択肢のうち、試験で合否を分ける重要な選択肢を最大4問厳選して対象にしてください。`;

    const prompt = `あなたは司法試験・予備試験の専属講師です。以下の短答過去問と解説をもとに、復習用の「重要度・法益解説付き一問一答（○×問題）データ」をJSON配列で作成してください。

【対象指示】
${targetInstruction}

【元の問題情報】
科目: ${question.subject || '未設定'}
年度: ${question.year || ''} 第${question.question_num || ''}問
正解番号: ${question.answer || ''}
問題文:
${question.question_text || ''}

【各肢の解説】
${explanationsText || '（個別解説なし）'}

【作成ルール（厳守）】
1. statement（一問一答の問題文）: 元の問題文にある共通の前提事実（甲の行為、A・B間の契約関係など）を補い、その一問一答単体を読んで○か×かを明確に判断できる文章（末尾は「〜である。」等の断定形）に整えること。
2. is_true: その記述が法的に正しければ true（○）、誤っていれば false（×）とすること。
3. importance（重要度ランク）: 予備試験・司法試験における出題頻度、基本原理・保護法益の根幹性、論文式試験への直結度を基準に、必ず "A"・"B"・"C" のいずれか1文字で判定すること。
   - "A": 最重要（頻出の基本判例・条文原則、または論文式試験の論証に直結する核心論点）
   - "B": 重要（標準的な判例・条文知識、短答で繰り返し問われる比較論点）
   - "C": 発展（細かい例外規定・手続き上の細則など、差がつく知識）
4. importance_reason（重要度判定の理由）: なぜその重要度ランクなのか（例：「論文の財産犯の成否に直結する基本判例のため」「頻出の要件比較論点のため」など）を30文字以内の簡潔な1フレーズで書くこと。
5. legal_interest_purpose（保護法益・法目的からの解説）: 「この条文・制度は何を保護法益とし、どのような法目的・制度趣旨からこの結論が導かれるのか」という根幹の理由付けを2〜4文で明快に書くこと。
6. explanation（判例の規範・当てはめ解説）: 関連する判例の規範定立・当てはめ基準と、本肢が○または×になる具体的な法的根拠を簡潔に書くこと。

【出力JSON形式（純粋なJSON配列のみ出力）】
[
  {
    "choice_label": "ア",
    "statement": "一問一答の問題文",
    "is_true": true,
    "importance": "A",
    "importance_reason": "論文頻出の保護法益・構成要件該当性に直結",
    "legal_interest_purpose": "保護法益・法目的（制度趣旨）からの核心解説",
    "explanation": "判例の規範定立・当てはめ基準と結論"
  }
]`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
      },
    });

    const rawText = (response.text || '[]').replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(rawText);
    const items = Array.isArray(parsed) ? parsed : [parsed];

    if (items.length === 0) {
      return NextResponse.json({ error: '一問一答データを生成できませんでした。' }, { status: 500 });
    }

    const rowsToUpsert = items.map((item: any, idx: number) => {
      const imp = ['A', 'B', 'C'].includes(String(item.importance).toUpperCase())
        ? String(item.importance).toUpperCase()
        : 'B';
      return {
        user_id: userId,
        source_question_id: Number(question.id),
        subject: String(question.subject || '未設定'),
        year: String(question.year || ''),
        question_num: String(question.question_num ?? ''),
        choice_label: String(item.choice_label || `肢${idx + 1}`),
        statement: String(item.statement || ''),
        is_true: Boolean(item.is_true),
        importance: imp,
        importance_reason: String(item.importance_reason || ''),
        legal_interest_purpose: String(item.legal_interest_purpose || ''),
        explanation: String(item.explanation || ''),
        is_mastered: false,
      };
    });

    const { data: savedRows, error: dbError } = await supabase
      .from('tantou_ichimon_cards')
      .upsert(rowsToUpsert, { onConflict: 'user_id,source_question_id,choice_label' })
      .select();

    if (dbError) {
      throw new Error(`DB保存エラー: ${dbError.message}`);
    }

    return NextResponse.json({ cards: savedRows || rowsToUpsert });
  } catch (error: unknown) {
    console.error('一問一答生成エラー:', error);
    const message = error instanceof Error ? error.message : '一問一答の生成中にエラーが発生しました。';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

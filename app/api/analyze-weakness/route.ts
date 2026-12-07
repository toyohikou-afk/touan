import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';

export async function POST(req: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY が設定されていません。.env.local と Vercel の環境変数を確認してください。' },
        { status: 500 }
      );
    }

    const body = await req.json();
    const {
      totalAttempts = 0,
      accuracy = 0,
      daysLeft = 0,
      dailyQuota = 0,
      subjectBreakdown = '',
      weakQuestions = '',
    } = body;

    const ai = new GoogleGenAI({ apiKey });

    const prompt = `あなたは司法試験・予備試験の専属学習コーチです。以下の短答式演習の集計データと未克服（誤答）問題をもとに、受験生向けの「弱点傾向分析と重点対策レポート」を日本語で作成してください。

【現在の学習データ】
- 累計回答数: ${totalAttempts}回 / 正答率: ${accuracy}%
- 2027年5月16日（短答本番目安）まで残り: ${daysLeft}日（1日目標ペース: ${dailyQuota}問）
- 科目別の未克服数:
${subjectBreakdown || 'データなし'}

【未克服・誤答問題（抜粋）】
${weakQuestions || '現在、未克服問題はありません'}

【出力構成（簡潔・実践的に）】
1. **現状ペースと正答率の診断**（本番までの残り日数を踏まえた客観評価）
2. **弱点傾向の法的分析**（誤答問題から読み取れる、条文要件の取りこぼし・判例の規範定立や当てはめ基準で混同しやすいポイント）
3. **今週の重点対策アクション（3点）**（優先して復習すべき条文・判例および論文用の論証カード化すべきテーマ）`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });

    return NextResponse.json({
      report: response.text ?? 'レポートを生成できませんでした。',
    });
  } catch (error: unknown) {
    console.error('Gemini API 分析エラー:', error);
    const message = error instanceof Error ? error.message : 'AI分析中にエラーが発生しました。';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

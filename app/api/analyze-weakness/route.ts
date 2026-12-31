import { isAdminRequest } from '@/lib/adminAuth';
import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';

export async function POST(req: Request) {
  if (!isAdminRequest(req)) {
    return new Response(
      JSON.stringify({ error: '管理者認証が必要です' }),
      { status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'GEMINI_API_KEY が未設定です。.env.local と Vercel の環境変数を確認してください。' },
        { status: 500 }
      );
    }

    const { totalAttempts = 0, accuracy = 0, daysLeft = 0, dailyQuota = 0, subjectBreakdown = '', weakQuestions = '' } = await req.json();
    const ai = new GoogleGenAI({ apiKey });

    const prompt = `あなたは司法試験・予備試験の専属学習コーチです。以下の短答演習データをもとに「弱点傾向分析と重点対策レポート」を作成してください。

【学習データ】
- 累計回答数: ${totalAttempts}回 / 正答率: ${accuracy}%
- 2027年5月16日まで残り: ${daysLeft}日（1日目標ペース: ${dailyQuota}問）
- 科目別の未克服数:
${subjectBreakdown || 'データなし'}

【未克服・誤答問題（抜粋）】
${weakQuestions || '現在、未克服問題はありません'}

【出力構成】
1. 現状ペースと正答率の診断
2. 弱点傾向の法的分析（条文要件・判例の規範定立や当てはめ基準で混同しやすいポイント）
3. 今週の重点対策アクション（3点）`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
    });

    return NextResponse.json({ report: response.text ?? 'レポートを生成できませんでした。' });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'AI分析中にエラーが発生しました。';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

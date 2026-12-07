'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';

const SYNC_ROW_ID = 'tanto_30_user';

type StudyLog = { id: number; question_id: number; subject: string; is_correct: boolean; answered_at: string };
type QuestionSummary = { id: number; subject: string; year: string | null; question_num: string | number | null; question_text: string | null };
type ReviewItem = { questionId: number; subject: string; title: string; preview: string; fullSnippet: string; priority: 'HIGH' | 'MEDIUM'; reason: string; daysSince: number | null };
type DailyStat = { dateLabel: string; total: number; correct: number };

export default function ProgressPage() {
  const [loading, setLoading] = useState(true);
  const [syncState, setSyncState] = useState<any>(null);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [subjectTotalMap, setSubjectTotalMap] = useState<{ [s: string]: number }>({});
  const [subjectMistakeMap, setSubjectMistakeMap] = useState<{ [s: string]: number }>({});
  const [totalQuestions, setTotalQuestions] = useState<number>(0);
  const [dailyStats, setDailyStats] = useState<DailyStat[]>([]);
  const [todayCount, setTodayCount] = useState<number>(0);
  const [reviewList, setReviewList] = useState<ReviewItem[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiReport, setAiReport] = useState<string>('');
  const [aiError, setAiError] = useState<string>('');

  useEffect(() => {
    const buildDashboard = async () => {
      try {
        const { data: stateData } = await supabase.from('tantou_sync_state').select('*').eq('id', SYNC_ROW_ID).maybeSingle();
        setSyncState(stateData);
        const mistakeIds: number[] = Array.isArray(stateData?.mistake_ids) ? stateData.mistake_ids : [];

        const { data: qData } = await supabase.from('tantou_questions').select('id, subject, year, question_num, question_text').neq('answer', '');
        const questions: QuestionSummary[] = qData ?? [];
        setTotalQuestions(questions.length);

        const qMap = new Map<number, QuestionSummary>();
        const subjTotals: { [s: string]: number } = {};
        const subjMistakes: { [s: string]: number } = {};
        const mistakeSet = new Set<number>(mistakeIds);

        for (const q of questions) {
          qMap.set(q.id, q);
          const subj = q.subject || '未分類';
          subjTotals[subj] = (subjTotals[subj] ?? 0) + 1;
          if (mistakeSet.has(q.id)) subjMistakes[subj] = (subjMistakes[subj] ?? 0) + 1;
        }
        setSubjects(Object.keys(subjTotals).sort());
        setSubjectTotalMap(subjTotals);
        setSubjectMistakeMap(subjMistakes);

        const { data: logData, error: logError } = await supabase
          .from('tantou_study_logs')
          .select('id, question_id, subject, is_correct, answered_at')
          .eq('user_id', SYNC_ROW_ID)
          .order('answered_at', { ascending: false })
          .limit(1000);
        const logs: StudyLog[] = !logError && logData ? logData : [];

        const now = new Date();
        const dayMap = new Map<string, { total: number; correct: number }>();
        const orderedKeys: { key: string; label: string }[] = [];
        for (let i = 6; i >= 0; i--) {
          const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
          const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
          dayMap.set(key, { total: 0, correct: 0 });
          orderedKeys.push({ key, label: `${d.getMonth() + 1}/${d.getDate()}` });
        }

        const latestByQuestion = new Map<number, StudyLog>();
        const wrongCountByQuestion = new Map<number, number>();
        for (const log of logs) {
          const d = new Date(log.answered_at);
          const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
          const bucket = dayMap.get(key);
          if (bucket) {
            bucket.total += 1;
            if (log.is_correct) bucket.correct += 1;
          }
          if (!latestByQuestion.has(log.question_id)) latestByQuestion.set(log.question_id, log);
          if (!log.is_correct) wrongCountByQuestion.set(log.question_id, (wrongCountByQuestion.get(log.question_id) ?? 0) + 1);
        }

        setTodayCount(dayMap.get(orderedKeys[orderedKeys.length - 1].key)?.total ?? 0);
        setDailyStats(orderedKeys.map(({ key, label }) => ({ dateLabel: label, total: dayMap.get(key)?.total ?? 0, correct: dayMap.get(key)?.correct ?? 0 })));

        const extracted: ReviewItem[] = [];
        for (const qid of mistakeIds) {
          const meta = qMap.get(qid);
          const lastLog = latestByQuestion.get(qid);
          const wrongTimes = wrongCountByQuestion.get(qid) ?? 1;
          const daysSince = lastLog ? Math.floor((now.getTime() - new Date(lastLog.answered_at).getTime()) / 86400000) : null;
          const cleanText = (meta?.question_text || '').replace(/\s+/g, ' ');
          extracted.push({
            questionId: qid,
            subject: meta?.subject || '未分類',
            title: meta ? `${meta.year ? `(${meta.year}) ` : ''}第${meta.question_num ?? '-'}問` : `問題 ID: ${qid}`,
            preview: cleanText.slice(0, 52) + '...',
            fullSnippet: cleanText.slice(0, 260),
            priority: 'HIGH',
            reason: daysSince !== null ? `未克服（誤答${wrongTimes}回・${daysSince === 0 ? '本日演習' : `${daysSince}日前`}）` : '未克服リスト登録済',
            daysSince,
          });
        }
        for (const [qid, lastLog] of latestByQuestion.entries()) {
          if (mistakeSet.has(qid)) continue;
          const daysSince = Math.floor((now.getTime() - new Date(lastLog.answered_at).getTime()) / 86400000);
          if (daysSince >= 7) {
            const meta = qMap.get(qid);
            const cleanText = (meta?.question_text || '').replace(/\s+/g, ' ');
            extracted.push({
              questionId: qid,
              subject: meta?.subject || lastLog.subject || '未分類',
              title: meta ? `${meta.year ? `(${meta.year}) ` : ''}第${meta.question_num ?? '-'}問` : `問題 ID: ${qid}`,
              preview: cleanText.slice(0, 52) + '...',
              fullSnippet: cleanText.slice(0, 260),
              priority: 'MEDIUM',
              reason: `忘却予防（前回演習から${daysSince}日経過）`,
              daysSince,
            });
          }
        }
        extracted.sort((a, b) => (a.priority !== b.priority ? (a.priority === 'HIGH' ? -1 : 1) : (b.daysSince ?? 999) - (a.daysSince ?? 999)));
        setReviewList(extracted.slice(0, 15));
      } catch (err) {
        console.error('進捗集計エラー:', err);
      } finally {
        setLoading(false);
      }
    };
    buildDashboard();
  }, []);
  const totalAttempts = syncState?.total_attempts ?? 0;
  const correctAttempts = syncState?.correct_attempts ?? 0;
  const accuracy = totalAttempts > 0 ? Math.round((correctAttempts / totalAttempts) * 100) : 0;
  const totalMistakes = Object.values(subjectMistakeMap).reduce((a, b) => a + b, 0);
  const daysLeft = Math.max(1, Math.ceil((new Date('2027-05-16').getTime() - new Date().getTime()) / 86400000));
  const dailyQuota = Math.ceil(totalQuestions / daysLeft);
  const maxDailyTotal = Math.max(5, ...dailyStats.map((d) => d.total));

  const handleRunAiAnalysis = async () => {
    setAnalyzing(true);
    setAiError('');
    try {
      const subjectBreakdown = subjects.map((s) => `- ${s}: 未克服 ${subjectMistakeMap[s] ?? 0}問 / 全${subjectTotalMap[s] ?? 0}問`).join('\n');
      const weakQuestions = reviewList.filter((r) => r.priority === 'HIGH').slice(0, 8).map((item, idx) => `${idx + 1}. 【${item.subject}】${item.title}: ${item.fullSnippet}`).join('\n');
      const res = await fetch('/api/analyze-weakness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalAttempts, accuracy, daysLeft, dailyQuota, subjectBreakdown, weakQuestions }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI分析に失敗しました');
      setAiReport(data.report);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : '通信エラーが発生しました');
    } finally {
      setAnalyzing(false);
    }
  };

  if (loading) return <div style={{ padding: '40px', textAlign: 'center', fontFamily: 'sans-serif', color: '#475569' }}>学習データを自動集計しています...</div>;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc', color: '#0f172a', padding: '32px 16px', fontFamily: 'sans-serif' }}>
      <div style={{ maxWidth: '820px', margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
          <h1 style={{ fontSize: '24px', fontWeight: 'bold', color: '#1e293b', margin: 0 }}>📊 学習進捗・自動復習スケジュール</h1>
          <Link href="/tantou" style={{ padding: '10px 18px', backgroundColor: '#2563eb', color: '#ffffff', fontWeight: 'bold', fontSize: '14px', borderRadius: '8px', textDecoration: 'none' }}>📝 短答演習へ戻る</Link>
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '18px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569' }}>学習サマリー＆本日の目標ペース</span>
            <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#2563eb', backgroundColor: '#eff6ff', padding: '4px 10px', borderRadius: '9999px' }}>2027年5月16日まで残り {daysLeft} 日（1日目安: {dailyQuota} 問）</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
            <div style={{ padding: '12px', backgroundColor: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe' }}><div style={{ fontSize: '12px', color: '#1e40af', fontWeight: 'bold' }}>本日の演習数</div><div style={{ fontSize: '22px', fontWeight: 'bold', color: '#1d4ed8' }}>{todayCount} <span style={{ fontSize: '13px', fontWeight: 'normal' }}>/ {dailyQuota} 問</span></div></div>
            <div style={{ padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}><div style={{ fontSize: '12px', color: '#64748b' }}>累計回答数</div><div style={{ fontSize: '22px', fontWeight: 'bold', color: '#1e293b' }}>{totalAttempts} 回</div></div>
            <div style={{ padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}><div style={{ fontSize: '12px', color: '#64748b' }}>累計正答率</div><div style={{ fontSize: '22px', fontWeight: 'bold', color: '#16a34a' }}>{accuracy}%</div></div>
            <div style={{ padding: '12px', backgroundColor: '#fef2f2', borderRadius: '8px', border: '1px solid #fecaca' }}><div style={{ fontSize: '12px', color: '#991b1b', fontWeight: 'bold' }}>未克服（要復習）</div><div style={{ fontSize: '22px', fontWeight: 'bold', color: '#dc2626' }}>{totalMistakes} 問</div></div>
          </div>
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '18px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #ddd6fe', marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#4c1d95' }}>✨ AIコーチによる弱点傾向・重点対策レポート</div>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>集計済みの科目別未克服数と誤答問題文を Gemini API で横断分析します</div>
            </div>
            <button type="button" onClick={handleRunAiAnalysis} disabled={analyzing} style={{ padding: '10px 18px', background: analyzing ? '#94a3b8' : 'linear-gradient(to right, #4f46e5, #7c3aed)', color: '#ffffff', fontWeight: 'bold', fontSize: '13px', borderRadius: '8px', border: 'none', cursor: analyzing ? 'not-allowed' : 'pointer' }}>
              {analyzing ? '⏳ Gemini API で分析中...' : '✨ 弱点傾向と対策を自動生成'}
            </button>
          </div>
          {aiError && <div style={{ marginTop: '14px', padding: '12px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', fontSize: '13px' }}>⚠️ {aiError}</div>}
          {aiReport && (
            <div style={{ marginTop: '16px', padding: '16px', backgroundColor: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#6b21a8' }}>📋 生成された分析レポート</span>
                <button type="button" onClick={() => { navigator.clipboard.writeText(aiReport); alert('✅ コピーしました'); }} style={{ padding: '4px 10px', fontSize: '11px', fontWeight: 'bold', backgroundColor: '#ffffff', color: '#6b21a8', border: '1px solid #d8b4fe', borderRadius: '6px', cursor: 'pointer' }}>コピーする</button>
              </div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: '14px', lineHeight: '1.75', color: '#1e293b' }}>{aiReport}</div>
            </div>
          )}
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '18px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
          <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569', marginBottom: '14px' }}>直近7日間の日別演習推移（自動記録ログ）</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '8px', alignItems: 'end', height: '130px', paddingTop: '16px' }}>
            {dailyStats.map((day) => {
              const barHeight = day.total > 0 ? Math.max(12, Math.round((day.total / maxDailyTotal) * 90)) : 4;
              return (
                <div key={day.dateLabel} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 'bold', color: day.total > 0 ? '#1d4ed8' : '#94a3b8' }}>{day.total}問</span>
                  <div style={{ width: '100%', maxWidth: '36px', height: `${barHeight}px`, backgroundColor: day.total > 0 ? '#3b82f6' : '#e2e8f0', borderRadius: '6px 6px 0 0' }} />
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 'bold' }}>{day.dateLabel}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '18px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
          <div style={{ fontSize: '15px', fontWeight: 'bold', color: '#1e293b', marginBottom: '12px' }}>🎯 今日の自動抽出・優先復習リスト（上位{reviewList.length}件）</div>
          {reviewList.length === 0 ? (
            <p style={{ fontSize: '14px', color: '#64748b', margin: '12px 0' }}>現在、優先復習対象の問題はありません。短答演習画面で新しい問題を解き進めてください！</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {reviewList.map((item) => (
                <div key={item.questionId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '12px 14px', borderRadius: '8px', border: item.priority === 'HIGH' ? '1px solid #fecaca' : '1px solid #fde68a', backgroundColor: item.priority === 'HIGH' ? '#fef2f2' : '#fffbeb', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: '220px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '11px', fontWeight: 'bold', padding: '2px 8px', borderRadius: '4px', backgroundColor: item.priority === 'HIGH' ? '#dc2626' : '#d97706', color: '#ffffff' }}>{item.priority === 'HIGH' ? '優先度：高' : '忘却予防'}</span>
                      <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e40af', backgroundColor: '#dbeafe', padding: '2px 8px', borderRadius: '4px' }}>{item.subject}</span>
                      <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#1e293b' }}>{item.title}</span>
                      <span style={{ fontSize: '12px', color: '#64748b' }}>({item.reason})</span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#475569' }}>{item.preview}</div>
                  </div>
                  <Link href={`/tantou?qid=${item.questionId}`} style={{ padding: '8px 14px', backgroundColor: '#2563eb', color: '#ffffff', fontSize: '12px', fontWeight: 'bold', borderRadius: '6px', textDecoration: 'none', whiteSpace: 'nowrap' }}>▶ 今すぐ復習する</Link>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '18px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569', marginBottom: '12px' }}>科目別の登録問題数と未克服内訳</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {subjects.map((subject) => {
              const total = subjectTotalMap[subject] ?? 0;
              const mistakes = subjectMistakeMap[subject] ?? 0;
              const clearRate = total > 0 ? Math.max(0, Math.round(((total - mistakes) / total) * 100)) : 100;
              return (
                <div key={subject} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <span style={{ width: '110px', fontSize: '13px', fontWeight: 'bold', color: '#1e293b', flexShrink: 0 }}>{subject}</span>
                  <div style={{ flex: 1, backgroundColor: '#fee2e2', borderRadius: '4px', height: '14px', overflow: 'hidden' }}><div style={{ width: `${clearRate}%`, backgroundColor: '#16a34a', height: '100%' }} /></div>
                  <span style={{ width: '130px', textAlign: 'right', fontSize: '12px', fontWeight: 'bold', color: '#475569' }}>未克服 {mistakes} / {total} 問</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

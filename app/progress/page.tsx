'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';

const ProgressPage = () => {
  const [syncState, setSyncState] = useState<any>(null);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [mistakeCounts, setMistakeCounts] = useState<{ [subject: string]: number }>({});
  const [totalQuestions, setTotalQuestions] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const loadAllData = async () => {
      try {
        // 1. 学習状態の取得
        const { data: stateData, error: stateError } = await supabase
          .from('tantou_sync_state')
          .select('*')
          .eq('id', 'tanto_30_user')
          .maybeSingle();

        if (stateError) throw stateError;
        setSyncState(stateData);

        // 2. 科目一覧と全問題数の取得
        const { data: subjectData, error: subjectError } = await supabase
          .from('tantou_questions')
          .select('subject')
          .neq('answer', '');

        if (subjectError) throw subjectError;

        const uniqueSubjects = Array.from(
          new Set((subjectData ?? []).map((d) => d.subject).filter(Boolean))
        ).sort() as string[];
        setSubjects(uniqueSubjects);

        const { count: totalCount, error: countError } = await supabase
          .from('tantou_questions')
          .select('*', { count: 'exact', head: true })
          .neq('answer', '');

        if (countError) throw countError;
        setTotalQuestions(totalCount ?? 0);

        // 3. 科目別の間違い問題数を集計
        const mistakeIds = Array.isArray(stateData?.mistake_ids) ? stateData.mistake_ids : [];
        const counts: { [subject: string]: number } = {};

        if (mistakeIds.length > 0) {
          for (const subject of uniqueSubjects) {
            const { count: mistakeCount, error: mError } = await supabase
              .from('tantou_questions')
              .select('*', { count: 'exact', head: true })
              .eq('subject', subject)
              .in('id', mistakeIds);

            if (mError) throw mError;
            counts[subject] = mistakeCount ?? 0;
          }
        } else {
          for (const subject of uniqueSubjects) {
            counts[subject] = 0;
          }
        }

        setMistakeCounts(counts);
      } catch (err) {
        console.error('進捗データの読み込みに失敗しました:', err);
      } finally {
        setLoading(false);
      }
    };

    loadAllData();
  }, []);

  if (loading) {
    return <div style={{ padding: '32px', fontFamily: 'sans-serif' }}>読み込み中...</div>;
  }

  const totalAttempts = syncState?.total_attempts ?? 0;
  const correctAttempts = syncState?.correct_attempts ?? 0;
  const accuracy = totalAttempts > 0 ? Math.round((correctAttempts / totalAttempts) * 100) : 0;
  const updatedAtText = syncState?.updated_at
    ? new Date(syncState.updated_at).toLocaleString('ja-JP')
    : '未記録';

  const today = new Date();
  const targetDate = new Date('2027-05-16');
  const timeLeft = targetDate.getTime() - today.getTime();
  const daysLeft = Math.max(1, Math.ceil(timeLeft / (1000 * 60 * 60 * 24)));
  const targetAttemptsPerDay = Math.ceil(totalQuestions / daysLeft);
  const totalMistakes = Object.values(mistakeCounts).reduce((sum, n) => sum + n, 0);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc', color: '#0f172a', padding: '32px 16px', fontFamily: 'sans-serif' }}>
      <div style={{ maxWidth: '768px', margin: '0 auto' }}>
        <h1 style={{ fontSize: '24px', fontWeight: 'bold', color: '#1e293b', marginBottom: '20px' }}>
          学習進捗と復習スケジュール
        </h1>

        {/* 全体サマリー */}
        <div style={{ backgroundColor: '#ffffff', padding: '16px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
          <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569', marginBottom: '12px' }}>全体サマリー</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
            <div style={{ padding: '10px', backgroundColor: '#f8fafc', borderRadius: '8px' }}>
              <div style={{ fontSize: '12px', color: '#64748b' }}>総回答回数</div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#1e293b' }}>{totalAttempts} 回</div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#f8fafc', borderRadius: '8px' }}>
              <div style={{ fontSize: '12px', color: '#64748b' }}>正解回数</div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#16a34a' }}>{correctAttempts} 回</div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#f8fafc', borderRadius: '8px' }}>
              <div style={{ fontSize: '12px', color: '#64748b' }}>正答率</div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#2563eb' }}>{accuracy}%</div>
            </div>
            <div style={{ padding: '10px', backgroundColor: '#f8fafc', borderRadius: '8px' }}>
              <div style={{ fontSize: '12px', color: '#64748b' }}>現在の未克服問題数</div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#dc2626' }}>{totalMistakes} 問</div>
            </div>
          </div>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '10px' }}>
            最終学習日時: {updatedAtText}
          </div>
        </div>

        {/* 科目別の未克服問題数 */}
        <div style={{ backgroundColor: '#ffffff', padding: '16px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px' }}>
          <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569', marginBottom: '12px' }}>
            科目別の未克服（復習対象）問題数
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {subjects.map((subject) => {
              const count = mistakeCounts[subject] ?? 0;
              const barPercent = totalMistakes > 0 ? Math.min(100, Math.round((count / totalMistakes) * 100)) : 0;
              return (
                <div key={subject} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <span style={{ width: '110px', fontSize: '14px', fontWeight: 'bold', color: '#1e293b', flexShrink: 0 }}>
                    {subject}
                  </span>
                  <div style={{ flex: 1, backgroundColor: '#e2e8f0', borderRadius: '4px', height: '16px', overflow: 'hidden' }}>
                    <div style={{ width: `${barPercent}%`, backgroundColor: '#dc2626', height: '100%', borderRadius: '4px' }} />
                  </div>
                  <span style={{ width: '56px', textAlign: 'right', fontSize: '14px', fontWeight: 'bold', color: '#475569' }}>
                    {count} 問
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 本番までのペース管理 */}
        <div style={{ backgroundColor: '#ffffff', padding: '16px 20px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '24px' }}>
          <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569', marginBottom: '12px' }}>
            本番（2027年5月16日目安）までのペース管理
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '24px' }}>
            <div>
              <span style={{ fontSize: '13px', color: '#64748b' }}>登録問題数: </span>
              <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{totalQuestions} 問</span>
            </div>
            <div>
              <span style={{ fontSize: '13px', color: '#64748b' }}>残り日数: </span>
              <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{daysLeft} 日</span>
            </div>
            <div>
              <span style={{ fontSize: '13px', color: '#64748b' }}>1日あたりの目標演習数（1周目安）: </span>
              <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#2563eb' }}>{targetAttemptsPerDay} 問 / 日</span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Link
            href="/tantou"
            style={{ padding: '12px 24px', backgroundColor: '#2563eb', color: '#ffffff', fontWeight: 'bold', borderRadius: '8px', textDecoration: 'none' }}
          >
            短答演習画面へ戻る
          </Link>
        </div>
      </div>
    </div>
  );
};

export default ProgressPage;

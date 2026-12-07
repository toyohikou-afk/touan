// app/progress/page.tsx
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';

const ProgressPage = () => {
  const [syncState, setSyncState] = useState<any>(null);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [mistakeCounts, setMistakeCounts] = useState<{ [subject: string]: number }>({});
  const [totalQuestions, setTotalQuestions] = useState<number>(0);

  useEffect(() => {
    const loadSyncState = async () => {
      const { data, error } = await supabase
        .from('tantou_sync_state')
        .select('*')
        .eq('id', 'tanto_30_user')
        .maybeSingle();

      if (error) throw error;

      setSyncState(data);
    };

    const loadSubjects = async () => {
      const { data, error } = await supabase
        .from('tantou_questions')
        .select('subject')
        .neq('answer', '');
      if (error) throw error;

      const uniqueSubjects = Array.from(new Set(data.map((d) => d.subject).filter(Boolean))).sort();
      setSubjects(uniqueSubjects);

      // Load total questions
      const { count, error: countError } = await supabase
        .from('tantou_questions')
        .select('*', { count: 'exact', head: true })
        .neq('answer', '');
      if (countError) throw countError;

      setTotalQuestions(count);
    };

    const loadMistakeCounts = async () => {
      const { data, error } = await supabase
        .from('tantou_sync_state')
        .select('mistake_ids')
        .eq('id', 'tanto_30_user')
        .maybeSingle();

      if (error) throw error;

      const mistakeIds = data?.mistake_ids as number[];
      const counts: { [subject: string]: number } = {};

      for (const subject of subjects) {
        const { count, error: countError } = await supabase
          .from('tantou_questions')
          .select('*', { count: 'exact', head: true })
          .eq('subject', subject)
          .in('id', mistakeIds);
        if (countError) throw countError;

        counts[subject] = count;
      }

      setMistakeCounts(counts);
    };

    loadSyncState();
    loadSubjects();
    loadMistakeCounts();
  }, [subjects]);

  if (!syncState) return <div>Loading...</div>;

  const today = new Date();
  const targetDate = new Date('2027-05-16');
  const timeLeft = targetDate - today;
  const daysLeft = Math.ceil(timeLeft / (1000 * 60 * 60 * 24));
  const targetAttemptsPerDay = Math.round(totalQuestions / daysLeft);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc', color: '#0f172a', padding: '32px 16px', fontFamily: 'sans-serif' }}>
      <div style={{ maxWidth: '768px', margin: '0 auto' }}>
        <h1 style={{ fontSize: '24px', fontWeight: 'bold', color: '#1e293b', margin: 0 }}>学習進捗と復習スケジュール</h1>

        <div style={{ backgroundColor: '#ffffff', padding: '12px 16px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#ffffff', padding: '6px 12px', borderRadius: '8px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
              <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#475569' }}>全体サマリー</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>総回答回数:</span>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{syncState.total_attempts}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>正解回数:</span>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{syncState.correct_attempts}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>正答率:</span>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{syncState.total_attempts > 0 ? `${Math.round((syncState.correct_attempts / syncState.total_attempts) * 100)}%` : '0%'}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>最終学習日時:</span>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{new Date(syncState.updated_at).toLocaleString('ja-JP')}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '12px 16px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#ffffff', padding: '6px 12px', borderRadius: '8px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
              <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#475569' }}>科目別の状況＆自動復習スケジュール</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {subjects.map((subject) => (
                  <div key={subject} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{subject}:</span>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <div style={{ width: '100%', backgroundColor: '#e2e8f0', borderRadius: '4px', height: '20px' }}>
                        <div style={{ width: `${(mistakeCounts[subject] / totalQuestions) * 100}%`, backgroundColor: '#d9302c', height: '100%', borderRadius: '4px' }}></div>
                      </div>
                      <span style={{ fontSize: '14px', fontWeight: 'bold', color: '#475569' }}>{mistakeCounts[subject]} 問</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div style={{ backgroundColor: '#ffffff', padding: '12px 16px', borderRadius: '12px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', marginBottom: '20px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#ffffff', padding: '6px 12px', borderRadius: '8px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0' }}>
              <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#475569' }}>本番までのペース管理</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>残り日数:</span>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{daysLeft} 日</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>1日あたりの目標演習数:</span>
                  <span style={{ fontSize: '16px', fontWeight: 'bold', color: '#1e293b' }}>{targetAttemptsPerDay} 問</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', marginTop: '20px' }}>
          <Link href="/tantou" style={{ padding: '10px 20px', backgroundColor: '#2563eb', color: '#ffffff', fontWeight: 'bold', borderRadius: '8px', border: 'none', cursor: 'pointer' }}>
            短答演習画面へ
          </Link>
        </div>
      </div>
    </div>
  );
};

export default ProgressPage;

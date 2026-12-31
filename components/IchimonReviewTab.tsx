'use client';
import React, { useState, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { useIsAdmin } from '@/components/AdminContext';

type Props = {
  cards: any[];
  setCards: React.Dispatch<React.SetStateAction<any[]>>;
  textScale: 'normal' | 'medium' | 'large';
  onBackToTantou: () => void;
};

export default function IchimonReviewTab({ cards, setCards, textScale, onBackToTantou }: Props) {
  const { isAdmin } = useIsAdmin();
  const [subject, setSubject] = useState('ALL');
  const [impFilter, setImpFilter] = useState('ALL');
  const [onlyUnmastered, setOnlyUnmastered] = useState(true);
  const [idx, setIdx] = useState(0);
  const [answered, setAnswered] = useState(false);
  const [choice, setChoice] = useState<boolean | null>(null);

  const qFont = textScale === 'large' ? '24px' : textScale === 'medium' ? '20px' : '16px';
  const eFont = textScale === 'large' ? '21px' : textScale === 'medium' ? '18px' : '15px';

  const subjects = useMemo(() => Array.from(new Set(cards.map((c) => c.subject).filter(Boolean))).sort(), [cards]);

  const filtered = useMemo(() => {
    const order: Record<string, number> = { A: 1, B: 2, C: 3 };
    return cards
      .filter((c) => {
        if (subject !== 'ALL' && c.subject !== subject) return false;
        if (onlyUnmastered && c.is_mastered) return false;
        const imp = (c.importance || 'B').toUpperCase();
        if (impFilter === 'A' && imp !== 'A') return false;
        if (impFilter === 'AB' && imp !== 'A' && imp !== 'B') return false;
        return true;
      })
      .sort((a, b) => (order[(a.importance || 'B').toUpperCase()] ?? 2) - (order[(b.importance || 'B').toUpperCase()] ?? 2));
  }, [cards, subject, onlyUnmastered, impFilter]);

  const current = filtered.length > 0 ? filtered[Math.min(idx, filtered.length - 1)] : null;

  const handleAnswer = async (val: boolean) => {
    if (!current) return;
    setChoice(val);
    setAnswered(true);
    const nextCount = (current.review_count || 0) + 1;
    if (isAdmin) {
      await supabase.from('tantou_ichimon_cards').update({ review_count: nextCount }).eq('id', current.id);
    }
    setCards((prev) => prev.map((c) => (c.id === current.id ? { ...c, review_count: nextCount } : c)));
  };

  const toggleMastered = async (card: any) => {
    if (!isAdmin) return;
    const nextVal = !card.is_mastered;
    await supabase.from('tantou_ichimon_cards').update({ is_mastered: nextVal }).eq('id', card.id);
    setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, is_mastered: nextVal } : c)));
    if (nextVal && onlyUnmastered) { setAnswered(false); setChoice(null); }
  };

  const deleteCard = async (id: number) => {
    if (!isAdmin) return;
    if (!confirm('この一問一答を削除しますか？')) return;
    await supabase.from('tantou_ichimon_cards').delete().eq('id', id);
    setCards((prev) => prev.filter((c) => c.id !== id));
    setAnswered(false);
    setChoice(null);
  };

  const resetView = () => { setIdx(0); setAnswered(false); setChoice(null); };
  const imp = (current?.importance || 'B').toUpperCase();
  const badge = imp === 'A'
    ? { bg: '#fee2e2', color: '#b91c1c', border: '1px solid #fca5a5', label: '🔴 重要度 A（最重要）' }
    : imp === 'C'
    ? { bg: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', label: '⚪ 重要度 C（発展）' }
    : { bg: '#fef3c7', color: '#b45309', border: '1px solid #fcd34d', label: '🟡 重要度 B（重要）' };

  return (
    <div>
      <div style={{ background: '#fff', padding: '12px 16px', borderRadius: '10px', marginBottom: '15px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between', border: '2px solid #f59e0b' }}>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={subject} onChange={(e) => { setSubject(e.target.value); resetView(); }} style={{ padding: '6px 10px', borderRadius: '5px', border: '1px solid #f59e0b', fontSize: '14px', fontWeight: 'bold' }}>
            <option value="ALL">📚 すべての科目 ({cards.length}問)</option>
            {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={impFilter} onChange={(e) => { setImpFilter(e.target.value); resetView(); }} style={{ padding: '6px 10px', borderRadius: '5px', border: '1px solid #f59e0b', fontSize: '13px', fontWeight: 'bold' }}>
            <option value="ALL">⭐ すべての重要度</option>
            <option value="A">🔴 重要度 A（最重要）</option>
            <option value="AB">🟡 重要度 A・B</option>
          </select>
          <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#b45309', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', background: onlyUnmastered ? '#fef3c7' : 'transparent', padding: '4px 8px', borderRadius: '5px' }}>
            <input type="checkbox" checked={onlyUnmastered} onChange={(e) => { setOnlyUnmastered(e.target.checked); resetView(); }} />
            🔥 未克服のみ ({cards.filter((c) => !c.is_mastered).length}件)
          </label>
        </div>
        <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#475569' }}>
          克服済: <span style={{ color: '#16a34a' }}>{cards.filter((c) => c.is_mastered).length}</span> / 全 {cards.length} 肢
        </div>
      </div>

      {!current ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', background: '#fff', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
          <p style={{ fontSize: '16px', fontWeight: 'bold', color: '#334155', marginBottom: '12px' }}>
            {cards.length === 0 ? 'まだ登録された一問一答がありません。' : 'この条件の未克服問題はありません！🎉'}
          </p>
          <p style={{ fontSize: '13px', color: '#64748b', marginBottom: '16px' }}>「短答過去問」で不正解になると、重要度・法益解説付きで自動登録されます。</p>
          <button type="button" onClick={onBackToTantou} style={{ padding: '10px 20px', background: '#4a69bd', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>短答過去問へ戻る</button>
        </div>
      ) : (
        <div>
          <div style={{ background: '#fff', padding: '20px', borderRadius: '12px', marginBottom: '15px', boxShadow: '0 2px 6px rgba(0,0,0,0.05)', borderLeft: current.is_mastered ? '5px solid #16a34a' : '5px solid #f59e0b' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ background: badge.bg, color: badge.color, border: badge.border, padding: '2px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold' }}>{badge.label}</span>
                <span style={{ background: '#fef3c7', color: '#92400e', padding: '2px 8px', borderRadius: '6px', fontSize: '12px', fontWeight: 'bold' }}>{current.subject}</span>
                <span style={{ fontWeight: 'bold', fontSize: '14px' }}>{current.year ? `(${current.year}) ` : ''}第{current.question_num}問 肢【{current.choice_label}】</span>
              </div>
              {isAdmin && (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" onClick={() => toggleMastered(current)} style={{ padding: '4px 10px', fontSize: '12px', fontWeight: 'bold', borderRadius: '6px', cursor: 'pointer', background: current.is_mastered ? '#dcfce7' : '#fffbeb', color: current.is_mastered ? '#166534' : '#b45309', border: '1px solid #fcd34d' }}>
                    {current.is_mastered ? '✅ 克服済' : '🔥 要復習'}
                  </button>
                  <button type="button" onClick={() => deleteCard(current.id)} style={{ padding: '4px 8px', fontSize: '11px', background: '#f1f5f9', color: '#64748b', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}>削除</button>
                </div>
              )}
            </div>
            {current.importance_reason && (
              <div style={{ fontSize: '12px', color: '#64748b', background: '#f8fafc', padding: '4px 10px', borderRadius: '6px', marginBottom: '10px', border: '1px solid #e2e8f0' }}>💡 重要度理由: {current.importance_reason}</div>
            )}
            <div style={{ fontSize: qFont, lineHeight: '1.8', whiteSpace: 'pre-wrap', color: '#1e293b' }}>{current.statement}</div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
            <button type="button" onClick={() => { setIdx((i) => Math.max(0, i - 1)); setAnswered(false); setChoice(null); }} disabled={idx === 0} style={{ padding: '8px 16px', borderRadius: '6px', background: idx === 0 ? '#dcdde1' : '#fff', border: '1px solid #b2bec3', fontWeight: 'bold', cursor: idx === 0 ? 'not-allowed' : 'pointer' }}>&lt; 前の肢</button>
            <span style={{ fontSize: '14px', fontWeight: 'bold', color: '#64748b' }}>{Math.min(idx + 1, filtered.length)} / {filtered.length}</span>
            <button type="button" onClick={() => { setIdx((i) => (i + 1 < filtered.length ? i + 1 : 0)); setAnswered(false); setChoice(null); }} style={{ padding: '8px 16px', borderRadius: '6px', background: '#fff', border: '1px solid #b2bec3', fontWeight: 'bold', cursor: 'pointer' }}>次の肢 &gt;</button>
          </div>

          {!answered ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', maxWidth: '460px', margin: '0 auto' }}>
              <button type="button" onClick={() => handleAnswer(true)} style={{ padding: '20px', fontSize: '22px', fontWeight: 'bold', background: '#fff', color: '#2563eb', border: '3px solid #2563eb', borderRadius: '12px', cursor: 'pointer' }}>⭕️ 正しい（○）</button>
              <button type="button" onClick={() => handleAnswer(false)} style={{ padding: '20px', fontSize: '22px', fontWeight: 'bold', background: '#fff', color: '#dc2626', border: '3px solid #dc2626', borderRadius: '12px', cursor: 'pointer' }}>❌ 誤り（×）</button>
            </div>
          ) : (
            <div style={{ background: '#fff', padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
              <div style={{ textAlign: 'center', marginBottom: '16px' }}>
                <p style={{ color: choice === current.is_true ? '#16a34a' : '#dc2626', fontSize: '26px', fontWeight: 'bold', margin: '0 0 6px 0' }}>{choice === current.is_true ? '⭕️ 正解！' : '❌ 不正解...'}</p>
                <p style={{ fontSize: '16px', fontWeight: 'bold', margin: 0 }}>正解は <span style={{ color: current.is_true ? '#2563eb' : '#dc2626' }}>{current.is_true ? '⭕️ 正しい（○）' : '❌ 誤り（×）'}</span> です</p>
              </div>
              <div style={{ background: '#ecfdf5', borderLeft: '5px solid #059669', padding: '14px', borderRadius: '8px', marginBottom: '12px' }}>
                <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#065f46', marginBottom: '4px' }}>🛡️ 【保護法益・法目的（制度趣旨）からの視点】</div>
                <div style={{ fontSize: eFont, lineHeight: '1.75', whiteSpace: 'pre-wrap', color: '#064e3b' }}>{current.legal_interest_purpose}</div>
              </div>
              <div style={{ background: '#f8fafc', borderLeft: '5px solid #4a69bd', padding: '14px', borderRadius: '8px', marginBottom: '16px' }}>
                <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#1e3a8a', marginBottom: '4px' }}>⚖️ 【判例の規範・当てはめ解説】</div>
                <div style={{ fontSize: eFont, lineHeight: '1.75', whiteSpace: 'pre-wrap', color: '#1e293b' }}>{current.explanation}</div>
              </div>
              <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                {isAdmin && (
                  <button type="button" onClick={() => toggleMastered(current)} style={{ padding: '12px 18px', borderRadius: '8px', border: '1px solid #16a34a', background: '#dcfce7', color: '#166534', fontWeight: 'bold', cursor: 'pointer' }}>{current.is_mastered ? '🔄 要復習に戻す' : '🎉 克服済みにする'}</button>
                )}
                <button type="button" onClick={() => { setIdx((i) => (i + 1 < filtered.length ? i + 1 : 0)); setAnswered(false); setChoice(null); }} style={{ padding: '12px 24px', borderRadius: '8px', border: 'none', background: '#4a69bd', color: '#fff', fontWeight: 'bold', cursor: 'pointer' }}>次の問題へ →</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

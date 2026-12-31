'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';

type FontSizeLevel = 'sm' | 'base' | 'lg' | 'xl';

const fontSizes: Record<FontSizeLevel, { title: string; text: string; sub: string; lh: string; label: string }> = {
  sm: { title: '16px', text: '13px', sub: '11px', lh: '1.6', label: '小' },
  base: { title: '18px', text: '15px', sub: '13px', lh: '1.75', label: '標準' },
  lg: { title: '21px', text: '17px', sub: '14px', lh: '1.85', label: '大' },
  xl: { title: '24px', text: '20px', sub: '16px', lh: '1.95', label: '特大' },
};

const SUBJECT_ORDER = [
  '憲法', '行政法', '民法', '商法', '民事訴訟法', '刑法', '刑事訴訟法',
  '民事実務', '刑事実務', '租税法', '経済法'
];

const practiceLinkStyle: React.CSSProperties = {
  padding: '4px 10px',
  backgroundColor: '#eff6ff',
  border: '1px solid #bfdbfe',
  borderRadius: '6px',
  fontSize: '11px',
  fontWeight: 'bold',
  color: '#1d4ed8',
  textDecoration: 'none',
};

const dashboardLinkStyle: React.CSSProperties = {
  padding: '4px 10px',
  backgroundColor: '#f8fafc',
  border: '1px solid #cbd5e1',
  borderRadius: '6px',
  fontSize: '11px',
  fontWeight: 'bold',
  color: '#334155',
  textDecoration: 'none',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px',
  fontSize: '14px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  boxSizing: 'border-box',
  color: '#0f172a',
  backgroundColor: '#ffffff',
  outline: 'none',
  fontFamily: 'inherit',
};

type Weakness = {
  id: string;
  subject: string;
  topic: string;
  legal_interest: string;
  norm: string;
  application_points: string;
  mastery_level: number;
  review_count: number;
  next_review_at: string;
};

export default function WeaknessReviewPage() {
  const [fontSize, setFontSize] = useState<FontSizeLevel>('base');
  const [adminQuery, setAdminQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'review' | 'create' | 'import'>('review');

  const [items, setItems] = useState<Weakness[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [showAnswer, setShowAnswer] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const targetIdRef = useRef<string | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);

  // 編集用ステート
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editForm, setEditForm] = useState({
    subject: '民法',
    topic: '',
    legal_interest: '',
    norm: '',
    application_points: '',
    mastery_level: 1,
  });
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  // 個別新規登録用ステート
  const [createForm, setCreateForm] = useState({
    subject: '商法',
    topic: '',
    legal_interest: '',
    norm: '',
    application_points: '',
    mastery_level: 1,
  });
  const [createStatus, setCreateStatus] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [isCreating, setIsCreating] = useState<boolean>(false);

  // JSON一括登録用ステート
  const [jsonInput, setJsonInput] = useState<string>('');
  const [importStatus, setImportStatus] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [isImporting, setIsImporting] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedFs = localStorage.getItem('touan_font_size') as FontSizeLevel;
      if (savedFs && fontSizes[savedFs]) {
        setFontSize(savedFs);
      }

      const params = new URLSearchParams(window.location.search);
      const admin = params.get('admin') || params.get('ADMIN');
      if (admin) {
        setAdminQuery(`?admin=${encodeURIComponent(admin)}`);
      }
      const idParam = params.get('id')?.trim();
      if (idParam) {
        targetIdRef.current = idParam;
        setActiveTab('review');
        setSelectedSubject('ALL');
      }
    }
  }, []);

  const changeFontSize = (level: FontSizeLevel) => {
    setFontSize(level);
    if (typeof window !== 'undefined') {
      localStorage.setItem('touan_font_size', level);
    }
  };

  const fetchWeaknesses = useCallback(async () => {
    setLoading(true);
    let query = supabase
      .from('weaknesses')
      .select('*')
      .order('mastery_level', { ascending: true })
      .order('next_review_at', { ascending: true });

    if (selectedSubject !== 'ALL') {
      query = query.eq('subject', selectedSubject);
    }

    const { data, error } = await query;
    if (!error && data) {
      setItems(data);
      const targetId = targetIdRef.current;
      if (targetId && selectedSubject === 'ALL') {
        targetIdRef.current = null;
        const foundIdx = data.findIndex(
          (item: { id?: string | number }) => String(item.id) === targetId
        );
        if (foundIdx >= 0) {
          setCurrentIndex(foundIdx);
          setActiveTab('review');
          setShowAnswer(false);
          setIsEditing(false);
          setLinkNotice(null);
        } else {
          setCurrentIndex(0);
          setShowAnswer(false);
          setIsEditing(false);
          setLinkNotice('指定された弱点カードが見つかりませんでした（削除済またはID変更の可能性があります）。');
        }
      } else {
        setCurrentIndex(0);
        setShowAnswer(false);
        setIsEditing(false);
      }
    }
    setLoading(false);
  }, [selectedSubject]);

  useEffect(() => {
    fetchWeaknesses();
  }, [fetchWeaknesses]);

  const handleRate = async (newLevel: 1 | 2 | 3) => {
    const current = items[currentIndex];
    if (!current) return;

    const now = new Date();
    if (newLevel === 1) now.setHours(now.getHours() + 1);
    if (newLevel === 2) now.setDate(now.getDate() + 2);
    if (newLevel === 3) now.setDate(now.getDate() + 7);

    const { error } = await supabase
      .from('weaknesses')
      .update({
        mastery_level: newLevel,
        review_count: current.review_count + 1,
        next_review_at: now.toISOString(),
      })
      .eq('id', current.id);

    if (!error) {
      setShowAnswer(false);
      setIsEditing(false);
      if (currentIndex + 1 < items.length) {
        setCurrentIndex((prev) => prev + 1);
      } else {
        fetchWeaknesses();
      }
    }
  };

  // 編集モード開始
  const handleStartEdit = () => {
    const current = items[currentIndex];
    if (!current) return;
    setEditForm({
      subject: current.subject,
      topic: current.topic,
      legal_interest: current.legal_interest || '',
      norm: current.norm || '',
      application_points: current.application_points || '',
      mastery_level: current.mastery_level || 1,
    });
    setIsEditing(true);
  };

  // 編集内容の保存（Update）
  const handleSaveEdit = async () => {
    const current = items[currentIndex];
    if (!current) return;
    if (!editForm.topic.trim()) {
      alert('論点名を入力してください。');
      return;
    }

    setIsSavingEdit(true);
    const { error } = await supabase
      .from('weaknesses')
      .update({
        subject: editForm.subject,
        topic: editForm.topic.trim(),
        legal_interest: editForm.legal_interest,
        norm: editForm.norm,
        application_points: editForm.application_points,
        mastery_level: Number(editForm.mastery_level) || 1,
      })
      .eq('id', current.id);

    setIsSavingEdit(false);

    if (error) {
      alert(`更新エラー: ${error.message}`);
      return;
    }

    const updatedItems = items.map((item) =>
      item.id === current.id
        ? {
            ...item,
            subject: editForm.subject,
            topic: editForm.topic.trim(),
            legal_interest: editForm.legal_interest,
            norm: editForm.norm,
            application_points: editForm.application_points,
            mastery_level: Number(editForm.mastery_level) || 1,
          }
        : item
    );
    setItems(updatedItems);
    setIsEditing(false);
    setShowAnswer(true);
  };

  // 削除（Delete）
  const handleDeleteItem = async (id: string) => {
    if (!confirm('この弱点カードをデータベースから削除しますか？')) return;
    const { error } = await supabase.from('weaknesses').delete().eq('id', id);
    if (!error) {
      const updated = items.filter((item) => item.id !== id);
      setItems(updated);
      setShowAnswer(false);
      setIsEditing(false);
      if (currentIndex >= updated.length && currentIndex > 0) {
        setCurrentIndex(currentIndex - 1);
      }
    }
  };

  // 1件ずつ新規登録（Create）
  const handleCreateSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateStatus(null);
    if (!createForm.topic.trim()) {
      setCreateStatus({ type: 'error', msg: '❌ 論点名を入力してください。' });
      return;
    }

    setIsCreating(true);
    const { error } = await supabase.from('weaknesses').insert([
      {
        subject: createForm.subject,
        topic: createForm.topic.trim(),
        legal_interest: createForm.legal_interest,
        norm: createForm.norm,
        application_points: createForm.application_points,
        mastery_level: Number(createForm.mastery_level) || 1,
        review_count: 0,
      },
    ]);
    setIsCreating(false);

    if (error) {
      setCreateStatus({ type: 'error', msg: `❌ 登録エラー: ${error.message}` });
      return;
    }

    setCreateStatus({ type: 'success', msg: '✅ 弱点カードを1件登録しました！' });
    setCreateForm({
      ...createForm,
      topic: '',
      legal_interest: '',
      norm: '',
      application_points: '',
      mastery_level: 1,
    });
    await fetchWeaknesses();
  };

  // JSON一括登録
  const handleImportJson = async () => {
    setImportStatus(null);
    setIsImporting(true);
    try {
      const cleaned = jsonInput
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();

      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('JSONは1件以上の配列形式（[ { ... } ]）である必要があります。');
      }

      const records = parsed.map((item) => ({
        subject: item.subject || '未分類',
        topic: item.topic || '無題の論点',
        legal_interest: item.legal_interest || '',
        norm: item.norm || '',
        application_points: item.application_points || '',
        mastery_level: Number(item.mastery_level) || 1,
      }));

      const { error } = await supabase.from('weaknesses').insert(records);
      if (error) throw error;

      setImportStatus({
        type: 'success',
        msg: `✅ ${records.length}件の弱点データをSupabaseに登録しました！`,
      });
      setJsonInput('');
      await fetchWeaknesses();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'JSONの解析または登録に失敗しました。';
      setImportStatus({ type: 'error', msg: `❌ ${message}` });
    } finally {
      setIsImporting(false);
    }
  };

  const currentItem = items[currentIndex];
  const currentFs = fontSizes[fontSize];

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f1f5f9', color: '#0f172a', display: 'flex', flexDirection: 'column', fontFamily: 'sans-serif' }}>
      
      <header style={{ minHeight: '48px', backgroundColor: '#ffffff', borderBottom: '1px solid #cbd5e1', padding: '8px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 1px 2px rgba(0,0,0,0.04)', flexWrap: 'wrap', gap: '8px', position: 'sticky', top: 0, zIndex: 20 }}>
        
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '18px' }}>🎯</span>
          <span style={{ fontSize: '14px', fontWeight: '900', color: '#0f172a' }}>
            2027予備試験 弱点DB
          </span>
          <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontWeight: 'bold' }}>
            登録: {items.length}件
          </span>

          <div style={{ display: 'flex', gap: '4px', marginLeft: '4px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setActiveTab('review')}
              style={{
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 'bold',
                borderRadius: '6px',
                border: activeTab === 'review' ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                backgroundColor: activeTab === 'review' ? '#2563eb' : '#ffffff',
                color: activeTab === 'review' ? '#ffffff' : '#475569',
                cursor: 'pointer',
              }}
            >
              📱 スマホ復習・編集
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateStatus(null);
                setActiveTab('create');
              }}
              style={{
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 'bold',
                borderRadius: '6px',
                border: activeTab === 'create' ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                backgroundColor: activeTab === 'create' ? '#2563eb' : '#ffffff',
                color: activeTab === 'create' ? '#ffffff' : '#475569',
                cursor: 'pointer',
              }}
            >
              ➕ 個別登録
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('import')}
              style={{
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 'bold',
                borderRadius: '6px',
                border: activeTab === 'import' ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                backgroundColor: activeTab === 'import' ? '#2563eb' : '#ffffff',
                color: activeTab === 'import' ? '#ffffff' : '#475569',
                cursor: 'pointer',
              }}
            >
              📥 JSON一括登録
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '2px 4px', gap: '2px' }}>
            <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#475569', marginRight: '3px' }}>🔍</span>
            {(['sm', 'base', 'lg', 'xl'] as FontSizeLevel[]).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => changeFontSize(level)}
                style={{
                  padding: '2px 6px',
                  fontSize: '11px',
                  fontWeight: 'bold',
                  borderRadius: '4px',
                  border: fontSize === level ? '1px solid #0284c7' : 'none',
                  backgroundColor: fontSize === level ? '#0284c7' : 'transparent',
                  color: fontSize === level ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                {fontSizes[level].label}
              </button>
            ))}
          </div>

          <Link href={`/practice${adminQuery}`} style={practiceLinkStyle}>
            ⚖️ 論文起案へ戻る
          </Link>

          <Link href={`/dashboard${adminQuery}`} style={dashboardLinkStyle}>
            📊 答案履歴
          </Link>
        </div>
      </header>

      <main style={{ flex: 1, maxWidth: '820px', width: '100%', margin: '0 auto', padding: '16px', boxSizing: 'border-box' }}>
        
        {/* タブ1：スマホ復習・編集・削除 */}
        {activeTab === 'review' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#64748b' }}>科目:</span>
                <select
                  value={selectedSubject}
                  onChange={(e) => {
                    setSelectedSubject(e.target.value);
                    setLinkNotice(null);
                  }}
                  style={{
                    fontSize: '13px',
                    fontWeight: 'bold',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: '1.5px solid #2563eb',
                    backgroundColor: '#eff6ff',
                    color: '#1d4ed8',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                >
                  <option value="ALL">全科目 ({items.length})</option>
                  {SUBJECT_ORDER.map((sub) => (
                    <option key={sub} value={sub}>{sub}</option>
                  ))}
                </select>
              </div>

              {items.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (currentIndex > 0) {
                        setCurrentIndex(currentIndex - 1);
                        setShowAnswer(false);
                        setIsEditing(false);
                      }
                    }}
                    disabled={currentIndex === 0}
                    style={{
                      padding: '4px 10px',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: currentIndex === 0 ? '#f1f5f9' : '#ffffff',
                      color: currentIndex === 0 ? '#94a3b8' : '#0f172a',
                      cursor: currentIndex === 0 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    &lt; 前へ
                  </button>
                  <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#1d4ed8' }}>
                    {currentIndex + 1} / {items.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (currentIndex < items.length - 1) {
                        setCurrentIndex(currentIndex + 1);
                        setShowAnswer(false);
                        setIsEditing(false);
                      }
                    }}
                    disabled={currentIndex === items.length - 1}
                    style={{
                      padding: '4px 10px',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: currentIndex === items.length - 1 ? '#f1f5f9' : '#ffffff',
                      color: currentIndex === items.length - 1 ? '#94a3b8' : '#0f172a',
                      cursor: currentIndex === items.length - 1 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    次へ &gt;
                  </button>
                </div>
              )}
            </div>

            {linkNotice && (
              <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '10px 14px', fontSize: '13px', color: '#92400e', fontWeight: 'bold' }}>
                ⚠️ {linkNotice}
              </div>
            )}

            {loading ? (
              <div style={{ textAlign: 'center', padding: '48px', fontWeight: 'bold', color: '#64748b' }}>
                読み込み中...
              </div>
            ) : items.length === 0 ? (
              <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '32px', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                <p style={{ fontSize: '16px', fontWeight: 'bold', color: '#0f172a', margin: '0 0 8px 0' }}>
                  該当する弱点データがありません
                </p>
                <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 18px 0' }}>
                  上の「➕ 個別登録」または「📥 JSON一括登録」から弱点データを登録してください。
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create')}
                    style={{
                      padding: '10px 18px',
                      backgroundColor: '#16a34a',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                    }}
                  >
                    ➕ 1件新規登録へ
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('import')}
                    style={{
                      padding: '10px 18px',
                      backgroundColor: '#2563eb',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                    }}
                  >
                    📥 JSON一括登録画面へ
                  </button>
                </div>
              </div>
            ) : (
              <div style={{
                backgroundColor: '#ffffff',
                border: '1px solid #cbd5e1',
                borderLeft: currentItem.mastery_level === 1 ? '5px solid #dc2626' : currentItem.mastery_level === 2 ? '5px solid #d97706' : '5px solid #16a34a',
                borderRadius: '12px',
                padding: '20px',
                boxShadow: '0 2px 4px rgba(0,0,0,0.04)',
              }}>
                {/* カード上部ヘッダー（修正・削除ボタン） */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontSize: '12px', fontWeight: 'bold', padding: '2px 10px', borderRadius: '6px' }}>
                      {currentItem.subject}
                    </span>
                    <span style={{
                      fontSize: '12px',
                      fontWeight: 'bold',
                      padding: '2px 10px',
                      borderRadius: '6px',
                      backgroundColor: currentItem.mastery_level === 1 ? '#fef2f2' : currentItem.mastery_level === 2 ? '#fffbeb' : '#f0fdf4',
                      color: currentItem.mastery_level === 1 ? '#dc2626' : currentItem.mastery_level === 2 ? '#b45309' : '#15803d',
                      border: `1px solid ${currentItem.mastery_level === 1 ? '#fecaca' : currentItem.mastery_level === 2 ? '#fde68a' : '#bbf7d0'}`,
                    }}>
                      定着Lv.{currentItem.mastery_level}（復習 {currentItem.review_count}回）
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={handleStartEdit}
                        style={{ padding: '4px 10px', backgroundColor: '#fffbeb', border: '1px solid #fcd34d', color: '#b45309', fontSize: '11px', fontWeight: 'bold', borderRadius: '6px', cursor: 'pointer' }}
                      >
                        ✏️ 修正
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteItem(currentItem.id)}
                      style={{ padding: '4px 10px', backgroundColor: '#fff1f2', border: '1px solid #fecdd3', color: '#be123c', fontSize: '11px', fontWeight: 'bold', borderRadius: '6px', cursor: 'pointer' }}
                    >
                      🗑️ 削除
                    </button>
                  </div>
                </div>

                {/* インライン編集モード */}
                {isEditing ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '14px' }}>
                    <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#b45309' }}>
                      ✏️ カード内容を直接修正（Supabaseに即時反映）
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#475569', marginBottom: '4px' }}>科目</label>
                        <select
                          value={editForm.subject}
                          onChange={(e) => setEditForm({ ...editForm, subject: e.target.value })}
                          style={inputStyle}
                        >
                          {SUBJECT_ORDER.map((sub) => (
                            <option key={sub} value={sub}>{sub}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#475569', marginBottom: '4px' }}>習熟度レベル</label>
                        <select
                          value={editForm.mastery_level}
                          onChange={(e) => setEditForm({ ...editForm, mastery_level: Number(e.target.value) })}
                          style={inputStyle}
                        >
                          <option value={1}>Lv.1（曖昧・要復習）</option>
                          <option value={2}>Lv.2（あと一歩）</option>
                          <option value={3}>Lv.3（完璧）</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#475569', marginBottom: '4px' }}>論点名</label>
                      <input
                        type="text"
                        value={editForm.topic}
                        onChange={(e) => setEditForm({ ...editForm, topic: e.target.value })}
                        style={inputStyle}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#15803d', marginBottom: '4px' }}>① 保護法益・制度趣旨（根っこ）</label>
                      <textarea
                        rows={3}
                        value={editForm.legal_interest}
                        onChange={(e) => setEditForm({ ...editForm, legal_interest: e.target.value })}
                        style={inputStyle}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#1e40af', marginBottom: '4px' }}>② 判例の規範定立（答案フレーズ）</label>
                      <textarea
                        rows={4}
                        value={editForm.norm}
                        onChange={(e) => setEditForm({ ...editForm, norm: e.target.value })}
                        style={inputStyle}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#9f1239', marginBottom: '4px' }}>③ 当てはめの急所・実務視点・弱点メモ</label>
                      <textarea
                        rows={3}
                        value={editForm.application_points}
                        onChange={(e) => setEditForm({ ...editForm, application_points: e.target.value })}
                        style={inputStyle}
                      />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                      <button
                        type="button"
                        onClick={() => setIsEditing(false)}
                        style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#475569', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' }}
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveEdit}
                        disabled={isSavingEdit}
                        style={{ padding: '8px 20px', borderRadius: '8px', border: 'none', backgroundColor: '#16a34a', color: '#ffffff', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' }}
                      >
                        {isSavingEdit ? '保存中...' : '💾 変更を保存する'}
                      </button>
                    </div>
                  </div>
                ) : (
                  /* 通常表示モード */
                  <>
                    <div style={{ marginBottom: '18px' }}>
                      <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#64748b', marginBottom: '4px' }}>【論点】</div>
                      <h2 style={{ fontSize: currentFs.title, fontWeight: '900', color: '#0f172a', margin: 0, lineHeight: '1.5' }}>
                        {currentItem.topic}
                      </h2>
                    </div>

                    {!showAnswer ? (
                      <div>
                        <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '14px', marginBottom: '16px', fontSize: currentFs.sub, color: '#92400e', lineHeight: '1.6' }}>
                          頭の中で <strong>①保護法益（根っこ）→ ②判例の規範 → ③当てはめ・要件事実</strong> を30秒で想起してからボタンを押してください。
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowAnswer(true)}
                          style={{
                            width: '100%',
                            padding: '14px',
                            fontSize: '16px',
                            fontWeight: 'bold',
                            border: 'none',
                            borderRadius: '8px',
                            backgroundColor: '#2563eb',
                            color: '#ffffff',
                            cursor: 'pointer',
                            boxShadow: '0 2px 4px rgba(37,99,235,0.2)',
                          }}
                        >
                          法益・規範・当てはめを表示する
                        </button>
                      </div>
                    ) : (
                      <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                        <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderLeft: '4px solid #16a34a', borderRadius: '8px', padding: '14px' }}>
                          <strong style={{ display: 'block', fontSize: currentFs.sub, color: '#15803d', marginBottom: '6px' }}>
                            ① 保護法益・制度趣旨（根っこ）
                          </strong>
                          <div style={{ fontSize: currentFs.text, lineHeight: currentFs.lh, color: '#1e293b', whiteSpace: 'pre-wrap' }}>
                            {currentItem.legal_interest}
                          </div>
                        </div>

                        <div style={{ backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderLeft: '4px solid #2563eb', borderRadius: '8px', padding: '14px' }}>
                          <strong style={{ display: 'block', fontSize: currentFs.sub, color: '#1e40af', marginBottom: '6px' }}>
                            ② 判例の規範定立（答案フレーズ）
                          </strong>
                          <div style={{ fontSize: currentFs.text, lineHeight: currentFs.lh, color: '#0f172a', fontWeight: 'bold', whiteSpace: 'pre-wrap', fontFamily: 'serif' }}>
                            {currentItem.norm}
                          </div>
                        </div>

                        <div style={{ backgroundColor: '#fff1f2', border: '1px solid #fecdd3', borderLeft: '4px solid #e11d48', borderRadius: '8px', padding: '14px' }}>
                          <strong style={{ display: 'block', fontSize: currentFs.sub, color: '#9f1239', marginBottom: '6px' }}>
                            ③ 当てはめの急所・実務視点・弱点メモ
                          </strong>
                          <div style={{ fontSize: currentFs.text, lineHeight: currentFs.lh, color: '#1e293b', whiteSpace: 'pre-wrap' }}>
                            {currentItem.application_points}
                          </div>
                        </div>

                        <div style={{ marginTop: '6px', paddingTop: '14px', borderTop: '1px solid #e2e8f0' }}>
                          <div style={{ textAlign: 'center', fontSize: '12px', fontWeight: 'bold', color: '#64748b', marginBottom: '10px' }}>
                            今の想起レベルを記録して次のカードへ
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                            <button
                              type="button"
                              onClick={() => handleRate(1)}
                              style={{ padding: '12px 6px', borderRadius: '8px', border: 'none', backgroundColor: '#dc2626', color: '#ffffff', fontWeight: 'bold', fontSize: '14px', cursor: 'pointer' }}
                            >
                              ✕ 曖昧<br />
                              <span style={{ fontSize: '11px', fontWeight: 'normal' }}>(Lv.1 1時間後)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRate(2)}
                              style={{ padding: '12px 6px', borderRadius: '8px', border: 'none', backgroundColor: '#d97706', color: '#ffffff', fontWeight: 'bold', fontSize: '14px', cursor: 'pointer' }}
                            >
                              △ あと一歩<br />
                              <span style={{ fontSize: '11px', fontWeight: 'normal' }}>(Lv.2 2日後)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRate(3)}
                              style={{ padding: '12px 6px', borderRadius: '8px', border: 'none', backgroundColor: '#16a34a', color: '#ffffff', fontWeight: 'bold', fontSize: '14px', cursor: 'pointer' }}
                            >
                              ◯ 完璧！<br />
                              <span style={{ fontSize: '11px', fontWeight: 'normal' }}>(Lv.3 7日後)</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* タブ2：1件ずつ直接新規登録 */}
        {activeTab === 'create' && (
          <form onSubmit={handleCreateSingle} style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '20px', boxShadow: '0 2px 4px rgba(0,0,0,0.04)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3 style={{ margin: 0, color: '#0f172a', fontSize: '16px', fontWeight: '900' }}>
              ➕ 新規弱点カードを1件登録
            </h3>
            <p style={{ fontSize: '13px', color: '#475569', margin: 0 }}>
              短答や論文で気づいた条文・判例ポイントを画面から直接データベースに追加できます。
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#334155', marginBottom: '4px' }}>科目</label>
                <select
                  value={createForm.subject}
                  onChange={(e) => setCreateForm({ ...createForm, subject: e.target.value })}
                  style={inputStyle}
                >
                  {SUBJECT_ORDER.map((sub) => (
                    <option key={sub} value={sub}>{sub}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#334155', marginBottom: '4px' }}>初期習熟度</label>
                <select
                  value={createForm.mastery_level}
                  onChange={(e) => setCreateForm({ ...createForm, mastery_level: Number(e.target.value) })}
                  style={inputStyle}
                >
                  <option value={1}>Lv.1（曖昧・要復習）</option>
                  <option value={2}>Lv.2（あと一歩）</option>
                  <option value={3}>Lv.3（完璧）</option>
                </select>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#334155', marginBottom: '4px' }}>論点名・条文（必須）</label>
              <input
                type="text"
                placeholder="例: 会社法299条1項 非公開・取締役会設置会社の招集通知期間"
                value={createForm.topic}
                onChange={(e) => setCreateForm({ ...createForm, topic: e.target.value })}
                style={inputStyle}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#15803d', marginBottom: '4px' }}>① 保護法益・制度趣旨（根っこ）</label>
              <textarea
                rows={2}
                placeholder="誰のどんな利益を守るための条文・判例か"
                value={createForm.legal_interest}
                onChange={(e) => setCreateForm({ ...createForm, legal_interest: e.target.value })}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#1e40af', marginBottom: '4px' }}>② 判例の規範定立・条文規範</label>
              <textarea
                rows={3}
                placeholder="答案にそのまま書く規範・条文要件"
                value={createForm.norm}
                onChange={(e) => setCreateForm({ ...createForm, norm: e.target.value })}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 'bold', color: '#9f1239', marginBottom: '4px' }}>③ 当てはめの急所・引っかけポイント</label>
              <textarea
                rows={2}
                placeholder="短答の引っかけや当てはめ時の注意点"
                value={createForm.application_points}
                onChange={(e) => setCreateForm({ ...createForm, application_points: e.target.value })}
                style={inputStyle}
              />
            </div>

            {createStatus && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  backgroundColor: createStatus.type === 'success' ? '#dcfce7' : '#fee2e2',
                  color: createStatus.type === 'success' ? '#166534' : '#991b1b',
                  border: `1px solid ${createStatus.type === 'success' ? '#86efac' : '#fecaca'}`,
                }}
              >
                {createStatus.msg}
              </div>
            )}

            <button
              type="submit"
              disabled={isCreating}
              style={{
                width: '100%',
                padding: '13px',
                fontSize: '15px',
                border: 'none',
                borderRadius: '8px',
                backgroundColor: isCreating ? '#94a3b8' : '#16a34a',
                color: '#ffffff',
                cursor: isCreating ? 'not-allowed' : 'pointer',
                fontWeight: 'bold',
              }}
            >
              {isCreating ? '登録中...' : 'Supabaseにこの1件を登録する'}
            </button>
          </form>
        )}

        {/* タブ3：JSON一括登録 */}
        {activeTab === 'import' && (
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '20px', boxShadow: '0 2px 4px rgba(0,0,0,0.04)' }}>
            <h3 style={{ margin: '0 0 8px 0', color: '#0f172a', fontSize: '16px', fontWeight: '900' }}>
              📥 AI先生の弱点JSONを一括登録
            </h3>
            <p style={{ fontSize: '13px', color: '#475569', lineHeight: '1.6', margin: '0 0 12px 0' }}>
              Geminiの「論文対策」AI先生が出力したJSON配列をそのまま貼り付けてください（前後の <code>```json</code> マークが付いたままでも自動で処理します）。
            </p>

            <textarea
              rows={10}
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              placeholder='[ { "subject": "民法", "topic": "...", ... } ]'
              style={{
                width: '100%',
                padding: '12px',
                fontSize: '13px',
                fontFamily: 'monospace',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                boxSizing: 'border-box',
                color: '#0f172a',
                backgroundColor: '#f8fafc',
                marginBottom: '12px',
                outline: 'none',
              }}
            />

            {importStatus && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
                  marginBottom: '12px',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  backgroundColor: importStatus.type === 'success' ? '#dcfce7' : '#fee2e2',
                  color: importStatus.type === 'success' ? '#166534' : '#991b1b',
                  border: `1px solid ${importStatus.type === 'success' ? '#86efac' : '#fecaca'}`,
                }}
              >
                {importStatus.msg}
              </div>
            )}

            <button
              type="button"
              onClick={handleImportJson}
              disabled={isImporting || !jsonInput.trim()}
              style={{
                width: '100%',
                padding: '13px',
                fontSize: '15px',
                border: 'none',
                borderRadius: '8px',
                backgroundColor: isImporting || !jsonInput.trim() ? '#94a3b8' : '#2563eb',
                color: '#ffffff',
                cursor: isImporting || !jsonInput.trim() ? 'not-allowed' : 'pointer',
                fontWeight: 'bold',
              }}
            >
              {isImporting ? '登録中...' : 'Supabaseに一括登録する'}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

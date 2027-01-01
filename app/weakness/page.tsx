'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';

type FontSizeLevel = 'sm' | 'base' | 'lg' | 'xl';
type StatusFilter = 'ALL' | 'LV1' | 'LV2' | 'LV3' | 'DUE' | 'DUP';
type SortMode = 'PRIORITY' | 'DUE_ASC' | 'LOW_REVIEW' | 'TOPIC';
type ImportMode = 'skip' | 'merge';

const fontSizes: Record<FontSizeLevel, { title: string; text: string; sub: string; lh: string; label: string }> = {
  sm: { title: '16px', text: '13px', sub: '11px', lh: '1.6', label: '小' },
  base: { title: '18px', text: '15px', sub: '13px', lh: '1.75', label: '標準' },
  lg: { title: '21px', text: '17px', sub: '14px', lh: '1.85', label: '大' },
  xl: { title: '24px', text: '20px', sub: '16px', lh: '1.95', label: '特大' },
};

const SUBJECT_ORDER = [
  '憲法', '行政法', '民法', '商法', '民事訴訟法', '刑法', '刑事訴訟法',
  '民事実務', '刑事実務', '租税法', '経済法',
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
  next_review_at: string | null;
};

type WeaknessInputRecord = {
  subject: string;
  topic: string;
  legal_interest: string;
  norm: string;
  application_points: string;
  mastery_level: number;
};

type DuplicateGroup = {
  key: string;
  subject: string;
  topic: string;
  items: Weakness[];
  recommendedKeepId: string;
};

type SimilarPair = {
  key: string;
  itemA: Weakness;
  itemB: Weakness;
  score: number;
  reasons: string[];
};

type RelatedMatch = {
  item: Weakness;
  score: number;
  isExactDup: boolean;
  reasons: string[];
};

const STOPWORDS = new Set([
  'こと', 'もの', 'ため', '場合', 'とき', 'よう', 'など', 'および', 'または', '並びに',
  '要件', '効果', '規定', '条文', '判例', '原則', '例外', '必要', '可能', '該当',
  '問題', '答案', '評価', '基準', '視点', 'ポイント', '注意点', '保護法益', '制度趣旨',
  '趣旨', '規範', '定立', '当てはめ', '急所', '考慮要素', '弱点', 'メモ', '引っかけ',
  '根拠', '主張', '立証', '判断', '成立', '否定', '肯定', '責任', '関係', '対象',
  '比較', '整理', '区別', '対比', '確認', '全体', '基本', '重要', '関連', '設問',
  '把握', '正確', '主体', '内容', '範囲', '程度', '意味', '理由', '結論', '処理',
  '予備試験', '司法試験', '予備', '司法', '民法', '商法', '会社法', '刑法', '憲法', '行政法',
  '民事訴訟法', '刑事訴訟法', '民事実務', '刑事実務', '経済法', '租税法', '実務',
  '未分類', '令和', '昭和', '平成', '最判', '最決', '最大判', '高判', '地判',
  '債権総論', '債権各論', '総則', '物権', '適用', '類推', '直接適用', '承認',
  '欠缺', '効力', '制限', '権利', '義務', '第三者', '相手方', '取引', '契約',
  '会社', '取締役', '使用人', '行為', '請求', '債務', '債権', '利益', '損害',
  '違反', '違法', '有効', '無効', '論点', '制度', '場面', '事情', '事実',
]);

// app/overview/page.tsx と同一の重複判定キー
function normalizeForDup(value: string): string {
  return (value || '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[()（）・、。,.\u3000]/g, '')
    .toLowerCase();
}

function makeDupKey(subject: string, topic: string): string {
  return `${normalizeForDup(subject || '未分類')}::${normalizeForDup(topic || '')}`;
}

function normalizeSearch(value: string): string {
  return (value || '').normalize('NFKC').toLowerCase();
}

function tokenizeSearch(query: string): string[] {
  const norm = normalizeSearch(query).trim();
  if (!norm) return [];
  return norm.split(/[\s\u3000]+/).filter(Boolean);
}

function stripCaseCitations(text: string): string {
  return (text || '')
    .normalize('NFKC')
    .replace(/(?:最大判|最判|最決|高判|地判)(?:明治|大正|昭和|平成|令和|明|大|昭|平|令)?[\d.年月日に、・]*/g, ' ')
    .replace(/(?:明治|大正|昭和|平成|令和)\d+年\d*月?\d*日?/g, ' ')
    .replace(/設問\d+[⑴⑵⑶⑷⑸()0-9]*/g, ' ')
    .replace(/第?\d+条(?:の\d+)?(?:第?\d+項)?(?:ただし書|但書|本文|前段|後段|各号|\d+号)?/g, ' ');
}

function extractArticles(text: string): Set<string> {
  const norm = (text || '').normalize('NFKC');
  const matches = norm.match(/\d+条(?:の\d+)?/g);
  return new Set(matches ?? []);
}

function extractDisplayKeywords(text: string): Set<string> {
  const cleaned = stripCaseCitations(text);
  const chunks = cleaned.match(/[\u4e00-\u9fff]{2,}|[\u30a0-\u30ff]{3,}/g) ?? [];
  const out = new Set<string>();
  for (const raw of chunks) {
    if (STOPWORDS.has(raw)) continue;
    const trimmed = raw.replace(/(責任|効果|要件|基準|規定|制限|欠缺|承認|比較|契約|問題|論点|制度)$/, '');
    if (trimmed.length >= 2 && trimmed.length <= 10 && !STOPWORDS.has(trimmed)) {
      out.add(trimmed);
    }
    if (raw.length >= 2 && raw.length <= 10) {
      out.add(raw);
    }
  }
  return out;
}

function isDueItem(nextReviewAt: string | null | undefined): boolean {
  if (!nextReviewAt) return false;
  const t = new Date(nextReviewAt).getTime();
  if (Number.isNaN(t)) return false;
  return t <= Date.now();
}

function contentLength(item: Pick<Weakness, 'legal_interest' | 'norm' | 'application_points'>): number {
  return (
    (item.legal_interest || '').trim().length +
    (item.norm || '').trim().length +
    (item.application_points || '').trim().length
  );
}

function pickRecommendedKeep(items: Weakness[]): Weakness {
  return [...items].sort((a, b) => {
    const revDiff = (b.review_count || 0) - (a.review_count || 0);
    if (revDiff !== 0) return revDiff;
    const lenDiff = contentLength(b) - contentLength(a);
    if (lenDiff !== 0) return lenDiff;
    const lvDiff = (b.mastery_level || 1) - (a.mastery_level || 1);
    if (lvDiff !== 0) return lvDiff;
    return String(b.id).localeCompare(String(a.id));
  })[0];
}

function pickRichestText(values: Array<string | null | undefined>): string {
  const cleaned = values.map((v) => (v || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return '';
  return cleaned.sort((a, b) => b.length - a.length)[0];
}

function pickEarliestIso(values: Array<string | null | undefined>): string | null {
  let bestIso: string | null = null;
  let bestTime = Number.MAX_SAFE_INTEGER;
  for (const v of values) {
    if (!v) continue;
    const t = new Date(v).getTime();
    if (!Number.isNaN(t) && t < bestTime) {
      bestTime = t;
      bestIso = v;
    }
  }
  return bestIso;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '未設定';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' });
}

function parseJsonInput(raw: string): { records: WeaknessInputRecord[]; error: string | null } {
  if (!raw.trim()) return { records: [], error: 'JSONを入力してください。' };
  try {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();

    let parsed: unknown;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      const firstBracket = cleaned.indexOf('[');
      const lastBracket = cleaned.lastIndexOf(']');
      if (firstBracket >= 0 && lastBracket > firstBracket) {
        parsed = JSON.parse(cleaned.slice(firstBracket, lastBracket + 1));
      } else {
        throw new Error('JSONの構文が正しくありません。配列形式 [ { ... } ] で貼り付けてください。');
      }
    }

    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];

    if (list.length === 0) {
      return { records: [], error: 'JSONは1件以上のオブジェクト配列である必要があります。' };
    }

    const records: WeaknessInputRecord[] = list.map((entry) => {
      const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const lv = Number(obj.mastery_level);
      return {
        subject: String(obj.subject || '未分類').trim() || '未分類',
        topic: String(obj.topic || '無題の論点').trim() || '無題の論点',
        legal_interest: String(obj.legal_interest || '').trim(),
        norm: String(obj.norm || '').trim(),
        application_points: String(obj.application_points || '').trim(),
        mastery_level: lv === 2 || lv === 3 ? lv : 1,
      };
    });

    return { records, error: null };
  } catch (err: unknown) {
    return {
      records: [],
      error: err instanceof Error ? err.message : 'JSONの解析に失敗しました。',
    };
  }
}

type FeatureCache = {
  articles: Set<string>;
  topicKw: Set<string>;
  allKw: Set<string>;
  searchBlob: string;
  dupKey: string;
};

function buildFeatureCache(
  item: Pick<Weakness, 'subject' | 'topic' | 'legal_interest' | 'norm' | 'application_points'>
): FeatureCache {
  const fullText = `${item.topic || ''} ${item.legal_interest || ''} ${item.norm || ''} ${item.application_points || ''}`;
  const topicKw = extractDisplayKeywords(item.topic || '');
  const bodyKw = extractDisplayKeywords(`${item.legal_interest || ''} ${item.norm || ''} ${item.application_points || ''}`);
  const allKw = new Set<string>([...topicKw, ...bodyKw]);
  return {
    articles: extractArticles(fullText),
    topicKw,
    allKw,
    searchBlob: normalizeSearch(`${item.subject || ''} ${fullText}`),
    dupKey: makeDupKey(item.subject || '未分類', item.topic || ''),
  };
}

function computeSimilarity(
  a: Pick<Weakness, 'subject' | 'topic' | 'legal_interest' | 'norm' | 'application_points'>,
  fa: FeatureCache,
  b: Pick<Weakness, 'subject' | 'topic' | 'legal_interest' | 'norm' | 'application_points'>,
  fb: FeatureCache
): { score: number; isExactDup: boolean; reasons: string[] } {
  const isExactDup = fa.dupKey === fb.dupKey;
  if (isExactDup) {
    return { score: 1000, isExactDup: true, reasons: ['同一科目・同一論点（重複候補）'] };
  }

  const sharedArticles: string[] = [];
  for (const art of fa.articles) {
    if (fb.articles.has(art)) sharedArticles.push(art);
  }

  const sharedTopicKw: string[] = [];
  for (const kw of fa.topicKw) {
    if (fb.topicKw.has(kw)) sharedTopicKw.push(kw);
  }

  const sharedBodyKw: string[] = [];
  for (const kw of fa.allKw) {
    if (fb.allKw.has(kw) && !fa.topicKw.has(kw)) sharedBodyKw.push(kw);
  }

  const partialHits: string[] = [];
  for (const ka of fa.topicKw) {
    if (ka.length < 3 || sharedTopicKw.includes(ka)) continue;
    for (const kb of fb.topicKw) {
      if (kb.length < 3) continue;
      if (ka.includes(kb) || kb.includes(ka)) {
        partialHits.push(ka.length <= kb.length ? ka : kb);
        break;
      }
    }
  }

  const sameSubject = normalizeForDup(a.subject || '') === normalizeForDup(b.subject || '');
  const score =
    sharedArticles.length * 6 +
    sharedTopicKw.length * 5 +
    partialHits.length * 4 +
    Math.min(sharedBodyKw.length, 4) * 1.5 +
    (sameSubject ? 2 : 0);

  const reasons: string[] = [];
  for (const art of sharedArticles.slice(0, 3)) reasons.push(art);
  for (const kw of [...sharedTopicKw, ...partialHits, ...sharedBodyKw]) {
    if (reasons.length >= 4) break;
    if (!reasons.includes(kw)) reasons.push(kw);
  }

  return { score, isExactDup: false, reasons };
}

export default function WeaknessReviewPage() {
  const [fontSize, setFontSize] = useState<FontSizeLevel>('base');
  const [adminQuery, setAdminQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'review' | 'dups' | 'create' | 'import'>('review');

  const [allItems, setAllItems] = useState<Weakness[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('PRIORITY');
  const [showListView, setShowListView] = useState<boolean>(false);

  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [showAnswer, setShowAnswer] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const targetIdRef = useRef<string | null>(null);
  const targetOpenAnswerRef = useRef<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);

  // 重複整理タブ用ステート
  const [dupStatus, setDupStatus] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [isDedupRunning, setIsDedupRunning] = useState<boolean>(false);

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
  const [importMode, setImportMode] = useState<ImportMode>('skip');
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
      const subjectParam = params.get('subject')?.trim();
      const qParam = params.get('q')?.trim();
      const idParam = params.get('id')?.trim();
      const tabParam = params.get('tab')?.trim();

      if (idParam) {
        targetIdRef.current = idParam;
        targetOpenAnswerRef.current = false;
        setActiveTab('review');
        setSelectedSubject('ALL');
        setSearchQuery('');
        setStatusFilter('ALL');
      } else {
        if (subjectParam && (subjectParam === 'ALL' || SUBJECT_ORDER.includes(subjectParam))) {
          setSelectedSubject(subjectParam);
        }
        if (qParam) {
          setSearchQuery(qParam);
          setShowListView(true);
        }
        if (tabParam === 'dups' || tabParam === 'create' || tabParam === 'import' || tabParam === 'review') {
          setActiveTab(tabParam);
        }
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
    setFetchError(null);
    const { data, error } = await supabase
      .from('weaknesses')
      .select('*')
      .order('mastery_level', { ascending: true })
      .order('next_review_at', { ascending: true });

    if (error) {
      setFetchError(error.message || 'データの取得に失敗しました（管理者認証を確認してください）。');
      setLoading(false);
      return;
    }

    const rows: Weakness[] = (data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row.id),
      subject: String(row.subject || '未分類'),
      topic: String(row.topic || ''),
      legal_interest: String(row.legal_interest || ''),
      norm: String(row.norm || ''),
      application_points: String(row.application_points || ''),
      mastery_level: Number(row.mastery_level) || 1,
      review_count: Number(row.review_count) || 0,
      next_review_at: row.next_review_at ? String(row.next_review_at) : null,
    }));

    setAllItems(rows);
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchWeaknesses();
  }, [fetchWeaknesses]);

  const featureMap = useMemo(() => {
    const map = new Map<string, FeatureCache>();
    for (const item of allItems) {
      map.set(item.id, buildFeatureCache(item));
    }
    return map;
  }, [allItems]);

  // 完全一致重複グループ（同一科目・同一論点）
  const duplicateGroups = useMemo<DuplicateGroup[]>(() => {
    const buckets = new Map<string, Weakness[]>();
    for (const item of allItems) {
      const key = makeDupKey(item.subject, item.topic);
      const list = buckets.get(key);
      if (list) list.push(item);
      else buckets.set(key, [item]);
    }
    const groups: DuplicateGroup[] = [];
    for (const [key, groupItems] of buckets.entries()) {
      if (groupItems.length > 1) {
        const keep = pickRecommendedKeep(groupItems);
        groups.push({
          key,
          subject: keep.subject,
          topic: keep.topic,
          items: groupItems,
          recommendedKeepId: keep.id,
        });
      }
    }
    return groups.sort((a, b) => b.items.length - a.items.length || a.subject.localeCompare(b.subject));
  }, [allItems]);

  const duplicateIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const g of duplicateGroups) {
      for (const it of g.items) set.add(it.id);
    }
    return set;
  }, [duplicateGroups]);

  // 類似論点候補ペア（手動点検用・自動削除対象外）
  const similarPairs = useMemo<SimilarPair[]>(() => {
    const bySubject = new Map<string, Weakness[]>();
    for (const item of allItems) {
      const sk = normalizeForDup(item.subject || '未分類');
      const list = bySubject.get(sk);
      if (list) list.push(item);
      else bySubject.set(sk, [item]);
    }
    const pairs: SimilarPair[] = [];
    for (const list of bySubject.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          const fa = featureMap.get(a.id);
          const fb = featureMap.get(b.id);
          if (!fa || !fb) continue;
          const sim = computeSimilarity(a, fa, b, fb);
          if (sim.isExactDup) continue;
          if (sim.score >= 12) {
            pairs.push({
              key: `${a.id}::${b.id}`,
              itemA: a,
              itemB: b,
              score: sim.score,
              reasons: sim.reasons,
            });
          }
        }
      }
    }
    return pairs.sort((a, b) => b.score - a.score).slice(0, 30);
  }, [allItems, featureMap]);

  const subjectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allItems) {
      counts.set(item.subject, (counts.get(item.subject) ?? 0) + 1);
    }
    return counts;
  }, [allItems]);

  const subjectOptions = useMemo(() => {
    const extras = [...subjectCounts.keys()].filter((s) => !SUBJECT_ORDER.includes(s)).sort();
    return [...SUBJECT_ORDER, ...extras];
  }, [subjectCounts]);

  const filteredItems = useMemo(() => {
    const tokens = tokenizeSearch(searchQuery);
    const list = allItems.filter((item) => {
      if (selectedSubject !== 'ALL' && item.subject !== selectedSubject) return false;
      if (statusFilter === 'LV1' && item.mastery_level !== 1) return false;
      if (statusFilter === 'LV2' && item.mastery_level !== 2) return false;
      if (statusFilter === 'LV3' && item.mastery_level !== 3) return false;
      if (statusFilter === 'DUE' && !isDueItem(item.next_review_at)) return false;
      if (statusFilter === 'DUP' && !duplicateIdSet.has(item.id)) return false;
      if (tokens.length > 0) {
        const blob = featureMap.get(item.id)?.searchBlob ?? '';
        for (const t of tokens) {
          if (!blob.includes(t)) return false;
        }
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'LOW_REVIEW') {
        return (a.review_count || 0) - (b.review_count || 0) || a.mastery_level - b.mastery_level;
      }
      if (sortMode === 'DUE_ASC') {
        const ta = a.next_review_at ? new Date(a.next_review_at).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.next_review_at ? new Date(b.next_review_at).getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      }
      if (sortMode === 'TOPIC') {
        return a.subject.localeCompare(b.subject) || a.topic.localeCompare(b.topic);
      }
      const lvDiff = (a.mastery_level || 1) - (b.mastery_level || 1);
      if (lvDiff !== 0) return lvDiff;
      const ta = a.next_review_at ? new Date(a.next_review_at).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.next_review_at ? new Date(b.next_review_at).getTime() : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });
  }, [allItems, selectedSubject, statusFilter, searchQuery, sortMode, duplicateIdSet, featureMap]);

  // URL ?id= ジャンプ処理（データ読み込み完了後に1回だけ実行）
  useEffect(() => {
    if (loading || !targetIdRef.current) return;
    if (selectedSubject !== 'ALL' || searchQuery !== '' || statusFilter !== 'ALL') return;
    const targetId = targetIdRef.current;
    const shouldOpenAnswer = targetOpenAnswerRef.current;
    targetIdRef.current = null;
    targetOpenAnswerRef.current = false;
    const foundIdx = filteredItems.findIndex((it) => String(it.id) === targetId);
    if (foundIdx >= 0) {
      setCurrentIndex(foundIdx);
      setActiveTab('review');
      setShowAnswer(shouldOpenAnswer);
      setIsEditing(false);
      setShowListView(false);
      setLinkNotice(null);
    } else {
      setCurrentIndex(0);
      setShowAnswer(false);
      setIsEditing(false);
      setLinkNotice('指定された弱点カードが見つかりませんでした（削除済またはID変更の可能性があります）。');
    }
  }, [loading, filteredItems, selectedSubject, searchQuery, statusFilter]);

  useEffect(() => {
    if (filteredItems.length === 0) {
      if (currentIndex !== 0) setCurrentIndex(0);
      return;
    }
    if (currentIndex >= filteredItems.length) {
      setCurrentIndex(filteredItems.length - 1);
    }
  }, [filteredItems.length, currentIndex]);

  const currentItem = filteredItems[currentIndex];
  const currentFs = fontSizes[fontSize];

  // PCショートカット（/ で検索フォーカス、← / → で前後移動）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== 'review' || isEditing || e.isComposing) return;
      const tag = e.target instanceof HTMLElement ? e.target.tagName : '';
      const isFormEl = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === '/' && !isFormEl) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (isFormEl) return;
      if (e.key === 'ArrowRight' && currentIndex < filteredItems.length - 1) {
        setCurrentIndex((prev) => prev + 1);
        setShowAnswer(false);
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        setCurrentIndex((prev) => prev - 1);
        setShowAnswer(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, isEditing, currentIndex, filteredItems.length]);

  const jumpToCardById = (id: string, openAnswer = false) => {
    setActiveTab('review');
    setIsEditing(false);
    setLinkNotice(null);
    const idxInFiltered = filteredItems.findIndex((it) => it.id === id);
    if (idxInFiltered >= 0) {
      setCurrentIndex(idxInFiltered);
      setShowAnswer(openAnswer);
      setShowListView(false);
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    targetIdRef.current = id;
    targetOpenAnswerRef.current = openAnswer;
    setSelectedSubject('ALL');
    setSearchQuery('');
    setStatusFilter('ALL');
    setShowListView(false);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 現在カードの関連弱点（最大6件）
  const relatedWeaknesses = useMemo<RelatedMatch[]>(() => {
    if (!currentItem) return [];
    const fc = featureMap.get(currentItem.id);
    if (!fc) return [];
    const matches: RelatedMatch[] = [];
    for (const other of allItems) {
      if (other.id === currentItem.id) continue;
      const fo = featureMap.get(other.id);
      if (!fo) continue;
      const sim = computeSimilarity(currentItem, fc, other, fo);
      if (sim.isExactDup || sim.score >= 6) {
        matches.push({
          item: other,
          score: sim.score + (other.mastery_level === 1 ? 1 : 0),
          isExactDup: sim.isExactDup,
          reasons: sim.reasons,
        });
      }
    }
    return matches.sort((a, b) => b.score - a.score).slice(0, 6);
  }, [currentItem, allItems, featureMap]);

  // 現在カードから抽出したクイック検索チップ（条文番号＋重要語句）
  const currentQuickChips = useMemo<string[]>(() => {
    if (!currentItem) return [];
    const fc = featureMap.get(currentItem.id);
    if (!fc) return [];
    const list: string[] = [];
    for (const art of fc.articles) {
      if (list.length >= 4) break;
      list.push(art);
    }
    for (const kw of fc.topicKw) {
      if (list.length >= 7) break;
      if (kw.length >= 2 && kw.length <= 8 && !list.includes(kw)) {
        list.push(kw);
      }
    }
    return list;
  }, [currentItem, featureMap]);

  // 個別登録フォームのリアルタイム重複・類似チェック
  const createDuplicateCheck = useMemo(() => {
    const topicTrim = createForm.topic.trim();
    if (!topicTrim) return { exact: null as Weakness | null, similar: [] as RelatedMatch[] };
    const probe = {
      subject: createForm.subject,
      topic: topicTrim,
      legal_interest: createForm.legal_interest,
      norm: createForm.norm,
      application_points: createForm.application_points,
    };
    const fp = buildFeatureCache(probe);
    let exact: Weakness | null = null;
    const similar: RelatedMatch[] = [];
    for (const existing of allItems) {
      const fe = featureMap.get(existing.id);
      if (!fe) continue;
      const sim = computeSimilarity(probe, fp, existing, fe);
      if (sim.isExactDup) {
        exact = existing;
      } else if (sim.score >= 8) {
        similar.push({ item: existing, score: sim.score, isExactDup: false, reasons: sim.reasons });
      }
    }
    similar.sort((a, b) => b.score - a.score);
    return { exact, similar: similar.slice(0, 4) };
  }, [createForm, allItems, featureMap]);

  // JSON一括登録のリアルタイム重複プレビュー
  const importPreview = useMemo(() => {
    if (!jsonInput.trim()) return null;
    const parsed = parseJsonInput(jsonInput);
    if (parsed.error) {
      return {
        error: parsed.error,
        newItems: [] as WeaknessInputRecord[],
        dupInJson: [] as WeaknessInputRecord[],
        dupInDb: [] as Array<{ record: WeaknessInputRecord; existing: Weakness }>,
        similarCount: 0,
      };
    }

    const existingMap = new Map<string, Weakness>();
    for (const ex of allItems) {
      const k = makeDupKey(ex.subject, ex.topic);
      if (!existingMap.has(k)) existingMap.set(k, ex);
    }

    const seenInJson = new Set<string>();
    const newItems: WeaknessInputRecord[] = [];
    const dupInJson: WeaknessInputRecord[] = [];
    const dupInDb: Array<{ record: WeaknessInputRecord; existing: Weakness }> = [];
    let similarCount = 0;

    for (const rec of parsed.records) {
      const k = makeDupKey(rec.subject, rec.topic);
      if (seenInJson.has(k)) {
        dupInJson.push(rec);
        continue;
      }
      seenInJson.add(k);

      const ex = existingMap.get(k);
      if (ex) {
        dupInDb.push({ record: rec, existing: ex });
        continue;
      }

      const fr = buildFeatureCache(rec);
      let hasSimilar = false;
      for (const existing of allItems) {
        const fe = featureMap.get(existing.id);
        if (!fe) continue;
        if (computeSimilarity(rec, fr, existing, fe).score >= 12) {
          hasSimilar = true;
          break;
        }
      }
      if (hasSimilar) similarCount += 1;
      newItems.push(rec);
    }

    return { error: null, newItems, dupInJson, dupInDb, similarCount };
  }, [jsonInput, allItems, featureMap]);

  const handleRate = async (newLevel: 1 | 2 | 3) => {
    if (!currentItem) return;

    const now = new Date();
    if (newLevel === 1) now.setHours(now.getHours() + 1);
    if (newLevel === 2) now.setDate(now.getDate() + 2);
    if (newLevel === 3) now.setDate(now.getDate() + 7);
    const nextIso = now.toISOString();
    const nextCount = (currentItem.review_count || 0) + 1;

    const { error } = await supabase
      .from('weaknesses')
      .update({
        mastery_level: newLevel,
        review_count: nextCount,
        next_review_at: nextIso,
      })
      .eq('id', currentItem.id);

    if (error) {
      alert(`記録エラー: ${error.message}`);
      return;
    }

    setAllItems((prev) =>
      prev.map((it) =>
        it.id === currentItem.id
          ? { ...it, mastery_level: newLevel, review_count: nextCount, next_review_at: nextIso }
          : it
      )
    );
    setShowAnswer(false);
    setIsEditing(false);
    if (currentIndex + 1 < filteredItems.length) {
      setCurrentIndex((prev) => prev + 1);
    }
  };

  const handleStartEdit = () => {
    if (!currentItem) return;
    setEditForm({
      subject: currentItem.subject,
      topic: currentItem.topic,
      legal_interest: currentItem.legal_interest || '',
      norm: currentItem.norm || '',
      application_points: currentItem.application_points || '',
      mastery_level: currentItem.mastery_level || 1,
    });
    setIsEditing(true);
  };

  const handleSaveEdit = async () => {
    if (!currentItem) return;
    const topicTrim = editForm.topic.trim();
    if (!topicTrim) {
      alert('論点名を入力してください。');
      return;
    }

    const newKey = makeDupKey(editForm.subject, topicTrim);
    const collision = allItems.find(
      (it) => it.id !== currentItem.id && makeDupKey(it.subject, it.topic) === newKey
    );
    if (
      collision &&
      !confirm(`同じ科目・論点のカードが既に存在します。\n「${collision.topic}」\nそれでもこの内容で保存しますか？`)
    ) {
      return;
    }

    setIsSavingEdit(true);
    const { error } = await supabase
      .from('weaknesses')
      .update({
        subject: editForm.subject,
        topic: topicTrim,
        legal_interest: editForm.legal_interest,
        norm: editForm.norm,
        application_points: editForm.application_points,
        mastery_level: Number(editForm.mastery_level) || 1,
      })
      .eq('id', currentItem.id);

    setIsSavingEdit(false);

    if (error) {
      alert(`更新エラー: ${error.message}`);
      return;
    }

    setAllItems((prev) =>
      prev.map((item) =>
        item.id === currentItem.id
          ? {
              ...item,
              subject: editForm.subject,
              topic: topicTrim,
              legal_interest: editForm.legal_interest,
              norm: editForm.norm,
              application_points: editForm.application_points,
              mastery_level: Number(editForm.mastery_level) || 1,
            }
          : item
      )
    );
    setIsEditing(false);
    setShowAnswer(true);
  };

  const handleDeleteItem = async (id: string) => {
    if (!confirm('この弱点カードをデータベースから削除しますか？')) return;
    const { error } = await supabase.from('weaknesses').delete().eq('id', id);
    if (error) {
      alert(`削除エラー: ${error.message}`);
      return;
    }
    setAllItems((prev) => prev.filter((item) => item.id !== id));
    setShowAnswer(false);
    setIsEditing(false);
  };

  // 重複グループの統合・削除（1件ずつ eq('id', ...) で処理）
  const resolveGroupKeep = async (items: Weakness[], keepId: string, mergeFields: boolean) => {
    const keepItem = items.find((it) => it.id === keepId);
    if (!keepItem) return;
    const toDelete = items.filter((it) => it.id !== keepId);
    if (toDelete.length === 0) return;

    const actionLabel = mergeFields ? '内容を統合して' : '';
    if (!confirm(`「${keepItem.topic}」を残し、${actionLabel}重複 ${toDelete.length}件を削除しますか？`)) {
      return;
    }

    setIsDedupRunning(true);
    setDupStatus(null);
    try {
      if (mergeFields) {
        const earliest = pickEarliestIso(items.map((it) => it.next_review_at));
        const mergedPayload: Record<string, unknown> = {
          subject: keepItem.subject,
          topic: keepItem.topic,
          legal_interest: pickRichestText(items.map((it) => it.legal_interest)),
          norm: pickRichestText(items.map((it) => it.norm)),
          application_points: pickRichestText(items.map((it) => it.application_points)),
          mastery_level: Math.min(...items.map((it) => it.mastery_level || 1)),
          review_count: Math.max(...items.map((it) => it.review_count || 0)),
        };
        if (earliest) mergedPayload.next_review_at = earliest;

        const { error: upErr } = await supabase
          .from('weaknesses')
          .update(mergedPayload)
          .eq('id', keepItem.id);
        if (upErr) throw upErr;
      }

      let deletedCount = 0;
      for (const del of toDelete) {
        const { error: delErr } = await supabase.from('weaknesses').delete().eq('id', del.id);
        if (delErr) throw delErr;
        deletedCount += 1;
      }

      setDupStatus({
        type: 'success',
        msg: `✅ 「${keepItem.topic}」へ整理完了（${mergeFields ? '本文統合＋' : ''}重複 ${deletedCount}件を削除）`,
      });
      await fetchWeaknesses();
    } catch (err: unknown) {
      setDupStatus({
        type: 'error',
        msg: `❌ 整理エラー: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsDedupRunning(false);
    }
  };

  const handleAutoMergeAllDuplicates = async () => {
    if (duplicateGroups.length === 0) return;
    const totalDeletes = duplicateGroups.reduce((acc, g) => acc + (g.items.length - 1), 0);
    if (
      !confirm(
        `同一科目・同一論点の重複 ${duplicateGroups.length}組（計 ${totalDeletes}件の重複行）を一括統合・削除しますか？\n※各グループで「最も長い本文」「最大の復習回数」「最も低いLv（安全側）」「最も早い復習期限」を自動保持します。`
      )
    ) {
      return;
    }

    setIsDedupRunning(true);
    setDupStatus(null);
    try {
      let mergedGroups = 0;
      let deletedRows = 0;
      for (const g of duplicateGroups) {
        const keep = pickRecommendedKeep(g.items);
        const others = g.items.filter((it) => it.id !== keep.id);
        const earliest = pickEarliestIso(g.items.map((it) => it.next_review_at));
        const mergedPayload: Record<string, unknown> = {
          subject: keep.subject,
          topic: keep.topic,
          legal_interest: pickRichestText(g.items.map((it) => it.legal_interest)),
          norm: pickRichestText(g.items.map((it) => it.norm)),
          application_points: pickRichestText(g.items.map((it) => it.application_points)),
          mastery_level: Math.min(...g.items.map((it) => it.mastery_level || 1)),
          review_count: Math.max(...g.items.map((it) => it.review_count || 0)),
        };
        if (earliest) mergedPayload.next_review_at = earliest;

        const { error: upErr } = await supabase
          .from('weaknesses')
          .update(mergedPayload)
          .eq('id', keep.id);
        if (upErr) throw upErr;

        for (const del of others) {
          const { error: delErr } = await supabase.from('weaknesses').delete().eq('id', del.id);
          if (delErr) throw delErr;
          deletedRows += 1;
        }
        mergedGroups += 1;
      }
      setDupStatus({
        type: 'success',
        msg: `✅ ${mergedGroups}組を一括統合し、重複データ ${deletedRows}件を削除しました！`,
      });
      await fetchWeaknesses();
    } catch (err: unknown) {
      setDupStatus({
        type: 'error',
        msg: `❌ 一括整理エラー: ${err instanceof Error ? err.message : String(err)}`,
      });
      await fetchWeaknesses();
    } finally {
      setIsDedupRunning(false);
    }
  };

  const saveSingleCard = async (forceNew: boolean, updateTargetId?: string) => {
    setCreateStatus(null);
    const topicTrim = createForm.topic.trim();
    if (!topicTrim) {
      setCreateStatus({ type: 'error', msg: '❌ 論点名を入力してください。' });
      return;
    }

    if (!forceNew && !updateTargetId && createDuplicateCheck.exact) {
      setCreateStatus({
        type: 'error',
        msg: `⚠️ 同じ科目・論点のカードが既に登録されています（「${createDuplicateCheck.exact.topic}」）。重複登録を防ぐため停止しました。下のボタンから既存カードを上書き補強するか、開いて編集してください。`,
      });
      return;
    }

    setIsCreating(true);
    try {
      if (updateTargetId) {
        const { error } = await supabase
          .from('weaknesses')
          .update({
            subject: createForm.subject,
            topic: topicTrim,
            legal_interest: createForm.legal_interest,
            norm: createForm.norm,
            application_points: createForm.application_points,
            mastery_level: Number(createForm.mastery_level) || 1,
          })
          .eq('id', updateTargetId);
        if (error) throw error;
        setCreateStatus({
          type: 'success',
          msg: '✅ 既存の弱点カードを上書き更新（補強）しました！復習回数は維持されています。',
        });
      } else {
        const { error } = await supabase.from('weaknesses').insert([
          {
            subject: createForm.subject,
            topic: topicTrim,
            legal_interest: createForm.legal_interest,
            norm: createForm.norm,
            application_points: createForm.application_points,
            mastery_level: Number(createForm.mastery_level) || 1,
            review_count: 0,
          },
        ]);
        if (error) throw error;
        setCreateStatus({ type: 'success', msg: '✅ 弱点カードを1件登録しました！' });
      }

      setCreateForm({
        ...createForm,
        topic: '',
        legal_interest: '',
        norm: '',
        application_points: '',
        mastery_level: 1,
      });
      await fetchWeaknesses();
    } catch (err: unknown) {
      setCreateStatus({
        type: 'error',
        msg: `❌ 保存エラー: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleCreateSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveSingleCard(false);
  };

  const handleImportJson = async () => {
    setImportStatus(null);
    const preview = parseJsonInput(jsonInput);
    if (preview.error) {
      setImportStatus({ type: 'error', msg: `❌ ${preview.error}` });
      return;
    }

    setIsImporting(true);
    try {
      const existingMap = new Map<string, Weakness>();
      for (const ex of allItems) {
        const k = makeDupKey(ex.subject, ex.topic);
        if (!existingMap.has(k)) existingMap.set(k, ex);
      }

      // JSON内重複は長文優先で統合してからDB照合
      const dedupedJson = new Map<string, WeaknessInputRecord>();
      let jsonDupCount = 0;
      for (const rec of preview.records) {
        const k = makeDupKey(rec.subject, rec.topic);
        const prev = dedupedJson.get(k);
        if (prev) {
          jsonDupCount += 1;
          dedupedJson.set(k, {
            subject: prev.subject,
            topic: prev.topic,
            legal_interest: pickRichestText([prev.legal_interest, rec.legal_interest]),
            norm: pickRichestText([prev.norm, rec.norm]),
            application_points: pickRichestText([prev.application_points, rec.application_points]),
            mastery_level: Math.min(prev.mastery_level, rec.mastery_level),
          });
        } else {
          dedupedJson.set(k, rec);
        }
      }

      const toInsert: Array<WeaknessInputRecord & { review_count: number }> = [];
      const toUpdate: Array<{ id: string; record: WeaknessInputRecord }> = [];
      let dbDupSkipped = 0;

      for (const [k, rec] of dedupedJson.entries()) {
        const ex = existingMap.get(k);
        if (ex) {
          if (importMode === 'merge') {
            toUpdate.push({
              id: ex.id,
              record: {
                subject: ex.subject,
                topic: ex.topic,
                legal_interest: pickRichestText([ex.legal_interest, rec.legal_interest]),
                norm: pickRichestText([ex.norm, rec.norm]),
                application_points: pickRichestText([ex.application_points, rec.application_points]),
                mastery_level: Math.min(ex.mastery_level || 1, rec.mastery_level || 1),
              },
            });
          } else {
            dbDupSkipped += 1;
          }
        } else {
          toInsert.push({ ...rec, review_count: 0 });
        }
      }

      if (toInsert.length > 0) {
        const { error } = await supabase.from('weaknesses').insert(toInsert);
        if (error) throw error;
      }

      for (const u of toUpdate) {
        const { error } = await supabase
          .from('weaknesses')
          .update({
            subject: u.record.subject,
            topic: u.record.topic,
            legal_interest: u.record.legal_interest,
            norm: u.record.norm,
            application_points: u.record.application_points,
            mastery_level: u.record.mastery_level,
          })
          .eq('id', u.id);
        if (error) throw error;
      }

      const parts: string[] = [`新規登録 ${toInsert.length}件`];
      if (toUpdate.length > 0) parts.push(`既存統合補強 ${toUpdate.length}件`);
      if (dbDupSkipped > 0) parts.push(`DB重複スキップ ${dbDupSkipped}件`);
      if (jsonDupCount > 0) parts.push(`JSON内重複統合 ${jsonDupCount}件`);

      setImportStatus({
        type: 'success',
        msg: `✅ 処理完了：${parts.join(' ／ ')}`,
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

  const hasActiveFilter = selectedSubject !== 'ALL' || searchQuery.trim() !== '' || statusFilter !== 'ALL';
  const dueTotalCount = useMemo(() => allItems.filter((it) => isDueItem(it.next_review_at)).length, [allItems]);
  const lv1TotalCount = useMemo(() => allItems.filter((it) => it.mastery_level === 1).length, [allItems]);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f1f5f9', color: '#0f172a', display: 'flex', flexDirection: 'column', fontFamily: 'sans-serif' }}>
      <header style={{ minHeight: '48px', backgroundColor: '#ffffff', borderBottom: '1px solid #cbd5e1', padding: '8px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 1px 2px rgba(0,0,0,0.04)', flexWrap: 'wrap', gap: '8px', position: 'sticky', top: 0, zIndex: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '18px' }}>🎯</span>
          <span style={{ fontSize: '14px', fontWeight: '900', color: '#0f172a' }}>
            2027予備試験 弱点DB
          </span>
          <span style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '9999px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontWeight: 'bold' }}>
            登録: {allItems.length}件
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
              📱 復習・検索
            </button>
            <button
              type="button"
              onClick={() => {
                setDupStatus(null);
                setActiveTab('dups');
              }}
              style={{
                padding: '4px 10px',
                fontSize: '12px',
                fontWeight: 'bold',
                borderRadius: '6px',
                border: activeTab === 'dups'
                  ? '1.5px solid #d97706'
                  : duplicateGroups.length > 0
                    ? '1.5px solid #f59e0b'
                    : '1px solid #cbd5e1',
                backgroundColor: activeTab === 'dups'
                  ? '#d97706'
                  : duplicateGroups.length > 0
                    ? '#fffbeb'
                    : '#ffffff',
                color: activeTab === 'dups'
                  ? '#ffffff'
                  : duplicateGroups.length > 0
                    ? '#b45309'
                    : '#475569',
                cursor: 'pointer',
              }}
            >
              🧹 重複整理{duplicateGroups.length > 0 ? ` (${duplicateGroups.length}組)` : ''}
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
            <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#475569', marginRight: '3px' }}>文字</span>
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

          <Link href={`/overview${adminQuery}`} style={dashboardLinkStyle}>
            🧭 統合レポート
          </Link>
          <Link href={`/practice${adminQuery}`} style={practiceLinkStyle}>
            ⚖️ 論文起案へ戻る
          </Link>
          <Link href={`/dashboard${adminQuery}`} style={dashboardLinkStyle}>
            📊 答案履歴
          </Link>
        </div>
      </header>

      <main style={{ flex: 1, maxWidth: '860px', width: '100%', margin: '0 auto', padding: '16px', boxSizing: 'border-box' }}>
        {fetchError && (
          <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px', fontSize: '13px', color: '#991b1b', fontWeight: 'bold' }}>
            ❌ 取得エラー: {fetchError}
          </div>
        )}

        {/* タブ1：スマホ復習・検索・関連弱点 */}
        {activeTab === 'review' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {/* 検索・フィルターパネル */}
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
              {/* 1行目：全文検索バー */}
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '220px', position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <span style={{ position: 'absolute', left: '10px', fontSize: '14px', color: '#64748b', pointerEvents: 'none' }}>🔎</span>
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentIndex(0);
                      setShowAnswer(false);
                      setIsEditing(false);
                      if (e.target.value.trim()) setShowListView(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && filteredItems.length > 0) {
                        setShowListView(false);
                        setCurrentIndex(0);
                      }
                    }}
                    placeholder="論点・条文・規範・当てはめで検索（スペース区切りAND可／例: 354条 善意）"
                    style={{
                      width: '100%',
                      padding: '8px 34px 8px 34px',
                      fontSize: '13px',
                      border: '1.5px solid #cbd5e1',
                      borderRadius: '8px',
                      color: '#0f172a',
                      backgroundColor: '#f8fafc',
                      outline: 'none',
                      boxSizing: 'border-box',
                    }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setCurrentIndex(0);
                        setShowListView(false);
                      }}
                      title="検索をクリア"
                      style={{ position: 'absolute', right: '8px', border: 'none', background: 'none', fontSize: '15px', color: '#64748b', cursor: 'pointer', padding: '2px 4px' }}
                    >
                      ✕
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowListView((prev) => !prev)}
                  style={{
                    padding: '7px 12px',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    borderRadius: '8px',
                    border: showListView ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                    backgroundColor: showListView ? '#eff6ff' : '#ffffff',
                    color: showListView ? '#1d4ed8' : '#334155',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {showListView ? '📋 一覧を閉じる' : `📋 一覧 (${filteredItems.length})`}
                </button>
              </div>

              {/* 2行目：科目・ソート・ページ送り */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#64748b' }}>科目:</span>
                    <select
                      value={selectedSubject}
                      onChange={(e) => {
                        setSelectedSubject(e.target.value);
                        setCurrentIndex(0);
                        setShowAnswer(false);
                        setIsEditing(false);
                        setLinkNotice(null);
                      }}
                      style={{
                        fontSize: '12px',
                        fontWeight: 'bold',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: '1.5px solid #2563eb',
                        backgroundColor: '#eff6ff',
                        color: '#1d4ed8',
                        cursor: 'pointer',
                        outline: 'none',
                      }}
                    >
                      <option value="ALL">全科目 ({allItems.length})</option>
                      {subjectOptions.map((sub) => (
                        <option key={sub} value={sub}>
                          {sub} ({subjectCounts.get(sub) ?? 0})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#64748b' }}>順:</span>
                    <select
                      value={sortMode}
                      onChange={(e) => {
                        setSortMode(e.target.value as SortMode);
                        setCurrentIndex(0);
                      }}
                      style={{
                        fontSize: '12px',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        backgroundColor: '#ffffff',
                        color: '#334155',
                        cursor: 'pointer',
                        outline: 'none',
                      }}
                    >
                      <option value="PRIORITY">弱点優先（Lv→期限）</option>
                      <option value="DUE_ASC">期限が近い順</option>
                      <option value="LOW_REVIEW">復習が少ない順</option>
                      <option value="TOPIC">科目・論点名順</option>
                    </select>
                  </div>
                </div>

                {filteredItems.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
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
                    <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#1d4ed8', whiteSpace: 'nowrap' }}>
                      {currentIndex + 1} / {filteredItems.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (currentIndex < filteredItems.length - 1) {
                          setCurrentIndex(currentIndex + 1);
                          setShowAnswer(false);
                          setIsEditing(false);
                        }
                      }}
                      disabled={currentIndex >= filteredItems.length - 1}
                      style={{
                        padding: '4px 10px',
                        fontSize: '12px',
                        fontWeight: 'bold',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        backgroundColor: currentIndex >= filteredItems.length - 1 ? '#f1f5f9' : '#ffffff',
                        color: currentIndex >= filteredItems.length - 1 ? '#94a3b8' : '#0f172a',
                        cursor: currentIndex >= filteredItems.length - 1 ? 'not-allowed' : 'pointer',
                      }}
                    >
                      次へ &gt;
                    </button>
                  </div>
                )}
              </div>

              {/* 3行目：状態クイック絞り込みピル */}
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                {([
                  { id: 'ALL', label: `すべて (${allItems.length})`, color: '#334155', bg: '#f1f5f9', border: '#cbd5e1' },
                  { id: 'DUE', label: `期限到来 (${dueTotalCount})`, color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
                  { id: 'LV1', label: `Lv.1 要強化 (${lv1TotalCount})`, color: '#dc2626', bg: '#fff1f2', border: '#fecdd3' },
                  { id: 'LV2', label: 'Lv.2 あと一歩', color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
                  { id: 'LV3', label: 'Lv.3 完璧', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
                  { id: 'DUP', label: `重複候補 (${duplicateIdSet.size})`, color: '#92400e', bg: '#fef3c7', border: '#fcd34d' },
                ] as const).map((pill) => {
                  const active = statusFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => {
                        setStatusFilter(pill.id);
                        setCurrentIndex(0);
                        setShowAnswer(false);
                        setIsEditing(false);
                      }}
                      style={{
                        padding: '3px 10px',
                        fontSize: '11px',
                        fontWeight: 'bold',
                        borderRadius: '9999px',
                        border: active ? `1.5px solid ${pill.color}` : `1px solid ${pill.border}`,
                        backgroundColor: active ? pill.color : pill.bg,
                        color: active ? '#ffffff' : pill.color,
                        cursor: 'pointer',
                      }}
                    >
                      {pill.label}
                    </button>
                  );
                })}

                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubject('ALL');
                      setSearchQuery('');
                      setStatusFilter('ALL');
                      setShowListView(false);
                      setCurrentIndex(0);
                    }}
                    style={{
                      padding: '3px 8px',
                      fontSize: '11px',
                      color: '#2563eb',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontWeight: 'bold',
                      textDecoration: 'underline',
                    }}
                  >
                    条件リセット
                  </button>
                )}
              </div>
            </div>

            {linkNotice && (
              <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '10px 14px', fontSize: '13px', color: '#92400e', fontWeight: 'bold' }}>
                ⚠️ {linkNotice}
              </div>
            )}

            {duplicateGroups.length > 0 && (
              <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '8px', padding: '9px 14px', fontSize: '12px', color: '#92400e', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <span>
                  ⚠️ 同一科目・同一論点の重複候補が <strong>{duplicateGroups.length}組（{duplicateIdSet.size}件）</strong> あります。
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDupStatus(null);
                    setActiveTab('dups');
                  }}
                  style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #d97706', backgroundColor: '#d97706', color: '#ffffff', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  重複を整理する →
                </button>
              </div>
            )}

            {showListView && filteredItems.length > 0 && (
              <div style={{ backgroundColor: '#ffffff', border: '1px solid #93c5fd', borderRadius: '10px', padding: '12px 14px', maxHeight: '280px', overflowY: 'auto', boxShadow: '0 2px 4px rgba(0,0,0,0.04)' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e3a8a', marginBottom: '8px' }}>
                  ヒット一覧（{filteredItems.length}件・クリックでそのカードを表示）
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {filteredItems.map((it, idx) => {
                    const isCurrent = idx === currentIndex;
                    const isDup = duplicateIdSet.has(it.id);
                    const due = isDueItem(it.next_review_at);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setCurrentIndex(idx);
                          setShowAnswer(false);
                          setIsEditing(false);
                          setShowListView(false);
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          borderRadius: '8px',
                          border: isCurrent ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                          backgroundColor: isCurrent ? '#eff6ff' : '#f8fafc',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '2px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 'bold', color: '#1d4ed8', backgroundColor: '#dbeafe', padding: '1px 6px', borderRadius: '4px' }}>
                              {it.subject}
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 'bold', color: it.mastery_level === 1 ? '#dc2626' : it.mastery_level === 2 ? '#b45309' : '#15803d' }}>
                              Lv.{it.mastery_level}
                            </span>
                            {due && <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#b91c1c', backgroundColor: '#fee2e2', padding: '1px 5px', borderRadius: '4px' }}>期限</span>}
                            {isDup && <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#92400e', backgroundColor: '#fef3c7', padding: '1px 5px', borderRadius: '4px' }}>重複候補</span>}
                            <span style={{ fontSize: '11px', color: '#64748b' }}>復習{it.review_count}回</span>
                          </div>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {it.topic}
                          </div>
                        </div>
                        <span style={{ fontSize: '11px', color: '#2563eb', fontWeight: 'bold', whiteSpace: 'nowrap' }}>開く →</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {loading ? (
              <div style={{ textAlign: 'center', padding: '48px', fontWeight: 'bold', color: '#64748b' }}>
                読み込み中...
              </div>
            ) : filteredItems.length === 0 ? (
              <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '32px', textAlign: 'center', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
                <p style={{ fontSize: '16px', fontWeight: 'bold', color: '#0f172a', margin: '0 0 8px 0' }}>
                  {allItems.length === 0 ? 'まだ弱点データがありません' : '検索・絞り込み条件に一致するカードがありません'}
                </p>
                <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 18px 0' }}>
                  {allItems.length === 0
                    ? '上の「➕ 個別登録」または「📥 JSON一括登録」から弱点データを登録してください。'
                    : 'キーワードや科目・状態フィルターを解除してお試しください。'}
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubject('ALL');
                        setSearchQuery('');
                        setStatusFilter('ALL');
                        setShowListView(false);
                      }}
                      style={{ padding: '10px 18px', backgroundColor: '#2563eb', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer' }}
                    >
                      すべての条件をクリア
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('create')}
                    style={{ padding: '10px 18px', backgroundColor: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    ➕ 1件新規登録へ
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('import')}
                    style={{ padding: '10px 18px', backgroundColor: '#ffffff', color: '#1d4ed8', border: '1px solid #93c5fd', borderRadius: '8px', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    📥 JSON一括登録へ
                  </button>
                </div>
              </div>
            ) : currentItem ? (
              <>
                <div style={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #cbd5e1',
                  borderLeft: currentItem.mastery_level === 1 ? '5px solid #dc2626' : currentItem.mastery_level === 2 ? '5px solid #d97706' : '5px solid #16a34a',
                  borderRadius: '12px',
                  padding: '20px',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.04)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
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
                      {isDueItem(currentItem.next_review_at) && (
                        <span style={{ fontSize: '11px', fontWeight: 'bold', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#fee2e2', color: '#b91c1c' }}>
                          期限到来（{formatShortDate(currentItem.next_review_at)}）
                        </span>
                      )}
                      {duplicateIdSet.has(currentItem.id) && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('dups')}
                          style={{ fontSize: '11px', fontWeight: 'bold', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#fef3c7', border: '1px solid #fcd34d', color: '#92400e', cursor: 'pointer' }}
                        >
                          ⚠️ 重複候補あり（整理へ）
                        </button>
                      )}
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
                    <>
                      <div style={{ marginBottom: '14px' }}>
                        <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#64748b', marginBottom: '4px' }}>【論点】</div>
                        <h2 style={{ fontSize: currentFs.title, fontWeight: '900', color: '#0f172a', margin: 0, lineHeight: '1.5' }}>
                          {currentItem.topic}
                        </h2>
                      </div>

                      {currentQuickChips.length > 0 && (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px' }}>
                          <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 'bold' }}>関連検索:</span>
                          {currentQuickChips.map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => {
                                setSelectedSubject('ALL');
                                setStatusFilter('ALL');
                                setSearchQuery(chip);
                                setShowListView(true);
                                setCurrentIndex(0);
                              }}
                              style={{ padding: '2px 8px', fontSize: '11px', borderRadius: '9999px', border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', color: '#1e40af', cursor: 'pointer', fontWeight: 'bold' }}
                              title={`「${chip}」で全弱点を検索`}
                            >
                              #{chip}
                            </button>
                          ))}
                        </div>
                      )}

                      {!showAnswer ? (
                        <div>
                          <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '14px', marginBottom: '16px', fontSize: currentFs.sub, color: '#92400e', lineHeight: '1.6' }}>
                            頭の中で <strong>①保護法益（根っこ）→ ②判例の規範 → ③当てはめ・要件事実</strong> を30秒で想起してからボタンを押してください。
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowAnswer(true)}
                            style={{ width: '100%', padding: '14px', fontSize: '16px', fontWeight: 'bold', border: 'none', borderRadius: '8px', backgroundColor: '#2563eb', color: '#ffffff', cursor: 'pointer', boxShadow: '0 2px 4px rgba(37,99,235,0.2)' }}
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

                {relatedWeaknesses.length > 0 && (
                  <section style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '14px 16px', boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                      <strong style={{ fontSize: '13px', color: '#1e3a8a' }}>
                        🔗 関連弱点（続けて補強・{relatedWeaknesses.length}件）
                      </strong>
                      <span style={{ fontSize: '11px', color: '#64748b' }}>
                        同じ条文・論点語句を含むカード（クリックで即ジャンプ）
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {relatedWeaknesses.map((rel) => (
                        <button
                          key={rel.item.id}
                          type="button"
                          onClick={() => jumpToCardById(rel.item.id)}
                          style={{
                            textAlign: 'left',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: rel.isExactDup ? '1.5px solid #f59e0b' : '1px solid #e2e8f0',
                            backgroundColor: rel.isExactDup ? '#fffbeb' : '#f8fafc',
                            cursor: 'pointer',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '2px' }}>
                              <span style={{ fontSize: '11px', fontWeight: 'bold', color: '#1d4ed8', backgroundColor: '#eff6ff', padding: '1px 6px', borderRadius: '4px' }}>
                                {rel.item.subject}
                              </span>
                              <span style={{ fontSize: '11px', fontWeight: 'bold', color: rel.item.mastery_level === 1 ? '#dc2626' : rel.item.mastery_level === 2 ? '#b45309' : '#15803d' }}>
                                Lv.{rel.item.mastery_level}
                              </span>
                              {rel.isExactDup && (
                                <span style={{ fontSize: '10px', fontWeight: 'bold', color: '#92400e', backgroundColor: '#fde68a', padding: '1px 6px', borderRadius: '4px' }}>
                                  重複候補
                                </span>
                              )}
                              {rel.reasons.map((rs) => (
                                <span key={rs} style={{ fontSize: '10px', color: '#475569', backgroundColor: '#e2e8f0', padding: '1px 6px', borderRadius: '4px' }}>
                                  共通: {rs}
                                </span>
                              ))}
                            </div>
                            <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#0f172a' }}>
                              {rel.item.topic}
                            </div>
                          </div>
                          <span style={{ fontSize: '11px', color: '#2563eb', fontWeight: 'bold', whiteSpace: 'nowrap' }}>補強 →</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : null}
          </div>
        )}

        {/* タブ2：重複チェック・統合・削除 */}
        {activeTab === 'dups' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <section style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '18px', boxShadow: '0 2px 4px rgba(0,0,0,0.04)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '900', color: '#0f172a' }}>
                    🧹 重複登録チェック・排除（同一科目・同一論点）
                  </h3>
                  <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#475569' }}>
                    統合レポート（/overview）と同じ正規化ルール（全角半角・空白・括弧・句読点差を吸収）で全 {allItems.length}件を検査しています。
                  </p>
                </div>

                {duplicateGroups.length > 0 && (
                  <button
                    type="button"
                    disabled={isDedupRunning}
                    onClick={handleAutoMergeAllDuplicates}
                    style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', backgroundColor: isDedupRunning ? '#94a3b8' : '#d97706', color: '#ffffff', fontSize: '12px', fontWeight: 'bold', cursor: isDedupRunning ? 'not-allowed' : 'pointer' }}
                  >
                    {isDedupRunning ? '処理中...' : `⚡ 全${duplicateGroups.length}組を一括統合・重複削除`}
                  </button>
                )}
              </div>

              {dupStatus && (
                <div style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
                  marginBottom: '12px',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  backgroundColor: dupStatus.type === 'success' ? '#dcfce7' : '#fee2e2',
                  color: dupStatus.type === 'success' ? '#166534' : '#991b1b',
                  border: `1px solid ${dupStatus.type === 'success' ? '#86efac' : '#fecaca'}`,
                }}>
                  {dupStatus.msg}
                </div>
              )}

              {duplicateGroups.length === 0 ? (
                <div style={{ padding: '18px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', fontSize: '13px', color: '#166534', fontWeight: 'bold' }}>
                  ✅ 完全一致（同一科目・同一論点）の重複登録はありません。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {duplicateGroups.map((group) => (
                    <div key={group.key} style={{ border: '1.5px solid #fcd34d', backgroundColor: '#fffbeb', borderRadius: '10px', padding: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '14px', color: '#78350f' }}>
                          [{group.subject}] {group.topic}（{group.items.length}件）
                        </div>
                        <button
                          type="button"
                          disabled={isDedupRunning}
                          onClick={() => resolveGroupKeep(group.items, group.recommendedKeepId, true)}
                          style={{ padding: '5px 12px', borderRadius: '6px', border: 'none', backgroundColor: '#16a34a', color: '#ffffff', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                        >
                          ✨ 推奨1件へ本文統合＋重複削除
                        </button>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {group.items.map((it) => {
                          const isRec = it.id === group.recommendedKeepId;
                          return (
                            <div key={it.id} style={{ backgroundColor: '#ffffff', border: isRec ? '1.5px solid #16a34a' : '1px solid #cbd5e1', borderRadius: '8px', padding: '10px 12px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '4px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '12px' }}>
                                  {isRec && (
                                    <span style={{ backgroundColor: '#dcfce7', color: '#166534', fontWeight: 'bold', padding: '1px 6px', borderRadius: '4px', fontSize: '10px' }}>
                                      残す推奨
                                    </span>
                                  )}
                                  <span style={{ fontWeight: 'bold' }}>Lv.{it.mastery_level}</span>
                                  <span style={{ color: '#475569' }}>復習 {it.review_count}回</span>
                                  <span style={{ color: '#475569' }}>本文 {contentLength(it)}文字</span>
                                  <span style={{ color: '#64748b' }}>次回 {formatShortDate(it.next_review_at)}</span>
                                </div>
                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                  <button
                                    type="button"
                                    onClick={() => jumpToCardById(it.id, true)}
                                    style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', fontSize: '11px', cursor: 'pointer' }}
                                  >
                                    開く
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDedupRunning}
                                    onClick={() => resolveGroupKeep(group.items, it.id, true)}
                                    style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #16a34a', backgroundColor: '#f0fdf4', color: '#166534', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                                  >
                                    これを残して統合
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDedupRunning}
                                    onClick={() => resolveGroupKeep(group.items, it.id, false)}
                                    style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #fecdd3', backgroundColor: '#fff1f2', color: '#be123c', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                                  >
                                    このまま他を削除
                                  </button>
                                </div>
                              </div>
                              <div style={{ fontSize: '12px', color: '#334155', lineHeight: 1.5 }}>
                                {it.norm ? it.norm.slice(0, 120) + (it.norm.length > 120 ? '…' : '') : '（規範未入力）'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 類似論点候補（手動点検・自動削除対象外） */}
            <section style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '18px', boxShadow: '0 2px 4px rgba(0,0,0,0.04)' }}>
              <h3 style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: '900', color: '#0f172a' }}>
                🔍 類似論点候補（手動点検・{similarPairs.length}組）
              </h3>
              <p style={{ margin: '0 0 12px', fontSize: '12px', color: '#475569' }}>
                表記が少し違うだけで中身が重なる弱点候補です（自動では削除されません。別論点として残すべきものはそのままにしてください）。
              </p>

              {similarPairs.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#64748b' }}>強い類似候補は検出されませんでした。</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {similarPairs.map((pair) => (
                    <div key={pair.key} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px', backgroundColor: '#f8fafc' }}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
                        <span style={{ fontSize: '11px', fontWeight: 'bold', color: '#1d4ed8', backgroundColor: '#dbeafe', padding: '1px 6px', borderRadius: '4px' }}>
                          {pair.itemA.subject}
                        </span>
                        {pair.reasons.map((r) => (
                          <span key={r} style={{ fontSize: '10px', color: '#475569', backgroundColor: '#e2e8f0', padding: '1px 6px', borderRadius: '4px' }}>
                            共通: {r}
                          </span>
                        ))}
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '6px' }}>
                        {[pair.itemA, pair.itemB].map((it) => (
                          <div key={it.id} style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                            <div style={{ flex: 1, minWidth: '200px' }}>
                              <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#0f172a' }}>{it.topic}</div>
                              <div style={{ fontSize: '11px', color: '#64748b' }}>
                                Lv.{it.mastery_level} ／ 復習{it.review_count}回 ／ 本文{contentLength(it)}文字
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => jumpToCardById(it.id, true)}
                                style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', fontSize: '11px', cursor: 'pointer' }}
                              >
                                開く
                              </button>
                              <button
                                type="button"
                                disabled={isDedupRunning}
                                onClick={() => resolveGroupKeep([pair.itemA, pair.itemB], it.id, true)}
                                style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #16a34a', backgroundColor: '#f0fdf4', color: '#166534', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}
                              >
                                こちらを残して統合
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* タブ3：1件ずつ直接新規登録（重複防止ガード付） */}
        {activeTab === 'create' && (
          <form onSubmit={handleCreateSingle} style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '20px', boxShadow: '0 2px 4px rgba(0,0,0,0.04)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3 style={{ margin: 0, color: '#0f172a', fontSize: '16px', fontWeight: '900' }}>
              ➕ 新規弱点カードを1件登録（重複防止ガード付）
            </h3>
            <p style={{ fontSize: '13px', color: '#475569', margin: 0 }}>
              入力中に同じ論点や関連論点が既にあるか自動チェックし、重複登録を防ぎます。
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

            {createDuplicateCheck.exact && (
              <div style={{ backgroundColor: '#fef2f2', border: '1.5px solid #fca5a5', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', color: '#991b1b' }}>
                <div style={{ fontWeight: 'bold', marginBottom: '6px' }}>
                  ⚠️ 同一科目・同一論点のカードが既にあります：{createDuplicateCheck.exact.topic}
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={isCreating}
                    onClick={() => saveSingleCard(false, createDuplicateCheck.exact!.id)}
                    style={{ padding: '5px 12px', borderRadius: '6px', border: 'none', backgroundColor: '#16a34a', color: '#ffffff', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
                  >
                    既存カードを上書き補強（復習回数維持）
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToCardById(createDuplicateCheck.exact!.id, true)}
                    style={{ padding: '5px 12px', borderRadius: '6px', border: '1px solid #991b1b', backgroundColor: '#ffffff', color: '#991b1b', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
                  >
                    既存カードを開く
                  </button>
                  <button
                    type="button"
                    disabled={isCreating}
                    onClick={() => saveSingleCard(true)}
                    style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', color: '#475569', fontSize: '11px', cursor: 'pointer' }}
                  >
                    別カードとして強制登録
                  </button>
                </div>
              </div>
            )}

            {!createDuplicateCheck.exact && createDuplicateCheck.similar.length > 0 && (
              <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', color: '#92400e' }}>
                <div style={{ fontWeight: 'bold', marginBottom: '6px' }}>
                  💡 類似・関連する既存カードがあります（上書き補強も検討できます）:
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {createDuplicateCheck.similar.map((s) => (
                    <div key={s.item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span>[{s.item.subject}] {s.item.topic}</span>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          type="button"
                          onClick={() => jumpToCardById(s.item.id, true)}
                          style={{ padding: '2px 8px', fontSize: '11px', borderRadius: '4px', border: '1px solid #cbd5e1', backgroundColor: '#ffffff', cursor: 'pointer' }}
                        >
                          確認
                        </button>
                        <button
                          type="button"
                          disabled={isCreating}
                          onClick={() => saveSingleCard(false, s.item.id)}
                          style={{ padding: '2px 8px', fontSize: '11px', borderRadius: '4px', border: '1px solid #d97706', backgroundColor: '#fef3c7', color: '#92400e', fontWeight: 'bold', cursor: 'pointer' }}
                        >
                          上書き補強
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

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

        {/* タブ4：JSON一括登録（重複チェック＆自動統合・除外付き） */}
        {activeTab === 'import' && (
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '20px', boxShadow: '0 2px 4px rgba(0,0,0,0.04)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <h3 style={{ margin: '0 0 6px 0', color: '#0f172a', fontSize: '16px', fontWeight: '900' }}>
                📥 AI先生の弱点JSONを一括登録（重複排除ガード付）
              </h3>
              <p style={{ fontSize: '13px', color: '#475569', lineHeight: '1.6', margin: 0 }}>
                貼り付けたJSON内・既存DB内の両方について「同一科目・同一論点」を事前検査します（前後の <code>```json</code> マーク付きのままOK）。
              </p>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px', fontSize: '12px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: importMode === 'skip' ? 'bold' : 'normal' }}>
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'skip'}
                  onChange={() => setImportMode('skip')}
                />
                重複はスキップして新規のみ登録（推奨）
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: importMode === 'merge' ? 'bold' : 'normal' }}>
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                />
                重複した既存カードへ統合補強（長文優先・復習回数維持）
              </label>
            </div>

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
                outline: 'none',
              }}
            />

            {importPreview && (
              importPreview.error ? (
                <div style={{ padding: '8px 12px', borderRadius: '8px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', fontSize: '12px', color: '#991b1b', fontWeight: 'bold' }}>
                  ❌ {importPreview.error}
                </div>
              ) : (
                <div style={{ padding: '10px 12px', borderRadius: '8px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', fontSize: '12px', color: '#1e3a8a', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ fontWeight: 'bold' }}>
                    事前チェック：新規 <strong>{importPreview.newItems.length}件</strong> ／ DB既存と重複 <strong>{importPreview.dupInDb.length}件</strong> ／ JSON内重複 <strong>{importPreview.dupInJson.length}件</strong>
                    {importPreview.similarCount > 0 ? `（類似候補 ${importPreview.similarCount}件あり）` : ''}
                  </div>
                  {importPreview.dupInDb.length > 0 && (
                    <div style={{ fontSize: '11px', color: '#334155' }}>
                      重複対象: {importPreview.dupInDb.map((d) => `[${d.record.subject}] ${d.record.topic}`).join('、')}
                    </div>
                  )}
                </div>
              )
            )}

            {importStatus && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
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
              disabled={isImporting || !jsonInput.trim() || Boolean(importPreview?.error)}
              style={{
                width: '100%',
                padding: '13px',
                fontSize: '15px',
                border: 'none',
                borderRadius: '8px',
                backgroundColor: isImporting || !jsonInput.trim() || Boolean(importPreview?.error) ? '#94a3b8' : '#2563eb',
                color: '#ffffff',
                cursor: isImporting || !jsonInput.trim() || Boolean(importPreview?.error) ? 'not-allowed' : 'pointer',
                fontWeight: 'bold',
              }}
            >
              {isImporting
                ? '登録処理中...'
                : importMode === 'merge'
                  ? '重複を統合補強＋新規を一括登録する'
                  : '重複を除いて新規のみ一括登録する'}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

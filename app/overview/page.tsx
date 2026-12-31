'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';

type TextScale = 'normal' | 'medium' | 'large';
const SCALE_MAP: Record<TextScale, { base: string; small: string; heading: string; label: string }> = {
  normal: { base: '14px', small: '12px', heading: '20px', label: '標準' },
  medium: { base: '16px', small: '14px', heading: '23px', label: '中' },
  large: { base: '18px', small: '16px', heading: '26px', label: '大' },
};

const PAGE_SIZE = 30;

interface SystemItem {
  key: string;
  label: string;
  done: number;
  target: number;
  pct: number;
  detail: string;
}

interface WeaknessItem {
  id: string;
  subject: string;
  topic: string;
  mastery_raw: string | number | null;
  mastery_score: number | null;
  is_weak: boolean;
  is_due: boolean;
  review_count: number;
  next_review_at: string | null;
  norm_snippet: string;
  application_snippet: string;
  priority_score: number;
}

interface SnapshotRow {
  id: string;
  snapshot_date: string;
  generated_at: string;
  model_name: string | null;
  elapsed_sec: number | null;
  ai_status: string;
  summary_json: {
    planName: string;
    targetDate: string;
    daysLeft: number;
    overallProgressPct: number;
    systems: SystemItem[];
    notes?: {
      selectedSyncId?: string | null;
      tantouSyncRows?: number;
      masteryDistribution?: Record<string, number>;
      tantouMistakeBySubject?: Record<string, number>;
      totalGeminiCostJpy?: number;
    };
    weaknessSummary: {
      total: number;
      weakCount: number;
      dueCount: number;
      bySubject: Record<string, number>;
    };
    weaknessItems: WeaknessItem[];
  };
  ai_report_json: {
    overall_summary?: string;
    pace_assessment?: string;
    lagging_areas?: string[];
    weakness_clusters?: Array<{
      theme: string;
      subject: string;
      weakness_ids: string[];
      reason: string;
    }>;
    weekly_priorities?: Array<{
      priority: number;
      action: string;
      target_system: string;
      related_weakness_ids: string[];
    }>;
    meta?: {
      sentWeaknessCount?: number;
      referencedValidIds?: string[];
      droppedInvalidIds?: string[];
      tps?: number | null;
      error?: string;
    };
  } | null;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[()（）・、。,.\u3000]/g, '')
    .toLowerCase();
}

function makeWeaknessDupKey(item: Pick<WeaknessItem, 'subject' | 'topic'>): string {
  return `${normalizeText(item.subject || '未分類')}::${normalizeText(item.topic || '')}`;
}

function resolveUniqueWeaknesses(
  ids: string[] | undefined,
  weaknessMap: Map<string, WeaknessItem>
): WeaknessItem[] {
  const seenIds = new Set<string>();
  const seenTopics = new Set<string>();
  const resolved: WeaknessItem[] = [];

  for (const id of ids ?? []) {
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const item = weaknessMap.get(id);
    if (!item) continue;

    const dupKey = makeWeaknessDupKey(item);
    if (seenTopics.has(dupKey)) continue;
    seenTopics.add(dupKey);

    resolved.push(item);
  }
  return resolved;
}

function getAiHeading(modelName: string | null): string {
  if (!modelName) return 'AI 総括・優先アクション';
  if (/gemini/i.test(modelName)) return 'Gemini AI 総括・優先アクション';
  return 'ローカルAI 総括・優先アクション';
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP');
}

const DAY_TAG_BY_NUM: Record<number, string> = {
  1: 'DAY001_CAPACITY',
  2: 'DAY002_FALSE_REPR',
  3: 'DAY003_MISTAKE_FRAUD',
  4: 'DAY004_AGENCY',
  5: 'DAY005_PRESCRIPTION',
  6: 'DAY006_GENERAL_MIX',
  7: 'DAY007_SUMMARY_FACTS',
  8: 'DAY008_PROPERTY_177',
  9: 'DAY009_ACQUISITION',
  10: 'DAY010_POSSESSION',
  11: 'DAY011_CO_OWNERSHIP',
  12: 'DAY012_SECURITY_MORTGAGE',
  13: 'DAY013_PLEDGE_LIEN',
  14: 'DAY014_PROPERTY_SUMMARY',
  15: 'DAY015_OBLIGATION_GENERAL',
  16: 'DAY016_ASSET_PROTECTION',
  17: 'DAY017_MULTI_PARTY_GUARANTEE',
  18: 'DAY018_ASSIGNMENT_ASSUMPTION',
  19: 'DAY019_PERFORMANCE_SUBROGATION',
  20: 'DAY020_SETOFF_EXTINCTION',
  21: 'DAY021_CONTRACT_GENERAL',
  22: 'DAY022_CONTRACT_SALE',
  23: 'DAY023_CONTRACT_LEASE',
  24: 'DAY024_CONTRACT_SERVICE',
  25: 'DAY025_QUASI_CONTRACT',
  26: 'DAY026_TORTS',
  27: 'DAY027_FAMILY_RELATIONS',
  28: 'DAY028_SUCCESSION',
  29: 'DAY029_WILL_RESERVED_SHARE',
  30: 'DAY030_CIVIL_CODE_MASTER',
  31: 'DAY031_CORP_FORMATION',
  32: 'DAY032_CORP_SHARES',
  33: 'DAY033_CORP_FINANCING',
  34: 'DAY034_CORP_SHAREHOLDERS_MEETING',
  35: 'DAY035_CORP_DIRECTORS_BOARD',
  36: 'DAY036_CORP_OFFICER_LIABILITY',
  37: 'DAY037_CORP_AUDIT_COMMITTEES',
  38: 'DAY038_CORP_ACCOUNTING_DIVIDEND',
  39: 'DAY039_CORP_MERGER_SPLIT',
  40: 'DAY040_CORP_REORGANIZATION_MASTER',
};

const VALID_DAY_TAGS = new Set(Object.values(DAY_TAG_BY_NUM));

interface ActionLink {
  href: string;
  label: string;
}

function resolvePriorityLinks(
  p: { target_system?: string; action?: string },
  hasRelatedWeaknesses: boolean
): { primary: ActionLink; secondary: ActionLink | null } {
  const sysText = (p.target_system || '').normalize('NFKC');
  const actText = (p.action || '').normalize('NFKC');
  const combined = `${sysText} ${actText}`;
  const sysLower = sysText.toLowerCase();
  const actLower = actText.toLowerCase();

  let dayTarget: ActionLink | null = null;
  const tagMatch = combined.match(/DAY\d{3}_[A-Z0-9_]+/i);
  if (tagMatch) {
    const upperTag = tagMatch[0].toUpperCase();
    if (VALID_DAY_TAGS.has(upperTag)) {
      const dayNum = parseInt(upperTag.slice(3, 6), 10);
      dayTarget = {
        href: `/tanto?summary=${upperTag}`,
        label: `Day ${dayNum} 肢別を開く →`,
      };
    }
  }
  if (!dayTarget) {
    const numMatch = combined.match(/(?:day\s*0*(\d{1,2})|第\s*(\d{1,2})\s*日|(\d{1,2})\s*日目)(?!\d)/i);
    const numStr = numMatch?.[1] || numMatch?.[2] || numMatch?.[3];
    if (numStr) {
      const num = parseInt(numStr, 10);
      const tag = DAY_TAG_BY_NUM[num];
      if (tag) {
        dayTarget = {
          href: `/tanto?summary=${tag}`,
          label: `Day ${num} 肢別を開く →`,
        };
      }
    }
  }

  const qidMatch = combined.match(/(?:\?qid=|qid[:=\s]+)(\d+)/i);
  const qidTarget: ActionLink | null = qidMatch
    ? { href: `/?qid=${qidMatch[1]}`, label: `過去問 #${qidMatch[1]} を開く →` }
    : null;

  const matchRoute = (textLower: string): ActionLink | null => {
    if (/(tanto(?!u)|肢別|日程|スケジュール)/.test(textLower)) {
      return dayTarget ?? { href: '/tanto', label: '短答肢別を開く →' };
    }
    if (/(一問一答|過去問|yobi_db|tantou)/.test(textLower)) {
      return qidTarget ?? { href: '/', label: '短答・一問一答を開く →' };
    }
    if (/短答/.test(textLower)) {
      if (/(一問一答|過去問|yobi_db)/.test(actLower)) {
        return qidTarget ?? { href: '/', label: '短答・一問一答を開く →' };
      }
      return dayTarget ?? { href: '/tanto', label: '短答肢別を開く →' };
    }
    if (/(弱点|weakness|要強化|期限到来)/.test(textLower)) {
      return { href: '/weakness', label: '弱点DBを開く →' };
    }
    if (/(暗記|論証カード|論証暗記|anki)/.test(textLower)) {
      return { href: '/anki', label: '暗記カードを開く →' };
    }
    if (/(履歴|dashboard|ダッシュボード|ai分析)/.test(textLower)) {
      return { href: '/dashboard', label: '答案履歴を開く →' };
    }
    if (/(論文|起案|答案|practice|cbt)/.test(textLower)) {
      return { href: '/practice', label: '論文起案室を開く →' };
    }
    if (/採点/.test(textLower)) {
      return { href: '/dashboard', label: '答案履歴を開く →' };
    }
    if (/(ドリル|drill)/.test(textLower)) {
      return { href: '/drill', label: 'ドリルを開く →' };
    }
    if (/論証/.test(textLower)) {
      return { href: '/', label: '論証・短答を開く →' };
    }
    return null;
  };

  const primary: ActionLink =
    matchRoute(sysLower) ??
    dayTarget ??
    qidTarget ??
    matchRoute(actLower) ??
    (hasRelatedWeaknesses
      ? { href: '/weakness', label: '弱点DBを開く →' }
      : { href: '/', label: '学習トップを開く →' });

  const secondary: ActionLink | null =
    dayTarget && primary.href !== dayTarget.href ? dayTarget : null;

  return { primary, secondary };
}

export default function OverviewPage() {
  const [snapshot, setSnapshot] = useState<SnapshotRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [scale, setScale] = useState<TextScale>('normal');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [onlyWeakOrDue, setOnlyWeakOrDue] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from('study_status_snapshots')
          .select('*')
          .order('generated_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (error) throw new Error(error.message);
        if (active) setSnapshot((data as SnapshotRow) ?? null);
      } catch (err) {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : '読み込みに失敗しました');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, []);

  const weaknessItems = useMemo(
    () => snapshot?.summary_json.weaknessItems ?? [],
    [snapshot]
  );

  const weaknessMap = useMemo(() => {
    const map = new Map<string, WeaknessItem>();
    for (const w of weaknessItems) {
      map.set(w.id, w);
    }
    return map;
  }, [weaknessItems]);

  const topicCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of weaknessItems) {
      const k = makeWeaknessDupKey(w);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
  }, [weaknessItems]);

  const duplicateGroupCount = useMemo(() => {
    let count = 0;
    for (const v of topicCounts.values()) {
      if (v > 1) count += 1;
    }
    return count;
  }, [topicCounts]);

  const subjects = useMemo(() => {
    const set = new Set<string>();
    for (const w of weaknessItems) {
      set.add(w.subject || '未分類');
    }
    return [...set].sort();
  }, [weaknessItems]);

  const filteredWeaknesses = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return weaknessItems.filter((w) => {
      if (subjectFilter !== 'ALL' && (w.subject || '未分類') !== subjectFilter) return false;
      if (onlyWeakOrDue && !w.is_weak && !w.is_due) return false;
      if (
        kw &&
        !`${w.subject} ${w.topic} ${w.norm_snippet} ${w.application_snippet}`
          .toLowerCase()
          .includes(kw)
      ) {
        return false;
      }
      return true;
    });
  }, [weaknessItems, subjectFilter, onlyWeakOrDue, keyword]);

  const displayedWeaknesses = useMemo(
    () => filteredWeaknesses.slice(0, visibleCount),
    [filteredWeaknesses, visibleCount]
  );

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const sz = SCALE_MAP[scale];
  const pace = snapshot?.ai_report_json?.pace_assessment || '要確認';
  const paceStyle =
    pace === '順調'
      ? { background: '#dcfce7', color: '#166534' }
      : pace === 'やや遅れ'
        ? { background: '#fef3c7', color: '#92400e' }
        : { background: '#fee2e2', color: '#991b1b' };

  const remainingCount = Math.max(0, filteredWeaknesses.length - displayedWeaknesses.length);

  return (
    <div
      className="ov-root"
      style={{
        maxWidth: '1080px',
        margin: '0 auto',
        padding: '20px 20px 32px',
        fontSize: sz.base,
        color: '#0f172a',
        lineHeight: 1.65,
        boxSizing: 'border-box',
      }}
    >
      <style>{`
        .ov-root ul { list-style-type: disc; } .ov-root ol { list-style-type: decimal; } .ov-card {
          break-inside: avoid;
          page-break-inside: avoid;
        }
        .ov-subcard {
          break-inside: avoid;
          page-break-inside: avoid;
        }
        .ov-table {
          width: 100%;
          border-collapse: collapse;
        }
        .ov-table th {
          padding: 9px 8px;
          border-bottom: 1px solid #cbd5e1;
          background: #f1f5f9;
          text-align: left;
          white-space: nowrap;
          font-weight: 700;
          color: #334155;
        }
        .ov-table td {
          padding: 10px 8px;
          border-bottom: 1px solid #e2e8f0;
          vertical-align: top;
        }
        .ov-table tr {
          break-inside: avoid;
          page-break-inside: avoid;
        }
        .ov-clamp {
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .ov-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 999px;
          font-weight: 700;
          white-space: nowrap;
          line-height: 1.4;
        }
        @media print {
          @page {
            margin: 12mm;
          }
          body {
            background: #ffffff !important;
          }
          body > nav,
          .no-print {
            display: none !important;
          }
          .ov-root {
            max-width: none !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .ov-table-wrap {
            overflow: visible !important;
          }
          .ov-table thead {
            display: table-header-group;
          }
          .ov-clamp {
            display: block !important;
            -webkit-line-clamp: unset !important;
            overflow: visible !important;
          }
          * {
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
        }
      `}</style>

      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '20px',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: sz.heading, fontWeight: 'bold', lineHeight: 1.3 }}>
            全体計画・弱点 統合レポート
          </h1>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <span style={{ fontSize: sz.small, color: '#475569' }}>文字:</span>
          {(['normal', 'medium', 'large'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setScale(k)}
              style={{
                padding: '5px 11px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                background: scale === k ? '#2563eb' : '#ffffff',
                color: scale === k ? '#ffffff' : '#334155',
                fontSize: sz.small,
                fontWeight: scale === k ? 'bold' : 'normal',
                cursor: 'pointer',
              }}
            >
              {SCALE_MAP[k].label}
            </button>
          ))}
        </div>
      </header>

      {loading && <p>スナップショットを読み込み中...</p>}

      {errorMsg && (
        <div
          style={{
            padding: '14px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '10px',
            color: '#991b1b',
          }}
        >
          取得エラー: {errorMsg}
        </div>
      )}

      {!loading && !errorMsg && !snapshot && (
        <div
          style={{
            padding: '18px',
            background: '#f8fafc',
            border: '1px solid #cbd5e1',
            borderRadius: '10px',
          }}
        >
          まだ集計スナップショットがありません。Mac 側で{' '}
          <code>npx tsx scripts/generate-status-report.ts</code> を実行して保存してください。
        </div>
      )}

      {snapshot && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <section
            className="ov-card"
            style={{
              padding: '18px',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: '12px',
                alignItems: 'baseline',
              }}
            >
              <div>
                <strong>{snapshot.summary_json.planName}</strong>
                <div style={{ fontSize: sz.small, color: '#475569' }}>
                  更新: {formatDateTime(snapshot.generated_at)} ／ 目標日:{' '}
                  {snapshot.summary_json.targetDate}（残り{' '}
                  <strong>{snapshot.summary_json.daysLeft}日</strong>）
                </div>
              </div>
              <div
                style={{
                  fontSize: sz.heading,
                  fontWeight: 'bold',
                  color: '#1d4ed8',
                  whiteSpace: 'nowrap',
                }}
              >
                全体 {snapshot.summary_json.overallProgressPct}%
              </div>
            </div>
            <div
              style={{
                marginTop: '10px',
                height: '14px',
                background: '#e2e8f0',
                borderRadius: '999px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${Math.max(0, Math.min(100, snapshot.summary_json.overallProgressPct))}%`,
                  height: '100%',
                  background: '#2563eb',
                }}
              />
            </div>
          </section>

          <section
            style={{
              padding: '18px',
              background: '#ffffff',
              border: '1px solid #93c5fd',
              borderRadius: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: '8px',
                marginBottom: '12px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: sz.base, fontWeight: 'bold', color: '#1e3a8a' }}>
                {getAiHeading(snapshot.model_name)}
              </h2>
              <span style={{ fontSize: sz.small, color: '#475569' }}>
                {snapshot.model_name || '-'} ／ 状態: {snapshot.ai_status}
                {snapshot.elapsed_sec != null ? ` ／ ${snapshot.elapsed_sec}秒` : ''}
                {snapshot.ai_report_json?.meta?.droppedInvalidIds?.length
                  ? ` ／ 存在しないID除外: ${snapshot.ai_report_json.meta.droppedInvalidIds.length}件`
                  : ''}
              </span>
            </div>

            {snapshot.ai_status === 'ok' && snapshot.ai_report_json?.overall_summary ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <p style={{ margin: 0 }}>
                  <span
                    className="ov-badge"
                    style={{
                      marginRight: '8px',
                      fontSize: sz.small,
                      ...paceStyle,
                    }}
                  >
                    {pace}
                  </span>
                  {snapshot.ai_report_json.overall_summary}
                </p>

                {snapshot.ai_report_json.lagging_areas &&
                  snapshot.ai_report_json.lagging_areas.length > 0 && (
                    <div className="ov-subcard">
                      <strong style={{ fontSize: sz.small }}>遅れ・手薄になりやすい領域</strong>
                      <ul
                        style={{
                          margin: '6px 0 0 0',
                          paddingLeft: '20px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                        }}
                      >
                        {snapshot.ai_report_json.lagging_areas.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                {snapshot.ai_report_json.weekly_priorities &&
                  snapshot.ai_report_json.weekly_priorities.length > 0 && (
                    <div className="ov-subcard">
                      <strong style={{ fontSize: sz.small }}>今週の優先アクション</strong>
                      <ol
                        style={{
                          margin: '8px 0 0 0',
                          paddingLeft: '20px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px',
                        }}
                      >
                        {snapshot.ai_report_json.weekly_priorities.map((p, i) => {
                          const uniqueRelated = resolveUniqueWeaknesses(
                            p.related_weakness_ids,
                            weaknessMap
                          );
                          const { primary, secondary } = resolvePriorityLinks(
                            p,
                            uniqueRelated.length > 0
                          );
                          return (
                            <li key={i}>
                              <div
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  alignItems: 'center',
                                  gap: '6px 10px',
                                }}
                              >
                                <span>
                                  <strong>[{p.target_system}]</strong> {p.action}
                                </span>
                                <Link
                                  href={primary.href}
                                  className="no-print"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 10px',
                                    borderRadius: '999px',
                                    background: '#eff6ff',
                                    border: '1px solid #93c5fd',
                                    color: '#1d4ed8',
                                    fontSize: sz.small,
                                    fontWeight: 700,
                                    textDecoration: 'none',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {primary.label}
                                </Link>
                                {secondary && (
                                  <Link
                                    href={secondary.href}
                                    className="no-print"
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      padding: '2px 10px',
                                      borderRadius: '999px',
                                      background: '#f0fdf4',
                                      border: '1px solid #86efac',
                                      color: '#166534',
                                      fontSize: sz.small,
                                      fontWeight: 700,
                                      textDecoration: 'none',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {secondary.label}
                                  </Link>
                                )}
                              </div>
                              {uniqueRelated.length > 0 && (
                                <div
                                  style={{
                                    marginTop: '4px',
                                    paddingLeft: '10px',
                                    borderLeft: '2px solid #bfdbfe',
                                    fontSize: sz.small,
                                    color: '#475569',
                                  }}
                                >
                                  <div
                                    style={{
                                      display: 'flex',
                                      flexWrap: 'wrap',
                                      alignItems: 'center',
                                      gap: '8px',
                                      fontWeight: 600,
                                      marginBottom: '2px',
                                    }}
                                  >
                                    <span>関連弱点（{uniqueRelated.length}件）</span>
                                    {primary.href !== '/weakness' && (
                                      <Link
                                        href="/weakness"
                                        className="no-print"
                                        style={{
                                          color: '#2563eb',
                                          fontWeight: 600,
                                          textDecoration: 'none',
                                        }}
                                      >
                                        弱点DBで確認 →
                                      </Link>
                                    )}
                                  </div>
                                  <ul
                                    style={{
                                      margin: 0,
                                      paddingLeft: '16px',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: '2px',
                                    }}
                                  >
                                    {uniqueRelated.map((w) => (
                                      <li key={w.id}>
                                        [{w.subject}] {w.topic}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}

                {snapshot.ai_report_json.weakness_clusters &&
                  snapshot.ai_report_json.weakness_clusters.length > 0 && (
                    <div>
                      <strong style={{ fontSize: sz.small }}>
                        弱点グルーピング（AI整理・ID照合済・重複排除）
                      </strong>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                          gap: '10px',
                          marginTop: '8px',
                        }}
                      >
                        {snapshot.ai_report_json.weakness_clusters.map((c, i) => {
                          const uniqueItems = resolveUniqueWeaknesses(
                            c.weakness_ids,
                            weaknessMap
                          );
                          return (
                            <div
                              key={i}
                              className="ov-subcard"
                              style={{
                                padding: '12px',
                                background: '#f8fafc',
                                border: '1px solid #cbd5e1',
                                borderRadius: '8px',
                              }}
                            >
                              <div style={{ fontWeight: 'bold', lineHeight: 1.4 }}>
                                {c.subject}: {c.theme}
                              </div>
                              <div
                                style={{
                                  fontSize: sz.small,
                                  color: '#334155',
                                  margin: '6px 0 8px',
                                }}
                              >
                                {c.reason}
                              </div>
                              {uniqueItems.length > 0 ? (
                                <ul
                                  style={{
                                    margin: 0,
                                    paddingLeft: '16px',
                                    fontSize: sz.small,
                                    color: '#475569',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '4px',
                                  }}
                                >
                                  {uniqueItems.map((w) => (
                                    <li key={w.id}>{w.topic}</li>
                                  ))}
                                </ul>
                              ) : (
                                <div style={{ fontSize: sz.small, color: '#94a3b8' }}>
                                  （照合できた論点なし）
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
              </div>
            ) : (
              <div style={{ fontSize: sz.small, color: '#64748b' }}>
                AI総括は未生成またはスキップされています。
                {snapshot.ai_report_json?.meta?.error
                  ? `（詳細: ${snapshot.ai_report_json.meta.error}）`
                  : ''}
              </div>
            )}
          </section>

          <section
            className="ov-card"
            style={{
              padding: '18px',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
            }}
          >
            <h2 style={{ margin: '0 0 12px 0', fontSize: sz.base, fontWeight: 'bold' }}>
              システム別進捗（コード集計値）
            </h2>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                gap: '12px',
              }}
            >
              {snapshot.summary_json.systems.map((s) => (
                <div
                  key={s.key}
                  className="ov-subcard"
                  style={{
                    padding: '12px',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    background: '#ffffff',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      gap: '4px 10px',
                      fontWeight: 'bold',
                    }}
                  >
                    <span style={{ minWidth: 0 }}>{s.label}</span>
                    <span style={{ whiteSpace: 'nowrap', flexShrink: 0, color: '#1e293b' }}>
                      {s.done} / {s.target}（{s.pct}%）
                    </span>
                  </div>
                  <div
                    style={{
                      margin: '8px 0 6px',
                      height: '8px',
                      background: '#e2e8f0',
                      borderRadius: '999px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.max(0, Math.min(100, s.pct))}%`,
                        height: '100%',
                        background: s.pct >= 70 ? '#16a34a' : s.pct >= 30 ? '#2563eb' : '#d97706',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: sz.small, color: '#475569' }}>{s.detail}</div>
                </div>
              ))}
            </div>
          </section>

          <section
            style={{
              padding: '18px',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                marginBottom: '12px',
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: sz.base, fontWeight: 'bold' }}>
                  弱点項目一覧（全 {snapshot.summary_json.weaknessSummary.total}件 ／ 未克服判定{' '}
                  {snapshot.summary_json.weaknessSummary.weakCount}件 ／ 期限到来{' '}
                  {snapshot.summary_json.weaknessSummary.dueCount}件）
                </h2>
                {duplicateGroupCount > 0 && (
                  <div style={{ fontSize: sz.small, color: '#b45309', marginTop: '2px' }}>
                    同一科目・同一論点の重複候補: {duplicateGroupCount}組（DB整理前は一覧上でも
                    「重複候補」と表示）
                  </div>
                )}
              </div>
              <Link
                href="/weakness"
                className="no-print"
                style={{ fontSize: sz.small, color: '#2563eb', textDecoration: 'none' }}
              >
                弱点DBで編集 →
              </Link>
            </div>

            <div
              className="no-print"
              style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}
            >
              <select
                value={subjectFilter}
                onChange={(e) => {
                  setSubjectFilter(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  background: '#fff',
                  fontSize: sz.small,
                }}
              >
                <option value="ALL">全科目</option>
                {subjects.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                placeholder="論点・規範・当てはめで検索"
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  minWidth: '220px',
                  fontSize: sz.small,
                }}
              />
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: sz.small,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={onlyWeakOrDue}
                  onChange={(e) => {
                    setOnlyWeakOrDue(e.target.checked);
                    setVisibleCount(PAGE_SIZE);
                  }}
                />
                未克服・期限到来のみ
              </label>
            </div>

            <div className="ov-table-wrap" style={{ overflowX: 'auto' }}>
              <table className="ov-table" style={{ fontSize: sz.small }}>
                <thead>
                  <tr>
                    <th>科目</th>
                    <th style={{ width: '100%' }}>論点</th>
                    <th style={{ textAlign: 'center' }}>習熟度</th>
                    <th style={{ textAlign: 'center' }}>復習回数</th>
                    <th>状態</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedWeaknesses.map((w) => {
                    const isExpanded = expandedIds.has(w.id);
                    const isDup = (topicCounts.get(makeWeaknessDupKey(w)) ?? 0) > 1;
                    const hasExtraDetail =
                      (w.norm_snippet && w.norm_snippet.length > 80) ||
                      Boolean(w.application_snippet) ||
                      Boolean(w.next_review_at);

                    return (
                      <tr key={w.id}>
                        <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                          {w.subject || '未分類'}
                        </td>
                        <td>
                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              gap: '6px',
                              fontWeight: 'bold',
                            }}
                          >
                            <span>{w.topic}</span>
                            {isDup && (
                              <span
                                className="ov-badge"
                                style={{
                                  background: '#fef3c7',
                                  color: '#92400e',
                                  fontSize: '11px',
                                }}
                              >
                                重複候補
                              </span>
                            )}
                          </div>

                          {w.norm_snippet && (
                            <div
                              className={isExpanded ? undefined : 'ov-clamp'}
                              style={{ color: '#475569', marginTop: '3px' }}
                            >
                              {w.norm_snippet}
                            </div>
                          )}

                          {isExpanded && (
                            <div
                              style={{
                                marginTop: '6px',
                                padding: '8px 10px',
                                background: '#f8fafc',
                                border: '1px solid #e2e8f0',
                                borderRadius: '6px',
                                color: '#334155',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '4px',
                              }}
                            >
                              {w.application_snippet && (
                                <div>
                                  <strong>当てはめ: </strong>
                                  {w.application_snippet}
                                </div>
                              )}
                              <div>
                                <strong>次回予定: </strong>
                                {formatDateTime(w.next_review_at)}
                              </div>
                            </div>
                          )}

                          {hasExtraDetail && (
                            <button
                              type="button"
                              className="no-print"
                              onClick={() => toggleExpand(w.id)}
                              style={{
                                marginTop: '4px',
                                padding: 0,
                                border: 'none',
                                background: 'none',
                                color: '#2563eb',
                                fontSize: sz.small,
                                cursor: 'pointer',
                              }}
                            >
                              {isExpanded ? '▲ 詳細を閉じる' : '▼ 詳細を表示'}
                            </button>
                          )}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>
                          {w.mastery_raw === null ? '-' : String(w.mastery_raw)}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', textAlign: 'center' }}>
                          {w.review_count}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', flexWrap: 'nowrap', gap: '6px' }}>
                            {w.is_due && (
                              <span
                                className="ov-badge"
                                style={{ background: '#fee2e2', color: '#b91c1c' }}
                              >
                                期限到来
                              </span>
                            )}
                            {w.is_weak && (
                              <span
                                className="ov-badge"
                                style={{ background: '#fef3c7', color: '#b45309' }}
                              >
                                要強化
                              </span>
                            )}
                            {!w.is_due && !w.is_weak && (
                              <span
                                className="ov-badge"
                                style={{ background: '#dcfce7', color: '#15803d' }}
                              >
                                定着
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {displayedWeaknesses.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}
                      >
                        条件に一致する弱点項目はありません。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div
              style={{
                marginTop: '12px',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                fontSize: sz.small,
                color: '#64748b',
              }}
            >
              <span>
                表示件数: {displayedWeaknesses.length} / 該当 {filteredWeaknesses.length}件（全{' '}
                {weaknessItems.length}件）
              </span>
              {remainingCount > 0 && (
                <div className="no-print" style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '6px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      color: '#334155',
                      fontSize: sz.small,
                      cursor: 'pointer',
                    }}
                  >
                    次の{Math.min(PAGE_SIZE, remainingCount)}件を表示
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(filteredWeaknesses.length)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '6px',
                      border: '1px solid #2563eb',
                      background: '#eff6ff',
                      color: '#1d4ed8',
                      fontSize: sz.small,
                      cursor: 'pointer',
                    }}
                  >
                    すべて表示（あと{remainingCount}件）
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

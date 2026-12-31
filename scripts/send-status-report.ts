import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';
import { createClient } from '@supabase/supabase-js';
import { extractSafeOrigin, resolvePriorityLinks, toAbsoluteAppUrl } from '../lib/priorityLinks';

dotenv.config({ path: '.env.local' });

const DRY_RUN = process.argv.includes('--dry-run');

interface SystemProgressItem {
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
  is_weak?: boolean;
  is_due?: boolean;
}

interface SummaryJson {
  planName?: string;
  snapshotDate?: string;
  targetDate?: string;
  daysLeft?: number;
  overallProgressPct?: number;
  systems?: SystemProgressItem[];
  weaknessSummary?: {
    total: number;
    weakCount: number;
    dueCount: number;
    bySubject: Record<string, number>;
  };
  weaknessItems?: WeaknessItem[];
}

interface AiReportJson {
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
    error?: string;
  } | null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatJstDateTime(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function stripInternalIdHints(text: string): string {
  return text
    .replace(/[（(]\s*W\d+(?:\s*[〜~,\-・、]\s*W?\d+)*\s*[）)]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function resolveUniqueWeaknesses(
  ids: string[] | undefined,
  weakMap: Map<string, WeaknessItem>
): WeaknessItem[] {
  if (!Array.isArray(ids)) return [];
  const seenIds = new Set<string>();
  const seenTopics = new Set<string>();
  const out: WeaknessItem[] = [];
  for (const id of ids) {
    const key = String(id).trim();
    const item = weakMap.get(key);
    if (!item) continue;
    const normTopic = item.topic.replace(/\s+/g, ' ').trim();
    if (seenIds.has(item.id) || seenTopics.has(normTopic)) continue;
    seenIds.add(item.id);
    seenTopics.add(normTopic);
    out.push(item);
  }
  return out;
}

function fallbackPace(overallPct: number, daysLeft: number): string {
  if (overallPct >= 65 || (daysLeft > 180 && overallPct >= 35)) return '順調';
  if (overallPct >= 35 || (daysLeft > 180 && overallPct >= 20)) return 'やや遅れ';
  return '要立て直し';
}

function paceStyle(pace: string): { bg: string; color: string; border: string } {
  if (pace === '順調') return { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
  if (pace === 'やや遅れ') return { bg: '#fffbeb', color: '#b45309', border: '#fde68a' };
  return { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' };
}

function buildEmail(params: {
  snapshotDate: string;
  generatedAt: string | null;
  modelName: string | null;
  elapsedSec: number | null;
  aiStatus: string;
  summary: SummaryJson;
  ai: AiReportJson;
  overviewUrl: string;
}): { subject: string; html: string; text: string } {
  const { summary, ai, snapshotDate, generatedAt, modelName, elapsedSec, aiStatus, overviewUrl } =
    params;

  const overallPct = Number(summary.overallProgressPct ?? 0);
  const daysLeft = Number(summary.daysLeft ?? 0);
  const targetDate = summary.targetDate ?? '-';
  const planName = summary.planName ?? '予備試験 全体進捗計画';
  const pace = ai.pace_assessment?.trim() || fallbackPace(overallPct, daysLeft);
  const badge = paceStyle(pace);

  const systems = Array.isArray(summary.systems) ? summary.systems : [];
  const weaknessItems = Array.isArray(summary.weaknessItems) ? summary.weaknessItems : [];
  const weakMap = new Map(weaknessItems.map((w) => [w.id, w]));
  const mailOrigin = (() => {
    if (!overviewUrl || !/^https?:\/\//i.test(overviewUrl)) return '';
    try {
      const u = new URL(overviewUrl);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : '';
    } catch {
      return '';
    }
  })();
  const buildWeaknessUrl = (id: string): string => {
    if (!mailOrigin || !id) return '';
    return `${mailOrigin}/weakness?id=${encodeURIComponent(id)}`;
  };
  const bySubjectEntries = Object.entries(summary.weaknessSummary?.bySubject ?? {}).sort(
    (a, b) => b[1] - a[1]
  );

  const lagging = Array.isArray(ai.lagging_areas) ? ai.lagging_areas : [];
  const priorities = [...(Array.isArray(ai.weekly_priorities) ? ai.weekly_priorities : [])].sort(
    (a, b) => (a.priority ?? 0) - (b.priority ?? 0)
  );
  const clusters = Array.isArray(ai.weakness_clusters) ? ai.weakness_clusters : [];

  const subject = `【予備試験レポート】${snapshotDate}｜全体 ${overallPct}%（${pace} / 残り${daysLeft}日）`;

  const systemsHtml = systems
    .map(
      (s) => `
      <tr>
        <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:14px;color:#111827;">
          <strong>${escapeHtml(s.label)}</strong><br>
          <span style="font-size:12px;color:#6b7280;">${escapeHtml(s.detail)}</span>
          <div style="margin-top:6px;background:#e5e7eb;border-radius:999px;height:8px;overflow:hidden;">
            <div style="width:${Math.max(0, Math.min(100, s.pct))}%;background:#2563eb;height:8px;"></div>
          </div>
        </td>
        <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:14px;color:#111827;text-align:right;white-space:nowrap;vertical-align:top;">
          <strong>${s.pct}%</strong><br>
          <span style="font-size:12px;color:#6b7280;">${s.done} / ${s.target}</span>
        </td>
      </tr>`
    )
    .join('');

  const laggingHtml = lagging.length
    ? `<ul style="margin:8px 0 0;padding-left:20px;font-size:15px;line-height:1.7;color:#1f2937;">
        ${lagging.map((item) => `<li style="margin-bottom:4px;">${escapeHtml(stripInternalIdHints(item))}</li>`).join('')}
      </ul>`
    : '';

  const safeOverviewUrl =
    overviewUrl && /^https?:\/\//i.test(overviewUrl) ? overviewUrl : '';
  const appOrigin = extractSafeOrigin(safeOverviewUrl);

  const prioritiesHtml = priorities.length
    ? priorities
        .map((p, i) => {
          const related = resolveUniqueWeaknesses(p.related_weakness_ids, weakMap);
          const { primary, secondary } = resolvePriorityLinks(p, related.length > 0);
          const primaryUrl = toAbsoluteAppUrl(appOrigin, primary.href);
          const secondaryUrl = secondary ? toAbsoluteAppUrl(appOrigin, secondary.href) : '';
          const weaknessUrl =
            related.length > 0 && primary.href !== '/weakness'
              ? toAbsoluteAppUrl(appOrigin, '/weakness')
              : '';
          const btns: string[] = [];
          if (primaryUrl && primary.href !== '/tanto') {
            btns.push(
              `<a href="${escapeHtml(primaryUrl)}" style="display:inline-block;margin:0 6px 4px 0;padding:4px 12px;background:#eff6ff;border:1px solid #93c5fd;color:#1d4ed8;border-radius:999px;font-size:12px;font-weight:bold;text-decoration:none;">${escapeHtml(primary.label)}</a>`
            );
          }
          if (secondary && secondaryUrl) {
            btns.push(
              `<a href="${escapeHtml(secondaryUrl)}" style="display:inline-block;margin:0 6px 4px 0;padding:4px 12px;background:#f0fdf4;border:1px solid #86efac;color:#166534;border-radius:999px;font-size:12px;font-weight:bold;text-decoration:none;">${escapeHtml(secondary.label)}</a>`
            );
          }
          if (weaknessUrl) {
            btns.push(
              `<a href="${escapeHtml(weaknessUrl)}" style="display:inline-block;margin:0 6px 4px 0;padding:4px 10px;background:#ffffff;border:1px solid #cbd5e1;color:#2563eb;border-radius:999px;font-size:12px;font-weight:bold;text-decoration:none;">弱点DBで確認 →</a>`
            );
          }
          const actionBtnsHtml = btns.length ? `<div style="margin-top:8px;">${btns.join('')}</div>` : '';
          const relatedHtml = related.length
            ? `<div style="margin-top:6px;padding:8px 10px;background:#f8fafc;border-left:3px solid #93c5fd;font-size:13px;line-height:1.6;color:#334155;">
                <strong>関連弱点（${related.length}件）:</strong><br>
                ${related
                  .map((r) => {
                    const itemUrl = buildWeaknessUrl(r.id);
                    const label = `[${escapeHtml(r.subject)}] ${escapeHtml(r.topic)}`;
                    return itemUrl
                      ? `・<a href="${escapeHtml(itemUrl)}" style="color:#1d4ed8;text-decoration:underline;">${label}</a>`
                      : `・${label}`;
                  })
                  .join('<br>')}
              </div>`
            : '';
          return `
            <div style="margin-top:12px;padding:12px 14px;border:1px solid #e5e7eb;border-radius:8px;background:#ffffff;">
              <div style="font-size:15px;line-height:1.65;color:#111827;">
                <strong style="color:#1d4ed8;">${p.priority ?? i + 1}.</strong>
                ${p.target_system ? `<span style="display:inline-block;margin:0 6px 0 2px;padding:1px 7px;background:#eff6ff;color:#1d4ed8;border-radius:4px;font-size:12px;font-weight:bold;">${escapeHtml(p.target_system)}</span>` : ''}
                ${escapeHtml(stripInternalIdHints(p.action))}
              </div>
              ${actionBtnsHtml}
              ${relatedHtml}
            </div>`;
        })
        .join('')
    : '';

  const clustersHtml = clusters.length
    ? clusters
        .map((c) => {
          const related = resolveUniqueWeaknesses(c.weakness_ids, weakMap);
          return `
            <div style="margin-top:10px;padding:12px 14px;border:1px solid #e5e7eb;border-radius:8px;background:#f9fafb;">
              <div style="font-size:14px;color:#111827;">
                <span style="display:inline-block;margin-right:6px;padding:1px 7px;background:#e0e7ff;color:#3730a3;border-radius:4px;font-size:12px;font-weight:bold;">${escapeHtml(c.subject)}</span>
                <strong>${escapeHtml(c.theme)}</strong>
                <span style="font-size:12px;color:#6b7280;">（${related.length}件）</span>
              </div>
              <div style="margin-top:6px;font-size:14px;line-height:1.6;color:#374151;">${escapeHtml(stripInternalIdHints(c.reason))}</div>
              ${
                related.length
                  ? `<ul style="margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.55;color:#4b5563;">
                      ${related
                        .map((r) => {
                          const itemUrl = buildWeaknessUrl(r.id);
                          const label = escapeHtml(r.topic);
                          return itemUrl
                            ? `<li><a href="${escapeHtml(itemUrl)}" style="color:#1d4ed8;text-decoration:underline;">${label}</a></li>`
                            : `<li>${label}</li>`;
                        })
                        .join('')}
                    </ul>`
                  : ''
              }
            </div>`;
        })
        .join('')
    : '';

  const aiNoticeHtml =
    aiStatus !== 'ok' || !ai.overall_summary
      ? `<div style="margin-top:14px;padding:12px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;font-size:14px;color:#991b1b;">
          <strong>AI総括は生成できませんでした（status: ${escapeHtml(aiStatus)}）</strong><br>
          ${ai.meta?.error ? escapeHtml(ai.meta.error) : '集計数値のみ表示しています。'}
        </div>`
      : '';

  const bySubjectHtml = bySubjectEntries.length
    ? bySubjectEntries
        .map(
          ([subj, count]) =>
            `<span style="display:inline-block;margin:3px 6px 3px 0;padding:4px 10px;background:#f3f4f6;border-radius:999px;font-size:13px;color:#1f2937;">${escapeHtml(subj)}: <strong>${count}件</strong></span>`
        )
        .join('')
    : '<span style="font-size:13px;color:#6b7280;">登録なし</span>';

  const overviewBtnHtml = safeOverviewUrl
    ? `<div style="margin-top:20px;text-align:center;">
        <a href="${escapeHtml(safeOverviewUrl)}" style="display:inline-block;padding:11px 22px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:bold;">
          全体計画・弱点 統合レポートを開く
        </a>
      </div>`
    : '';

  const html = `<!doctype html>
<html lang="ja">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:16px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Hiragino Sans','Yu Gothic',sans-serif;color:#111827;">
  <div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
    <div style="padding:18px 20px;background:#1e3a8a;color:#ffffff;">
      <div style="font-size:12px;opacity:0.9;">${escapeHtml(planName)}</div>
      <h1 style="margin:4px 0 0;font-size:20px;font-weight:700;">全体計画・弱点 統合レポート</h1>
      <div style="margin-top:6px;font-size:13px;opacity:0.9;">
        集計日: ${escapeHtml(snapshotDate)}（更新: ${escapeHtml(formatJstDateTime(generatedAt))} JST） / 目標日: ${escapeHtml(targetDate)}（残り <strong>${daysLeft}日</strong>）
      </div>
    </div>

    <div style="padding:18px 20px;">
      <table role="presentation" style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
        <tr>
          <td style="padding:14px 16px;">
            <span style="display:inline-block;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:700;background:${badge.bg};color:${badge.color};border:1px solid ${badge.border};">${escapeHtml(pace)}</span>
            <div style="margin-top:8px;background:#e5e7eb;border-radius:999px;height:10px;overflow:hidden;">
              <div style="width:${Math.max(0, Math.min(100, overallPct))}%;background:#2563eb;height:10px;"></div>
            </div>
          </td>
          <td style="padding:14px 16px;text-align:right;white-space:nowrap;">
            <div style="font-size:12px;color:#64748b;">全体進捗</div>
            <div style="font-size:28px;font-weight:800;color:#1d4ed8;line-height:1.1;">${overallPct}%</div>
          </td>
        </tr>
      </table>

      ${aiNoticeHtml}

      ${
        ai.overall_summary
          ? `<div style="margin-top:18px;">
              <h2 style="margin:0 0 6px;font-size:16px;color:#1e3a8a;border-bottom:2px solid #dbeafe;padding-bottom:4px;">AI総括</h2>
              <p style="margin:8px 0 0;font-size:15px;line-height:1.75;color:#1f2937;">${escapeHtml(stripInternalIdHints(ai.overall_summary))}</p>
            </div>`
          : ''
      }

      ${
        lagging.length
          ? `<div style="margin-top:18px;">
              <h2 style="margin:0 0 4px;font-size:16px;color:#1e3a8a;border-bottom:2px solid #dbeafe;padding-bottom:4px;">遅れ・手薄になりやすい領域</h2>
              ${laggingHtml}
            </div>`
          : ''
      }

      ${
        priorities.length
          ? `<div style="margin-top:18px;">
              <h2 style="margin:0 0 4px;font-size:16px;color:#1e3a8a;border-bottom:2px solid #dbeafe;padding-bottom:4px;">今週の優先アクション</h2>
              ${prioritiesHtml}
            </div>`
          : ''
      }

      ${
        clusters.length
          ? `<div style="margin-top:18px;">
              <h2 style="margin:0 0 4px;font-size:16px;color:#1e3a8a;border-bottom:2px solid #dbeafe;padding-bottom:4px;">弱点グルーピング（ID照合済）</h2>
              ${clustersHtml}
            </div>`
          : ''
      }

      <div style="margin-top:20px;">
        <h2 style="margin:0 0 6px;font-size:16px;color:#1e3a8a;border-bottom:2px solid #dbeafe;padding-bottom:4px;">各システムの進捗</h2>
        <table role="presentation" style="width:100%;border-collapse:collapse;">
          ${systemsHtml}
        </table>
      </div>

      <div style="margin-top:18px;">
        <h2 style="margin:0 0 6px;font-size:16px;color:#1e3a8a;border-bottom:2px solid #dbeafe;padding-bottom:4px;">
          弱点DBサマリ（総数 ${summary.weaknessSummary?.total ?? 0}件 / 未克服 ${summary.weaknessSummary?.weakCount ?? 0}件 / 期限到来 ${summary.weaknessSummary?.dueCount ?? 0}件）
        </h2>
        <div style="margin-top:6px;">${bySubjectHtml}</div>
      </div>

      ${overviewBtnHtml}

      <div style="margin-top:20px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
        モデル: ${escapeHtml(modelName ?? '-')} / AI状態: ${escapeHtml(aiStatus)}${elapsedSec != null ? ` / 処理時間: ${elapsedSec}秒` : ''}
      </div>
    </div>
  </div>
</body>
</html>`;

  const textLines: string[] = [
    `${planName}（${snapshotDate}）`,
    `全体進捗: ${overallPct}% / 判定: ${pace} / 目標日 ${targetDate}（残り${daysLeft}日）`,
    '',
  ];
  if (ai.overall_summary) {
    textLines.push('【AI総括】', stripInternalIdHints(ai.overall_summary), '');
  } else {
    textLines.push(`【AI総括】未生成（status: ${aiStatus}）`, ai.meta?.error ?? '', '');
  }
  if (lagging.length) {
    textLines.push('【遅れ・手薄になりやすい領域】');
    for (const item of lagging) textLines.push(`- ${stripInternalIdHints(item)}`);
    textLines.push('');
  }
  if (priorities.length) {
    textLines.push('【今週の優先アクション】');
    for (const [i, p] of priorities.entries()) {
      textLines.push(`${p.priority ?? i + 1}. [${p.target_system || '学習'}] ${stripInternalIdHints(p.action)}`);
      const related = resolveUniqueWeaknesses(p.related_weakness_ids, weakMap);
      const { primary, secondary } = resolvePriorityLinks(p, related.length > 0);
      const primaryUrl = toAbsoluteAppUrl(appOrigin, primary.href);
      const secondaryUrl = secondary ? toAbsoluteAppUrl(appOrigin, secondary.href) : '';
      if (primaryUrl && primary.href !== '/tanto') textLines.push(`   → ${primary.label.replace(' →', '')}: ${primaryUrl}`);
      if (secondary && secondaryUrl) textLines.push(`   → ${secondary.label.replace(' →', '')}: ${secondaryUrl}`);
      for (const r of related) {
        const itemUrl = buildWeaknessUrl(r.id);
        textLines.push(`   ・[${r.subject}] ${r.topic}${itemUrl ? ` (${itemUrl})` : ''}`);
      }
    }
    textLines.push('');
  }
  textLines.push('【各システムの進捗】');
  for (const s of systems) {
    textLines.push(`- ${s.label}: ${s.done}/${s.target} (${s.pct}%)`);
  }
  if (safeOverviewUrl) textLines.push('', `統合レポート: ${safeOverviewUrl}`);

  return { subject, html, text: textLines.join('\n') };
}

async function main() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL（または NEXT_PUBLIC_SUPABASE_URL）と SUPABASE_SERVICE_ROLE_KEY が必要です。');
  }

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: snap, error } = await supabase
    .from('study_status_snapshots')
    .select('id, snapshot_date, generated_at, model_name, elapsed_sec, ai_status, summary_json, ai_report_json')
    .order('generated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`スナップショット取得失敗: ${error.message}`);
  if (!snap) throw new Error('study_status_snapshots に送信対象のデータがありません。');

  const summary = (snap.summary_json ?? {}) as SummaryJson;
  const ai = (snap.ai_report_json ?? {}) as AiReportJson;
  const overviewUrl = process.env.REPORT_OVERVIEW_URL?.trim() || '';

  const { subject, html, text } = buildEmail({
    snapshotDate: String(snap.snapshot_date ?? summary.snapshotDate ?? ''),
    generatedAt: snap.generated_at ? String(snap.generated_at) : null,
    modelName: snap.model_name ? String(snap.model_name) : null,
    elapsedSec: typeof snap.elapsed_sec === 'number' ? snap.elapsed_sec : null,
    aiStatus: String(snap.ai_status ?? 'unknown'),
    summary,
    ai,
    overviewUrl,
  });

  if (DRY_RUN) {
    const previewPath = '/tmp/morning-report-preview.html';
    await fs.writeFile(previewPath, html, 'utf8');
    console.log(`🧪 --dry-run: 送信をスキップしました。`);
    console.log(`件名: ${subject}`);
    console.log(`プレビューHTML: ${previewPath}`);
    console.log('\n--- プレーンテキスト ---\n' + text);
    return;
  }

  const gmailUser = process.env.GMAIL_USER?.trim();
  const gmailPass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '');
  const toEmail = process.env.REPORT_TO_EMAIL?.trim() || gmailUser;

  if (!gmailUser || !gmailPass || !toEmail) {
    throw new Error('GMAIL_USER / GMAIL_APP_PASSWORD / REPORT_TO_EMAIL が未設定です。');
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: gmailUser,
      pass: gmailPass,
    },
  });

  const info = await transporter.sendMail({
    from: `"予備試験 統合レポート" <${gmailUser}>`,
    to: toEmail,
    subject,
    text,
    html,
  });

  console.log(`✅ メール送信完了: to=${toEmail} / messageId=${info.messageId} / snapshotId=${snap.id}`);
}

main().catch((err) => {
  console.error('❌ メール送信エラー:', err instanceof Error ? err.message : err);
  process.exit(1);
});

export interface ActionLink {
  href: string;
  label: string;
}

export interface PriorityLinkInput {
  target_system?: string | null;
  action?: string | null;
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

export function resolvePriorityLinks(
  p: PriorityLinkInput,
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
    const numMatch = combined.match(
      /(?:day\s*0*(\d{1,2})|第\s*(\d{1,2})\s*日|(\d{1,2})\s*日目)(?!\d)/i
    );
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
    // 1. 短答過去問 (app/page.tsx: tantou タブ)
    if (/(短答過去問|tantou_past|tantou_questions|yobi_db)/.test(textLower)) {
      return qidTarget ?? { href: '/', label: '短答過去問を開く →' };
    }
    // 2. 短答復習カード (app/page.tsx: ichimon タブ)
    if (/(短答復習カード|復習カード|一問一答復習|ichimon_cards|tantou_ichimon_cards)/.test(textLower)) {
      return { href: '/?tab=ichimon', label: '短答復習カードを開く →' };
    }
    // 3. 一問一答ドリル (/tanto)
    if (/(一問一答ドリル|tanto_ichimon|tanto(?!u)|肢別|日程|スケジュール)/.test(textLower)) {
      return dayTarget ?? { href: '/tanto', label: '一問一答ドリルを開く →' };
    }
    // 4. 起案思考ドリル (/drill) ※「起案」より先に判定
    if (/(起案思考ドリル|drill)/.test(textLower)) {
      return { href: '/drill', label: '起案思考ドリルを開く →' };
    }
    // 5. 暗記カード (/anki) ※「論証暗記カード」は /anki なので「論証カード」より先に判定
    if (/(anki_cards|暗記カード|論証暗記|anki)/.test(textLower)) {
      return { href: '/anki', label: '暗記カードを開く →' };
    }
    // 6. 論証カード (app/page.tsx: ronsho タブ)
    if (/(ronsho_cards|論証カード)/.test(textLower)) {
      return { href: '/?tab=ronsho', label: '論証カードを開く →' };
    }
    // 7. 論文起案 (/practice) ・ 履歴振り返り (/dashboard)
    if (/(essay_started|essay_submitted|論文起案|論文|起案|答案|practice|cbt)/.test(textLower)) {
      const wantsHistory = /(履歴|dashboard|ダッシュボード|振り返|比較)/.test(actLower);
      const wantsWrite = /(起案する|書く|作成|着手|提出して|挑戦|解く)/.test(actLower);
      if (wantsHistory && !wantsWrite) {
        return { href: '/dashboard', label: '答案履歴を開く →' };
      }
      return { href: '/practice', label: '論文起案室を開く →' };
    }
    if (/(履歴|dashboard|ダッシュボード)/.test(textLower)) {
      return { href: '/dashboard', label: '答案履歴を開く →' };
    }
    // 8. 弱点DB (/weakness)
    if (/(弱点|weakness|要強化|期限到来)/.test(textLower)) {
      return { href: '/weakness', label: '弱点DBを開く →' };
    }
    // 9. 短縮表現フォールバック
    if (/短答/.test(textLower)) {
      if (/(過去問|yobi_db)/.test(actLower)) {
        return qidTarget ?? { href: '/', label: '短答過去問を開く →' };
      }
      if (/(復習カード|一問一答復習)/.test(actLower)) {
        return { href: '/?tab=ichimon', label: '短答復習カードを開く →' };
      }
      return dayTarget ?? { href: '/tanto', label: '一問一答ドリルを開く →' };
    }
    if (/一問一答/.test(textLower)) {
      if (/(復習|カード)/.test(actLower)) {
        return { href: '/?tab=ichimon', label: '短答復習カードを開く →' };
      }
      return dayTarget ?? { href: '/tanto', label: '一問一答ドリルを開く →' };
    }
    if (/論証/.test(textLower)) {
      return { href: '/?tab=ronsho', label: '論証カードを開く →' };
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

  let secondary: ActionLink | null = null;
  if (dayTarget && primary.href !== dayTarget.href) {
    secondary = dayTarget;
  } else if (qidTarget && primary.href !== qidTarget.href) {
    secondary = qidTarget;
  }

  return { primary, secondary };
}

export function extractSafeOrigin(urlStr: string): string {
  if (!urlStr || !/^https?:\/\//i.test(urlStr)) return '';
  try {
    return new URL(urlStr).origin;
  } catch {
    return '';
  }
}

export function toAbsoluteAppUrl(origin: string, href: string): string {
  if (!origin || !href.startsWith('/') || href.startsWith('//')) return '';
  try {
    const base = new URL(origin);
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return '';
    const resolved = new URL(href, base);
    if (resolved.origin !== base.origin) return '';
    return resolved.toString();
  } catch {
    return '';
  }
}

'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';

export function Navbar() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/session', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { isAdmin: false }))
      .then((data) => {
        if (active) setIsAdmin(Boolean(data?.isAdmin));
      })
      .catch(() => {
        if (active) setIsAdmin(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await fetch('/api/admin/session', { method: 'DELETE' });
      try {
        localStorage.removeItem('yobi_is_admin');
        localStorage.removeItem('yobi_admin_passcode');
      } catch {
        // ストレージ操作エラーは無視
      }
      window.location.reload();
    } catch {
      window.location.href = '/api/admin/session?admin=logout&next=/';
    }
  };

  return (
    <nav className="h-14 bg-slate-900 text-white flex items-center justify-between px-4 sm:px-6 shadow-md border-b border-slate-800 shrink-0 sticky top-0 z-50">
      <div className="flex items-center gap-3">
        <Link
          href="/"
          className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-lg transition shadow-sm shrink-0"
        >
          <span>←</span>
          <span>📇 論証アプリへ戻る</span>
        </Link>

        <Link href="/practice" className="text-sm font-bold text-slate-200 hover:text-white hidden sm:inline">
          CBT起案シミュレーター
        </Link>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 text-xs font-bold">
        {isAdmin && (
          <button
            type="button"
            onClick={handleLogout}
            title="管理者セッションを終了"
            className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white transition"
          >
            🔓 管理者（終了）
          </button>
        )}
        <Link
          href="/practice"
          className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition"
        >
          ⚖️ 起案室
        </Link>
        <Link
          href="/drill"
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
        >
          📝 ドリル
        </Link>
        <Link
          href="/anki"
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
        >
          📇 暗記
        </Link>
        <Link
          href="/dashboard"
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
        >
          📊 履歴
        </Link>
      </div>
    </nav>
  );
}

export default Navbar;

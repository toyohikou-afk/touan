import { NextResponse } from 'next/server';
import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  getAdminCookieOptions,
  isAdminRequest,
  isValidAdminSecret,
  sanitizeNextPath,
} from '@/lib/adminAuth';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const adminParam = url.searchParams.get('admin');

  if (adminParam !== null) {
    const nextPath = sanitizeNextPath(url.searchParams.get('next'));
    const redirectUrl = new URL(nextPath, req.url);

    if (adminParam === 'logout') {
      const res = NextResponse.redirect(redirectUrl, 303);
      res.cookies.set(ADMIN_COOKIE_NAME, '', { ...getAdminCookieOptions(), maxAge: 0 });
      return res;
    }

    if (isValidAdminSecret(adminParam)) {
      const token = createAdminSessionToken();
      if (!token) {
        return NextResponse.json(
          { error: 'サーバー側で ADMIN_SECRET_KEY が未設定です' },
          { status: 500 }
        );
      }
      const res = NextResponse.redirect(redirectUrl, 303);
      res.cookies.set(ADMIN_COOKIE_NAME, token, getAdminCookieOptions());
      return res;
    }

    return NextResponse.redirect(redirectUrl, 303);
  }

  return NextResponse.json(
    { isAdmin: isAdminRequest(req) },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';
    if (!isValidAdminSecret(passcode)) {
      return NextResponse.json({ error: '認証に失敗しました' }, { status: 401 });
    }
    const token = createAdminSessionToken();
    if (!token) {
      return NextResponse.json(
        { error: 'サーバー側で ADMIN_SECRET_KEY が未設定です' },
        { status: 500 }
      );
    }
    const res = NextResponse.json({ ok: true, isAdmin: true });
    res.cookies.set(ADMIN_COOKIE_NAME, token, getAdminCookieOptions());
    return res;
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true, isAdmin: false });
  res.cookies.set(ADMIN_COOKIE_NAME, '', { ...getAdminCookieOptions(), maxAge: 0 });
  return res;
}

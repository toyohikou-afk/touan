import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function proxy(req: NextRequest) {
  const admin = req.nextUrl.searchParams.get('admin') ?? req.nextUrl.searchParams.get('ADMIN');
  if (admin === null) {
    return NextResponse.next();
  }

  const cleanUrl = req.nextUrl.clone();
  cleanUrl.searchParams.delete('admin');
  cleanUrl.searchParams.delete('ADMIN');
  const nextPath = `${cleanUrl.pathname}${cleanUrl.search}`;

  const sessionUrl = new URL('/api/admin/session', req.url);
  sessionUrl.searchParams.set('admin', admin);
  sessionUrl.searchParams.set('next', nextPath || '/');
  return NextResponse.redirect(sessionUrl);
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};

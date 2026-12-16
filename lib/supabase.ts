import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serverKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

const serverClient =
  typeof window === 'undefined' && supabaseUrl && serverKey
    ? createClient(supabaseUrl, serverKey, { auth: { persistSession: false } })
    : null;

function createProxyBuilder(table: string, operations: { method: string; args: any[] }[] = []) {
  const exec = () =>
    fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, operations }),
    }).then((r) => r.json());

  return new Proxy(
    {},
    {
      get(_, prop: string) {
        if (prop === 'then') {
          return (onFulfilled: any, onRejected: any) => exec().then(onFulfilled, onRejected);
        }
        return (...args: any[]) =>
          createProxyBuilder(table, [...operations, { method: prop, args }]);
      },
    }
  );
}

const _inferClientType = () => createClient('', '');
type OriginalSupabaseClient = ReturnType<typeof _inferClientType>;

export const supabase = (serverClient || {
  from: (table: string) => createProxyBuilder(table),
}) as unknown as OriginalSupabaseClient;

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const file = await readFile(new URL('../supabase/functions/invite-seller/index.ts', import.meta.url), 'utf8');
const code = ts.transpile(file.replace(/^import .*$/m, ''), { target: ts.ScriptTarget.ES2022 });
test('Invitation handler separates cashier and shop provisioning without sending real mail', async () => {
  for (const [role, cashier, active, status, expected] of [
    ['seller', true, true, 200, 'provision_cashier'],
    ['admin', false, true, 200, 'provision_seller'],
    ['seller', false, true, 403],
    ['cashier', true, true, 403],
    ['admin', true, true, 403],
    ['seller', true, false, 403],
  ]) {
    let handler,
      mail = 0,
      called;
    const service = {
      auth: {
        getUser: async () => ({ data: { user: { id: 'caller' } } }),
        admin: {
          inviteUserByEmail: async () => {
            mail++;
            return { data: { user: { id: 'invited' } } };
          },
        },
      },
      from(table) {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          gt() {
            return this;
          },
          single() {
            return { data: table === 'profiles' ? { role } : active ? { id: 'shop' } : null };
          },
          maybeSingle() {
            return { data: null };
          },
        };
      },
      rpc: async (name, args) => {
        if (name === 'cashier_seat_available') {
          assert.equal(args.p_owner, 'caller');
          return { data: active };
        }
        called = name;
        if (cashier) {
          assert.equal(args.p_owner, 'caller');
          assert.equal(args.p_user, 'invited');
        }
        return { data: 'ok' };
      },
    };
    new Function('Deno', 'createClient', code)(
      {
        env: { get: () => 'https://example.test' },
        serve: (f) => {
          handler = f;
        },
      },
      () => service,
    );
    const response = await handler(
      new Request('https://example.test', {
        method: 'POST',
        headers: { Authorization: 'Bearer mock' },
        body: JSON.stringify({ email: 'test@example.test', name: 'Test', cashier }),
      }),
    );
    assert.equal(response.status, status);
    assert.equal(mail, expected ? 1 : 0);
    assert.equal(called, expected);
  }
});

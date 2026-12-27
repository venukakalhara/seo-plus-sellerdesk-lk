import { createClient } from 'npm:@supabase/supabase-js@2';

const appUrl = Deno.env.get('APP_URL')!;
const headers = {
  'Access-Control-Allow-Origin': appUrl,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  Vary: 'Origin',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  try {
    const token = request.headers.get('Authorization')?.replace(/^Bearer /, '');
    if (!token) return reply(401, { error: 'Sign in first' });
    const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const {
      data: { user },
      error: authError,
    } = await service.auth.getUser(token);
    if (authError || !user) return reply(401, { error: 'Session expired. Sign in again.' });
    const { data: profile } = await service.from('profiles').select('role').eq('id', user.id).single();
    const { email, name, cashier } = await request.json();
    const staff = cashier === true;
    if (staff ? profile?.role !== 'seller' : profile?.role !== 'admin')
      return reply(403, { error: 'Not authorized to invite this account.' });
    if (
      typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.trim().length > 120
    )
      return reply(400, { error: 'Enter a valid email and shop name.' });
    const normalizedEmail = email.trim().toLowerCase();
    if (staff) {
      if (name.trim().length > 60)
        return reply(400, { error: 'Cashier names must be 60 characters or less.' });
      const { data: available, error: seatError } = await service.rpc('cashier_seat_available', {
        p_owner: user.id,
      });
      if (seatError) return reply(503, { error: 'Unable to verify cashier access. Try again.' });
      if (available !== true)
        return reply(403, { error: 'Employees locked, shop inactive or cashier limit reached.' });
    }
    // Existing shop protects completed invitations from a double click/retry.
    const { data: existing } = await service
      .from('shops')
      .select('id')
      .eq('email', normalizedEmail)
      .maybeSingle();
    if (existing && staff) return reply(400, { error: 'Use a separate employee email address.' });
    if (existing) return reply(200, { shop_id: existing.id, already_invited: true });
    const { data: invited, error: inviteError } = await service.auth.admin.inviteUserByEmail(
      normalizedEmail,
      { redirectTo: `${appUrl}/auth/password` },
    );
    if (inviteError || !invited.user)
      return reply(400, { error: inviteError?.message ?? 'Invitation failed' });
    const { data: shopId, error: provisionError } = staff
      ? await service.rpc('provision_cashier', {
          p_owner: user.id,
          p_user: invited.user.id,
          p_name: name.trim(),
          p_email: normalizedEmail,
        })
      : await service.rpc('provision_seller', {
          p_actor_id: user.id,
          p_owner_id: invited.user.id,
          p_name: name.trim(),
          p_email: normalizedEmail,
        });
    if (provisionError) {
      // Only compensate the newly created invitation; never delete an existing shop/user.
      const { error: cleanupError } = await service.auth.admin.deleteUser(invited.user.id);
      return reply(500, {
        error: cleanupError
          ? 'Invitation setup failed. Ask the platform operator to inspect the orphaned invitation before retrying.'
          : 'Shop setup failed; the invitation was revoked. Please retry.',
      });
    }
    return reply(200, staff ? { cashier: true } : { shop_id: shopId });
  } catch {
    return reply(500, { error: 'Invitation could not be completed. Refresh the shop list before retrying.' });
  }
});

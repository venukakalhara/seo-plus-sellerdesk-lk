-- Run once in the trusted Supabase SQL Editor, AFTER creating your own
-- user in Authentication > Users. Replace the placeholder with that user's UUID.
-- Never expose this operation through a browser or client RPC.
insert into public.profiles (id, role)
values ('REPLACE_WITH_YOUR_AUTH_USER_UUID'::uuid, 'admin');

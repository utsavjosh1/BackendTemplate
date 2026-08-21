-- Local development seed data. Apply with: bun run db:seed:local
-- Passwords below are PBKDF2 hashes of "password-123456" (dev only!).

INSERT INTO users (id, email, password_hash, name, role)
VALUES
  ('dev0000000000000000000001', 'admin@example.dev',
   'pbkdf2$100000$devsalt0000000000000000000000000000000000000000000000000000$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
   'Dev Admin', 'admin'),
  ('dev0000000000000000000002', 'user@example.dev',
   'pbkdf2$100000$devsalt0000000000000000000000000000000000000000000000000000$0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
   'Dev User', 'user')
ON CONFLICT DO NOTHING;

INSERT INTO organizations (id, name, slug)
VALUES ('org0000000000000000000001', 'Example Inc', 'example-inc')
ON CONFLICT DO NOTHING;

INSERT INTO organization_members (id, organization_id, user_id, role)
VALUES
  ('mem0000000000000000000001', 'org0000000000000000000001', 'dev0000000000000000000001', 'owner'),
  ('mem0000000000000000000002', 'org0000000000000000000001', 'dev0000000000000000000002', 'member')
ON CONFLICT DO NOTHING;

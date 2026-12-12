-- Kauz – 006: Lesezugriff für die Edge Functions (status, share)
-- Im SQL Editor ausführen. Neuere Supabase-Projekte geben der Rolle service_role nicht mehr
-- automatisch Rechte auf eigene Tabellen; ohne das melden die Funktionen „permission denied“.
-- Nur Lesen: die Funktionen schreiben nichts.

grant usage on schema public to service_role;
grant select on all tables in schema public to service_role;
alter default privileges in schema public grant select on tables to service_role;

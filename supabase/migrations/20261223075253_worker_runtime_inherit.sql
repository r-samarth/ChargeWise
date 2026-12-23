-- Ensure the Worker login role inherits the runtime grants in PostgreSQL 16+.
-- Without INHERIT on the membership, the Worker can SET ROLE but ordinary
-- queries run as chargewise_worker do not see chargewise_runtime privileges.
GRANT chargewise_runtime TO chargewise_worker WITH INHERIT TRUE;

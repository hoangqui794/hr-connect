# Database script – HR Connect

The database is PostgreSQL. Its schema is managed by EF Core migrations in `HRConnect/HRConnect.Infrastructure/Migrations/` (77 migrations in the current codebase, matching 73 `DbSet` tables in `ApplicationDbContextModelSnapshot.cs`). The SQL files below are generated from those migrations. Do not edit the SQL files by hand.

| File | Purpose |
|---|---|
| `hrconnect-schema.sql` | Full script that applies migrations in order. Currently generated up to `20261022132101_AddServiceAgreement` (72 `CREATE TABLE` statements); regenerate with `dotnet ef migrations script` below to include all 77 migrations (73 tables). |
| `hrconnect-migrations-idempotent.sql` | The same migrations, each wrapped in a check on `__EFMigrationsHistory`. Safe to run on a database that already has some migrations applied. |

## Match with the ERD

The ERDs in `docs/diagrams/erd/` are derived from `ApplicationDbContextModelSnapshot.cs`. Note that when migrations are added after `20261022132101_AddServiceAgreement`, regenerate both the SQL scripts and the ERDs so they stay in sync with all 73 tables.

## Data in the script

The script contains only reference data written by migrations: roles, permissions and role-permission links, the default job posting package, and the backfill statements that some migrations need. It contains no user accounts, passwords or personal data. Demo accounts come from the application seed at start-up (`HRConnect.Infrastructure/Persistence/Seed`), not from this script.

## Regenerate after a new migration

Run from the `HRConnect` folder:

```bash
dotnet ef migrations script --project HRConnect.Infrastructure --startup-project HRConnect.Presentation --output ../docs/database/hrconnect-schema.sql
```

```bash
dotnet ef migrations script --idempotent --project HRConnect.Infrastructure --startup-project HRConnect.Presentation --output ../docs/database/hrconnect-migrations-idempotent.sql
```

After a schema change, regenerate the ERDs as well, so that the script and the diagrams stay in sync.

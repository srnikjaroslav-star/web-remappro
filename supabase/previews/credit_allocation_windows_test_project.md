# Testovací projekt a záloha pred alokáciami kreditov

Tento postup je len príprava. Nespúšťaj ho na produkcii, kým nebude samostatné schválenie.
Produkcia sa nemení cez `supabase db push` ani `supabase migration repair`.
Migrácia `20261225140000` sa na produkcii neskôr spustí len ako celý súbor v SQL Editore
medzi `BEGIN` a `COMMIT`.

Zálohy ukladaj mimo repozitára, napríklad do
`C:\Users\Dell\Desktop\REMAPPRO-BACKUPS`.
Heslá nezapisuj do súborov v repozitári, do histórie príkazov ani do chatu.

Na tomto počítači `pg_dump` ani `psql` teraz nie sú v PATH.
Najprv nainštaluj klienta PostgreSQL 17 a over:

```powershell
& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" --version
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" --version
```

Ak inštalátor použije inú cestu, dosaď ju. Verzia klienta má byť 17, rovnako ako produkcia.

## 1. Pripojenie

V Dashboarde otvor projekt a skopíruj Session pooler alebo priame pripojenie.
Pre `pg_dump` a `psql` použi port `5432`. Transaction pooler na porte `6543` nepoužívaj.

Heslo zadaj len do aktuálnej PowerShell relácie:

```powershell
$secure = Read-Host "Heslo databazy" -AsSecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new("", $secure).Password
$env:PGHOST = "HOST_Z_DASHBOARDU"
$env:PGPORT = "5432"
$env:PGUSER = "postgres.PROJECT_REF"
$env:PGDATABASE = "postgres"
$env:PGSSLMODE = "require"
```

`PGUSER` pri Session pooleri býva `postgres.PROJECT_REF`.
Pri priamom pripojení býva `postgres`. Použi hodnotu z Dashboardu.
Po skončení relácie heslo zmaž:

```powershell
Remove-Item Env:PGPASSWORD
```

## 2. Záloha produkcie: schéma aj dáta

Toto je čítanie. Nič na produkcii nemení.

```powershell
$backupDir = "C:\Users\Dell\Desktop\REMAPPRO-BACKUPS"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$pgDump = "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe"

& $pgDump --format=custom --verbose --no-owner --file="$backupDir\remappro-prod-full-$stamp.dump"
& $pgDump --format=custom --verbose --no-owner --schema=public --file="$backupDir\remappro-prod-public-$stamp.dump"
& $pgDump --format=plain --verbose --no-owner --schema=public --schema-only --file="$backupDir\remappro-prod-public-schema-$stamp.sql"
```

Over, že súbory existujú a nie sú prázdne. Do gitu ich nepridávaj.

Voliteľná obnova skúšobnej kópie dát patrí len do testovacieho projektu, nikdy späť na produkciu.

## 3. Prenos iba schémy do testovacieho projektu

Vytvor nový prázdny Supabase projekt. Nepouži produkčný projekt
`huswisewblkfcozdgvrq`.

Nastav premenné na testovací projekt a obnov iba schému `public`:

```powershell
$psql = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
& $psql --set ON_ERROR_STOP=1 --file="C:\Users\Dell\Desktop\REMAPPRO-BACKUPS\remappro-prod-public-schema-YYYYMMDD-HHMMSS.sql"
```

Dáta z produkcie do testu neprenášaj, pokiaľ neskôr výslovne neschváliš kópiu dát.
Schéma `auth` a `storage` sa týmto dumpom neprenáša.

Po obnove over, že v teste existujú tabuľky `credit_accounts`, `credit_transactions`,
`credit_topups`, `orders`, `accounting_number_counters` a funkcie
`next_accounting_number`, `highest_accounting_serial`, `accounting_number_taken`.

## 4. Čo treba doplniť ručne

Dump schémy `public` neobsahuje trigger na `auth.users`.
Na produkcii je teraz iba:

```sql
drop trigger if exists on_auth_user_created_credit on auth.users;
create trigger on_auth_user_created_credit
  after insert on auth.users
  for each row execute function public.handle_new_credit_account();
```

Funkcia `public.handle_new_credit_account()` príde so schémou `public`.
Trigger treba v testovacom SQL Editore vytvoriť ručne.

Starý trigger `on_auth_user_created_profile` na produkcii nie je.
Pre tieto testy ho nedopĺňaj.

Potom v testovacom projekte vytvor aspoň dvoch testovacích klientov
v Authentication. Použi nové e-maily, nie produkčné účty.
Po vytvorení over, že trigger založil riadok v `credit_accounts` so zostatkom 0.

UUID týchto klientov vlož do
`supabase/previews/credit_allocation_test_04_seed_clients.sql`.

Pre kontrolu počiatočnej dávky treba v teste účet s UUID
`0e112f5a-d42a-44c8-b155-730060973b65`.
Vytvor ho cez Auth Admin API s týmto `id`, alebo najprv spusti zámerne chybný
a úspešný beh na prázdnej schéme, kde sa počiatočná dávka preskočí.
Produkčných používateľov ani ich heslá do testu nekopíruj.

Storage buckety, Edge funkcie a frontend na tieto SQL testy netreba.

## 5. Poradie testov v testovacom projekte

Súbory sú v `supabase/previews/`. Na produkcii ich nespúšťaj.

1. Obnov schému a doplň trigger aj testovacích klientov.
2. Spusti `credit_allocation_test_00_preflight.sql`.
3. Zámerne chybný beh:
   - ak vieš založiť účet `0e112f5a-d42a-44c8-b155-730060973b65`,
     spusti `credit_allocation_test_01_intentional_error_setup.sql`;
   - potom spusti celý `20261225140000_credit_order_allocations_editor.sql`;
   - očakávaná chyba je `OPENING_LOT_SOURCE_MISMATCH`;
   - spusti `ROLLBACK;`, ak editor ostal v prerušenej transakcii;
   - spusti `credit_allocation_test_02_verify_nothing_left.sql`.
     Nesmie ostať `credit_lots`, `credit_order_allocations`,
     `credit_order_numbers` ani stĺpec `topup_session_id`.
4. Vyčisti testovacie riadky súborom
   `credit_allocation_test_01b_cleanup_intentional_error.sql`,
   alebo obnov schému znova.
5. Voliteľne priprav zhodný zdroj dávky súborom
   `credit_allocation_test_01c_success_opening_seed.sql`.
   Bez tohto účtu úspešný beh počiatočnú dávku preskočí.
6. Úspešný beh: spusti celý editor súbor. Potom
   `credit_allocation_test_03_success_verify.sql`.
7. Doplň UUID do seed súboru a spusti
   `credit_allocation_test_04_seed_clients.sql`.
8. Dobitie: `credit_allocation_test_05_topup.sql`.
9. Dve súbežné objednávky: `credit_allocation_run_concurrent.ps1`,
   potom `credit_allocation_test_07_verify_concurrent.sql`.
   Pri zostatku 25 KR a dvoch objednávkach po 15 KR má prejsť práve jedna.
10. Storno: `credit_allocation_test_06_refund.sql`.
11. Po každom kroku musí platiť
    `credit_allocation_test_08_assert_lots.sql`.

RPC v teste volaj ako `service_role`. Skripty nastavia
`request.jwt.claim.role`.

Súbežný test potrebuje dve samostatné `psql` spojenia.
Jedno SQL okno na to nestačí.

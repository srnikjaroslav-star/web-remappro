# Očíslovaný postup pre REMAPPRO-TEST

Cieľ zápisov je iba testovací projekt `dfeyurjwcwuvngmsfhym`.
Produkcia je `huswisewblkfcozdgvrq`.
Poistka posudzuje iba `PGHOST` a `PGUSER`.
`PGHOSTADDR` a `PGSERVICE` musia byť prázdne.

Heslo zadávaš v okne Windows cez `Get-Credential`. Do chatu ho neposielaj.
Zálohy ukladaj len do `C:\Users\Dell\Desktop\REMAPPRO-BACKUPS`.
Nespúšťaj `supabase db push`, `migration repair`, SQL Editor na produkcii
ani priame `psql --file` bez obálky.

Klient:
`C:\Program Files\PostgreSQL\17\bin\psql.exe`
`C:\Program Files\PostgreSQL\17\bin\pg_dump.exe`

Pracovný priečinok pre všetky kroky:

```powershell
cd "C:\Users\Dell\Desktop\REMAPPRO WEB\remapproeu\supabase\previews"
```

## 1. Over verziu klienta

```powershell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" --version
& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" --version
```

Má byť vidieť `psql (PostgreSQL) 17.12` a `pg_dump (PostgreSQL) 17.12`.
Ak príkaz zlyhá alebo verzia nie je 17, zastav.

## 2. Over poistku bez pripojenia

```powershell
Remove-Item Env:PGHOSTADDR -ErrorAction SilentlyContinue
Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue
. .\credit_allocation_assert_test_target.ps1

try {
  Assert-RemapproTestTarget -TargetHost "db.huswisewblkfcozdgvrq.supabase.co" -TargetUser "postgres"
  "CHYBA: produkcia presla"
} catch {
  $_.Exception.Message
}

$env:PGHOSTADDR = "1.2.3.4"
try {
  Assert-RemapproTestTarget -TargetHost "db.dfeyurjwcwuvngmsfhym.supabase.co" -TargetUser "postgres.dfeyurjwcwuvngmsfhym"
  "CHYBA: PGHOSTADDR presiel"
} catch {
  $_.Exception.Message
}
Remove-Item Env:PGHOSTADDR -ErrorAction SilentlyContinue
```

Má byť vidieť `REFUSED_PRODUCTION_PROJECT` a `REFUSED_PGHOSTADDR`.
Ak niektorý cieľ prejde, zastav.

## 3. Záloha produkcie, iba čítanie

Ak záloha `remappro-prod-public-schema-20261226-140839.sql` už existuje
a má nenulovú veľkosť, tento krok môžeš preskočiť.

```powershell
Remove-Item Env:PGHOSTADDR -ErrorAction SilentlyContinue
Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue
$env:PGHOST = "HOST_PRODUKCIE_Z_DASHBOARDU"
$env:PGUSER = "postgres.huswisewblkfcozdgvrq"
.\credit_allocation_backup_production.ps1
```

Otvorí sa okno Windows na heslo.
Majú vzniknúť dump súbory s nenulovou veľkosťou.
Ak dump zlyhá, zastav. Do gitu zálohy nepridávaj.

## 4. Prepnúť pripojenie na test

```powershell
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:PGHOSTADDR -ErrorAction SilentlyContinue
Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue
$env:PGHOST = "HOST_TESTU_Z_DASHBOARDU"
$env:PGUSER = "postgres.dfeyurjwcwuvngmsfhym"
. .\credit_allocation_assert_test_target.ps1
Assert-RemapproTestTarget
"TEST_TARGET_OK"
```

Má byť vidieť `TEST_TARGET_OK`.
Ak ostal produkčný host alebo user, alebo je nastavené `PGHOSTADDR`/`PGSERVICE`, zastav.

## 5. Obnov iba schému do testu

Pôvodný dump sa nemení. Obálka z neho spraví dočasnú kópiu
bez `CREATE SCHEMA public` a bez `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin`.
Obnova ide cez `--single-transaction`.

```powershell
.\credit_allocation_restore_test_schema.ps1 -DumpFile "C:\Users\Dell\Desktop\REMAPPRO-BACKUPS\remappro-prod-public-schema-20261226-140839.sql"
```

Má byť vidieť `FILTERED_COPY=...` a `REMOVED_LINES=` aspoň 13.
Ak `psql` skončí chybou, zastav. Dáta z produkcie neobnovuj.

## 6. Doplň auth trigger v teste

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_create_auth_trigger.sql
```

Má prejsť bez `REFUSED_NOT_TEST_PROJECT`.
Ak trigger spadne, zastav.

## 7. Vytvor testovacích klientov

Najprv účet pre počiatočnú dávku:

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_create_opening_user.sql
```

Má vrátiť `0e112f5a-d42a-44c8-b155-730060973b65`.
Ak insert spadne, zastav.

Potom v Dashboarde REMAPPRO-TEST vytvor aspoň dvoch nových Auth používateľov.
Nepouži produkčné e-maily. Skopíruj ich UUID.

## 8. Preflight, iba čítanie

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_00_preflight.sql
```

Majú existovať `credit_accounts`, `credit_transactions`, `credit_topups`,
`orders`, `accounting_number_counters`.
`credit_lots` má byť prázdne/`null`.
Trigger `on_auth_user_created_credit` má byť v zozname.
Ak tabuľky chýbajú, zastav.

## 9. Zámerne chybný beh

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_01_intentional_error_setup.sql
.\credit_allocation_run_test_sql.ps1 -File .\20261225140000_credit_order_allocations_editor.sql
```

Druhý príkaz má skončiť chybou `OPENING_LOT_SOURCE_MISMATCH`.
Ak editor súbor prejde, zastav.

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_02_verify_nothing_left.sql
```

`credit_lots`, `credit_order_allocations`, `credit_order_numbers` majú byť `null`.
`topup_session_id` má byť `false`.
Ak niečo z migrácie ostalo, zastav.

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_01b_cleanup_intentional_error.sql
```

## 10. Seed zhodnej počiatočnej dávky

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_01c_success_opening_seed.sql
```

## 11. Úspešný beh migrácie v teste

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\20261225140000_credit_order_allocations_editor.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_03_success_verify.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_08_assert_lots.sql
```

Má byť dávka 25 KR / `20260003`.
Každý riadok v kontrole dávok má mať `ok`.
Pri `mismatch` alebo chybe zastav.

## 12. Seed testovacích klientov

Do `credit_allocation_test_04_seed_clients.sql` doplň UUID z kroku 7
namiesto `00000000-0000-4000-8000-00000000000a` a `...000b`.
Rovnaké UUID doplň aj do súborov 05, 06 a 07_verify.

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_04_seed_clients.sql
```

Majú byť vidieť dva účty. Ak insert spadne na cudzí kľúč, UUID nesedí. Zastav.

## 13. Dobitie

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_05_topup.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_08_assert_lots.sql
```

Zostatok prvého klienta má byť 25.
Ak dobitie vráti `FORBIDDEN` alebo zostatok nie je 25, zastav.

## 14. Súbeh: druhá relácia čaká na zámok

```powershell
$env:TEST_CLIENT_ID = "UUID_PRVEHO_KLIENTA"
.\credit_allocation_run_concurrent.ps1
```

Session 1 má vypísať `lock_held_at` a neskôr `lock_released_at`.
Session 2 má vypísať `waited_seconds=` aspoň 5.
Ak uvidíš `LOCK_WAIT_NOT_PROVEN` alebo chýbajúci výstup, zastav.

## 15. Storno

Najprv musí existovať zaplatená kreditová objednávka.
Ak ešte nie je, vytvor ju jedným behom `pay_with_credits` v teste.
Potom:

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_06_refund.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_08_assert_lots.sql
```

Ak zostatok a dávky nesedia, zastav.

## 16. Koniec relácie

```powershell
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:PGHOST -ErrorAction SilentlyContinue
Remove-Item Env:PGUSER -ErrorAction SilentlyContinue
Remove-Item Env:PGHOSTADDR -ErrorAction SilentlyContinue
Remove-Item Env:PGSERVICE -ErrorAction SilentlyContinue
```

Na produkcii nič zo zapisujúcich krokov nespúšťaj.
Ďalší produkčný zápis až po samostatnom schválení.

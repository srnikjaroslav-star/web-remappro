# Očíslovaný postup pre REMAPPRO-TEST

Cieľ zápisov je iba testovací projekt `dfeyurjwcwuvngmsfhym`.
Produkcia je `huswisewblkfcozdgvrq`.
Zapisujúce skripty v tomto priečinku skončia skôr, než čokoľvek zapíšu,
ak cieľ nie je `dfeyurjwcwuvngmsfhym`.

Heslo zadávaš sám cez `Read-Host`. Do chatu ho neposielaj.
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

## 2. Over, že poistka odmietne produkciu

Tento krok sa k databáze nepripája.

```powershell
. .\credit_allocation_assert_test_target.ps1
try {
  Assert-RemapproTestTarget -TargetHost "db.huswisewblkfcozdgvrq.supabase.co" -TargetUser "postgres" -ProjectRef "huswisewblkfcozdgvrq"
  "CHYBA: produkcia presla"
} catch {
  $_.Exception.Message
}
```

Má byť vidieť `REFUSED_PRODUCTION_PROJECT`.
Ak uvidíš `CHYBA: produkcia presla`, zastav.

## 3. Záloha produkcie, iba čítanie

V Dashboarde produkcie skopíruj Session pooler, port `5432`.
`PGUSER` býva `postgres.huswisewblkfcozdgvrq`.

```powershell
$env:PGHOST = "HOST_PRODUKCIE_Z_DASHBOARDU"
$env:PGUSER = "postgres.huswisewblkfcozdgvrq"
$env:PROD_PROJECT_REF = "huswisewblkfcozdgvrq"
.\credit_allocation_backup_production.ps1
```

Zadaj produkčné heslo.
Má byť vidieť tri súbory `remappro-prod-*-YYYYMMDD-HHMMSS*` s nenulovou veľkosťou.
Ak dump zlyhá, súbor chýba alebo má veľkosť 0, zastav.
Do gitu zálohy nepridávaj.

## 4. Prepnúť pripojenie na test

```powershell
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
$env:PGHOST = "HOST_TESTU_Z_DASHBOARDU"
$env:PGUSER = "postgres.dfeyurjwcwuvngmsfhym"
$env:TEST_PROJECT_REF = "dfeyurjwcwuvngmsfhym"
. .\credit_allocation_assert_test_target.ps1
Assert-RemapproTestTarget
"TEST_TARGET_OK"
```

Má byť vidieť `TEST_TARGET_OK`.
Ak ostal produkčný host alebo user, poistka hodí `REFUSED_...` a zastav.

## 5. Obnov iba schému do testu

Doplň presný názov schema dumpu z kroku 3.

```powershell
.\credit_allocation_restore_test_schema.ps1 -DumpFile "C:\Users\Dell\Desktop\REMAPPRO-BACKUPS\remappro-prod-public-schema-YYYYMMDD-HHMMSS.sql"
```

Zadaj testovacie heslo.
Ak `psql` skončí chybou, zastav. Dáta z produkcie neobnovuj.

## 6. Doplň auth trigger v teste

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_create_auth_trigger.sql
```

Má prejsť bez `REFUSED_NOT_TEST_PROJECT`.
Ak trigger spadne, zastav.

## 7. Vytvor testovacích klientov

V Dashboarde REMAPPRO-TEST vytvor aspoň dvoch nových Auth používateľov.
Nepouži produkčné e-maily.
Skopíruj ich UUID.

Voliteľne pre počiatočnú dávku vytvor účet
`0e112f5a-d42a-44c8-b155-730060973b65`.
Ak to nejde, kroky 9 a 11 so seedom dávky preskoč.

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

Len ak existuje účet `0e112f5a-d42a-44c8-b155-730060973b65`.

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

## 10. Voliteľný seed zhodnej počiatočnej dávky

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_01c_success_opening_seed.sql
```

Bez tohto účtu úspešný beh dávku preskočí.

## 11. Úspešný beh migrácie v teste

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\20261225140000_credit_order_allocations_editor.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_03_success_verify.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_08_assert_lots.sql
```

Tabuľky dávok majú existovať.
Ak bol seed z kroku 10, má byť dávka 25 KR / `20260003`.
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
Má vzniknúť dávka a fakturačné číslo.
Ak dobitie vráti `FORBIDDEN` alebo zostatok nie je 25, zastav.

## 14. Dve súbežné objednávky

```powershell
$env:TEST_CLIENT_ID = "UUID_PRVEHO_KLIENTA"
.\credit_allocation_run_concurrent.ps1
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_07_verify_concurrent.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_08_assert_lots.sql
```

Pri zostatku 25 a dvoch objednávkach po 15 má prejsť práve jedna.
Zostatok má byť 10.
Ak prejdú obe alebo žiadna, zastav.

## 15. Storno

```powershell
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_06_refund.sql
.\credit_allocation_run_test_sql.ps1 -File .\credit_allocation_test_08_assert_lots.sql
```

Zostatok sa má vrátiť na 25.
Alokácia má byť `refunded`.
Ak zostatok a dávky nesedia, zastav.

## 16. Koniec relácie

```powershell
Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:PGHOST -ErrorAction SilentlyContinue
Remove-Item Env:PGUSER -ErrorAction SilentlyContinue
```

Na produkcii nič zo zapisujúcich krokov nespúšťaj.
Ďalší produkčný zápis až po samostatnom schválení.

#!/usr/bin/env python3
# =============================================================================
# Conferência das MIGRAÇÕES (04/12/2026) — SÓ LÊ. Achado: a 20261202100000 (recadastro pela equipe) nunca foi aplicada na VPS e
# a venda do PDV caía por isso. Este script lê as migrações do repositório (funções, tabelas e colunas que cada uma cria) e confere
# no banco o que falta, migração por migração.
#   python3 migcheck.py <pasta das migrações> [a partir de AAAAMMDD]      (roda onde der para chamar o banco: ssh ou docker)
#   DB="ssh root@179.197.71.171 docker exec -i amai-crm-db"   (padrão: docker exec local)
# =============================================================================
import json, os, re, shlex, subprocess, sys
folder = sys.argv[1] if len(sys.argv) > 1 else 'supabase/migrations'
since = sys.argv[2] if len(sys.argv) > 2 else '20261101'
DB = shlex.split(os.environ.get('DB', 'docker exec -i amai-crm-db'))

def strip_comments(s):
    s = re.sub(r'/\*.*?\*/', '', s, flags=re.S)
    return re.sub(r'--[^\n]*', '', s)

files = sorted(f for f in os.listdir(folder) if f.endswith('.sql') and f[:8] >= since)
expect = []          # (migração, tipo, schema, nome, coluna)
dropped = set()
for f in sorted(os.listdir(folder)):
    if not f.endswith('.sql'): continue
    s = strip_comments(open(os.path.join(folder, f), encoding='utf-8').read())
    for m in re.finditer(r'DROP\s+(FUNCTION|TABLE|VIEW)\s+(?:IF\s+EXISTS\s+)?(?:(\w+)\.)?(\w+)', s, re.I):
        dropped.add((m.group(1).lower(), (m.group(2) or 'whatsapp_hub').lower(), m.group(3).lower(), f))
for f in files:
    s = strip_comments(open(os.path.join(folder, f), encoding='utf-8').read())
    for m in re.finditer(r'CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:(\w+)\.)?(\w+)\s*\(', s, re.I):
        sch = (m.group(1) or 'whatsapp_hub').lower()
        if sch == 'pg_temp': continue
        expect.append((f, 'function', sch, m.group(2).lower(), None))
    for m in re.finditer(r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(\w+)\.)?(\w+)', s, re.I):
        expect.append((f, 'table', (m.group(1) or 'whatsapp_hub').lower(), m.group(2).lower(), None))
    for m in re.finditer(r'CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:(\w+)\.)?(\w+)', s, re.I):
        expect.append((f, 'view', (m.group(1) or 'whatsapp_hub').lower(), m.group(2).lower(), None))
    for m in re.finditer(r'ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:(\w+)\.)?(\w+)(.*?);', s, re.I | re.S):
        for c in re.finditer(r'ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)', m.group(3), re.I):
            expect.append((f, 'column', (m.group(1) or 'whatsapp_hub').lower(), m.group(2).lower(), c.group(1).lower()))

def later_drop(kind, sch, name, mig):
    k = 'table' if kind in ('table', 'column') else kind
    return any(d[0] == k and d[1] == sch and d[2] == name and d[3] > mig for d in dropped)

rows = [e for e in expect if not later_drop(e[1], e[2], e[3], e[0])]
vals = ',\n'.join("(%s,%s,%s,%s,%s)" % tuple("'" + str(x).replace("'", "''") + "'" if x is not None else 'NULL' for x in r) for r in rows)
sql = f"""set role postgres;
with e(mig, kind, sch, name, col) as (values {vals})
select mig, kind, sch || '.' || name || coalesce('.' || col, '') from e
 where case kind
   when 'function' then not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = e.sch and p.proname = e.name)
   when 'table' then to_regclass(e.sch || '.' || e.name) is null
   when 'view' then to_regclass(e.sch || '.' || e.name) is null
   when 'column' then to_regclass(e.sch || '.' || e.name) is not null and not exists (select 1 from information_schema.columns c where c.table_schema = e.sch and c.table_name = e.name and c.column_name = e.col)
   end
 order by mig, kind, 3;"""
r = subprocess.run(DB + ['psql', '-U', 'supabase_admin', '-d', 'postgres', '-At', '-F', ' | ', '-v', 'ON_ERROR_STOP=1', '-q'], input=sql, capture_output=True, text=True)
if r.returncode: sys.exit('Erro no banco: ' + r.stderr[-800:])
miss = [l.split(' | ') for l in r.stdout.splitlines() if l.strip() and l.strip() != 'SET']
by = {}
for mig, kind, name in miss: by.setdefault(mig, []).append(f'{kind} {name}')
total = {}
for e in rows: total[e[0]] = total.get(e[0], 0) + 1
print(f'Migrações conferidas: {len(files)} (desde {since}) · objetos: {len(rows)}')
if not by: print('TUDO APLICADO: nenhuma função/tabela/coluna faltando.')
for mig in sorted(by):
    print(f'\nFALTA em {mig} ({len(by[mig])} de {total.get(mig, "?")}):')
    for x in by[mig][:15]: print('   ·', x)
    if len(by[mig]) > 15: print(f'   … e mais {len(by[mig]) - 15}')

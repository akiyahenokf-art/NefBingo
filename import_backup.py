"""Restore a backup into an EMPTY database that the app has already started once.
Usage: DATABASE_URL=... python import_backup.py backup.xlsx"""
import os
import sys

import psycopg2
from openpyxl import load_workbook

ORDER = ['agents', 'players', 'referral_codes', 'referral_earnings', 'deposits', 'withdrawals',
         'inquiries', 'unmatched_sms', 'float_moves', 'audit_logs', 'settings']


def rows_of(ws):
    rows = ws.iter_rows(values_only=True)
    header = next(rows)
    return [dict(zip(header, r)) for r in rows]


def main(path):
    wb = load_workbook(path, read_only=True)
    conn = psycopg2.connect(os.environ['DATABASE_URL'])
    with conn, conn.cursor() as cur:   # all or nothing
        cur.execute("SELECT COUNT(*) FROM players WHERE user_id > 0")
        if cur.fetchone()[0]:
            sys.exit("Stopped: the target database already has players.")
        # these triggers would charge agent float a second time for old approvals
        cur.execute("ALTER TABLE deposits DISABLE TRIGGER float_deposits")
        cur.execute("ALTER TABLE withdrawals DISABLE TRIGGER float_withdrawals")
        for table in ORDER:
            cur.execute("SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema = current_schema() AND table_name = %s", (table,))
            target = {r[0] for r in cur.fetchall()}
            rows = rows_of(wb[table])
            for row in rows:
                if table == 'players':   # open rounds are not moved: return their stakes
                    row['balance'] = (row['balance'] or 0) + (row['open_stake_real'] or 0)
                    row['bonus_balance'] = (row['bonus_balance'] or 0) + (row['open_stake_bonus'] or 0)
                cols = [c for c in row if c in target]
                sql = (f"INSERT INTO {table} ({','.join(cols)}) "
                       f"VALUES ({','.join(['%s'] * len(cols))})")
                if table == 'settings':
                    sql += " ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value"
                cur.execute(sql, [row[c] for c in cols])
            if 'id' in target:
                cur.execute(f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
                            f"MAX(id)) FROM {table} HAVING MAX(id) IS NOT NULL "
                            f"AND pg_get_serial_sequence('{table}', 'id') IS NOT NULL")
            print(f"{table}: {len(rows)} rows")
        cur.execute("ALTER TABLE deposits ENABLE TRIGGER float_deposits")
        cur.execute("ALTER TABLE withdrawals ENABLE TRIGGER float_withdrawals")
    print("Done. Set new passwords for agents and copy their new SMS keys.")


if __name__ == '__main__':
    main(sys.argv[1])

import io
import re
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from flask import Blueprint, jsonify, request, send_file
from openpyxl import Workbook
from openpyxl.styles import Font
from psycopg2.extras import RealDictCursor

from config import ADMIN_PASSWORD
from database import get_db, put_db

bp = Blueprint('backup', __name__)
EAT = timezone(timedelta(hours=3))
SECRET = {'password_hash', 'sms_key'}
TABLES = ['deposits', 'withdrawals', 'referral_codes', 'referral_earnings', 'inquiries',
          'unmatched_sms', 'agents', 'float_moves', 'audit_logs', 'settings']
BAD_CHARS = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')

PLAYERS_SQL = """
SELECT p.*, rc.code AS referral_code,
       COALESCE(o.r, 0) AS open_stake_real, COALESCE(o.b, 0) AS open_stake_bonus,
       COALESCE(w.pending, 0) AS pending_withdrawal,
       COALESCE(d.total, 0) AS total_deposited, COALESCE(w.paid, 0) AS total_withdrawn
FROM players p
LEFT JOIN referral_codes rc ON rc.user_id = p.user_id
LEFT JOIN (SELECT c.user_id, SUM(c.funded_real_amt) r, SUM(c.funded_bonus_amt) b
           FROM game_cards c JOIN games g ON g.id = c.game_id
           WHERE g.status IN ('waiting', 'running') GROUP BY c.user_id) o ON o.user_id = p.user_id
LEFT JOIN (SELECT user_id, SUM(amount) total FROM deposits
           WHERE status = 'approved' GROUP BY user_id) d ON d.user_id = p.user_id
LEFT JOIN (SELECT user_id, SUM(amount) FILTER (WHERE status = 'pending') pending,
                  SUM(amount) FILTER (WHERE status = 'approved') paid
           FROM withdrawals GROUP BY user_id) w ON w.user_id = p.user_id
WHERE p.user_id > 0
ORDER BY p.user_id
"""


def add_sheet(wb, name, cur):
    cols = [c[0] for c in cur.description if c[0] not in SECRET]
    stamped = 'created_at' in cols
    ws = wb.create_sheet(name)
    ws.append(cols + (['created_at_eat'] if stamped else []))
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for row in cur.fetchall():
        values = []
        for col in cols:
            v = row[col]
            if isinstance(v, Decimal):
                v = float(v)
            elif isinstance(v, datetime):
                v = v.isoformat()
            elif isinstance(v, str):
                v = BAD_CHARS.sub('', v)
            values.append(v)
        if stamped:
            t = row['created_at']
            if isinstance(t, (int, float)):
                t = datetime.fromtimestamp(t, EAT)
            values.append(t.astimezone(EAT).strftime('%Y-%m-%d %H:%M') if t else None)
        ws.append(values)
        for cell in ws[ws.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = 's'   # a name starting with "=" stays text
    ws.freeze_panes = 'B2'
    ws.auto_filter.ref = ws.dimensions
    for column in ws.columns:
        ws.column_dimensions[column[0].column_letter].width = 18


def build_workbook():
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # one frozen snapshot, so balances and transactions agree
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        wb = Workbook()
        wb.remove(wb.active)
        cur.execute(PLAYERS_SQL)
        add_sheet(wb, 'players', cur)
        for table in TABLES:
            cur.execute(f"SELECT * FROM {table}")
            add_sheet(wb, table, cur)
        out = io.BytesIO()
        wb.save(out)
        out.seek(0)
        return out
    finally:
        cur.close()
        put_db(conn)


@bp.route('/admin/api/export_backup', methods=['POST'])
def export_backup():
    body = request.get_json(silent=True) or {}
    if not ADMIN_PASSWORD or body.get('password') != ADMIN_PASSWORD:
        return jsonify({'error': 'Unauthorized'}), 401
    return send_file(build_workbook(), as_attachment=True,
                     download_name=f"nefbingo_backup_{time.strftime('%Y%m%d_%H%M')}.xlsx",
                     mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')

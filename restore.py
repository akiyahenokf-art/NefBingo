"""Exact backup and restore of the whole database, for use in maintenance mode."""
import gzip
import io
import json
import time

from flask import Blueprint, jsonify, request, send_file

from config import ADMIN_PASSWORD
from database import get_db, put_db

bp = Blueprint('restore', __name__)
FORMAT = 'nefbingo-full-1'
# Rows here that are missing from a backup mean real activity would be lost
GUARDED = {'players': ('user_id', 'user_id > 0'), 'deposits': ('id', 'true'),
           'withdrawals': ('id', 'true'), 'games': ('id', 'true')}


def maintenance_on():
    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("SELECT value FROM settings WHERE key = 'maintenance_mode'")
        row = cur.fetchone()
        return bool(row) and row[0] == '1'
    finally:
        cur.close()
        put_db(conn)


@bp.before_app_request
def freeze_during_maintenance():
    """No player, agent, SMS or Telegram changes while maintenance is on."""
    path = request.path
    if request.method != 'POST' or path.startswith('/admin') or path == '/agent/api/login':
        return None
    if maintenance_on():
        return jsonify({'error': 'maintenance'}), 503
    return None


def refuse():
    if not ADMIN_PASSWORD or (request.form.get('password') != ADMIN_PASSWORD):
        return jsonify({'error': 'Unauthorized'}), 401
    if not maintenance_on():
        return jsonify({'error': 'Turn Maintenance Mode on first'}), 409
    return None


def tables_in(cur):
    """All tables, parents before the tables that reference them."""
    cur.execute("""SELECT table_name FROM information_schema.tables
                   WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
                   ORDER BY table_name""")
    left = [r[0] for r in cur.fetchall()]
    cur.execute("""SELECT conrelid::regclass::text, confrelid::regclass::text
                   FROM pg_constraint WHERE contype = 'f'""")
    links = cur.fetchall()
    ordered = []
    while left:
        ready = [t for t in left
                 if not any(c == t and p in left and p != t for c, p in links)] or left[:1]
        ordered += ready
        left = [t for t in left if t not in ready]
    return ordered


@bp.route('/admin/api/full_backup', methods=['POST'])
def full_backup():
    bad = refuse()
    if bad:
        return bad
    out = io.BytesIO()
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        tables = tables_in(cur)
        with gzip.GzipFile(fileobj=out, mode='wb') as gz:
            gz.write((json.dumps({'format': FORMAT, 'created_at': time.time(),
                                  'tables': tables}) + '\n').encode())
            for table in tables:
                gz.write((json.dumps({'table': table}) + '\n').encode())
                rows = conn.cursor(name=f'bk_{table}')
                rows.execute(f'SELECT row_to_json(t)::text FROM "{table}" t')
                for (line,) in rows:
                    gz.write((line.replace('\n', ' ') + '\n').encode())
                rows.close()
        cur.close()
    finally:
        put_db(conn)
    out.seek(0)
    return send_file(out, as_attachment=True, mimetype='application/gzip',
                     download_name=f"full_backup_{time.strftime('%Y%m%d_%H%M')}.json.gz")


def read_backup(upload):
    data = {}
    with gzip.GzipFile(fileobj=upload.stream, mode='rb') as gz:
        meta = json.loads(gz.readline())
        if meta.get('format') != FORMAT:
            raise ValueError('wrong format')
        table = None
        for raw in gz:
            line = raw.decode().rstrip('\n')
            if line.startswith('{"table": '):
                table = json.loads(line)['table']
                data[table] = []
            else:
                data[table].append(line)
    if list(data) != meta['tables']:
        raise ValueError('incomplete file')
    return meta, data


@bp.route('/admin/api/full_restore', methods=['POST'])
def full_restore():
    bad = refuse()
    if bad:
        return bad
    upload = request.files.get('file')
    if not upload:
        return jsonify({'error': 'Choose a backup file'}), 400
    try:
        meta, data = read_backup(upload)
    except Exception:
        return jsonify({'error': 'This is not a complete full backup file. Nothing was changed.'}), 400

    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("SET LOCAL lock_timeout = '20s'")
        tables = tables_in(cur)
        missing = [t for t in data if t not in tables]
        if missing:
            return jsonify({'error': f"The game has no table for: {', '.join(missing)}. Nothing was changed."}), 400

        newer = {}
        for table, (key, where) in GUARDED.items():
            cur.execute(f'SELECT {key} FROM "{table}" WHERE {where}')
            have = {r[0] for r in cur.fetchall()}
            extra = have - {json.loads(line)[key] for line in data.get(table, [])}
            if extra:
                newer[table] = len(extra)
        summary = {t: len(data.get(t, [])) for t in ('players', 'deposits', 'withdrawals', 'games', 'game_cards')}
        if request.form.get('action') != 'restore':
            return jsonify({'success': True, 'created_at': meta['created_at'],
                            'summary': summary, 'newer': newer})
        if newer and request.form.get('overwrite') != '1':
            return jsonify({'error': 'The database has records newer than this backup. Nothing was changed.',
                            'newer': newer}), 409

        restoring = [t for t in tables if t in data]
        # Triggers must not fire again for old records (e.g. agent float)
        for table in restoring:
            cur.execute(f'ALTER TABLE "{table}" DISABLE TRIGGER USER')
        cur.execute('TRUNCATE ' + ', '.join(f'"{t}"' for t in restoring))
        for table in restoring:
            rows = data[table]
            cur.execute("""SELECT column_name FROM information_schema.columns
                           WHERE table_schema = current_schema() AND table_name = %s
                           ORDER BY ordinal_position""", (table,))
            target = [r[0] for r in cur.fetchall()]
            if rows:
                saved = json.loads(rows[0])
                # columns added by a newer version keep their defaults
                cols = ', '.join(f'"{c}"' for c in target if c in saved)
                for i in range(0, len(rows), 2000):
                    cur.execute(
                        f'INSERT INTO "{table}" ({cols}) OVERRIDING SYSTEM VALUE '
                        f'SELECT {cols} FROM json_populate_recordset(NULL::"{table}", %s::json)',
                        ('[' + ','.join(rows[i:i + 2000]) + ']',))
            for column in target:
                cur.execute("SELECT pg_get_serial_sequence(%s, %s)", (f'"{table}"', column))
                sequence = cur.fetchone()[0]
                if sequence:
                    cur.execute(f'SELECT setval(%s, COALESCE(MAX("{column}"), 0) + 1, false) FROM "{table}"',
                                (sequence,))
        for table in restoring:
            cur.execute(f'ALTER TABLE "{table}" ENABLE TRIGGER USER')
        conn.commit()
        return jsonify({'success': True, 'summary': summary})
    except Exception as e:
        conn.rollback()
        print(f"Restore failed: {e}")
        return jsonify({'error': f'Restore failed, nothing was changed: {e}'}), 500
    finally:
        cur.close()
        put_db(conn)

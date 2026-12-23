"""Agents, rotating receiving numbers and per-agent queues."""
import hmac, json, time
from flask import Blueprint, request, jsonify, g, current_app, send_from_directory
from psycopg2.extras import RealDictCursor
from werkzeug.security import generate_password_hash, check_password_hash
from database import get_db, put_db
from config import ADMIN_PASSWORD

bp = Blueprint('agents', __name__)
ROTATE = 900  # seconds
TABLES = {'deposits': 'deposit', 'withdrawals': 'withdraw', 'inquiries': 'inquire'}

def q(sql, args=()):
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(sql, args)
        rows = cur.fetchall() if cur.description else []
        conn.commit()
        return rows
    finally:
        put_db(conn)

def init(app):
    q("""CREATE TABLE IF NOT EXISTS agents (id SERIAL PRIMARY KEY, name TEXT UNIQUE, pw TEXT,
         can_deposit BOOLEAN, can_withdraw BOOLEAN, can_inquire BOOLEAN, max_wd DOUBLE PRECISION,
         active BOOLEAN DEFAULT TRUE, sms_secret TEXT, last_wd DOUBLE PRECISION DEFAULT 0,
         last_inq DOUBLE PRECISION DEFAULT 0)""")
    q("""CREATE TABLE IF NOT EXISTS pay_numbers (id SERIAL PRIMARY KEY, platform TEXT, number TEXT,
         holder TEXT, agent_id INTEGER, active BOOLEAN DEFAULT TRUE)""")
    q("""CREATE TABLE IF NOT EXISTS agent_log (id SERIAL PRIMARY KEY, who TEXT, action TEXT,
         ref_id INTEGER, amount DOUBLE PRECISION, note TEXT, at DOUBLE PRECISION)""")
    for t in TABLES:
        q(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS agent_id INTEGER")
    q("ALTER TABLE deposits ADD COLUMN IF NOT EXISTS pay_number TEXT")
    q("ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS payout_ref TEXT")
    q("CREATE UNIQUE INDEX IF NOT EXISTS uniq_payout_ref ON withdrawals (payout_ref)")
    app.register_blueprint(bp)

def sms_key_ok(key):
    return bool(key) and bool(q("SELECT 1 FROM agents WHERE active AND sms_secret = %s", (key,)))

@bp.route('/api/pay_numbers')
def pay_numbers():
    now, out = time.time(), {}
    for p in ('telebirr', 'mpesa'):
        rows = q("""SELECT n.id, n.number, n.holder FROM pay_numbers n LEFT JOIN agents a ON a.id = n.agent_id
                    WHERE n.platform = %s AND n.active AND (n.agent_id IS NULL OR (a.active AND a.can_deposit))
                    ORDER BY n.id""", (p,))
        if rows:
            out[p] = rows[int(now // ROTATE) % len(rows)]
    return jsonify({'numbers': out, 'seconds_left': ROTATE - int(now % ROTATE)})

@bp.after_app_request
def assign(resp):
    """Give each new player request to one agent. NULL agent_id means the admin."""
    uid = getattr(g, 'telegram_user_id', None)
    body = request.get_json(silent=True) or {}
    if request.method != 'POST' or not uid or resp.status_code != 200:
        return resp
    try:
        latest = "SELECT * FROM {} WHERE user_id = %s AND agent_id IS NULL ORDER BY id DESC LIMIT 1"
        if request.path == '/api/deposit':
            n = q("SELECT * FROM pay_numbers WHERE id = %s", (body.get('pay_number_id'),))
            row = q(latest.format('deposits'), (uid,))
            # the number may have rotated since the player paid: trust a holder name or number in the SMS first
            proof = str(body.get('proof', '')).lower()
            hit = [x for x in q("SELECT * FROM pay_numbers WHERE platform = %s", (body.get('platform'),))
                   if x['number'] in proof or (x['holder'] and x['holder'].lower() in proof)]
            if len(hit) == 1:
                n = hit
            if n and row:
                q("UPDATE deposits SET agent_id = %s, pay_number = %s WHERE id = %s",
                  (n[0]['agent_id'], n[0]['number'], row[0]['id']))
        elif request.path == '/api/withdraw':
            row = q(latest.format('withdrawals'), (uid,))
            if row:
                a = q("""SELECT id FROM agents a WHERE active AND can_withdraw AND max_wd >= %s AND EXISTS
                         (SELECT 1 FROM pay_numbers n WHERE n.agent_id = a.id AND n.active AND n.platform = %s)
                         ORDER BY last_wd LIMIT 1""", (row[0]['amount'], str(row[0]['platform']).lower()))
                if a:
                    q("UPDATE withdrawals SET agent_id = %s WHERE id = %s", (a[0]['id'], row[0]['id']))
                    q("UPDATE agents SET last_wd = %s WHERE id = %s", (time.time(), a[0]['id']))
        elif request.path == '/api/inquiry':
            row = q(latest.format('inquiries'), (uid,))
            if row:
                a = q("""SELECT a.id FROM agents a JOIN inquiries i ON i.agent_id = a.id WHERE i.user_id = %s
                         AND a.active AND a.can_inquire ORDER BY i.id DESC LIMIT 1""", (uid,)) or \
                    q("SELECT id FROM agents WHERE active AND can_inquire ORDER BY last_inq LIMIT 1")
                if a:
                    q("UPDATE inquiries SET agent_id = %s WHERE id = %s", (a[0]['id'], row[0]['id']))
                    q("UPDATE agents SET last_inq = %s WHERE id = %s", (time.time(), a[0]['id']))
    except Exception as e:
        print(f"[agents] assign failed: {e}", flush=True)
    return resp

def who():
    """Returns None (bad login), {'admin': True} or the agent row."""
    name, key = request.headers.get('X-Name', ''), request.headers.get('X-Key', '')
    if name == 'admin' and ADMIN_PASSWORD and hmac.compare_digest(key.encode(), ADMIN_PASSWORD.encode()):
        return {'admin': True, 'name': 'admin'}
    a = q("SELECT * FROM agents WHERE name = %s AND active", (name,))
    if a and check_password_hash(a[0]['pw'], key):
        return a[0]
    time.sleep(1)

@bp.route('/agent')
def page():
    return send_from_directory('templates', 'agent.html')

@bp.route('/agent/api/data')
def data():
    me = who()
    if not me:
        return jsonify({'error': 'Wrong name or password'}), 401
    boss, out = me.get('admin'), {'admin': bool(me.get('admin'))}
    for t, perm in TABLES.items():
        if not boss and not me['can_' + perm]:
            continue
        cond = "" if boss else "AND x.agent_id = %s"
        status = 'open' if t == 'inquiries' else 'pending'
        out[t] = q(f"""SELECT x.*, p.full_name, p.phone, a.name AS agent FROM {t} x
                       LEFT JOIN players p ON p.user_id = x.user_id LEFT JOIN agents a ON a.id = x.agent_id
                       WHERE x.status = '{status}' {cond} ORDER BY x.id""", () if boss else (me['id'],))
    cond, args = ("", ()) if boss else ("AND who = %s", (me['name'],))
    out['today'] = q(f"""SELECT who, action, count(*) AS n, COALESCE(sum(amount),0) AS total FROM agent_log
                         WHERE at > %s {cond} GROUP BY who, action ORDER BY who""",
                     (time.time() - 86400,) + args)
    if boss:
        out['agents'] = q("""SELECT id, name, can_deposit, can_withdraw, can_inquire, max_wd, active
                             FROM agents ORDER BY id""")
        out['numbers'] = q("SELECT * FROM pay_numbers ORDER BY id")
        out['log'] = q("SELECT * FROM agent_log ORDER BY id DESC LIMIT 50")
    return jsonify(out)

ACTIONS = {  # action: (table, id field, existing admin function)
    'approve_deposit': ('deposits', 'deposit_id', 'admin_approve_deposit'),
    'reject_deposit': ('deposits', 'deposit_id', 'admin_reject_deposit'),
    'pay_withdrawal': ('withdrawals', 'withdrawal_id', 'admin_approve_withdrawal'),
    'reject_withdrawal': ('withdrawals', 'withdrawal_id', 'admin_reject_withdrawal'),
    'reply_inquiry': ('inquiries', 'inquiry_id', 'admin_reply_inquiry'),
}

@bp.route('/agent/api/act/<action>', methods=['POST'])
def act(action):
    me, body = who(), request.get_json(silent=True) or {}
    if not me or action not in ACTIONS:
        return jsonify({'error': 'Unauthorized'}), 401
    table, field, fn = ACTIONS[action]
    row = q(f"SELECT * FROM {table} WHERE id = %s", (body.get(field),))
    if not row or (not me.get('admin') and
                   (row[0]['agent_id'] != me['id'] or not me['can_' + TABLES[table]])):
        return jsonify({'error': 'Not your request'}), 403
    row, ref = row[0], str(body.get('payout_ref', '')).strip().upper()
    if action == 'pay_withdrawal':
        if not ref or row['status'] != 'pending':
            return jsonify({'error': 'Transaction reference required, on a pending request'}), 400
        try:
            q("UPDATE withdrawals SET payout_ref = %s WHERE id = %s", (ref, row['id']))
        except Exception:
            return jsonify({'error': 'That reference was already used'}), 400
    g.agent_ok = True  # ownership checked above; reuse the admin money logic
    resp = current_app.make_response(current_app.view_functions[fn]())
    if resp.status_code == 200:
        amount = row.get('amount')
        if action == 'approve_deposit':
            amount = q("SELECT amount FROM deposits WHERE id = %s", (row['id'],))[0]['amount']
        q("INSERT INTO agent_log (who, action, ref_id, amount, note, at) VALUES (%s,%s,%s,%s,%s,%s)",
          (me['name'], action, row['id'], amount, ref, time.time()))
    return resp

@bp.route('/agent/api/manage/<what>', methods=['POST'])
def manage(what):
    me, b = who(), request.get_json(silent=True) or {}
    if not me or not me.get('admin'):
        return jsonify({'error': 'Admin only'}), 403
    if what == 'agent':
        name, pw = str(b.get('name', '')).strip(), str(b.get('password', ''))
        if not name or name == 'admin' or (pw and len(pw) < 10):
            return jsonify({'error': 'Need a name, and a password of 10+ characters'}), 400
        old = q("SELECT * FROM agents WHERE name = %s", (name,))
        if not old and not pw:
            return jsonify({'error': 'New agents need a password'}), 400
        q("""INSERT INTO agents (name, pw, can_deposit, can_withdraw, can_inquire, max_wd, active, sms_secret)
             VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (name) DO UPDATE SET pw = EXCLUDED.pw,
             can_deposit = EXCLUDED.can_deposit, can_withdraw = EXCLUDED.can_withdraw,
             can_inquire = EXCLUDED.can_inquire, max_wd = EXCLUDED.max_wd, active = EXCLUDED.active,
             sms_secret = EXCLUDED.sms_secret""",
          (name, generate_password_hash(pw) if pw else old[0]['pw'], bool(b.get('can_deposit')),
           bool(b.get('can_withdraw')), bool(b.get('can_inquire')), float(b.get('max_wd') or 0),
           bool(b.get('active')), b.get('sms_secret') or (old[0]['sms_secret'] if old else None)))
    elif what == 'delete_agent':
        for t in TABLES:  # their unfinished and past requests go back to the admin
            q(f"UPDATE {t} SET agent_id = NULL WHERE agent_id = %s", (b.get('id'),))
        q("DELETE FROM pay_numbers WHERE agent_id = %s", (b.get('id'),))
        q("DELETE FROM agents WHERE id = %s", (b.get('id'),))
    elif what == 'operations':
        out = {'log': q("SELECT * FROM agent_log WHERE who = %s ORDER BY id DESC LIMIT 200", (b.get('name'),))}
        for t in TABLES:
            out[t] = q(f"SELECT count(*) AS n FROM {t} WHERE agent_id = %s AND status = %s",
                       (b.get('id'), 'open' if t == 'inquiries' else 'pending'))[0]['n']
        return jsonify(out)
    elif what == 'number':
        a = q("SELECT id FROM agents WHERE name = %s", (b.get('agent'),))
        if b.get('platform') not in ('telebirr', 'mpesa') or not b.get('number') or (b.get('agent') and not a):
            return jsonify({'error': 'Check platform, number and agent name'}), 400
        q("INSERT INTO pay_numbers (platform, number, holder, agent_id) VALUES (%s,%s,%s,%s)",
          (b['platform'], b['number'], b.get('holder', ''), a[0]['id'] if a else None))
    elif what == 'toggle_number':
        q("UPDATE pay_numbers SET active = NOT active WHERE id = %s", (b.get('id'),))
    elif what == 'move' and b.get('table') in TABLES:
        a = q("SELECT id FROM agents WHERE name = %s", (b.get('agent'),))
        q(f"UPDATE {b['table']} SET agent_id = %s WHERE id = %s", (a[0]['id'] if a else None, b.get('id')))
    return jsonify({'success': True})

@bp.route('/api/lobby')
def lobby():
    """Public summary of the newest open round, for the home page."""
    rows = q("""SELECT id, status, prize_pool, drawn_balls::text AS balls, countdown_started_at AS started,
                (SELECT count(DISTINCT user_id) FROM game_cards c WHERE c.game_id = games.id) AS players
                FROM games WHERE status IN ('waiting','running') ORDER BY (status = 'running') DESC, id DESC LIMIT 1""")
    if not rows:
        return jsonify({})
    r = rows[0]
    left = int(30 - (time.time() - float(r['started']))) if r['status'] == 'waiting' and r['started'] else 0
    return jsonify({'id': r['id'], 'status': r['status'], 'prize_pool': r['prize_pool'], 'players': r['players'],
                    'balls': json.loads(r['balls'] or '[]'), 'starts_in': max(0, min(left, 30))})

@bp.route('/agent/api/report', methods=['POST'])
def report():
    """Money received and paid per agent, by request date (Ethiopia time). Agents see only themselves."""
    me, b = who(), request.get_json(silent=True) or {}
    if not me:
        return jsonify({'error': 'Unauthorized'}), 401
    day = "to_char(to_timestamp(x.created_at) AT TIME ZONE 'Africa/Addis_Ababa', 'YYYY-MM-DD')"
    args = [b.get('from') or '0000', b.get('to') or '9999']
    cond = ''
    if not me.get('admin'):
        cond, args = 'AND x.agent_id = %s', args + [me['id']]
    rows = {}
    for t, label in (('deposits', 'received'), ('withdrawals', 'paid'), ('inquiries', 'answered')):
        amount = '0' if t == 'inquiries' else 'x.amount'
        done = 'resolved' if t == 'inquiries' else 'approved'
        for r in q(f"""SELECT COALESCE(a.name, 'admin') AS name, count(*) AS n, COALESCE(sum({amount}), 0) AS total
                       FROM {t} x LEFT JOIN agents a ON a.id = x.agent_id
                       WHERE x.status = '{done}' AND {day} BETWEEN %s AND %s {cond} GROUP BY 1""", tuple(args)):
            row = rows.setdefault(r['name'], {'name': r['name'], 'received': 0, 'deposits': 0,
                                              'paid': 0, 'withdrawals': 0, 'replies': 0})
            if t == 'inquiries':
                row['replies'] = r['n']
            else:
                row[label], row[t] = float(r['total']), r['n']
    return jsonify({'rows': sorted(rows.values(), key=lambda r: r['name'])})

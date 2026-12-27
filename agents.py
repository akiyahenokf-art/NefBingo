"""Agent accounts, timed rotation, work queues and activity log."""
import json, time, traceback, requests, psycopg2
from werkzeug.exceptions import HTTPException
from contextlib import contextmanager
from flask import Blueprint, request, jsonify, g, render_template, current_app
from itsdangerous import URLSafeTimedSerializer, BadData
from psycopg2.extras import RealDictCursor
from werkzeug.security import generate_password_hash, check_password_hash
from database import get_db, put_db
from config import ADMIN_PASSWORD, BOT_TOKEN

bp = Blueprint('agents', __name__)
signer = URLSafeTimedSerializer(BOT_TOKEN + ADMIN_PASSWORD, salt='agent')
TABLES = {'deposit': 'deposits', 'withdraw': 'withdrawals', 'inquiry': 'inquiries'}

@contextmanager
def db():
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        yield cur
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        put_db(conn)

FLOAT_SQL = """
CREATE TABLE IF NOT EXISTS audit_logs (id BIGSERIAL PRIMARY KEY, actor TEXT, agent_id INT, player_id BIGINT,
  action TEXT, amount NUMERIC(14,2), old_balance NUMERIC(14,2), new_balance NUMERIC(14,2), ref TEXT,
  created_at TIMESTAMPTZ DEFAULT now());
CREATE OR REPLACE FUNCTION audit_keep() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$;
DROP TRIGGER IF EXISTS audit_no_change ON audit_logs;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_keep();

CREATE OR REPLACE FUNCTION float_move(a INT, delta NUMERIC, what TEXT, p BIGINT, r TEXT) RETURNS void LANGUAGE plpgsql AS
$$ DECLARE old NUMERIC; BEGIN
  SELECT float_balance INTO old FROM agents WHERE id = a FOR UPDATE;
  IF old IS NULL THEN RAISE EXCEPTION 'Agent not found'; END IF;
  IF old + delta < 0 THEN RAISE EXCEPTION 'Insufficient agent float'; END IF;
  UPDATE agents SET float_balance = old + delta WHERE id = a;
  INSERT INTO audit_logs (actor,agent_id,player_id,action,amount,old_balance,new_balance,ref)
  VALUES (coalesce(nullif(current_setting('app.actor', true), ''), 'admin/auto'), a, p, what, delta, old, old + delta, r);
END $$;

-- Runs for EVERY approval: agent page, admin panel and SMS auto-approval
CREATE OR REPLACE FUNCTION charge_float() RETURNS trigger LANGUAGE plpgsql AS
$$ DECLARE amt NUMERIC; r TEXT; k TEXT; BEGIN
  IF NEW.status IS DISTINCT FROM 'approved' OR NEW.agent_id IS NULL THEN RETURN NEW; END IF;
  k := TG_TABLE_NAME; amt := round(NEW.amount::numeric, 2);
  IF EXISTS (SELECT 1 FROM float_moves WHERE kind = k AND item_id = NEW.id) THEN RETURN NEW; END IF;
  IF k = 'deposits' THEN r := to_jsonb(NEW)->>'tx_ref'; ELSE r := to_jsonb(NEW)->>'payout_ref'; END IF;
  r := nullif(upper(regexp_replace(coalesce(r, ''), '[[:space:]]', '', 'g')), '');
  INSERT INTO float_moves (kind,item_id,agent_id,ref) VALUES (k, NEW.id, NEW.agent_id, r);  -- duplicate ref fails here
  IF k = 'deposits' THEN
    PERFORM float_move(NEW.agent_id, -amt, 'deposit_approved', NEW.user_id, r);
    UPDATE players SET agent_id = NEW.agent_id WHERE user_id = NEW.user_id;
  ELSE
    PERFORM float_move(NEW.agent_id, amt, 'withdrawal_paid', NEW.user_id, r);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS float_deposits ON deposits;
CREATE TRIGGER float_deposits AFTER INSERT OR UPDATE OF status, agent_id ON deposits
  FOR EACH ROW EXECUTE FUNCTION charge_float();
DROP TRIGGER IF EXISTS float_withdrawals ON withdrawals;
CREATE TRIGGER float_withdrawals AFTER INSERT OR UPDATE OF status, agent_id ON withdrawals
  FOR EACH ROW EXECUTE FUNCTION charge_float();
"""

def init_agents():
    with db() as c:
        # An "agents" table from an earlier design has no username column. Keep its
        # data as agents_old and start a new table with the right shape.
        c.execute("""SELECT to_regclass('agents') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
            AND table_name = 'agents' AND column_name = 'username') AS legacy""")
        legacy = c.fetchone()['legacy']
        if legacy:
            c.execute("ALTER TABLE agents RENAME TO agents_old")
        c.execute("""CREATE TABLE IF NOT EXISTS agents (id SERIAL PRIMARY KEY,
            username TEXT UNIQUE, password_hash TEXT, telebirr TEXT, mpesa TEXT,
            sms_key TEXT UNIQUE DEFAULT md5(random()::text || clock_timestamp()::text),
            active BOOLEAN DEFAULT TRUE)""")
        c.execute("""CREATE TABLE IF NOT EXISTS agent_log (id SERIAL PRIMARY KEY,
            agent_id INT, action TEXT, ref_id INT, amount DOUBLE PRECISION, created_at DOUBLE PRECISION)""")
        for col in ("agent_id INT", "action TEXT", "ref_id INT", "amount DOUBLE PRECISION", "created_at DOUBLE PRECISION"):
            c.execute(f"ALTER TABLE agent_log ADD COLUMN IF NOT EXISTS {col}")
        c.execute("CREATE TABLE IF NOT EXISTS agent_config (id INT PRIMARY KEY, minutes INT)")
        # Tables made by an earlier version keep their old shape, so add anything missing
        for col in ("username TEXT", "password_hash TEXT", "telebirr TEXT", "mpesa TEXT",
                    "sms_key TEXT DEFAULT md5(random()::text || clock_timestamp()::text)",
                    "telebirr_name TEXT", "mpesa_name TEXT", "telegram_id BIGINT", "password_changed_at TIMESTAMPTZ",
                    "active BOOLEAN DEFAULT TRUE"):
            c.execute(f"ALTER TABLE agents ADD COLUMN IF NOT EXISTS {col}")
        c.execute("ALTER TABLE agent_config ADD COLUMN IF NOT EXISTS minutes INT DEFAULT 120")
        c.execute("INSERT INTO agent_config VALUES (1, 120) ON CONFLICT DO NOTHING")
        for t in TABLES.values():
            c.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS agent_id INT")
        c.execute("ALTER TABLE players ADD COLUMN IF NOT EXISTS agent_id INT")
        c.execute("SELECT pg_advisory_xact_lock(771122)")
        if legacy:   # waiting requests pointed at old agent numbers, so unassign them
            for t, waiting in (('deposits', 'pending'), ('withdrawals', 'pending'), ('inquiries', 'open')):
                c.execute(f"UPDATE {t} SET agent_id = NULL WHERE status = %s", (waiting,))
        c.execute("ALTER TABLE agents ADD COLUMN IF NOT EXISTS float_balance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (float_balance >= 0)")
        c.execute("ALTER TABLE agents ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,2) NOT NULL DEFAULT 0")
        c.execute("ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS payout_ref TEXT")
        c.execute("SELECT to_regclass('float_moves') IS NULL AS new")
        if c.fetchone()['new']:   # first run: mark old approvals so they are never charged, and reserve their refs
            c.execute("""CREATE TABLE float_moves (kind TEXT, item_id INT, agent_id INT, ref TEXT UNIQUE,
                PRIMARY KEY (kind, item_id))""")
            c.execute("""INSERT INTO float_moves (kind,item_id,ref)
                SELECT 'deposits', id, CASE WHEN row_number() OVER (PARTITION BY r ORDER BY id) = 1 THEN r END FROM
                (SELECT id, nullif(upper(regexp_replace(coalesce(tx_ref,''), '[[:space:]]', '', 'g')), '') AS r
                 FROM deposits WHERE status='approved') x""")
            c.execute("INSERT INTO float_moves (kind,item_id) SELECT 'withdrawals', id FROM withdrawals WHERE status='approved'")
        # Backfill players.agent_id from their latest approved deposit if not already set
        c.execute("""UPDATE players p SET agent_id = d.agent_id
            FROM (SELECT DISTINCT ON (user_id) user_id, agent_id FROM deposits
                  WHERE status='approved' AND agent_id IS NOT NULL ORDER BY user_id, id DESC) d
            WHERE p.user_id = d.user_id AND p.agent_id IS NULL""")
        for col in ("actor TEXT", "agent_id INT", "player_id BIGINT", "action TEXT", "amount NUMERIC(14,2)",
                    "old_balance NUMERIC(14,2)", "new_balance NUMERIC(14,2)", "ref TEXT",
                    "created_at TIMESTAMPTZ DEFAULT now()"):
            c.execute("CREATE TABLE IF NOT EXISTS audit_logs (id BIGSERIAL PRIMARY KEY)")
            c.execute(f"ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS {col}")
        c.execute(FLOAT_SQL)
        # Which agent's phone received an SMS, and which number each player was shown
        c.execute("ALTER TABLE unmatched_sms ADD COLUMN IF NOT EXISTS agent_id INT")
        c.execute("CREATE TABLE IF NOT EXISTS deposit_holds (user_id BIGINT PRIMARY KEY, agent_id INT, shown_at DOUBLE PRECISION)")

def distribute_game_commission(c, game_id, player_bets, total_pot, admin_cut):
    """Credit proportional commission to all agents whose players contributed to a finished game.

    Args:
        c: Active database cursor (RealDictCursor or standard psycopg2 cursor).
        game_id: Unique integer ID of the finished game.
        player_bets: Iterable of (user_id, bet_amount) tuples for real players in the game.
        total_pot: Total pot collected from all real players in the game.
        admin_cut: Actual house profit taken by admin from real players in the game.
    """
    if not player_bets or float(total_pot or 0) <= 0 or float(admin_cut or 0) <= 0:
        return

    # Prevent duplicate payouts if called more than once for the same game
    c.execute("SELECT 1 FROM float_moves WHERE kind = 'game_commission' AND item_id = %s", (int(game_id),))
    if c.fetchone():
        return
    c.execute("INSERT INTO float_moves (kind, item_id) VALUES ('game_commission', %s)", (int(game_id),))

    bets_by_user = {}
    for uid, amt in player_bets:
        if uid and float(amt or 0) > 0:
            bets_by_user[int(uid)] = bets_by_user.get(int(uid), 0.0) + float(amt)
    if not bets_by_user:
        return

    c.execute("""SELECT p.user_id, p.agent_id, a.commission_rate
        FROM players p JOIN agents a ON a.id = p.agent_id
        WHERE p.user_id = ANY(%s) AND p.agent_id IS NOT NULL AND a.commission_rate > 0""",
              (list(bets_by_user.keys()),))
    rows = c.fetchall()

    agent_pot = {}
    agent_rate = {}
    for r in rows:
        uid = r['user_id'] if isinstance(r, dict) else r[0]
        aid = r['agent_id'] if isinstance(r, dict) else r[1]
        rate = float(r['commission_rate'] if isinstance(r, dict) else r[2])
        agent_pot[aid] = agent_pot.get(aid, 0.0) + bets_by_user.get(uid, 0.0)
        agent_rate[aid] = rate

    c.execute("SELECT set_config('app.actor', 'game_engine', true)")
    for aid, pot_share in agent_pot.items():
        house_share = float(admin_cut) * (pot_share / float(total_pot))
        fee = round(house_share * (agent_rate[aid] / 100.0), 2)
        if fee > 0:
            c.execute("SELECT float_move(%s, %s::numeric, 'commission', NULL, %s)",
                      (aid, fee, f"GAME-{game_id}"))

def log(c, agent_id, action, ref=None, amount=None):
    c.execute("INSERT INTO agent_log (agent_id,action,ref_id,amount,created_at) VALUES (%s,%s,%s,%s,%s)",
              (agent_id, action, ref, amount, time.time()))

def on_duty(c, funded=False):
    c.execute("SELECT id, telebirr, mpesa, telebirr_name, mpesa_name FROM agents WHERE active AND (NOT %s OR float_balance > 0) ORDER BY id", (funded,))
    rows = c.fetchall()
    if not rows:
        return None
    c.execute("SELECT minutes FROM agent_config WHERE id = 1")
    return rows[int(time.time() // (c.fetchone()['minutes'] * 60)) % len(rows)]

HOLD_SECONDS = 2 * 60 * 60

def player_id():
    """Telegram id of the player asking, or None if it cannot be verified."""
    try:
        data = current_app.config['VERIFY_INIT'](request.headers.get('X-Telegram-Init-Data') or '', BOT_TOKEN)
        return int(json.loads(data['user'])['id'])
    except (TypeError, KeyError, ValueError):
        return None

@bp.route('/api/deposit_account')
def deposit_account():
    uid = player_id()
    with db() as c:
        a = None
        if uid:   # a player keeps the same number while they go and pay
            c.execute("""SELECT a.id, a.telebirr, a.mpesa, a.telebirr_name, a.mpesa_name
                FROM deposit_holds h JOIN agents a ON a.id = h.agent_id
                WHERE h.user_id=%s AND a.active AND h.shown_at > %s""", (uid, time.time() - HOLD_SECONDS))
            a = c.fetchone()
        if not a:
            a = on_duty(c, funded=True)
            if a and uid:
                c.execute("""INSERT INTO deposit_holds VALUES (%s, %s, %s) ON CONFLICT (user_id)
                    DO UPDATE SET agent_id=EXCLUDED.agent_id, shown_at=EXCLUDED.shown_at""", (uid, a['id'], time.time()))
    return jsonify({'agent_id': a['id'], 'telebirr': a['telebirr'], 'mpesa': a['mpesa'],
                    'telebirr_name': a['telebirr_name'], 'mpesa_name': a['mpesa_name']} if a else {})

@bp.after_app_request
def assign(response):
    """Give a new deposit / withdrawal / inquiry to an agent."""
    kind = request.path.replace('/api/', '')
    uid = g.get('telegram_user_id')
    if kind == 'deposit' and (request.get_json(silent=True) or {}).get('platform') not in ('telebirr', 'mpesa'):
        return response   # admin's own account: the admin approves it
    if request.method == 'POST' and kind in TABLES and uid and response.status_code == 200:
        with db() as c:
            a = on_duty(c)
            agent_id = a['id'] if a else None
            if kind == 'deposit':   # keep the agent whose number the player saw
                shown = (request.get_json(silent=True) or {}).get('agent_id')
                if isinstance(shown, int):
                    c.execute("SELECT 1 FROM agents WHERE id=%s AND active", (shown,))
                    if c.fetchone():
                        agent_id = shown
                # The phone that received the money wins over the number on screen
                c.execute("""SELECT s.agent_id FROM deposits d JOIN unmatched_sms s ON s.tx_ref = d.tx_ref
                    WHERE d.user_id=%s AND d.agent_id IS NULL AND s.agent_id IS NOT NULL
                    ORDER BY d.id DESC LIMIT 1""", (uid,))
                received = c.fetchone()
                if received:
                    agent_id = received['agent_id']
                c.execute("DELETE FROM deposit_holds WHERE user_id=%s", (uid,))
            c.execute("SAVEPOINT assign")
            try:
                c.execute(f"UPDATE {TABLES[kind]} SET agent_id=%s WHERE user_id=%s AND agent_id IS NULL", (agent_id, uid))
            except psycopg2.Error:
                c.execute("ROLLBACK TO SAVEPOINT assign")
                c.execute("INSERT INTO audit_logs (actor,agent_id,player_id,action) VALUES ('system',%s,%s,'UNFUNDED auto deposit')",
                          (agent_id, uid))
            import notify
            notify.agent(c, agent_id, kind, uid)
    return response

@bp.route('/agent')
def page():
    return render_template('agent.html')

@bp.route('/agent/api/login', methods=['POST'])
def login():
    d = request.get_json() or {}
    name, pw = d.get('username', '').strip().lower(), d.get('password', '')
    if name == 'admin' and ADMIN_PASSWORD and pw == ADMIN_PASSWORD:
        return jsonify(token=signer.dumps(0), admin=True)
    with db() as c:
        c.execute("SELECT * FROM agents WHERE username=%s AND active", (name,))
        a = c.fetchone()
        if a and check_password_hash(a['password_hash'], pw):
            log(c, a['id'], 'login')
            return jsonify(token=signer.dumps(a['id']), admin=False, must_change=a['password_changed_at'] is None)
    time.sleep(1)
    return jsonify(error='Wrong username or password'), 401

def who():
    """0 = admin, agent id, or None. Disabled agents lose access at once."""
    try:
        i = signer.loads(request.headers.get('X-Agent-Token', ''), max_age=43200)
    except BadData:
        return None
    if i:
        with db() as c:
            c.execute("SELECT password_changed_at FROM agents WHERE id=%s AND active", (i,))
            row = c.fetchone()
            # until the agent picks their own password, only the change form works
            if not row or (row['password_changed_at'] is None and request.path != '/agent/api/password'):
                return None
    return i

@bp.route('/agent/api/password', methods=['POST'])
def change_password():
    me = who()
    if not me:
        return jsonify(error='Please log in'), 401
    d = request.get_json() or {}
    old, new = d.get('old', ''), d.get('new', '')
    with db() as c:
        c.execute("SELECT password_hash FROM agents WHERE id=%s", (me,))
        if not check_password_hash(c.fetchone()['password_hash'], old):
            time.sleep(1)
            return jsonify(error='Current password is wrong'), 400
        if len(new) < 8 or new == old:
            return jsonify(error='New password needs 8+ characters and must differ from the current one'), 400
        c.execute("UPDATE agents SET password_hash=%s, password_changed_at=now() WHERE id=%s",
                  (generate_password_hash(new), me))
        log(c, me, 'password_change')
    return jsonify(success=True)

@bp.app_errorhandler(psycopg2.errors.RaiseException)
def float_error(e):
    return jsonify(error=e.diag.message_primary), 400

@bp.app_errorhandler(psycopg2.errors.UniqueViolation)
def duplicate_error(e):
    return jsonify(error='That reference number was already used'), 409

@bp.errorhandler(Exception)
def show_error(e):
    """Log server errors and tell a logged-in admin what failed."""
    if isinstance(e, HTTPException):
        return e
    if isinstance(e, psycopg2.errors.RaiseException):
        return float_error(e)
    if isinstance(e, psycopg2.errors.UniqueViolation):
        return duplicate_error(e)
    traceback.print_exc()
    try:
        admin = who() == 0
    except Exception:
        admin = False
    return jsonify(error=f'Server error: {type(e).__name__}: {e}' if admin else 'Server error'), 500

@bp.route('/agent/api/players')
def players():
    if who() is None:
        return jsonify(error='Please log in'), 401
    q = request.args.get('q', '').strip().lstrip('@')
    with db() as c:
        c.execute("""SELECT user_id, username, full_name FROM players
            WHERE user_id::text=%s OR lower(username)=lower(%s) LIMIT 5""", (q, q))
        return jsonify(c.fetchall())

@bp.route('/agent/api/data')
def data():
    me = who()
    if me is None:
        return jsonify(error='Please log in'), 401
    out = {}
    with db() as c:
        for kind, t in TABLES.items():
            status = 'open' if kind == 'inquiry' else 'pending'
            c.execute(f"""SELECT x.*, p.full_name, p.phone FROM {t} x LEFT JOIN players p USING (user_id)
                WHERE x.status=%s AND (%s=0 OR x.agent_id=%s) ORDER BY x.id LIMIT 100""", (status, me, me))
            out[kind] = c.fetchall()
        # Every deposit and withdrawal with its current status; pending ones are never cut off
        for kind in ('deposit', 'withdraw'):
            c.execute(f"""SELECT x.*, p.full_name, p.phone FROM {TABLES[kind]} x LEFT JOIN players p USING (user_id)
                WHERE (%s=0 OR x.agent_id=%s) ORDER BY (x.status='pending') DESC, x.id DESC LIMIT 200""", (me, me))
            out[kind + '_all'] = c.fetchall()
        if me:
            # Rows behind the balance boxes: today's deposits and payouts, and recent commission
            rows = """SELECT l.action, l.amount, l.new_balance, l.ref, l.created_at, p.full_name
                FROM audit_logs l LEFT JOIN players p ON p.user_id = l.player_id WHERE l.agent_id=%s """
            today = """AND (l.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date =
                (now() AT TIME ZONE 'Africa/Addis_Ababa')::date """
            out['detail'] = {}
            for key, action, extra in (('deposits', 'deposit_approved', today), ('payouts', 'withdrawal_paid', today),
                                       ('commission', 'commission', '')):
                c.execute(rows + extra + "AND l.action=%s ORDER BY l.id DESC LIMIT 200", (me, action))
                out['detail'][key] = c.fetchall()
            c.execute("""SELECT float_balance, commission_rate,
                password_changed_at < now() - interval '30 days' AS password_old FROM agents WHERE id=%s""", (me,))
            out['me'] = c.fetchone()
            c.execute("""SELECT coalesce(-sum(amount) FILTER (WHERE action='deposit_approved' AND today),0) AS deposits,
                coalesce(sum(amount) FILTER (WHERE action='withdrawal_paid' AND today),0) AS payouts,
                coalesce(sum(amount) FILTER (WHERE action='commission'),0) AS commission FROM
                (SELECT *, (created_at AT TIME ZONE 'Africa/Addis_Ababa')::date =
                 (now() AT TIME ZONE 'Africa/Addis_Ababa')::date AS today FROM audit_logs WHERE agent_id=%s) a""", (me,))
            out['me'].update(c.fetchone())
        c.execute("SELECT * FROM audit_logs WHERE %s=0 OR agent_id=%s ORDER BY id DESC LIMIT 100", (me, me))
        out['history'] = c.fetchall()
        if me == 0:
            c.execute("SELECT id, username, telebirr, mpesa, telebirr_name, mpesa_name, telegram_id, sms_key, active, float_balance, commission_rate FROM agents ORDER BY id")
            out['agents'] = c.fetchall()
            c.execute("SELECT minutes FROM agent_config WHERE id=1")
            out['minutes'] = c.fetchone()['minutes']
    return jsonify(out)

def commission_due(c, a):
    c.execute("""SELECT coalesce(sum(amount) FILTER (WHERE action='commission'),0)
        + coalesce(sum(amount) FILTER (WHERE action='commission_settled'),0) AS due FROM audit_logs WHERE agent_id=%s""", (a,))
    return c.fetchone()['due']

@bp.route('/agent/api/agent/<int:a>')
def agent_detail(a):
    if who() != 0:
        return jsonify(error='Admin only'), 401
    today = "(l.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (now() AT TIME ZONE 'Africa/Addis_Ababa')::date"
    with db() as c:
        c.execute(f"""SELECT l.action, l.amount, l.new_balance, l.ref, l.created_at, p.full_name, {today} AS today
            FROM audit_logs l LEFT JOIN players p ON p.user_id = l.player_id WHERE l.agent_id=%s ORDER BY l.id DESC LIMIT 100""", (a,))
        ledger = c.fetchall()
        c.execute(f"""SELECT coalesce(sum(abs(amount)),0) AS v FROM audit_logs l WHERE agent_id=%s
            AND action IN ('deposit_approved','withdrawal_paid') AND {today}""", (a,))
        volume = c.fetchone()['v']
        c.execute("""SELECT avg(l.created_at - x.created_at) AS s FROM agent_log l JOIN
            (SELECT 'approve deposit' AS action, id, created_at FROM deposits UNION ALL
             SELECT 'approve withdraw', id, created_at FROM withdrawals) x
            ON x.action = l.action AND x.id = l.ref_id
            WHERE l.agent_id=%s AND l.created_at IS NOT NULL""", (a,))
        speed = c.fetchone()['s']
        return jsonify(ledger=ledger, volume=volume, due=commission_due(c, a), speed=float(speed) if speed else None)

@bp.route('/agent/api/act', methods=['POST'])
def act():
    me = who()
    d = request.get_json() or {}
    kind, verb = d.get('kind'), d.get('verb')
    if me is None or kind not in TABLES:
        return jsonify(error='Not allowed'), 401
    with db() as c:
        c.execute("SELECT set_config('app.actor', %s, true)", ('admin' if me == 0 else f'agent {me}',))
        # FOR UPDATE: a second click waits, then sees the item is already handled
        c.execute(f"SELECT * FROM {TABLES[kind]} WHERE id=%s AND (%s=0 OR agent_id=%s) FOR UPDATE", (d.get('id'), me, me))
        row = c.fetchone()
        if not row or row['status'] not in ('pending', 'open'):
            return jsonify(error='Already handled, or not yours'), 400
        amount = row.get('amount')
        if kind == 'inquiry':
            text = str(d.get('value') or '').strip()
            if not text:
                return jsonify(error='Write a reply'), 400
            r = requests.post(f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage", timeout=5,
                              json={'chat_id': row['user_id'], 'text': f"Reply from Trust Bingo support:\n\n{text}"})
            if not r.ok:
                return jsonify(error='Telegram could not deliver the reply'), 400
            c.execute("UPDATE inquiries SET status='resolved', admin_reply=%s WHERE id=%s", (text, row['id']))
        elif verb == 'approve' and kind == 'deposit':
            c.execute("SELECT id, amount FROM unmatched_sms WHERE tx_ref=%s AND matched=FALSE FOR UPDATE", (row['tx_ref'],))
            sms = c.fetchone()
            try:
                amount = float(sms['amount'] if sms else d.get('value'))
            except (TypeError, ValueError):
                return jsonify(error='Enter the amount you received'), 400
            if not 0 < amount < 1_000_000:
                return jsonify(error='Invalid amount'), 400
            if sms:
                c.execute("UPDATE unmatched_sms SET matched=TRUE WHERE id=%s", (sms['id'],))
            c.execute("SELECT value FROM settings WHERE key='deposit_bonus_percent'")
            s = c.fetchone()
            bonus = amount * float(s['value'] if s else 0) / 100
            c.execute("UPDATE deposits SET status='approved', amount=%s WHERE id=%s", (amount, row['id']))
            c.execute("UPDATE players SET balance=balance+%s, bonus_balance=bonus_balance+%s WHERE user_id=%s", (amount, bonus, row['user_id']))
            if bonus:
                c.execute("UPDATE players SET bonus_credited_at=EXTRACT(EPOCH FROM NOW()) WHERE user_id=%s", (row['user_id'],))
        elif verb == 'approve' and kind == 'withdraw':
            text = str(d.get('value') or '')
            if ' ' in text and ('transferred' in text.lower() or 'sent' in text.lower()):
                import payouts, notify
                d['value'] = payouts.record(text, me, auto=False)
                if not d['value']:
                    return jsonify(error='Paste the complete SMS'), 400
                notify.admins(f"⚠️ Agent {me} pasted an SMS by hand. Check receipt {d['value']}")
            ref = ''.join(str(d.get('value') or '').split()).upper()
            if len(ref) < 6:
                return jsonify(error='Enter the payout receipt number'), 400
            import payouts
            problem = payouts.verify(c, ref, row, me) if me != 0 else None
            if problem:
                return jsonify(error=problem), 400
            c.execute("UPDATE withdrawals SET status='approved', payout_ref=%s WHERE id=%s", (ref, row['id']))
        elif verb in ('approve', 'reject'):
            c.execute(f"UPDATE {TABLES[kind]} SET status=%s WHERE id=%s", (verb + ('d' if verb == 'approve' else 'ed'), row['id']))
            if kind == 'withdraw' and verb == 'reject':
                c.execute("UPDATE players SET balance=balance+%s WHERE user_id=%s", (amount, row['user_id']))
        else:
            return jsonify(error='Unknown action'), 400
        log(c, me, f"{verb} {kind}", row['id'], amount)
    return jsonify(ok=True)

@bp.route('/agent/api/admin', methods=['POST'])
def admin():
    if who() != 0:
        return jsonify(error='Admin only'), 401
    d = request.get_json() or {}
    with db() as c:
        if d.get('op') == 'save':
            name, pw = d.get('username', '').strip().lower(), d.get('password', '')
            c.execute("SELECT password_hash FROM agents WHERE username=%s", (name,))
            old = c.fetchone()
            if not name or name == 'admin' or ((pw or not old) and len(pw) < 8) or not (d.get('telebirr') or d.get('mpesa')):
                return jsonify(error='Need a username, an 8+ character password and a payment number'), 400
            tg = str(d.get('telegram_id') or '').strip()
            if tg and not (tg.isascii() and tg.isdigit() and len(tg) <= 15):
                return jsonify(error='Telegram ID must be numbers only'), 400
            names = {p: str(d.get(p + '_name') or '').strip() for p in ('telebirr', 'mpesa')}
            if any(d.get(p) and not names[p] for p in names):
                return jsonify(error='Enter the account holder name for each payment number'), 400
            c.execute("""INSERT INTO agents (username,password_hash,telebirr,mpesa) VALUES (%s,%s,%s,%s)
                ON CONFLICT (username) DO UPDATE SET password_hash=EXCLUDED.password_hash,
                telebirr=EXCLUDED.telebirr, mpesa=EXCLUDED.mpesa""",
                      (name, generate_password_hash(pw) if pw else old['password_hash'], d.get('telebirr', ''), d.get('mpesa', '')))
            c.execute("UPDATE agents SET telebirr_name=%s, mpesa_name=%s WHERE username=%s",
                      (names['telebirr'], names['mpesa'], name))
            if 'telegram_id' in d:
                c.execute("UPDATE agents SET telegram_id=%s WHERE username=%s", (tg or None, name))
            if pw:   # a password set by the admin is temporary
                c.execute("UPDATE agents SET password_changed_at=NULL WHERE username=%s", (name,))
        elif d.get('op') == 'toggle':
            c.execute("UPDATE agents SET active = NOT active WHERE id=%s RETURNING active", (d['id'],))
            state = 'agent_activated' if c.fetchone()['active'] else 'agent_suspended'
            c.execute("INSERT INTO audit_logs (actor,agent_id,action) VALUES ('admin',%s,%s)", (d['id'], state))
        elif d.get('op') == 'rate':
            rate = float(d.get('rate') or 0)
            if not 0 <= rate <= 100:
                return jsonify(error='Commission must be 0 to 100'), 400
            c.execute("UPDATE agents SET commission_rate=%s WHERE id=%s", (rate, d['id']))
            c.execute("INSERT INTO audit_logs (actor,agent_id,action,ref) VALUES ('admin',%s,'commission_set',%s)", (d['id'], str(rate)))
        elif d.get('op') == 'float':
            amt, ref = round(float(d.get('amount') or 0), 2), ''.join(str(d.get('ref') or '').split()).upper()
            if not 0 < abs(amt) <= 1_000_000 or len(ref) < 6:
                return jsonify(error='Enter an amount and a payment reference (6+ characters)'), 400
            c.execute("SELECT set_config('app.actor', 'admin', true)")
            c.execute("""INSERT INTO float_moves (kind,item_id,agent_id,ref) VALUES ('topup',
                (SELECT coalesce(max(item_id),0)+1 FROM float_moves WHERE kind='topup'),%s,%s)""", (d['id'], ref))
            c.execute("SELECT float_move(%s, %s::numeric, %s, NULL, %s)",
                      (d['id'], amt, 'float_topup' if amt > 0 else 'float_deduct', ref))
        elif d.get('op') == 'settle':
            ref = ''.join(str(d.get('ref') or '').split()).upper()
            c.execute("SELECT 1 FROM agents WHERE id=%s FOR UPDATE", (d['id'],))
            due = commission_due(c, d['id'])
            if due <= 0 or len(ref) < 6:
                return jsonify(error='Nothing to settle' if due <= 0 else 'Enter a payment reference (6+ characters)'), 400
            c.execute("SELECT set_config('app.actor', 'admin', true)")
            c.execute("""INSERT INTO float_moves (kind,item_id,agent_id,ref) VALUES ('settle',
                (SELECT coalesce(max(item_id),0)+1 FROM float_moves WHERE kind='settle'),%s,%s)""", (d['id'], ref))
            c.execute("SELECT float_move(%s, %s::numeric, 'commission_settled', NULL, %s)", (d['id'], -due, ref))
        elif d.get('op') == 'minutes':
            c.execute("UPDATE agent_config SET minutes=%s WHERE id=1", (max(1, int(d['minutes'])),))
        elif d.get('op') == 'move' and d.get('kind') in TABLES:
            c.execute(f"UPDATE {TABLES[d['kind']]} SET agent_id=%s WHERE id=%s", (int(d['agent']), d['id']))
    return jsonify(ok=True)

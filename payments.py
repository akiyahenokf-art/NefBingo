import re, time, requests
from flask import request, jsonify, g
from psycopg2.extras import RealDictCursor
from config import BOT_TOKEN, WEB_APP_URL
from database import create_referral_code_for_user

def setup(app, get_db, put_db, admin_auth, player_auth):
    def q(sql, args=(), fetch=True):
        conn = get_db()
        try:
            cur = conn.cursor(cursor_factory=RealDictCursor)
            cur.execute(sql, args)
            rows = cur.fetchall() if fetch else None
            conn.commit()
            return rows
        except Exception:
            conn.rollback()
            raise
        finally:
            put_db(conn)

    q("""CREATE TABLE IF NOT EXISTS pay_methods (key TEXT PRIMARY KEY, name TEXT,
         logo TEXT DEFAULT '', number TEXT DEFAULT '', account TEXT DEFAULT '',
         active BOOLEAN DEFAULT TRUE)""", fetch=False)
    q("""INSERT INTO pay_methods (key,name) VALUES ('telebirr','Telebirr'),('mpesa','M-Pesa')
         ON CONFLICT DO NOTHING""", fetch=False)

    @app.route('/api/pay_methods')
    def pay_methods():
        return jsonify(q("SELECT * FROM pay_methods WHERE active ORDER BY key"))

    @app.route('/admin/api/pay_methods', methods=['GET', 'POST'])
    def admin_pay_methods():
        if not admin_auth(request):
            return jsonify({'error': 'Unauthorized'}), 401
        if request.method == 'GET':
            return jsonify({'methods': q("SELECT * FROM pay_methods ORDER BY key")})
        d = request.get_json(silent=True) or {}
        name = str(d.get('name', '')).strip()[:30]
        logo = str(d.get('logo', ''))
        if not name or len(logo) > 200000 or (logo and not logo.startswith('data:image/')):
            return jsonify({'error': 'Name required; logo must be a small image'}), 400
        key = d.get('key') or re.sub(r'[^a-z0-9]', '', name.lower()) or f'm{int(time.time())}'
        q("""INSERT INTO pay_methods VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (key) DO UPDATE SET
             name=EXCLUDED.name, number=EXCLUDED.number, account=EXCLUDED.account,
             active=EXCLUDED.active, logo=COALESCE(NULLIF(EXCLUDED.logo,''), pay_methods.logo)""",
          (key, name, logo, str(d.get('number', '')).strip(), str(d.get('account', '')).strip(),
           bool(d.get('active', True))), fetch=False)
        return jsonify({'success': True})

    @app.route('/api/share_invite', methods=['POST'])
    @player_auth
    def share_invite():
        uid = g.telegram_user_id
        rows = q("SELECT code FROM referral_codes WHERE user_id=%s", (uid,))
        if not rows:
            create_referral_code_for_user(uid)
            rows = q("SELECT code FROM referral_codes WHERE user_id=%s", (uid,))
        if not rows:
            return jsonify({'error': 'Register first'}), 400
        code = rows[0]['code']
        image = WEB_APP_URL.rstrip('/') + '/static/logo.jpg'
        r = requests.post(f"https://api.telegram.org/bot{BOT_TOKEN}/savePreparedInlineMessage", json={
            'user_id': uid, 'allow_user_chats': True, 'allow_group_chats': True,
            'result': {'type': 'photo', 'id': code, 'photo_url': image, 'thumbnail_url': image,
                       'caption': 'TrustBingo ላይ ይቀላቀሉኝ!\nJoin me on TrustBingo!',
                       'reply_markup': {'inline_keyboard': [[{'text': '▶ Play TrustBingo',
                           'url': f'https://t.me/Nefbingo_bot?start={code}'}]]}}}, timeout=10).json()
        if not r.get('ok'):
            print(f"share_invite failed: {r}", flush=True)
            return jsonify({'error': 'Sharing is unavailable'}), 502
        return jsonify({'id': r['result']['id']})

import re, time
from flask import request, jsonify
from agents import db

with db() as c:
    c.execute("""CREATE TABLE IF NOT EXISTS payout_sms (tx_ref TEXT PRIMARY KEY, amount DOUBLE PRECISION,
                 phone TEXT, agent_id INTEGER, raw_sms TEXT, created_at DOUBLE PRECISION)""")
    c.execute("CREATE TABLE IF NOT EXISTS sms_senders (sender TEXT PRIMARY KEY)")

def allowed_senders():
    with db() as c:
        c.execute("SELECT sender FROM sms_senders")
        return {'127', 'MPESA', 'M-PESA'} | {r['sender'] for r in c.fetchall()}

def phone_ok(shown, account_no):
    wanted = re.sub(r'\D', '', account_no or '')[-9:]
    shown = re.sub(r'^(\+?251|0)', '', shown)
    return len(wanted) == 9 and all(s == '*' or s == w for s, w in zip(shown, wanted))

def record(text, agent_id, auto=True):
    """Store an outgoing-transfer SMS. Returns its reference, or None if not understood."""
    if not re.search(r'transferred|sent', text, re.I):
        return None
    amount = (re.search(r'(?:transferred|sent)\s+(?:ETB|Birr)?\s*([\d,]+(?:\.\d+)?)', text, re.I)
              or re.search(r'([\d,]+\.\d\d)\s*(?:ETB|Birr)?\s*(?:has been\s+)?(?:sent|transferred)', text, re.I))
    phone = re.search(r'(?<![\d*])(?:\+?251|0)[79][\d*]{8}(?![\d*])', text)
    ref = (re.search(r'transaction number\s*(?:is)?\s*([A-Z0-9]+)', text, re.I)
           or re.search(r'\b((?=[A-Z0-9]*\d)[A-Z][A-Z0-9]{7,11})\b', text))
    if not (amount and phone and ref):
        print(f"Payout SMS not understood: {text[:200]!r}", flush=True)
        return None
    tx, paid, number = ref.group(1).upper(), float(amount.group(1).replace(',', '')), phone.group(0)
    with db() as c:
        c.execute("INSERT INTO payout_sms VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                  (tx, paid, number, agent_id, text, time.time()))
        new = c.rowcount == 1
    if new and auto:
        try:
            auto_approve(tx, paid, number, agent_id)
        except Exception as e:
            print(f"Auto-approve failed for {tx}: {e}", flush=True)
    return tx

def auto_approve(tx, paid, number, agent_id):
    with db() as c:
        c.execute("SELECT set_config('app.actor', %s, true)", (f'agent {agent_id}' if agent_id else 'admin',))
        c.execute("""SELECT id, amount, account_no FROM withdrawals WHERE status='pending'
                     AND agent_id IS NOT DISTINCT FROM %s FOR UPDATE""", (agent_id,))
        found = [w for w in c.fetchall()
                 if abs(float(w['amount']) - paid) <= 0.01 and phone_ok(number, w['account_no'])]
        if len(found) != 1:
            print(f"Payout {tx}: {len(found)} matching withdrawals, left for manual check", flush=True)
            return
        c.execute("UPDATE withdrawals SET status='approved', payout_ref=%s WHERE id=%s", (tx, found[0]['id']))

def verify(c, ref, row, agent):
    c.execute("SELECT * FROM payout_sms WHERE tx_ref=%s", (ref,))
    sms = c.fetchone()
    if not sms or sms['agent_id'] not in (None, agent):
        return 'No transfer SMS with this reference from your phone yet. Wait, or paste the whole SMS.'
    if abs(sms['amount'] - float(row['amount'])) > 0.01:
        return f"SMS amount {sms['amount']} does not match the request"
    if not phone_ok(sms['phone'], row['account_no']):
        return 'Money was sent to a different phone number'

def setup(app, admin_auth):
    @app.route('/admin/api/sms_sender', methods=['POST'])
    def sms_sender():
        if not admin_auth(request):
            return jsonify({'error': 'Unauthorized'}), 401
        s = str((request.get_json(silent=True) or {}).get('sender', '')).strip().upper()[:20]
        if s:
            with db() as c:
                c.execute("INSERT INTO sms_senders VALUES (%s) ON CONFLICT DO NOTHING", (s,))
        return jsonify({'senders': sorted(allowed_senders())})

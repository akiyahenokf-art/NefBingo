import threading, requests
from agents import db
from config import BOT_TOKEN, ADMIN_IDS, WEB_APP_URL

with db() as c:
    c.execute("ALTER TABLE agents ADD COLUMN IF NOT EXISTS telegram_id BIGINT")

def send(chat_id, text):
    threading.Thread(target=requests.post, daemon=True,
                     args=(f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",),
                     kwargs={'json': {'chat_id': chat_id, 'text': text}, 'timeout': 5}).start()

def admins(text):
    for a in ADMIN_IDS:
        send(a, text)

def link(chat_id, text):
    if not text.startswith('/agent '):
        return False
    with db() as c:
        c.execute("UPDATE agents SET telegram_id=%s WHERE sms_key=%s AND active", (chat_id, text[7:].strip()))
        ok = c.rowcount == 1
    send(chat_id, 'Connected. You will get request alerts here.' if ok else 'Wrong key.')
    return True

def agent(c, agent_id, kind, user_id):
    table = {'deposit': 'deposits', 'withdraw': 'withdrawals'}.get(kind)
    if not table or not agent_id:
        return
    c.execute("SELECT telegram_id FROM agents WHERE id=%s", (agent_id,))
    a = c.fetchone()
    c.execute(f"SELECT * FROM {table} WHERE user_id=%s AND status='pending' ORDER BY id DESC LIMIT 1", (user_id,))
    r = c.fetchone()
    if a and a['telegram_id'] and r:
        detail = f"Send to: {r['account_no']}" if kind == 'withdraw' else f"Reference: {r['tx_ref']}"
        send(a['telegram_id'], f"🔔 New {kind} request\nAmount: {r['amount']} ETB\n{detail}\n{WEB_APP_URL.rstrip('/')}/agent")

#!/usr/bin/env python3
import os
import sys
import time
import json
import random
import psycopg2
from psycopg2.extras import RealDictCursor
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from database import get_db, put_db, add_bots_to_game
from game.bingo_logic import generate_card, draw_ball, check_bingo
from config import GAME_START_DELAY_SECONDS, BALL_DRAW_INTERVAL_SECONDS, MAX_BOTS
from agents import distribute_game_commission

# ---------- Helper functions ----------
def get_setting_value(key, default=None):
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        cur.execute("SELECT value FROM settings WHERE key = %s", (key,))
        row = cur.fetchone()
        return row['value'] if row else default
    finally:
        cur.close()
        put_db(conn)

def add_bots_to_waiting_game(game_id, stake, remaining):
    """Trickle bots into a waiting game in random-sized batches at randomized
       intervals (reads bot_batch_size / bot_random_jitter from settings,
       same as the admin panel controls)."""
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Allow a per-stake override (e.g. bot_number_to_add_50 for the
        # 50 ETB stake); falls back to the global setting if not set.
        stake_int = int(stake)
        max_bots_raw = get_setting_value(f'bot_number_to_add_{stake_int}', None)
        if not str(max_bots_raw or '').strip():
            max_bots_raw = get_setting_value('bot_number_to_add', '1')
        max_bots = min(MAX_BOTS, int(max_bots_raw))
        base_interval = float(get_setting_value('bot_addition_interval_seconds', '2'))
        try:
            batch_size = int(get_setting_value('bot_batch_size', '3'))
        except (TypeError, ValueError):
            batch_size = 3
        try:
            jitter_factor = float(get_setting_value('bot_random_jitter', '0.5'))
        except (TypeError, ValueError):
            jitter_factor = 0.5

        cur.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM game_cards WHERE game_id = %s AND user_id < 0", (game_id,))
        bot_count = cur.fetchone()['cnt']
        if bot_count >= max_bots:
            return  # reached the configured cap

        cur.execute("SELECT MAX(created_at) AS last FROM game_cards WHERE game_id = %s AND user_id < 0", (game_id,))
        last = cur.fetchone()['last']
        # In the last seconds of the countdown, stop waiting between batches
        if last is not None and remaining > 6:
            if isinstance(last, str):
                last = float(last)
            jitter = random.uniform(-jitter_factor, jitter_factor) * base_interval
            actual_interval = max(0.3, base_interval + jitter)
            if (time.time() - last) < actual_interval:
                return  # not time for the next bot yet

        missing = max_bots - bot_count
        # Speed up when the batch size is too small to reach the target in time
        batches_left = max(1, int((remaining - 6) / max(1.5, base_interval * (1 + jitter_factor))))
        needed = -(-missing // batches_left)
        to_add = min(missing, max(needed, random.randint(1, max(1, batch_size))))
        if remaining <= 6:
            to_add = missing
        add_bots_to_game(game_id, stake, to_add)
    except Exception as e:
        print(f"Error adding bots: {e}")
    finally:
        cur.close()
        put_db(conn)

# ---------- Game progression (no interval anywhere) ----------
def process_waiting_games():
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Get all waiting games – no interval, use countdown_started_at
        cur.execute("""
            SELECT id, stake, countdown_started_at
            FROM games
            WHERE status = 'waiting' AND cancelled = '0'
        """)
        games = cur.fetchall()
        now = time.time()
        bot_enabled = int(get_setting_value('bot_enabled', '1')) == 1

        for game in games:
            game_id = game['id']
            stake = game['stake']
            countdown_started = game['countdown_started_at']
            if isinstance(countdown_started, str):
                countdown_started = float(countdown_started)
            elapsed = now - countdown_started
            remaining = max(0, GAME_START_DELAY_SECONDS - elapsed)

            if bot_enabled and remaining > 0:
                add_bots_to_waiting_game(game_id, stake, remaining)

            if remaining <= 0:
                # Count real players (user_id > 0)
                cur.execute("SELECT COUNT(DISTINCT user_id) as cnt FROM game_cards WHERE game_id = %s AND user_id > 0", (game_id,))
                real_count = cur.fetchone()['cnt']
                if real_count >= 1:
                    cur.execute("UPDATE games SET status = 'running', last_draw_time = %s WHERE id = %s", (now, game_id))
                    conn.commit()
                    print(f"Game {game_id} started with {real_count} real players.")
                else:
                    # Cancel and refund all participants
                    cur.execute("""
                        UPDATE players p SET balance = p.balance + %s * c.cards
                        FROM (SELECT user_id, COUNT(*) AS cards FROM game_cards
                              WHERE game_id = %s GROUP BY user_id) c
                        WHERE p.user_id = c.user_id
                    """, (stake, game_id))
                    cur.execute("UPDATE games SET status = 'finished', cancelled = '1', finished_at = %s WHERE id = %s", (now, game_id))
                    conn.commit()
                    print(f"Game {game_id} cancelled (real players: {real_count})")
    except Exception as e:
        print(f"Error in process_waiting_games: {e}")
        conn.rollback()
    finally:
        cur.close()
        put_db(conn)

def draw_ball_for_running_game(game_id, max_balls=75):
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        cur.execute("SELECT drawn_balls, prize_pool, stake FROM games WHERE id = %s AND status = 'running'", (game_id,))
        game = cur.fetchone()
        if not game:
            return
        drawn = json.loads(game['drawn_balls'] or '[]')
        if len(drawn) >= max_balls:
            cur.execute("UPDATE games SET status = 'finished', finished_at = %s WHERE id = %s", (time.time(), game_id))
            cur.execute("SELECT DISTINCT user_id FROM game_cards WHERE game_id = %s AND user_id > 0", (game_id,))
            no_winner_participants = [r['user_id'] for r in cur.fetchall()]
            if no_winner_participants:
                cur.execute("UPDATE players SET games_played = games_played + 1 WHERE user_id = ANY(%s)", (no_winner_participants,))
            conn.commit()
            return
        new_ball = draw_ball(set(drawn))
        if not new_ball:
            return
        drawn.append(new_ball)
        cur.execute("UPDATE games SET drawn_balls = %s, last_draw_time = %s WHERE id = %s",
                    (json.dumps(drawn), time.time(), game_id))
        conn.commit()

        # Check winners
        cur.execute("SELECT user_id, card_data, card_number FROM game_cards WHERE game_id = %s", (game_id,))
        cards = cur.fetchall()
        winners = []
        drawn_set = set(drawn)
        for card in cards:
            card_data = card['card_data']
            if isinstance(card_data, str):
                card_data = json.loads(card_data)
            if check_bingo(card_data, drawn_set):
                winners.append(card['card_number'])
        if winners:
            owner_cut = float(get_setting_value('owner_cut_percent', '20'))
            total_prize = float(game['prize_pool'] or 0)
            stake = float(game['stake'] or 0)
            winners_prize = total_prize * (100 - owner_cut) / 100
            prize_per_winner = winners_prize / len(winners)
            for card_num in winners:
                cur.execute("SELECT user_id FROM game_cards WHERE game_id = %s AND card_number = %s", (game_id, card_num))
                winner = cur.fetchone()
                if winner:
                    cur.execute("UPDATE players SET balance = balance + %s, wins = wins + 1, total_won = total_won + %s WHERE user_id = %s",
                                (prize_per_winner, prize_per_winner, winner['user_id']))

                    commission_percent = float(get_setting_value('referral_commission_percent', '0'))
                    if commission_percent > 0:
                        cur.execute("SELECT referred_by FROM players WHERE user_id = %s", (winner['user_id'],))
                        referrer = cur.fetchone()
                        if referrer and referrer['referred_by']:
                            referrer_id = referrer['referred_by']
                            commission = (prize_per_winner * commission_percent) / 100.0
                            if commission > 0:
                                cur.execute("UPDATE players SET bonus_balance = bonus_balance + %s WHERE user_id = %s", (commission, referrer_id))
                                cur.execute(
                                    "INSERT INTO referral_earnings (referrer_id, referred_id, earning_type, amount, created_at) VALUES (%s, %s, %s, %s, %s)",
                                    (referrer_id, winner['user_id'], 'commission', commission, time.time())
                                )
                                print(f"Commission {commission} ETB awarded (bonus_balance) to referrer {referrer_id} for winner {winner['user_id']}")

            # Calculate real player bets and admin's actual house cut from real players
            real_player_bets = {}
            for c in cards:
                uid = c['user_id']
                if uid and uid > 0:
                    real_player_bets[uid] = real_player_bets.get(uid, 0.0) + stake
            real_pot = sum(real_player_bets.values())
            admin_real_cut = real_pot * (owner_cut / 100.0)
            # Commission is earned only when a real player wins, never on a bot's win
            real_winner = any(c['user_id'] and c['user_id'] > 0 and c['card_number'] in winners for c in cards)
            if real_winner and real_pot > 0 and admin_real_cut > 0:
                distribute_game_commission(cur, game_id, list(real_player_bets.items()), real_pot, admin_real_cut)

            participant_ids = list(real_player_bets.keys())
            cur.execute("UPDATE games SET status = 'finished', finished_at = %s, winner_card_numbers = %s, owner_cut_percent = %s WHERE id = %s",
                        (time.time(), json.dumps(winners), owner_cut, game_id))
            if participant_ids:
                cur.execute("UPDATE players SET games_played = games_played + 1 WHERE user_id = ANY(%s)", (participant_ids,))
            conn.commit()
            print(f"Game {game_id} finished. Winners: {winners}")
    except Exception as e:
        print(f"Error in draw_ball_for_running_game {game_id}: {e}")
        conn.rollback()
    finally:
        cur.close()
        put_db(conn)

def process_running_games():
    conn = get_db()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        cur.execute("SELECT id, last_draw_time FROM games WHERE status = 'running'")
        games = cur.fetchall()
        now = time.time()
        for game in games:
            last_draw = game['last_draw_time']
            if isinstance(last_draw, str):
                last_draw = float(last_draw)
            if last_draw is None or (now - last_draw) >= BALL_DRAW_INTERVAL_SECONDS:
                draw_ball_for_running_game(game['id'])
    except Exception as e:
        print(f"Error in process_running_games: {e}")
    finally:
        cur.close()
        put_db(conn)

def pause_games():
    """Maintenance: no draws, and waiting rounds get a fresh countdown afterwards."""
    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("UPDATE games SET countdown_started_at = %s WHERE status = 'waiting'", (time.time(),))
        conn.commit()
    finally:
        cur.close()
        put_db(conn)

def game_loop():
    print("Game loop started in worker.")
    while True:
        try:
            if get_setting_value('maintenance_mode', '0') == '1':
                pause_games()
            else:
                process_waiting_games()
                process_running_games()
        except Exception as e:
            print(f"Game loop error: {e}")
        time.sleep(1)

if __name__ == '__main__':
    game_loop()

// Telegram WebApp init
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();   // tells Telegram the app is loaded — without this, initDataUnsafe (start_param, etc.) can be missing/unreliable
  tg.expand();  // open at full height instead of the collapsed default
}

// Global state
let state = {
  user: null,
  balance: 0,
  gameId: null,
  stake: 0,
  myCards: [],
  lang: 'am',
  games_played: 0,
  wins: 0,
  total_won: 0,
  myCardData: [],
  takenCards: [],
  allowedStakes: [10, 20, 50, 100]
};

// Refresh function (soft refresh - re-fetch data without reloading page)
function refreshPage() {
  if (state.user) {
    loadUser();
    loadLeaderboard();
    loadRecentGames();
    loadLatestNotification();
  }
}

let pendingCardActions = new Set();
let pollInterval = null;
let countdownPollInterval = null;
let countdownLocalTickInterval = null;
// Guards so only ONE request is ever in flight per poller (prevents overlapping,
// out-of-order responses on slow connections). lastCountdownShown keeps the
// countdown from ever ticking upward within a single waiting period.
let countdownBusy = false;
let gameBusy = false;
let lastCountdownShown = Infinity;

// ---------- Translations (EN and AM) ----------
const LANG = {
  en: {
    'balance': 'Your Balance', 'deposit': 'Deposit', 'withdraw': 'Withdraw',
    'games': 'Games', 'wins': 'Wins', 'won': 'Won ETB',
    'playNow': '🎮 PLAY NOW', 'selectStake': 'Select Stake',
    'gameStartsIn': 'Game starts in', 'yourCards': 'Your cards',
    'prizePool': 'Prize Pool', 'players': 'Players', 'stake': 'Stake',
    'called': 'Called', 'recent': 'Recent', 'confirmCard': 'Confirm Card', 'tapToChoose': 'Tap a card to choose', 'bingo': 'BINGO!',
    'nextGame': 'Next game', 'seconds': 'seconds', 'back': 'Back',
    'insufficient': 'Insufficient balance',
    'maxCards': 'Max 4 cards per game', 'depositSuccess': '✅ {amount} ETB credited!',
    'depositPending': '⏳ Deposit submitted for admin review.',
    'withdrawSuccess': 'Withdrawal request submitted.', 'inquirySuccess': 'Inquiry sent.',
    'gameCancelled': 'The game has started, please rejoin the game.',
    'howToPlay': 'How to Play', 'help': 'Help', 'faq': 'FAQ',
    'sendInquiry': 'Send Inquiry', 'subject': 'Subject', 'message': 'Message',
    'amount': 'Amount', 'accountNumber': 'Account Number', 'platform': 'Platform',
    'transactionRef': 'Reference', 'your_referral_link': '🔗 Your Referral Link',
    'copy_link': '📋 Copy Link',
    'referral_bonus_text': '✨ Share this link with friends. When they register, you get <strong>{bonus} ETB</strong> instantly!',
    'referral_commission_text': '🎁 Plus, you earn <strong>{percent}% of the prize pool</strong> every time they win a game.',
    'copy_success': 'Link copied!', 'copy_fail': 'Failed to copy', 'leave_game': 'Leave Game', 'sound_lbl': 'Sound', 'name_hint': 'Check this name before you send',
    'bonusLockedText': 'bonus (locked until first deposit)',
    'playBonusBanner': 'You have {amount} ETB bonus for playing with us!',
    'playBonusDefault': '🎁 Bonus for playing with us!',
    'bonusClaimed': '✅ {amount} ETB bonus claimed!',
    'claimFailed': 'Failed to claim',
    // navbar
    'nav_home': 'Home', 'nav_play': 'Play', 'nav_deposit': 'Deposit', 'nav_how': 'How To', 'nav_help': 'Help',
    'home': 'Home',
    // home screen
    'announcement': '📢 Announcement', 'topPlayers': '🏆 Top 5 Players',
    'recentGames': 'Recent Games (last 3)', 'noGames': 'No games yet',
    'noPlayers': 'No players yet', 'loading': 'Loading...',
    // select / game
    'sec': 'sec', 'cardLegend': '🟡 Yours  🔴 Taken  ⬜ Available',
    'waitingPlayers': 'Waiting for players…',
    'gameInProgress': '🎲 A game is in progress. You are watching the current round.',
    // deposit
    'selectPlatform': 'Select Platform',
    'depositSendInstr': 'Send a minimum of 50 ETB to the number below',
    'sendExactly': 'Send exactly', 'number': 'Number', 'uploadProof': 'Upload Proof',
    'submit': 'Submit', 'balanceUpdated': '✅ Balance updated',
    // withdraw
    'availableBalance': 'Available Balance', 'requestWithdrawal': 'Request Withdrawal',
    // help / inquiry
    'send': 'Send', 'messageAdmin': 'Message the admin directly', 'gameRules': 'Game rules',
    // winner
    'winnerSub': 'We have a Bingo! 🎉', 'roundComplete': 'Round complete!', 'nextRound': 'Next round starting in', 'returnLobby': 'Return to Lobby', 'won': 'Won', 'totalPool': 'Total Prize Pool', 'splitEqually': 'Split equally', 'credited': 'Credited to wallet', 'lastCalled': 'Last number called', 'noWinner': 'No winner this round',
    'noCards': 'No cards selected', 'cardUnavailable': 'Card data unavailable',
    'cardLabel': 'Card', 'player': 'Player',
    // how-to steps (HTML)
    'step1': '<b>Deposit via Telebirr or M-Pesa.</b><br>Confirmed by admin within 10 min.',
    'step2': '<b>Tap Join or Play Now.</b><br>Then pick your cards.',
    'step3': '<b>Select up to 4 cards from 1-200.</b><br>🟡=yours, 🔴=taken. Game starts after 30 sec.',
    'step4': '<b>Numbers called every 2 seconds.</b><br>Your card updates live with ⭐.',
    'step5': '<b>Complete a row, column or diagonal to win!</b><br>Prize split if multiple winners.',
    'step6': '<b>Request withdrawal to Telebirr or M-Pesa.</b><br>Processed within 1 hours.',
    'faqContent': '<b>How long does deposit take?</b><br>Usually 5-30 minutes after proof submitted.<br><br><b>Withdrawal time?</b><br>Within 24 hours on business days.<br><br><b>What if game cancels?</b><br>Full refund automatically credited.',
    // placeholders
    'phEnterAmount': 'Enter amount...', 'phTxRef': 'Transaction reference number...',
    'phAccount': 'e.g. 0912345678', 'phSubject': 'e.g. Deposit not confirmed...',
    'phMessage': 'Describe your issue...',
    // alerts
    'alertValidPhone': 'Please enter a valid phone number (e.g., 0912345678)',
    'alertRegFailed': 'Registration failed. Please try again.',
    'alertJoinFailed': 'Failed to join game', 'alertPickFailed': 'Failed to pick card',
    'alertGameStarted': 'Game already started! Please wait for the next game.',
    'leaveConfirm': 'Leave game? You will be refunded for unpicked cards.',
    'leftRefunded': 'Left game. Refunded.', 'leaveFailed': 'Failed to leave: ',
    'alertPasteProof': 'Please paste transaction reference or SMS content',
    'networkError': 'Network error', 'minWithdrawal': 'Minimum withdrawal 50 ETB',
    'enterAccount': 'Enter account number', 'requestFailed': 'Request failed',
    'fillSubjectMessage': 'Please fill subject and message', 'failedSend': 'Failed to send',
    'unknownError': 'Unknown error'
  },
  am: {
    'balance': 'የእርስዎ ቀሪ ሒሳብ', 'deposit': 'ገንዘብ ማስገባት', 'withdraw': 'ገንዘብ ማውጣት',
    'games': 'ጨዋታዎች', 'wins': 'ድሎች', 'won': 'ያሸነፉት ETB',
    'playNow': '🎮 አሁን ይጫወቱ', 'selectStake': 'የሚወራረዱበትን መጠን ይምረጡ',
    'gameStartsIn': 'ጨዋታ የሚጀምረው በ', 'yourCards': 'ካርዶችዎ',
    'prizePool': 'የሽልማት ገንዘብ', 'players': 'ተጫዋቾች', 'stake': 'ውርርድ',
    'called': 'የተጠራ', 'recent': 'የቅርብ ጊዜ', 'confirmCard': 'ካርድ አረጋግጥ', 'tapToChoose': 'ለመምረጥ ካርድ ይንኩ', 'bingo': 'ቢንጎ!',
    'nextGame': 'ቀጣይ ጨዋታ', 'seconds': 'ሰከንዶች', 'back': 'ተመለስ',
    'insufficient': 'በቂ ቀሪ ሒሳብ የለም',
    'maxCards': 'በአንድ ጨዋታ ከ4 ካርዶች መጠቀም አይቻልም', 'depositSuccess': '✅ {amount} ETB ተጨምሯል!',
    'depositPending': '⏳ ተቀማጭ ገንዘብ ለአስተዳዳሪ ምርመራ ቀርቧል።',
    'withdrawSuccess': 'የማውጣት ጥያቄ ተልኳል።', 'inquirySuccess': 'መልእክት ተልኳል።',
    'gameCancelled': 'ጨዋታ ተጀምሯል፣ እንደገና ይቀላቀሉ።',
    'howToPlay': 'እንዴት መጫወት እንደሚቻል', 'help': 'እርዳታ', 'faq': 'ተደጋጋሚ ጥያቄዎች',
    'sendInquiry': 'መልእክት ላክ', 'subject': 'ርዕስ', 'message': 'መልእክት',
    'amount': 'መጠን', 'accountNumber': 'የሂሳብ ቁጥር', 'platform': 'መድረክ',
    'transactionRef': 'ማጣቀሻ', 'your_referral_link': '🔗 የእርስዎ ማጣቀሻ ሊንክ',
    'copy_link': '📋 ሊንኩን ቅዳ',
    'referral_bonus_text': '✨ ይህን ሊንክ ከጓደኞችዎ ጋር ያጋሩ። ሲመዘገቡ እርስዎ <strong>{bonus} ETB</strong> ወዲያውኑ ያገኛሉ!',
    'referral_commission_text': '🎁 በተጨማሪም ጓደኞችዎ በሚያሸንፉበት ጊዜ ከሽልማቱ ገንዘብ <strong>{percent}%</strong> ያገኛሉ።',
    'copy_success': 'ሊንክ ተቀድቷል!', 'copy_fail': 'መቅዳት አልተሳካም', 'leave_game': 'ጨዋታ ለቀቅ', 'sound_lbl': 'ድምጽ', 'name_hint': 'ከመላክዎ በፊት ስሙን ያረጋግጡ',
    'bonusLockedText': 'ጉርሻ (ከመጀመሪያ ተቀማጭ በኋላ ይከፈታል)',
    'playBonusBanner': 'ለመጫወትዎ {amount} ብር ጉርሻ አግኝተዋል!',
    'playBonusDefault': '🎁 ከእኛ ጋር ለመጫወት ጉርሻ!',
    'bonusClaimed': '✅ {amount} ብር ጉርሻ ተቀብለዋል!',
    'claimFailed': 'መቀበል አልተሳካም',
    // navbar
    'nav_home': 'መነሻ', 'nav_play': 'ተጫወት', 'nav_deposit': 'ተቀማጭ', 'nav_how': 'እንዴት', 'nav_help': 'እርዳታ',
    'home': 'መነሻ',
    // home screen
    'announcement': '📢 ማስታወቂያ', 'topPlayers': '🏆 ምርጥ 5 ተጫዋቾች',
    'recentGames': 'የቅርብ ጊዜ ጨዋታዎች', 'noGames': 'እስካሁን ጨዋታ የለም',
    'noPlayers': 'እስካሁን ተጫዋች የለም', 'loading': 'በመጫን ላይ...',
    // select / game
    'sec': 'ሰከንድ', 'cardLegend': '🟡 የእርስዎ  🔴 የተያዘ  ⬜ ነፃ',
    'waitingPlayers': 'ተጫዋቾችን በመጠበቅ ላይ…',
    'gameInProgress': '🎲 ጨዋታ በመካሄድ ላይ ነው። የአሁኑን ዙር እየተመለከቱ ነው።',
    // deposit
    'selectPlatform': 'የክፍያ አማራጭ ይምረጡ',
    'depositSendInstr': 'ቢያንስ 50 ብር  ከታች ባለው ቁጥር ይላኩ',
    'sendExactly': 'በትክክል ይላኩ', 'number': 'ቁጥር', 'uploadProof': 'ከተሌብር ወይም ከኤምፔሳ የሚደርሶትን የክፍያ ማረጋገጫ ሜሴጅ ሙሉዉን አዚህ ያስገቡ ',
    'submit': 'አስገባ', 'balanceUpdated': '✅ ቀሪ ሒሳብ ተዘምኗል',
    // withdraw
    'availableBalance': 'ያለ ቀሪ ሒሳብ', 'requestWithdrawal': 'ማውጣት ይጠይቁ',
    // help / inquiry
    'send': 'ላክ', 'messageAdmin': 'ለአስተዳዳሪው በቀጥታ መልእክት ይላኩ', 'gameRules': 'የጨዋታ ህጎች',
    // winner
    'winnerSub': 'ቢንጎ አለን! 🎉', 'roundComplete': 'ዙሩ ተጠናቋል!', 'nextRound': 'ቀጣዩ ዙር የሚጀምረው', 'returnLobby': 'ወደ መነሻ ተመለስ', 'won': 'አሸነፈ', 'totalPool': 'ጠቅላላ ሽልማት', 'splitEqually': 'እኩል ተከፋፍሏል', 'credited': 'ወደ ሒሳብ ገብቷል', 'lastCalled': 'የመጨረሻ የተጠራ', 'noWinner': 'በዚህ ዙር አሸናፊ የለም',
    'noCards': 'ምንም ካርድ አልተመረጠም', 'cardUnavailable': 'የካርድ መረጃ የለም',
    'cardLabel': 'ካርድ', 'player': 'ተጫዋች',
    // how-to steps (HTML)
    'step1': '<b>በቴሌብር ወይም በM-Pesa ያስገቡ።</b><br>በ10 ደቂቃ ውስጥ በአስተዳዳሪ ይረጋገጣል።',
    'step2': '<b>አሁን ይጫወቱ የሚለውን ይጫኑ።</b><br>ከዚያ ካርድዎን ይምረጡ።',
    'step3': '<b>ከ1-200 ውስጥ እስከ 4 ካርዶች ይምረጡ።</b><br>🟡=የእርስዎ፣ 🔴=የተያዘ። ጨዋታ ከ30 ሰከንድ በኋላ ይጀምራል።',
    'step4': '<b>ቁጥሮች በየ2 ሰከንዱ ይጠራሉ።</b><br>ካርድዎ በ⭐ በቀጥታ ይዘመናል።',
    'step5': '<b>ለማሸነፍ ረድፍ፣ አምድ ወይም ሰያፍ ያጠናቅቁ!</b><br>ብዙ አሸናፊዎች ካሉ ሽልማቱ ይከፈላል።',
    'step6': '<b>ወደ ቴሌብር ወይም M-Pesa ማውጣት ይጠይቁ።</b><br>በ1 ሰዓት ውስጥ ይከናወናል።',
    'faqContent': '<b>ተቀማጭ ምን ያህል ጊዜ ይወስዳል?</b><br>ማስረጃ ከቀረበ በኋላ ብዙውን ጊዜ 5-30 ደቂቃ።<br><br><b>የማውጣት ጊዜ?</b><br>በስራ ቀናት በ24 ሰዓት ውስጥ።<br><br><b>ጨዋታ ቢሰረዝስ?</b><br>ሙሉ ገንዘብ በራስ-ሰር ይመለሳል።',
    // placeholders
    'phEnterAmount': 'መጠን ያስገቡ...', 'phTxRef': 'የግብይት ማጣቀሻ ቁጥር...',
    'phAccount': 'ለምሳሌ 0912345678', 'phSubject': 'ለምሳሌ ተቀማጭ አልተረጋገጠም...',
    'phMessage': 'ችግርዎን ይግለጹ...',
    // alerts
    'alertValidPhone': 'እባክዎ ትክክለኛ ስልክ ቁጥር ያስገቡ (ለምሳሌ 0912345678)',
    'alertRegFailed': 'ምዝገባ አልተሳካም። እባክዎ እንደገና ይሞክሩ።',
    'alertJoinFailed': 'ጨዋታ መቀላቀል አልተሳካም', 'alertPickFailed': 'ካርድ መምረጥ አልተሳካም',
    'alertGameStarted': 'ጨዋታ ተጀምሯል! እባክዎ ቀጣዩን ጨዋታ ይጠብቁ።',
    'leaveConfirm': 'ጨዋታ ለቀቅ? ላልተመረጡ ካርዶች ገንዘብዎ ይመለሳል።',
    'leftRefunded': 'ከጨዋታ ወጥተዋል። ገንዘብ ተመልሷል።', 'leaveFailed': 'መውጣት አልተሳካም: ',
    'alertPasteProof': 'እባክዎ የግብይት ማጣቀሻ ወይም የSMS ይዘት ይለጥፉ',
    'networkError': 'የኔትወርክ ስህተት', 'minWithdrawal': 'ዝቅተኛ ማውጣት 50 ETB',
    'enterAccount': 'የሂሳብ ቁጥር ያስገቡ', 'requestFailed': 'ጥያቄ አልተሳካም',
    'fillSubjectMessage': 'እባክዎ ርዕስ እና መልእክት ይሙሉ', 'failedSend': 'መላክ አልተሳካም',
    'unknownError': 'ያልታወቀ ስህተት'
  }
};

function T(key, vars = {}) {
  let text = (LANG[state.lang] && LANG[state.lang][key]) || (LANG.en && LANG.en[key]) || key;
  for (let [k, v] of Object.entries(vars)) text = text.replace(`{${k}}`, v);
  return text;
}

function updateUILanguage() {
  const elements = document.querySelectorAll('[data-i18n]');
  for (let el of elements) {
    const key = el.getAttribute('data-i18n');
    if (key) el.innerText = T(key);
  }
  // Plain-text elements (innerText)
  const ids = {
    'balanceLabel': 'balance', 'depositBtnText': 'deposit', 'withdrawBtnText': 'withdraw',
    'statGamesLbl': 'games', 'statWinsLbl': 'wins', 'statWonLbl': 'won',
    'playBtn': 'playNow', 'stakeTitle': 'selectStake', 'gameStartsLabel': 'gameStartsIn',
    'yourCardsLabel': 'yourCards', 'selPrizeLbl': 'prizePool', 'selPlayersLbl': 'players',
    'selStakeLbl': 'stake', 'gamePrizeLbl': 'prizePool', 'gamePlayersLbl': 'players',
    'gameCalledLbl': 'called', 'recentLabel': 'recent', 'winnerTitle': 'roundComplete',
    'nextGameLabel': 'nextRound', 'secondsLabel': 'seconds', 'stakeBackText': 'back',
    'selectHomeBtn': 'home', 'gameHomeBtn': 'home', 'winnerHomeBtn': 'returnLobby',
    'depBackText': 'back', 'confBackText': 'back', 'wdBackText': 'back',
    'inqBackText': 'back', 'howtoBackText': 'back', 'helpBackText': 'back', 'howtoBackText': 'back', 'helpBackText': 'back', 'howtoBackText': 'back', 'helpBackText': 'back', 'submitDepositBtn': 'submit', 'requestWithdrawBtn': 'requestWithdrawal',
    'sendInquiryBtn': 'send', 'subjectLabel': 'subject', 'messageLabel': 'message',
    'amountLabel': 'amount', 'accountNumberLabel': 'accountNumber',
    'wdPlatformTitle': 'platform', 'referenceLabel': 'transactionRef', 'leaveGameBtn': 'leave_game', 'muteLbl': 'sound_lbl', 'depNameHint': 'name_hint',
    // newly covered:
    'navHomeLabel': 'nav_home', 'navPlayLabel': 'nav_play', 'navDepositLabel': 'nav_deposit',
    'navHowLabel': 'nav_how', 'navHelpLabel': 'nav_help',
    'leaderboardTitle': 'topPlayers', 'recentTitle': 'recentGames',
    'secLabel': 'sec', 'cardLegend': 'cardLegend', 'winnerSub': 'winnerSub',
    'depPlatformTitle': 'selectPlatform',
    'sendExactlyLabel': 'sendExactly', 'numberLabel': 'number', 'uploadProofTitle': 'uploadProof',
    'withdrawTitle': 'withdraw', 'availableBalanceLabel': 'availableBalance',
    'howtoTitle': 'howToPlay', 'helpTitle': 'help',
    'sendInquiryLabel': 'sendInquiry', 'messageAdminLabel': 'messageAdmin',
    'howToPlayLabel': 'howToPlay', 'howToPlaySub': 'gameRules', 'faqTitle': 'faq',
    'inquiryTitle': 'sendInquiry', 'balanceUpdatedMsg': 'balanceUpdated'
  };
  for (let [id, key] of Object.entries(ids)) {
    const el = document.getElementById(id);
    if (el) el.innerText = T(key);
  }
  // Elements whose content includes markup (innerHTML)
  const htmlIds = {
    'step1Text': 'step1', 'step2Text': 'step2', 'step3Text': 'step3',
    'step4Text': 'step4', 'step5Text': 'step5', 'step6Text': 'step6',
    'faqContent': 'faqContent', 'depositSendInstr': 'depositSendInstr',
    'playBonusText': 'playBonusDefault'
  };
  for (let [id, key] of Object.entries(htmlIds)) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = T(key);
  }
  // Input placeholders
  const phIds = {
    'depCustomAmt': 'phEnterAmount', 'depProof': 'phTxRef', 'wdAmount': 'phEnterAmount',
    'wdAccount': 'phAccount', 'inqSubject': 'phSubject', 'inqMessage': 'phMessage'
  };
  for (let [id, key] of Object.entries(phIds)) {
    const el = document.getElementById(id);
    if (el) el.placeholder = T(key);
  }
}

// ---------- API helper ----------
async function apiCall(path, method = 'GET', body = null) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    const initData = window.Telegram?.WebApp?.initData;
    if (initData) {
      headers['X-Telegram-Init-Data'] = initData;
      console.log('apiCall: Sending X-Telegram-Init-Data header');
    } else {
      console.warn('apiCall: NO Telegram initData available!', {
        tg: !!window.Telegram,
        webapp: !!window.Telegram?.WebApp,
        initData: !!initData
      });
    }
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(path, opts);
    if (!res.ok) {
      console.error(`apiCall: ${path} returned ${res.status}`, res.statusText);
    }
    return await res.json();
  } catch (e) {
    console.error('API error:', e);
    return null;
  }
}

// ---------- Load allowed stakes from server ----------
async function loadStakes() {
  try {
    const res = await apiCall('/api/settings/stakes');
    if (res && res.stakes && Array.isArray(res.stakes)) {
      state.allowedStakes = res.stakes;
      console.log('Loaded stakes:', state.allowedStakes);
    } else {
      console.warn('No stakes in response, using defaults:', state.allowedStakes);
    }
  } catch (err) {
    console.warn('Failed to load stakes, using defaults:', state.allowedStakes, err);
  }
}

// ---------- Number of cards per round ----------
async function loadCardCount() {
  const res = await apiCall('/api/settings/card_count?t=' + Date.now());
  window.CARD_COUNT = Number(res?.value) || 200;
  const step = document.getElementById('step3Text');
  if (step) step.innerHTML = step.innerHTML.replace(/1-\d+/, '1-' + window.CARD_COUNT);
}

// ---------- Load user & registration ----------
async function loadUser() {
  // Always use Telegram user ID – no fallback to 99999
  const userId = tg?.initDataUnsafe?.user?.id;
  if (!userId) {
    document.body.innerHTML = '<div style="margin:auto;padding:32px;text-align:center;color:#fff">' +
      '<p>Please open this game from Telegram.</p>' +
      '<p><a href="/agent" style="color:#FFD700;font-size:18px">Staff login</a></p></div>';
    return false;
  }

  // Store the Telegram ID in localStorage for convenience (but we always trust Telegram)
  localStorage.setItem('userId', userId);

  const username = tg?.initDataUnsafe?.user?.username || 'user';
  const fullName = tg?.initDataUnsafe?.user?.first_name || 'Player';

  const data = await apiCall(`/api/player/${userId}?username=${encodeURIComponent(username)}&full_name=${encodeURIComponent(fullName)}`);
  if (data && !data.error) {
    state.user = data;
    state.balance = data.playable_balance !== undefined ? data.playable_balance : (data.balance || 0);
    state.bonusBalance = data.bonus_balance || 0;
    state.bonusUnlocked = data.bonus_unlocked || false;
    state.pendingPlayBonus = data.pending_play_bonus || 0;
    state.bonusEnabled = !!data.bonus_enabled;
    state.referralBonus = data.referral_bonus_amount || 0;
    state.referralPercent = data.referral_commission_percent || 0;
    state.games_played = data.games_played || 0;
    state.wins = data.wins || 0;
    state.total_won = data.total_won || 0;

    if (!state.user.phone) {
      goPage('pg-register');
      autoFillReferralCode();
      return true;
    }
    // Registered player — make sure the navbar (hidden by default at
    // DOMContentLoaded to avoid a flash) is shown again.
    const navbar = document.querySelector('.navbar');
    if (navbar) navbar.style.display = 'flex';
    if (state.user.language && LANG[state.user.language]) state.lang = state.user.language;
    else state.lang = 'am';
    updateUILanguage();

    if (data.active_game && !state.gameId) {
      state.gameId = data.active_game.game_id;
      state.stake = data.active_game.stake;
      await loadMyCards();
      if (data.active_game.status === 'running') {
        startGamePolling();
        goPage('pg-game');
      } else {
        goPage('pg-select');
        await refreshGameInfo();
        startCountdownPolling();
      }
    }
    renderUI();
    displayReferralInfo();
    loadLeaderboard();
    loadRecentGames();
    loadLatestNotification();
    return true;
  }
  return false;
}
function renderUI() {
  const balanceEl = document.getElementById('balanceDisplay');
  if (balanceEl) {
    let text = (state.balance || 0).toFixed(2) + ' ETB';
    if (state.bonusBalance > 0) {
      text += ` <span style="font-size:10px;color:var(--sub);display:block;">Bonus: ${state.bonusBalance.toFixed(2)} ETB ${state.bonusUnlocked ? '' : T('bonusLockedText')}</span>`;
      balanceEl.innerHTML = text;
    } else {
      balanceEl.innerText = text;
    }
  }
  const bonusBanner = document.getElementById('playBonusBanner');
  const bonusText = document.getElementById('playBonusText');
  if (bonusBanner) {
    if (state.bonusEnabled && state.pendingPlayBonus > 0) {
      bonusBanner.style.display = 'block';
      bonusText.innerText = `🎁 ${T('playBonusBanner', { amount: state.pendingPlayBonus.toFixed(2) })}`;
    } else {
      bonusBanner.style.display = 'none';
    }
  }
  const wdBalance = document.getElementById('wdBalanceShow');
  if (wdBalance) wdBalance.innerText = (state.balance || 0).toFixed(2) + ' ETB';
  // NEW: update balance on game and select pages
  const gameBalance = document.getElementById('game-balance');
  if (gameBalance) gameBalance.innerText = (state.balance || 0).toFixed(2) + ' ETB';
  const selBalance = document.getElementById('sel-balance');
  if (selBalance) selBalance.innerText = (state.balance || 0).toFixed(2) + ' ETB';
  const gamesEl = document.getElementById('stat-games');
  if (gamesEl) gamesEl.innerText = state.games_played || 0;
  const winsEl = document.getElementById('stat-wins');
  if (winsEl) winsEl.innerText = state.wins || 0;
  const wonEl = document.getElementById('stat-won');
  if (wonEl) wonEl.innerText = (state.total_won || 0).toFixed(0);
}

async function claimPlayBonus() {
  const res = await apiCall('/api/claim_play_bonus', 'POST', {});
  if (!res || res.error) { alert(res?.error || T('claimFailed')); return; }
  state.pendingPlayBonus = 0;
  state.bonusBalance = res.bonus_balance;
  state.balance = res.balance;
  // bonus is kept separately
  renderUI();
  alert(T('bonusClaimed', { amount: res.claimed.toFixed(2) }));
}

// ---------- Language toggle ----------
function toggleLang() {
  state.lang = state.lang === 'en' ? 'am' : 'en';
  updateUILanguage();
  displayReferralInfo();
  if (state.user && state.user.user_id) {
    apiCall('/api/update_profile', 'POST', { user_id: state.user.user_id, language: state.lang });
  }
}

// ---------- Refresh page (reload data, no navigation) ----------
async function refreshPage() {
  // Home page: reload user data and dynamic lists
  if (document.getElementById('pg-home').classList.contains('active')) {
    await loadUser();
    loadLeaderboard();
    loadRecentGames();
    displayReferralInfo();
    loadLatestNotification();
    renderUI();
    return;
  }
  // Card selection page: refresh game info and cards
  if (document.getElementById('pg-select').classList.contains('active')) {
    if (state.gameId) {
      await refreshGameInfo();
      await loadMyCards();
      startCountdownPolling();
    }
    return;
  }
  // Game playing page: refresh game state (balls, cards)
  if (document.getElementById('pg-game').classList.contains('active')) {
    if (state.gameId) {
      const res = await apiCall(`/api/game_state/${state.gameId}?user_id=${state.user.user_id}`);
      if (res && !res.error) {
        updateGameUI(res);
      }
    }
    return;
  }
  // Winner page: refresh winner info (but stay on winner)
  if (document.getElementById('pg-winner').classList.contains('active')) {
    if (state.gameId) {
      const res = await apiCall(`/api/game_state/${state.gameId}?user_id=${state.user.user_id}`);
      if (res && !res.error) {
        showWinner(res);
      }
    }
    return;
  }
  // Fallback: just reload user data and render UI
  await loadUser();
  renderUI();
}

// ---------- Navigation ----------
const GAME_PAGES = ['pg-select', 'pg-game', 'pg-winner'];
function onGameScreen() {
  return GAME_PAGES.some(id => document.getElementById(id)?.classList.contains('active'));
}
function stopGameTimers() {
  clearInterval(pollInterval); pollInterval = null;
  clearInterval(countdownPollInterval); countdownPollInterval = null;
  clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null;
  clearInterval(window.winnerTimer); window.winnerTimer = null;
}
function goPage(pageId) {
  if (!GAME_PAGES.includes(pageId)) stopGameTimers();
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const target = document.getElementById(pageId);
  if (target) target.classList.add('active');
  syncSelectMusic();
  // The card selection page has its own sound button between Home and Leave
  muteBtn.style.display = GAME_PAGES.includes(pageId) && pageId !== 'pg-select' ? 'block' : 'none';
  window.scrollTo(0, 0);
  const navbar = document.querySelector('.navbar');
  if (navbar) navbar.style.display = (pageId === 'pg-register') ? 'none' : 'flex';
  if (pageId === 'pg-register') autoFillReferralCode();
  if (pageId === 'pg-deposit') loadDepositAgent();
  if (pageId === 'pg-home') {
    if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
    if (countdownLocalTickInterval) { clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null; }
    loadUser();
    loadLeaderboard();
    loadRecentGames();
    displayReferralInfo();
  }
  if (pageId === 'pg-select') startCountdownPolling();
  if (pageId === 'pg-game') startGamePolling();
}

function navTo(pageId, el) {
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  el.classList.add('active');
  goPage(pageId);
}

// ---------- Registration ----------
let selectedRegLang = 'am';
function selectRegLang(lang) {
  selectedRegLang = lang;
  document.querySelectorAll('.reg-lang-btn').forEach(btn => {
    btn.style.borderColor = 'rgba(255,215,0,0.3)';
    btn.style.background = 'var(--card)';
  });
  const selected = document.querySelector(`.reg-lang-btn[data-lang="${lang}"]`);
  if (selected) {
    selected.style.borderColor = 'var(--gold)';
    selected.style.background = 'rgba(255,215,0,0.2)';
  }
}

function autoFillReferralCode() {
  const first = tg?.initDataUnsafe?.user?.first_name;
  if (first) document.getElementById('welcomeName').textContent = `እንኳን ደህና መጡ / Welcome, ${first}!`;
  const refCode = new URLSearchParams(location.search).get('ref');
  if (refCode) {
    const inputField = document.getElementById('regReferralCode');
    if (inputField) inputField.value = refCode;
  }
}

// One tap: ask Telegram for the phone number, then register
function startPlaying() {
  if (!tg || typeof tg.requestContact !== 'function') {
    alert('እባክዎ ቴሌግራምዎን ያዘምኑ / Please update your Telegram app to register.');
    return;
  }
  tg.requestContact(async (shared, payload) => {
    if (!shared) {
      alert('ለመጫወት ስልክ ቁጥር ያስፈልጋል / A phone number is required to play.');
      return;
    }
    const user = tg.initDataUnsafe?.user || {};
    const language = user.language_code === 'am' ? 'am' : 'en';
    const res = await apiCall('/api/update_profile', 'POST', {
      contact_response: payload?.response || '',
      language,
      referral_code: document.getElementById('regReferralCode')?.value.trim() || '',
      username: user.username || 'user',
      full_name: user.first_name || 'Player'
    });
    if (res && res.success) {
      state.user.phone = res.phone;
      state.user.language = state.lang = language;
      updateUILanguage();
      goPage('pg-home');
      displayReferralInfo();
    } else {
      alert(res?.error || T('alertRegFailed'));
    }
  });
}

// ---------- Game functions ----------
// One stake, set by the admin: join it straight away
let joining = false;
async function playNow() {
  if (joining) return;
  joining = true;
  try {
    await loadStakes();
    await loadCardCount();
    await joinGame(state.allowedStakes[0]);
  } finally {
    joining = false;
  }
}

// joinGame with clearing
async function joinGame(stake) {
  if (!state.user) { alert('Not logged in'); return; }
  if (stake > state.balance + (state.bonusUnlocked ? state.bonusBalance : 0)) { alert(T('insufficient')); return; }
  
  try {
    console.log('joinGame: Starting for stake', stake);
    console.log('joinGame: state.user=', state.user?.user_id, 'balance=', state.balance);
    
    // Clear previous game data and polling
    state.myCards = [];
    state.myCardData = [];
    state.takenCards = [];
    state.gameId = null;
    state.stake = stake;
    
    if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
    if (countdownPollInterval) { clearInterval(countdownPollInterval); countdownPollInterval = null; }

    // Clear UI safely
    const selGrid = document.getElementById('selGrid');
    if (selGrid) selGrid.innerHTML = '';
    const myCardCountEl = document.getElementById('myCardCount');
    if (myCardCountEl) myCardCountEl.innerText = '0/4';

    console.log('joinGame: Calling /api/join_game');
    // Call API to join/create game
    const res = await apiCall('/api/join_game', 'POST', { stake });
    console.log('joinGame: API response:', res);
    
    if (!res || res.error) { 
      if (res?.error === 'maintenance') {
        alert('🛠️ Game is temporarily paused for maintenance. Please try again in a few minutes. / ጨዋታው ለጥገና ለጥቂት ጊዜ ቆሟል። እባክዎ ከጥቂት ደቂቃ በኋላ ይሞክሩ።');
        return;
      }
      if (res?.error === 'stake_changed') {
        state.allowedStakes = [res.active_stake];
        goPage('pg-home');
        alert('Stake is now ' + res.active_stake + ' ETB / የውርርድ መጠኑ አሁን ' + res.active_stake + ' ETB ነው');
        return;
      }
      const errMsg = res?.error || 'Failed to join game'; 
      console.error('joinGame: API returned error:', errMsg);
      alert(errMsg); 
      return; 
    }

    state.gameId = res.game_id;
    console.log('joinGame: Got game_id=' + state.gameId);

    // If game is already running, jump to it
    if (res.game_in_progress) {
      console.log('joinGame: Game in progress, jumping to game page');
      updateGameUI(res);
      startGamePolling();
      goPage('pg-game');
      const banner = document.getElementById('notificationBanner');
      const notifyText = document.getElementById('notifyText');
      if (banner && notifyText) {
        notifyText.innerHTML = T('gameInProgress');
        banner.style.display = 'block';
        setTimeout(() => banner.style.display = 'none', 8000);
      }
      return;
    }

    // Game is waiting – show countdown page
    console.log('joinGame: Game waiting, showing countdown');
    const remaining = res.countdown_remaining || 30;
    const cdEl = document.getElementById('cd1');
    const progEl = document.getElementById('prog1');
    if (cdEl) cdEl.innerText = remaining;
    if (progEl) progEl.style.width = ((30 - remaining) / 30 * 100) + '%';

    const prizeEl = document.getElementById('sel-prize');
    if (prizeEl) prizeEl.innerText = '0 ETB';
    const playersEl = document.getElementById('sel-players');
    if (playersEl) playersEl.innerText = T('waitingPlayers');
    const stakeEl = document.getElementById('sel-stake');
    if (stakeEl) stakeEl.innerText = stake + ' ETB';

    console.log('joinGame: Fetching game info and cards');
    // Fetch game info and cards
    await refreshGameInfo();
    console.log('joinGame: refreshGameInfo done');
    await loadMyCards();
    console.log('joinGame: loadMyCards done');
    buildCardGrid(state.takenCards || []);
    console.log('joinGame: buildCardGrid done');
    
    // Start polling for countdown
    startCountdownPolling();
    console.log('joinGame: countdown polling started');
    goPage('pg-select');
    console.log('joinGame: COMPLETE');
  } catch (err) {
    console.error('joinGame: EXCEPTION:', err);
    console.error('Stack:', err.stack);
    alert('Error: ' + (err.message || String(err)));
  }
}

function buildCardGrid(takenCards) {
  const grid = document.getElementById('selGrid');
  if (!grid) return;
  // Build all 500 cells if they're not actually present right now —
  // checking real DOM content (not a flag) so this correctly rebuilds
  // after anything else clears the grid's innerHTML between games.
  const total = window.CARD_COUNT || 200;
  if (grid.children.length !== total) {
    grid.innerHTML = '';
    for (let i = 1; i <= total; i++) {
      const btn = document.createElement('div');
      btn.className = 'cgrid-btn';
      btn.id = `card-btn-${i}`;
      btn.innerText = `${i}`;
      grid.appendChild(btn);
    }
  }
  // After that, only touch cells whose status actually changed —
  // avoids recreating 500 DOM nodes on every poll tick, which is what
  // caused visible lag/jank when tapping right as a poll landed.
  for (let i = 1; i <= total; i++) {
    const btn = document.getElementById(`card-btn-${i}`);
    if (!btn) continue;
    if (pendingCardActions.has(i)) continue;
    const isMine = state.myCards.includes(i);
    const isTaken = takenCards.includes(i) && !isMine;
    const wantedClass = isMine ? 'mine' : isTaken ? 'taken' : '';
    const currentClass = btn.classList.contains('mine') ? 'mine' : btn.classList.contains('taken') ? 'taken' : '';

    // Always (re)attach the click handler FIRST — this must happen
    // regardless of whether the class changed, or freshly-created
    // available cells never become clickable.
    if (isMine) btn.onclick = () => releaseCard(i);
    else if (!isTaken) btn.onclick = () => toggleCard(i);
    else btn.onclick = null;

    if (isMine || isTaken) selectedCards.delete(i);
    btn.classList.toggle('sel', selectedCards.has(i));

    if (currentClass === wantedClass) continue;  // no visual change needed

    btn.classList.remove('mine', 'taken');
    if (isMine) btn.classList.add('mine');
    if (isTaken) btn.classList.add('taken');
    btn.innerText = `${i}`;
  }
  document.getElementById('myCardCount').innerText = `${state.myCards.length}/4`;
  updateConfirmBar();
}
async function pickCard(cardNumber) {
  if (!state.user || !state.gameId) return;
  if (state.myCards.length >= 4) { alert(T('maxCards')); return; }
  const btn = document.getElementById(`card-btn-${cardNumber}`);
  if (!btn || btn.classList.contains('mine') || btn.classList.contains('taken')) return;

  // Optimistic UI
  btn.classList.add('mine');
  btn.classList.remove('taken');
  btn.innerText = `${cardNumber}`;
  btn.onclick = null;
  state.myCards.push(cardNumber);
  document.getElementById('myCardCount').innerText = `${state.myCards.length}/4`;

  const res = await apiCall('/api/pick_card', 'POST', {
    game_id: state.gameId,
    card_number: cardNumber,
    stake: state.stake
  });

  if (!res || res.error) {
    // Revert optimistic update on failure
    btn.classList.remove('mine');
    btn.innerText = `${cardNumber}`;
    btn.onclick = () => toggleCard(cardNumber);
    state.myCards = state.myCards.filter(c => c !== cardNumber);
    document.getElementById('myCardCount').innerText = `${state.myCards.length}/4`;
    if (res?.error === 'Game has already started or finished') {
      alert(T('alertGameStarted'));
      location.reload();
    } else {
      alert(res?.error || T('alertPickFailed'));
    }
    return;
  }

  if (res.balance !== undefined) {
    state.balance = res.balance; state.bonusBalance = res.bonus_balance ?? state.bonusBalance;
    renderUI();
  }
  if (res.taken_cards) {
    const newTaken = res.taken_cards.filter(n => !state.takenCards.includes(n) && n !== cardNumber);
    newTaken.forEach(n => {
      const takenBtn = document.getElementById(`card-btn-${n}`);
      if (takenBtn && !takenBtn.classList.contains('mine')) {
        takenBtn.classList.add('taken');
        takenBtn.innerText = `${n}`;
        takenBtn.onclick = null;
      }
    });
    state.takenCards = res.taken_cards;
  }
}

// Tapping only selects a card; the stake is taken when the player confirms
const selectedCards = new Set();
let selectedGameId = null;
let confirming = false;

function toggleCard(n) {
  if (confirming) return;
  if (selectedCards.has(n)) selectedCards.delete(n);
  else if (state.myCards.length + selectedCards.size >= 4) { alert(T('maxCards')); return; }
  else selectedCards.add(n);
  document.getElementById(`card-btn-${n}`).classList.toggle('sel', selectedCards.has(n));
  updateConfirmBar();
}

function updateConfirmBar() {
  if (selectedGameId !== state.gameId) {
    selectedGameId = state.gameId;
    selectedCards.clear();
    document.querySelectorAll('#selGrid .sel').forEach(el => el.classList.remove('sel'));
  }
  const u = state.user || {};
  document.getElementById('pkName').innerText = u.full_name || u.username || '';
  document.getElementById('pkId').innerText = u.user_id ? 'ID: ' + u.user_id : '';
  const btn = document.getElementById('confirmCardsBtn');
  const n = selectedCards.size;
  btn.disabled = !n || confirming;
  btn.innerText = n ? `${T('confirmCard')} ×${n} (${n * state.stake} ETB)` : T('tapToChoose');
}

async function confirmCards() {
  if (confirming) return;
  const picks = [...selectedCards];
  if (picks.length * state.stake > state.balance + (state.bonusUnlocked ? state.bonusBalance : 0)) { alert(T('insufficient')); return; }
  confirming = true;
  updateConfirmBar();
  for (const n of picks) {
    selectedCards.delete(n);
    const el = document.getElementById(`card-btn-${n}`);
    if (el) el.classList.remove('sel');
    await pickCard(n);
  }
  confirming = false;
  updateConfirmBar();
}

// Show the countdown as 00:25
const cdSource = document.getElementById('cd1');
if (cdSource) new MutationObserver(() => {
  const s = Math.max(0, parseInt(cdSource.textContent) || 0);
  document.getElementById('pkClock').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}).observe(cdSource, { childList: true, characterData: true, subtree: true });

async function releaseCard(cardNumber) {
  if (!state.user || !state.gameId) return;
  const btn = document.getElementById(`card-btn-${cardNumber}`);
  if (!btn) return;

  pendingCardActions.add(cardNumber);

  // Optimistic UI — release instantly, revert only if the server rejects it.
  btn.classList.remove('mine');
  btn.innerText = `${cardNumber}`;
  btn.onclick = () => toggleCard(cardNumber);
  state.myCards = state.myCards.filter(c => c !== cardNumber);
  document.getElementById('myCardCount').innerText = `${state.myCards.length}/4`;

  const res = await apiCall('/api/release_card', 'POST', {
    game_id: state.gameId,
    card_number: cardNumber
  });

  if (!res || res.error) {
    btn.classList.add('mine');
    btn.innerText = `${cardNumber}`;
    btn.onclick = () => releaseCard(cardNumber);
    state.myCards.push(cardNumber);
    document.getElementById('myCardCount').innerText = `${state.myCards.length}/4`;
    pendingCardActions.delete(cardNumber);
    return;
  }

  if (res.balance !== undefined) {
    state.balance = res.balance; state.bonusBalance = res.bonus_balance ?? state.bonusBalance;
    renderUI();
  }
  if (res.taken_cards) {
    state.takenCards = res.taken_cards;
  }
  pendingCardActions.delete(cardNumber);
}
async function leaveGame() {
  if (!state.gameId || !state.user) return;
  if (confirm(T('leaveConfirm'))) {
    const res = await apiCall('/api/withdraw_from_game', 'POST', {
      user_id: state.user.user_id,
      game_id: state.gameId
    });
    if (res && res.success) {
      alert(res.message || T('leftRefunded'));
      if (res.balance !== undefined) {
        state.balance = res.balance; state.bonusBalance = res.bonus_balance ?? state.bonusBalance;
        renderUI();
      }
      state.gameId = null;
      state.myCards = [];
      state.myCardData = [];
      if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
      if (countdownPollInterval) { clearInterval(countdownPollInterval); countdownPollInterval = null; }
      goPage('pg-home');
      loadUser();
    } else {
      alert(T('leaveFailed') + (res?.error || T('unknownError')));
    }
  }
}

async function refreshGameInfo() {
  if (!state.gameId || !state.user) return;
  const requestedGameId = state.gameId;

  // 🧹 Clear the card grid immediately to hide old cards
  const grid = document.getElementById('selGrid');
  if (grid) grid.innerHTML = '';
  const myCardCountEl = document.getElementById('myCardCount');
  if (myCardCountEl) myCardCountEl.innerText = '0/4';
  
  const res = await apiCall(`/api/game_state/${requestedGameId}?user_id=${state.user.user_id}`);
  if (state.gameId !== requestedGameId) return; // game moved on while this was in flight — discard
  if (res && !res.error) {
    state.takenCards = res.taken_cards || [];
    const prize = res.total_winners_prize || Math.floor((res.prize_pool || 0) * 0.8);
    const prizeEl = document.getElementById('sel-prize');
    if (prizeEl) prizeEl.innerText = prize + ' ETB';
    const playersEl = document.getElementById('sel-players');
    if (playersEl) {
      playersEl.innerText = (res.players || 0) === 0 ? 'Waiting for players…' : res.players;
    }
    buildCardGrid(state.takenCards);
  }
}

async function loadMyCards() {
  if (!state.gameId || !state.user) return;
  const requestedGameId = state.gameId;
  const res = await apiCall(`/api/my_cards/${requestedGameId}?user_id=${state.user.user_id}`);
  if (state.gameId !== requestedGameId) return; // game moved on while this was in flight — discard
  if (res && res.cards) {
    state.myCardData = res.cards;
    state.myCards = res.cards.map(c => c.card_number).filter(n => n != null);
  }
}

function startCountdownPolling() {
  if (countdownPollInterval) clearInterval(countdownPollInterval);
  countdownBusy = false;
  lastCountdownShown = Infinity;
  let countdownAnchorValue = null;   // last server-confirmed remaining seconds
  let countdownAnchorTime = null;    // client Date.now() when anchor was set
  const cdEl = document.getElementById('cd1');
  const progEl = document.getElementById('prog1');
 
  // Ticks every 1s using the client clock so the displayed number counts
  // down smoothly regardless of network/poll jitter. The 2.5s server poll
  // (below) just periodically corrects the anchor in case of drift.
  if (countdownLocalTickInterval) clearInterval(countdownLocalTickInterval);
  countdownLocalTickInterval = setInterval(() => {
    if (countdownAnchorValue == null) return;
    const elapsed = (Date.now() - countdownAnchorTime) / 1000;
    const display = Math.max(0, Math.round(countdownAnchorValue - elapsed));
    if (cdEl) cdEl.innerText = display;
    if (progEl) progEl.style.width = (Math.max(0, (30 - display) / 30 * 100)) + '%';
  }, 1000);

  async function tick() {
    if (countdownBusy) return;               // a request is still in flight — skip
    if (!state.gameId || !state.user) {
      clearInterval(countdownPollInterval);
      countdownPollInterval = null;
      if (countdownLocalTickInterval) { clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null; }
      return;
    }
    const requestedGameId = state.gameId;
    countdownBusy = true;
    try {
      const gameState = await apiCall(`/api/game_state/${requestedGameId}?user_id=${state.user.user_id}`);
      if (state.gameId !== requestedGameId || !onGameScreen()) return; // game moved on while this was in flight — discard
      if (!gameState || gameState.error) {
        clearInterval(countdownPollInterval);
        countdownPollInterval = null;
        if (countdownLocalTickInterval) { clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null; }
        state.gameId = null;
        state.myCards = [];
        goPage('pg-home');
        loadUser();
        return;
      }
      if (gameState.status === 'running') {
        clearInterval(countdownPollInterval);
        countdownPollInterval = null;
        if (countdownLocalTickInterval) { clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null; }
        goPage('pg-game');
        // Load cards BEFORE showing the game, so they render immediately
        if (!state.myCardData || !state.myCardData.length) {
          await loadMyCards();
        }
        updateGameUI(gameState);             // now paint cards + first ball
        startGamePolling();
        return;
      }
      if (gameState.status === 'cancelled' || (gameState.status === 'finished' && gameState.cancelled === 1)) {
        clearInterval(countdownPollInterval);
        countdownPollInterval = null;
        if (countdownLocalTickInterval) { clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null; }
        alert(T('gameCancelled'));
        state.gameId = null;
        state.myCards = [];
        goPage('pg-home');
        loadUser();
        return;
      }
      if (gameState.status === 'finished') {
        clearInterval(countdownPollInterval);
        countdownPollInterval = null;
        if (countdownLocalTickInterval) { clearInterval(countdownLocalTickInterval); countdownLocalTickInterval = null; }
        await loadMyCards();
        showWinner(gameState);
        return;
      }
      if (gameState.status === 'waiting') {
        let remaining = typeof gameState.countdown_remaining === 'number' ? gameState.countdown_remaining : 0;
        if (remaining > lastCountdownShown) remaining = lastCountdownShown;  // never tick upward
        lastCountdownShown = remaining;
        countdownAnchorValue = remaining;
        countdownAnchorTime = Date.now();
        if (cdEl) cdEl.innerText = remaining;
        if (progEl) progEl.style.width = (Math.max(0, (30 - remaining) / 30 * 100)) + '%';

        const prize = gameState.total_winners_prize || Math.floor((gameState.prize_pool || 0) * 0.8);
        const selPrize = document.getElementById('sel-prize');
        if (selPrize) selPrize.innerText = prize + ' ETB';
        const selPlayers = document.getElementById('sel-players');
        if (selPlayers) selPlayers.innerText = (gameState.players || 0) === 0 ? T('waitingPlayers') : gameState.players;

        const newTaken = gameState.taken_cards || [];
        if (JSON.stringify(state.takenCards) !== JSON.stringify(newTaken)) {
          state.takenCards = newTaken;
          buildCardGrid(state.takenCards);
        }
      }
    } finally {
      countdownBusy = false;
    }
  }

  tick();                                     // run immediately, don't wait 1s
  countdownPollInterval = setInterval(tick, 1000);
}

function startGamePolling() {
  if (pollInterval) clearInterval(pollInterval);
  gameBusy = false;

  async function tick() {
    if (gameBusy) return;                    // a request is still in flight — skip
    if (!state.gameId || !state.user) return;
    const requestedGameId = state.gameId;
    gameBusy = true;
    try {
      const res = await apiCall(`/api/game_state/${requestedGameId}?user_id=${state.user.user_id}`);
      if (state.gameId !== requestedGameId || !onGameScreen()) return; // game moved on while this was in flight — discard
      if (!res || res.error) return;

      if (res.status === 'waiting') {
        if (document.getElementById('pg-select')?.classList.contains('active')) {
          if (!countdownPollInterval) startCountdownPolling();
        }
      } else if (res.status === 'running') {
        updateGameUI(res);
        if (document.getElementById('pg-select')?.classList.contains('active')) goPage('pg-game');
      } else if (res.status === 'cancelled' || (res.status === 'finished' && res.cancelled === 1)) {
        clearInterval(pollInterval);
        pollInterval = null;
        alert(T('gameCancelled'));
        state.gameId = null;
        state.myCards = [];
        state.myCardData = [];
        goPage('pg-home');
        loadUser();
      } else if (res.status === 'finished') {
        clearInterval(pollInterval);
        pollInterval = null;
        await loadMyCards();
        showWinner(res);
      }
    } finally {
      gameBusy = false;
    }
  }

  tick();                                     // run immediately
  pollInterval = setInterval(tick, 1000);
}

function updateGameUI(gameState) {
  const drawn = gameState.drawn_balls || [];
  popForNewBall(gameState.id, drawn.length);
  const last = drawn[drawn.length - 1];
  if (last) {
    const letterEl = document.getElementById('bLetter');
    const numEl = document.getElementById('bNum');
    if (letterEl) letterEl.innerText = last[0];
    if (numEl) numEl.innerText = last.slice(1);
  }
  const calledEl = document.getElementById('game-called');
  if (calledEl) calledEl.innerText = drawn.length + '/75';

  const displayPrize = gameState.total_winners_prize || Math.floor((gameState.prize_pool || 0) * 0.8);
  const prizeEl = document.getElementById('game-prize');
  if (prizeEl) prizeEl.innerText = displayPrize + ' ETB';

  const playersEl = document.getElementById('game-players');
  if (playersEl) playersEl.innerText = gameState.players || 0;

  const chipsEl = document.getElementById('recentChips');
  if (chipsEl) chipsEl.innerHTML = drawn.slice(-6).reverse().map(b => `<div class="recent-ball" style="width:clamp(30px,9.5vw,40px);height:clamp(30px,9.5vw,40px);font-size:clamp(13px,4vw,17px)"><span class="rb-letter">${b[0]}</span><span>${b.slice(1)}</span></div>`).join('');

  renderMyCards(drawn);
}

async function renderMyCards(drawnBalls) {
  const wrap = document.getElementById('bingoCardsWrap');
  if (!wrap) return;
  // Cards don't change during a running game, so only fetch them if we don't
  // already have them. This avoids a network round-trip on every poll tick,
  // which is what made cards appear only after several balls were called.
  if (!state.myCardData || !state.myCardData.length) {
    await loadMyCards();
  }
  if (!state.myCardData || !state.myCardData.length) {
    wrap.innerHTML = `<div style="text-align:center;color:var(--sub);padding:20px">${T('noCards')}</div>`;
    return;
  }
  const drawnNumbers = (drawnBalls || []).map(b => {
    const num = parseInt(b.replace(/[^0-9]/g, ''));
    return isNaN(num) ? null : num;
  }).filter(n => n !== null);
  const drawnSet = new Set(drawnNumbers);

  const cardsHtml = state.myCardData.map(card => buildCardHTML(card.card, drawnSet, card.card_number)).join('');
  const cardCount = state.myCardData.length;
  let gridClass = 'cards-1';
  if (cardCount === 2) gridClass = 'cards-2';
  else if (cardCount === 3) gridClass = 'cards-3';
  else if (cardCount === 4) gridClass = 'cards-4';
  wrap.innerHTML = `<div class="bingo-grid ${gridClass}">${cardsHtml}</div>`;
}

function buildCardHTML(cardData, drawnNumbersSet, cardNumber) {
  if (!cardData) return `<div class="bingo-card-box"><p style="color:var(--sub);padding:10px">${T('cardUnavailable')}</p></div>`;
  let html = `<div class="bingo-card-box">
    <div class="bcard-header"><div class="bcard-title">${state.lang === 'am' ? 'የካርድ ቁጥር' : 'Card number'} ${cardNumber || '?'}</div></div>
    <div class="bcol-headers">`;
  ['B','I','N','G','O'].forEach(l => html += `<div class="bcol-h">${l}</div>`);
  html += '</div>';
  for (let r = 0; r < 5; r++) {
    html += '<div class="brow">';
    for (let c = 0; c < 5; c++) {
      const cell = cardData[r] ? cardData[r][c] : null;
      if (cell === 'FREE' || cell === null) {
        html += '<div class="bcell free">FREE</div>';
      } else if (drawnNumbersSet.has(Number(cell))) {
        html += `<div class="bcell hit">${cell}</div>`;
      } else {
        html += `<div class="bcell">${cell}</div>`;
      }
    }
    html += '</div>';
  }
  html += '</div>';
  return html;
}

// ***** FIXED showWinner: clear card grid before next game to prevent flicker *****
// Shared players. Phones (iPhone especially) only let a page play sound later
// if each player was first started by a tap, so each is started silently once.
const winAudio = new Audio('/static/you-win.mp3');
const gameOverAudio = new Audio('/static/game-over.mp3');
const popAudio = new Audio('/static/pop.mp3');
const selectMusic = new Audio('/static/select-music.mp3');
selectMusic.loop = true;
selectMusic.volume = 0.5;

// Mute button choice, remembered on this phone
let soundOff = false;
try { soundOff = localStorage.getItem('soundOff') === '1'; } catch (e) {}

function playSound(audio) {
  if (soundOff) return;
  audio.muted = false;
  audio.currentTime = 0;
  const p = audio.play();
  if (p) p.catch(e => console.error('Sound playback blocked:', e));
}

const onSelectPage = () => !!document.getElementById('pg-select')?.classList.contains('active');

// Music plays only while the card selection page is on screen
function syncSelectMusic() {
  if (onSelectPage() && !document.hidden && !soundOff) {
    selectMusic.muted = false;
    if (selectMusic.paused) {
      const p = selectMusic.play();
      if (p) p.catch(() => {});   // blocked until the first tap
    }
  } else {
    selectMusic.pause();
    selectMusic.currentTime = 0;
  }
}
document.addEventListener('visibilitychange', syncSelectMusic);

document.addEventListener('pointerup', () => {
  [winAudio, gameOverAudio, popAudio, selectMusic].forEach(a => {
    if (!a.paused) return;
    a.muted = true;
    const p = a.play();
    if (p) p.then(() => { if (a.muted) { a.pause(); a.currentTime = 0; } }).catch(() => {});
  });
  if (onSelectPage()) syncSelectMusic();
}, { once: true });

const muteBtn = document.createElement('button');
muteBtn.type = 'button';
muteBtn.style.cssText = 'position:fixed;right:12px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:999;width:46px;height:46px;border-radius:50%;border:1px solid var(--gold);background:var(--card);font-size:20px;cursor:pointer;display:none';

function paintMuteBtn() {
  muteBtn.textContent = soundOff ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-label', soundOff ? 'Turn sound on' : 'Mute sound');
  document.getElementById('selMuteIcon').textContent = muteBtn.textContent;
  document.getElementById('selMute').setAttribute('aria-label', muteBtn.getAttribute('aria-label'));
}

function toggleSound() {
  soundOff = !soundOff;
  try { localStorage.setItem('soundOff', soundOff ? '1' : '0'); } catch (e) {}
  if (soundOff) [winAudio, gameOverAudio, popAudio].forEach(a => a.pause());
  paintMuteBtn();
  syncSelectMusic();
}
muteBtn.addEventListener('click', toggleSound);
paintMuteBtn();
document.body.appendChild(muteBtn);

// One pop for each newly called ball. Opening a game already in progress is silent.
let popGame = null, popCount = 0;
function popForNewBall(gameId, count) {
  const isNew = gameId === popGame ? count > popCount : count === 1;
  popGame = gameId;
  popCount = count;
  if (isNew && !document.hidden && document.getElementById('pg-game')?.classList.contains('active')) playSound(popAudio);
}

// Winners hear "you win", everyone else who played hears "game over".
// The server is asked for this player's cards, so it also works after a reload.
let resultSoundGame = null;
async function playResultSound(gameState) {
  if (!state.user || resultSoundGame === gameState.id) return;
  const res = await apiCall(`/api/my_cards/${gameState.id}?user_id=${state.user.user_id}`);
  const mine = (res && res.cards) || [];
  if (!mine.length || resultSoundGame === gameState.id) return;
  resultSoundGame = gameState.id;
  const winning = gameState.winner_card_numbers || [];
  playSound(mine.some(c => winning.includes(c.card_number)) ? winAudio : gameOverAudio);
}

// Every row, column and diagonal, each listed in the direction its arrow points
const WIN_LINES = [
  ...[0, 1, 2, 3, 4].map(r => [0, 1, 2, 3, 4].map(c => [r, c])),
  ...[0, 1, 2, 3, 4].map(c => [4, 3, 2, 1, 0].map(r => [r, c])),
  [0, 1, 2, 3, 4].map(i => [i, i]),
  [0, 1, 2, 3, 4].map(i => [4 - i, i])
];

// A winner's card with the completed line(s) lit and a glowing arrow through them
function winBoard(winner, drawn) {
  let card = winner.card_data;
  if (typeof card === 'string') card = JSON.parse(card);
  if (!card) return '';
  const called = new Set(drawn.map(b => Number(b.slice(1))));
  const marked = v => v === 'FREE' || called.has(v);
  const lines = WIN_LINES.filter(l => l.every(([r, c]) => marked(card[r][c])));
  const corners = [[0, 4, 20, 24], [7, 11, 13, 17]].filter(g => g.every(i => marked(card.flat()[i]))).flat();
  const winCells = new Set([...lines.flat().map(([r, c]) => r * 5 + c), ...corners]);
  const last = Number((drawn[drawn.length - 1] || '').slice(1));

  const cells = card.flat().map((v, i) => {
    const win = winCells.has(i);
    const cls = 'wb-cell' + (win ? ' win' : marked(v) ? ' called' : '') + (corners.includes(i) ? ' shine' : '') + (v === last ? ' last' : '');
    return `<div class="${cls}"><b>${v === 'FREE' ? '★' : Number(v)}</b>${win ? '<small>WIN!</small>' : ''}</div>`;
  }).join('');

  const arrows = lines.map(l => {
    const [[r1, c1], [r2, c2]] = [l[0], l[4]];
    const dx = Math.sign(c2 - c1), dy = Math.sign(r2 - r1);
    const x1 = c1 * 100 + 50 - dx * 30, y1 = r1 * 100 + 50 - dy * 30;
    const x2 = c2 * 100 + 50 + dx * 45, y2 = r2 * 100 + 50 + dy * 45;
    const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const path = `x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" pathLength="100" class="shaft" stroke-linecap="round"`;
    return `<line ${path} stroke="#ffc62e" stroke-width="16" opacity=".75"/><line ${path} stroke="#fffbe0" stroke-width="6"/>`
      + `<path class="tip" d="M28 0L-22 -26L-8 0L-22 26Z" fill="#fff1a8" transform="translate(${x2} ${y2}) rotate(${angle})"/>`;
  }).join('');

  return `<div class="wb-head"><span>B</span><span>I</span><span>N</span><span>G</span><span>O</span></div>`
    + `<div class="wb-grid">${cells}<svg class="wb-arrow" viewBox="0 0 500 500">${arrows}</svg></div>`;
}

// Leaving for the lobby also cancels the automatic next round
function returnToLobby() {
  clearInterval(window.winnerTimer);
  window.winnerTimer = null;
  state.gameId = null;
  goPage('pg-home');
}

function showWinner(gameState) {
  if (!onGameScreen()) return;
  playResultSound(gameState);
  // 🧹 CLEAR OLD GAME DATA IMMEDIATELY to prevent flashing on next game
  state.myCards = [];
  state.myCardData = [];
  state.takenCards = [];
  const wrap = document.getElementById('bingoCardsWrap');
  if (wrap) wrap.innerHTML = '';
  const chips = document.getElementById('recentChips');
  if (chips) chips.innerHTML = '';
  const bLetter = document.getElementById('bLetter');
  const bNum = document.getElementById('bNum');
  if (bLetter) bLetter.innerText = '';
  if (bNum) bNum.innerText = '';
  
  // Show the final ball that was called
  const drawn = gameState.drawn_balls || [];
  const finalBall = drawn[drawn.length - 1];
  const finalBallDiv = document.getElementById('finalBall');
  if (finalBallDiv && finalBall) {
    const letter = finalBall[0];
    const num = finalBall.slice(1);
    finalBallDiv.innerHTML = `
      <div style="text-align:center;margin-bottom:10px;">
        <div style="font-size:12px;color:var(--sub);margin-bottom:8px;">🎯 ${T('lastCalled')}</div>
        <div style="width:72px;height:72px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ff7b7b,#e02020 60%,#a30000);display:inline-flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,0.55),inset 0 2px 5px rgba(255,255,255,0.4),inset 0 -4px 6px rgba(0,0,0,0.3);">
          <span style="font-size:16px;font-weight:900;color:#fff;line-height:1;">${letter}</span>
          <span style="font-size:26px;font-weight:900;color:#fff;line-height:1;">${num}</span>
        </div>
      </div>
    `;
  }

  const winnerDiv = document.getElementById('winnerCards');
  document.getElementById('pg-winner').classList.toggle('has-board', !!(gameState.winner_details || []).some(w => w.card_data));
  if (winnerDiv) {
    const details = gameState.winner_details || [];
    if (details.length) {
      const prizePool = gameState.total_winners_prize || Math.floor((gameState.prize_pool || 0) * 0.8);
      const prizePerWinner = prizePool / details.length;
      const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
      winnerDiv.innerHTML = details.map(w => `<div class="win-row"><span>🏆 ${esc(w.username || T('player'))} (${T('cardLabel')} #${esc(w.card_number)})</span><b>${T('won')} ${+prizePerWinner.toFixed(2)} ETB</b></div>`).join('')
        + details.map(w => {
          const board = winBoard(w, drawn);
          return board && `<div class="wb">${details.length > 1 ? `<div class="wb-name">${T('cardLabel')} #${esc(w.card_number)}</div>` : ''}${board}</div>`;
        }).join('')
        + `<div class="win-total">${T('totalPool')}: ${prizePool} ETB${details.length > 1 ? ' • ' + T('splitEqually') : ''} • ${T('credited')}</div>`;
    } else {
      winnerDiv.innerHTML = `<div style="color:var(--sub);text-align:center;padding:10px">${T('noWinner')}</div>`;
    }
  }
  goPage('pg-winner');
  document.getElementById('winnerSub').hidden = !(gameState.winner_details || []).length;
  const winProg = document.getElementById('winProg');
  winProg.style.width = '0%';
  loadUser().then(() => renderUI());

  let seconds = 8;   // long enough to look at the winning line
  const nextNum = document.getElementById('nextNum');
  if (nextNum) nextNum.innerText = seconds;

  if (window.winnerTimer) clearInterval(window.winnerTimer);
  window.winnerTimer = setInterval(async () => {
    seconds--;
    if (nextNum) nextNum.innerText = Math.max(0, seconds);
    winProg.style.width = (8 - Math.max(0, seconds)) * 12.5 + '%';
    if (seconds <= 0) {
      clearInterval(window.winnerTimer);
      window.winnerTimer = null;
      
      // 🧹 CLEAR OLD CARD GRID IMMEDIATELY (prevents flicker)
      state.myCards = [];
      state.myCardData = [];
      state.takenCards = [];
      const grid = document.getElementById('selGrid');
      if (grid) grid.innerHTML = '';
      const myCardCountEl = document.getElementById('myCardCount');
      if (myCardCountEl) myCardCountEl.innerText = '0/4';
      const finalBallEl = document.getElementById('finalBall');
      if (finalBallEl) finalBallEl.innerHTML = '';
      
      if (gameState.next_game_id) {
        state.gameId = gameState.next_game_id;
        state.stake = gameState.stake || state.stake;
        await refreshGameInfo();
        await loadMyCards();
        if (!onGameScreen()) return;
        startCountdownPolling();
        goPage('pg-select');
      } else {
        state.gameId = null;
        await playNow();
      }
    }
  }, 1000);
}

// ---------- Deposit / Withdraw / Inquiry ----------
let selectedDepositAmount = 50;
function buildDepositAmountGrid() {
  const grid = document.getElementById('depAmtGrid');
  if (!grid) return;
  grid.innerHTML = '';
  [50, 100, 200, 500].forEach(amt => {
    const btn = document.createElement('div');
    btn.className = 'amount-btn' + (amt === 50 ? ' selected' : '');
    btn.innerText = amt + ' ETB';
    btn.onclick = () => {
      document.querySelectorAll('#depAmtGrid .amount-btn').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedDepositAmount = amt;
    };
    grid.appendChild(btn);
  });
}

let selectedPlatform = 'telebirr';
function selectPlatform(platform) {
  selectedPlatform = platform;
  const platformNum = platform === 'telebirr'
    ? (window.telebirrNumber || '—')
    : (window.mpesaNumber || '—');
  document.getElementById('depPlatformNum').innerText = platformNum;
  showAccountName(window[platform + 'Name']);
  document.getElementById('depRef').innerText = 'BINGO-' + (state.user?.user_id || 'XXX');
  document.getElementById('platformBtn-telebirr').style.borderColor = (platform === 'telebirr') ? 'var(--gold)' : '';
  document.getElementById('platformBtn-mpesa').style.borderColor = (platform === 'mpesa') ? 'var(--gold)' : '';
}

async function submitDeposit() {
  if (!depositAgentId) { loadDepositAgent(); return; }
  const proof = document.getElementById('depProof').value.trim();
  if (!proof) { alert(T('alertPasteProof')); return; }
  const res = await apiCall('/api/deposit', 'POST', { agent_id: depositAgentId,
    user_id: state.user.user_id,
    amount: 0,  // placeholder — real amount always comes from the verified SMS, never from player input
    platform: selectedPlatform,
    proof
  });
  if (!res) alert(T('networkError'));
  else if (res.error) alert('❌ ' + res.error);
  else {
    alert(T('depositPending'));
    document.getElementById('depProof').value = '';
    goPage('pg-home');
  }
}

function setWdPlatform(platform, el) {
  document.getElementById('wd-platform').value = platform;
  document.querySelectorAll('#pg-withdraw .platform-btn').forEach(b => b.style.borderColor = '');
  el.style.borderColor = 'var(--gold)';
}

async function submitWithdraw() {
  const amount = parseFloat(document.getElementById('wdAmount').value);
  const account = document.getElementById('wdAccount').value.trim();
  const platform = document.getElementById('wd-platform').value;
  if (isNaN(amount) || amount < 50) { alert(T('minWithdrawal')); return; }
  if (!account) { alert(T('enterAccount')); return; }
  if (amount > state.balance) { alert(T('insufficient')); return; }
  const res = await apiCall('/api/withdraw', 'POST', {
    user_id: state.user.user_id,
    amount,
    method: platform,
    account_no: account
  });
  if (res && res.success) {
    state.balance -= amount;
    renderUI();
    alert(T('withdrawSuccess'));
    goPage('pg-home');
  } else {
    alert('❌ ' + (res?.error || T('requestFailed')));
  }
}

async function submitInquiry() {
  const subject = document.getElementById('inqSubject').value.trim();
  const message = document.getElementById('inqMessage').value.trim();
  if (!subject || !message) { alert(T('fillSubjectMessage')); return; }
  const res = await apiCall('/api/inquiry', 'POST', { user_id: state.user.user_id, subject, message });
  if (res && res.success) {
    alert(T('inquirySuccess'));
    document.getElementById('inqSubject').value = '';
    document.getElementById('inqMessage').value = '';
    goPage('pg-help');
  } else {
    alert('❌ ' + T('failedSend'));
  }
}

async function loadLatestNotification() {
  try {
    const res = await fetch('/api/notifications/latest');
    const data = await res.json();
    if (data.message && data.message !== window.lastNotice) {
      window.lastNotice = data.message;
      const banner = document.getElementById('notificationBanner');
      const text = document.getElementById('notifyText');
      if (banner && text) {
        text.innerText = data.message;
        banner.style.display = 'block';
        setTimeout(() => banner.style.display = 'none', 10000);
      }
    }
  } catch(e) { console.error(e); }
}

function showAdminPanel() { window.open('/admin', '_blank'); }

// ----- Reset / logout -----
function resetAccount() {
  if (confirm('This will log you out of the current session and reload the app. Continue?')) {
    localStorage.removeItem('userId');
    location.reload();
  }
}

// ---------- Referral ----------
async function displayReferralInfo() {
  if (!state.user || !state.user.user_id) return;
  const data = await apiCall(`/api/referral_stats/${state.user.user_id}`);
  if (data && data.referral_code) {
    const fullLink = `https://t.me/Nefbingo_bot?start=${data.referral_code}`;
    const linkElem = document.getElementById('referralLinkAnchor');
    if (linkElem) { linkElem.href = fullLink; linkElem.innerText = fullLink; }
    const card = document.getElementById('referralCard');
    if (card) card.style.display = 'block';
    const msgElem = document.getElementById('referralMessage');
    if (msgElem) msgElem.innerHTML = [
      state.referralBonus > 0 ? T('referral_bonus_text', { bonus: state.referralBonus }) : '',
      state.referralPercent > 0 ? T('referral_commission_text', { percent: state.referralPercent }) : ''
    ].filter(Boolean).join('<br>');
  }
}

function copyReferralLink() {
  const link = document.getElementById('referralLinkAnchor')?.href;
  if (!link) return;
  navigator.clipboard.writeText(link)
    .then(() => alert(T('copy_success')))
    .catch(() => alert(T('copy_fail')));
}

function copyDepositNumber() {
  const num = document.getElementById('depPlatformNum')?.innerText;
  if (!num || num === '—') return;
  navigator.clipboard.writeText(num)
    .then(() => alert(T('copy_success')))
    .catch(() => alert(T('copy_fail')));
}

// ---------- Leaderboard ----------
async function loadLeaderboard() {
  const res = await apiCall('/api/leaderboard');
  if (res && Array.isArray(res)) {
    const container = document.getElementById('leaderboardList');
    if (!container) return;
    const top5 = res.slice(0, 5);
    if (!top5.length) {
      container.innerHTML = `<div style="text-align:center;color:var(--sub);padding:10px">${T('noPlayers')}</div>`;
    } else {
      container.innerHTML = top5.map((p, idx) => {
  const phone = (p.phone || '').toString();
  const maskedPhone = phone.length > 4
    ? phone.slice(0, -4) + '****'
    : '****';
  return `
  <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.05)">
    <span>${idx+1}. ${p.full_name || p.username || 'Player'}</span>
    <span style="color:var(--gold)">${maskedPhone}</span>
  </div>
`;
}).join('');
    }
  }
}

// ---------- Recent Games ----------
async function loadRecentGames() {
  if (!state.user) return;
  const res = await apiCall(`/api/recent_games/${state.user.user_id}`);
  const container = document.getElementById('recentGamesList');
  if (!container) return;
  if (!res || !res.length) {
    container.innerHTML = `<div style="text-align:center;color:var(--sub);padding:10px">${T('noGames')}</div>`;
    return;
  }

  // Get owner cut from settings (cached)
  let ownerCut = 20; // default
  try {
    const cutResp = await apiCall('/api/settings/owner_cut_percent');
    if (cutResp && cutResp.value) ownerCut = parseInt(cutResp.value) || 20;
  } catch(e) {}

  // Only show last 3 games (the API returns latest first)
  const games = res.slice(0, 3);

  container.innerHTML = games.map(g => {
    let info = `Game #${g.id}`;
    if (g.cancelled) {
      info += ' ❌ Cancelled';
    } else if (g.status === 'finished') {
      const winners = g.winner_card_numbers || [];
      if (winners.length) {
        const prizePool = g.prize_pool || 0;
        const winnersPrize = prizePool * (100 - ownerCut) / 100;
        const perWinner = winnersPrize / winners.length;
        const winnerCards = winners.join(', #');
        info += ` | 🏆 Winner: Card #${winnerCards} | +${perWinner.toFixed(2)} ETB`;
      } else {
        info += ' | No winner';
      }
    } else {
      info += ` | ${g.status}`;
    }
    return `<div style="border-bottom:1px solid rgba(255,255,255,0.1);padding:8px">${info}</div>`;
  }).join('');
}

// ---------- Visibility change listener (resync when returning to page) ----------
document.addEventListener('visibilitychange', async () => {
  if (!document.hidden && state.gameId && state.user) {
    console.log('Page became visible – refreshing game state...');
    const requestedGameId = state.gameId;
    const res = await apiCall(`/api/game_state/${requestedGameId}?user_id=${state.user.user_id}`);
    if (state.gameId !== requestedGameId || !onGameScreen()) return; // game moved on while this was in flight — discard
    if (res && !res.error) {
      if (res.status === 'running' && !document.getElementById('pg-game').classList.contains('active')) {
        goPage('pg-game');
        updateGameUI(res);
      } else if (res.status === 'waiting' && !document.getElementById('pg-select').classList.contains('active')) {
        goPage('pg-select');
        await refreshGameInfo();
        startCountdownPolling();
      } else if (res.status === 'finished' && !document.getElementById('pg-winner').classList.contains('active')) {
        showWinner(res);
      }
    }
  }
});

// ---------- Initialization ----------
window.addEventListener('DOMContentLoaded', async () => {
  // --- 1. Show home screen immediately ---
  // Ensure the home screen is active (it should already have class "active" from HTML)
  // If not, activate it now.
  const homeScreen = document.getElementById('pg-home');
  if (homeScreen) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    homeScreen.classList.add('active');
  }
  // loadUser() below will redirect to pg-register if needed, which
  // correctly hides the navbar via goPage() — this just prevents a
  // one-frame flash of the navbar before that redirect happens.
  const navbar = document.querySelector('.navbar');
  if (navbar) navbar.style.display = 'none';

  // --- 2. Build UI elements that don't depend on user data ---
  buildDepositAmountGrid();
  await loadStakes();
  await loadCardCount();

  // --- 3. Load user data in the background and update UI ---
  await loadUser();
  renderUI();
  displayReferralInfo();
  loadLeaderboard();
  loadRecentGames();
  loadLatestNotification();

  // If user is not logged in (e.g., needs registration), the loadUser function will navigate to pg-register.
  // No need to call goPage again.
});

// Show the on-duty agent's payment numbers
let depositAgentId = null;
async function loadDepositAgent() {
  // Forget the previous agent so an old number is never shown
  depositAgentId = null;
  window.telebirrNumber = window.mpesaNumber = '';
  window.telebirrName = window.mpesaName = '';
  showAgentNumbers();
  const a = await apiCall('/api/deposit_account');
  if (a && a.agent_id) {
    depositAgentId = a.agent_id;
    window.telebirrNumber = a.telebirr || '';
    window.mpesaNumber = a.mpesa || '';
    window.telebirrName = a.telebirr_name || '';
    window.mpesaName = a.mpesa_name || '';
  } else {
    alert('Deposits are unavailable right now. Please try again later. / አሁን ገንዘብ ማስገባት አይቻልም። እባክዎ ቆይተው ይሞክሩ።');
  }
  showAgentNumbers();
  if (!window[selectedPlatform + 'Number']) selectedPlatform = window.telebirrNumber ? 'telebirr' : 'mpesa';
  selectPlatform(selectedPlatform || 'telebirr');
}
function showAgentNumbers() {
  for (const p of ['telebirr', 'mpesa']) {
    const num = window[p + 'Number'] || '';
    document.getElementById('platformBtn-' + p).style.display = num ? '' : 'none';
    document.getElementById(p + 'NumberPlaceholder').innerText = num;
  }
  document.getElementById('depPlatformNum').innerText = '—';
  showAccountName('');
}
// The name the player should see in Telebirr / M-Pesa before sending
function showAccountName(name) {
  document.getElementById('depAccountName').innerText = name ? '👤 ' + name : '';
  document.getElementById('depNameHint').hidden = !name;
}

import type { BotCategory, LanguageCode, RiskMode } from "@profithub/shared";

export interface Translations {
  appTitle: string;
  appSubtitle: string;
  balanceLabel: string;
  riskModeLabel: string;
  strategyFilterLabel: string;
  languageLabel: string;
  soundOn: string;
  soundOff: string;
  manageBots: string;
  settings: string;
  modeBackend: string;
  modeBrowser: string;
  derivLive: string;
  derivConnecting: string;
  marketsWarmed: string;
  heroHeading: string;
  confidenceLabel: string;
  targetDigit: string;
  signalDirection: string;
  growthRate: string;
  suggestedStake: string;
  stopLossRule: string;
  aiRationaleHeading: string;
  poweredBy: string;
  quantFallbackLabel: string;
  alternativesHeading: string;
  avoidWarningsHeading: string;
  honestyBannerTitle: string;
  honestyBannerBody: string;
  leaderboardHeading: string;
  searchBotsPlaceholder: string;
  showFilteredBots: string;
  colRank: string;
  colBotName: string;
  colCategory: string;
  colBestMarket: string;
  colScore: string;
  colStatus: string;
  colMartingale: string;
  colAction: string;
  inspectBtn: string;
  paperTrackerHeading: string;
  paperDisclaimer: string;
  storageLabel: string;
  noPaperTradesYet: string;
  colTrades: string;
  colWinRate: string;
  colMaxConsecLoss: string;
  colMaxDrawdown: string;
  colNetPnl: string;
  colAvgConf: string;
  recentPaperTrades: string;
  modalTitle: string;
  liveTickChart: string;
  digitFrequencyTitle: string;
  hottestDigit: string;
  coldestDigit: string;
  parityStreakTitle: string;
  repeatRateLabel: string;
  entropyLabel: string;
  priceIndicatorsTitle: string;
  entryChecklistTitle: string;
  close: string;
  botManagerTitle: string;
  addCustomBotTitle: string;
  botNameInput: string;
  categoryInput: string;
  targetMarketsInput: string;
  summaryInput: string;
  riskTierInput: string;
  minBalanceInput: string;
  addBotButton: string;
  settingsTitle: string;
  connectionModeTitle: string;
  backendUrlLabel: string;
  preferBrowserModeLabel: string;
  multiAiTitle: string;
  multiAiDesc: string;
  providerLabel: string;
  apiKeyLabel: string;
  modelLabel: string;
  enabledLabel: string;
  firebaseTitle: string;
  firebaseDesc: string;
  telegramTitle: string;
  telegramDesc: string;
  telegramEnabledLabel: string;
  telegramBotTokenLabel: string;
  telegramChatIdLabel: string;
  telegramMinConfLabel: string;
  telegramTestBtn: string;
  telegramTestingBtn: string;
  sessionTitle: string;
  sessionDesc: string;
  sessionPnlLabel: string;
  sessionPnlShort: string;
  rfRiskDisclaimerTitle: string;
  rfRiskDisclaimerBody: string;
  rfPaperJournalTitle: string;
  rfPaperJournalNote: string;
  rfPaperEmpty: string;
  rfPaperSettled: string;
  rfPaperWinRate: string;
  rfPaperBreakeven: string;
  rfPaperNetPnl: string;
  rfPaperAvgPayout: string;
  rfPaperTooSmall: string;
  rfPaperAboveBreakeven: string;
  rfPaperBelowBreakeven: string;
  sessionTargetLabel: string;
  sessionLossLimitLabel: string;
  sessionResetBtn: string;
  sessionStatusActive: string;
  sessionStatusProfitHit: string;
  sessionStatusLossHit: string;
  sessionModalProfitTitle: string;
  sessionModalProfitBody: string;
  sessionModalLossTitle: string;
  sessionModalLossBody: string;
  sessionModalAckBtn: string;
  saveSettingsBtn: string;
  riskModes: Record<RiskMode, string>;
  categories: Record<"ALL" | BotCategory, string>;
  statuses: Record<"READY" | "BUILDING" | "AVOID", string>;
  aiStatuses: Record<"RUN_BOT" | "WAIT_FOR_TRIGGER" | "HOLD_NO_EDGE" | "QUANT_ONLY", string>;
}

const EN: Translations = {
  appTitle: "ProfitHub AI Multi-Market Scanner",
  appSubtitle: "Real-Time Deriv Price Action & Last-Digit Bot Recommender",
  balanceLabel: "Balance ($)",
  riskModeLabel: "Risk Mode",
  strategyFilterLabel: "Strategy",
  languageLabel: "Language",
  soundOn: "Alerts On",
  soundOff: "Muted",
  manageBots: "Bots",
  settings: "API & Firebase",
  modeBackend: "Fastify Server",
  modeBrowser: "GitHub Pages / Browser WS",
  derivLive: "Deriv Live",
  derivConnecting: "Connecting Deriv...",
  marketsWarmed: "Markets Ready",
  heroHeading: "#1 Best Market × Bot Recommendation",
  confidenceLabel: "Confidence",
  targetDigit: "Target Digit",
  signalDirection: "Signal",
  growthRate: "Growth Rate",
  suggestedStake: "Suggested Stake",
  stopLossRule: "Stop Loss Rule",
  aiRationaleHeading: "AI Strategy Rationale",
  poweredBy: "Validated by",
  quantFallbackLabel: "Layer 1 Quant Engine (Fallback)",
  alternativesHeading: "Top Alternatives",
  avoidWarningsHeading: "Risk & Trap Warnings",
  honestyBannerTitle: "Statistical Honesty & Demo Account Notice",
  honestyBannerBody:
    "Deriv Synthetic Indices use cryptographically secure PRNGs. Short-term digit distributions and indicators reflect recent empirical samples only and NEVER guarantee future ticks. Always test any recommended bot on a Deriv Demo Account first.",
  leaderboardHeading: "Live ProfitHub Bot Compatibility Leaderboard",
  searchBotsPlaceholder: "Search 70+ bots or markets...",
  showFilteredBots: "Show risk-excluded bots",
  colRank: "#",
  colBotName: "Bot",
  colCategory: "Category",
  colBestMarket: "Best Market",
  colScore: "Fit Score",
  colStatus: "Status",
  colMartingale: "Recovery / Risk",
  colAction: "Deep Dive",
  inspectBtn: "Inspect",
  paperTrackerHeading: "Simulated Performance Tracker (Paper-Test ≥ 85%)",
  paperDisclaimer:
    "Paper trades simulate future Deriv ticks whenever confidence >= 85%. Simulated results do not guarantee real-money performance.",
  storageLabel: "Storage",
  noPaperTradesYet: "Waiting for first ≥ 85% signal to open a background paper trade...",
  colTrades: "Trades",
  colWinRate: "Win Rate",
  colMaxConsecLoss: "Max Loss Streak",
  colMaxDrawdown: "Max DD",
  colNetPnl: "Sim P&L",
  colAvgConf: "Avg Conf",
  recentPaperTrades: "Recent Simulated Trades",
  modalTitle: "Market & Bot Deep-Dive",
  liveTickChart: "Live Tick Price & Bollinger Bands (Last 50 Ticks)",
  digitFrequencyTitle: "0–9 Last-Digit Distribution",
  hottestDigit: "Hottest",
  coldestDigit: "Coldest",
  parityStreakTitle: "Even / Odd Parity & Streak",
  repeatRateLabel: "Repeat Rate",
  entropyLabel: "Entropy",
  priceIndicatorsTitle: "Price-Action & Volatility Metrics",
  entryChecklistTitle: "Bot Entry Condition Checklist",
  close: "Close",
  botManagerTitle: "Custom Bot & Catalog Manager",
  addCustomBotTitle: "Add New ProfitHub / Custom Bot",
  botNameInput: "Bot Name",
  categoryInput: "Category",
  targetMarketsInput: "Target Markets (comma-separated, e.g. R_10,R_100)",
  summaryInput: "Entry Strategy Summary",
  riskTierInput: "Risk Tier",
  minBalanceInput: "Min Recommended Balance ($)",
  addBotButton: "Add Bot to Catalog",
  settingsTitle: "Multi-AI Providers, Firebase & Connection Settings",
  connectionModeTitle: "Execution & Hosting Mode",
  backendUrlLabel: "Backend API URL (optional, leave empty on GitHub Pages)",
  preferBrowserModeLabel: "Run Deriv WebSocket + Quant Engine directly in browser",
  multiAiTitle: "Groq AI Risk Officer & Validation Engine",
  multiAiDesc:
    "Powered exclusively by Groq (qwen/qwen3.8-27b with auto-failover to openai/gpt-oss-120b & 20b). If no Groq key is set, the scanner falls back cleanly to Layer 1 Quant.",
  providerLabel: "Provider",
  apiKeyLabel: "API Key",
  modelLabel: "Model ID",
  enabledLabel: "Active",
  firebaseTitle: "Firebase Firestore Config (Paper Trade Storage)",
  firebaseDesc:
    "Paste your Firebase Web App config to persist paper trades to Firestore even when hosted statically on GitHub Pages.",
  telegramTitle: "Telegram Live Alert Bot",
  telegramDesc:
    "Receive Telegram notifications ONLY when a signal reaches 90%+ confirmation (15-min cooldown per pair).",
  telegramEnabledLabel: "Enable Telegram Signal Alerts",
  telegramBotTokenLabel: "Telegram Bot Token (from @BotFather)",
  telegramChatIdLabel: "Telegram Chat ID (from @userinfobot)",
  telegramMinConfLabel: "Minimum Confidence (%)",
  telegramTestBtn: "Send Test Alert",
  telegramTestingBtn: "Sending...",
  sessionTitle: "Session Profit Target & Auto-Stop",
  sessionDesc:
    "Set daily profit target and maximum loss limit ($) to lock in gains and prevent over-trading.",
  sessionPnlLabel: "Session P&L (paper, today) — moves by itself as auto paper trades settle",
  sessionPnlShort: "Paper P&L today",
  rfRiskDisclaimerTitle: "Risk warning — please read",
  rfRiskDisclaimerBody:
    "These signals are estimates from past price movement, not financial advice, and no signal can guarantee a win. Deriv Rise/Fall trades can lose the full stake. Paper-test first, and only ever risk money you can afford to lose.",
  rfPaperJournalTitle: "Paper Trade Journal (Rise/Fall)",
  rfPaperJournalNote:
    "Real recorded results of auto-opened CALL/PUT paper trades (opened when a bot recommendation reaches 85%+), over the loaded trade history — not a backtest. Simulated payout may differ from the live Deriv payout (typically ~1.88 per $1).",
  rfPaperEmpty:
    "No Rise/Fall paper trades recorded yet. They open automatically when a bot recommendation reaches 85%+.",
  rfPaperSettled: "Settled trades",
  rfPaperWinRate: "Actual win rate",
  rfPaperBreakeven: "Breakeven win rate",
  rfPaperNetPnl: "Net paper P&L",
  rfPaperAvgPayout: "Avg payout / $1",
  rfPaperTooSmall:
    "Not enough data yet — fewer than 100 settled trades, so this win rate can still be mostly luck. Keep paper-testing.",
  rfPaperAboveBreakeven: "Above breakeven so far",
  rfPaperBelowBreakeven: "Below breakeven so far",
  sessionTargetLabel: "Daily Profit Target ($)",
  sessionLossLimitLabel: "Daily Loss Limit ($)",
  sessionResetBtn: "Reset Session",
  sessionStatusActive: "SESSION ACTIVE",
  sessionStatusProfitHit: "PROFIT TARGET HIT",
  sessionStatusLossHit: "STOP LOSS HIT",
  sessionModalProfitTitle: "Session Goal Reached — Stop Trading Today!",
  sessionModalProfitBody:
    "Your daily profit target has been hit. Lock in your gains, close Deriv DBot, and step away from the market for today.",
  sessionModalLossTitle: "Daily Stop Loss Hit — Stop Trading Today!",
  sessionModalLossBody:
    "Your daily loss limit has been reached. Stop trading immediately to protect your capital and avoid emotional revenge trading.",
  sessionModalAckBtn: "Acknowledge & Pause",
  saveSettingsBtn: "Save & Apply",
  riskModes: {
    SAFE: "Safe (No >2x Martingale)",
    BALANCED: "Balanced",
    AGGRESSIVE: "Aggressive (All Bots)",
  },
  categories: {
    ALL: "All Strategies",
    ACCUMULATOR: "Accumulators",
    RISE_FALL: "Rise / Fall",
    HIGHER_LOWER: "Higher / Lower",
    OVER_UNDER: "Over / Under",
    EVEN_ODD: "Even / Odd",
    MATCHES_DIFFERS: "Matches / Differs",
    MIXED_ADAPTIVE: "Mixed / Adaptive",
  },
  statuses: {
    READY: "READY",
    BUILDING: "BUILDING",
    AVOID: "AVOID",
  },
  aiStatuses: {
    RUN_BOT: "RUN BOT",
    WAIT_FOR_TRIGGER: "WAIT FOR TRIGGER",
    HOLD_NO_EDGE: "HOLD — NO EDGE",
    QUANT_ONLY: "QUANT SIGNAL",
  },
};

const SI: Translations = {
  appTitle: "ProfitHub AI බහු-වෙළඳපොල ස්කෑනරය",
  appSubtitle: "සජීවී Deriv මිල චලන සහ අවසන් අංක විශ්ලේෂණ බොට් නිර්දේශකය",
  balanceLabel: "ගිණුම් ශේෂය ($)",
  riskModeLabel: "අවදානම් මට්ටම",
  strategyFilterLabel: "ක්‍රමවේදය",
  languageLabel: "භාෂාව",
  soundOn: "හඬ සක්‍රීයයි",
  soundOff: "නිහඬයි",
  manageBots: "බොට් කළමනාකරු",
  settings: "AI සහ Firebase සැකසුම්",
  modeBackend: "Fastify සර්වරය",
  modeBrowser: "GitHub Pages / බ්‍රවුසර් WS",
  derivLive: "Deriv සජීවීයි",
  derivConnecting: "Deriv සම්බන්ධ වෙමින්...",
  marketsWarmed: "වෙළඳපොල සූදානම්",
  heroHeading: "#1 හොඳම වෙළඳපොල × බොට් නිර්දේශය",
  confidenceLabel: "විශ්වාසනීයත්වය",
  targetDigit: "ඉලක්ක අංකය",
  signalDirection: "දිශාව",
  growthRate: "වර්ධන අනුපාතය",
  suggestedStake: "නිර්දේශිත මුදල",
  stopLossRule: "අලාභ නැවැත්වීමේ නීතිය",
  aiRationaleHeading: "AI උපායමාර්ගික පැහැදිලි කිරීම",
  poweredBy: "තහවුරු කළේ",
  quantFallbackLabel: "පළමු ස්ථර ප්‍රමාණාත්මක එන්ජිම",
  alternativesHeading: "විකල්ප නිර්දේශ",
  avoidWarningsHeading: "අවදානම් සහ උගුල් අනතුරු ඇඟවීම්",
  honestyBannerTitle: "සංඛ්‍යානමය අවංකභාවය සහ Demo ගිණුම් නිවේදනය",
  honestyBannerBody:
    "Deriv කෘත්‍රිම දර්ශක ක්‍රිප්ටෝග්‍රැෆික් අහඹු අංක (PRNG) මත ක්‍රියාත්මක වේ. කෙටි කාලීන අංක ව්‍යාප්ති අතීත දත්ත පමණක් පෙන්වන අතර අනාගත ටික් සහතික නොකරයි. සෑම විටම පළමුව Demo ගිණුමක පරීක්ෂා කරන්න.",
  leaderboardHeading: "සජීවී ProfitHub බොට් ගැලපුම් වගුව",
  searchBotsPlaceholder: "බොට් 70+ හෝ වෙළඳපොල සොයන්න...",
  showFilteredBots: "අවදානම් නිසා ඉවත් කළ බොට් පෙන්වන්න",
  colRank: "#",
  colBotName: "බොට් නාමය",
  colCategory: "වර්ගය",
  colBestMarket: "හොඳම වෙළඳපොල",
  colScore: "ගැලපීම",
  colStatus: "තත්ත්වය",
  colMartingale: "Recovery / අවදානම",
  colAction: "විස්තර",
  inspectBtn: "පරීක්ෂා කරන්න",
  paperTrackerHeading: "අනුකරණ කාර්යසාධන ලුහුබැඳීම (Paper-Test ≥ 85%)",
  paperDisclaimer:
    "විශ්වාසනීයත්වය >= 85% වන සෑම නිර්දේශයක්ම ඉදිරි ටික් මත පසුබිමෙන් පරීක්ෂා කෙරේ. මෙය සැබෑ ලාභ සහතික නොකරයි.",
  storageLabel: "ගබඩාව",
  noPaperTradesYet: "පළමු ≥ 85% සංඥාව පැමිණෙන තෙක් රැඳී සිටී...",
  colTrades: "ගනුදෙනු",
  colWinRate: "දිනුම් %",
  colMaxConsecLoss: "උපරිම පරාජ රැල්ල",
  colMaxDrawdown: "උපරිම DD",
  colNetPnl: "ශුද්ධ P&L",
  colAvgConf: "සාමාන්‍ය විශ්වාසය",
  recentPaperTrades: "මෑත අනුකරණ ගනුදෙනු",
  modalTitle: "වෙළඳපොල සහ බොට් ගැඹුරු විශ්ලේෂණය",
  liveTickChart: "සජීවී ටික් මිල සහ Bollinger කලාප (අවසන් ටික් 50)",
  digitFrequencyTitle: "0–9 අවසන් අංක ව්‍යාප්තිය",
  hottestDigit: "උණුසුම්ම",
  coldestDigit: "සීතලම",
  parityStreakTitle: "ඉරට්ටේ / ඔත්තේ අනුපාතය සහ රැල්ල",
  repeatRateLabel: "පුනරාවර්තන අනුපාතය",
  entropyLabel: "Entropy අගය",
  priceIndicatorsTitle: "මිල චලන සහ අස්ථාවරත්ව දර්ශක",
  entryChecklistTitle: "බොට් ප්‍රවේශ කොන්දේසි පිරික්සුම් ලැයිස්තුව",
  close: "වසන්න",
  botManagerTitle: "බොට් නාමාවලි කළමනාකරු",
  addCustomBotTitle: "නව ProfitHub / අභිරුචි බොට් එකක් එක් කරන්න",
  botNameInput: "බොට් නාමය",
  categoryInput: "කාණ්ඩය",
  targetMarketsInput: "ඉලක්ක වෙළඳපොල (උදා: R_10,R_100)",
  summaryInput: "උපායමාර්ගික සාරාංශය",
  riskTierInput: "අවදානම් මට්ටම",
  minBalanceInput: "අවම නිර්දේශිත ශේෂය ($)",
  addBotButton: "බොට් එක එක් කරන්න",
  settingsTitle: "Multi-AI සපයන්නන්, Firebase සහ සම්බන්ධතා සැකසුම්",
  connectionModeTitle: "ක්‍රියාත්මක වීමේ සහ Hosting ආකාරය",
  backendUrlLabel: "Backend API ලිපිනය (GitHub Pages සඳහා හිස්ව තබන්න)",
  preferBrowserModeLabel: "Deriv WebSocket සහ Quant Engine බ්‍රවුසරය තුළම ධාවනය කරන්න",
  multiAiTitle: "Groq AI Risk Officer සහ සත්‍යාපන එන්ජිම",
  multiAiDesc:
    "සම්පූර්ණයෙන්ම Groq මගින් ක්‍රියාත්මක වේ (qwen/qwen3.8-27b සහ ස්වයංක්‍රීය failover). Groq API යතුරක් නොමැති නම් Layer 1 Quant මත පදනම්ව ක්‍රියාත්මක වේ.",
  providerLabel: "සේවාව",
  apiKeyLabel: "API යතුර",
  modelLabel: "මොඩලය",
  enabledLabel: "සක්‍රීයයි",
  firebaseTitle: "Firebase Firestore සැකසුම් (Paper Trade ගබඩාව)",
  firebaseDesc:
    "GitHub Pages මත ධාවනය වන විට පවා Paper Trades සුරැකීමට ඔබේ Firebase Web App වින්‍යාසය ඇතුළත් කරන්න.",
  telegramTitle: "Telegram සජීවී සංඥා ඇඟවීම් බොට්",
  telegramDesc:
    "සංඥාව 90% හෝ ඊට වැඩි විශ්වාසනීයත්වයකින් තහවුරු වූ විට පමණක් Telegram වෙත පණිවිඩ ලැබේ (එකම යුගලයට මිනිත්තු 15ක විරාමයක් සහිතව).",
  telegramEnabledLabel: "Telegram සංඥා ඇඟවීම් සක්‍රීය කරන්න",
  telegramBotTokenLabel: "Telegram Bot Token (@BotFather වෙතින්)",
  telegramChatIdLabel: "Telegram Chat ID (@userinfobot වෙතින්)",
  telegramMinConfLabel: "අවම විශ්වාසනීයත්වය (%)",
  telegramTestBtn: "පරීක්ෂණ පණිවිඩයක් යවන්න",
  telegramTestingBtn: "යවමින් පවතී...",
  sessionTitle: "දෛනික ලාභ ඉලක්කය සහ Auto-Stop සීමාවන්",
  sessionDesc:
    "ලාභ ආරක්ෂා කරගැනීමට සහ අනවශ්‍ය ලෙස trade කිරීම වැළැක්වීමට දෛනික ලාභ ඉලක්කය සහ උපරිම අලාභ සීමාව ($) සකසන්න.",
  sessionPnlLabel: "අද Session P&L (paper) — auto paper ගනුදෙනු අවසන් වන විට තනිවම වෙනස් වේ",
  sessionPnlShort: "අද Paper P&L",
  rfRiskDisclaimerTitle: "අවදානම් අනතුරු ඇඟවීම — කරුණාකර කියවන්න",
  rfRiskDisclaimerBody:
    "මෙම සංඥා අතීත මිල චලනය මත පදනම් වූ ඇස්තමේන්තු පමණි; මෙය මූල්‍ය උපදෙස් නොවේ, කිසිම සංඥාවකට දිනුම සහතික කළ නොහැක. Deriv Rise/Fall ගනුදෙනුවකදී සම්පූර්ණ මුදලම අහිමි විය හැක. පළමුව paper-test කරන්න; අහිමි වුවහොත් දරාගත හැකි මුදලක් පමණක් යොදවන්න.",
  rfPaperJournalTitle: "Paper Trade වාර්තාව (Rise/Fall)",
  rfPaperJournalNote:
    "ස්වයංක්‍රීයව විවෘත වූ CALL/PUT paper ගනුදෙනුවල (බොට් නිර්දේශය 85%+ වූ විට) සැබෑ වාර්තාගත ප්‍රතිඵල, පූරණය වූ ඉතිහාසය පුරා — මෙය backtest එකක් නොවේ. අනුකරණ payout එක සජීවී Deriv payout එකට (සාමාන්‍යයෙන් $1 කට ~1.88) වෙනස් විය හැක.",
  rfPaperEmpty:
    "තවම Rise/Fall paper ගනුදෙනු වාර්තා වී නැත. බොට් නිර්දේශය 85%+ වූ විට ඒවා ස්වයංක්‍රීයව විවෘත වේ.",
  rfPaperSettled: "අවසන් වූ ගනුදෙනු",
  rfPaperWinRate: "සැබෑ දිනුම් අනුපාතය",
  rfPaperBreakeven: "Breakeven දිනුම් අනුපාතය",
  rfPaperNetPnl: "ශුද්ධ paper P&L",
  rfPaperAvgPayout: "සාමාන්‍ය payout / $1",
  rfPaperTooSmall:
    "තවම දත්ත ප්‍රමාණවත් නැත — අවසන් වූ ගනුදෙනු 100ට අඩු බැවින් මෙම දිනුම් අනුපාතය බොහෝ දුරට වාසනාව විය හැක. paper-test කිරීම දිගටම කරන්න.",
  rfPaperAboveBreakeven: "දැනට breakeven එකට වඩා ඉහළයි",
  rfPaperBelowBreakeven: "දැනට breakeven එකට වඩා පහළයි",
  sessionTargetLabel: "දෛනික ලාභ ඉලක්කය ($)",
  sessionLossLimitLabel: "දෛනික අලාභ සීමාව ($)",
  sessionResetBtn: "Session අලුතින් අරඹන්න",
  sessionStatusActive: "ක්‍රියාත්මකයි",
  sessionStatusProfitHit: "ලාභ ඉලක්කය සම්පූර්ණයි",
  sessionStatusLossHit: "අලාභ සීමාවට ළඟා විය",
  sessionModalProfitTitle: "අද දවසේ ඉලක්කය සම්පූර්ණයි — අදට වෙළඳාම නවත්වන්න!",
  sessionModalProfitBody:
    "ඔබේ දෛනික ලාභ ඉලක්කය සපුරා ඇත. ලබාගත් ලාභය ආරක්ෂා කරගෙන Deriv DBot නවත්වා අදට විවේක ගන්න.",
  sessionModalLossTitle: "දෛනික අලාභ සීමාව ඉක්මවිය — වෙළඳාම නවත්වන්න!",
  sessionModalLossBody:
    "ඔබේ ගිණුම් ශේෂය ආරක්ෂා කරගැනීම සඳහා වහාම වෙළඳාම නවත්වන්න. පාඩු පියවා ගැනීමට උත්සාහ නොකරන්න.",
  sessionModalAckBtn: "තේරුණා — නවත්වන්න",
  saveSettingsBtn: "සුරැක යොදන්න",
  riskModes: {
    SAFE: "ආරක්ෂිත (2x ට වැඩි Martingale නැත)",
    BALANCED: "සමතුලිත",
    AGGRESSIVE: "ආක්‍රමණශීලී (සියලුම බොට්)",
  },
  categories: {
    ALL: "සියලුම උපායමාර්ග",
    ACCUMULATOR: "Accumulators",
    RISE_FALL: "Rise / Fall",
    HIGHER_LOWER: "Higher / Lower",
    OVER_UNDER: "Over / Under",
    EVEN_ODD: "Even / Odd",
    MATCHES_DIFFERS: "Matches / Differs",
    MIXED_ADAPTIVE: "මිශ්‍ර / අනුවර්තන",
  },
  statuses: {
    READY: "සූදානම්",
    BUILDING: "සැකසෙමින්",
    AVOID: "මඟහරින්න",
  },
  aiStatuses: {
    RUN_BOT: "බොට් ක්‍රියාත්මක කරන්න",
    WAIT_FOR_TRIGGER: "සංඥාව එනතුරු රැඳෙන්න",
    HOLD_NO_EDGE: "නවත්වන්න — වාසියක් නැත",
    QUANT_ONLY: "QUANT සංඥාව",
  },
};

export function getTranslations(lang: LanguageCode): Translations {
  return lang === "si" ? SI : EN;
}

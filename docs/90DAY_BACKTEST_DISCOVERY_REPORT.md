# 90-Day Multi-Market Over/Under Rule Discovery & Out-of-Sample Validation Report

**Generated:** `2026-12-31T08:27:42Z`  
**Dataset:** `data-90day/` (19 Deriv Synthetic Markets · `120,502,012` ticks · 90.0000 UTC days)  
**Machine-Readable Results:** [`docs/90day_backtest_results.json`](./90day_backtest_results.json)  
**Rule Engine:** `@profithub/shared` (`shared/src/RuleAnalyzer.ts` & `shared/src/RuleTrainer.ts`)

---

## 1. සිංහල සාරාංශය (Sinhala Executive Summary)

### පරීක්ෂණයේ අරමුණ සහ ක්‍රමවේදය
Deriv කෘත්‍රිම වෙළඳපොළවල් (**19 Synthetic Markets**) සඳහා දින **90** ක් පුරා රැස් කළ ටික් දත්ත **`120,502,012`** ක් (`data-90day/`) භාවිතා කරමින්, Over0–Over3 සහ Under6–Under9 කොන්ත්‍රාත් සඳහා (`1t` සහ `5t` කාලසීමා යටතේ) දිනකට අවම වශයෙන් ගනුදෙනු ~1+ ක් ලබාදෙන ස්ථාවර රීති (trading rules) පවතීද යන්න විද්‍යාත්මකව පරීක්ෂා කරන ලදී.

Overfitting (දත්ත වලට අනවශ්‍ය ලෙස ගැලපී අසත්‍ය ලාභ පෙන්වීම) වැළැක්වීම සඳහා කාලානුක්‍රමිකව දැඩි කොටස් 3 කට දත්ත වෙන් කරන ලදී:
1. **Train (දින 1–45 | 2026-09-26 සිට 2026-11-10 UTC):** රීති සෙවීම සහ පෙරහන් කිරීම — මෙම කොටසේදී වෙළඳපොළවල් 19 පුරා මුළු කල්පිතයන් **`M_search = 6,439,849`** ක් පරීක්ෂා කෙරිණි.
2. **Validation (දින 46–70 | 2026-11-10 සිට 2026-12-05 UTC):** Train වලින් ඉදිරියට පැමිණි හොඳම රීති **`M_val = 7,600`** ක් පරීක්ෂා කර, ඉන් හොඳම රීති **`K = 100`** ක් (shortlist) අගුළු දමන ලදී (frozen shortlist).
3. **Unseen Holdout Test (දින 71–90 | 2026-12-05 සිට 2026-12-25 UTC):** සෙවුම් ක්‍රියාවලියට **කිසිසේත්ම නිරාවරණය නොකළ (completely unseen)** අවසාන දින 20 මත ඉහත frozen රීති `K = 100` එක් වරක් පමණක් පරීක්ෂා කෙරිණි. සියලු ගණනය කිරීම් **Non-Overlapping** (එක ගනුදෙනුවක් අවසන් වන තෙක් ඊළඟ ගනුදෙනුවට ඇතුළු නොවන, සජීවී `Custom · AI Rules Trader` හැසිරීමට සමාන) ක්‍රමයට සිදු කරන ලදී.

### ප්‍රධාන සොයාගැනීම් සහ අවංක විග්‍රහය
* **Validation වලින් Holdout වෙත විශාල පිරිහීම (Decay / Overfitting):** Validation (දින 46–70) කොටසේදී ඉහළම ලකුණු ගත් රීති 100 හි සාමාන්‍ය break-even z-score අගය **`+2.30`** ක් වුවද, අවසාන Holdout (දින 71–90) මත එම සාමාන්‍යය **`-0.52`** දක්වා පහත වැටුණි. රීති 100 න් **73 ක්ම (`73%`)** Holdout හිදී break-even මට්ටමට වඩා පහළින් පාඩු ලැබූ අතර, එම රීති 100 ම එකට `$1` කින් ක්‍රියාත්මක කළේ නම් මුළු Holdout පාඩුව **`-$1,327.18`** කි. මෙය Deriv synthetic indices හි ඇති අහඹු (PRNG) ස්වභාවය නිසා ඓතිහාසික රටා බොහෝමයක් අනාගතයේදී ක්‍රියා නොකරන බව තහවුරු කරයි.
* **Holdout කඩඉම ජයගත් එකම රීතිය (`K = 100` Bonferroni පරීක්ෂාව):**
  * **වෙළඳපොළ / කොන්ත්‍රාත්තුව / කාලය:** `R_50` · `Under8` · **`5t` (ticks 5)**
  * **රීතිය:** `(d0+d1)%10=1 & d0==d[-2] & hourUTC=1`
  * **Unseen Holdout (දින 71–90) ප්‍රතිඵල:** ගනුදෙනු **`326`** (දිනකට **`16.30`**), ජයග්‍රහණ **`287`** (**`88.04%`**, break-even `80.97%` ට වඩා ඉහළින්), `$1` stake යටතේ P&L **`+$28.44`**, `z_base = 3.63`, `z_be = 3.25`, `p_bonf_holdout_be = 0.0416` (`< 0.05`).
  * **Train සහ Validation ස්ථාවරත්වය:** Train (දින 1–45) = `703` trades, `84.78%`, `+$33.06` (`z_be = 2.57`); Validation (දින 46–70) = `434` trades, `85.48%`, `+$24.19` (`z_be = 2.39`).
* **ගෝලීය සංඛ්‍යාන අවවාදය (Global Multiple-Testing Caution):** මෙම රීතිය අපගේ පූර්ව-ලියාපදිංචි Holdout shortlist කඩඉම (`K = 100`, `p_bonf_holdout_be = 0.0416 < 0.05`) සමත් වුවද, මුළු සෙවුම් අවකාශය වන **`M_search = 6,439,849`** සඳහා අතිශය දැඩි Global Bonferroni නිවැරදි කිරීම යෙදූ විට `p_bonf_global_be = 1.00` වේ (`4.16e-4 × 6,439,849 > 1`). එනම් කල්පිත මිලියන 6.44 ක් පරීක්ෂා කිරීමේදී අහම්බෙන් හෝ මෙවැනි එක් රීතියක් මතුවීමේ සම්භාවිතාව බැහැර කළ නොහැක. **Deriv කිසිදු රීතියක් සඳහා ස්ථිර දෛනික ලාභ සහතික නොකරයි.**

### `$1` Stake යථාර්ථවාදී අපේක්ෂාව සහ Demo පරීක්ෂණ උපදෙස්
* **යථාර්ථවාදී `$1` P&L:** `R_50 Under8` හි දිනකට ගනුදෙනු `~16` ක් (UTC පැය `01:00–01:59` ඇතුළත පමණක්) සිදුවන අතර, Holdout හි දින 20 ටම ලැබුණු ශුද්ධ ලාභය `$28.44` කි (දිනකට සාමාන්‍යය `~$1.42`, නමුත් එක් පරාජයකින් `-$1.00` අඩු වන අතර එක් ජයග්‍රහණයකින් ලැබෙන්නේ `+$0.235` කි; එනම් එක් පරාජයක් පියවා ගැනීමට ජයග්‍රහණ ~4.26 ක් අවශ්‍ය වේ).
* **RTDB යෙදවීම සහ ආරක්ෂාව:** `R_50_Under8_77b26b6ba2297427` රීතිය පමණක් Firebase RTDB `/ou_rules` වෙත **`active: false`** (අක්‍රිය තත්ත්වයෙන්) ඇතුළත් කර ඇත. සෙසු ඔප්පු නොවූ රීති කිසිවක් (0) ඇතුළත් කර නොමැත.
* **භාවිතයට පෙර අනිවාර්ය පියවර:** `Custom · AI Rules Trader` හි පෙරනිමි කාලසීමාව **`1t`** වේ. මෙම රීතිය වලංගු වී ඇත්තේ **`5t`** සඳහා පමණක් බැවින්, **සක්‍රිය කිරීමට පෙර Duration අගය `5t` ලෙස වෙනස් කර, අවම වශයෙන් දින 7–14 ක් Deriv Demo ගිණුමක පරීක්ෂා කරන්න.** සැබෑ මුදල් යෙදවීමට පෙර Demo ප්‍රතිඵල break-even (`80.97%`) ට ඉහළින් පවතීදැයි නිරීක්ෂණය කරන්න.

---

## 2. English Technical Methodology & Deriv Baselines

### 2.1 Dataset & Exact 3-Way Chronological Split
All 19 Deriv synthetic markets in `data-90day/` share the exact same UTC window (`start_epoch = 1790457791`, spanning `7,776,000` seconds = `90.0000` UTC days):
- **1-Second Markets (12 markets, `step_seconds = 1`, ~7.77M ticks each):** `1HZ10V`, `1HZ15V`, `1HZ25V`, `1HZ30V`, `1HZ50V`, `1HZ75V`, `1HZ90V`, `1HZ100V`, `JD10`, `JD25`, `JD50`, `JD75`.
- **2-Second Markets (7 markets, `step_seconds = 2`, ~3.89M ticks each):** `R_10`, `R_25`, `R_50`, `R_75`, `R_100`, `RDBEAR`, `RDBULL`.
- **Total Ticks Analyzed:** **`120,502,012`** ticks across 19 markets.

| Split | Days | Duration | Start Epoch (`>=`) | End Epoch (`<`) | UTC Window | Role |
| :--- | :---: | :---: | :---: | :---: | :--- | :--- |
| **Train** | Days 1–45 | 45 days | `1790457791` | `1794345791` | `2026-09-26T21:23:11Z` → `2026-11-10T21:23:11Z` | Exhaustive 3-stage bitset search & non-overlapping filtering |
| **Validation** | Days 46–70 | 25 days | `1794345791` | `1796505791` | `2026-11-10T21:23:11Z` → `2026-12-05T21:23:11Z` | Independent ranking & selection of frozen shortlist (`K = 100`) |
| **Unseen Holdout** | Days 71–90 | 20 days | `1796505791` | `1798233791` | `2026-12-05T21:23:11Z` → `2026-12-25T21:23:11Z` | Single-pass final audit on frozen shortlist (zero leakage) |

**Anti-Leakage Invariants:**
1. Settlement boundary enforcement (`epoch[i + durationTicks] < splitEndEpoch`) prevents trades near split boundaries from settling across splits.
2. Phase 1 (`searchMarketTrainAndVal`) never evaluates or inspects Holdout ticks (`epoch >= 1796505791`). The frozen shortlist (`K = 100`) was locked strictly from Validation `z_be` before Phase 2 loaded Holdout outcomes.

### 2.2 Search Space & Hypothesis Counts
The atomic pool consists of **`183`** mutually compatible clauses per market in strict `shared/src/RuleAnalyzer.ts` grammar (`DIGIT_EQ_OFFSET` `d0==d[-k]`, `DIGIT_AT_OFFSET` `d[-k]=x`, `DIGIT_PARITY` `d[-k] even/odd`, `DIGIT_SUM_MOD10` `(d0+d1)%10=r`, `WINDOW_DIGIT_REGIME` `<d>s in 30t/100t/1000t <zero|low|high>`, `HOUR_UTC`, `SECOND_RANGE`), evaluated across `8` contracts × `2` durations (`1t`, `5t`) = `16` contract-duration pairs per market:
- **Stage A (1-clause):** All `183` atoms × `16` pairs = `2,928` hypotheses/market.
- **Stage B (2-clause):** All conflict-free pairs `(A, B)` across the `183` atoms.
- **Stage C (3-clause):** Conflict-free triples from top-24 atoms + prefix expansion of top-20 2-clause pairs against all `183` atoms to capture selective (`>= 35` Train trades, `~0.78+/day`) multi-clause regimes.
- **Exact Hypothesis Counts:**
  - **`M_search = 6,439,849`** total `(market, contract, duration, rule)` hypotheses evaluated on Train across all 19 markets.
  - **`M_val = 7,600`** promoted candidates (`19 markets × 16 pairs × 25` top Train candidates per bucket) evaluated on Validation.
  - **`M_holdout = K = 100`** frozen candidates (`#1` Validation candidate per market across all 19 markets + top global Validation ranks up to `100`, filtered to `valTrades >= 15`) evaluated in a single pass on Days 71–90 Holdout.

### 2.3 Deriv Theoretical Baselines & Payout Break-Even (`CONTRACT_EST_PAYOUT_PROFIT_MULT`)
From `shared/src/RuleAnalyzer.ts` and `shared/src/RuleTrainer.ts` (`m` applies identically to `1t` and `5t`; `$1` stake P&L = `wins * m - losses * 1.0`):

| Contract | Type | Barrier | Win Condition | Theoretical `p0` | Profit Mult (`m` on `$1`) | Break-Even `p_be = 1/(1+m)` | Required Edge (`p_be - p0`) |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| `Over0` | `DIGITOVER` | `0` | `exitDigit > 0` | `90.00%` | `0.095` | `91.32%` (`91.3242%`) | `+1.3242 pp` |
| `Over1` | `DIGITOVER` | `1` | `exitDigit > 1` | `80.00%` | `0.235` | `80.97%` (`80.9717%`) | `+0.9717 pp` |
| `Over2` | `DIGITOVER` | `2` | `exitDigit > 2` | `70.00%` | `0.408` | `71.02%` (`71.0227%`) | `+1.0227 pp` |
| `Over3` | `DIGITOVER` | `3` | `exitDigit > 3` | `60.00%` | `0.639` | `61.01%` (`61.0128%`) | `+1.0128 pp` |
| `Under6` | `DIGITUNDER` | `6` | `exitDigit < 6` | `60.00%` | `0.639` | `61.01%` (`61.0128%`) | `+1.0128 pp` |
| `Under7` | `DIGITUNDER` | `7` | `exitDigit < 7` | `70.00%` | `0.408` | `71.02%` (`71.0227%`) | `+1.0227 pp` |
| `Under8` | `DIGITUNDER` | `8` | `exitDigit < 8` | `80.00%` | `0.235` | `80.97%` (`80.9717%`) | `+0.9717 pp` |
| `Under9` | `DIGITUNDER` | `9` | `exitDigit < 9` | `90.00%` | `0.095` | `91.32%` (`91.3242%`) | `+1.3242 pp` |

### 2.4 Every-Tick vs Non-Overlapping Execution Control
Live `Custom · AI Rules Trader` (`frontend/src/app/over-under/page.tsx`) maintains `inFlightCustomRuleRef`, blocking re-entry on a rule until its active `1t` or `5t` contract settles. Evaluating every consecutive triggering tick (especially on persistent `100t`/`1000t` regime or `hourUTC` rules with `5t` duration) artificially multiplies `N` and inflates `z` via autocorrelation. Consequently, **all Train promotion, Validation ranking, Holdout gating, and P&L calculations enforce strict non-overlapping execution (`nextAllowedEntryIdx = i + durationTicks`)**. For example, candidate #3 (`1HZ90V Under8 [5t]`) had `344` every-tick Holdout triggers (`80.23%`, `-$3.14` P&L) vs `167` non-overlapping trades (`85.63%`, `+$9.60` P&L); only non-overlapping metrics govern gating.

---

## 3. Unseen Holdout (Days 71–90) Results

### 3.1 Aggregate Holdout Behavior & Out-of-Sample Decay Evidence
Across all `K = 100` frozen Validation-selected candidates evaluated on the unseen 20-day Holdout:
- **Mean `z_be` collapse:** Dropped from **`+2.2957`** on Validation (Days 46–70) to **`-0.5173`** on Holdout (Days 71–90).
- **Win/Loss distribution:** `55/100` beat theoretical `p0`, only **`27/100`** beat break-even `p_be` (`73/100` had `z_be <= 0`), and combined Holdout P&L across all 100 shortlisted rules at `$1`/trade was **`-$1,327.18`**.
- **Significance survival:** `9/100` had raw `p_one_base < 0.05`, **`2/100`** had raw `p_one_be < 0.05`, **`1/100`** cleared the Holdout shortlist Bonferroni gate (`p_bonf_holdout_be < 0.05` over `K = 100`), and **`0/100`** cleared global Bonferroni correction over `M_search = 6,439,849`.

**Examples of Severe Validation-to-Holdout Overfitting / Regime Decay:**
- **`valRank #1`** (`JD10 Under6 1t` `"0s in 1000t high & 5s in 1000t high & d[-2] odd"`): Train `z_be = +4.55`, Val `z_be = +4.12` (`53,463` trades) → Holdout collapsed to `2,872` trades (`z_be = +0.91`, `p_one_be = 0.187`, `p_bonf_holdout_be = 1.00`).
- **`valRank #2`** (`JD10 Under7 1t` `"0s in 1000t high & 5s in 1000t high"`): Train `z_be = +3.84`, Val `z_be = +3.73` (`109,972` trades) → Holdout collapsed to `5,714` trades, `70.72%` (`z_be = -0.50`, `-$24.27`).
- **`valRank #13`** (`1HZ50V Over2 1t` `"5s in 1000t low & 6s in 30t zero & 8s in 30t high"`): Train `z_be = +2.75`, Val `z_be = +2.75` → Holdout collapsed to `729` trades, `67.08%` (`z_be = -2.35`, `-$40.49`).
- **`valRank #94`** (`JD10 Under6 1t` `"5s in 1000t high & 7s in 1000t low"`): Train `z_be = +4.84`, Val `z_be = +1.90` → Holdout collapsed to `17,178` trades, `60.02%` (`z_be = -2.66`, **`-$278.27`**).

### 3.2 Top 30 Shortlisted Candidates on Unseen Holdout (Sorted by Holdout `z_be`)

All figures below are **non-overlapping** trades on unseen Days 71–90 Holdout (`20` UTC days). `p0` and `p_be` are shown as percentages; `p_bonf_holdout` adjusts over `K = 100`, `p_bonf_global_be` adjusts over `M_search = 6,439,849`, and `q_bh` is Benjamini-Hochberg FDR across `K = 100`.

| Hold Rank | Val Rank | Market | Contract | Dur | Rule Text | Train N | Val N | Hold N | Hold /Day | Hold Win% | `p0` | `p_be` | `zBase` | `zBe` | `p_one` (Base) | `p_one` (BE) | `p_bonf_hold` (Base) | `p_bonf_hold` (BE) | `p_bonf_glob` (BE) | `q_bh` (Base) | `q_bh` (BE) | Hold `$1` P&L | Gate |
| :---: | :---: | :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1** | 29 | `R_50` | `Under8` | `5t` | `(d0+d1)%10=1 & d0==d[-2] & hourUTC=1` | 703 | 434 | 326 | 16.30 | 88.04% | 80.00% | 80.97% | +3.63 | +3.25 | 8.47e-5 | 4.16e-4 | **8.47e-3** | **4.16e-2** | 1.00 | 8.47e-3 | 4.16e-2 | **+$28.44** | **PASS** |
| 2 | 71 | `1HZ15V` | `Over3` | `5t` | `8s in 30t zero & d[-2]=1 & hourUTC=2` | 476 | 344 | 254 | 12.70 | 66.93% | 60.00% | 61.01% | +2.25 | +1.93 | 1.36e-2 | 2.99e-2 | 1.00e+0 | 1.00e+0 | 1.00 | 3.28e-1 | 9.96e-1 | +$24.63 | FAIL |
| 3 | 49 | `1HZ90V` | `Under8` | `5t` | `1s in 100t high & 1s in 30t zero & d[-2] even` | 366 | 175 | 167 | 8.35 | 85.63% | 80.00% | 80.97% | +1.82 | +1.53 | 3.87e-2 | 7.22e-2 | 1.00e+0 | 1.00e+0 | 1.00 | 4.29e-1 | 9.96e-1 | +$9.60 | FAIL |
| 4 | 22 | `JD25` | `Under9` | `1t` | `1s in 30t zero & 2s in 30t zero & d[-0]=9` | 535 | 316 | 322 | 16.10 | 93.17% | 90.00% | 91.32% | +1.89 | +1.18 | 3.09e-2 | 1.40e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 3.86e-1 | 9.96e-1 | +$6.50 | FAIL |
| 5 | 4 | `JD10` | `Under6` | `1t` | `0s in 1000t high & 5s in 1000t high & d[-3] even` | 92227 | 56540 | 2832 | 141.60 | 62.08% | 60.00% | 61.01% | +2.26 | +1.16 | 1.25e-2 | 1.27e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 3.28e-1 | 9.96e-1 | +$49.36 | FAIL |
| 6 | 39 | `1HZ30V` | `Over1` | `1t` | `1s in 1000t high & 5s in 1000t high & hourUTC=15` | 175 | 56 | 73 | 3.65 | 86.30% | 80.00% | 80.97% | +1.35 | +1.16 | 1.12e-1 | 1.56e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 8.77e-1 | 9.96e-1 | +$4.80 | FAIL |
| 7 | 21 | `JD10` | `Under6` | `1t` | `0s in 1000t high & 5s in 1000t high & d[-0] even` | 92291 | 56514 | 2848 | 142.40 | 61.90% | 60.00% | 61.01% | +2.07 | +0.97 | 1.98e-2 | 1.70e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 3.28e-1 | 9.96e-1 | +$41.56 | FAIL |
| 8 | 1 | `JD10` | `Under6` | `1t` | `0s in 1000t high & 5s in 1000t high & d[-2] odd` | 87119 | 53463 | 2872 | 143.60 | 61.84% | 60.00% | 61.01% | +2.01 | +0.91 | 2.30e-2 | 1.87e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 3.28e-1 | 9.96e-1 | +$38.86 | FAIL |
| 9 | 32 | `RDBEAR` | `Over2` | `1t` | `4s in 1000t high & d[-3]=8 & hourUTC=3` | 850 | 201 | 348 | 17.40 | 72.99% | 70.00% | 71.02% | +1.22 | +0.81 | 1.23e-1 | 2.28e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 8.77e-1 | 9.96e-1 | +$9.63 | FAIL |
| 10 | 5 | `R_100` | `Over3` | `5t` | `2s in 30t zero & d[-4]=1 & hourUTC=21` | 238 | 155 | 124 | 6.20 | 63.71% | 60.00% | 61.01% | +0.84 | +0.62 | 2.27e-1 | 3.02e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$5.48 | FAIL |
| 11 | 44 | `1HZ15V` | `Under7` | `5t` | `5s in 30t zero & 7s in 30t zero & hourUTC=16` | 78 | 39 | 25 | 1.25 | 76.00% | 70.00% | 71.02% | +0.65 | +0.55 | 3.41e-1 | 3.83e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$1.75 | FAIL |
| 12 | 33 | `R_10` | `Under7` | `5t` | `d[-3]=5 & hourUTC=20 & second 30-39` | 1125 | 583 | 497 | 24.85 | 72.03% | 70.00% | 71.02% | +0.99 | +0.50 | 1.74e-1 | 3.30e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$7.06 | FAIL |
| 13 | 3 | `JD10` | `Under6` | `1t` | `0s in 1000t high & 5s in 1000t high` | 179404 | 109972 | 5714 | 285.70 | 61.32% | 60.00% | 61.01% | +2.04 | +0.48 | 2.11e-2 | 3.20e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 3.28e-1 | 9.96e-1 | +$29.06 | FAIL |
| 14 | 42 | `R_75` | `Under8` | `1t` | `0s in 30t high & 4s in 100t low & hourUTC=3` | 743 | 596 | 354 | 17.70 | 81.92% | 80.00% | 80.97% | +0.90 | +0.46 | 2.02e-1 | 3.54e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$4.15 | FAIL |
| 15 | 79 | `R_75` | `Over0` | `5t` | `(d0+d1)%10=5 & 9s in 30t high & hourUTC=2` | 444 | 222 | 181 | 9.05 | 92.27% | 90.00% | 91.32% | +1.02 | +0.45 | 1.88e-1 | 3.88e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$1.87 | FAIL |
| 16 | 38 | `RDBULL` | `Under6` | `5t` | `1s in 100t low & 5s in 30t zero & hourUTC=22` | 85 | 38 | 34 | 1.70 | 64.71% | 60.00% | 61.01% | +0.56 | +0.44 | 3.54e-1 | 4.00e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$2.06 | FAIL |
| 17 | 54 | `R_10` | `Over3` | `1t` | `7s in 30t low & 8s in 30t zero & hourUTC=6` | 389 | 239 | 217 | 10.85 | 62.21% | 60.00% | 61.01% | +0.67 | +0.36 | 2.77e-1 | 3.87e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$4.27 | FAIL |
| 18 | 34 | `R_75` | `Over3` | `5t` | `2s in 30t low & 5s in 30t zero & d[-2]=2` | 313 | 169 | 136 | 6.80 | 62.50% | 60.00% | 61.01% | +0.60 | +0.36 | 3.07e-1 | 3.97e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$3.31 | FAIL |
| 19 | 30 | `JD75` | `Under8` | `1t` | `(d0+d1)%10=3 & 1s in 100t high & 1s in 30t zero` | 128 | 81 | 69 | 3.45 | 82.61% | 80.00% | 80.97% | +0.54 | +0.35 | 3.58e-1 | 4.36e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$1.39 | FAIL |
| 20 | 97 | `R_75` | `Over2` | `5t` | `4s in 100t low & d[-2]=1 & hourUTC=11` | 715 | 330 | 336 | 16.80 | 71.73% | 70.00% | 71.02% | +0.69 | +0.28 | 2.66e-1 | 4.14e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$3.33 | FAIL |
| 21 | 62 | `R_25` | `Over2` | `1t` | `2s in 30t high & 3s in 1000t high & second 50-59` | 1522 | 858 | 782 | 39.10 | 71.48% | 70.00% | 71.02% | +0.91 | +0.28 | 1.94e-1 | 4.05e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$5.07 | FAIL |
| 22 | 27 | `JD10` | `Under6` | `1t` | `0s in 1000t high & 5s in 1000t high & 7s in 1000t low` | 102101 | 69065 | 945 | 47.25 | 61.38% | 60.00% | 61.01% | +0.86 | +0.23 | 2.03e-1 | 4.23e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$5.62 | FAIL |
| 23 | 15 | `JD10` | `Under6` | `1t` | `5s in 1000t high & 7s in 1000t low & d[-1] odd` | 98775 | 68615 | 8581 | 429.05 | 61.12% | 60.00% | 61.01% | +2.12 | +0.21 | 1.72e-2 | 4.21e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 3.28e-1 | 9.96e-1 | +$15.56 | FAIL |
| 24 | 75 | `1HZ10V` | `Under6` | `1t` | `1s in 1000t high & 4s in 30t zero & hourUTC=4` | 561 | 202 | 283 | 14.15 | 61.48% | 60.00% | 61.01% | +0.51 | +0.16 | 3.28e-1 | 4.61e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$2.19 | FAIL |
| 25 | 19 | `R_10` | `Over2` | `1t` | `(d0+d1)%10=2 & hourUTC=9 & second 10-19` | 1350 | 806 | 620 | 31.00 | 71.29% | 70.00% | 71.02% | +0.70 | +0.15 | 2.57e-1 | 4.62e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$2.34 | FAIL |
| 26 | 88 | `JD50` | `Over1` | `1t` | `2s in 30t zero & 8s in 1000t low & hourUTC=14` | 255 | 306 | 240 | 12.00 | 81.25% | 80.00% | 80.97% | +0.48 | +0.11 | 3.48e-1 | 4.96e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | +$0.82 | FAIL |
| 27 | 57 | `JD75` | `Over3` | `1t` | `3s in 1000t low & 5s in 1000t low & d[-1] even` | 67737 | 27139 | 3510 | 175.50 | 61.08% | 60.00% | 61.01% | +1.31 | +0.08 | 9.80e-2 | 4.74e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 8.77e-1 | 9.96e-1 | +$4.02 | FAIL |
| 28 | 7 | `JD10` | `Under6` | `1t` | `0s in 1000t high & 3s in 1000t low & 5s in 1000t high` | 102720 | 67403 | 1141 | 57.05 | 61.00% | 60.00% | 61.01% | +0.69 | -0.01 | 2.55e-1 | 5.17e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | -$0.26 | FAIL |
| 29 | 90 | `R_10` | `Under6` | `5t` | `9s in 30t zero & hourUTC=17 & second 30-39` | 177 | 101 | 64 | 3.20 | 60.94% | 60.00% | 61.01% | +0.15 | -0.01 | 4.93e-1 | 5.59e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | -$0.08 | FAIL |
| 30 | 68 | `JD50` | `Over3` | `5t` | `4s in 1000t high & d[-3]=8 & hourUTC=1` | 1639 | 741 | 525 | 26.25 | 60.95% | 60.00% | 61.01% | +0.45 | -0.03 | 3.45e-1 | 5.30e-1 | 1.00e+0 | 1.00e+0 | 1.00 | 9.52e-1 | 9.96e-1 | -$0.52 | FAIL |

### 3.3 Best Unseen Holdout Candidate Per Market (All 19 Markets)

| Market | Ticks (90d) | `M_search` | `M_val` | In Shortlist | Hold Rank | Val Rank | Contract | Dur | Best Holdout Rule Text | Train N | Val N | Hold N | Hold /Day | Hold Win% | `p_be` | `zBase` | `zBe` | `p_one` (BE) | `p_bonf_hold` (BE) | Hold `$1` P&L | Gate |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `1HZ100V` | 7,773,192 | 338,961 | 400 | 3 | 32 | 35 | `Over3` | `5t` | `(d0+d1)%10=6 & 5s in 30t zero & 7s in 30t zero` | 352 | 189 | 168 | 8.40 | 60.71% | 61.01% | +0.19 | -0.08 | 5.65e-1 | 1.00e+0 | -$0.82 | FAIL |
| `1HZ10V` | 7,773,183 | 338,606 | 400 | 2 | 24 | 75 | `Under6` | `1t` | `1s in 1000t high & 4s in 30t zero & hourUTC=4` | 561 | 202 | 283 | 14.15 | 61.48% | 61.01% | +0.51 | +0.16 | 4.61e-1 | 1.00e+0 | +$2.19 | FAIL |
| `1HZ15V` | 7,775,111 | 339,281 | 400 | 3 | 2 | 71 | `Over3` | `5t` | `8s in 30t zero & d[-2]=1 & hourUTC=2` | 476 | 344 | 254 | 12.70 | 66.93% | 61.01% | +2.25 | +1.93 | 2.99e-2 | 1.00e+0 | +$24.63 | FAIL |
| `1HZ25V` | 7,775,112 | 338,907 | 400 | 2 | 58 | 81 | `Under6` | `1t` | `0s in 30t zero & d[-1]=2 & hourUTC=21` | 759 | 436 | 292 | 14.60 | 59.25% | 61.01% | -0.26 | -0.62 | 7.52e-1 | 1.00e+0 | -$8.45 | FAIL |
| `1HZ30V` | 7,775,081 | 339,354 | 400 | 5 | 6 | 39 | `Over1` | `1t` | `1s in 1000t high & 5s in 1000t high & hourUTC=15` | 175 | 56 | 73 | 3.65 | 86.30% | 80.97% | +1.35 | +1.16 | 1.56e-1 | 1.00e+0 | +$4.80 | FAIL |
| `1HZ50V` | 7,775,080 | 338,635 | 400 | 4 | 44 | 60 | `Under6` | `1t` | `0s in 30t zero & 3s in 1000t low & 4s in 30t zero` | 316 | 190 | 166 | 8.30 | 59.64% | 61.01% | -0.10 | -0.36 | 6.73e-1 | 1.00e+0 | -$3.74 | FAIL |
| `1HZ75V` | 7,775,080 | 339,166 | 400 | 2 | 64 | 99 | `Under7` | `5t` | `4s in 30t zero & d[-0]=3 & hourUTC=10` | 521 | 277 | 265 | 13.25 | 68.68% | 71.02% | -0.47 | -0.84 | 8.19e-1 | 1.00e+0 | -$8.74 | FAIL |
| `1HZ90V` | 7,775,080 | 339,432 | 400 | 2 | 3 | 49 | `Under8` | `5t` | `1s in 100t high & 1s in 30t zero & d[-2] even` | 366 | 175 | 167 | 8.35 | 85.63% | 80.97% | +1.82 | +1.53 | 7.22e-2 | 1.00e+0 | +$9.60 | FAIL |
| `R_10` | 3,886,604 | 337,422 | 400 | 11 | 12 | 33 | `Under7` | `5t` | `d[-3]=5 & hourUTC=20 & second 30-39` | 1125 | 583 | 497 | 24.85 | 72.03% | 71.02% | +0.99 | +0.50 | 3.30e-1 | 1.00e+0 | +$7.06 | FAIL |
| `R_100` | 3,886,589 | 338,298 | 400 | 6 | 10 | 5 | `Over3` | `5t` | `2s in 30t zero & d[-4]=1 & hourUTC=21` | 238 | 155 | 124 | 6.20 | 63.71% | 61.01% | +0.84 | +0.62 | 3.02e-1 | 1.00e+0 | +$5.48 | FAIL |
| `R_25` | 3,887,557 | 338,550 | 400 | 4 | 21 | 62 | `Over2` | `1t` | `2s in 30t high & 3s in 1000t high & second 50-59` | 1522 | 858 | 782 | 39.10 | 71.48% | 71.02% | +0.91 | +0.28 | 4.05e-1 | 1.00e+0 | +$5.07 | FAIL |
| **`R_50`** | 3,887,542 | 338,360 | 400 | 2 | **1** | 29 | **`Under8`** | **`5t`** | **`(d0+d1)%10=1 & d0==d[-2] & hourUTC=1`** | **703** | **434** | **326** | **16.30** | **88.04%** | **80.97%** | **+3.63** | **+3.25** | **4.16e-4** | **4.16e-2** | **+$28.44** | **PASS** |
| `R_75` | 3,887,542 | 338,047 | 400 | 6 | 14 | 42 | `Under8` | `1t` | `0s in 30t high & 4s in 100t low & hourUTC=3` | 743 | 596 | 354 | 17.70 | 81.92% | 80.97% | +0.90 | +0.46 | 3.54e-1 | 1.00e+0 | +$4.15 | FAIL |
| `JD10` | 7,773,555 | 340,469 | 400 | 21 | 5 | 4 | `Under6` | `1t` | `0s in 1000t high & 5s in 1000t high & d[-3] even` | 92227 | 56540 | 2832 | 141.60 | 62.08% | 61.01% | +2.26 | +1.16 | 1.27e-1 | 1.00e+0 | +$49.36 | FAIL |
| `JD25` | 7,773,546 | 339,622 | 400 | 4 | 4 | 22 | `Under9` | `1t` | `1s in 30t zero & 2s in 30t zero & d[-0]=9` | 535 | 316 | 322 | 16.10 | 93.17% | 91.32% | +1.89 | +1.18 | 1.40e-1 | 1.00e+0 | +$6.50 | FAIL |
| `JD50` | 7,773,555 | 340,013 | 400 | 3 | 26 | 88 | `Over1` | `1t` | `2s in 30t zero & 8s in 1000t low & hourUTC=14` | 255 | 306 | 240 | 12.00 | 81.25% | 80.97% | +0.48 | +0.11 | 4.96e-1 | 1.00e+0 | +$0.82 | FAIL |
| `JD75` | 7,773,519 | 339,725 | 400 | 12 | 19 | 30 | `Under8` | `1t` | `(d0+d1)%10=3 & 1s in 100t high & 1s in 30t zero` | 128 | 81 | 69 | 3.45 | 82.61% | 80.97% | +0.54 | +0.35 | 4.36e-1 | 1.00e+0 | +$1.39 | FAIL |
| `RDBEAR` | 3,887,542 | 338,527 | 400 | 6 | 9 | 32 | `Over2` | `1t` | `4s in 1000t high & d[-3]=8 & hourUTC=3` | 850 | 201 | 348 | 17.40 | 72.99% | 71.02% | +1.22 | +0.81 | 2.28e-1 | 1.00e+0 | +$9.63 | FAIL |
| `RDBULL` | 3,887,542 | 338,474 | 400 | 2 | 16 | 38 | `Under6` | `5t` | `1s in 100t low & 5s in 30t zero & hourUTC=22` | 85 | 38 | 34 | 1.70 | 64.71% | 61.01% | +0.56 | +0.44 | 4.00e-1 | 1.00e+0 | +$2.06 | FAIL |

### 3.4 Deep-Dive on the Single Holdout Gate Survivor (`R_50_Under8_77b26b6ba2297427`)
- **Rule:** `R_50` · `Under8` (`DIGITUNDER`, barrier `8`) · `5t` · `"(d0+d1)%10=1 & d0==d[-2] & hourUTC=1"` (`requiredTicks = 3`)
- **Split-by-Split Non-Overlapping Trajectory:**
  - **Train (Days 1–45):** `703` trades (`15.62/day`), `596` wins (**`84.78%`**), `+$33.06`, `z_base = +3.17`, `z_be = +2.57` (`p_one_be = 4.89e-3`)
  - **Validation (Days 46–70):** `434` trades (`17.36/day`), `371` wins (**`85.48%`**), `+$24.19`, `z_base = +2.86`, `z_be = +2.39` (`p_one_be = 8.25e-3`)
  - **Train + Val Combined (Days 1–70):** `1,137` trades (`16.24/day`), `967` wins (**`85.05%`**), `+$57.25`, `z_base = +4.26`, `z_be = +3.50` (`p_one_be = 1.85e-4`)
  - **Unseen Holdout (Days 71–90):** `326` trades (`16.30/day`), `287` wins (**`88.04%`**), **`+$28.44`**, `z_base = +3.63`, `z_be = +3.25` (`p_one_base = 8.47e-5`, `p_one_be = 4.16e-4`, `p_bonf_holdout_base = 0.00847`, **`p_bonf_holdout_be = 0.04159 < 0.05`**, `q_bh_be = 0.04159`)
- **Honest Interpretation:** Although all three chronological splits stayed consistently above the `80.97%` break-even threshold (total 90 days: `1,463` trades, `1,254` wins = `85.71%`, `+$85.69`), **`p_bonf_global_be = 1.00`** when corrected across all `6,439,849` Train hypotheses. There is no known physical or mathematical mechanism in Deriv's `R_50` PRNG that links `hourUTC=1` and `d[-2]==d0 & (d0+d1)%10=1` to a persistent `+7%` 5-tick `Under8` bias, so forward live/Demo performance may revert toward the `80.00%` theoretical mean (`-$0.012` expected value per `$1` trade).

---

## 4. Engine Parity & Conditional Firebase RTDB Deployment Status

### 4.1 Deterministic Parity Verification vs `shared/src/RuleAnalyzer.ts`
Every shortlisted rule (`K = 100`) was parsed via `parseTradingRule()` (`100/100` valid) and cross-checked tick-by-tick against `evaluateRuleOnTicks()` and `evaluateOverUnderOutcome()` directly from `@profithub/shared`:
- **Total ticks cross-checked:** **`161,607`** (`134,681` trigger ticks + `26,926` non-trigger & boundary ticks across `W=30/100/1000`, `hourUTC`, `second A-B`, and offset warmups).
- **Total mismatches:** **`0`** (`parityTotalMismatches === 0`; `636/636` ticks matched with `0` mismatches for `R_50_Under8_77b26b6ba2297427`).

### 4.2 Conditional Firebase RTDB `/ou_rules` Import Audit
1. **Dry-Run Gate Audit:**
   `node backend/dist/scripts/importValidatedRulesToRtdb.js --input=docs/90day_backtest_results.json --dry-run`
   confirmed `1` rule passed all `SPEC.md` §9 gate criteria (`99` candidates rejected; `0` unproven rules eligible).
2. **Live Conditional Import Execution:**
   `node backend/dist/scripts/importValidatedRulesToRtdb.js --input=docs/90day_backtest_results.json`
   - **Action Taken:** `PATCH`ed **`1`** validated rule (`R_50_Under8_77b26b6ba2297427`) to `https://trading-with-lk-default-rtdb.firebaseio.com/ou_rules` (`source: "ai_auto_trained"`, **`active: false`**, `[5t]` duration tag in `summaryEn`/`summarySi`, explicit 5-tick warning prepended to `riskWarningsEn`).
   - **Read-Back Verification:** Confirmed present in `/ou_rules` (`total rules in /ou_rules: 263`).
   - **Unproven Rules Imported:** **`0`** (all 99 failing shortlist rules were excluded).

---

## 5. Demo-Testing & Risk Guidance (`Custom · AI Rules Trader`)

If you choose to evaluate `R_50_Under8_77b26b6ba2297427` in `Custom · AI Rules Trader`, treat it strictly as an experimental statistical anomaly and follow these safeguards:
1. **Deriv Demo Account First (Mandatory):** Run on a Deriv **Demo** account for at least **7–14 days** (`~110–230` trades, since it triggers only during **`01:00–01:59 UTC`** = **`06:30–07:30 IST/SLST`**) before risking real funds. If live Demo win rate falls near or below `80.97%` over 150+ trades, deactivate immediately.
2. **Set Duration to `5t` Before Activating:** `Custom · AI Rules Trader` defaults to `1t` duration, whereas `R_50_Under8_77b26b6ba2297427` was validated exclusively for **`5t`** (`durationTicks = 5`). Set **Duration = `5`** ticks in the UI before toggling the rule active.
3. **Execution Locks & Cooldown:** Keep the default in-flight trade lock enabled (`1` open trade per rule at a time — non-overlapping) and avoid chaining multiple martingale/recovery steps; `Under8` pays `+$0.235` per `$1` win vs `-$1.00` per loss, so martingale escalation rapidly amplifies drawdown during normal losing streaks.
4. **Bankroll & Risk Sizing:** Use flat `$1` (or `<= 0.5%` of account balance per trade) and enforce a daily stop-loss (e.g., `-$5` / 5 losses in a session). Backtest `$1` P&L was `+$28.44` over 20 days (`~$1.42/day`) — small normal variance can easily swing `±$10–$20` over a week.
5. **Deriv Synthetic RNG Reality:** Deriv synthetic indices (`R_50`, `1HZ*V`, `JD*`, `RDBEAR`, `RDBULL`) are generated by a cryptographically seeded PRNG (`120.5M` ticks confirmed that `99%` of Validation winners and `73%` of top shortlisted rules lose money out-of-sample). Never assume historical patterns will persist indefinitely.

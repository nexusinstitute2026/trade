/**
 * ProfitHub XML Bot Analyzer
 * Parses all Blockly XML bot files and extracts strategy parameters.
 * Output: xml_analysis_results.json
 */
const fs = require('fs');
const path = require('path');
// Pure regex-based parser — no external XML lib needed

const XML_DIR = path.join(__dirname, '../../xml files');
const OUTPUT = path.join(__dirname, '../../xml_analysis_results.json');

// ─── Helper: extract field value by name from a block element ───────────────
function extractFields(xmlText) {
  const fields = {};
  const re = /<field name="([^"]+)">([^<]*)<\/field>/g;
  let m;
  while ((m = re.exec(xmlText)) !== null) {
    const key = m[1];
    const val = m[2].trim();
    if (!fields[key]) fields[key] = [];
    fields[key].push(val);
  }
  return fields;
}

// ─── Helper: extract all block types ────────────────────────────────────────
function extractBlockTypes(xmlText) {
  const types = new Set();
  const re = /<block type="([^"]+)"/g;
  let m;
  while ((m = re.exec(xmlText)) !== null) types.add(m[1]);
  return [...types];
}

// ─── Helper: extract mutation attributes ────────────────────────────────────
function extractMutations(xmlText) {
  const mutations = {};
  const re = /<mutation ([^>]+)>/g;
  let m;
  while ((m = re.exec(xmlText)) !== null) {
    const attrs = m[1];
    const attrRe = /(\w+)="([^"]*)"/g;
    let a;
    while ((a = attrRe.exec(attrs)) !== null) {
      mutations[a[1]] = a[2];
    }
  }
  return mutations;
}

// ─── Map block types to contract categories ──────────────────────────────────
const CONTRACT_TYPE_MAP = {
  'digit_match':       'DIGITMATCH',
  'digit_differ':      'DIGITDIFF',
  'digit_even':        'DIGITEVEN',
  'digit_odd':         'DIGITODD',
  'digit_over':        'DIGITOVER',
  'digit_under':       'DIGITUNDER',
  'rise_fall':         'RISFALL',
  'higher_lower':      'HIGHERLOWER',
  'touch_no_touch':    'TOUCHNOTOUCH',
  'ends_between':      'ENDSBETWEEN',
  'ends_outside':      'ENDSOUTSIDE',
  'stays_between':     'STAYSBETWEEN',
  'goes_outside':      'GOESOUTSIDE',
  'accumulator':       'ACCUMULATOR',
  'multiplier':        'MULTIPLIER',
  'turbos':            'TURBO',
  'vanillas':          'VANILLA',
};

// ─── Analyze a single XML file ───────────────────────────────────────────────
function analyzeBot(filePath, fileName) {
  const xml = fs.readFileSync(filePath, 'utf8');
  const fields = extractFields(xml);
  const blockTypes = extractBlockTypes(xml);
  const mutations = extractMutations(xml);

  // Detect contract types
  const contractTypes = [];
  for (const [block, ct] of Object.entries(CONTRACT_TYPE_MAP)) {
    if (blockTypes.includes(block) || xml.includes(`type="${block}"`)) {
      contractTypes.push(ct);
    }
  }
  // Also check field TRADETYPE / CONTRACT_TYPE
  const tradeTypeFields = [
    ...(fields['TRADETYPE'] || []),
    ...(fields['CONTRACT_TYPE'] || []),
    ...(fields['contract_type'] || []),
    ...(fields['PURCHASE_LIST'] || []),
  ];
  tradeTypeFields.forEach(t => {
    const up = t.toUpperCase();
    if (!contractTypes.includes(up)) contractTypes.push(up);
  });

  // Detect market/symbol
  const markets = [...new Set([
    ...(fields['SYMBOL_LIST'] || []),
    ...(fields['symbol'] || []),
    ...(fields['MARKET'] || []),
    ...(fields['market'] || []),
  ])];

  // Digit thresholds
  const digitThresholds = {
    prediction: fields['PREDICTION'] || fields['prediction'] || [],
    barrier: fields['BARRIER'] || fields['barrier'] || [],
    barierOffset: fields['BARRIER_OFFSET'] || [],
    digitOver: fields['DIGIT_OVER'] || [],
    digitUnder: fields['DIGIT_UNDER'] || [],
    digitMatch: fields['DIGIT_MATCH'] || [],
    digitDiffer: fields['DIGIT_DIFFER'] || [],
  };

  // Tick/duration parameters
  const duration = {
    value: fields['DURATION'] || fields['duration'] || [],
    unit: fields['DURATION_UNITS'] || fields['duration_units'] || [],
    ticks: fields['DURATION_TICKS'] || [],
  };

  // Stake / initial amount
  const stake = {
    initial: fields['AMOUNT'] || fields['amount'] || fields['INITIAL_STAKE'] || [],
    stakeType: fields['AMOUNT_TYPE'] || [],
  };

  // Martingale / recovery
  const martingale = {
    multiplier: fields['MULTIPLIER'] || fields['multiplier'] || [],
    maxLoss: fields['MAX_LOSS'] || fields['max_loss'] || [],
    profitTarget: fields['PROFIT'] || fields['profit'] || [],
    lossTarget: fields['LOSS'] || fields['loss'] || [],
    recoveryStep: fields['RECOVERY_STEP'] || [],
    sizeByMultiplier: fields['SIZE_BY_MULTIPLIER'] || [],
  };

  // Conditions / counters
  const conditions = {
    sampleSize: fields['SAMPLE_SIZE'] || [],
    tickCount: fields['TICK_COUNT'] || [],
    consecutiveWins: fields['CONSECUTIVE_WINS'] || [],
    consecutiveLosses: fields['CONSECUTIVE_LOSSES'] || [],
    lastDigit: fields['LAST_DIGIT'] || [],
    threshold: fields['THRESHOLD'] || [],
  };

  // Detect strategy patterns from block types
  const hasMartingale = blockTypes.some(b =>
    b.includes('martingale') || b.includes('multiplier_win') || b.includes('multiplier_loss')
  ) || xml.includes('martingale') || (fields['SIZE_BY_MULTIPLIER'] || []).length > 0;

  const hasAntiMartingale = blockTypes.some(b => b.includes('anti_martingale'));

  const hasAccumulator = contractTypes.includes('ACCUMULATOR') ||
    xml.includes('accumulator') || blockTypes.includes('accumulator');

  const hasDigitStrategy = contractTypes.some(c =>
    c.startsWith('DIGIT')
  ) || blockTypes.some(b => b.startsWith('digit_'));

  const hasRiseFall = contractTypes.includes('RISFALL') ||
    contractTypes.includes('HIGHERLOWER') || blockTypes.includes('rise_fall');

  const hasRestartOnWin = blockTypes.includes('restart_on_win') ||
    xml.includes('restart_on_win') || xml.includes('RESTART_ON_WIN');

  const hasRestartOnLoss = blockTypes.includes('restart_on_loss') ||
    xml.includes('restart_on_loss') || xml.includes('RESTART_ON_LOSS');

  // Detect specific digit patterns from field values
  const rawAllFields = JSON.stringify(fields);
  const digitPatterns = [];
  if (rawAllFields.includes('even') || blockTypes.includes('digit_even')) digitPatterns.push('even');
  if (rawAllFields.includes('odd') || blockTypes.includes('digit_odd')) digitPatterns.push('odd');
  if (rawAllFields.includes('over') || blockTypes.includes('digit_over')) digitPatterns.push('over');
  if (rawAllFields.includes('under') || blockTypes.includes('digit_under')) digitPatterns.push('under');
  if (rawAllFields.includes('match') || blockTypes.includes('digit_match')) digitPatterns.push('match');
  if (rawAllFields.includes('differ') || blockTypes.includes('digit_differ')) digitPatterns.push('differ');

  // Detect digit rotation (multiple digit types in one bot)
  const isDigitRotator = digitPatterns.length > 2;

  // Extract profit/loss targets as numbers
  const profitNum = parseFloat((martingale.profitTarget[0] || '0').replace(/[^0-9.-]/g,'')) || 0;
  const lossNum = parseFloat((martingale.lossTarget[0] || '0').replace(/[^0-9.-]/g,'')) || 0;
  const multiplierNum = parseFloat((martingale.multiplier[0] || '0').replace(/[^0-9.-]/g,'')) || 0;
  const initialStakeNum = parseFloat((stake.initial[0] || '0').replace(/[^0-9.-]/g,'')) || 0;
  const durationNum = parseInt((duration.value[0] || '1').replace(/[^0-9]/g,'')) || 1;
  const sampleSizeNum = parseInt((conditions.sampleSize[0] || '0').replace(/[^0-9]/g,'')) || 0;

  // Identify main strategy type
  let strategyType = 'UNKNOWN';
  if (hasAccumulator) strategyType = 'ACCUMULATOR';
  else if (isDigitRotator) strategyType = 'DIGIT_ROTATOR';
  else if (digitPatterns.includes('even') || digitPatterns.includes('odd')) strategyType = 'DIGIT_EVEN_ODD';
  else if (digitPatterns.includes('match')) strategyType = 'DIGIT_MATCH';
  else if (digitPatterns.includes('differ')) strategyType = 'DIGIT_DIFFER';
  else if (digitPatterns.includes('over') || digitPatterns.includes('under')) strategyType = 'DIGIT_OVER_UNDER';
  else if (hasRiseFall) strategyType = 'RISE_FALL';
  else if (hasDigitStrategy) strategyType = 'DIGIT_GENERAL';

  return {
    file: fileName,
    contractTypes: [...new Set(contractTypes)],
    markets: [...new Set(markets)],
    strategyType,
    digitPatterns: [...new Set(digitPatterns)],
    isDigitRotator,
    hasMartingale,
    hasAntiMartingale,
    hasAccumulator,
    hasDigitStrategy,
    hasRiseFall,
    hasRestartOnWin,
    hasRestartOnLoss,
    parameters: {
      initialStake: initialStakeNum,
      duration: durationNum,
      durationUnit: (duration.unit[0] || 't'),
      profitTarget: profitNum,
      lossTarget: lossNum,
      martingaleMultiplier: multiplierNum,
      sampleSize: sampleSizeNum,
    },
    rawFields: {
      prediction: digitThresholds.prediction,
      barrier: digitThresholds.barrier,
      digitOver: digitThresholds.digitOver,
      digitUnder: digitThresholds.digitUnder,
    },
    blockTypeCount: blockTypes.length,
    fileSize: fs.statSync(filePath).size,
  };
}

// ─── Main ────────────────────────────────────────────────────────────────────
const files = fs.readdirSync(XML_DIR)
  .filter(f => f.endsWith('.xml') && fs.statSync(path.join(XML_DIR, f)).size > 500); // skip empty files

console.log(`Analyzing ${files.length} XML files...\n`);
const results = {};
const errors = [];

for (const file of files) {
  const fp = path.join(XML_DIR, file);
  try {
    const r = analyzeBot(fp, file);
    results[file] = r;
    console.log(`✓ ${file.substring(0, 50).padEnd(52)} | ${r.strategyType.padEnd(20)} | CT: ${r.contractTypes.join(',')} | Martingale: ${r.hasMartingale}`);
  } catch (err) {
    errors.push({ file, error: err.message });
    console.error(`✗ ${file}: ${err.message}`);
  }
}

fs.writeFileSync(OUTPUT, JSON.stringify({ results, errors, analyzedAt: new Date().toISOString() }, null, 2));
console.log(`\n✅ Analysis complete. ${Object.keys(results).length} bots analyzed, ${errors.length} errors.`);
console.log(`Output: ${OUTPUT}`);

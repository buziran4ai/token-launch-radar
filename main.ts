// Token Launch Radar — make.fun bounty token-radar-01 entry (Node >= 22.18, standard library only).
//
// Reads the sealed DefiLlama snapshot (/input/snapshot.json, or --input <file|dir>), finds the
// protocols that record no token and are not a wrapped / staked / bridged product of one that
// trades, values a hypothetical launch for each from the snapshot's own figures, and writes:
//   /output/board.json    ranked rows (implied value + concrete farm plan per protocol)
//   /output/data.js       the same board for the static dashboard (window.RADAR)
//   /output/dashboard/    copy of ./dashboard (renders offline, no network)
//   /output/screenshots/  copy of ./screenshots (board, detail, filtered)
//   /output/dossier.json  buildDossier() from the vendored make.fun library
//
// The value model, in one line:
//   implied = TVL x category multiple x growth x maturity x breadth x attributable-TVL haircut
// The category multiple is the median market-cap / TVL of snapshot protocols in that category
// whose token already trades (winsorised, with a global-median fallback), so the board is priced
// off live comparables in the same snapshot, never off a hardcoded list of names. "Records no
// token" is DefiLlama's record, not proof that no token exists; the dashboard says so.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const BOARD_SIZE = 200;
const TEXT_MAX_BYTES = 65_536;

// ------------------------------------------------------------------ types

interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  status: string;
  multiple: number;
  implied_to_tvl: number;
  factors: { growth: number; maturity: number; breadth: number; attributable: number };
  signals: string[];
  risks: string[];
}

// ------------------------------------------------------------------ helpers

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round4 = (x: number): number => Math.round(x * 10_000) / 10_000;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const money = (usd: number): string =>
  usd >= 1e9 ? `$${(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${(usd / 1e6).toFixed(1)}M` : `$${Math.round(usd / 1e3)}K`;

// ------------------------------------------------------- who is pre-token?

// Categories that are a wrapper, a stake, a bridge or an exchange balance sheet: the token that
// would "launch" there already trades somewhere else, so they are not launch candidates.
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'Anchor BTC', 'Decentralized BTC', 'CEX', 'Stablecoin Wrapper',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

function isLaunchCandidate(p: Protocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPER_WORD.test(p.name) || VERSION_SUFFIX.test(p.name) || EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

// ------------------------------------------------------------- value model

// TVL is not always the protocol's own: a risk curator or allocator steers other people's
// deposits, and RWA TVL is largely the underlying asset. The haircut is the share of TVL the
// launch could plausibly claim value on; everything else counts in full.
const ATTRIBUTABLE: Record<string, number> = {
  'Risk Curators': 0.35,
  'Onchain Capital Allocator': 0.5,
  'Yield Aggregator': 0.6,
  RWA: 0.6,
  'Liquidity Manager': 0.7,
  Chain: 0.8,
  Insurance: 0.7,
};

interface Comps {
  globalMultiple: number;
  byCategory: Map<string, { multiple: number; n: number }>;
  liveCount: number;
}

function buildComps(protocols: Protocol[]): Comps {
  const all: number[] = [];
  const perCategory = new Map<string, number[]>();
  let liveCount = 0;
  for (const p of protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < 20_000_000) continue;
    liveCount += 1;
    // Winsorise: a microcap token on a huge TVL base and a bubble multiple both distort a median
    // of a handful of names; cap the ratio to a band a launch could credibly print at.
    const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.01, 3);
    all.push(ratio);
    const key = p.category ?? 'Other';
    perCategory.set(key, [...(perCategory.get(key) ?? []), ratio]);
  }
  const byCategory = new Map<string, { multiple: number; n: number }>();
  for (const [key, xs] of perCategory) {
    if (xs.length >= 3) byCategory.set(key, { multiple: round4(median(xs)), n: xs.length });
  }
  return { globalMultiple: round4(median(all)), byCategory, liveCount };
}

function ageDays(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const days = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(days) ? Math.max(0, days) : null;
}

function score(p: Protocol, snap: Snapshot, comps: Comps) {
  const category = p.category ?? 'Other';
  const multiple = comps.byCategory.get(category)?.multiple ?? comps.globalMultiple;
  const growth = p.change_7d === null ? 0.97 : 1 + clamp(p.change_7d, -30, 30) / 200;
  const age = ageDays(p, snap.as_of);
  // Surviving a long time with no token is evidence of real usage, with diminishing returns;
  // an unknown listing date is scored cautiously rather than assumed old.
  const maturity = age === null ? 0.92 : 0.85 + 0.3 * (1 - Math.exp(-age / 540));
  const breadth = 1 + 0.03 * Math.min(Math.max(p.chains.length - 1, 0), 6);
  const attributable = ATTRIBUTABLE[category] ?? 1;
  const implied = p.tvl_usd * multiple * growth * maturity * breadth * attributable;
  return { category, multiple, growth, maturity, breadth, attributable, age, implied };
}

function signalsFor(p: Protocol, age: number | null, watchlist: boolean): { signals: string[]; risks: string[] } {
  const signals: string[] = [];
  const risks: string[] = [];
  if (watchlist) signals.push('On the house watchlist (TVL at or above the $50M floor, records no token)');
  if (p.tvl_usd >= 1e9) signals.push(`Whale-scale TVL at ${money(p.tvl_usd)} — a launch here would price off a real deposit base`);
  else if (p.tvl_usd >= 250e6) signals.push(`Large TVL base at ${money(p.tvl_usd)}`);
  else if (p.tvl_usd < 50e6) signals.push('Below the $50M floor — early, so any points programme is likely less crowded');
  if (p.change_7d !== null && p.change_7d >= 5) signals.push(`TVL momentum: ${p.change_7d.toFixed(1)}% in 7 days`);
  if (p.change_7d !== null && p.change_7d <= -10) risks.push(`TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days — check whether deposits are leaving or prices moved`);
  if (age !== null && age >= 730) signals.push(`Tracked for ${Math.floor(age / 365)}+ years with no token recorded — durable usage, not a launch-week spike`);
  if (age !== null && age < 180) risks.push('Tracked for under 6 months — short history, verify contracts and team before sizing up');
  if (age === null) risks.push('DefiLlama records no listing date — age and track record need checking by hand');
  if (p.chains.length >= 4) signals.push(`Live on ${p.chains.length} chains — more surfaces where usage can be counted`);
  if (p.chains.length === 1) risks.push(`Single-chain (${p.chains[0]}) — chain risk and bridge risk are the same bet`);
  if (p.category === 'Risk Curators' || p.category === 'Onchain Capital Allocator') {
    risks.push('Curator/allocator TVL is client capital it steers, not its own — valued here on an attributable share only');
  }
  if (p.category === 'RWA') risks.push('RWA TVL is largely the underlying asset; a token would claim fees and governance, not the assets');
  risks.push('Records no token on DefiLlama is not proof none exists — confirm on the protocol’s own channels before farming');
  return { signals, risks };
}

// --------------------------------------------------------------- farm plans

// Rough per-transaction cost by chain family, for sizing a farm budget. Deliberately a range:
// the plan tells the reader to check the live gas price before committing.
function txCost(chain: string): string {
  if (chain === 'Ethereum') return '$5–$40 per transaction at typical gas';
  if (['Bitcoin', 'Tron'].includes(chain)) return '$1–$10 per transaction';
  if (['Solana', 'Sui', 'Aptos', 'Near', 'Stellar', 'Algorand', 'Ripple', 'Flare', 'Noble', 'Mezo', 'Ink', 'Monad', 'Plasma', 'Pharos', 'Arc', 'Babylon Genesis', 'CORE', 'BSquared', 'Bittensor', 'Plume Mainnet', 'Robinhood Chain'].includes(chain)) {
    return 'usually under $0.10 per transaction';
  }
  return '$0.05–$2 per transaction on a typical L2';
}

const CATEGORY_ACTIONS: Record<string, string[]> = {
  Dexs: ['make 3–5 swaps a week in different pairs', 'add liquidity to one core pool and leave it for at least 30 days', 'try the limit-order / advanced order types if the UI offers them'],
  Lending: ['supply a blue-chip asset, borrow a small amount against it, and repay in full', 'keep utilisation healthy — never let health factor drop near liquidation', 'repeat the supply/borrow/repay cycle monthly so activity spans several snapshots'],
  Yield: ['deposit into the flagship vault and hold through at least one full reward epoch', 'compound or claim rewards on the protocol’s own cadence rather than daily', 'try a second vault with a different strategy so usage is not one-note'],
  'Yield Aggregator': ['deposit into the flagship vault and hold through at least one full reward epoch', 'compound or claim rewards on the protocol’s own cadence rather than daily', 'try a second vault with a different strategy so usage is not one-note'],
  RWA: ['complete any KYC the product requires before depositing — RWA access is often gated', 'buy or mint the smallest eligible tranche and hold it to its next yield date', 'reinvest the first payout instead of withdrawing, to show a holding history'],
  'Risk Curators': ['deposit into a curated vault and stay through a full rebalancing cycle', 'compare the curator’s fee and drawdown record before choosing which vault', 'spread across two curators only if fees stay low — points usually reward depth'],
  'Onchain Capital Allocator': ['deposit into the main allocation vault and hold for 30+ days', 'follow one strategy rotation end to end instead of chasing every rebalance', 'keep a record of entry date and amount in case a snapshot is announced'],
  CDP: ['open a small collateralised position and keep the collateral ratio comfortably high', 'mint, hold, then partially repay — a full lifecycle reads better than mint-and-exit', 'never let the position approach liquidation to chase points'],
  Derivatives: ['open a few small, fully-collateralised trades and close them cleanly', 'use limit orders as well as market orders if both exist', 'keep leverage at or near 1x — farming is not a reason to risk liquidation'],
  'Basis Trading': ['run the basis position at small size through one funding cycle', 'record funding paid/received so the carry, not hope, justifies holding', 'unwind fully once, then re-enter, to show a complete lifecycle'],
  Chain: ['bridge a small amount in and make a handful of native transactions weekly', 'use two or three native apps rather than only holding the gas asset', 'keep some balance on-chain between sessions instead of bridging out each time'],
  'Staking Pool': ['stake the minimum sensible amount and leave it staked for 30+ days', 'claim and restake rewards once to show an active, not dormant, stake', 'check the unbonding period before staking anything you may need back'],
  Restaking: ['restake a small amount and delegate to one operator', 'stay through at least one reward distribution', 'read the slashing conditions before increasing size'],
  'Governance Incentives': ['take part in every vote or incentive round while it runs', 'keep the qualifying balance in place between rounds', 'screenshot or log each round you joined, with dates'],
  Payments: ['make several real, small payments through the rail over a few weeks', 'keep a modest working balance rather than zeroing it after each payment', 'use any merchant or invoice feature at least once'],
  Insurance: ['buy the smallest cover policy on a position you actually hold', 'let the policy run to expiry instead of cancelling early', 'if staking is offered, stake a small amount through one epoch'],
  CeDeFi: ['complete account verification before funding anything', 'run one full deposit → earn → withdraw cycle at small size', 'keep statements; CeDeFi points, if any, usually follow account activity'],
  'Collateral Markets': ['post collateral and take one small, well-collateralised position', 'hold through a volatility day without being liquidated', 'repay and withdraw cleanly once, then decide whether to re-enter'],
};
const DEFAULT_ACTIONS = [
  'use the core product the way a real user would, at small size, once a week',
  'leave a position or balance in place for at least 30 days',
  'try a second feature so usage is not a single transaction type',
];

function farmSteps(p: Protocol, category: string): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const otherChains = p.chains.slice(1, 3).join(' and ');
  const actions = CATEGORY_ACTIONS[category] ?? DEFAULT_ACTIONS;
  const size = p.tvl_usd >= 500e6 ? '$500–$2,000' : p.tvl_usd >= 100e6 ? '$250–$1,000' : '$100–$500';
  const steps = [
    `Verify first (15 min, free): confirm ${p.name} still records no token and find its official app and docs from its DefiLlama listing — never from a search ad or a DM link.`,
    `Fund a fresh wallet on ${chain} with ${size} you can afford to lock for 1–3 months; budget ${txCost(chain)}, and keep 10% back for gas and exits.`,
    `Core usage (week 1): ${actions[0]}. Start at the small end of the range until you have seen one full cycle work.`,
    `Depth (weeks 2–4): ${actions[1]}. ${otherChains ? `If fees allow, repeat once on ${otherChains} so activity is not single-chain.` : 'Consistency over size: weekly activity beats one large deposit.'}`,
    `Breadth (month 2): ${actions[2]}. Log dates, amounts and transaction hashes in a spreadsheet as you go.`,
    'Review monthly (30 min): re-check TVL trend, audits and any official points or snapshot announcement; top up only if TVL is stable or growing, and exit if TVL halves or contracts change without notice.',
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 597)}...` : s));
}

// ------------------------------------------------------------------- build

function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('snapshot: protocols/watchlist missing');
  return raw;
}

function buildBoard(snap: Snapshot): { rows: Row[]; comps: Comps; candidates: number; live: number } {
  const comps = buildComps(snap.protocols);
  const watch = new Set(snap.watchlist);
  // Watchlist protocols are always scored and boarded, even where this entry's own exclusions
  // (e.g. Stablecoin Wrapper) would keep them out of the filler candidates: coverage is a gate.
  const scored = snap.protocols
    .filter((p) => watch.has(p.slug) || isLaunchCandidate(p))
    .map((p) => ({ p, s: score(p, snap, comps) }))
    .sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  // The watchlist is the floor: every watchlist protocol is on the board even if the model
  // prices it below the cut, then the best-priced remaining candidates fill the board.
  const picked = new Map<string, (typeof scored)[number]>();
  for (const item of scored) if (watch.has(item.p.slug)) picked.set(item.p.slug, item);
  for (const item of scored) {
    if (picked.size >= BOARD_SIZE) break;
    picked.set(item.p.slug, item);
  }
  const ordered = [...picked.values()].sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  let ceiling = Number.POSITIVE_INFINITY;
  const rows: Row[] = ordered.map(({ p, s }, i) => {
    // Whole dollars, never rising as rank ascends (the gate's sorted_by_value rule).
    const implied = Math.max(1, Math.min(Math.round(s.implied), ceiling));
    ceiling = implied;
    const { signals, risks } = signalsFor(p, s.age, watch.has(p.slug));
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: implied,
      farm_steps: farmSteps(p, s.category),
      category: s.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: s.age,
      watchlist: watch.has(p.slug),
      status: 'records-no-token',
      multiple: s.multiple,
      implied_to_tvl: round4(implied / p.tvl_usd),
      factors: {
        growth: round4(s.growth),
        maturity: round4(s.maturity),
        breadth: round4(s.breadth),
        attributable: s.attributable,
      },
      signals,
      risks,
    };
  });
  return { rows, comps, candidates: scored.filter(({ p }) => isLaunchCandidate(p)).length, live: comps.liveCount };
}

function validate(rows: Row[], snap: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board has ${rows.length} rows`;
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (const [i, r] of rows.entries()) {
    if (r.rank !== i + 1) return `rank gap at ${r.slug}`;
    if (!slugs.has(r.slug) || seen.has(r.slug)) return `bad or duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > prev) {
      return `implied value not positive/non-rising at ${r.slug}`;
    }
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps count at ${r.slug}`;
    for (const step of r.farm_steps) {
      const t = step.trim();
      if (t.length < 20 || t.length > 600) return `farm step length at ${r.slug}`;
    }
  }
  for (const slug of snap.watchlist) if (!seen.has(slug)) return `watchlist slug missing: ${slug}`;
  return null;
}

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

// --------------------------------------------------------------------- run

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile} (pass --input <snapshot.json|dir>)\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, comps, candidates, live } = buildBoard(snap);
const issue = validate(rows, snap);
if (issue !== null) {
  process.stderr.write(`token radar: board failed self-check: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows }, null, 1)}\n`);

const radar = {
  as_of: snap.as_of,
  source: snap.source,
  floor_usd: snap.floor_usd,
  protocol_count: snap.protocols.length,
  watchlist_count: snap.watchlist.length,
  candidate_count: candidates,
  live_comp_count: live,
  global_multiple: comps.globalMultiple,
  category_multiples: [...comps.byCategory.entries()]
    .map(([category, v]) => ({ category, multiple: v.multiple, n: v.n }))
    .sort((a, b) => b.multiple - a.multiple),
  rows,
};
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);

copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, need 3 (board, detail, filtered)\n`);
  process.exit(1);
}
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);
process.stdout.write(
  `token radar: ${snap.protocols.length} protocols, ${snap.watchlist.length} watchlist, ${candidates} pre-token candidates, ${live} live comps\n` +
    `token radar: wrote ${rows.length} rows to ${join(out, 'board.json')} + data.js, dashboard, ${shots.length} screenshots, dossier.json\n`,
);

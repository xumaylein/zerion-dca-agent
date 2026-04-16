#!/usr/bin/env node
/**
 * Zerion DCA Agent — Autonomous Dollar-Cost Averaging on Solana
 *
 * This agent automatically executes DCA (Dollar-Cost Averaging) swaps
 * on a configurable schedule using the Zerion CLI as the execution layer.
 * It enforces scoped policies to keep the agent safe and predictable.
 *
 * Features:
 *   - Scheduled DCA swaps (e.g., buy SOL every hour with USDC)
 *   - Scoped policy enforcement (spend limits, chain lock, expiry)
 *   - Portfolio monitoring before each swap
 *   - Dry-run mode for testing without real transactions
 *   - Detailed logging with trade history
 *
 * Usage:
 *   node agent/dca-agent.js [--dry-run] [--once]
 *
 * Environment variables:
 *   ZERION_API_KEY      — Zerion API key (Option A)
 *   WALLET_PRIVATE_KEY  — Solana private key base58 (Option B: x402)
 *   DCA_FROM_TOKEN      — Token to sell (default: USDC)
 *   DCA_TO_TOKEN        — Token to buy (default: SOL)
 *   DCA_AMOUNT          — Amount per trade (default: 1)
 *   DCA_CHAIN           — Chain to trade on (default: solana)
 *   DCA_INTERVAL_HOURS  — Hours between trades (default: 24)
 *   DCA_MAX_TRADES      — Max number of trades (default: unlimited)
 *   DCA_SPEND_LIMIT     — Max total spend in USD (default: 100)
 *   DCA_WALLET_ADDRESS  — Wallet address to monitor
 */

import { execSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, "..");
const STATE_FILE = join(__dirname, "dca-state.json");

// ─── Configuration ────────────────────────────────────────────────────────────

const CONFIG = {
  fromToken: process.env.DCA_FROM_TOKEN || "USDC",
  toToken: process.env.DCA_TO_TOKEN || "SOL",
  amount: process.env.DCA_AMOUNT || "1",
  chain: process.env.DCA_CHAIN || "solana",
  intervalHours: parseFloat(process.env.DCA_INTERVAL_HOURS || "24"),
  maxTrades: process.env.DCA_MAX_TRADES ? parseInt(process.env.DCA_MAX_TRADES) : Infinity,
  spendLimitUsd: parseFloat(process.env.DCA_SPEND_LIMIT || "100"),
  walletAddress: process.env.DCA_WALLET_ADDRESS || "BBwsHYnbUfDKpninmzd3NfdhGvUiF9ptNsUsH2JH9wwR",
  dryRun: process.argv.includes("--dry-run"),
  runOnce: process.argv.includes("--once"),
};

// ─── Policy Enforcement ───────────────────────────────────────────────────────

/**
 * Scoped Policy: Defines the boundaries within which this agent operates.
 * The agent will REFUSE to execute trades that violate these rules.
 */
const POLICY = {
  name: "dca-solana-policy",
  rules: {
    // Chain lock: only trade on Solana
    allowedChains: ["solana"],

    // Per-trade spend limit (in base token units)
    maxAmountPerTrade: parseFloat(CONFIG.amount) * 2, // max 2x configured amount

    // Total spend limit (USD equivalent)
    maxTotalSpendUsd: CONFIG.spendLimitUsd,

    // Allowed token pairs
    allowedFromTokens: ["USDC", "USDT", "SOL"],
    allowedToTokens: ["SOL", "JUP", "BONK", "WIF", "PYTH"],

    // Time window: agent expires after 30 days
    expiresAt: new Date(Date.now() + 30 * 24 * 3600_000).toISOString(),
  },
};

function enforcePolicy(tradeParams, state) {
  const errors = [];

  // Rule 1: Chain lock
  if (!POLICY.rules.allowedChains.includes(tradeParams.chain)) {
    errors.push(`Chain "${tradeParams.chain}" not allowed. Allowed: ${POLICY.rules.allowedChains.join(", ")}`);
  }

  // Rule 2: Per-trade amount limit
  if (parseFloat(tradeParams.amount) > POLICY.rules.maxAmountPerTrade) {
    errors.push(`Amount ${tradeParams.amount} exceeds per-trade limit of ${POLICY.rules.maxAmountPerTrade}`);
  }

  // Rule 3: Total spend limit
  if (state.totalSpentUsd >= POLICY.rules.maxTotalSpendUsd) {
    errors.push(`Total spend $${state.totalSpentUsd.toFixed(2)} reached limit of $${POLICY.rules.maxTotalSpendUsd}`);
  }

  // Rule 4: Allowed token pairs
  if (!POLICY.rules.allowedFromTokens.includes(tradeParams.fromToken)) {
    errors.push(`From token "${tradeParams.fromToken}" not in allowed list`);
  }
  if (!POLICY.rules.allowedToTokens.includes(tradeParams.toToken)) {
    errors.push(`To token "${tradeParams.toToken}" not in allowed list`);
  }

  // Rule 5: Expiry check
  if (new Date() > new Date(POLICY.rules.expiresAt)) {
    errors.push(`Agent policy expired at ${POLICY.rules.expiresAt}`);
  }

  // Rule 6: Max trades
  if (state.tradeCount >= CONFIG.maxTrades) {
    errors.push(`Max trades (${CONFIG.maxTrades}) reached`);
  }

  return errors;
}

// ─── State Management ─────────────────────────────────────────────────────────

function loadState() {
  if (existsSync(STATE_FILE)) {
    try {
      return JSON.parse(readFileSync(STATE_FILE, "utf8"));
    } catch {
      // ignore
    }
  }
  return {
    tradeCount: 0,
    totalSpentUsd: 0,
    trades: [],
    lastTradeAt: null,
    startedAt: new Date().toISOString(),
  };
}

function saveState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// ─── Zerion CLI Wrapper ───────────────────────────────────────────────────────

function runZerion(args, options = {}) {
  const cmd = `node ${join(ROOT_DIR, "cli/index.js")} ${args.join(" ")}`;
  log(`[CLI] ${cmd}`);
  try {
    const output = execSync(cmd, {
      cwd: ROOT_DIR,
      env: { ...process.env },
      encoding: "utf8",
      timeout: 60_000,
      ...options,
    });
    try {
      return JSON.parse(output);
    } catch {
      return { raw: output };
    }
  } catch (err) {
    const stderr = err.stderr || "";
    const stdout = err.stdout || "";
    try {
      return JSON.parse(stdout || stderr);
    } catch {
      return { error: err.message, stderr, stdout };
    }
  }
}

// ─── Portfolio Analysis ───────────────────────────────────────────────────────

async function analyzePortfolio(walletAddress) {
  log(`[Portfolio] Analyzing wallet ${walletAddress}...`);
  const result = runZerion(["wallet", "analyze", walletAddress]);
  if (result.error) {
    log(`[Portfolio] Warning: ${result.error}`);
    return null;
  }
  return result;
}

// ─── DCA Execution ────────────────────────────────────────────────────────────

async function executeDCA(state) {
  const tradeParams = {
    fromToken: CONFIG.fromToken,
    toToken: CONFIG.toToken,
    amount: CONFIG.amount,
    chain: CONFIG.chain,
  };

  log(`\n${"═".repeat(60)}`);
  log(`[DCA] Trade #${state.tradeCount + 1}`);
  log(`[DCA] ${tradeParams.amount} ${tradeParams.fromToken} → ${tradeParams.toToken} on ${tradeParams.chain}`);
  log(`[DCA] Time: ${new Date().toISOString()}`);

  // 1. Enforce policy
  const violations = enforcePolicy(tradeParams, state);
  if (violations.length > 0) {
    log(`[Policy] ❌ BLOCKED — Policy violations:`);
    violations.forEach((v) => log(`  • ${v}`));
    return { success: false, reason: "policy_violation", violations };
  }
  log(`[Policy] ✅ All policy checks passed`);

  // 2. Analyze portfolio before trade
  const portfolio = await analyzePortfolio(CONFIG.walletAddress);
  if (portfolio) {
    log(`[Portfolio] Total value: $${portfolio.portfolio?.total || "unknown"}`);
  }

  // 3. Execute swap (or dry run)
  if (CONFIG.dryRun) {
    log(`[DCA] 🔵 DRY RUN — skipping actual swap`);
    const trade = {
      id: state.tradeCount + 1,
      timestamp: new Date().toISOString(),
      fromToken: tradeParams.fromToken,
      toToken: tradeParams.toToken,
      amount: tradeParams.amount,
      chain: tradeParams.chain,
      status: "dry_run",
      txHash: null,
    };
    state.trades.push(trade);
    state.tradeCount++;
    state.lastTradeAt = trade.timestamp;
    saveState(state);
    return { success: true, trade };
  }

  log(`[DCA] 🔄 Executing swap via Zerion CLI...`);
  const swapArgs = [
    "swap",
    tradeParams.fromToken,
    tradeParams.toToken,
    tradeParams.amount,
    "--chain", tradeParams.chain,
    "--json",
  ];

  const swapResult = runZerion(swapArgs);

  if (swapResult.error || swapResult.status === "error") {
    log(`[DCA] ❌ Swap failed: ${swapResult.error || swapResult.message}`);
    return { success: false, reason: "swap_failed", error: swapResult };
  }

  // 4. Record trade
  const trade = {
    id: state.tradeCount + 1,
    timestamp: new Date().toISOString(),
    fromToken: tradeParams.fromToken,
    toToken: tradeParams.toToken,
    amount: tradeParams.amount,
    chain: tradeParams.chain,
    status: "executed",
    txHash: swapResult.txHash || swapResult.transaction?.hash || null,
    outputAmount: swapResult.output?.amount || null,
  };

  state.trades.push(trade);
  state.tradeCount++;
  state.totalSpentUsd += parseFloat(tradeParams.amount); // approximate
  state.lastTradeAt = trade.timestamp;
  saveState(state);

  log(`[DCA] ✅ Swap executed! TX: ${trade.txHash || "pending"}`);
  return { success: true, trade };
}

// ─── Scheduler ────────────────────────────────────────────────────────────────

function shouldRunNow(state) {
  if (!state.lastTradeAt) return true;
  const lastTrade = new Date(state.lastTradeAt);
  const nextTrade = new Date(lastTrade.getTime() + CONFIG.intervalHours * 3600_000);
  return new Date() >= nextTrade;
}

function msUntilNextTrade(state) {
  if (!state.lastTradeAt) return 0;
  const lastTrade = new Date(state.lastTradeAt);
  const nextTrade = new Date(lastTrade.getTime() + CONFIG.intervalHours * 3600_000);
  return Math.max(0, nextTrade.getTime() - Date.now());
}

// ─── Logging ──────────────────────────────────────────────────────────────────

function log(msg) {
  const ts = new Date().toISOString();
  console.log(`[${ts}] ${msg}`);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  log("═".repeat(60));
  log("  Zerion DCA Agent v1.0.0");
  log("  Autonomous Dollar-Cost Averaging on Solana");
  log("═".repeat(60));
  log(`[Config] From: ${CONFIG.fromToken} → To: ${CONFIG.toToken}`);
  log(`[Config] Amount per trade: ${CONFIG.amount} ${CONFIG.fromToken}`);
  log(`[Config] Chain: ${CONFIG.chain}`);
  log(`[Config] Interval: every ${CONFIG.intervalHours}h`);
  log(`[Config] Spend limit: $${CONFIG.spendLimitUsd} USD total`);
  log(`[Config] Dry run: ${CONFIG.dryRun}`);
  log(`[Policy] Active policy: ${POLICY.name}`);
  log(`[Policy] Allowed chains: ${POLICY.rules.allowedChains.join(", ")}`);
  log(`[Policy] Expires: ${POLICY.rules.expiresAt}`);

  const state = loadState();
  log(`[State] Trades executed so far: ${state.tradeCount}`);
  log(`[State] Total spent: $${state.totalSpentUsd.toFixed(2)}`);

  if (CONFIG.runOnce) {
    // Run exactly once
    await executeDCA(state);
    printSummary(state);
    return;
  }

  // Continuous loop
  log("\n[Agent] Starting continuous DCA loop...");
  while (true) {
    const freshState = loadState();

    if (shouldRunNow(freshState)) {
      await executeDCA(freshState);
    } else {
      const ms = msUntilNextTrade(freshState);
      const hours = (ms / 3600_000).toFixed(2);
      log(`[Agent] Next trade in ${hours}h. Sleeping...`);
    }

    if (CONFIG.runOnce) break;

    // Sleep for 60 seconds before checking again
    await new Promise((r) => setTimeout(r, 60_000));
  }

  printSummary(loadState());
}

function printSummary(state) {
  log("\n" + "═".repeat(60));
  log("  DCA Agent Summary");
  log("═".repeat(60));
  log(`  Total trades: ${state.tradeCount}`);
  log(`  Total spent:  $${state.totalSpentUsd.toFixed(2)} USD`);
  log(`  Started at:   ${state.startedAt}`);
  log(`  Last trade:   ${state.lastTradeAt || "none"}`);
  if (state.trades.length > 0) {
    log("\n  Trade History:");
    state.trades.forEach((t) => {
      log(`    #${t.id} [${t.timestamp}] ${t.amount} ${t.fromToken}→${t.toToken} | ${t.status} | TX: ${t.txHash || "N/A"}`);
    });
  }
  log("═".repeat(60));
}

main().catch((err) => {
  console.error("[Fatal]", err);
  process.exit(1);
});

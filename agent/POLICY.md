# DCA Agent — Scoped Policy Documentation

This document describes the safety policies enforced by the Zerion DCA Agent.

## Active Policy: `dca-solana-policy`

The agent enforces **6 hard rules** before every trade. Any violation causes the trade to be **blocked** — the agent will never override these rules.

### Rule 1: Chain Lock
```
allowedChains: ["solana"]
```
The agent is locked to Solana only. It will refuse to execute trades on any other chain (Ethereum, Base, Arbitrum, etc.), even if instructed to do so.

### Rule 2: Per-Trade Spend Limit
```
maxAmountPerTrade: 2× configured DCA_AMOUNT
```
Each individual trade cannot exceed twice the configured DCA amount. This prevents runaway trades due to misconfiguration or external manipulation.

### Rule 3: Total Spend Limit
```
maxTotalSpendUsd: DCA_SPEND_LIMIT (default: $100)
```
The agent tracks cumulative spending. Once the total spend reaches the configured limit, all future trades are blocked until the limit is manually reset.

### Rule 4: Allowed Token Pairs
```
allowedFromTokens: ["USDC", "USDT", "SOL"]
allowedToTokens:   ["SOL", "JUP", "BONK", "WIF", "PYTH"]
```
Only pre-approved token pairs are permitted. The agent cannot be instructed to trade arbitrary tokens.

### Rule 5: Policy Expiry
```
expiresAt: 30 days from agent start
```
The agent policy automatically expires after 30 days. After expiry, all trades are blocked until the policy is renewed. This prevents indefinite autonomous operation without human review.

### Rule 6: Max Trades
```
maxTrades: DCA_MAX_TRADES (default: unlimited)
```
Optionally cap the total number of trades the agent can execute.

## Policy Enforcement Flow

```
User configures agent
        ↓
Agent wakes up on schedule
        ↓
[Policy Check] ← enforcePolicy() runs ALL 6 rules
        ↓
  PASS?  ──YES──→  Execute swap via Zerion CLI
    │                       ↓
    NO               Record trade in state
    ↓
  Log violation
  Block trade
  Continue loop
```

## State Persistence

The agent saves its state to `agent/dca-state.json` after every trade:
- `tradeCount`: total trades executed
- `totalSpentUsd`: cumulative USD spent
- `trades[]`: full trade history with timestamps and TX hashes
- `lastTradeAt`: timestamp of last trade (used for scheduling)

## Resetting the Agent

To reset spend tracking (e.g., after manual review):
```bash
rm agent/dca-state.json
```

To update the spend limit without resetting history, set a new `DCA_SPEND_LIMIT` environment variable.

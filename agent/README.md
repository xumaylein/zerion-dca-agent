# Zerion DCA Agent — Autonomous Dollar-Cost Averaging on Solana

This project is a submission for the **Frontier Hackathon: Build a Autonomous Onchain Agent using Zerion CLI**.

It extends the official `zerion-ai` CLI to create a fully autonomous Dollar-Cost Averaging (DCA) agent that executes real onchain swaps on Solana, protected by strict scoped policies.

## Features

- **Autonomous Execution**: Runs continuously on a configurable schedule (e.g., buy 1 SOL every 24 hours).
- **Real Onchain Swaps**: Uses the Zerion CLI as the execution layer to route and execute real transactions on Solana.
- **Scoped Policy Enforcement**: Implements 6 hard-coded safety rules (chain lock, spend limits, token whitelists, expiry) that the agent cannot override.
- **Portfolio Awareness**: Analyzes the wallet's portfolio value before executing trades.
- **State Management**: Tracks trade history, cumulative spend, and execution timestamps in a local JSON state file.
- **Dry-Run Mode**: Allows testing the scheduling and policy logic without executing real transactions.

## How It Works

The agent is built as a Node.js wrapper around the `zerion` CLI.

1. **Wake Up**: The agent wakes up based on the `DCA_INTERVAL_HOURS` configuration.
2. **Policy Check**: It evaluates the planned trade against the `dca-solana-policy`. If any rule is violated (e.g., spend limit reached), the trade is blocked.
3. **Portfolio Analysis**: It runs `zerion wallet analyze` to log the current portfolio state.
4. **Execution**: It executes `zerion swap <from> <to> <amount> --chain solana --json`.
5. **State Update**: It records the transaction hash and updates the cumulative spend in `agent/dca-state.json`.

## Setup & Installation

1. **Clone the repository**:
   ```bash
   git clone https://github.com/yourusername/zerion-dca-agent.git
   cd zerion-dca-agent
   npm install
   ```

2. **Configure Environment**:
   Copy the example config and add your keys:
   ```bash
   cp agent/config.example.env agent/.env
   ```
   Edit `agent/.env` to include your authentication method (API Key or x402 Private Key) and configure your DCA parameters.

3. **Run the Agent**:
   ```bash
   # Run once in dry-run mode to test configuration
   node agent/dca-agent.js --dry-run --once

   # Start the continuous autonomous loop
   node agent/dca-agent.js
   ```

## Scoped Policies

Safety is paramount for autonomous agents. This agent implements a strict policy engine (`agent/POLICY.md`) with the following rules:

1. **Chain Lock**: Only `solana` is allowed.
2. **Per-Trade Limit**: Maximum 2x the configured DCA amount per trade.
3. **Total Spend Limit**: Hard cap on cumulative USD spend.
4. **Token Whitelist**: Only pre-approved tokens (USDC, USDT, SOL, JUP, BONK, WIF, PYTH) can be traded.
5. **Expiry**: The agent automatically expires 30 days after initialization.
6. **Max Trades**: Optional cap on the total number of executions.

## Submission Details

- **Track**: Build a Autonomous Onchain Agent using Zerion CLI
- **Ecosystem**: Solana
- **Execution Layer**: Zerion CLI (`cli/index.js`)

## Demo: Dry-Run Execution Log

The following is a real execution log of the agent running in `--dry-run` mode, demonstrating its policy enforcement and portfolio analysis capabilities:

```text
════════════════════════════════════════════════════════════
  Zerion DCA Agent v1.0.0
  Autonomous Dollar-Cost Averaging on Solana
════════════════════════════════════════════════════════════
[Config] From: USDC → To: SOL
[Config] Amount per trade: 1 USDC
[Config] Chain: solana
[Config] Interval: every 24h
[Config] Spend limit: $100 USD total
[Config] Dry run: true
[Policy] Active policy: dca-solana-policy
[Policy] Allowed chains: solana
[Policy] Expires: 2026-05-16T11:28:47.885Z
[State] Trades executed so far: 0
[State] Total spent: $0.00

════════════════════════════════════════════════════════════
[DCA] Trade #1
[DCA] 1 USDC → SOL on solana
[DCA] Time: 2026-04-16T11:28:47.890Z
[Policy] ✅ All policy checks passed
[Portfolio] Analyzing wallet BBwsHYnbUfDKpninmzd3NfdhGvUiF9ptNsUsH2JH9wwR...
[CLI] node /home/ubuntu/zerion-dca-agent/cli/zerion.js analyze BBwsHYnbUfDKpninmzd3NfdhGvUiF9ptNsUsH2JH9wwR
[Portfolio] Total value: $unknown
[DCA] 🔵 DRY RUN — skipping actual swap

════════════════════════════════════════════════════════════
  DCA Agent Summary
════════════════════════════════════════════════════════════
  Total trades: 1
  Total spent:  $0.00 USD
  Started at:   2026-04-16T11:28:47.890Z
  Last trade:   2026-04-16T11:28:48.751Z

  Trade History:
    #1 [2026-04-16T11:28:48.751Z] 1 USDC→SOL | dry_run | TX: N/A
════════════════════════════════════════════════════════════
```
```

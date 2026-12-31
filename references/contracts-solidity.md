# Smart contracts: Solidity (Foundry, EVM) and dApps

House conventions for EVM smart contracts and the apps that use them:
Solidity 0.8.x built and tested with **Foundry** (forge, cast, anvil),
**OpenZeppelin Contracts 5.x**, Slither for static analysis, and on the client
side **wagmi 3 + viem 2** inside the house React frontend (TanStack Query is
already its data layer). A backend that reads the chain uses viem too (Hono) or
its own stack's client, and follows the indexing rules in §8.

Contracts are **immutable by default**. A deployed contract can't be patched,
it holds or moves money, and anyone can call it, so the bar is higher than for
any other house stack:
- **The agent never deploys to or transacts on a public chain** — testnet or
  mainnet — and never touches a real private key. Only a local Anvil node
  (including a local fork) is in reach (Environment Restrictions in
  `~/.claude/CLAUDE.md`; §7).
- **Every contract that holds value gets a threat model**
  (`security-threat-model-and-tests.md` §1–2) before code, and an external audit
  before mainnet.

UX laws and accessibility apply to dApp pages exactly as to other pages
(`frontend-ux.md`). Tooling and the `check` command are in
`tooling-and-config.md` §13.

## Table of contents
1. [Folder structure](#1-folder-structure)
2. [Compiler, dependencies and config](#2-compiler-dependencies-and-config)
3. [Contract design](#3-contract-design)
4. [Upgradeability (only when justified)](#4-upgradeability-only-when-justified)
5. [Testing](#5-testing)
6. [Static analysis and audit readiness](#6-static-analysis-and-audit-readiness)
7. [Deployment and keys](#7-deployment-and-keys)
8. [Backend: reading the chain, indexing and wallet login](#8-backend-reading-the-chain-indexing-and-wallet-login)
9. [dApp frontend (wagmi + viem)](#9-dapp-frontend-wagmi--viem)
10. [Logging, privacy and analytics](#10-logging-privacy-and-analytics)
11. [OWASP Smart Contract Top 10 mapping](#11-owasp-smart-contract-top-10-mapping)
- [Flags](#flags)

---

## 1. Folder structure

A Foundry project, as its own repo or as the `contracts/` package of a monorepo
beside `backend/` and `web/` (`git-and-release.md` §6).

```
contracts/
  foundry.toml               # compiler, EVM version, fuzz/invariant settings (§2)
  remappings.txt             # @openzeppelin/contracts/=lib/openzeppelin-contracts/contracts/ …
  lib/                       # forge install dependencies, pinned to release tags (§2)
  src/
    <Name>.sol               # one top-level contract per file; interfaces in src/interfaces/
    interfaces/I<Name>.sol
    libraries/               # internal libraries only
  test/
    <Name>.t.sol             # unit + fuzz tests per contract (§5)
    invariant/<Name>.invariant.t.sol
    fork/<Name>.fork.t.sol   # tests against a local fork (§5)
    mocks/                   # test-only tokens and oracles; never imported from src/
  script/
    Deploy<Name>.s.sol       # deploy scripts (§7)
    config/<chainId>.json    # per-chain addresses and parameters — no keys
  deployments/<chainId>.json # what was deployed where (§7), committed
  docs/threat-model.md       # required for any contract that holds value
```

- **Interfaces are the contract with the outside world.** The frontend and backend consume generated ABIs (§9), never hand-copied JSON.
- **No test or mock code in `src/`**, and no `console.log` import from `forge-std` in `src/`.
- `out/`, `cache/` and `broadcast/*/run-latest.json` for local chains (chain id 31337) are gitignored; `deployments/` is the record.

## 2. Compiler, dependencies and config

- **Pin the compiler exactly.** Deployable contracts use `pragma solidity 0.8.39;` (no caret) and `foundry.toml` sets the same `solc_version`, so the bytecode an auditor reviewed is the bytecode that ships. Libraries meant for reuse may use a range (`^0.8.24`). Before pinning, read the compiler's known-bugs list for that version (Solidity docs, "List of Known Bugs").
- **Set `evm_version` explicitly** to the newest EVM version **every** target chain supports (L2s and sidechains often lag mainnet). A newer default can emit opcodes a chain rejects.
- **`via_ir` is a decision, not a default:** it changes codegen and has had its own high-severity bugs. Turn it on only for a reason (stack-too-deep, gas), record why in `foundry.toml`, and keep it the same between audit and deploy.
- **Optimizer** on with explicit `optimizer_runs` (200 for contracts called a lot; lower for deploy-size limits). Changing it after audit means re-testing.
- **Dependencies:** OpenZeppelin Contracts (and `contracts-upgradeable` only for §4) via `forge install OpenZeppelin/openzeppelin-contracts@v5.x.y`, **pinned to an audited release tag**, never a branch, `master` or the unaudited `dev` npm tag. `forge-std` pinned the same way. Never copy library code into `src/`.
- **New dependency = review.** Each one is code that runs with your contract's authority. Check its audits and maintenance before adding it (`security-web-api.md` A03).

```toml
# foundry.toml
[profile.default]
src = "src"
test = "test"
script = "script"
libs = ["lib"]
solc_version = "0.8.39"
evm_version = "prague"          # the newest version all target chains support — check each chain
optimizer = true
optimizer_runs = 200
via_ir = false                  # only with a recorded reason (§2)
fs_permissions = [
  { access = "read", path = "./script/config" },
  { access = "read-write", path = "./deployments" },
]

[fuzz]
runs = 1000

[invariant]
runs = 256
depth = 100

[rpc_endpoints]
mainnet = "${MAINNET_RPC_URL}"  # fork tests only (§5); the URL comes from .env, never committed
```

## 3. Contract design

**Shape**
- **Small and boring.** One responsibility per contract, as little state as possible, no clever assembly. Inline `assembly` only with a comment proving why and a test for it.
- **Custom errors** with parameters (`error InsufficientHeld(uint256 requested, uint256 available);`), not revert strings.
- **An event for every state change** a user, indexer or auditor cares about, with the actor and amounts `indexed` where they'll be filtered (§8).
- **NatSpec** (`@notice`, `@param`, `@return`) on every external and public function; the threat model and NatSpec are what auditors read first.
- `immutable` / `constant` for anything set once. Explicit visibility everywhere.

**Access control** (SC01)
- `Ownable2Step` for a single owner, `AccessControl` (or `AccessManager`) when there are roles. Every privileged function is listed in the threat model with who holds the role.
- **On public chains the owner or admin is a multisig** (Safe), never an EOA, and parameter changes that affect users go through a `TimelockController`.
- Never `tx.origin` for authorization. Never assume `msg.sender == tx.origin` or `extcodesize == 0` means "a plain wallet": with EIP-7702, EOAs can run code.

**Moving value** (SC06, SC08)
- **Checks → effects → interactions:** validate, update state **and emit events**, then make external calls last. Add `nonReentrant` (`ReentrancyGuardTransient` from OpenZeppelin) on every function that calls out, as defence in depth, not instead of the order. It makes solc print warning 2394 (transient storage) from OpenZeppelin's `TransientSlot.sol`; that use is safe, because the guard clears its slot on every call. Leave the warning visible rather than silencing code 2394 project-wide, so your own transient storage still gets flagged.
- **Pull over push:** credit balances and let recipients `withdraw`; never loop over recipients sending funds.
- **ERC-20s through `SafeERC20`** (`safeTransfer`, `safeTransferFrom`, `forceApprove`). Tokens differ: if the contract accepts arbitrary tokens, measure **balance deltas** (fee-on-transfer) and document that rebasing tokens aren't supported; otherwise allow-list tokens.
- Native ETH is sent with `Address.sendValue` or a checked low-level `call`, never `transfer`/`send` (2300 gas). Every low-level call's success is checked.

**Inputs, maths and external data** (SC02–SC05, SC07, SC09)
- **Validate every input:** zero addresses, zero amounts, array length limits, deadlines, slippage bounds (`minAmountOut`).
- **No unbounded loops** over user-growable arrays; paginate or restructure (DoS).
- Arithmetic is checked in 0.8. `unchecked` only with a comment proving it can't overflow, and a fuzz test.
- **Rounding always favours the protocol** (`Math.mulDiv` with an explicit `Rounding`), multiply before divide, and fixed-point scales are named constants. ERC-4626 vaults use OpenZeppelin's implementation with its virtual-share offset (first-depositor inflation attack).
- **Prices come from a robust oracle** (e.g. Chainlink) with **staleness, round-completeness and min/max checks**, never from a DEX spot price or `balanceOf` ratios in the same transaction (flash-loan manipulation). Anything a single transaction can move is not a price.
- **No on-chain randomness** from `block.prevrandao`, timestamps or hashes; use a VRF.
- **Signatures:** EIP-712 typed data with a domain separator (chain id + contract address), a per-signer **nonce** and a **deadline**; recover with OpenZeppelin `ECDSA` / `SignatureChecker` (also handles ERC-1271 smart-contract wallets). Never sign or accept raw `keccak256(abi.encodePacked(...))` of user-controlled dynamic values.

```solidity
// src/Escrow.sol
// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// @title Escrow for one ERC-20
/// @notice Payers deposit, the owner (a multisig) allocates to payees, payees withdraw.
contract Escrow is Ownable2Step, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    uint256 public unallocated;
    mapping(address payee => uint256 amount) public owed;

    event Deposited(address indexed payer, uint256 amount);
    event Released(address indexed payee, uint256 amount);
    event Withdrawn(address indexed payee, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error InsufficientHeld(uint256 requested, uint256 available);
    error NothingOwed();

    constructor(IERC20 token_, address owner_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
    }

    /// @notice Deposit `amount`; what's credited is what actually arrived (fee-on-transfer safe).
    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - before;
        unallocated += received;
        emit Deposited(msg.sender, received);
    }

    /// @notice Allocate `amount` of the unallocated balance to `payee`.
    function release(address payee, uint256 amount) external onlyOwner {
        if (payee == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (amount > unallocated) revert InsufficientHeld(amount, unallocated);
        unallocated -= amount;
        owed[payee] += amount;
        emit Released(payee, amount);
    }

    /// @notice Withdraw everything owed to the caller (pull payment).
    function withdraw() external nonReentrant {
        uint256 amount = owed[msg.sender];
        if (amount == 0) revert NothingOwed();
        owed[msg.sender] = 0;                     // effects, including the event, before the call
        emit Withdrawn(msg.sender, amount);
        token.safeTransfer(msg.sender, amount);
    }
}
```

## 4. Upgradeability (only when justified)

**Default: not upgradeable.** An upgrade key is a key that can take every
user's funds, so a proxy needs a reason recorded in the threat model (a
long-lived protocol whose rules must evolve, a regulator's requirement), not
"in case of bugs". Prefer migration (deploy v2, let users move) or a pause
switch with a narrow scope.

When it is justified:
- **UUPS** via `@openzeppelin/contracts-upgradeable` (`UUPSUpgradeable`, `Initializable`), deployed and upgraded with OpenZeppelin's `openzeppelin-foundry-upgrades` library, which validates storage layout and initializers. Not Transparent proxies, not hand-rolled proxies, not `delegatecall` to user-supplied addresses.
- `_authorizeUpgrade` is restricted to a role held by a **TimelockController behind a Safe multisig**. Users get the timelock delay to exit before an upgrade lands.
- The implementation's constructor calls `_disableInitializers()`; `initialize` is called **in the same transaction** as the proxy deployment, never later (front-running).
- **Storage:** ERC-7201 namespaced storage (OpenZeppelin 5's pattern); never reorder, remove or change the type of a storage variable. The upgrade check runs in CI against the previous release's build info.
- Every upgrade is a release with a patch note (`git-and-release.md` §4), its own review, and a fork test that performs the upgrade against the live state (§5).

## 5. Testing

| Kind | How |
|---|---|
| Unit | `forge test`, one `test/<Name>.t.sol` per contract: `test_<Behaviour>` for success paths, `test_RevertWhen_<Condition>` with `vm.expectRevert(<CustomError>.selector …)` for every revert, `vm.expectEmit` for every event |
| Fuzz | Any function taking numbers or addresses gets a `testFuzz_` variant with inputs narrowed by `bound(...)` (not `vm.assume` for ranges). `[fuzz] runs = 1000` locally; CI runs more |
| Invariant | Protocol-level truths in `test/invariant/` with a **handler** contract that calls the system in realistic sequences, e.g. "token balance >= unallocated + Σ owed" (not `==`: anyone can send tokens straight to the contract), "total supply == Σ balances", "no one withdraws more than deposited" |
| Fork | `test/fork/` against a **local** fork (`vm.createSelectFork("mainnet", <pinned block>)`), for integrations with real tokens, oracles and protocols, and for every upgrade (§4). The RPC URL comes from `.env`; the fork itself runs locally (Environment Restrictions) |
| Access control | For every privileged function: a test that a stranger is rejected, and that the role holder succeeds |
| Gas | `forge snapshot` committed as `.gas-snapshot`; `forge snapshot --check` in CI flags unexpected changes |
| Coverage | `forge coverage` reviewed for untested branches in value-moving code; a number is not the goal |

- **A bug fix starts with a failing test** that reproduces the exploit path (`debugging.md`), as a unit or fork test.
- Mocks live in `test/mocks/`; prefer real OpenZeppelin implementations, and a fork for real third-party contracts, over hand-written mocks of them.
- Tests assert **balances and events**, not just "didn't revert".

```solidity
// test/Escrow.t.sol
// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Escrow} from "../src/Escrow.sol";
import {MockToken} from "./mocks/MockToken.sol";

contract EscrowTest is Test {
    MockToken internal token;
    Escrow internal escrow;
    address internal owner = makeAddr("owner");
    address internal payer = makeAddr("payer");
    address internal payee = makeAddr("payee");

    function setUp() public {
        token = new MockToken();
        escrow = new Escrow(token, owner);
        token.mint(payer, 1_000_000e18);
        vm.prank(payer);
        token.approve(address(escrow), type(uint256).max);   // fine in a test; never as a dApp default (§9)
    }

    function testFuzz_ReleaseThenWithdrawPaysExactly(uint256 depositAmount, uint256 releaseAmount) public {
        depositAmount = bound(depositAmount, 1, 1_000_000e18);
        releaseAmount = bound(releaseAmount, 1, depositAmount);

        vm.prank(payer);
        escrow.deposit(depositAmount);
        vm.prank(owner);
        escrow.release(payee, releaseAmount);

        vm.expectEmit(address(escrow));
        emit Escrow.Withdrawn(payee, releaseAmount);
        vm.prank(payee);
        escrow.withdraw();

        assertEq(token.balanceOf(payee), releaseAmount);
        assertEq(token.balanceOf(address(escrow)), depositAmount - releaseAmount);
    }

    function test_RevertWhen_StrangerReleases() public {
        vm.prank(payer);
        escrow.deposit(100);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, payee));
        vm.prank(payee);
        escrow.release(payee, 100);
    }
}
```

## 6. Static analysis and audit readiness

- **`forge lint`** runs on every `forge build` (Foundry's default); its findings are fixed or suppressed inline with a reason.
- **Slither** (`slither .`) in CI and before every review. Findings are fixed, or triaged into the committed `slither.db.json` with a reason; an untriaged high or medium finding fails CI.
- **Before mainnet** (any contract that will hold value): a frozen commit, the threat model, NatSpec, 100 % of external functions covered by tests including reverts, invariant tests, Slither clean, then an **external audit**. Fixes after the audit are re-reviewed by the auditor. A bug bounty and an incident plan (who can pause, how users are told) exist before launch.
- Audit reports are committed under `docs/audits/`, and the deployed bytecode is checked to match the audited commit (same compiler, settings and source).

## 7. Deployment and keys

**What the agent may do** (Environment Restrictions in `~/.claude/CLAUDE.md`):
- Run `anvil` (or `anvil --fork-url ... --chain-id 31337` for a local fork: without the flag a fork keeps the public chain's id, and scripts and wallets take it for the real one) and deploy or send transactions **only to that local node**, using Anvil's unlocked dev accounts (`forge script ... --rpc-url http://127.0.0.1:8545 --unlocked --sender <anvil account> --broadcast`), so no key appears anywhere.
- Prepare a deploy for a public chain — the script, the `script/config/<chainId>.json`, and the exact command — and **hand it to the user to run**. Testnet or mainnet, the agent doesn't broadcast, sign, or verify on an explorer.
- Read-only calls to a public RPC (`cast call`, `cast logs`, fetching a receipt) are fine; they move nothing.

**Keys**
- **No private key or seed phrase in `.env`, a file, a CI variable, a command line or the repo.** Deployers sign with an encrypted Foundry keystore (`cast wallet import deployer --interactive`, then `--account deployer`) or a hardware wallet (`--ledger`). Anvil's published dev keys are the only exception, and only against chain id 31337.
- Deployer keys are single-purpose and hold only gas money; **ownership moves to the multisig inside the deploy script**, and a post-deploy check confirms the owner on chain.

**Scripts and records**
- Deploy scripts read every address and parameter from `script/config/<chainId>.json`; nothing chain-specific is hardcoded. A script refuses to run if a required config value is missing or, on a public chain, the owner isn't a Safe with a threshold of at least 2. It asks the Safe itself: `owner.code.length > 0` is also true for an EOA with an EIP-7702 delegation (§3).
- Each deployment is recorded in `deployments/<chainId>.json` (contract, address, deploy tx hash, block, git commit, compiler version and settings) in the same commit as the release. The frontend and backend read addresses from there (§8, §9).
- Source is verified on the chain's explorer as part of the user's deploy (`--verify`).

```solidity
// script/DeployEscrow.s.sol
// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Escrow} from "../src/Escrow.sol";

interface ISafe {
    function getThreshold() external view returns (uint256);
}

contract DeployEscrow is Script {
    function run() external returns (Escrow escrow) {
        string memory config = vm.readFile(string.concat("script/config/", vm.toString(block.chainid), ".json"));
        address token = vm.parseJsonAddress(config, ".token");
        address owner = vm.parseJsonAddress(config, ".owner");          // a Safe multisig on public chains
        if (block.chainid != 31337) require(ISafe(owner).getThreshold() >= 2, "owner must be a Safe with a threshold of 2+");

        vm.startBroadcast();      // the signer comes from --unlocked/--account/--ledger, never from this file
        escrow = new Escrow(IERC20(token), owner);
        vm.stopBroadcast();
    }
}
```

```sh
# local (the agent may run this)
anvil
forge script script/DeployEscrow.s.sol --rpc-url http://127.0.0.1:8545 --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 --broadcast

# public chain (the user runs this)
forge script script/DeployEscrow.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL" --account deployer --sender <deployer address> --broadcast --verify
```

## 8. Backend: reading the chain, indexing and wallet login

**The chain is an external system** behind an adapter, like any other
integration (`backend-architecture.md`; `security-web-api.md` API10):
- One `ChainClient` adapter per chain in `app/core/chain/` (viem `createPublicClient` in Hono; the stack's own client elsewhere), with explicit timeouts and retries, and the RPC URL from settings. RPC providers are unreliable: support a fallback URL.
- **Never trust a client-reported transaction.** When the frontend says "I paid", the backend fetches the receipt from its own RPC, checks `status`, the contract address, the decoded event and its arguments, and the confirmation depth before acting.
- **Finality before money moves:** act on the `finalized` (or `safe`) block tag, or a per-chain confirmation count recorded in config. A pending or recently mined transaction can still disappear in a reorg.

**Indexing events**
- A worker reads logs in block ranges from a stored **cursor** (`chain_id`, `last_processed_block`), only up to the finalized block, and writes events into a table keyed **`UNIQUE (chain_id, tx_hash, log_index)`**, so reprocessing is idempotent.
- Store `block_number` and `block_hash` with each event; if a reorg is detected (stored hash ≠ canonical hash), roll back to the fork point and re-read.
- **Amounts are integers:** `NUMERIC(78, 0)` in SQL (fits `uint256`), `bigint` in TypeScript, `Decimal`/`int` in Python; never float or JS `number`. Addresses are stored in one canonical form (lowercase), and shown checksummed.
- The indexer is the backend's source of on-chain facts; business events derived from it go through the normal outbox (`product-analytics.md`, `analytics-business-events.md`).

**Wallet login (Sign-In with Ethereum)**
- SIWE (EIP-4361): the server issues a single-use **nonce**, the client signs a message with the server's **domain**, URI, **chain id**, nonce and expiry, and the server verifies it with viem's `verifySiweMessage` (which also handles ERC-1271/6492 smart-contract wallets). Then it starts a normal server session (`security-topics.md` §2). Never accept a bare signature over a fixed string.
- A wallet address identifies an account; it is not proof of anything else (KYC, ownership of an off-chain identity).

**Server-side signing** (relayers, payouts): only through a KMS/HSM-backed signer with spending limits and its own threat model, never a raw key in settings.

## 9. dApp frontend (wagmi + viem)

`frontend-data-layer.md` applies: wagmi hooks are TanStack Query under the
hood, so they follow the same layering — called from feature hooks used by
containers, never from presentational components.

- **Setup:** one `createConfig` in `lib/web3/config.ts` with the supported chains, connectors (`injected`, WalletConnect) and an `http(...)` transport per chain from `lib/env.ts`. `<WagmiProvider>` wraps the app's existing `<QueryClientProvider>`, sharing the one `queryClient`. Register the config type (`declare module 'wagmi' { interface Register { config: typeof wagmiConfig } }`).
- **RPC URLs in the browser are public.** A `VITE_*` RPC URL with a paid key is visible to everyone: restrict the key by domain at the provider, or proxy RPC through the backend (`security-topics.md` §9).
- **Typed ABIs, generated:** `@wagmi/cli` with its Foundry plugin generates `lib/web3/generated.ts` from `contracts/out`; addresses come from `deployments/<chainId>.json`. No hand-copied ABI JSON, no `as Abi` casts.
- **wagmi 3 names:** `useConnection` (not the deprecated `useAccount`), and write hooks return TanStack's `mutate` / `mutateAsync` (`writeContract` is a deprecated alias).
- **Every write is simulate → write → wait:** `useSimulateContract` first (it surfaces reverts and custom errors before the wallet opens), then `useWriteContract().mutate(simulation.data.request)`, then `useWaitForTransactionReceipt` with the chain's confirmation count. Invalidate the affected reads when the receipt arrives.
- **Show every state** of a transaction (`frontend-ux.md`): waiting for the wallet, rejected by the user (not an error), submitted with an explorer link, confirming, confirmed, reverted with the decoded custom error in plain words, replaced or dropped.
- **Wrong network:** detect it and offer `useSwitchChain`; never send a transaction on a chain the app didn't expect.
- **Amounts** are `bigint` end to end; convert with `parseUnits`/`formatUnits` using the token's `decimals`, never `Number` or floats.
- **Approvals:** request the **exact amount** (or use an EIP-2612 permit / Permit2 signature), never unlimited by default. Show what is being approved, to which contract.
- **Signatures** the app asks for are EIP-712 typed data (§3), displayed by the wallet; never `personal_sign` of an opaque hash.

```ts
// lib/web3/config.ts
import { createConfig, http } from 'wagmi';
import { base, baseSepolia } from 'wagmi/chains';
import { injected, walletConnect } from 'wagmi/connectors';
import { env } from '@/lib/env';

export const wagmiConfig = createConfig({
  chains: [base, baseSepolia],
  connectors: [injected(), walletConnect({ projectId: env.VITE_WALLETCONNECT_PROJECT_ID })],
  transports: {
    [base.id]: http(env.VITE_BASE_RPC_URL),
    [baseSepolia.id]: http(env.VITE_BASE_SEPOLIA_RPC_URL),
  },
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
```

```ts
// features/escrow/hooks/useWithdraw.ts — simulate, write, wait; reads refresh on the receipt
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useConnection, useReadContract, useSimulateContract, useWaitForTransactionReceipt, useWriteContract } from 'wagmi';
import { escrowAbi } from '@/lib/web3/generated';
import { escrowAddress, targetChainId, confirmations } from '@/lib/web3/deployments';

export function useWithdraw() {
  const queryClient = useQueryClient();
  const { address } = useConnection();

  const owed = useReadContract({
    address: escrowAddress,
    abi: escrowAbi,
    functionName: 'owed',
    args: address ? [address] : undefined,
    chainId: targetChainId,
    query: { enabled: Boolean(address) },
  });

  const simulation = useSimulateContract({
    address: escrowAddress,
    abi: escrowAbi,
    functionName: 'withdraw',
    chainId: targetChainId,
    account: address,
    query: { enabled: Boolean(address) && (owed.data ?? 0n) > 0n },
  });

  const write = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: write.data, chainId: targetChainId, confirmations });

  useEffect(() => {
    if (receipt.isSuccess) void queryClient.invalidateQueries({ queryKey: owed.queryKey });
  }, [receipt.isSuccess, queryClient, owed.queryKey]);

  return {
    owed: owed.data,
    canWithdraw: simulation.isSuccess,
    simulationError: simulation.error,           // decoded custom error, shown in plain words
    withdraw: () => simulation.data && write.mutate(simulation.data.request),
    isAwaitingWallet: write.isPending,
    txHash: write.data,
    isConfirming: receipt.isLoading,
    isConfirmed: receipt.isSuccess,
    error: write.error ?? receipt.error,
  };
}
```

## 10. Logging, privacy and analytics

- **Never log, store or send** private keys, seed phrases, keystore passwords, or SIWE nonces after use. Signatures and transaction hashes are public and fine to log.
- **Wallet addresses are personal data** once they're linked to a person or account: the chain makes their whole history public. Don't send raw addresses to analytics vendors (`product-analytics.md` §8); use the internal account id.
- Log chain events in the house style (`backend-logging.md` §1): `chain.event.indexed {chain_id} {tx_hash} {log_index}`, `chain.reorg.detected {chain_id} {block_number}`.
- **Monitoring after launch:** alerts on privileged-function calls (owner, upgrade, pause), unusual outflows, and oracle staleness, read from the indexer.

## 11. OWASP Smart Contract Top 10 mapping

OWASP Smart Contract Top 10:2026.

| ID | Where it's handled |
|---|---|
| SC01 Access Control Vulnerabilities | §3 access control: `Ownable2Step`/`AccessControl`, multisig + timelock, no `tx.origin`; §5 a stranger-rejected test for every privileged function |
| SC02 Business Logic Vulnerabilities | Threat model before code; §5 invariant tests for protocol truths; §6 external audit |
| SC03 Price Oracle Manipulation | §3: robust oracle with staleness and bounds checks, never a same-transaction spot price |
| SC04 Flash Loan–Facilitated Attacks | §3: no price or vote weight that one transaction can move; §5 fork tests of the attack path |
| SC05 Lack of Input Validation | §3: zero checks, bounds, deadlines, slippage limits; §5 fuzz tests |
| SC06 Unchecked External Calls | §3: `SafeERC20`, `Address.sendValue`, every low-level call checked |
| SC07 Arithmetic Errors (Rounding & Precision) | §3: protocol-favouring rounding with `Math.mulDiv`, multiply before divide, ERC-4626 offset; fuzz tests |
| SC08 Reentrancy Attacks | §3: checks → effects → interactions, `nonReentrant` on calls out, pull payments |
| SC09 Integer Overflow and Underflow | Solidity 0.8 checked maths; `unchecked` only with a proof comment and a fuzz test |
| SC10 Proxy & Upgradeability Vulnerabilities | §4: immutable by default; UUPS with validated storage layout, `_disableInitializers`, atomic initialize, timelocked upgrades |

---

## Flags

- A floating pragma (`^0.8.x`) on a deployable contract; `solc_version` or `evm_version` not pinned; `via_ir` toggled without a recorded reason or changed after audit
- A dependency on a branch, `master` or the `dev` tag; library code copied into `src/`
- `tx.origin` for auth; `msg.sender == tx.origin` or `extcodesize` used as "is a wallet"; an EOA owner or admin on a public chain; privileged parameter changes with no timelock
- An external call before state updates or events; a value-moving function without `nonReentrant`; push payments in a loop; `transfer`/`send` for ETH; an unchecked low-level call; raw `IERC20.transfer` instead of `SafeERC20`
- Unbounded loops over user-growable arrays; missing zero/bounds/deadline/slippage checks
- `unchecked` without a proof comment; division before multiplication; rounding in the user's favour
- A spot DEX price or balance ratio used as a price; an oracle read without staleness or bounds checks; randomness from block data
- Signatures without EIP-712 domain, nonce or deadline; `ecrecover` called directly
- A proxy without a recorded reason; a Transparent or hand-rolled proxy; `initialize` callable after deployment; no `_disableInitializers()`; storage variables reordered or retyped
- A revert path or event with no test; fuzzing with `vm.assume` for ranges; no invariant tests on a value-holding contract; no stranger-rejected test for a privileged function
- Slither findings untriaged; a mainnet deploy with no audit, no threat model, or bytecode that doesn't match the audited commit
- A private key or seed phrase in `.env`, CI, a script or a command line (Anvil dev keys on chain 31337 excepted); the agent broadcasting to a testnet or mainnet; a multisig check that only looks at `code.length`; ownership not transferred to the multisig in the deploy script; a deployment not recorded in `deployments/`
- Backend acting on a client-reported transaction, on unfinalized blocks, or on events without `UNIQUE (chain_id, tx_hash, log_index)`; amounts as floats or JS numbers; a raw key in backend settings
- Frontend: hand-copied ABIs; `useAccount` or `writeContract` (deprecated in wagmi 3); a write without simulation; unlimited approvals by default; no wrong-network handling; transaction states not shown; wagmi hooks in presentational components; a paid RPC key in a `VITE_*` variable without domain restriction
- Wallet addresses sent to analytics vendors; keys, seeds or passwords in logs

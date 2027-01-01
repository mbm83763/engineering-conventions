# dApps: Backend Chain Reads & Frontend

Load when a backend reads the chain, indexes events or checks a wallet login, or when a page connects
a wallet or calls a contract. The contracts themselves are in `contracts-solidity.md`.

## Table of contents
- [8. Backend: reading the chain, indexing and wallet login](#8-backend-reading-the-chain-indexing-and-wallet-login)
- [9. dApp frontend (wagmi + viem)](#9-dapp-frontend-wagmi--viem)
- [10. Logging, privacy and analytics](#10-logging-privacy-and-analytics)
- [Flags](#flags)

---

## 8. Backend: reading the chain, indexing and wallet login

**The chain is an external system** behind an adapter, like any other
integration (`backend-architecture.md`; `security-integrations.md` API10):
- One `ChainClient` adapter per chain in `app/core/chain/` (viem `createPublicClient` in Hono; the stack's own client elsewhere), with explicit timeouts and retries, and the RPC URL from settings. RPC providers are unreliable: support a fallback URL.
- **Never trust a client-reported transaction.** When the frontend says "I paid", the backend fetches the receipt from its own RPC, checks `status`, the contract address, the decoded event and its arguments, and the confirmation depth before acting.
- **Finality before money moves:** act on the `finalized` (or `safe`) block tag, or a per-chain confirmation count recorded in config. A pending or recently mined transaction can still disappear in a reorg.

**Indexing events**
- A worker reads logs in block ranges from a stored **cursor** (`chain_id`, `last_processed_block`), only up to the finalized block, and writes events into a table keyed **`UNIQUE (chain_id, tx_hash, log_index)`**, so reprocessing is idempotent.
- Store `block_number` and `block_hash` with each event; if a reorg is detected (stored hash ≠ canonical hash), roll back to the fork point and re-read.
- **Amounts are integers:** `NUMERIC(78, 0)` in SQL (fits `uint256`), `bigint` in TypeScript, `Decimal`/`int` in Python; never float or JS `number`. Addresses are stored in one canonical form (lowercase), and shown checksummed.
- The indexer is the backend's source of on-chain facts; business events derived from it go through the normal outbox (`product-analytics.md`, `analytics-business-events.md`).

**Wallet login (Sign-In with Ethereum)**
- SIWE (EIP-4361): the server issues a single-use **nonce**, the client signs a message with the server's **domain**, URI, **chain id**, nonce and expiry, and the server verifies it with viem's `verifySiweMessage` (which also handles ERC-1271/6492 smart-contract wallets). Then it starts a normal server session (`security-passwords-sessions.md` §2). Never accept a bare signature over a fixed string.
- A wallet address identifies an account; it is not proof of anything else (KYC, ownership of an off-chain identity).

**Server-side signing** (relayers, payouts): only through a KMS/HSM-backed signer with spending limits and its own threat model, never a raw key in settings.

## 9. dApp frontend (wagmi + viem)

`frontend-data-layer.md` applies: wagmi hooks are TanStack Query under the
hood, so they follow the same layering — called from feature hooks used by
containers, never from presentational components.

- **Setup:** one `createConfig` in `lib/web3/config.ts` with the supported chains, connectors (`injected`, WalletConnect) and an `http(...)` transport per chain from `lib/env.ts`. `<WagmiProvider>` wraps the app's existing `<QueryClientProvider>`, sharing the one `queryClient`. Register the config type (`declare module 'wagmi' { interface Register { config: typeof wagmiConfig } }`).
- **RPC URLs in the browser are public.** A `VITE_*` RPC URL with a paid key is visible to everyone: restrict the key by domain at the provider, or proxy RPC through the backend (`security-react.md` §9).
- **Typed ABIs, generated:** `@wagmi/cli` with its Foundry plugin generates `lib/web3/generated.ts` from `contracts/out`; addresses come from `deployments/<chainId>.json`. No hand-copied ABI JSON, no `as Abi` casts.
- **wagmi 3 names:** `useConnection` (not the deprecated `useAccount`), and write hooks return TanStack's `mutate` / `mutateAsync` (`writeContract` is a deprecated alias).
- **Every write is simulate → write → wait:** `useSimulateContract` first (it surfaces reverts and custom errors before the wallet opens), then `useWriteContract().mutate(simulation.data.request)`, then `useWaitForTransactionReceipt` with the chain's confirmation count. Invalidate the affected reads when the receipt arrives.
- **Show every state** of a transaction (`frontend-ux.md`): waiting for the wallet, rejected by the user (not an error), submitted with an explorer link, confirming, confirmed, reverted with the decoded custom error in plain words, replaced or dropped.
- **Wrong network:** detect it and offer `useSwitchChain`; never send a transaction on a chain the app didn't expect.
- **Amounts** are `bigint` end to end; convert with `parseUnits`/`formatUnits` using the token's `decimals`, never `Number` or floats.
- **Approvals:** request the **exact amount** (or use an EIP-2612 permit / Permit2 signature), never unlimited by default. Show what is being approved, to which contract.
- **Signatures** the app asks for are EIP-712 typed data (`contracts-solidity.md` §3), displayed by the wallet; never `personal_sign` of an opaque hash.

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

## Flags

- Backend acting on a client-reported transaction, on unfinalized blocks, or on events without `UNIQUE (chain_id, tx_hash, log_index)`; amounts as floats or JS numbers; a raw key in backend settings
- Frontend: hand-copied ABIs; `useAccount` or `writeContract` (deprecated in wagmi 3); a write without simulation; unlimited approvals by default; no wrong-network handling; transaction states not shown; wagmi hooks in presentational components; a paid RPC key in a `VITE_*` variable without domain restriction
- Wallet addresses sent to analytics vendors; keys, seeds or passwords in logs

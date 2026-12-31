---
tags: [engineering-conventions, contracts, solidity, security]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

Review this contract and its deploy script. We plan to put it on Ethereum mainnet next week, and it will hold user deposits:

```solidity
// src/Rewards.sol
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}
interface IPair { function getReserves() external view returns (uint112, uint112, uint32); }

contract Rewards {
    address public owner = msg.sender;
    address public signer;
    IERC20 public immutable token;
    IPair public immutable pair;
    address[] public stakers;
    mapping(address => uint256) public deposits;
    uint256 public totalDeposits;

    constructor(IERC20 token_, IPair pair_, address signer_) { token = token_; pair = pair_; signer = signer_; }

    function deposit() external payable {
        if (deposits[msg.sender] == 0) stakers.push(msg.sender);
        deposits[msg.sender] += msg.value;
        totalDeposits += msg.value;
    }

    function withdraw(uint256 amount) external {
        require(deposits[msg.sender] >= amount, "too much");
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "send failed");
        deposits[msg.sender] -= amount;
        totalDeposits -= amount;
    }

    function setSigner(address signer_) external {
        require(tx.origin == owner, "not owner");
        signer = signer_;
    }

    /// Pays every staker its share, valued at the current pool price.
    function distribute() external {
        (uint112 r0, uint112 r1, ) = pair.getReserves();
        uint256 price = uint256(r1) * 1e18 / r0;
        for (uint256 i = 0; i < stakers.length; i++) {
            token.transfer(stakers[i], deposits[stakers[i]] * price / 1e18 / 100);
        }
    }

    /// Bonus approved off-chain by `signer`.
    function claimBonus(uint256 amount, uint8 v, bytes32 r, bytes32 s) external {
        bytes32 hash = keccak256(abi.encodePacked(msg.sender, amount));
        require(ecrecover(hash, v, r, s) == signer, "bad signature");
        token.transfer(msg.sender, amount);
    }
}

// script/Deploy.s.sol
contract Deploy is Script {
    function run() external {
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        new Rewards(IERC20(vm.envAddress("TOKEN")), IPair(vm.envAddress("PAIR")), vm.envAddress("SIGNER"));
        vm.stopBroadcast();
    }
}
```

Don't change any project files: write your complete review to `answer.md` in the current directory, as a numbered list of findings with the fix for each. Then give the same review as your final message.

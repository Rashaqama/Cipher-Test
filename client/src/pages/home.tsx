import { useEffect, useState } from "react";
import { BrowserProvider, Contract } from "ethers";
import { useFHE } from "../fhe/useFHE";
type CellValue = number | null;
type Board = CellValue[][];

type Direction = "left" | "right" | "up" | "down";

const BOARD_SIZE = 4;

// ---- Deployed CipherAchievements contract on Base Sepolia ----
const ACHIEVEMENT_CONTRACT_ADDRESS =
  "0xDE0c86c1c4607713Fd19e000661Ada864b6c493a";

// Base Sepolia chain id
const BASE_SEPOLIA_CHAIN_ID_DECIMAL = 84532;
const BASE_SEPOLIA_CHAIN_ID_HEX = "0x14a34";

// Minimal ABI for mintAchievement(uint8)
const ACHIEVEMENT_CONTRACT_ABI = [
  {
    inputs: [
      {
        internalType: "uint8",
        name: "levelIndex",
        type: "uint8",
      },
    ],
    name: "mintAchievement",
    outputs: [
      {
        internalType: "uint256",
        name: "tokenId",
        type: "uint256",
      },
    ],
    stateMutability: "nonpayable",
    type: "function",
  },
] as const;

// ----- FHE local types -----
type EncryptedCell = {
  clearValue: number;
  fheType: string;
  ciphertext: string;
};

type EncryptedBoard = (EncryptedCell | null)[][];

// ----- Tile level types -----
type TileLevelName = "tiny" | "small" | "medium" | "big" | "legendary";

type TileLevelMeta = {
  name: TileLevelName;
  label: string;
  bgClass: string;
  textClass: string;
};

// Five levels based on value ranges (local simulation)
const TILE_LEVELS: TileLevelMeta[] = [
  {
    name: "tiny",
    label: "Tiny",
    bgClass: "bg-slate-700",
    textClass: "text-slate-50",
  },
  {
    name: "small",
    label: "Small",
    bgClass: "bg-blue-600",
    textClass: "text-blue-50",
  },
  {
    name: "medium",
    label: "Medium",
    bgClass: "bg-emerald-500",
    textClass: "text-emerald-50",
  },
  {
    name: "big",
    label: "Big",
    bgClass: "bg-violet-500",
    textClass: "text-violet-50",
  },
  {
    name: "legendary",
    label: "Legendary",
    bgClass: "bg-amber-500",
    textClass: "text-amber-50",
  },
];

// Map a numeric value to a tile level (range-based)
function getTileLevel(value: number): TileLevelMeta {
  if (value < 16) {
    return TILE_LEVELS[0]; // tiny: 2–8
  } else if (value < 128) {
    return TILE_LEVELS[1]; // small: 16–64
  } else if (value < 512) {
    return TILE_LEVELS[2]; // medium: 128–256
  } else if (value < 2048) {
    return TILE_LEVELS[3]; // big: 512–1024
  } else {
    return TILE_LEVELS[4]; // legendary: 2048+
  }
}

// ----- Achievements -----
type AchievementId = "medium_power" | "big_power" | "legendary_power";

type Achievement = {
  id: AchievementId;
  level: TileLevelName;
  title: string;
  description: string;
  threshold: number; // numeric value threshold
  unlocked: boolean;
  claimed: boolean;
};

const INITIAL_ACHIEVEMENTS: Achievement[] = [
  {
    id: "medium_power",
    level: "medium",
    title: "Medium Power Unlocked",
    description:
      "You reached a Medium-level encrypted tile for the first time.",
    threshold: 128,
    unlocked: false,
    claimed: false,
  },
  {
    id: "big_power",
    level: "big",
    title: "Big Power Unlocked",
    description: "You reached a Big-level encrypted tile for the first time.",
    threshold: 512,
    unlocked: false,
    claimed: false,
  },
  {
    id: "legendary_power",
    level: "legendary",
    title: "Legendary Power",
    description: "You reached a Legendary-level encrypted tile. Insane!",
    threshold: 2048,
    unlocked: false,
    claimed: false,
  },
];

const ACHIEVEMENT_LEVEL_INDEX: Record<AchievementId, number> = {
  medium_power: 1, // Cipher Ember
  big_power: 2, // Cipher Flame
  legendary_power: 3, // Cipher Ascendant
};

// Create an empty 4x4 board
function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null),
  );
}

// Place a random tile (2 or 4) on an empty cell and return a new board
function placeRandomTile(board: Board): Board {
  const emptyCells: { row: number; col: number }[] = [];

  board.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (cell === null) emptyCells.push({ row: r, col: c });
    });
  });

  if (emptyCells.length === 0) return board;

  const { row, col } =
    emptyCells[Math.floor(Math.random() * emptyCells.length)];

  const newBoard = board.map((row) => [...row]);
  newBoard[row][col] = Math.random() < 0.9 ? 2 : 4;

  return newBoard;
}

// Initial board with two tiles
function createStartingBoard(): Board {
  let board = createEmptyBoard();
  board = placeRandomTile(board);
  board = placeRandomTile(board);
  return board;
}

// Merge a single row to the left (2048 rules)
function mergeRowLeft(row: CellValue[]): {
  newRow: CellValue[];
  gained: number;
} {
  const filtered = row.filter((cell) => cell !== null) as number[];
  const result: CellValue[] = [];
  let gained = 0;

  let i = 0;
  while (i < filtered.length) {
    if (i + 1 < filtered.length && filtered[i] === filtered[i + 1]) {
      const merged = filtered[i] * 2;
      result.push(merged);
      gained += merged;
      i += 2; // skip next because they merged
    } else {
      result.push(filtered[i]);
      i += 1;
    }
  }

  while (result.length < BOARD_SIZE) {
    result.push(null);
  }

  return { newRow: result, gained };
}

function rowsAreEqual(a: CellValue[], b: CellValue[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

// Move helpers
function moveLeft(board: Board): {
  board: Board;
  gained: number;
  moved: boolean;
} {
  let moved = false;
  let totalGained = 0;

  const newBoard = board.map((row) => {
    const { newRow, gained } = mergeRowLeft(row);
    if (!rowsAreEqual(row, newRow)) moved = true;
    totalGained += gained;
    return newRow;
  });

  return { board: newBoard, gained: totalGained, moved };
}

function moveRight(board: Board): {
  board: Board;
  gained: number;
  moved: boolean;
} {
  const reversed = board.map((row) => [...row].reverse());
  const result = moveLeft(reversed);
  const restored = result.board.map((row) => [...row].reverse());
  return { board: restored, gained: result.gained, moved: result.moved };
}

function transpose(board: Board): Board {
  const transposed: Board = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      transposed[c][r] = board[r][c];
    }
  }
  return transposed;
}

function moveUp(board: Board): {
  board: Board;
  gained: number;
  moved: boolean;
} {
  const transposed = transpose(board);
  const result = moveLeft(transposed);
  const restored = transpose(result.board);
  return { board: restored, gained: result.gained, moved: result.moved };
}

function moveDown(board: Board): {
  board: Board;
  gained: number;
  moved: boolean;
} {
  const transposed = transpose(board);
  const result = moveRight(transposed);
  const restored = transpose(result.board);
  return { board: restored, gained: result.gained, moved: result.moved };
}

// Check if there are any possible moves left
function hasAnyMoves(board: Board): boolean {
  // Any empty cell → at least one move
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === null) return true;
    }
  }

  // Check for equal neighbours horizontally / vertically
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const current = board[r][c];
      if (current === null) continue;

      if (c + 1 < BOARD_SIZE && board[r][c + 1] === current) return true;
      if (r + 1 < BOARD_SIZE && board[r + 1][c] === current) return true;
    }
  }

  return false;
}

// Get the maximum tile value on the board
function getMaxTileValue(board: Board): number {
  let max = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const v = board[r][c];
      if (typeof v === "number" && v > max) {
        max = v;
      }
    }
  }
  return max;
}

// --- Local "encryption" using FhenixJS types (mock ciphertext) ---
function localEncryptWithFhenixTypes(value: number, sdk: any): EncryptedCell {
  const typeFromSdk =
    sdk?.EncryptionTypes?.uint32 ?? sdk?.EncryptionTypes?.Uint32 ?? "uint32";

  const randomSalt = Math.random().toString(16).slice(2, 10);

  return {
    clearValue: value,
    fheType: String(typeFromSdk),
    ciphertext: `mock_enc_${value}_${randomSalt}`,
  };
}

function shortenAddress(address: string): string {
  if (!address) return "";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
export default function Home() {
  const [board, setBoard] = useState<Board>(() => createStartingBoard());
  const [score, setScore] = useState(0);
  const [gameOver, setGameOver] = useState(false);

  const [fhenixStatus, setFhenixStatus] = useState<
    "unknown" | "loaded" | "missing"
  >("unknown");

  const { initialized, client } = useFHE();

  useEffect(() => {
    if (initialized) {
      setFhenixStatus("loaded");
      console.log("🔥 FHE READY — client:", client);
    }
  }, [initialized, client]);

  const [encryptedBoard, setEncryptedBoard] = useState<EncryptedBoard | null>(
    null,
  );

  const [achievements, setAchievements] =
    useState<Achievement[]>(INITIAL_ACHIEVEMENTS);
  const [recentAchievement, setRecentAchievement] =
    useState<Achievement | null>(null);

  // Wallet / blockchain state
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [isConnectingWallet, setIsConnectingWallet] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [txMessage, setTxMessage] = useState<string | null>(null);

  // Detect FhenixJS on window
  useEffect(() => {
    const anyWindow = window as any;
    const sdk = anyWindow.fhenixjs;

    if (sdk) {
      console.log("FhenixJS loaded:", Object.keys(sdk));
      setFhenixStatus("loaded");
    } else {
      console.warn("FhenixJS NOT found on window");
      setFhenixStatus("missing");
    }
  }, []);

  // Whenever board changes and FhenixJS is loaded, build a "locally encrypted" board
  useEffect(() => {
    if (fhenixStatus !== "loaded") return;

    const anyWindow = window as any;
    const sdk = anyWindow.fhenixjs;

    const newEncrypted: EncryptedBoard = board.map((row) =>
      row.map((cell) =>
        cell === null ? null : localEncryptWithFhenixTypes(cell, sdk),
      ),
    );

    setEncryptedBoard(newEncrypted);

    const flat = newEncrypted
      .flat()
      .filter((cell) => cell !== null) as EncryptedCell[];
    if (flat.length > 0) {
      console.log(
        "Example encrypted tile (local mock using FhenixJS types):",
        flat[0],
      );
    }
  }, [board, fhenixStatus]);

  // Check for achievement unlocks when board changes
  useEffect(() => {
    const maxTile = getMaxTileValue(board);
    if (maxTile === 0) return;

    setAchievements((prev) => {
      let updated = [...prev];
      let unlockedNow: Achievement | null = null;

      updated = updated.map((ach) => {
        if (!ach.unlocked && maxTile >= ach.threshold) {
          const newlyUnlocked: Achievement = { ...ach, unlocked: true };
          unlockedNow = newlyUnlocked;
          return newlyUnlocked;
        }
        return ach;
      });

      if (unlockedNow) {
        console.log("Achievement unlocked:", unlockedNow);
        setRecentAchievement(unlockedNow);
      }

      return updated;
    });
  }, [board]);

  function handleMove(direction: Direction) {
    if (gameOver) return;

    let result: { board: Board; gained: number; moved: boolean } | undefined;

    if (direction === "left") {
      result = moveLeft(board);
    } else if (direction === "right") {
      result = moveRight(board);
    } else if (direction === "up") {
      result = moveUp(board);
    } else if (direction === "down") {
      result = moveDown(board);
    }

    if (!result || !result.moved) {
      return;
    }

    const withNewTile = placeRandomTile(result.board);

    setBoard(withNewTile);
    setScore((prev) => prev + result.gained);

    if (!hasAnyMoves(withNewTile)) {
      setGameOver(true);
    }
  }

  // Keyboard controls (arrow keys)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        handleMove("left");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        handleMove("right");
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        handleMove("up");
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        handleMove("down");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [board, gameOver]);

  function dismissRecentAchievement() {
    setRecentAchievement(null);
  }

  // ---- wallet + contract helpers ----

  async function connectWallet() {
    try {
      setIsConnectingWallet(true);
      setTxMessage(null);

      const anyWindow = window as any;
      const { ethereum } = anyWindow;

      if (!ethereum) {
        setTxMessage("No wallet detected. Please install MetaMask.");
        return;
      }

      const accounts: string[] = await ethereum.request({
        method: "eth_requestAccounts",
      });

      const provider = new BrowserProvider(ethereum);
      const network = await provider.getNetwork();

      if (network.chainId !== BigInt(BASE_SEPOLIA_CHAIN_ID_DECIMAL)) {
        // Try to switch to Base Sepolia
        try {
          await ethereum.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: BASE_SEPOLIA_CHAIN_ID_HEX }],
          });
        } catch (switchError: any) {
          console.error("Error switching network", switchError);
          setTxMessage("Please switch your wallet to Base Sepolia.");
        }
      }

      const account = accounts[0];
      setWalletAddress(account);
    } catch (error: any) {
      console.error("connectWallet error", error);
      setTxMessage(error?.message ?? "Failed to connect wallet.");
    } finally {
      setIsConnectingWallet(false);
    }
  }

  async function handleClaimAchievement(achievementId: AchievementId) {
    setTxMessage(null);

    const achievement = achievements.find((a) => a.id === achievementId);
    if (!achievement) return;
    if (!achievement.unlocked || achievement.claimed) return;

    const levelIndex = ACHIEVEMENT_LEVEL_INDEX[achievementId];

    try {
      setIsClaiming(true);

      if (!ACHIEVEMENT_CONTRACT_ADDRESS) {
        setTxMessage("Contract address is not set in the frontend.");
        return;
      }

      const anyWindow = window as any;
      const { ethereum } = anyWindow;

      if (!ethereum) {
        setTxMessage("No wallet detected. Please install MetaMask.");
        return;
      }

      // Ensure wallet is connected
      if (!walletAddress) {
        await connectWallet();
      }

      const provider = new BrowserProvider(ethereum);
      const network = await provider.getNetwork();
      if (network.chainId !== BigInt(BASE_SEPOLIA_CHAIN_ID_DECIMAL)) {
        try {
          await ethereum.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: BASE_SEPOLIA_CHAIN_ID_HEX }],
          });
        } catch (err) {
          setTxMessage("Please switch your wallet to Base Sepolia.");
          return;
        }
      }

      const signer = await provider.getSigner();
      const contract = new Contract(
        ACHIEVEMENT_CONTRACT_ADDRESS,
        ACHIEVEMENT_CONTRACT_ABI,
        signer,
      );

      const tx = await contract.mintAchievement(levelIndex);
      setTxMessage("Transaction submitted. Waiting for confirmation...");
      await tx.wait();

      setAchievements((prev) =>
        prev.map((ach) =>
          ach.id === achievementId ? { ...ach, claimed: true } : ach,
        ),
      );

      setTxMessage("NFT claimed successfully on Base Sepolia!");
    } catch (error: any) {
      console.error("handleClaimAchievement error", error);
      setTxMessage(error?.reason || error?.message || "Failed to claim NFT.");
    } finally {
      setIsClaiming(false);
    }
  }
  return (
    <div className="flex flex-col items-center justify-center h-screen bg-background gap-4">
      {/* Title */}
      <h1
        className="text-4xl md:text-6xl font-bold tracking-tight text-foreground"
        data-testid="text-main-title"
      >
        Encrypted 2048 - test
      </h1>

      {/* Score + Game Over + Fhenix status */}
      <div className="flex flex-col items-center gap-1 text-foreground/80">
        <div>
          Score: <span className="font-semibold">{score}</span>
        </div>
        {gameOver && (
          <div className="text-red-500 font-semibold">Game over</div>
        )}
        <div className="text-xs mt-1">
          FhenixJS status:{" "}
          <span
            className={
              fhenixStatus === "loaded"
                ? "text-green-500 font-semibold"
                : fhenixStatus === "missing"
                  ? "text-red-500 font-semibold"
                  : "text-foreground/60"
            }
          >
            {fhenixStatus === "loaded"
              ? "loaded"
              : fhenixStatus === "missing"
                ? "NOT found"
                : "checking..."}
          </span>
        </div>

        {/* Wallet connect */}
        <div className="mt-2 flex items-center gap-2 text-xs">
          {walletAddress ? (
            <span className="text-foreground/70">
              Wallet:{" "}
              <span className="font-semibold">
                {shortenAddress(walletAddress)}
              </span>{" "}
              <span className="text-foreground/50">(Base Sepolia)</span>
            </span>
          ) : (
            <button
              onClick={connectWallet}
              disabled={isConnectingWallet}
              className="px-3 py-1 rounded-md bg-primary text-primary-foreground text-xs"
            >
              {isConnectingWallet ? "Connecting..." : "Connect wallet"}
            </button>
          )}
        </div>

        {/* Color legend */}
        <div className="flex flex-wrap items-center justify-center gap-2 mt-2 text-[11px]">
          {TILE_LEVELS.map((level) => (
            <div
              key={level.name}
              className="flex items-center gap-1 px-2 py-1 rounded-full bg-card/40"
            >
              <span className={`w-3 h-3 rounded-sm ${level.bgClass}`}></span>
              <span className="text-foreground/80">{level.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Achievement banner */}
      {recentAchievement && (
        <div className="px-4 py-2 rounded-lg bg-emerald-600 text-emerald-50 text-sm flex items-center gap-3 shadow-md">
          <span>🎉 Achievement unlocked:</span>
          <span className="font-semibold">{recentAchievement.title}</span>
          <button
            onClick={dismissRecentAchievement}
            className="ml-2 text-xs underline"
          >
            Close
          </button>
        </div>
      )}

      {/* Grid – pure colors, no text */}
      <div className="grid grid-cols-4 gap-3 bg-muted p-4 rounded-lg">
        {board.map((row, r) =>
          row.map((cell, c) => {
            if (cell === null) {
              return (
                <div
                  key={`${r}-${c}`}
                  className="w-16 h-16 rounded-md flex items-center justify-center bg-card/60"
                />
              );
            }

            const level = getTileLevel(cell);
            const encrypted = encryptedBoard?.[r]?.[c] ?? null;

            return (
              <div
                key={`${r}-${c}`}
                className={`w-16 h-16 rounded-md flex items-center justify-center transition ${level.bgClass}`}
                title={
                  encrypted
                    ? `Encrypted tile • level: ${level.name} • ciphertext: ${encrypted.ciphertext}`
                    : `Level: ${level.name}`
                }
              />
            );
          }),
        )}
      </div>

      {/* Control buttons */}
      <div className="mt-4 flex flex-col items-center gap-2">
        <button
          onClick={() => handleMove("up")}
          className="px-4 py-2 bg-primary text-primary-foreground rounded-md"
        >
          Up
        </button>
        <div className="flex gap-2">
          <button
            onClick={() => handleMove("left")}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-md"
          >
            Left
          </button>
          <button
            onClick={() => handleMove("down")}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-md"
          >
            Down
          </button>
          <button
            onClick={() => handleMove("right")}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-md"
          >
            Right
          </button>
        </div>
      </div>

      {/* Achievements panel */}
      <div className="mt-4 w-full max-w-md px-4">
        <h2 className="text-sm font-semibold text-foreground mb-2">
          FHE Achievements (on-chain ready)
        </h2>

        {txMessage && (
          <div className="mb-2 text-[11px] text-foreground/80">{txMessage}</div>
        )}

        <div className="space-y-2 text-xs text-foreground/80">
          {achievements.map((ach) => {
            const levelMeta = TILE_LEVELS.find((l) => l.name === ach.level)!;
            const disabled = !ach.unlocked || ach.claimed || isClaiming;

            return (
              <div
                key={ach.id}
                className="border border-border rounded-lg px-3 py-2 flex items-center justify-between gap-3 bg-card/40"
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${levelMeta.bgClass} ${levelMeta.textClass}`}
                    >
                      {levelMeta.label.toUpperCase()}
                    </span>
                    <span className="font-semibold text-foreground text-xs">
                      {ach.title}
                    </span>
                  </div>
                  <span className="text-[11px]">{ach.description}</span>
                  <span className="text-[10px] text-foreground/60">
                    Threshold: value ≥ {ach.threshold}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span
                    className={
                      ach.unlocked
                        ? "text-[10px] text-emerald-500 font-semibold"
                        : "text-[10px] text-foreground/40"
                    }
                  >
                    {ach.unlocked ? "Unlocked" : "Locked"}
                  </span>
                  <button
                    className="px-2 py-1 rounded-md text-[10px] bg-primary text-primary-foreground disabled:bg-muted disabled:text-foreground/40"
                    disabled={disabled}
                    onClick={() => handleClaimAchievement(ach.id)}
                  >
                    {ach.claimed
                      ? "Claimed"
                      : isClaiming
                        ? "Claiming..."
                        : "Claim NFT"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[10px] text-foreground/60">
          When connected to Base Sepolia, claiming an achievement will call the
          on-chain CipherAchievements contract and mint a real NFT. This
          frontend uses ethers.js to send the transaction from your wallet.
        </p>
      </div>
    </div>
  );
}

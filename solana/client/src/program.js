import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { createWormSolanaProgram } from '../../../frontend/shared/worm-solana-program.js';

export const { accountDisc, eventDisc, SEEDS, pdas, encodeBuyArgs, encodeCreateMarketArgs, instructions,
  INSTRUCTION_NAMES, decode, buildBuyTransaction, verifyBuyTransaction, decodeEvents } = createWormSolanaProgram({
  PublicKey, SystemProgram, Transaction, TransactionInstruction, TOKEN_PROGRAM_ID,
});

import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { createWormSolanaProgram } from '../../shared/worm-solana-program.js';

export const { pdas, instructions, decode, buildBuyTransaction } = createWormSolanaProgram({
  PublicKey, SystemProgram, Transaction, TransactionInstruction, TOKEN_PROGRAM_ID,
});

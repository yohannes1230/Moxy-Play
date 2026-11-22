import { runXOSimulationSuite } from '../src/xo/simulate.js';
import { simulateLudoSuite } from '../src/ludo/simulate.js';
import { simulateChessSuite } from '../src/chess/simulate.js';
import { simulateC4Suite } from '../src/c4/simulate.js';
import { simulateRPSSuite } from '../src/rps/simulate.js';
import { simulateTriviaSuite } from '../src/trivia/simulate.js';

async function main() {
  console.log('========================================================================');
  console.log('MOXY PLAY MULTI-GAME ENGINE HEADLESS SIMULATION & REPLAY VERIFICATION');
  console.log('========================================================================\n');

  const overallStart = Date.now();
  let totalMatchesAll = 0;
  let totalReplaysPassedAll = 0;
  let totalReplaysFailedAll = 0;

  // 1. XO Simulation
  console.log('[1/6] Simulating XO (Tic-Tac-Toe)...');
  const xoRes = runXOSimulationSuite(150);
  console.log(`  Matches: 150 | Replay: ${xoRes.replaysPassed}/150 passed`);
  totalMatchesAll += 150;
  totalReplaysPassedAll += xoRes.replaysPassed;
  totalReplaysFailedAll += xoRes.replaysFailed;

  // 2. Ludo Standard & Quick
  console.log('[2/6] Simulating Ludo (standard-et-v1 & quick-2p-v1)...');
  const ludoStd = simulateLudoSuite('standard-et-v1', 100);
  console.log(
    `  standard-et-v1: 100 | Replay: ${ludoStd.replayPassedCount}/100 passed | Duration: ${ludoStd.durationSeconds}s`
  );
  const ludoQuick = simulateLudoSuite('quick-2p-v1', 100);
  console.log(
    `  quick-2p-v1:    100 | Replay: ${ludoQuick.replayPassedCount}/100 passed | Duration: ${ludoQuick.durationSeconds}s`
  );
  totalMatchesAll += 200;
  totalReplaysPassedAll += ludoStd.replayPassedCount + ludoQuick.replayPassedCount;
  totalReplaysFailedAll += ludoStd.replayFailedCount + ludoQuick.replayFailedCount;

  // 3. Chess Standard FIDE
  console.log('[3/6] Simulating Chess (standard-fide-v1)...');
  const chessRes = simulateChessSuite(100);
  console.log(
    `  Matches: 100 | Replay: ${chessRes.replayPassedCount}/100 passed | Duration: ${chessRes.durationSeconds}s`
  );
  totalMatchesAll += 100;
  totalReplaysPassedAll += chessRes.replayPassedCount;
  totalReplaysFailedAll += chessRes.replayFailedCount;

  // 4. Connect Four
  console.log('[4/6] Simulating Connect Four (standard-7x6-v1)...');
  const c4Res = simulateC4Suite(100);
  console.log(
    `  Matches: 100 | Replay: ${c4Res.replayPassedCount}/100 passed | Duration: ${c4Res.durationSeconds}s`
  );
  totalMatchesAll += 100;
  totalReplaysPassedAll += c4Res.replayPassedCount;
  totalReplaysFailedAll += c4Res.replayFailedCount;

  // 5. Rock Paper Scissors
  console.log('[5/6] Simulating Rock Paper Scissors (standard-commit-reveal-v1)...');
  const rpsRes = simulateRPSSuite(100);
  console.log(
    `  Matches: 100 | Replay: ${rpsRes.replayPassedCount}/100 passed | Duration: ${rpsRes.durationSeconds}s`
  );
  totalMatchesAll += 100;
  totalReplaysPassedAll += rpsRes.replayPassedCount;
  totalReplaysFailedAll += rpsRes.replayFailedCount;

  // 6. Quick Trivia
  console.log('[6/6] Simulating Quick Trivia (standard-5r-v1)...');
  const triviaRes = simulateTriviaSuite(100);
  console.log(
    `  Matches: 100 | Replay: ${triviaRes.replayPassedCount}/100 passed | Duration: ${triviaRes.durationSeconds}s`
  );
  totalMatchesAll += 100;
  totalReplaysPassedAll += triviaRes.replayPassedCount;
  totalReplaysFailedAll += triviaRes.replayFailedCount;

  const totalDuration = ((Date.now() - overallStart) / 1000).toFixed(2);
  const replayPassRate = ((totalReplaysPassedAll / totalMatchesAll) * 100).toFixed(1);

  console.log('\n========================================================================');
  console.log('ALL-GAME SIMULATION SUMMARY');
  console.log('========================================================================');
  console.log(`Total Matches Simulated:      ${totalMatchesAll}`);
  console.log(
    `Total Replays Verified:       ${totalReplaysPassedAll} / ${totalMatchesAll} (${replayPassRate}%)`
  );
  console.log(`Total Replays Failed:         ${totalReplaysFailedAll}`);
  console.log(
    `Zero State Drift Invariant:   ${totalReplaysFailedAll === 0 ? 'CONFIRMED ✅' : 'FAILED ❌'}`
  );
  console.log(`Overall Execution Time:       ${totalDuration}s`);
  console.log('========================================================================');

  if (totalReplaysFailedAll > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal simulation error:', err);
  process.exit(1);
});

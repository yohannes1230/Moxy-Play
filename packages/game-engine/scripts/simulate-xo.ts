import { runXOSimulationSuite } from '../src/xo/simulate.js';

try {
  const results = runXOSimulationSuite(150);
  if (results.replaysFailed > 0 || results.replaysPassed !== 150) {
    process.exit(1);
  }
  process.exit(0);
} catch (err) {
  console.error('Fatal simulation error:', err);
  process.exit(1);
}

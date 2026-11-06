import { startMonthlyPayoutWorker, stopMonthlyPayoutWorker } from './monthly-payout.worker.js';

export async function startWorkers() {
  await startMonthlyPayoutWorker();
}

export async function stopWorkers() {
  await stopMonthlyPayoutWorker();
}

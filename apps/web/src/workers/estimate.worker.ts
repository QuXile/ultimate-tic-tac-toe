import { ruleById, runEstimateWorker, type WorkerScope } from '@uttt/core';

runEstimateWorker(self as unknown as WorkerScope, ruleById);

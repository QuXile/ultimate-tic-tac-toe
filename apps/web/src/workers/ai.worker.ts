import { ruleById, runAIWorker, type WorkerScope } from '@uttt/core';

runAIWorker(self as unknown as WorkerScope, ruleById);

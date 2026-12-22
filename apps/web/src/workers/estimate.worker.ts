import { ruleById, runEstimateWorker, type WorkerScope } from '@uttt/core';
import { loadModel } from './models';

runEstimateWorker(self as unknown as WorkerScope, ruleById, loadModel);
